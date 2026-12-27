import "server-only";
/**
 * Configuração do Bradesco guardada no INTEROS (docs/integracao-bradesco.md, parte 1): certificado digital cifrado no
 * cofre e chave Pix, por ambiente (`bank_integrations`, id `bradesco__<ambiente>`), e o resumo do painel de
 * Administração › Integrações. Client ID e Client Secret ficam na Vercel: daqui só sai a presença (nunca o valor).
 */
import { col, create, getById, nowIso, update } from "@/server/db";
import { FieldValue } from "@/server/docdb";
import { BusinessError } from "@/server/auth/error-classes";
import { emitEvent } from "@/server/events";
import { COLLECTIONS, type UserRef } from "@/domain/types";
import {
  BANK_TOKEN_APIS,
  bankIntegrationId,
  bradescoBillingBlocker,
  bradescoReadiness,
  certificateState,
  companyCommonName,
  normalizePixKey,
  parseBankEnvironment,
  type BankCertificateInfo,
  type BankConnectionTest,
  type BankEnvironment,
  type BankIntegration,
  type BankPixKey,
  type BankTokenApi,
  type CertificateState,
  type ReadinessItem,
} from "@/domain/banking";
import { isValidCnpj } from "@/domain/documents";
import { BENEFICIARY_ADDRESS_MAX, BENEFICIARY_NAME_MAX, BOLETO_SPECIES, SANDBOX_SUCCESS_EXAMPLE, splitBeneficiaryDocument, type BankCollectionSettings, type BankIssueTest } from "@/domain/bradesco-cobranca";
import {
  SANDBOX_TITLE_EXAMPLES,
  TITLE_SITUATION_LABELS,
  titleStatusLabel,
  type BankTitleSituation,
  type BankTitlesTest,
  type TitleConsultation,
  type TitleTestApi,
} from "@/domain/bradesco-titulos";
import { DEFAULT_EMISSION_LEAD_DAYS, MAX_EMISSION_LEAD_DAYS, MIN_EMISSION_LEAD_DAYS } from "@/domain/billing-emission";
import { formatCurrency, formatDateKey } from "@/lib/format";
import { seal, unseal } from "@/server/integrations/vault";
import { generateSelfSignedCertificate, readCertificate, type CertificateMaterial, type CertificateUpload } from "./certificate";
import { BRADESCO_CREDENTIAL_ENV, BradescoError, requestBradescoToken, tokenStillValid, type BradescoToken, type TokenRequest } from "./client";
import { consultTitle, listPaidTitlesPage, registerBoletoPayload, writeOffTitle, type CobrancaDeps } from "./cobranca";

/** Variáveis da Vercel (nomes). Os valores só são lidos no servidor, e o Client Secret só na chamada ao banco. */
export const BRADESCO_ENV = {
  ambiente: "BRADESCO_AMBIENTE",
  pix: ["BRADESCO_PIX_CLIENT_ID", "BRADESCO_PIX_CLIENT_SECRET"],
  cobranca: ["BRADESCO_COBRANCA_CLIENT_ID", "BRADESCO_COBRANCA_CLIENT_SECRET"],
} as const;

const hasEnv = (name: string) => Boolean(process.env[name]?.trim());

/** Ambiente em uso (BRADESCO_AMBIENTE); null quando ausente ou com valor desconhecido. */
export function bradescoEnvironment(): BankEnvironment | null {
  return parseBankEnvironment(process.env[BRADESCO_ENV.ambiente]);
}

function requireEnvironment(): BankEnvironment {
  const environment = bradescoEnvironment();
  if (!environment) throw new BusinessError("Defina BRADESCO_AMBIENTE na Vercel (homologacao ou producao) e faça um novo deploy antes de configurar o Bradesco");
  return environment;
}

export async function getBradescoIntegration(environment: BankEnvironment): Promise<BankIntegration | null> {
  return getById<BankIntegration>(COLLECTIONS.bankIntegrations, bankIntegrationId("bradesco", environment));
}

/** Grava campos no documento do ambiente (cria na primeira vez). */
async function saveFields(environment: BankEnvironment, fields: Partial<BankIntegration>): Promise<void> {
  const id = bankIntegrationId("bradesco", environment);
  if (await getById<BankIntegration>(COLLECTIONS.bankIntegrations, id)) await update<BankIntegration>(COLLECTIONS.bankIntegrations, id, fields);
  else await create<BankIntegration>(COLLECTIONS.bankIntegrations, { bank: "bradesco", environment, ...fields }, id);
}

