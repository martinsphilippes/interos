import "server-only";
/**
 * Aba «WhatsApp» de Canais e filas: os dados da Meta (salvar, pausar), a assinatura do app na conta e o «Testar conexão».
 * Access Token e App Secret nunca voltam para a tela, só a informação de que existem. O Verify Token volta para quem pode
 * editar, porque precisa ser copiado para o app da Meta (sozinho ele não dá acesso a nada).
 */
import { col, nowIso, ORG_ID } from "@/server/db";
import { emitEvent } from "@/server/events";
import { BusinessError } from "@/server/auth/error-classes";
import { COLLECTIONS, type UserRef } from "@/domain/types";
import { syncTemplatesFromMeta } from "./templates";
import { whatsappChecks, type AccountPhones, type PhoneReply, type TokenReply, type WhatsappCheck } from "@/domain/whatsapp-diagnostics";
import { problemsOfReading, whatsappStopText } from "@/domain/whatsapp-health";
import { checkWhatsappSending, subscribeWhatsappApp, whatsappGraphGet } from "@/server/integrations/whatsapp-cloud";
import { getWhatsappConnection, getWhatsappCredentials, noteWhatsappReading, resolveWhatsappCredentials, saveWhatsappCredentials, setWhatsappPaused, type WhatsappCredentialsInput } from "@/server/integrations/whatsapp-credentials";

/** De onde vem o segredo em uso; "ilegivel": foi salvo na tela, mas a chave do cofre mudou. */
export type SecretState = "tela" | "vercel" | "ilegivel" | "falta";

export interface WhatsappSetupStatus {
  label: string;
  displayPhone: string;
  appId: string;
  businessAccountId: string;
  phoneNumberId: string;
  token: SecretState;
  appSecret: SecretState;
  verifyToken: SecretState;
  /** Só para quem pode editar. */
  verifyTokenValue?: string;
  paused: boolean;
  /** Por que a Meta não está enviando. */
  problem?: string;
  updatedAt?: string;
  updatedByName?: string;
}

export async function getWhatsappSetup(canEdit: boolean): Promise<WhatsappSetupStatus> {
  const c = await getWhatsappConnection();
  const now = resolveWhatsappCredentials(c);
  const state = (sealed: string | undefined, value: string | undefined): SecretState => (sealed ? (value ? "tela" : "ilegivel") : value ? "vercel" : "falta");
  return {
    label: c?.label ?? "",
    displayPhone: c?.displayPhone ?? "",
    appId: now.appId ?? "",
    businessAccountId: now.businessAccountId ?? "",
    phoneNumberId: now.phoneNumberId ?? "",
    token: state(c?.tokenSealed, now.token),
    appSecret: state(c?.secretSealed, now.appSecret),
    verifyToken: state(c?.verifyTokenSealed, now.verifyToken),
    verifyTokenValue: canEdit ? now.verifyToken : undefined,
    paused: now.paused,
    problem: now.problem && whatsappStopText(now.problem.kind, { here: true }),
    updatedAt: c?.connectedAt || undefined,
    updatedByName: c?.connectedByName || undefined,
  };
}

const audit = (actor: UserRef, title: string, payload: Record<string, unknown>) =>
  emitEvent({ type: "settings.updated", actor, entity: { type: "setting", id: "canal_whatsapp" }, title: `${actor.name} ${title}`, payload: { key: "canal_whatsapp", ...payload }, timeline: false });

export async function saveWhatsappSetup(input: WhatsappCredentialsInput, actor: UserRef): Promise<void> {
  const before = await getWhatsappCredentials();
  await saveWhatsappCredentials(input, actor);
  // Com o token ou a conta trocados, os botões do WhatsApp voltam (ou param) já.
  await checkWhatsappSending(true);
  // Os modelos são da conta: com outro WABA ID, os antigos não servem. Se a Meta não responder agora, o agendador refaz.
  if (before.businessAccountId !== input.businessAccountId) {
    const read = await syncTemplatesFromMeta({ accountChanged: true });
    if (!read.ok) console.error("[whatsapp] modelos não lidos depois da troca de conta:", read.error);
  }
  // Só quais segredos foram trocados, nunca o valor.
  const secrets = (["token", "appSecret", "verifyToken"] as const).filter((k) => input[k]);
  await audit(actor, "salvou os dados do WhatsApp", { phoneNumberId: input.phoneNumberId, businessAccountId: input.businessAccountId, secrets });
}

export async function pauseWhatsapp(paused: boolean, actor: UserRef): Promise<void> {
  await setWhatsappPaused(paused, actor);
  await audit(actor, paused ? "pausou o WhatsApp" : "retomou o WhatsApp", { paused });
}

export async function subscribeReceivingApp(token: string, actor: UserRef): Promise<{ app: string }> {
  const r = await subscribeWhatsappApp(token);
  if (!r.ok) throw new BusinessError(r.error);
  await audit(actor, `assinou o app «${r.app}» na conta do WhatsApp`, { subscribed: true });
  return { app: r.app };
}

async function lastInboundAt(): Promise<string | undefined> {
  const snap = await col(COLLECTIONS.channelEvents)
    .where("organizationId", "==", ORG_ID)
    .where("channel", "==", "whatsapp")
    .where("kind", "==", "mensagem_recebida")
    .where("result", "==", "processado")
    .orderBy("occurredAt", "desc")
    .limit(1)
    .get();
  return snap.docs[0]?.data().occurredAt as string | undefined;
}

export async function testWhatsappConnection(now: number = Date.now()): Promise<WhatsappCheck[]> {
  const since = nowIso();
  const { token, phoneNumberId, businessAccountId, appId, appSecret, verifyToken } = await getWhatsappCredentials();
  const env = { token: Boolean(token), phoneNumberId, businessAccountId, appId, appSecret: Boolean(appSecret), verifyToken: Boolean(verifyToken) };
  if (!token || !phoneNumberId) return whatsappChecks({ env, now });
  const account = businessAccountId ? encodeURIComponent(businessAccountId) : undefined;
  const [tokenReply, phone, accountPhones, subscribedApps, last] = await Promise.all([
    whatsappGraphGet<TokenReply>(`/debug_token?input_token=${encodeURIComponent(token)}`),
    whatsappGraphGet<PhoneReply>(`/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating,status,platform_type,code_verification_status,health_status`),
    account ? whatsappGraphGet<AccountPhones>(`/${account}/phone_numbers?fields=id,display_phone_number&limit=100`) : undefined,
    account ? whatsappGraphGet<{ data?: { whatsapp_business_api_data?: { id?: string; name?: string } }[] }>(`/${account}/subscribed_apps`) : undefined,
    lastInboundAt(),
  ]);
  await noteWhatsappReading(problemsOfReading({ phone, account: accountPhones, token: tokenReply, phoneNumberId, businessAccountId }), { since, asked: true });
  return whatsappChecks({ env, token: tokenReply, phone, accountPhones, subscribedApps, lastInboundAt: last, now });
}
