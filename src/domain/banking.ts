/**
 * Integração bancária (docs/integracao-bradesco.md): regras puras, sem rede e sem segredo — ambiente, chave Pix no
 * formato do DICT, situação do certificado digital pela validade, CNPJ do e-CNPJ e a lista do que falta para ligar o
 * Bradesco (Administração › Integrações).
 */
import { isValidCnpj, isValidCpf } from "./documents";
import type { BaseEntity } from "./types";
import type { BankCollectionSettings, BankIssueTest } from "./bradesco-cobranca";
import type { BankTitlesTest } from "./bradesco-titulos";

export const BANK_ENVIRONMENTS = ["homologacao", "producao"] as const;
export type BankEnvironment = (typeof BANK_ENVIRONMENTS)[number];
export const BANK_ENVIRONMENT_LABELS: Record<BankEnvironment, string> = { homologacao: "Homologação", producao: "Produção" };

/** Ambiente lido da variável (aceita acento e maiúsculas); null quando vazio ou desconhecido. */
export function parseBankEnvironment(raw: string | undefined | null): BankEnvironment | null {
  const value = (raw ?? "")
    .trim()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
  return (BANK_ENVIRONMENTS as readonly string[]).includes(value) ? (value as BankEnvironment) : null;
}

export type Bank = "bradesco";

/** Id do documento em `bank_integrations`: um por banco e ambiente (homologação e produção nunca se misturam). */
export const bankIntegrationId = (bank: Bank, environment: BankEnvironment): string => `${bank}__${environment}`;

// ---------------------------------------------------------------------------
// Chave Pix (formatos do DICT)
// ---------------------------------------------------------------------------

export const PIX_KEY_TYPES = ["cpf", "cnpj", "email", "telefone", "aleatoria"] as const;
export type PixKeyType = (typeof PIX_KEY_TYPES)[number];
export const PIX_KEY_TYPE_LABELS: Record<PixKeyType, string> = { cpf: "CPF", cnpj: "CNPJ", email: "E-mail", telefone: "Telefone", aleatoria: "Chave aleatória" };

export type PixKeyResult = { ok: true; value: string; type: PixKeyType } | { ok: false; error: string };

const EVP = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const INVALID_KEY = "Chave Pix inválida: use CPF, CNPJ, e-mail, telefone (começando com +55) ou a chave aleatória";

/**
 * Normaliza a chave como o DICT guarda: CPF e CNPJ só com dígitos (dígitos verificadores conferidos), e-mail em
 * minúsculas (até 77 caracteres), telefone +55 + DDD + número, aleatória (EVP) como UUID em minúsculas. Telefone
 * precisa começar com +55: sem ele, 11 dígitos são lidos como CPF.
 */
export function normalizePixKey(raw: string): PixKeyResult {
  const v = raw.trim();
  if (!v) return { ok: false, error: "Informe a chave Pix" };
  if (EVP.test(v)) return { ok: true, value: v.toLowerCase(), type: "aleatoria" };
  if (v.includes("@")) {
    const email = v.toLowerCase();
    if (email.length > 77 || !EMAIL.test(email)) return { ok: false, error: "E-mail inválido para chave Pix (até 77 caracteres)" };
    return { ok: true, value: email, type: "email" };
  }
  if (v.startsWith("+")) {
    const phone = `+${v.slice(1).replace(/[\s().-]/g, "")}`;
    if (!/^\+55\d{10,11}$/.test(phone)) return { ok: false, error: "Telefone no formato +55, DDD e número (ex.: +5511987654321)" };
    return { ok: true, value: phone, type: "telefone" };
  }
  if (/[^\d.\-/\s]/.test(v)) return { ok: false, error: INVALID_KEY };
  const digits = v.replace(/\D/g, "");
  if (digits.length === 11) return isValidCpf(digits) ? { ok: true, value: digits, type: "cpf" } : { ok: false, error: "CPF inválido (para telefone, comece com +55)" };
  if (digits.length === 14) return isValidCnpj(digits) ? { ok: true, value: digits, type: "cnpj" } : { ok: false, error: "CNPJ inválido" };
  return { ok: false, error: INVALID_KEY };
}

