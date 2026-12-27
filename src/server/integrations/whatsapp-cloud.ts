import "server-only";
/**
 * WhatsApp Cloud API (Meta): envio de texto, arquivo e modelo, download do arquivo recebido, modelos aprovados e as
 * consultas do «Testar conexão». Sem SDK: fetch com tempo-limite. Nada aqui lança: erro vira { ok: false } com o texto
 * em português (src/domain/whatsapp-errors.ts) e quem chamou registra a comunicação como "falha".
 *
 * Credenciais só por variável de ambiente (ver .env.example e docs/integracao-whatsapp.md). O token nunca sai de
 * graph.facebook.com, a não ser para o endereço do arquivo recebido, que a própria Meta informa e exige o token.
 */
import { toInternationalDigits } from "@/components/clients/contact-links";
import type { WhatsappMediaKind } from "@/domain/types";
import { whatsappErrorText, type MetaApiError } from "@/domain/whatsapp-errors";
import type { MetaReply } from "@/domain/whatsapp-diagnostics";
import { readBodyLimited } from "@/server/files/http";
import type { ProviderResult } from "./providers";

export const GRAPH = "https://graph.facebook.com/v21.0";
const TIMEOUT_MS = 15_000;
/** Arquivo de até 50 MB subindo ou descendo. */
const MEDIA_TIMEOUT_MS = 90_000;
const NETWORK_ERROR = "Falha de rede ao chamar a Meta";

/** Credenciais aparadas: espaço ou quebra de linha colados junto na Vercel não derrubam a integração. */
export function whatsappEnv(): { token?: string; phoneNumberId?: string; businessAccountId?: string; appSecret?: string; verifyToken?: string } {
  const read = (name: string) => process.env[name]?.trim() || undefined;
  return {
    token: read("WHATSAPP_ACCESS_TOKEN"),
    phoneNumberId: read("WHATSAPP_PHONE_NUMBER_ID"),
    businessAccountId: read("WHATSAPP_BUSINESS_ACCOUNT_ID"),
    appSecret: read("WHATSAPP_APP_SECRET"),
    verifyToken: read("WHATSAPP_VERIFY_TOKEN"),
  };
}

async function call<T>(url: string, token: string, init: { body?: unknown; form?: FormData; timeoutMs?: number } = {}): Promise<MetaReply<T>> {
  try {
    const res = await fetch(url, {
      method: init.body || init.form ? "POST" : "GET",
      headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}) },
      ...(init.body ? { body: JSON.stringify(init.body) } : init.form ? { body: init.form } : {}),
      signal: AbortSignal.timeout(init.timeoutMs ?? TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => null)) as (T & { error?: MetaApiError }) | null;
    if (res.ok && json && !json.error) return { ok: true, data: json, status: res.status };
    return { ok: false, error: json?.error, status: res.status };
  } catch (error) {
    console.error("[whatsapp] falha de rede", error instanceof Error ? error.name : "");
    return { ok: false };
  }
}

function errorOf(reply: MetaReply<unknown>, action: string): string {
  if (!reply.error && !reply.status) return NETWORK_ERROR;
  // Log com o texto original da Meta (sem o destinatário nem o conteúdo); o usuário vê a explicação em português.
  console.error(`[whatsapp] ${action}: HTTP ${reply.status} ${reply.error?.code ?? ""} ${reply.error?.message ?? ""}`);
  return whatsappErrorText(reply.error, reply.status);
}

// ---------------------------------------------------------------------------
// Envio
// ---------------------------------------------------------------------------

async function sendMessage(to: string, message: Record<string, unknown>, replyTo?: string): Promise<ProviderResult> {
  const { token, phoneNumberId } = whatsappEnv();
  if (!token || !phoneNumberId) return { ok: false, error: "WhatsApp não configurado" };
  const digits = toInternationalDigits(to);
  if (!digits) return { ok: false, error: "Telefone do destinatário ausente" };
  const reply = await call<{ messages?: { id?: string }[] }>(`${GRAPH}/${encodeURIComponent(phoneNumberId)}/messages`, token, {
    body: { messaging_product: "whatsapp", recipient_type: "individual", to: digits, ...(replyTo ? { context: { message_id: replyTo } } : {}), ...message },
  });
  const id = reply.data?.messages?.[0]?.id;
  if (reply.ok && id) return { ok: true, externalId: id };
  return { ok: false, error: errorOf(reply, "envio recusado") };
}

