/**
 * Cenário dos testes de banco do ConnectInter (seção 8.9): o escritório de `client-app-world` com um número ligado, e uma
 * Meta de mentira. Os avisos entram pela rota de verdade, assinados: o teste que usa `notify` troca o `after` de
 * `next/server` por um que guarda em `background`.
 */
import { createHash, createHmac } from "node:crypto";
import { vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/webhooks/connectinter/route";
import { create, getById, list } from "@/server/db";
import { COLLECTIONS, type DomainEvent } from "@/domain/types";
import { byTime, channelId, contactKeys, type Chat, type ChatChannel, type ChatMessage, type ChatSettings, type ChatUsage } from "@/domain/partners/office-chat";
import { batchLines, type BatchKind, type BatchRow } from "@/domain/partners/office-chat-batch";
import type { ChatTemplate } from "@/domain/partners/office-chat-templates";
import type { DriveFile } from "@/domain/partners/office-drive";
import type { PartnerNotice } from "@/domain/partners/types";
import { dateKey } from "@/lib/format";
import { stableId } from "@/server/partners/chat/store";
import { partDoc, partRef } from "@/server/partners/drive-content";
import { seal } from "@/server/integrations/vault";
import { FULL, NOW, RUN, TEAM, driveFile, fakeOutside, world, type World } from "./client-app-world";

/** O que a rota deixou para depois da resposta. */
export const background: Promise<unknown>[] = [];
const SECRET = "segredo-do-app";
const ENV = { APP_ID: "9001", APP_SECRET: SECRET, CONFIG_ID: "77", VERIFY_TOKEN: "senha-do-endereco" };
export const GRAPH = "https://graph.facebook.com/";

export interface MetaCall {
  method: string;
  /** Depois da versão: "555/messages". */
  path: string;
  query: URLSearchParams;
  token: string;
  body: Record<string, unknown>;
}
type Answer = { status?: number; json: unknown } | "sem resposta";
/** A Meta: o que foi pedido, e o que ela responde a cada pedido (a primeira regra que serve; senão, o padrão). */
export const meta = {
  calls: [] as MetaCall[],
  answers: [] as { when: (c: MetaCall) => boolean; answer: Answer | ((c: MetaCall) => Answer); once?: boolean }[],
  file: new Uint8Array(2048).map((_, i) => i % 251),
  mime: "image/jpeg",
};
/** Muda a resposta aos pedidos cujo endereço termina assim. */
export function metaSays(ending: string, answer: Answer | ((c: MetaCall) => Answer), once = false) {
  meta.answers.unshift({ when: (c) => c.path.endsWith(ending), answer, once });
}
export const refusal = (code: number, message = "recusado"): Answer => ({ status: 400, json: { error: { code, message } } });
/** As mensagens que saíram. */
export const sentMessages = () => meta.calls.filter((c) => c.path.endsWith("/messages") && c.body.status !== "read").map((c) => c.body);

let sentIds = 0;
export function fakeMeta() {
  fakeOutside();
  Object.assign(meta, { calls: [], answers: [], mime: "image/jpeg" });
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(`CONNECTINTER_META_${name}`, value);
  const others = fetch;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (url.startsWith("https://lookaside.fbsbx.com/")) return new Response(meta.file);
    if (!url.startsWith(GRAPH)) return others(url, init);
    const at = new URL(url);
    const headers = new Headers(init.headers);
    const call: MetaCall = {
      method: init.method ?? "GET",
      path: at.pathname.split("/").slice(2).join("/"),
      query: at.searchParams,
      token: (headers.get("authorization") ?? "").replace(/^(Bearer|OAuth) /, ""),
      body: typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {},
    };
    meta.calls.push(call);
    const rule = meta.answers.find((r) => r.when(call));
    if (rule?.once) meta.answers.splice(meta.answers.indexOf(rule), 1);
    const answer = rule ? (typeof rule.answer === "function" ? rule.answer(call) : rule.answer) : usual(call);
    if (answer === "sem resposta") throw new TypeError("fetch failed");
    return Response.json(answer.json, { status: answer.status ?? 200 });
  });
}

function usual(c: MetaCall): Answer {
  if (c.path.endsWith("/messages")) return { json: c.body.status === "read" ? { success: true } : { messages: [{ id: `wamid.saiu.${++sentIds}` }] } };
  if (c.path.endsWith("/media")) return { json: { id: "subiu1" } };
  if (c.path.endsWith("/message_templates")) return { json: c.method === "GET" ? { data: [] } : { id: `tpl${++sentIds}`, status: "PENDING", category: c.body.category } };
  if (c.path.endsWith("/uploads")) return { json: { id: "upload:abc?sig=1" } };
  if (c.path.startsWith("upload:")) return { json: { h: "amostra" } };
  if (/^m\d/.test(c.path)) return { json: { url: "https://lookaside.fbsbx.com/x", mime_type: meta.mime, file_size: meta.file.byteLength } };
  if (/^\d+$/.test(c.path)) return { json: { id: c.path, display_phone_number: "+55 88 3511-0000", verified_name: "Alfa Contabilidade", is_on_biz_app: true, health_status: { can_send_message: "AVAILABLE" } } };
  return { json: { success: true } };
}