// ---------------------------------------------------------------------------
// Certificado digital (mTLS)
// ---------------------------------------------------------------------------

/** Dados públicos do certificado enviado (a chave privada fica cifrada em `certificateSealed`). */
export interface BankCertificateInfo {
  /** Nome comum (CN) do titular. */
  subject: string;
  /** Nome comum (CN) de quem emitiu. */
  issuer: string;
  /** CNPJ do titular, quando o nome comum segue o padrão do e-CNPJ ("RAZÃO SOCIAL:CNPJ"). */
  cnpj?: string;
  serialNumber: string;
  fingerprint256: string;
  validFrom: string;
  validTo: string;
  keyBits: number;
  selfSigned: boolean;
  /** Emitido por uma AC da ICP-Brasil (O=ICP-Brasil no emissor). */
  icpBrasil: boolean;
  /** pfx/pem = enviado pela tela; gerado = autoassinado gerado pelo INTEROS (só homologação). */
  sourceFormat: "pfx" | "pem" | "gerado";
  uploadedAt: string;
  uploadedById: string;
  uploadedByName: string;
}

export interface BankPixKey {
  value: string;
  type: PixKeyType;
  updatedAt: string;
  updatedById: string;
  updatedByName: string;
}

/** APIs do Bradesco com credencial própria (Client ID/Secret na Vercel). */
export const BANK_TOKEN_APIS = ["cobranca", "pix"] as const;
export type BankTokenApi = (typeof BANK_TOKEN_APIS)[number];
export const BANK_TOKEN_API_LABELS: Record<BankTokenApi, string> = { cobranca: "Cobrança com QR Code", pix: "Pix" };

/** Resultado do «Testar conexão» (pedido do token com o certificado), sem nenhum segredo. */
export interface BankConnectionTest {
  at: string;
  byId: string;
  byName: string;
  /** Impressão digital do certificado usado no teste (o resultado só vale para ele). */
  fingerprint256?: string;
  results: { api: BankTokenApi; ok: boolean; message: string; expiresIn?: number }[];
}

/** Token em cache (cifrado): o Bradesco pede para reaproveitar o token na hora de validade. */
export interface BankCachedToken {
  sealed: string;
  expiresAt: string;
  fingerprint256: string;
}

/** Documento de `bank_integrations` (id `<banco>__<ambiente>`). */
export interface BankIntegration extends BaseEntity {
  bank: Bank;
  environment: BankEnvironment;
  /** Chave privada, certificado e cadeia (PEM, em JSON), cifrados no cofre. Nunca sai do servidor. */
  certificateSealed?: string;
  certificate?: BankCertificateInfo;
  /** Parte pública do certificado (PEM): não é segredo; é o que se cadastra no banco. */
  certificatePem?: string;
  pixKey?: BankPixKey;
  lastTest?: BankConnectionTest;
  tokenCache?: Partial<Record<BankTokenApi, BankCachedToken>>;
  /** Dados do contrato de cobrança (agência, conta, carteira, regras do boleto). */
  collection?: BankCollectionSettings;
  /** Último «Emitir boleto de teste» (homologação). */
  lastIssueTest?: BankIssueTest;
  /** Último «Testar consulta, lista e baixa» (homologação). */
  lastTitlesTest?: BankTitlesTest;
}

/** Dias antes do vencimento em que o certificado passa a pedir atenção. */
export const CERTIFICATE_WARNING_DAYS = 30;
export type CertificateState = "valido" | "vence_em_breve" | "vencido" | "ainda_nao_vale";
export const CERTIFICATE_STATE_LABELS: Record<CertificateState, string> = { valido: "Válido", vence_em_breve: "Vence em breve", vencido: "Vencido", ainda_nao_vale: "Ainda não vale" };