function audit(actor: UserRef, title: string, payload: Record<string, unknown>): Promise<unknown> {
  return emitEvent({ type: "settings.updated", actor, entity: { type: "setting", id: "integracao_bradesco" }, title, payload: { key: "integracao_bradesco", ...payload }, timeline: false });
}

/** Grava o certificado conferido (substitui o anterior e descarta os tokens em cache, que eram do certificado antigo). */
async function storeCertificate(environment: BankEnvironment, parsed: ReturnType<typeof readCertificate>, actor: UserRef, action: string): Promise<BankCertificateInfo> {
  const info: BankCertificateInfo = { ...parsed.info, uploadedAt: nowIso(), uploadedById: actor.id, uploadedByName: actor.name };
  await saveFields(environment, { certificateSealed: seal(JSON.stringify(parsed.material)), certificate: info, certificatePem: parsed.material.cert });
  await clearTokenCache(environment);
  await audit(actor, `${actor.name} ${action === "certificado_gerado" ? "gerou um certificado de homologação" : "enviou o certificado"} do Bradesco (${environment})`, {
    environment,
    action,
    subject: info.subject,
    fingerprint256: info.fingerprint256,
    validTo: info.validTo,
  });
  return info;
}

/** Confere e grava o certificado do ambiente em uso (substitui o anterior). Devolve os dados públicos. */
export async function saveBradescoCertificate(upload: CertificateUpload, actor: UserRef, now: Date = new Date()): Promise<BankCertificateInfo> {
  const environment = requireEnvironment();
  return storeCertificate(environment, readCertificate(upload, now), actor, "certificado_enviado");
}

export interface HomologCertificateInput {
  legalName: string;
  cnpj: string;
  months: number;
}

/**
 * Gera e grava um certificado autoassinado para a HOMOLOGAÇÃO (o manual do Bradesco aceita "A1 auto assinado" com
 * razão social + CNPJ no CN). Só em homologação: produção exige certificado de autoridade certificadora.
 */
export async function generateBradescoHomologCertificate(input: HomologCertificateInput, actor: UserRef, now: Date = new Date()): Promise<BankCertificateInfo> {
  const environment = requireEnvironment();
  if (environment !== "homologacao") throw new BusinessError("Certificado gerado pelo INTEROS só vale para a homologação: em produção use o e-CNPJ A1 emitido por uma certificadora");
  const legalName = input.legalName.trim().replace(/\s+/g, " ");
  if (legalName.length < 3) throw new BusinessError("Informe a razão social");
  const cnpj = input.cnpj.replace(/\D/g, "");
  if (!isValidCnpj(cnpj)) throw new BusinessError("CNPJ inválido");
  if (!Number.isInteger(input.months) || input.months < 3 || input.months > 36) throw new BusinessError("Validade entre 3 e 36 meses");
  const generated = generateSelfSignedCertificate({ commonName: companyCommonName(legalName, cnpj), organization: legalName, months: input.months, now });
  const parsed = readCertificate({ kind: "pem", cert: Buffer.from(generated.cert), key: Buffer.from(generated.key) }, now, "gerado");
  return storeCertificate(environment, parsed, actor, "certificado_gerado");
}

export async function removeBradescoCertificate(actor: UserRef): Promise<void> {
  const environment = requireEnvironment();
  const current = await getBradescoIntegration(environment);
  if (!current?.certificateSealed && !current?.certificate) throw new BusinessError("Não há certificado gravado neste ambiente");
  await col(COLLECTIONS.bankIntegrations)
    .doc(bankIntegrationId("bradesco", environment))
    .update({ certificateSealed: FieldValue.delete(), certificate: FieldValue.delete(), certificatePem: FieldValue.delete(), tokenCache: FieldValue.delete(), updatedAt: nowIso() });
  memoryTokens.clear();
  await audit(actor, `${actor.name} removeu o certificado do Bradesco (${environment})`, { environment, action: "certificado_removido", fingerprint256: current.certificate?.fingerprint256 });
}

export async function saveBradescoPixKey(raw: string, actor: UserRef): Promise<BankPixKey> {
  const environment = requireEnvironment();
  const key = normalizePixKey(raw);
  if (!key.ok) throw new BusinessError(key.error);
  const pixKey: BankPixKey = { value: key.value, type: key.type, updatedAt: nowIso(), updatedById: actor.id, updatedByName: actor.name };
  await saveFields(environment, { pixKey });
  await audit(actor, `${actor.name} definiu a chave Pix do Bradesco (${environment})`, { environment, action: "chave_pix", type: key.type });
  return pixKey;
}