// ---------------------------------------------------------------------------
// O escritório e as conversas
// ---------------------------------------------------------------------------

export interface ChatWorld extends World {
  channel: ChatChannel;
  /** Número e conta na Meta. */
  numberId: string;
  wabaId: string;
}
export const OFFICE_PHONE = "558835110000";
let numbers = Number(String(Date.now()).slice(-7)) * 1000;

export async function linkNumber(w: World, data: Partial<ChatChannel> = {}): Promise<ChatChannel> {
  const numberId = data.numberId ?? String(++numbers);
  const id = channelId(w.id, numberId);
  // `since`: o histórico dos testes tem a hora de verdade, e é de antes de ligar.
  await create<ChatChannel>(COLLECTIONS.partnerChatChannels, { officeId: w.id, wabaId: `8${numberId}`, phone: OFFICE_PHONE, name: "Alfa Contabilidade", status: "ativo", statusAt: NOW.toISOString(), onApp: true, tokenSealed: seal("chave-do-escritorio"), connectedAt: NOW.toISOString(), connectedByName: "Ana", since: new Date().toISOString(), ...data, numberId } as never, id);
  return (await getById<ChatChannel>(COLLECTIONS.partnerChatChannels, id))!;
}
export async function chatWorld(options: Parameters<typeof world>[0] = {}): Promise<ChatWorld> {
  const w = await world({ app: false, submodules: ["meus-clientes", "tarefas", "documentos", "app-cliente", "conversas"], ...options });
  const channel = await linkNumber(w);
  return { ...w, channel, numberId: channel.numberId, wabaId: channel.wabaId };
}
/** Quem age: a Ana é a responsável; o Bruno, da equipe. */
export const ana = (w: World) => ({ actor: w.ana, responsible: true, access: FULL });
export const bruno = (w: World) => ({ actor: w.bruno, responsible: false, access: TEAM });
export const settings = (w: World, data: Partial<ChatSettings>) => create<ChatSettings>(COLLECTIONS.partnerChatSettings, { officeId: w.id, ...data } as never, w.id);

export const chatsOf = async (w: World) => (await list<Chat>(COLLECTIONS.partnerChats, { where: [["officeId", "==", w.id]] })).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
/** O que a tela manda depois da revisão, sem trocar nada: o primeiro contato de cada cliente. */
export const linesOf = (kind: BatchKind, rows: readonly BatchRow[]) =>
  batchLines(kind, rows, (row) => row.contacts[0]).map((l) => ({ clientIds: l.clients.map((c) => c.id), contact: l.contact.key, docs: l.docs.map(({ fileId, title }) => ({ fileId, title })) }));
export const chatWith = async (w: World, phone: string) => (await chatsOf(w)).find((c) => c.phone === phone)!;
export const messagesOf = async (chat: Pick<Chat, "id">) => (await list<ChatMessage>(COLLECTIONS.partnerChatMessages, { where: [["chatId", "==", chat.id]] })).sort(byTime);
export const channelNow = async (w: ChatWorld) => (await getById<ChatChannel>(COLLECTIONS.partnerChatChannels, w.channel.id))!;
export const usageOf = async (w: World) => (await list<ChatUsage>(COLLECTIONS.partnerChatUsage, { where: [["officeId", "==", w.id]] }))[0];
export const noticesOf = async (w: World, kind: PartnerNotice["kind"]) => (await list<PartnerNotice>(COLLECTIONS.partnerNotices, { where: [["officeId", "==", w.id]] })).filter((n) => n.kind === kind).sort((a, b) => a.partnerUserId.localeCompare(b.partnerUserId));
/** O que a auditoria guardou do ConnectInter deste escritório. */
export const auditsOf = async (w: World) => (await list<DomainEvent>(COLLECTIONS.events, { where: [["entityId", "==", w.id]] })).filter((e) => e.type === "partner.chat_changed");
/** Um id do WhatsApp que não se repete entre rodadas. */
export const wamid = (name: string) => `wamid.${RUN}.${name}`;

/**
 * Terça, 15/12/2026, às 17h de São Paulo. "Para depois" é às 8h do próximo dia útil: numa sexta ou véspera de feriado, as 24
 * horas de quem acabou de escrever já teriam passado, e o envio seria recusado, como deve. Volte com `vi.useRealTimers()`.
 */
export const onTuesday = () => void vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-15T20:00:00.000Z") });

/** O mês corrente, em São Paulo: em horário universal, a noite do último dia já seria o mês seguinte. */
export const thisMonth = () => dateKey(new Date()).slice(0, 7);

