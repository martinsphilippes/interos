import "server-only";
/**
 * ConnectInter (seção 8.9): ligar o WhatsApp de um escritório ao aplicativo da Intercert na Meta (`chat-app.ts`). O
 * responsável autoriza na página da Meta, e o escritório ganha a própria chave: a conta, a forma de pagamento e os modelos
 * continuam sendo dele. Nada aqui lança por causa da Meta: a recusa volta com o texto.
 */
import { timingSafeEqual } from "node:crypto";
import { NO_ANSWER, WRONG_PIN, connectText, healthText, refusalText } from "@/domain/partners/office-chat-errors";
import type { ChannelHealth, ChatChannel } from "@/domain/partners/office-chat";
import { parseMessagingLimit } from "@/domain/boleto-send";
import { digitsOnly } from "@/domain/phone";
import type { MetaReply } from "@/domain/whatsapp-diagnostics";
import { chatApp, type ChatApp } from "./chat-app";
import { GRAPH_VERSION } from "./meta-graph";
import { GRAPH, metaCall, noAnswer, type WhatsappAccount } from "./whatsapp-cloud";
import { unseal } from "./vault";

/** A Meta confere o endereço dos avisos com a senha combinada, e espera o desafio de volta. null = não é ela. */
export function answersChallenge(app: ChatApp | null, query: URLSearchParams): string | null {
  const [sent, expected] = [Buffer.from(query.get("hub.verify_token") ?? ""), Buffer.from(app?.verifyToken ?? "")];
  const ok = expected.length > 0 && sent.length === expected.length && timingSafeEqual(sent, expected);
  return ok && query.get("hub.mode") === "subscribe" ? (query.get("hub.challenge") ?? "") : null;
}

const detailOf = (reply: MetaReply<unknown>): string | undefined => reply.error?.error_user_msg?.trim() || reply.error?.error_data?.details?.trim() || reply.error?.message?.trim();

/** A conta de um número, para mandar e ler. As recusas saem no texto de quem atende. */
export function accountOf(channel: Pick<ChatChannel, "tokenSealed" | "numberId" | "wabaId">): WhatsappAccount {
  return {
    token: unseal(channel.tokenSealed) ?? undefined,
    phoneNumberId: channel.numberId,
    businessAccountId: channel.wabaId,
    appId: chatApp()?.appId,
    explain: (reply) => (noAnswer(reply) ? NO_ANSWER : refusalText(reply.error?.code, detailOf(reply))),
  };
}

/** A chave não vale mais, ou não alcança o que se pediu: só autorizando de novo. */
const lostAccess = ({ error }: MetaReply<unknown>): boolean => [0, 3, 10, 190, 200].includes(error?.code ?? -1) || (error?.code === 100 && error.error_subcode === 33);

interface Refusal {
  ok: false;
  error: string;
  code?: number;
  lost: boolean;
}
type Outcome<T = object> = ({ ok: true } & T) | Refusal;

function refused(reply: MetaReply<unknown>, action: string): Refusal {
  if (reply.error || reply.status) console.error(`[connectinter] ${action}: HTTP ${reply.status} ${reply.error?.code ?? ""} ${reply.error?.message ?? ""}`);
  return { ok: false, error: noAnswer(reply) ? NO_ANSWER : connectText(reply.error?.code, detailOf(reply)), code: reply.error?.code, lost: lostAccess(reply) };
}

const at = (id: string, path = "") => `${GRAPH}/${encodeURIComponent(id)}${path}`;

// ---------------------------------------------------------------------------
// Ligar
// ---------------------------------------------------------------------------

/**
 * A página da Meta em que o responsável autoriza. É ida e volta, sem o script dela no portal: funciona no celular e com
 * janelas bloqueadas, e a versão 5 já mantém no aplicativo o número que está nele. A `redirectUri` precisa estar cadastrada
 * no aplicativo da Meta.
 */