/** Texto livre (só dentro da janela de 24 h). `replyTo`: wamid da mensagem citada. */
export async function sendWhatsappText(to: string, body: string, replyTo?: string): Promise<ProviderResult> {
  return sendMessage(to, { type: "text", text: { body } }, replyTo);
}

export interface OutboundWhatsappMedia {
  kind: Exclude<WhatsappMediaKind, "sticker">;
  bytes: Uint8Array<ArrayBuffer>;
  mimeType: string;
  filename: string;
  caption?: string;
}

/**
 * Arquivo: sobe para a Meta e manda pelo id. Assim o arquivo do cliente nunca precisa de um link público no INTEROS.
 * Áudio não leva legenda e só documento leva nome (regras da Meta).
 */
export async function sendWhatsappMedia(to: string, media: OutboundWhatsappMedia, replyTo?: string): Promise<ProviderResult> {
  const { token, phoneNumberId } = whatsappEnv();
  if (!token || !phoneNumberId) return { ok: false, error: "WhatsApp não configurado" };
  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("type", media.mimeType);
  form.set("file", new Blob([media.bytes], { type: media.mimeType }), media.filename);
  const upload = await call<{ id?: string }>(`${GRAPH}/${encodeURIComponent(phoneNumberId)}/media`, token, { form, timeoutMs: MEDIA_TIMEOUT_MS });
  if (!upload.ok || !upload.data?.id) return { ok: false, error: errorOf(upload, "arquivo recusado") };
  const content = { id: upload.data.id, ...(media.caption && media.kind !== "audio" ? { caption: media.caption } : {}), ...(media.kind === "document" ? { filename: media.filename } : {}) };
  return sendMessage(to, { type: media.kind, [media.kind]: content }, replyTo);
}

/**
 * Modelo aprovado (única forma de escrever fora da janela de 24 h). `params` preenche {{1}}, {{2}}… do corpo, na ordem.
 */
export async function sendWhatsappTemplate(to: string, template: { name: string; language: string; params: string[] }): Promise<ProviderResult> {
  const components = template.params.length > 0 ? [{ type: "body", parameters: template.params.map((text) => ({ type: "text", text: text || "-" })) }] : [];
  return sendMessage(to, { type: "template", template: { name: template.name, language: { code: template.language }, components } });
}

// ---------------------------------------------------------------------------
// Arquivo recebido
// ---------------------------------------------------------------------------

export type MediaDownload =
  | { ok: true; bytes: Uint8Array; mimeType?: string }
  /** `permanent`: tentar de novo não muda nada (arquivo grande demais). */
  | { ok: false; error: string; permanent?: boolean };

/** Baixa um arquivo recebido: o id vira um endereço temporário (5 min), que também exige o token. */
export async function downloadWhatsappMedia(mediaId: string, maxBytes: number, tooBig: string): Promise<MediaDownload> {
  const { token } = whatsappEnv();
  if (!token) return { ok: false, error: "WhatsApp não configurado" };
  const info = await call<{ url?: string; mime_type?: string; file_size?: number }>(`${GRAPH}/${encodeURIComponent(mediaId)}`, token);
  if (!info.ok || !info.data?.url) return { ok: false, error: errorOf(info, "arquivo recebido indisponível") };
  if (Number(info.data.file_size) > maxBytes) return { ok: false, error: tooBig, permanent: true };
  // O token vai junto: só para endereço https (a Meta usa lookaside.fbsbx.com).
  if (!info.data.url.startsWith("https://")) return { ok: false, error: "A Meta informou um endereço de arquivo inválido", permanent: true };
  try {
    const res = await fetch(info.data.url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS) });
    if (!res.ok) return { ok: false, error: `A Meta respondeu HTTP ${res.status} ao baixar o arquivo` };
    const bytes = await readBodyLimited(res, maxBytes);
    if (!bytes) return { ok: false, error: tooBig, permanent: true };
    if (bytes.byteLength === 0) return { ok: false, error: "A Meta devolveu o arquivo vazio" };
    return { ok: true, bytes, mimeType: info.data.mime_type };
  } catch (error) {
    console.error("[whatsapp] falha ao baixar arquivo", error instanceof Error ? error.name : "");
    return { ok: false, error: NETWORK_ERROR };
  }
}

