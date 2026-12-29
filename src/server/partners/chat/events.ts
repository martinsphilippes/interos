import "server-only";
/**
 * Portal do Contador — ConnectInter (seção 8.9): o que cada aviso do WhatsApp muda nas conversas de um número. Aviso
 * repetido ou fora de ordem dá no mesmo. Nada aqui fala com a Meta: o que falta fazer com ela volta em `Follow`.
 */
import { COLLECTIONS } from "@/domain/types";
import {
  DEFAULT_HOURS,
  DEFAULT_MENU_DEPARTMENTS,
  DEFAULT_MENU_TEXT,
  afterHistory,
  afterInbound,
  afterOutbound,
  autoReplyFor,
  clientsOf,
  closedTextOf,
  contactKeys,
  menuChoice,
  menuOptions,
  ownerOf,
  phoneText,
  previewOf,
  withContact,
  type AutoReply,
  type Chat,
  type ChatChannel,
  type ChatFile,
  type ChatMessage,
  type ChatSettings,
  type ContactRef,
} from "@/domain/partners/office-chat";
import { refusalText } from "@/domain/partners/office-chat-errors";
import type { ChatEvent, ReadMessage } from "@/domain/partners/office-chat-webhook";
import { ORG_ID, getById, newId, orgQuery } from "../../db";
import { docdb, type Transaction } from "../../docdb";
import { refusedLater } from "./batches";
import { applyState, waitOf } from "./states";
import {
  WHATSAPP_ACTOR,
  arrivedId,
  byWamid,
  channelRef,
  chatRef,
  countMonth,
  entityOf,
  holdContact,
  keeperOf,
  logInChat,
  messageRef,
  newMessage,
  officeBook,
  stableId,
  touch,
  withMessage,
  writeChat,
  writeMessage,
  type HeldContact,
  type OfficeBook,
} from "./store";

/** O que fazer depois de gravar. */
export interface Follow {
  /** Mensagens com arquivo por buscar na Meta. */
  files: string[];
  /** Automáticas gravadas, prontas para sair. */
  replies: AutoReplyOut[];
  /** Arquivos que não são de mais ninguém. */
  orphans: string[];
}
export interface AutoReplyOut {
  chat: Pick<Chat, "phone" | "userId">;
  message: ChatMessage;
  /** Só no menu: o texto sem a lista, e as opções. */
  menu?: { body: string; options: { id: string; title: string }[] };
}

/** Os avisos de um número, um depois do outro. */
export interface Arrivals {
  channel: ChatChannel;
  settings: ChatSettings | null;
  now: Date;
  follow: Follow;
}

type Of<T extends ChatEvent["type"]> = Extract<ChatEvent, { type: T }>;

/** false = fala de uma mensagem que ainda não chegou aqui: vale tentar de novo daqui a pouco. */
export async function applyEvent(to: Arrivals, event: ChatEvent): Promise<boolean> {
  switch (event.type) {
    case "mensagem":
      if (event.history) await storeHistory(to, event.contact, [event.message], await officeBook(to.channel.officeId));
      else if (event.message.from === "cliente") await receive(to, event.contact, event.message);
      else await echo(to, event.contact, event.message);
      return true;
    case "reacao":
    case "editada":
    case "apagada":
      return mark(to, event);
    case "situacao":
      return news(to, event);
    case "troca":
      await trade(to, event);
      return true;
    case "agenda":
      await storeNames(to, event.entries);
      return true;
    case "historico":
      await storeThreads(to, event);
      return true;
    case "historico-recusado":
      await channelRef(to.channel.id).update({ historySync: "recusada" });
      return true;
    default:
      return true;
  }
}

/** Arquivo que ainda está na Meta. */
const incoming = (file: ReadMessage["file"], at: string): ChatFile | undefined => file && { ...file, state: "chegando", tries: 0, nextAt: at };
const contentOf = (m: ReadMessage) => ({ at: m.at, kind: m.kind, text: m.text, wamid: m.wamid, quote: m.quote, forwarded: m.forwarded });
const arrivalOf = (m: ReadMessage) => ({ at: m.at, preview: previewOf(m), wamid: m.wamid });

/** Conversa particular: nada é guardado, a não ser outro jeito de reconhecer a pessoa. */
function skipPersonal(to: Arrivals, held: HeldContact): boolean {
  if (!held.chat.personal) return false;
  if (held.learned) held.save();
  to.follow.orphans.push(...held.orphans);
  return true;
}

// ---------------------------------------------------------------------------
// Do cliente
// ---------------------------------------------------------------------------