export function authorizeUrl(app: ChatApp, redirectUri: string, state: string): string {
  const query = new URLSearchParams({
    client_id: app.appId,
    config_id: app.configId,
    redirect_uri: redirectUri,
    state,
    response_type: "code",
    override_default_response_type: "true",
    extras: JSON.stringify({ version: "v5", features: [] }),
  });
  return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${query}`;
}

/** O código que a Meta devolve vale uma vez, por poucos minutos, e vira a chave do escritório. A `redirectUri` é a da ida. */
export async function exchangeCode(app: ChatApp, code: string, redirectUri: string): Promise<Outcome<{ token: string }>> {
  const query = new URLSearchParams({ client_id: app.appId, client_secret: app.appSecret, redirect_uri: redirectUri, code });
  const reply = await metaCall<{ access_token?: string }>(`${GRAPH}/oauth/access_token?${query}`, "");
  return reply.ok && reply.data?.access_token ? { ok: true, token: reply.data.access_token } : refused(reply, "troca do código");
}

/** Contas do WhatsApp que a chave alcança, a mais nova primeiro, e até quando a chave vale. */
export async function readGrant(app: ChatApp, token: string): Promise<Outcome<{ accounts: string[]; expiresAt?: string }>> {
  const reply = await metaCall<{ data?: { expires_at?: number; granular_scopes?: { scope?: string; target_ids?: string[] }[] } }>(`${GRAPH}/debug_token?input_token=${encodeURIComponent(token)}`, `${app.appId}|${app.appSecret}`);
  if (!reply.ok) return refused(reply, "leitura da autorização");
  const data = reply.data?.data;
  const scopes = (data?.granular_scopes ?? []).filter((s) => s.scope === "whatsapp_business_management" || s.scope === "whatsapp_business_messaging");
  const expires = Number(data?.expires_at) || 0;
  return { ok: true, accounts: [...new Set(scopes.flatMap((s) => s.target_ids ?? []))], ...(expires > 0 ? { expiresAt: new Date(expires * 1000).toISOString() } : {}) };
}

export interface FoundNumber {
  id: string;
  wabaId: string;
  /** Só dígitos, com o código do país. */
  phone: string;
  name: string;
  /** Continua no aplicativo do celular: não se registra, e traz contatos e conversas. */
  onApp: boolean;
  /** Já registrado na API: registrar de novo pediria o código que ninguém sabe. */
  registered: boolean;
}

const NUMBER_FIELDS = "id,display_phone_number,verified_name,is_on_biz_app,platform_type,status";
interface NumberReply {
  id?: string;
  display_phone_number?: string;
  verified_name?: string;
  is_on_biz_app?: boolean;
  platform_type?: string;
  status?: string;
}

/** Números de uma conta. */
export async function accountNumbers(token: string, wabaId: string): Promise<Outcome<{ numbers: FoundNumber[] }>> {
  const reply = await metaCall<{ data?: NumberReply[] }>(at(wabaId, `/phone_numbers?fields=${NUMBER_FIELDS}&limit=100`), token);
  if (!reply.ok) return refused(reply, "leitura dos números");
  return {
    ok: true,
    numbers: (reply.data?.data ?? []).flatMap((n) => {
      const phone = digitsOnly(n.display_phone_number);
      if (!n.id || !phone) return [];
      const onApp = n.is_on_biz_app === true;
      return [{ id: n.id, wabaId, phone, name: n.verified_name?.trim() ?? "", onApp, registered: onApp || (n.platform_type === "CLOUD_API" && n.status === "CONNECTED") }];
    }),
  };
}

/** O aplicativo passa a receber os avisos da conta. */
export async function subscribeAccount(token: string, wabaId: string): Promise<Outcome> {
  const reply = await metaCall(at(wabaId, "/subscribed_apps"), token, { method: "POST" });
  return reply.ok ? { ok: true } : refused(reply, "assinatura da conta");
}

export async function unsubscribeAccount(token: string, wabaId: string): Promise<void> {
  const reply = await metaCall(at(wabaId, "/subscribed_apps"), token, { method: "DELETE" });
  if (!reply.ok) refused(reply, "fim da assinatura");
}

/** Número novo ou que saiu do celular. O código fica como confirmação em duas etapas dele. */
export async function registerNumber(token: string, numberId: string, pin: string): Promise<Outcome | { ok: false; error: string; wrongPin: true }> {
  const reply = await metaCall(at(numberId, "/register"), token, { body: { messaging_product: "whatsapp", pin } });
  if (reply.ok) return { ok: true };
  const outcome = refused(reply, "registro do número");
  return outcome.code === WRONG_PIN ? { ok: false, error: outcome.error, wrongPin: true } : outcome;
}

/** Contatos ou conversas do celular. Cada um se pede uma vez, em até 24 horas; depois, só desligando e ligando de novo. */
export async function requestSync(token: string, numberId: string, type: "smb_app_state_sync" | "history"): Promise<boolean> {
  const reply = await metaCall(at(numberId, "/smb_app_data"), token, { body: { messaging_product: "whatsapp", sync_type: type } });
  if (!reply.ok) refused(reply, `pedido de ${type}`);
  return reply.ok;
}

// ---------------------------------------------------------------------------
// Como está
// ---------------------------------------------------------------------------

const SENDS: Record<string, ChannelHealth["sends"]> = { AVAILABLE: "sim", LIMITED: "limitado", BLOCKED: "nao" };
const QUALITY: Record<string, NonNullable<ChannelHealth["quality"]>> = { GREEN: "boa", YELLOW: "media", RED: "baixa" };

interface HealthReply extends NumberReply {
  quality_rating?: string;
  whatsapp_business_manager_messaging_limit?: string;
  health_status?: { can_send_message?: string; entities?: { errors?: { error_code?: number; error_description?: string }[] }[] };
}

export type HealthCheck =
  | { ok: true; health: ChannelHealth; name?: string; phone?: string; onApp: boolean }
  /** `lost`: a chave não vale mais ou perdeu o acesso. Sem ela, nada entra nem sai. */
  | { ok: false; error: string; lost: boolean };

export async function numberHealth(account: WhatsappAccount, now: Date): Promise<HealthCheck> {
  const { token, phoneNumberId } = account;
  if (!token || !phoneNumberId) return { ok: false, error: refusalText(190), lost: true };
  const reply = await metaCall<HealthReply>(at(phoneNumberId, `?fields=${NUMBER_FIELDS},quality_rating,whatsapp_business_manager_messaging_limit,health_status`), token);
  const n = reply.data;
  if (!reply.ok || !n) return { ok: false, error: noAnswer(reply) ? NO_ANSWER : refusalText(reply.error?.code, detailOf(reply)), lost: lostAccess(reply) };
  const problems = (n.health_status?.entities ?? []).flatMap((e) => (e.errors ?? []).map((x) => healthText(x.error_code, x.error_description)));
  const limit = n.whatsapp_business_manager_messaging_limit ? parseMessagingLimit(n.whatsapp_business_manager_messaging_limit) : undefined;
  const quality = QUALITY[n.quality_rating ?? ""];
  return {
    ok: true,
    onApp: n.is_on_biz_app === true,
    ...(n.verified_name?.trim() ? { name: n.verified_name.trim() } : {}),
    ...(digitsOnly(n.display_phone_number) ? { phone: digitsOnly(n.display_phone_number) } : {}),
    health: { at: now.toISOString(), sends: SENDS[n.health_status?.can_send_message ?? ""] ?? "sim", problems: [...new Set(problems)], ...(limit === undefined ? {} : { dailyLimit: limit }), ...(quality ? { quality } : {}) },
  };
}
