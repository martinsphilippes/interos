/**
 * Integração bancária (docs/integracao-bradesco.md): regras puras, sem rede e sem segredo — ambiente, chave Pix no
 * formato do DICT, situação do certificado digital pela validade, CNPJ do e-CNPJ e a lista do que falta para ligar o
 * Bradesco (Administração › Integrações).
 */
import { isValidCnpj, isValidCpf } from "./documents";
import type { BaseEntity } from "./types";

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
  sourceFormat: "pfx" | "pem";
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
  key: "ambiente" | "credenciais_pix" | "credenciais_cobranca" | "certificado" | "cadastro_banco" | "chave_pix" | "emissao";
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
  now: Date;
}

const VERCEL = "Vercel → projeto INTEROS → Settings → Environment Variables (depois, um novo deploy)";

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
  items.push(credentials("credenciais_cobranca", "Credenciais da API de Cobrança (boleto)", input.missingCobranca));

  const cert = input.certificate;
  if (!cert) {
    items.push({ key: "certificado", label: "Certificado digital", status: "pendente", detail: "Envie o certificado digital da empresa (.pfx e a senha) aqui embaixo. Sem ele o banco não aceita nenhuma chamada." });
  } else if (!cert.opens) {
    items.push({ key: "certificado", label: "Certificado digital", status: "atencao", detail: "O certificado gravado não abre mais (a chave do cofre mudou): envie o certificado de novo." });
  } else {
    const { state, daysLeft } = certificateState(cert.info, input.now);
    const productionWarning = input.environment === "producao" && !cert.info.icpBrasil ? " Em produção o Bradesco pede certificado ICP-Brasil (A1)." : "";
    if (state === "vencido") items.push({ key: "certificado", label: "Certificado digital", status: "atencao", detail: "Certificado vencido: envie o novo e cadastre a parte pública dele no Bradesco." });
    else if (state === "ainda_nao_vale") items.push({ key: "certificado", label: "Certificado digital", status: "atencao", detail: "O certificado ainda não começou a valer." });
    else if (state === "vence_em_breve")
      items.push({ key: "certificado", label: "Certificado digital", status: "atencao", detail: `Vence em ${daysLeft} dia(s): providencie o novo e cadastre-o no Bradesco antes.${productionWarning}` });
    else items.push({ key: "certificado", label: "Certificado digital", status: productionWarning ? "atencao" : "ok", detail: `${cert.info.subject} · vence em ${daysLeft} dias.${productionWarning}` });
  }
  items.push({
    key: "cadastro_banco",
    label: "Certificado cadastrado no Bradesco",
    status: "aguardando",
    detail: cert ? "Baixe a parte pública (.pem) e cadastre no Bradesco, na aplicação de cada API. O «Testar conexão» vai confirmar." : "Depois de enviar o certificado, baixe a parte pública e cadastre no Bradesco.",
  });
  items.push(
    input.pixKey
      ? { key: "chave_pix", label: "Chave Pix que recebe", status: "ok", detail: `${PIX_KEY_TYPE_LABELS[input.pixKey.type]}: ${input.pixKey.value}.` }
      : { key: "chave_pix", label: "Chave Pix que recebe", status: "pendente", detail: "Informe a chave Pix da conta Bradesco que vai receber (CNPJ, e-mail, telefone ou aleatória)." },
  );
  items.push({
    key: "emissao",
    label: "Emissão de Pix e boleto pelo INTEROS",
    status: "aguardando",
    detail: "Aguardando a documentação técnica do Bradesco (APIs de Pix e de Cobrança). Até lá, os boletos e Pix continuam emitidos no banco e registrados à mão.",
  });
  return items;
}