/** Material do TLS do ambiente (só no servidor). Null sem certificado ou com a chave do cofre trocada. */
export async function bradescoCertificateMaterial(environment: BankEnvironment): Promise<CertificateMaterial | null> {
  return openMaterial(await getBradescoIntegration(environment));
}

function openMaterial(doc: BankIntegration | null): CertificateMaterial | null {
  if (!doc?.certificateSealed) return null;
  try {
    const plain = unseal(doc.certificateSealed);
    return plain ? (JSON.parse(plain) as CertificateMaterial) : null;
  } catch {
    // Sem chave do cofre em produção (unseal lança) ou conteúdo inválido: tratado como "não abre".
    return null;
  }
}

/**
 * O que impede o INTEROS de emitir agora o boleto das cobranças no Bradesco (null = nada; 2b-2c-3): produção, credencial
 * da Cobrança, certificado de produção no cofre (abre, vale hoje, não autoassinado) e dados do contrato de cobrança de
 * produção. Lê o cofre; não chama o banco.
 */
export async function bradescoBillingReadiness(now: Date = new Date()): Promise<string | null> {
  const environment = bradescoEnvironment();
  const doc = environment === "producao" ? await getBradescoIntegration("producao") : null;
  return bradescoBillingBlocker({
    environment,
    missingCobranca: BRADESCO_ENV.cobranca.filter((n) => !hasEnv(n)),
    ...(doc?.certificate ? { certificate: { info: doc.certificate, opens: Boolean(openMaterial(doc)) } } : {}),
    ...(doc?.collection ? { collection: doc.collection } : {}),
    now,
  });
}

// ---------------------------------------------------------------------------
// Token (parte 2a): reaproveitado na hora de validade — em memória e cifrado no documento
// ---------------------------------------------------------------------------

const memoryTokens = new Map<string, { accessToken: string; expiresAt: string; fingerprint256: string }>();
const memoryKey = (environment: BankEnvironment, api: BankTokenApi) => `${environment}:${api}`;

async function clearTokenCache(environment: BankEnvironment): Promise<void> {
  for (const api of BANK_TOKEN_APIS) memoryTokens.delete(memoryKey(environment, api));
  const id = bankIntegrationId("bradesco", environment);
  if (await getById<BankIntegration>(COLLECTIONS.bankIntegrations, id)) await col(COLLECTIONS.bankIntegrations).doc(id).update({ tokenCache: FieldValue.delete(), updatedAt: nowIso() });
}

async function cacheToken(environment: BankEnvironment, api: BankTokenApi, token: BradescoToken, fingerprint256: string, now: Date): Promise<void> {
  const expiresAt = new Date(now.getTime() + token.expiresIn * 1000).toISOString();
  memoryTokens.set(memoryKey(environment, api), { accessToken: token.accessToken, expiresAt, fingerprint256 });
  await update<BankIntegration>(COLLECTIONS.bankIntegrations, bankIntegrationId("bradesco", environment), { tokenCache: { [api]: { sealed: seal(token.accessToken), expiresAt, fingerprint256 } } });
}