/** Aviso que ficou preso no caminho não merece mais resposta de robô. */
const AUTO_WITHIN_MS = 10 * 60_000;

async function receive(to: Arrivals, contact: ContactRef, m: ReadMessage): Promise<void> {
  const { channel, settings, now, follow } = to;
  const at = now.toISOString();
  const id = arrivedId(channel.id, m.wamid);
  const fresh = channel.status === "ativo" && now.getTime() - Date.parse(m.at) < AUTO_WITHIN_MS;
  const reply = await docdb.runTransaction(async (tx) => {
    const held = await holdContact(tx, channel, contact, at);
    const { chat } = held;
    if (skipPersonal(to, held)) return null;
    if ((await tx.get(messageRef(id))).exists) return null;
    const auto = fresh ? autoReplyFor(chat, settings, now) : null;
    const department = menuChoice(m.choice) ?? undefined;
    // Escolheu no menu depois que alguém já tinha respondido: fica com quem está atendendo.
    const attended = Boolean(chat.menuAt && chat.lastReplyAt && chat.lastReplyAt > chat.menuAt);
    const keeper = department && !attended ? await keeperOf(tx, chat, department) : chat.status === "aberta" ? chat.assigneeId : await keeperOf(tx, chat);
    held.save({
      ...afterInbound(chat, arrivalOf(m)),
      assigneeId: keeper,
      ...(department ? { department } : {}),
      ...(auto === "menu" ? { menuAt: at } : auto === "fechado" ? { closedNoticeAt: at } : {}),
    });
    writeMessage(tx, newMessage(chat, id, { ...contentOf(m), from: "cliente", file: incoming(m.file, at) }, at), at);
    const out = auto && autoReply(chat, id, auto, settings, at);
    if (out) writeMessage(tx, out.message, at);
    countMonth(tx, chat, new Date(m.at), { received: 1 });
    touch(tx, channel.id);
    return out;
  });
  if (m.file) follow.files.push(id);
  if (reply) follow.replies.push(reply);
}

function autoReply(chat: Chat, cause: string, auto: AutoReply, settings: ChatSettings | null, at: string): AutoReplyOut {
  const id = stableId("auto", cause);
  const base = { at, from: "escritorio" as const, kind: "texto" as const, auto, state: "enviando" as const };
  if (auto === "fechado") return { chat, message: newMessage(chat, id, { ...base, text: settings?.closedText || closedTextOf(settings?.hours ?? DEFAULT_HOURS) }, at) };
  const body = settings?.menuText || DEFAULT_MENU_TEXT;
  const options = menuOptions(settings?.menuDepartments?.length ? settings.menuDepartments : DEFAULT_MENU_DEPARTMENTS);
  return { chat, message: newMessage(chat, id, { ...base, text: [body, "", ...options.map((o) => `• ${o.title}`)].join("\n") }, at), menu: { body, options } };
}

// ---------------------------------------------------------------------------
// Do escritório, pelo celular
// ---------------------------------------------------------------------------

async function echo(to: Arrivals, contact: ContactRef, m: ReadMessage): Promise<void> {
  const { channel, settings, now, follow } = to;
  const at = now.toISOString();
  // O que saiu por aqui já está na conversa.
  if (await byWamid(channel.id, m.wamid)) return;
  const id = arrivedId(channel.id, m.wamid);
  await docdb.runTransaction(async (tx) => {
    const held = await holdContact(tx, channel, contact, at);
    const { chat } = held;
    if (skipPersonal(to, held)) return;
    if ((await tx.get(messageRef(id))).exists) return;
    held.save(afterOutbound(chat, arrivalOf(m), "pessoa"));
    writeMessage(tx, newMessage(chat, id, { ...contentOf(m), from: "escritorio", byPhone: true, state: "enviada", file: incoming(m.file, at) }, at), at);
    countMonth(tx, chat, new Date(m.at), { sent: 1, wait: waitOf(chat, m.at, settings) });
    touch(tx, channel.id);
  });
  if (m.file) follow.files.push(id);
}

// ---------------------------------------------------------------------------
// Sobre uma mensagem que já está aqui
// ---------------------------------------------------------------------------

async function mark(to: Arrivals, e: Of<"reacao" | "editada" | "apagada">): Promise<boolean> {
  const found = await byWamid(to.channel.id, e.wamid);
  if (!found) return false;
  const now = to.now.toISOString();
  await withMessage(found.id, async (tx, chat, m) => {
    const next = marked(m, e);
    if (!next) return;
    // A lista mostra a última linha: se foi ela que mudou, muda junto.
    if (chat.lastAt === m.at && chat.lastText === previewOf(m)) writeChat(tx, { ...chat, lastText: previewOf(next) }, now);
    writeMessage(tx, next, now);
    touch(tx, chat.channelId);
  });
  return true;
}