const DAY_MS = 86_400_000;

/** Situação pela validade; `daysLeft` = dias inteiros até o vencimento (negativo depois dele). */
export function certificateState(info: Pick<BankCertificateInfo, "validFrom" | "validTo">, now: Date): { state: CertificateState; daysLeft: number } {
  const to = Date.parse(info.validTo);
  const daysLeft = Math.floor((to - now.getTime()) / DAY_MS);
  if (to <= now.getTime()) return { state: "vencido", daysLeft };
  if (Date.parse(info.validFrom) > now.getTime()) return { state: "ainda_nao_vale", daysLeft };
  return { state: daysLeft < CERTIFICATE_WARNING_DAYS ? "vence_em_breve" : "valido", daysLeft };
}

/**
 * Regras do Bradesco para o certificado do mTLS (Manual do Desenvolvedor "mTLS" v1.0.0, 06/07/2026): validade entre
 * 2 meses e 3 anos; razão social + CNPJ no nome comum (CN); em produção, emitido por uma autoridade certificadora
 * (autoassinado só em homologação).
 */
export const CERTIFICATE_MIN_VALIDITY_DAYS = 60;
export const CERTIFICATE_MAX_VALIDITY_DAYS = 3 * 365 + 1;

/** Problemas do certificado frente às regras do Bradesco (vazio = atende). */
export function certificateRuleIssues(info: Pick<BankCertificateInfo, "validFrom" | "validTo" | "cnpj" | "selfSigned">, environment: BankEnvironment | null): string[] {
  const issues: string[] = [];
  const days = (Date.parse(info.validTo) - Date.parse(info.validFrom)) / DAY_MS;
  if (days < CERTIFICATE_MIN_VALIDITY_DAYS || days > CERTIFICATE_MAX_VALIDITY_DAYS) issues.push("A validade do certificado precisa ficar entre 2 meses e 3 anos.");
  if (!info.cnpj) issues.push("O nome (CN) do certificado precisa ter a razão social e o CNPJ (ex.: EMPRESA LTDA:12345678000199).");
  if (environment === "producao" && info.selfSigned) issues.push("Em produção o Bradesco exige certificado emitido por uma autoridade certificadora (o e-CNPJ A1 serve).");
  return issues;
}

/** Limite do nome comum (X.520): 64 caracteres. */
const CN_MAX = 64;

/**
 * Texto só com ASCII imprimível: sem acentos (É → E, Ç → C) e sem outros caracteres fora do ASCII. Nomes de
 * certificado com acento quebram leitores rígidos de X.509, e o cadastro do CNPJ guarda o nome sem acento.
 */
