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
  bankIntegrationId,
  bradescoReadiness,
  certificateState,
  normalizePixKey,
  parseBankEnvironment,
  type BankCertificateInfo,
  type BankEnvironment,
  type BankIntegration,
  type BankPixKey,
  type CertificateState,
  type ReadinessItem,
} from "@/domain/banking";
import { seal, unseal } from "@/server/integrations/vault";
import { readCertificate, type CertificateMaterial, type CertificateUpload } from "./certificate";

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

/** Confere e grava o certificado do ambiente em uso (substitui o anterior). Devolve os dados públicos. */
export async function saveBradescoCertificate(upload: CertificateUpload, actor: UserRef, now: Date = new Date()): Promise<BankCertificateInfo> {
  const environment = requireEnvironment();
  const parsed = readCertificate(upload, now);
  const info: BankCertificateInfo = { ...parsed.info, uploadedAt: nowIso(), uploadedById: actor.id, uploadedByName: actor.name };
  await saveFields(environment, { certificateSealed: seal(JSON.stringify(parsed.material)), certificate: info, certificatePem: parsed.material.cert });
  await audit(actor, `${actor.name} enviou o certificado do Bradesco (${environment})`, {
    environment,
    action: "certificado_enviado",
    subject: info.subject,
    fingerprint256: info.fingerprint256,
    validTo: info.validTo,
  });
  return info;
}

export async function removeBradescoCertificate(actor: UserRef): Promise<void> {
  const environment = requireEnvironment();
  const current = await getBradescoIntegration(environment);
  if (!current?.certificateSealed && !current?.certificate) throw new BusinessError("Não há certificado gravado neste ambiente");
  await col(COLLECTIONS.bankIntegrations)
    .doc(bankIntegrationId("bradesco", environment))
    .update({ certificateSealed: FieldValue.delete(), certificate: FieldValue.delete(), certificatePem: FieldValue.delete(), updatedAt: nowIso() });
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

export interface BradescoAdminSummary {
  environment: BankEnvironment | null;
  environmentSet: boolean;
  /** As cinco variáveis da Vercel e se estão preenchidas (nunca o valor). */
  variables: { name: string; set: boolean }[];
  certificate?: BankCertificateInfo & { state: CertificateState; daysLeft: number; opens: boolean; pem?: string };
  pixKey?: BankPixKey;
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
    readiness: bradescoReadiness({
      environmentSet,
      environment,
      missingPix: BRADESCO_ENV.pix.filter((n) => !hasEnv(n)),
      missingCobranca: BRADESCO_ENV.cobranca.filter((n) => !hasEnv(n)),
      ...(doc?.certificate ? { certificate: { info: doc.certificate, opens } } : {}),
      ...(doc?.pixKey ? { pixKey: doc.pixKey } : {}),
      now,
    }),
  };
}