let made = 0;
/** Conversa pronta, com o cliente tendo escrito há 10 minutos. */
export async function makeChat(w: ChatWorld, data: Partial<Chat> = {}): Promise<Chat> {
  const phone = "phone" in data ? data.phone : `5588988${String(100_000 + ++made).slice(-6)}`;
  const keys = contactKeys(w.channel.id, { phone, userId: data.userId });
  const at = new Date(Date.now() - 10 * 60_000).toISOString();
  const id = stableId(keys[0]);
  await create<Chat>(COLLECTIONS.partnerChats, { officeId: w.id, channelId: w.channel.id, keys, profileName: "Joana", status: "aberta", live: true, waitingSince: at, unread: 1, lastInboundAt: at, lastInboundWamid: wamid(`e${made}`), lastAt: at, lastText: "Oi", lastFrom: "cliente", ...data, phone } as never, id);
  return (await getById<Chat>(COLLECTIONS.partnerChats, id))!;
}
export async function makeTemplate(w: ChatWorld, data: Partial<ChatTemplate> = {}): Promise<ChatTemplate> {
  const id = `${w.id}__t${++made}`;
  await create<ChatTemplate>(
    COLLECTIONS.partnerChatTemplates,
    { officeId: w.id, wabaId: w.wabaId, name: `modelo_${made}`, language: "pt_BR", title: "Documento", standard: "documento", body: "Olá! Segue um documento de {{1}}: {{2}}.\n\nSe tiver dúvida, responda por aqui.", header: "documento", fields: [{ key: "cliente", label: "Cliente" }, { key: "documento", label: "Documento" }], category: "utilidade", status: "aprovado", syncedAt: NOW.toISOString(), ...data } as never,
    id,
  );
  return (await getById<ChatTemplate>(COLLECTIONS.partnerChatTemplates, id))!;
}

export const hashOf = (bytes: Uint8Array) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
/** Arquivo do DriveInter com conteúdo de verdade. */
export async function stored(w: World, data: Partial<DriveFile> = {}): Promise<string> {
  const bytes = new Uint8Array(500).fill(7);
  const id = await driveFile(w, { size: bytes.byteLength, chunkSize: 1000, sha256: hashOf(bytes), parts: [hashOf(bytes).slice(7)], ...data });
  await partRef(id, 0).set(partDoc(id, bytes));
  return id;
}

// ---------------------------------------------------------------------------
// Avisos
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;
export const seconds = (at: Date) => String(Math.floor(at.getTime() / 1000));

/** Manda um aviso assinado para a rota e espera o tratamento terminar. */
export async function notify(entryId: string, changes: { field: string; value: Raw }[], signature?: string): Promise<Response> {
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: entryId, changes }] });
  const signed = signature ?? `sha256=${createHmac("sha256", SECRET).update(raw).digest("hex")}`;
  const res = await POST(new NextRequest("https://sistema.example/api/webhooks/connectinter", { method: "POST", body: raw, headers: { "x-hub-signature-256": signed } }));
  await Promise.all(background.splice(0));
  return res;
}
export const change = (w: ChatWorld, field: string, value: Raw) => ({ field, value: { messaging_product: "whatsapp", metadata: { display_phone_number: OFFICE_PHONE, phone_number_id: w.numberId }, ...value } });

export interface Said {
  id: string;
  from?: string;
  userId?: string;
  name?: string;
  at?: Date;
  text?: string;
  /** O resto da mensagem, como a Meta manda. */
  raw?: Raw;
}
const JOANA = "558899112233";
const message = (m: Said): Raw => ({ id: wamid(m.id), timestamp: seconds(m.at ?? new Date()), ...(m.raw ?? { type: "text", text: { body: m.text ?? "Bom dia" } }) });
const profile = (m: Said, phone?: string): Raw => ({ profile: { name: m.name ?? "Joana" }, ...(phone ? { wa_id: phone } : {}), ...(m.userId ? { user_id: m.userId } : {}) });

/** Do cliente. Sem `from`, é a Joana da Padaria e da Oficina; "" = só o código. */
export function inbound(w: ChatWorld, m: Said) {
  const from = m.from ?? JOANA;
  return change(w, "messages", { contacts: [profile(m, from)], messages: [{ ...message(m), ...(from ? { from } : {}), ...(m.userId ? { from_user_id: m.userId } : {}) }] });
}
export const receive = (w: ChatWorld, m: Said) => notify(w.wabaId, [inbound(w, m)]);
/** Escrita pelo escritório no celular. */
export const echoed = (w: ChatWorld, m: Said) => notify(w.wabaId, [change(w, "smb_message_echoes", { message_echoes: [{ ...message(m), from: OFFICE_PHONE, to: m.from ?? JOANA }] })]);
export const status = (w: ChatWorld, id: string, state: string, more: Raw = {}) =>
  notify(w.wabaId, [change(w, "messages", { statuses: [{ id, status: state, timestamp: seconds(new Date()), recipient_id: JOANA, ...more }] })]);
export { JOANA };