// ---------------------------------------------------------------------------
// Modelos aprovados (templates)
// ---------------------------------------------------------------------------

/** Modelo como a Meta devolve (campos que o INTEROS usa). */
export interface MetaTemplate {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  rejected_reason?: string;
  quality_score?: { score?: string };
  components?: { type: string; text?: string; format?: string; buttons?: { type: string; text: string; url?: string }[] }[];
}

const NO_ACCOUNT = "Falta WHATSAPP_BUSINESS_ACCOUNT_ID (ou o token) na Vercel";

/** Lista os modelos da conta do WhatsApp Business (WHATSAPP_BUSINESS_ACCOUNT_ID). */
export async function listWhatsappTemplates(): Promise<{ ok: true; templates: MetaTemplate[] } | { ok: false; error: string }> {
  const { token, businessAccountId } = whatsappEnv();
  if (!token || !businessAccountId) return { ok: false, error: NO_ACCOUNT };
  const root = `${GRAPH}/${encodeURIComponent(businessAccountId)}/message_templates`;
  const out: MetaTemplate[] = [];
  let url: string | undefined = `${root}?fields=id,name,language,status,category,rejected_reason,quality_score,components&limit=100`;
  for (let page = 0; url && page < 10; page++) {
    const reply: MetaReply<{ data?: MetaTemplate[]; paging?: { next?: string } }> = await call(url, token);
    if (!reply.ok) return { ok: false, error: errorOf(reply, "leitura dos modelos") };
    out.push(...(reply.data?.data ?? []));
    // O token vai no cabeçalho da próxima página: só segue se ela for da mesma conta, no mesmo endereço.
    const next: string | undefined = reply.data?.paging?.next;
    url = next?.startsWith(`${root}?`) ? next : undefined;
  }
  return { ok: true, templates: out };
}

/** Envia um modelo novo para análise da Meta. */
export async function createWhatsappTemplate(input: { name: string; language: string; category: "UTILITY" | "MARKETING"; body: string; examples: string[]; footer?: string }): Promise<{ ok: true; id: string; status: string } | { ok: false; error: string }> {
  const { token, businessAccountId } = whatsappEnv();
  if (!token || !businessAccountId) return { ok: false, error: NO_ACCOUNT };
  const components: unknown[] = [{ type: "BODY", text: input.body, ...(input.examples.length ? { example: { body_text: [input.examples] } } : {}) }];
  if (input.footer) components.push({ type: "FOOTER", text: input.footer });
  const reply = await call<{ id?: string; status?: string }>(`${GRAPH}/${encodeURIComponent(businessAccountId)}/message_templates`, token, {
    body: { name: input.name, language: input.language, category: input.category, components },
  });
  if (reply.ok && reply.data?.id) return { ok: true, id: reply.data.id, status: reply.data.status ?? "PENDING" };
  return { ok: false, error: errorOf(reply, "modelo recusado") };
}

// ---------------------------------------------------------------------------
// Consultas do «Testar conexão» (só leitura)
// ---------------------------------------------------------------------------

/** Consulta de leitura na Graph API com o token configurado (`path` começa com "/"). */
export async function whatsappGraphGet<T>(path: string): Promise<MetaReply<T>> {
  const { token } = whatsappEnv();
  return token ? call<T>(`${GRAPH}${path}`, token) : { ok: false };
}
