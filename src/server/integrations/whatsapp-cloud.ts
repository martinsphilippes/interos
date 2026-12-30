import "server-only";
/**
 * WhatsApp Cloud API (Meta): envio de texto, arquivo e modelo, download do arquivo recebido, modelos aprovados e as
 * consultas do «Testar conexão». Sem SDK: fetch com tempo-limite. Nada aqui lança: erro vira { ok: false } com o texto
 * em português (src/domain/whatsapp-errors.ts) e quem chamou registra a comunicação como "falha".
 *
 * Credenciais: whatsapp-credentials.ts (tela, com as variáveis de ambiente de reserva). O token nunca sai de
 * graph.facebook.com, a não ser para o endereço do arquivo recebido, que a própria Meta informa e exige o token.
 */
import { toInternationalDigits } from "@/components/clients/contact-links";
import type { WhatsappMediaKind } from "@/domain/types";
import { whatsappErrorText, type MetaApiError } from "@/domain/whatsapp-errors";
import { accountOfPhone, hasPhone, type AccountPhones, type MetaReply, type PhoneReply, type TokenReply } from "@/domain/whatsapp-diagnostics";
import { readBodyLimited } from "@/server/files/http";
import { GRAPH_VERSION } from "./meta-graph";
import type { ProviderResult } from "./providers";
import { getWhatsappCredentials } from "./whatsapp-credentials";

export const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const TIMEOUT_MS = 15_000;
/** Arquivo de até 50 MB subindo ou descendo. */
const MEDIA_TIMEOUT_MS = 90_000;
const NETWORK_ERROR = "Falha de rede ao chamar a Meta";
const PAUSED = "O WhatsApp está pausado em Canais e filas › WhatsApp";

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

/** A rede caiu, o prazo acabou ou a Meta respondeu sem dizer o que houve. */
const noAnswer = (reply: MetaReply<unknown>) => !reply.error && (!reply.status || reply.status >= 500);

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
  const { token, phoneNumberId, paused } = await getWhatsappCredentials();
  if (!token || !phoneNumberId) return { ok: false, error: "WhatsApp não configurado" };
  if (paused) return { ok: false, error: PAUSED };
  const digits = toInternationalDigits(to);
  if (!digits) return { ok: false, error: "Telefone do destinatário ausente" };
  const reply = await call<{ messages?: { id?: string }[] }>(`${GRAPH}/${encodeURIComponent(phoneNumberId)}/messages`, token, {
    body: { messaging_product: "whatsapp", recipient_type: "individual", to: digits, ...(replyTo ? { context: { message_id: replyTo } } : {}), ...message },
  });
  const id = reply.data?.messages?.[0]?.id;
  if (reply.ok && id) return { ok: true, externalId: id };
  return { ok: false, error: errorOf(reply, "envio recusado"), code: reply.error?.code, unanswered: noAnswer(reply) };
}