function credentialsOf(api: BankTokenApi): { clientId: string; clientSecret: string } | null {
  const names = BRADESCO_CREDENTIAL_ENV[api];
  const clientId = process.env[names.clientId]?.trim();
  const clientSecret = process.env[names.clientSecret]?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

type TokenRequester = (input: TokenRequest) => Promise<BradescoToken>;

/**
 * Token de acesso da API (só no servidor): o da memória ou o do cofre enquanto valem para o certificado atual; senão,
 * um novo do Bradesco (guardado nos dois). Lança BradescoError com a mensagem para quem opera.
 */
export async function getBradescoAccessToken(api: BankTokenApi, now: Date = new Date(), requestToken: TokenRequester = requestBradescoToken, options: { force?: boolean } = {}): Promise<string> {
  const environment = bradescoEnvironment();
  if (!environment) throw new BradescoError("Defina BRADESCO_AMBIENTE na Vercel (homologacao ou producao).", "configuracao");
  const doc = await getBradescoIntegration(environment);
  const material = openMaterial(doc);
  const fingerprint = doc?.certificate?.fingerprint256;
  if (!material || !fingerprint) throw new BradescoError("Envie o certificado digital em Administração › Integrações › Bradesco.", "configuracao");
  const memory = options.force ? undefined : memoryTokens.get(memoryKey(environment, api));
  if (memory && tokenStillValid(memory, fingerprint, now)) return memory.accessToken;
  const stored = options.force ? undefined : doc?.tokenCache?.[api];
  if (stored && tokenStillValid(stored, fingerprint, now)) {
    const accessToken = unseal(stored.sealed);
    if (accessToken) {
      memoryTokens.set(memoryKey(environment, api), { accessToken, expiresAt: stored.expiresAt, fingerprint256: fingerprint });
      return accessToken;
    }
  }
  const credentials = credentialsOf(api);
  if (!credentials) throw new BradescoError(`Faltam na Vercel: ${BRADESCO_CREDENTIAL_ENV[api].clientId} e ${BRADESCO_CREDENTIAL_ENV[api].clientSecret}.`, "configuracao");
  const token = await requestToken({ environment, material, ...credentials });
  await cacheToken(environment, api, token, fingerprint, now);
  return token.accessToken;
}

/** Intervalo mínimo entre dois «Testar conexão» (cada teste pede tokens novos ao banco). */
const TEST_COOLDOWN_MS = 30_000;

/**
 * «Testar conexão»: pede um token NOVO de cada API com credencial na Vercel, usando o certificado gravado — prova que o
 * banco aceita o certificado e as credenciais deste ambiente. Guarda o resultado (sem segredo) e o token obtido.
 */
export async function testBradescoConnection(actor: UserRef, now: Date = new Date(), requestToken: TokenRequester = requestBradescoToken): Promise<BankConnectionTest> {
  const environment = requireEnvironment();
  const doc = await getBradescoIntegration(environment);
  const material = openMaterial(doc);
  if (!doc?.certificate || !material) throw new BusinessError("Envie o certificado digital antes de testar a conexão");
  if (doc.lastTest && now.getTime() - Date.parse(doc.lastTest.at) < TEST_COOLDOWN_MS) throw new BusinessError("Aguarde alguns segundos antes de testar de novo");
  const apis = BANK_TOKEN_APIS.filter((api) => credentialsOf(api));
  if (apis.length === 0) throw new BusinessError("Faltam o Client ID e o Client Secret na Vercel");
  const results: BankConnectionTest["results"] = [];
  for (const api of apis) {
    try {
      const token = await requestToken({ environment, material, ...credentialsOf(api)! });
      await cacheToken(environment, api, token, doc.certificate.fingerprint256, now);
      results.push({ api, ok: true, message: `O Bradesco aceitou: token recebido (vale ${Math.round(token.expiresIn / 60)} min).`, expiresIn: token.expiresIn });
    } catch (error) {
      const message = error instanceof BradescoError ? error.message : "Falha inesperada ao pedir o token";
      if (!(error instanceof BradescoError)) console.error(`[bradesco] teste de conexão (${api}) falhou`, error instanceof Error ? error.message : error);
      results.push({ api, ok: false, message });
    }
  }
  const test: BankConnectionTest = { at: now.toISOString(), byId: actor.id, byName: actor.name, fingerprint256: doc.certificate.fingerprint256, results };
  await update<BankIntegration>(COLLECTIONS.bankIntegrations, bankIntegrationId("bradesco", environment), { lastTest: test });
  await audit(actor, `${actor.name} testou a conexão com o Bradesco (${environment}): ${results.map((r) => `${r.api} ${r.ok ? "ok" : "falhou"}`).join(", ")}`, {
    environment,
    action: "conexao_testada",
    results: results.map((r) => ({ api: r.api, ok: r.ok })),
  });
  return test;
}

// ---------------------------------------------------------------------------
// Cobrança com QR Code (parte 2b): dados do contrato e boleto de teste em homologação
// ---------------------------------------------------------------------------

export interface CollectionSettingsInput {
  beneficiaryDocument: string;
  /** Razão social e endereço do beneficiário (saem no PDF do boleto). */
  beneficiaryName: string;
  beneficiaryAddress: string;
  agency: string;
  account: string;
  wallet: number;
  species: number;
  finePct: number;
  interestMonthPct: number;
  chargesFromDays: number;
  writeOffDays: number;
  /** Dias antes do vencimento para registrar o boleto no banco (1 a 60); sem ele, 20. */
  emissionLeadDays?: number;
}

const between = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max;

/**
 * Grava os dados do contrato de cobrança (só em produção: em homologação o sandbox do Bradesco responde pelos dados de
 * teste dele, e o contrato real não teria efeito).
 */
export async function saveBradescoCollectionSettings(input: CollectionSettingsInput, actor: UserRef): Promise<BankCollectionSettings> {
  const environment = requireEnvironment();
  if (environment !== "producao") throw new BusinessError("Os dados do contrato são informados com o Bradesco em produção; em homologação o banco usa os dados de teste dele");
  const document = input.beneficiaryDocument.replace(/\D/g, "");
  const agency = input.agency.replace(/\D/g, "");
  const account = input.account.replace(/\D/g, "");
  if (!splitBeneficiaryDocument(document)) throw new BusinessError("CNPJ (ou CPF) do beneficiário inválido");
  const beneficiaryName = (input.beneficiaryName ?? "").replace(/\s+/g, " ").trim();
  const beneficiaryAddress = (input.beneficiaryAddress ?? "").replace(/\s+/g, " ").trim();
  if (beneficiaryName.length < 3) throw new BusinessError("Informe a razão social do beneficiário (sai no boleto)");
  if (beneficiaryName.length > BENEFICIARY_NAME_MAX) throw new BusinessError(`Razão social do beneficiário com até ${BENEFICIARY_NAME_MAX} caracteres`);
  if (beneficiaryAddress.length < 10) throw new BusinessError("Informe o endereço do beneficiário, com cidade, UF e CEP (sai no boleto)");
  if (beneficiaryAddress.length > BENEFICIARY_ADDRESS_MAX) throw new BusinessError(`Endereço do beneficiário com até ${BENEFICIARY_ADDRESS_MAX} caracteres`);
  if (agency.length < 1 || agency.length > 4) throw new BusinessError("Agência com até 4 dígitos, sem o dígito verificador");
  if (account.length < 1 || account.length > 7) throw new BusinessError("Conta de cobrança com até 7 dígitos, sem o dígito verificador");
  if (!Number.isInteger(input.wallet) || !between(input.wallet, 1, 99)) throw new BusinessError("Carteira inválida (normalmente 9)");
  if (!BOLETO_SPECIES[input.species]) throw new BusinessError("Espécie do título inválida");
  if (!between(input.finePct, 0, 20)) throw new BusinessError("Multa entre 0% e 20%");
  if (!between(input.interestMonthPct, 0, 10)) throw new BusinessError("Juros entre 0% e 10% ao mês");
  if (!Number.isInteger(input.chargesFromDays) || !between(input.chargesFromDays, 1, 30)) throw new BusinessError("Encargos a partir de 1 a 30 dias após o vencimento");
  if (!Number.isInteger(input.writeOffDays) || !between(input.writeOffDays, 0, 365)) throw new BusinessError("Baixa automática entre 0 (a do contrato) e 365 dias");
  const emissionLeadDays = input.emissionLeadDays ?? DEFAULT_EMISSION_LEAD_DAYS;
  if (!Number.isInteger(emissionLeadDays) || !between(emissionLeadDays, MIN_EMISSION_LEAD_DAYS, MAX_EMISSION_LEAD_DAYS)) {
    throw new BusinessError(`Registro no banco entre ${MIN_EMISSION_LEAD_DAYS} e ${MAX_EMISSION_LEAD_DAYS} dias antes do vencimento`);
  }
  const collection: BankCollectionSettings = {
    beneficiaryDocument: document,
    beneficiaryName,
    beneficiaryAddress,
    agency: agency.padStart(4, "0"),
    account: account.padStart(7, "0"),
    wallet: input.wallet,
    species: input.species,
    finePct: input.finePct,
    interestMonthPct: input.interestMonthPct,
    chargesFromDays: input.chargesFromDays,
    writeOffDays: input.writeOffDays,
    emissionLeadDays,
    updatedAt: nowIso(),
    updatedById: actor.id,
    updatedByName: actor.name,
  };
  await saveFields(environment, { collection });
  await audit(actor, `${actor.name} atualizou os dados da cobrança do Bradesco (${environment})`, { environment, action: "dados_cobranca", wallet: input.wallet, species: input.species, emissionLeadDays });
  return collection;
}

/** Dependências das chamadas à API de Cobrança do ambiente em uso (certificado do cofre e token da credencial). */
export async function bradescoCobrancaDeps(environment: BankEnvironment, requestToken: TokenRequester = requestBradescoToken): Promise<CobrancaDeps> {
  const material = openMaterial(await getBradescoIntegration(environment));
  if (!material) throw new BradescoError("Envie o certificado digital em Administração › Integrações › Bradesco.", "configuracao");
  return { environment, material, getToken: (force) => getBradescoAccessToken("cobranca", new Date(), requestToken, { force }) };
}

type Register = (deps: CobrancaDeps, payload: string) => ReturnType<typeof registerBoletoPayload>;

/** Final do Client ID da Cobrança (nunca o Secret) e se é a mesma credencial do Pix: para achar a aplicação no portal. */
function credentialHint(): { clientIdEnd?: string; sameCredentialAsPix?: boolean } {
  const cobranca = credentialsOf("cobranca");
  const pix = credentialsOf("pix");
  return cobranca ? { clientIdEnd: cobranca.clientId.slice(-4), sameCredentialAsPix: Boolean(pix && pix.clientId === cobranca.clientId) } : {};
}

/**
 * «Emitir boleto de teste» (só em homologação): manda ao sandbox do Bradesco o exemplo do cenário de sucesso da
 * Collection, exatamente como está nela (R$ 60,00, vencimento 20/02/2025, dados fictícios) — o sandbox parece
 * responder só aos exemplos prontos. Prova o caminho inteiro (certificado, token, chamada e leitura da resposta) e guarda
 * o resultado para o painel, inclusive a recusa, com o motivo do banco.
 */
export async function issueBradescoTestBoleto(actor: UserRef, now: Date = new Date(), deps: { register?: Register; cobrancaDeps?: CobrancaDeps } = {}): Promise<BankIssueTest> {
  const environment = requireEnvironment();
  if (environment !== "homologacao") throw new BusinessError("O boleto de teste só é emitido em homologação");
  const doc = await getBradescoIntegration(environment);
  if (!doc?.certificate) throw new BusinessError("Envie o certificado digital antes de emitir o boleto de teste");
  const example = SANDBOX_SUCCESS_EXAMPLE;
  const base: Omit<BankIssueTest, "ok"> = { at: now.toISOString(), byId: actor.id, byName: actor.name, dueDate: example.dueDate, amountCents: example.amountCents };
  let result: BankIssueTest;
  try {
    const registration = await (deps.register ?? registerBoletoPayload)(deps.cobrancaDeps ?? (await bradescoCobrancaDeps(environment)), example.body);
    result = { ...base, ok: true, registration };
  } catch (error) {
    if (!(error instanceof BradescoError)) console.error("[bradesco] boleto de teste falhou", error instanceof Error ? error.message : error);
    // O que o banco respondeu (sem segredo) vai para o painel e para o log do servidor, para o suporte.
    const diagnostic = error instanceof BradescoError && error.diagnostic ? { ...error.diagnostic, ...credentialHint() } : undefined;
    if (diagnostic) console.warn(`[bradesco] boleto de teste recusado (${environment}): ${JSON.stringify(diagnostic)}`);
    result = { ...base, ok: false, message: error instanceof BradescoError ? error.message : "Falha inesperada ao registrar o boleto de teste", ...(diagnostic ? { diagnostic } : {}) };
  }
  // update() do documento substitui o campo inteiro: a mescla (set com merge) manteria a linha digitável ou o
  // detalhe técnico do teste anterior no resultado novo.
  await col(COLLECTIONS.bankIntegrations).doc(bankIntegrationId("bradesco", environment)).update({ lastIssueTest: result, updatedAt: nowIso() });
  await audit(actor, `${actor.name} emitiu um boleto de teste no Bradesco (${environment}): ${result.ok ? "registrado" : "recusado"}`, {
    environment,
    action: "boleto_teste",
    ok: result.ok,
    ...(result.registration ? { nossoNumero: result.registration.nossoNumero, qrCode: Boolean(result.registration.pixCopiaECola) } : {}),
  });
  return result;
}

type TitleCalls = {
  consult?: typeof consultTitle;
  listPage?: typeof listPaidTitlesPage;
  writeOff?: typeof writeOffTitle;
  cobrancaDeps?: CobrancaDeps;
};

/** Resumo de uma consulta: situação, valor, vencimento, pagamento e baixa como o INTEROS leu. */
function describeConsultation(t: TitleConsultation): string {
  const money = (c: number) => formatCurrency(c / 100);
  const paid = t.paidCents || t.paidAt ? `pago${t.paidCents ? ` ${money(t.paidCents)}` : ""}${t.paidAt ? ` em ${formatDateKey(t.paidAt)}` : ""}` : t.situation === "pago" ? "sem o valor e a data do pagamento" : "";
  const writtenOff = t.writtenOffAt || t.writeOffText ? `baixa${t.writtenOffAt ? ` em ${formatDateKey(t.writtenOffAt)}` : ""}${t.writeOffText ? ` (${t.writeOffText})` : ""}` : "";
  return [
    `Situação ${t.statusText}`,
    t.amountCents !== undefined ? money(t.amountCents) : "",
    t.dueDate ? `vence ${formatDateKey(t.dueDate)}` : "",
    paid,
    writtenOff,
    t.linhaDigitavel ? "com linha digitável" : "sem linha digitável",
    t.pixCopiaECola ? "com Pix copia e cola" : "sem Pix copia e cola",
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * «Testar consulta, lista e baixa» (só em homologação): manda ao sandbox do Bradesco os exemplos que o simulador conhece
 * para as operações que vêm depois do registro — a consulta de um boleto em aberto, de um pago e de um baixado, a lista
 * dos pagos e a baixa — e guarda o resultado de cada uma para o painel, inclusive a recusa, com o motivo do banco. Prova
 * que a aplicação do portal tem esses recursos (a baixa fica em outro caminho da API, `/boleto/cobranca-baixa`) e que o
 * INTEROS entende as respostas: a consulta que o INTEROS lê com outra situação também fica com problema. Dados
 * fictícios do banco: nada de verdade é consultado nem baixado.
 */
export async function testBradescoTitleApis(actor: UserRef, now: Date = new Date(), deps: TitleCalls = {}): Promise<BankTitlesTest> {
  const environment = requireEnvironment();
  if (environment !== "homologacao") throw new BusinessError("O teste da consulta, da lista e da baixa só roda em homologação");
  const doc = await getBradescoIntegration(environment);
  if (!doc?.certificate) throw new BusinessError("Envie o certificado digital antes de testar");
  const cobranca = deps.cobrancaDeps ?? (await bradescoCobrancaDeps(environment));
  const ex = SANDBOX_TITLE_EXAMPLES;
  const run = async (api: TitleTestApi, call: () => Promise<{ ok: boolean; message: string }>): Promise<BankTitlesTest["results"][number]> => {
    try {
      return { api, ...(await call()) };
    } catch (error) {
      if (!(error instanceof BradescoError)) console.error(`[bradesco] teste da ${api} falhou`, error instanceof Error ? error.message : error);
      const diagnostic = error instanceof BradescoError && error.diagnostic ? { ...error.diagnostic, ...credentialHint() } : undefined;
      if (diagnostic) console.warn(`[bradesco] teste da ${api} recusado (${environment}): ${JSON.stringify(diagnostic)}`);
      return { api, ok: false, message: error instanceof BradescoError ? error.message : "Falha inesperada no teste", ...(diagnostic ? { diagnostic } : {}) };
    }
  };
  // A consulta só está certa se o INTEROS lê a situação do exemplo (em aberto, pago ou baixado).
  const consultation = (api: TitleTestApi, example: { body: string; nossoNumero: string; expected: BankTitleSituation }) =>
    run(api, async () => {
      const t = await (deps.consult ?? consultTitle)(cobranca, example.body, example.nossoNumero);
      const summary = describeConsultation(t);
      if (t.situation === example.expected) return { ok: true, message: summary };
      return {
        ok: false,
        message: `O banco respondeu, mas o INTEROS leu o boleto como ${TITLE_SITUATION_LABELS[t.situation]}${t.statusCode !== undefined ? ` (código ${t.statusCode})` : ""}, e o exemplo é de boleto ${TITLE_SITUATION_LABELS[example.expected]}: ${summary}`,
      };
    });
  const results = [
    await consultation("consulta", ex.consulta),
    await consultation("consulta_paga", ex.consultaPaga),
    await consultation("consulta_baixada", ex.consultaBaixada),
    await run("lista", async () => {
      const page = await (deps.listPage ?? listPaidTitlesPage)(cobranca, ex.lista.body);
      const viaPix = page.titles.filter((t) => t.viaPix).length;
      return { ok: true, message: `${page.titles.length} boleto(s) pago(s) na primeira página${viaPix ? ` (${viaPix} pelo Pix)` : ""}${page.more ? "; o banco tem mais páginas" : ""}` };
    }),
    await run("baixa", async () => {
      const w = await (deps.writeOff ?? writeOffTitle)(cobranca, ex.baixa.body);
      return { ok: true, message: `Baixa aceita: ${titleStatusLabel(w.statusCode)}${w.previousStatusCode !== undefined ? ` (antes: ${titleStatusLabel(w.previousStatusCode)})` : ""}` };
    }),
  ];
  const test: BankTitlesTest = { at: now.toISOString(), byId: actor.id, byName: actor.name, results };
  // Substitui o teste anterior por inteiro (como o boleto de teste).
  await col(COLLECTIONS.bankIntegrations).doc(bankIntegrationId("bradesco", environment)).update({ lastTitlesTest: test, updatedAt: nowIso() });
  await audit(actor, `${actor.name} testou a consulta, a lista e a baixa no Bradesco (${environment}): ${results.map((r) => `${r.api} ${r.ok ? "ok" : "com problema"}`).join(", ")}`, {
    environment,
    action: "teste_consulta_lista_baixa",
    ...Object.fromEntries(results.map((r) => [r.api, r.ok])),
  });
  return test;
}

export interface BradescoAdminSummary {
  environment: BankEnvironment | null;
  environmentSet: boolean;
  /** As cinco variáveis da Vercel e se estão preenchidas (nunca o valor). */
  variables: { name: string; set: boolean }[];
  certificate?: BankCertificateInfo & { state: CertificateState; daysLeft: number; opens: boolean; pem?: string };
  pixKey?: BankPixKey;
  /** Último «Testar conexão» e se foi feito com o certificado atual. */
  lastTest?: BankConnectionTest & { current: boolean };
  /** APIs com Client ID e Secret na Vercel (as que o teste confere). */
  testableApis: BankTokenApi[];
  collection?: BankCollectionSettings;
  lastIssueTest?: BankIssueTest;
  lastTitlesTest?: BankTitlesTest;
  readiness: ReadinessItem[];
}

/** Resumo do painel do Bradesco em Administração › Integrações. */
export async function getBradescoAdminSummary(now: Date = new Date()): Promise<BradescoAdminSummary> {
  const environment = bradescoEnvironment();
  const environmentSet = hasEnv(BRADESCO_ENV.ambiente);
  const names = [BRADESCO_ENV.ambiente, ...BRADESCO_ENV.pix, ...BRADESCO_ENV.cobranca];
  const doc = environment ? await getBradescoIntegration(environment) : null;
  const opens = Boolean(openMaterial(doc));
  const certificate = doc?.certificate ? { ...doc.certificate, ...certificateState(doc.certificate, now), opens, ...(doc.certificatePem ? { pem: doc.certificatePem } : {}) } : undefined;
  return {
    environment,
    environmentSet,
    variables: names.map((name) => ({ name, set: hasEnv(name) })),
    ...(certificate ? { certificate } : {}),
    ...(doc?.pixKey ? { pixKey: doc.pixKey } : {}),
    ...(doc?.lastTest ? { lastTest: { ...doc.lastTest, current: doc.lastTest.fingerprint256 === doc.certificate?.fingerprint256 } } : {}),
    testableApis: BANK_TOKEN_APIS.filter((api) => credentialsOf(api)),
    ...(doc?.collection ? { collection: doc.collection } : {}),
    ...(doc?.lastIssueTest ? { lastIssueTest: doc.lastIssueTest } : {}),
    ...(doc?.lastTitlesTest ? { lastTitlesTest: doc.lastTitlesTest } : {}),
    readiness: bradescoReadiness({
      environmentSet,
      environment,
      missingPix: BRADESCO_ENV.pix.filter((n) => !hasEnv(n)),
      missingCobranca: BRADESCO_ENV.cobranca.filter((n) => !hasEnv(n)),
      ...(doc?.certificate ? { certificate: { info: doc.certificate, opens } } : {}),
      ...(doc?.pixKey ? { pixKey: doc.pixKey } : {}),
      ...(doc?.lastTest ? { lastTest: doc.lastTest } : {}),
      ...(doc?.collection ? { collection: doc.collection } : {}),
      ...(doc?.lastIssueTest ? { lastIssueTest: doc.lastIssueTest } : {}),
      now,
    }),
  };
}