/** null = nada muda: já estava assim, ou quem mandou o aviso não escreveu a mensagem. */
function marked(m: ChatMessage, e: Of<"reacao" | "editada" | "apagada">): ChatMessage | null {
  if (e.type === "reacao") return m.reactions?.[e.from] === (e.emoji ?? undefined) ? null : { ...m, reactions: { ...m.reactions, [e.from]: e.emoji ?? undefined } };
  if (m.from !== e.from || m.deletedAt) return null;
  if (e.type === "apagada") return { ...m, text: "", original: m.original ?? m.text, deletedAt: e.at, deletedBy: e.from };
  return m.text === e.text || (m.editedAt && m.editedAt > e.at) ? null : { ...m, text: e.text, original: m.original ?? m.text, editedAt: e.at };
}

async function news(to: Arrivals, e: Of<"situacao">): Promise<boolean> {
  // O código que mandamos junto acha a mensagem até quando a resposta da Meta se perdeu.
  const own = e.ref ? await getById<ChatMessage>(COLLECTIONS.partnerChatMessages, e.ref) : null;
  const m = own?.channelId === to.channel.id ? own : await byWamid(to.channel.id, e.wamid);
  if (!m) return Boolean(e.ref);
  const after = await applyState(m.id, { state: e.state, at: e.at, wamid: e.wamid, billing: e.billing, ...(e.state === "falhou" ? { code: e.code, error: refusalText(e.code, e.detail) } : {}) });
  if (after && m.state !== "falhou") await refusedLater(after);
  return true;
}

// ---------------------------------------------------------------------------
// Sobre a pessoa
// ---------------------------------------------------------------------------

async function trade(to: Arrivals, e: Of<"troca">): Promise<void> {
  const at = to.now.toISOString();
  await docdb.runTransaction(async (tx) => {
    const held = await holdContact(tx, to.channel, e.to, at, e.contact);
    if (!held.before || !held.learned || skipPersonal(to, held)) return;
    const chat = held.save();
    if (!chat.status) return;
    if (e.to.phone) logInChat(tx, chat, `Trocou de número: agora é ${phoneText(e.to.phone)}`, null, at);
    touch(tx, chat.channelId);
  });
}

/** Nomes da agenda por transação. */
const NAMES_AT_ONCE = 50;

/** A agenda do celular dá nome às conversas. Quem nunca escreveu fica guardado, sem aparecer, até escrever. */
async function storeNames(to: Arrivals, entries: Of<"agenda">["entries"]): Promise<void> {
  const { channel } = to;
  const at = to.now.toISOString();
  const known = entries.filter((e) => e.name && contactKeys(channel.id, e.contact).length);
  for (let i = 0; i < known.length; i += NAMES_AT_ONCE) {
    const block = known.slice(i, i + NAMES_AT_ONCE);
    const keys = [...new Set(block.flatMap((e) => contactKeys(channel.id, e.contact)))];
    await docdb.runTransaction(async (tx) => {
      const homes = await tx.getAll(...keys.map((key) => chatRef(stableId(key))));
      const taken = new Set(homes.filter((home) => home.exists).map((home) => home.id));
      const found = await tx.get(orgQuery(COLLECTIONS.partnerChats, [["keys", "array-contains-any", keys]]));
      const byKey = new Map(found.docs.map((d) => entityOf<Chat>(d)).flatMap((c) => c.keys.map((key) => [key, c] as const)));
      const changed = new Map<string, Chat>();
      for (const { contact, name } of block) {
        const own = contactKeys(channel.id, contact);
        const before = own.map((key) => byKey.get(key)).find(Boolean);
        if (before?.savedName === name && own.every((key) => before?.keys.includes(key))) continue;
        const id = taken.has(stableId(own[0])) ? newId(COLLECTIONS.partnerChats) : stableId(own[0]);
        const base: Chat = before ?? { id, organizationId: ORG_ID, officeId: channel.officeId, channelId: channel.id, keys: own, createdAt: at, updatedAt: at, createdBy: WHATSAPP_ACTOR };
        const next: Chat = { ...base, ...withContact(channel.id, base, contact), savedName: name };
        taken.add(next.id);
        changed.set(next.id, next);
        for (const key of next.keys) byKey.set(key, next);
      }
      for (const chat of changed.values()) writeChat(tx, chat, at);
      if (changed.size) touch(tx, channel.id);
    });
  }
  await setSync(channel.id, { contactSync: "pronta" });
}