/** Sobe um arquivo para mandar pelo id: assim o arquivo do cliente nunca precisa de um link público no INTEROS. */
async function uploadMedia(token: string, phoneNumberId: string, file: { bytes: Uint8Array<ArrayBuffer>; mimeType: string; filename: string }): Promise<{ ok: true; id: string } | { ok: false; error: string; code?: number; retryable?: boolean }> {
  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("type", file.mimeType);
  form.set("file", new Blob([file.bytes], { type: file.mimeType }), file.filename);
  const upload = await call<{ id?: string }>(`${GRAPH}/${encodeURIComponent(phoneNumberId)}/media`, token, { form, timeoutMs: MEDIA_TIMEOUT_MS });
  if (upload.ok && upload.data?.id) return { ok: true, id: upload.data.id };
  return { ok: false, error: errorOf(upload, "arquivo recusado"), code: upload.error?.code, retryable: noAnswer(upload) };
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

/** Arquivo: sobe para a Meta e manda pelo id. Áudio não leva legenda e só documento leva nome (regras da Meta). */
export async function sendWhatsappMedia(to: string, media: OutboundWhatsappMedia, replyTo?: string): Promise<ProviderResult> {
  const { token, phoneNumberId, paused } = await getWhatsappCredentials();
  if (!token || !phoneNumberId) return { ok: false, error: "WhatsApp não configurado" };
  if (paused) return { ok: false, error: PAUSED };
  const upload = await uploadMedia(token, phoneNumberId, media);
  if (!upload.ok) return upload;
  const content = { id: upload.id, ...(media.caption && media.kind !== "audio" ? { caption: media.caption } : {}), ...(media.kind === "document" ? { filename: media.filename } : {}) };
  return sendMessage(to, { type: media.kind, [media.kind]: content }, replyTo);
}

export interface OutboundWhatsappTemplate {
  name: string;
  language: string;
  /** Valores de {{1}}, {{2}}… do corpo, na ordem. */
  params: string[];
  /** Modelo com cabeçalho de documento: o PDF desta mensagem. */
  document?: { bytes: Uint8Array<ArrayBuffer>; filename: string };
  /** Modelo com os botões de copiar: o que cada um leva nesta mensagem. */
  copyCodes?: CopyCodes;
}

/** Os 47 dígitos da linha digitável e o Pix copia e cola. */
export interface CopyCodes {
  boleto: string;
  pix: string;
}

/** Os botões de copiar da Meta, na mesma ordem na criação do modelo e em cada envio (o texto de cada um é fixo dela). */
const copyButtons = ({ boleto, pix }: CopyCodes) => [
  { text: "Copy Boleto code", payment_setting: { type: "boleto", boleto: { digitable_line: boleto } } },
  { text: "Copy Pix code", payment_setting: { type: "pix_dynamic_code", pix_dynamic_code: { code: pix } } },
];

/** Modelo aprovado (única forma de escrever fora da janela de 24 h). */
export async function sendWhatsappTemplate(to: string, template: OutboundWhatsappTemplate): Promise<ProviderResult> {
  const components: unknown[] = [];
  if (template.document) {
    const { token, phoneNumberId, paused } = await getWhatsappCredentials();
    if (!token || !phoneNumberId) return { ok: false, error: "WhatsApp não configurado" };
    if (paused) return { ok: false, error: PAUSED };
    const upload = await uploadMedia(token, phoneNumberId, { ...template.document, mimeType: "application/pdf" });
    if (!upload.ok) return upload;
    components.push({ type: "header", parameters: [{ type: "document", document: { id: upload.id, filename: template.document.filename } }] });
  }
  if (template.params.length > 0) components.push({ type: "body", parameters: template.params.map((text) => ({ type: "text", text: text || "-" })) });
  if (template.copyCodes) {
    copyButtons(template.copyCodes).forEach(({ payment_setting }, i) => components.push({ type: "button", sub_type: "payment_request", index: String(i), parameters: [{ type: "action", action: { payment_request: { payment_setting } } }] }));
  }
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
  const { token } = await getWhatsappCredentials();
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

const NO_ACCOUNT = "Falta o WABA ID (ou o Access Token) em Canais e filas › WhatsApp";

/**
 * O número que envia está em outra conta? Modelo aprovado na conta preenchida não serviria para ele. null = está nela, ou
 * a Meta não disse (não impede).
 */
export async function otherAccountProblem(): Promise<string | null> {
  const { token, phoneNumberId, businessAccountId } = await getWhatsappCredentials();
  if (!token || !phoneNumberId || !businessAccountId) return null;
  const owner = accountOfPhone((await call<PhoneReply>(`${GRAPH}/${encodeURIComponent(phoneNumberId)}?fields=health_status`, token)).data);
  if (!owner || owner === businessAccountId) return null;
  if (hasPhone((await call<AccountPhones>(`${GRAPH}/${encodeURIComponent(businessAccountId)}/phone_numbers?fields=id&limit=100`, token)).data, phoneNumberId)) return null;
  return "O número que envia está em outra conta do WhatsApp: mensagem aprovada nesta não serve para ele. Em Canais e filas › WhatsApp, toque em «Testar conexão» e depois em «Usar a conta certa».";
}

/** Lista os modelos da conta do WhatsApp Business (WABA ID). `complete`: leu até o fim, e o que não veio não está lá. */
export async function listWhatsappTemplates(): Promise<{ ok: true; templates: MetaTemplate[]; complete: boolean } | { ok: false; error: string }> {
  const { token, businessAccountId } = await getWhatsappCredentials();
  if (!token || !businessAccountId) return { ok: false, error: NO_ACCOUNT };
  const root = `${GRAPH}/${encodeURIComponent(businessAccountId)}/message_templates`;
  const out: MetaTemplate[] = [];
  let complete = false;
  let url: string | undefined = `${root}?fields=id,name,language,status,category,rejected_reason,quality_score,components&limit=100`;
  for (let page = 0; url && page < 10; page++) {
    const reply: MetaReply<{ data?: MetaTemplate[]; paging?: { next?: string } }> = await call(url, token);
    if (!reply.ok) return { ok: false, error: errorOf(reply, "leitura dos modelos") };
    out.push(...(reply.data?.data ?? []));
    // O token vai no cabeçalho da próxima página: só segue se ela for da mesma conta, no mesmo endereço.
    const next: string | undefined = reply.data?.paging?.next;
    url = next?.startsWith(`${root}?`) ? next : undefined;
    complete = !next;
  }
  return { ok: true, templates: out, complete };
}

export interface NewWhatsappTemplate {
  name: string;
  language: string;
  category: "UTILITY" | "MARKETING";
  body: string;
  examples: string[];
  footer?: string;
  /** Cabeçalho de documento: o identificador do PDF de amostra (`uploadTemplateSample`). */
  documentSample?: string;
  /** Botões de copiar da Meta: o que vai de amostra em cada um. */
  copyCodes?: CopyCodes;
}

/** Envia um modelo novo para análise da Meta. `category`: a que ela escolheu, quando já diz (pode não ser a pedida). */
export async function createWhatsappTemplate(input: NewWhatsappTemplate): Promise<{ ok: true; id: string; status: string; category?: string } | { ok: false; error: string }> {
  const { token, businessAccountId } = await getWhatsappCredentials();
  if (!token || !businessAccountId) return { ok: false, error: NO_ACCOUNT };
  const components: unknown[] = [];
  if (input.documentSample) components.push({ type: "HEADER", format: "DOCUMENT", example: { header_handle: [input.documentSample] } });
  components.push({ type: "BODY", text: input.body, ...(input.examples.length ? { example: { body_text: [input.examples] } } : {}) });
  if (input.footer) components.push({ type: "FOOTER", text: input.footer });
  if (input.copyCodes) components.push({ type: "BUTTONS", buttons: copyButtons(input.copyCodes).map((button) => ({ type: "PAYMENT_REQUEST", ...button })) });
  const reply = await call<{ id?: string; status?: string; category?: string }>(`${GRAPH}/${encodeURIComponent(businessAccountId)}/message_templates`, token, {
    body: { name: input.name, language: input.language, category: input.category, components },
  });
  if (reply.ok && reply.data?.id) return { ok: true, id: reply.data.id, status: reply.data.status ?? "PENDING", category: reply.data.category };
  return { ok: false, error: errorOf(reply, "modelo recusado") };
}

/** O app dono do token: é nele que o arquivo de amostra sobe. */
async function appIdOfToken(token: string): Promise<{ ok: true; appId: string } | { ok: false; error: string }> {
  const reply = await call<TokenReply>(`${GRAPH}/debug_token?input_token=${encodeURIComponent(token)}`, token);
  const appId = reply.data?.data?.app_id;
  if (appId && /^\d+$/.test(appId)) return { ok: true, appId };
  return { ok: false, error: reply.ok ? "A Meta não informou o app do token" : errorOf(reply, "leitura do token") };
}

/**
 * Amostra em PDF de um modelo com cabeçalho de documento: a Meta só aceita o identificador de um arquivo que subiu pelo
 * app (abre a sessão e manda os bytes). Só amostra inventada: nunca um boleto de cliente.
 */
export async function uploadTemplateSample(bytes: Uint8Array<ArrayBuffer>, filename: string): Promise<{ ok: true; handle: string } | { ok: false; error: string }> {
  const { token } = await getWhatsappCredentials();
  if (!token) return { ok: false, error: NO_ACCOUNT };
  const app = await appIdOfToken(token);
  if (!app.ok) return app;
  const query = new URLSearchParams({ file_name: filename, file_length: String(bytes.byteLength), file_type: "application/pdf" });
  const session = await call<{ id?: string }>(`${GRAPH}/${app.appId}/uploads?${query}`, token, { body: {} });
  const id = session.data?.id;
  // O id vem como "upload:…?sig=…" e entra inteiro no endereço.
  if (!id || !/^upload:[^/\s]+$/.test(id)) return { ok: false, error: session.ok ? "A Meta não abriu o envio da amostra" : errorOf(session, "envio da amostra") };
  try {
    const res = await fetch(`${GRAPH}/${id}`, { method: "POST", headers: { authorization: `OAuth ${token}`, file_offset: "0" }, body: bytes, signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS) });
    const json = (await res.json().catch(() => null)) as { h?: string; error?: MetaApiError } | null;
    if (res.ok && json?.h) return { ok: true, handle: json.h };
    return { ok: false, error: errorOf({ ok: false, error: json?.error, status: res.status }, "amostra recusada") };
  } catch (error) {
    console.error("[whatsapp] falha ao subir a amostra", error instanceof Error ? error.name : "");
    return { ok: false, error: NETWORK_ERROR };
  }
}

/** Limite diário de clientes diferentes que a Meta dá a esta empresa ("TIER_250", "TIER_2K"…). */
export async function whatsappMessagingLimit(): Promise<{ ok: true; tier: string } | { ok: false; error: string }> {
  const { token, phoneNumberId } = await getWhatsappCredentials();
  if (!token || !phoneNumberId) return { ok: false, error: "WhatsApp não configurado" };
  const reply = await call<{ whatsapp_business_manager_messaging_limit?: string }>(`${GRAPH}/${encodeURIComponent(phoneNumberId)}?fields=whatsapp_business_manager_messaging_limit`, token);
  const tier = reply.data?.whatsapp_business_manager_messaging_limit;
  return reply.ok && tier ? { ok: true, tier } : { ok: false, error: reply.ok ? "A Meta não informou o limite" : errorOf(reply, "leitura do limite") };
}

// ---------------------------------------------------------------------------
// Consultas do «Testar conexão» (só leitura)
// ---------------------------------------------------------------------------

/** Consulta de leitura na Graph API com o token configurado (`path` começa com "/"). */
export async function whatsappGraphGet<T>(path: string): Promise<MetaReply<T>> {
  const { token } = await getWhatsappCredentials();
  return token ? call<T>(`${GRAPH}${path}`, token) : { ok: false };
}

/**
 * Assina o app que recebe na conta do WhatsApp (sem isso a Meta não manda as mensagens). A Meta só aceita um token gerado
 * pelo próprio app que recebe; ele é usado aqui uma vez e não fica guardado.
 */
export async function subscribeWhatsappApp(token: string): Promise<{ ok: true; app: string } | { ok: false; error: string }> {
  const { businessAccountId, appId } = await getWhatsappCredentials();
  if (!businessAccountId || !appId) return { ok: false, error: "Preencha e salve antes o App ID e o WABA ID" };
  const info = await call<TokenReply>(`${GRAPH}/debug_token?input_token=${encodeURIComponent(token)}`, token);
  const t = info.data?.data;
  if (!info.ok || !t?.app_id) return { ok: false, error: errorOf(info, "leitura do token") };
  const app = t.application ?? t.app_id;
  if (t.app_id !== appId) return { ok: false, error: `Este token é do app «${app}», não do app que recebe (App ID salvo). Gere o token pelo app que recebe.` };
  const reply = await call<{ success?: boolean }>(`${GRAPH}/${encodeURIComponent(businessAccountId)}/subscribed_apps`, token, { body: {} });
  return reply.ok && reply.data?.success ? { ok: true, app } : { ok: false, error: reply.ok ? "A Meta não confirmou a assinatura" : errorOf(reply, "assinatura do app") };
}