export function foldToAscii(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Nome comum no padrão "RAZÃO SOCIAL:CNPJ", em maiúsculas sem acento (cortado para caber em 64 caracteres). */
export function companyCommonName(legalName: string, cnpj: string): string {
  const digits = cnpj.replace(/\D/g, "");
  const name = foldToAscii(legalName).toUpperCase();
  return `${name.slice(0, CN_MAX - digits.length - 1).trim()}:${digits}`;
}

/** CNPJ do e-CNPJ da ICP-Brasil: o nome comum termina em ":<CNPJ>" (14 dígitos, verificadores conferidos). */
export function cnpjFromCommonName(commonName: string): string | undefined {
  const match = /:(\d{14})\s*$/.exec(commonName);
  return match && isValidCnpj(match[1]) ? match[1] : undefined;
}

// ---------------------------------------------------------------------------
// O que falta para ligar o Bradesco
// ---------------------------------------------------------------------------

export type ReadinessStatus = "ok" | "pendente" | "atencao" | "aguardando";

export interface ReadinessItem {
  key: "ambiente" | "credenciais_pix" | "credenciais_cobranca" | "certificado" | "cadastro_banco" | "dados_cobranca" | "chave_pix" | "emissao";
  label: string;
  status: ReadinessStatus;
  /** O que está feito ou o próximo passo, em linguagem simples. */
  detail: string;
}

export interface BradescoReadinessInput {
  /** BRADESCO_AMBIENTE preenchida (mesmo com valor inválido). */
  environmentSet: boolean;
  environment: BankEnvironment | null;
  /** Variáveis de credencial ausentes na Vercel (só os nomes). */
  missingPix: string[];
  missingCobranca: string[];
  certificate?: { info: BankCertificateInfo; opens: boolean };
  pixKey?: BankPixKey;
  /** Último «Testar conexão» (vale só se foi feito com o certificado atual). */
  lastTest?: BankConnectionTest;
  /** Dados do contrato de cobrança e o último boleto de teste. */
  collection?: BankCollectionSettings;
  lastIssueTest?: BankIssueTest;
  now: Date;
}

const VERCEL = "Vercel → projeto INTEROS → Settings → Environment Variables (depois, um novo deploy)";

const BRADESCO_PANEL = "Administração › Integrações › Bradesco";

export interface BradescoBillingInput {
  environment: BankEnvironment | null;
  /** Variáveis da credencial da API de Cobrança ausentes na Vercel (só os nomes). */
  missingCobranca: string[];
  /** Certificado do ambiente de produção (`bank_integrations` bradesco__producao). */
  certificate?: { info: Pick<BankCertificateInfo, "validFrom" | "validTo" | "selfSigned">; opens: boolean };
  /** Dados do contrato de cobrança de produção. */
  collection?: BankCollectionSettings;
  now: Date;
}

const dayBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * Por que o INTEROS NÃO pode emitir agora o boleto das cobranças no Bradesco (null = pode) — 2b-2c-3. Só em produção
 * (RN1: homologação nunca emite boleto de cobrança real), com a credencial da Cobrança, o certificado de produção que
 * abre, vale hoje e não é autoassinado, e os dados do contrato de cobrança de produção. Quem emite confere isto antes
 * de chamar o banco: faltando algo, a emissão recusa com esta mensagem e nada sai do INTEROS.
 */
export function bradescoBillingBlocker(input: BradescoBillingInput): string | null {
  if (input.environment !== "producao") {
    return "O INTEROS só emite o boleto das cobranças com o Bradesco em produção (BRADESCO_AMBIENTE=producao): em homologação o banco responde só aos exemplos prontos";
  }
  if (input.missingCobranca.length > 0) return `Falta na Vercel a credencial da API de Cobrança: ${input.missingCobranca.join(", ")}`;
  const cert = input.certificate;
  if (!cert) return `Falta o certificado de produção: envie o certificado digital A1 da empresa (.pfx e a senha) em ${BRADESCO_PANEL}`;
  if (!cert.opens) return `Falta o certificado de produção: o certificado gravado não abre mais (a chave do cofre mudou) — envie-o de novo em ${BRADESCO_PANEL}`;
  const { state } = certificateState(cert.info, input.now);
  if (state === "vencido") return `O certificado de produção venceu em ${dayBr(cert.info.validTo)}: envie o novo em ${BRADESCO_PANEL} e cadastre a parte pública dele no Bradesco`;
  if (state === "ainda_nao_vale") return `O certificado de produção só começa a valer em ${dayBr(cert.info.validFrom)}`;
  if (cert.info.selfSigned) return `O certificado de produção é autoassinado: em produção o Bradesco exige o certificado A1 emitido por uma autoridade certificadora ICP-Brasil (e-CNPJ A1) — envie-o em ${BRADESCO_PANEL}`;
  if (!input.collection) return `Faltam os dados do contrato de cobrança: informe a agência, a conta de cobrança, a carteira e as regras do boleto em ${BRADESCO_PANEL} (produção)`;
  return null;
}

/** Lista, na ordem em que se faz, do que está pronto e do que falta para emitir Pix e boleto pelo Bradesco. */
export function bradescoReadiness(input: BradescoReadinessInput): ReadinessItem[] {
  const items: ReadinessItem[] = [];
  items.push(
    input.environment
      ? { key: "ambiente", label: "Ambiente", status: "ok", detail: `${BANK_ENVIRONMENT_LABELS[input.environment]}${input.environment === "homologacao" ? ": testes, nada é cobrado de verdade" : ""}.` }
      : {
          key: "ambiente",
          label: "Ambiente",
          status: input.environmentSet ? "atencao" : "pendente",
          detail: `${input.environmentSet ? "Valor não reconhecido em BRADESCO_AMBIENTE" : "Falta BRADESCO_AMBIENTE"}: use homologacao (testes) ou producao. ${VERCEL}.`,
        },
  );
  const credentials = (key: "credenciais_pix" | "credenciais_cobranca", label: string, missing: string[]): ReadinessItem =>
    missing.length === 0 ? { key, label, status: "ok", detail: "Client ID e Client Secret na Vercel." } : { key, label, status: "pendente", detail: `Falta na Vercel: ${missing.join(", ")}.` };
  items.push(credentials("credenciais_pix", "Credenciais da API Pix", input.missingPix));
  items.push(credentials("credenciais_cobranca", "Credenciais da API Cobrança com QR Code (boleto)", input.missingCobranca));

  const cert = input.certificate;
  if (!cert) {
    items.push({ key: "certificado", label: "Certificado digital", status: "pendente", detail: "Envie o certificado digital da empresa (.pfx e a senha) aqui embaixo. Sem ele o banco não aceita nenhuma chamada." });
  } else if (!cert.opens) {
    items.push({ key: "certificado", label: "Certificado digital", status: "atencao", detail: "O certificado gravado não abre mais (a chave do cofre mudou): envie o certificado de novo." });
  } else {
    const { state, daysLeft } = certificateState(cert.info, input.now);
    const issues = certificateRuleIssues(cert.info, input.environment);
    const rules = issues.length ? ` ${issues.join(" ")}` : "";
    if (state === "vencido") items.push({ key: "certificado", label: "Certificado digital", status: "atencao", detail: "Certificado vencido: envie o novo e cadastre a parte pública dele no Bradesco." });
    else if (state === "ainda_nao_vale") items.push({ key: "certificado", label: "Certificado digital", status: "atencao", detail: "O certificado ainda não começou a valer." });
    else if (state === "vence_em_breve")
      items.push({ key: "certificado", label: "Certificado digital", status: "atencao", detail: `Vence em ${daysLeft} dia(s): providencie o novo e cadastre-o no Bradesco antes.${rules}` });
    else items.push({ key: "certificado", label: "Certificado digital", status: issues.length ? "atencao" : "ok", detail: `${cert.info.subject} · vence em ${daysLeft} dias.${rules}` });
  }
  const test = cert && input.lastTest && input.lastTest.fingerprint256 === cert.info.fingerprint256 ? input.lastTest : undefined;
  const failed = test?.results.filter((r) => !r.ok) ?? [];
  items.push(
    test && test.results.length > 0 && failed.length === 0
      ? { key: "cadastro_banco", label: "Bradesco aceitou o certificado e as credenciais", status: "ok", detail: `Conferido no «Testar conexão» (${test.results.map((r) => BANK_TOKEN_API_LABELS[r.api]).join(" e ")}).` }
      : test && failed.length > 0
        ? { key: "cadastro_banco", label: "Bradesco aceitou o certificado e as credenciais", status: "atencao", detail: failed.map((r) => `${BANK_TOKEN_API_LABELS[r.api]}: ${r.message}`).join(" ") }
        : {
            key: "cadastro_banco",
            label: "Bradesco aceitou o certificado e as credenciais",
            status: "aguardando",
            detail: cert
              ? "A credencial (Client ID e Secret) precisa ter sido gerada no portal do Bradesco com a parte pública deste certificado (o .cer em base64). Se foi gerada com outro, gere credenciais novas com este e atualize-as na Vercel. Depois, use «Testar conexão»."
              : "Depois de enviar o certificado, cadastre a parte pública no portal do Bradesco e use «Testar conexão».",
          },
  );
  items.push(
    input.environment === "homologacao"
      ? { key: "dados_cobranca", label: "Dados do contrato de cobrança", status: "ok", detail: "Em homologação o Bradesco usa os dados de teste dele. Ao ativar a produção, o painel pede a agência, a conta de cobrança e a carteira do contrato (o gerente informa)." }
      : input.collection
        ? input.collection.beneficiaryName && input.collection.beneficiaryAddress
          ? { key: "dados_cobranca", label: "Dados do contrato de cobrança", status: "ok", detail: `${input.collection.beneficiaryName} · agência ${input.collection.agency} · conta ${input.collection.account} · carteira ${String(input.collection.wallet).padStart(2, "0")}.` }
          : {
              key: "dados_cobranca",
              label: "Dados do contrato de cobrança",
              status: "atencao",
              detail: `Agência ${input.collection.agency} · conta ${input.collection.account} · carteira ${String(input.collection.wallet).padStart(2, "0")}. Falta a razão social e o endereço do beneficiário, que saem no PDF do boleto: salve os dados da cobrança de novo com eles.`,
            }
        : { key: "dados_cobranca", label: "Dados do contrato de cobrança", status: "pendente", detail: "Informe o CNPJ, a razão social e o endereço do beneficiário, a agência, a conta de cobrança e a carteira (o gerente informa) e as regras do boleto." },
  );
  items.push(
    input.pixKey
      ? { key: "chave_pix", label: "Chave Pix do QR Code", status: "ok", detail: `${PIX_KEY_TYPE_LABELS[input.pixKey.type]}: ${input.pixKey.value} (precisa estar vinculada pelo gerente à negociação de cobrança).` }
      : { key: "chave_pix", label: "Chave Pix do QR Code", status: "aguardando", detail: "O QR Code usa a chave Pix que o gerente vincular à negociação de cobrança. Informe-a aqui para conferência." },
  );
  if (input.environment === "producao") {
    // 2b-2c-3: em produção, a emissão pelas cobranças está ligada quando não falta nada (a mesma regra que a emissão usa).
    const blocker = bradescoBillingBlocker({ environment: input.environment, missingCobranca: input.missingCobranca, certificate: input.certificate, collection: input.collection, now: input.now });
    items.push(
      blocker
        ? { key: "emissao", label: "Emissão do boleto pelas cobranças", status: "pendente", detail: `Ainda não emite: ${blocker}. Até lá, os boletos continuam emitidos no banco e registrados à mão.` }
        : {
            key: "emissao",
            label: "Emissão do boleto pelas cobranças",
            status: "ok",
            detail:
              "Ligada: o INTEROS registra no Bradesco o boleto com QR Code de cada cobrança (antes do vencimento, pela emissão automática, ou na hora por «Emitir no banco»), consulta, concilia os pagamentos e baixa. Se ainda não fez, use «Testar conexão» antes do primeiro boleto.",
          },
    );
    return items;
  }
  const issue = input.lastIssueTest;
  items.push({
    key: "emissao",
    label: "Emissão do boleto com QR Code",
    status: issue && !issue.ok ? "atencao" : "aguardando",
    detail: issue?.ok
      ? `Boleto de teste emitido em homologação (nosso número ${issue.registration?.nossoNumero ?? "—"}${issue.registration?.pixCopiaECola ? ", com QR Code" : ", sem QR Code"}). A emissão pelas cobranças liga em produção (BRADESCO_AMBIENTE=producao, certificado A1 de produção e dados do contrato de cobrança).`
      : issue
        ? `O último boleto de teste foi recusado: ${issue.message ?? "sem detalhe"}`
        : "Use «Emitir boleto de teste» (homologação) para ver o banco registrar um boleto com QR Code. Em homologação o INTEROS não emite o boleto das cobranças: isso liga só em produção.",
  });
  return items;
}