// ---------------------------------------------------------------------------
// O histórico do celular
// ---------------------------------------------------------------------------

const MESSAGES_AT_ONCE = 200;
const THREADS_AT_ONCE = 3;

/** Andamento das sincronizações, que não anda para trás: os avisos chegam fora de ordem. */
const setSync = (channelId: string, patch: Pick<ChatChannel, "contactSync" | "historySync" | "historyProgress">) =>
  docdb.runTransaction(async (tx) => {
    const snap = await tx.get(channelRef(channelId));
    if (!snap.exists) return;
    const now = entityOf<ChatChannel>(snap);
    const historyProgress = Math.max(now.historyProgress ?? 0, patch.historyProgress ?? 0);
    const historySync = patch.historyProgress === undefined ? patch.historySync : historyProgress >= 100 ? "pronta" : "chegando";
    tx.update(snap.ref, { ...(patch.contactSync ? { contactSync: patch.contactSync } : {}), ...(historySync ? { historySync, historyProgress } : {}) });
  });

async function storeThreads(to: Arrivals, e: Of<"historico">): Promise<void> {
  const book = await officeBook(to.channel.officeId);
  const queue = [...e.threads];
  const work = async () => {
    for (let thread = queue.shift(); thread; thread = queue.shift()) await storeHistory(to, thread.contact, thread.messages, book);
  };
  await Promise.all(Array.from({ length: THREADS_AT_ONCE }, work));
  await setSync(to.channel.id, { historyProgress: e.progress ?? 0 });
}

/** Mensagens de antes de ligar o número. De quem não é cliente, ficam só para o responsável, e sem os arquivos. */
async function storeHistory(to: Arrivals, contact: ContactRef, messages: readonly ReadMessage[], book: OfficeBook): Promise<void> {
  for (let i = 0; i < messages.length; i += MESSAGES_AT_ONCE) {
    const files = await docdb.runTransaction((tx) => storePast(tx, to, contact, messages.slice(i, i + MESSAGES_AT_ONCE), book));
    to.follow.files.push(...files);
  }
}

async function storePast(tx: Transaction, to: Arrivals, contact: ContactRef, block: readonly ReadMessage[], { book, clients, active }: OfficeBook): Promise<string[]> {
  const { channel, now } = to;
  const at = now.toISOString();
  const held = await holdContact(tx, channel, contact, at);
  const { chat } = held;
  if (skipPersonal(to, held)) return [];
  const mine = clientsOf(chat, book);
  const oldHidden = chat.oldHidden ?? (mine.length ? undefined : true);
  // Pelo id do WhatsApp: ao ligar o número de novo, o que saiu por aqui também vem no histórico. Só quem trava a conversa
  // grava nela, e a leitura não precisa de outra trava.
  const past = await tx.getUnlocked(orgQuery(COLLECTIONS.partnerChatMessages, [["chatId", "==", chat.id], ["wamid", "in", block.map((m) => m.wamid)]]));
  const known = new Map(past.docs.map((d) => entityOf<ChatMessage>(d)).map((m) => [m.wamid, m]));
  const writes = new Map<string, ChatMessage>();
  const added: ReadMessage[] = [];
  for (const m of block) {
    const file = oldHidden ? undefined : incoming(m.file, at);
    const before = writes.get(m.wamid) ?? known.get(m.wamid);
    // O arquivo vem num aviso à parte, e troca a linha que dizia que ele ficou no celular.
    if (before) {
      if (before.history && m.file && (before.kind === "outro" || (file && !before.file))) writes.set(m.wamid, { ...before, kind: m.kind, text: m.text, file });
      continue;
    }
    const own = m.from === "escritorio";
    const id = arrivedId(channel.id, m.wamid);
    writes.set(m.wamid, newMessage(chat, id, { ...contentOf(m), from: m.from, file, history: true, ...(own ? { byPhone: true as const, state: m.state ?? "enviada" } : {}) }, at));
    added.push(m);
  }
  if (!writes.size && !held.learned) return [];
  const patch = afterHistory(chat, added.map((m) => ({ ...arrivalOf(m), from: m.from })), now);
  held.save({ ...patch, oldHidden, assigneeId: chat.assigneeId ?? (patch.waitingSince ? ownerOf(mine, chat.department, clients, active) : undefined) });
  for (const m of writes.values()) writeMessage(tx, m, at);
  touch(tx, channel.id);
  return [...writes.values()].filter((m) => m.file?.state === "chegando").map((m) => m.id);
}
