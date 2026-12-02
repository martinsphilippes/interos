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
import { seal, unseal } from "@/server/integrations/vault";
import { generateSelfSignedCertificate, readCertificate, type CertificateMaterial, type CertificateUpload } from "./certificate";
import { BRADESCO_CREDENTIAL_ENV, BradescoError, requestBradescoToken, tokenStillValid, type BradescoToken, type TokenRequest } from "./client";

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
export async function getBradescoAccessToken(api: BankTokenApi, now: Date = new Date(), requestToken: TokenRequester = requestBradescoToken): Promise<string> {
  const environment = bradescoEnvironment();
  if (!environment) throw new BradescoError("Defina BRADESCO_AMBIENTE na Vercel (homologacao ou producao).", "configuracao");
  const doc = await getBradescoIntegration(environment);
  const material = openMaterial(doc);
  const fingerprint = doc?.certificate?.fingerprint256;
  if (!material || !fingerprint) throw new BradescoError("Envie o certificado digital em Administração › Integrações › Bradesco.", "configuracao");
  const memory = memoryTokens.get(memoryKey(environment, api));
  if (memory && tokenStillValid(memory, fingerprint, now)) return memory.accessToken;
  const stored = doc?.tokenCache?.[api];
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
    readiness: bradescoReadiness({
      environmentSet,
      environment,
      missingPix: BRADESCO_ENV.pix.filter((n) => !hasEnv(n)),
      missingCobranca: BRADESCO_ENV.cobranca.filter((n) => !hasEnv(n)),
      ...(doc?.certificate ? { certificate: { info: doc.certificate, opens } } : {}),
      ...(doc?.pixKey ? { pixKey: doc.pixKey } : {}),
      ...(doc?.lastTest ? { lastTest: doc.lastTest } : {}),
      now,
    }),
  };
}
