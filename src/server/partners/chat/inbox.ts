import "server-only";
/**
 * Portal do Contador — ConnectInter (seção 8.9): os avisos da Meta. Cada mudança é gravada antes de responder 200 e some
 * depois de tratada; a que falha volta na rotina, com espera crescente. Tratar duas vezes dá no mesmo.
 */
import { createHash } from "node:crypto";
import { COLLECTIONS, type BaseEntity } from "@/domain/types";
import { MENU_BUTTON, type ChatChannel } from "@/domain/partners/office-chat";
import { numberOf, readChange, splitWebhook, type ChatEvent, type RawChange } from "@/domain/partners/office-chat-webhook";
import type { PartnerOffice } from "@/domain/partners/types";
import { col, createIfAbsent, getById, list } from "../../db";
import { docdb } from "../../docdb";
import { sendWhatsappList, sendWhatsappText } from "../../integrations/whatsapp-cloud";
import { discardChatFiles } from "../drive";
import { accountChanged, checkChannel } from "./channels";
import { applyEvent, type AutoReplyOut, type Follow } from "./events";
import { fetchFile } from "./media";
import { applyState, newsOf, recipientOf, senderOf } from "./states";
import { chatModuleOn, chatSettings } from "./store";
import { templateChanged } from "./templates";

export interface InboxNotice extends BaseEntity {
  /** A mudança como veio, em texto: quem lê é o tradutor de avisos. */
  raw: string;
  receivedAt: string;
  /** O número ligado quando o aviso chegou; vazio = em nenhum escritório. Se ele mudar de dono até ser tratado, o aviso não vai junto. */
  channelId?: string;
  /** Quem está tratando tem até aqui; depois, a rotina pega. */
  leaseUntil: string;
  /** Vezes que alguém pegou para tratar, com a de agora: o aviso que derruba a função no meio também é largado um dia. */
  tries: number;
  error?: string;
  /** Desistiu. Fica mais uma semana, para se procurar o motivo, e some. */
  failedAt?: string;
}

const LEASE_MS = 5 * 60_000;
const MAX_TRIES = 10;
const KEEP_FAILED_MS = 7 * 86_400_000;
/** O aviso sobre uma mensagem pode chegar antes dela, que às vezes está na fila: espera por ela até um quarto de hora. */
const EARLY_TRIES = 4;
/** De um número caído chegam muitos avisos juntos: a Meta é consultada uma vez a cada tanto. */
const RECHECK_MS = 10 * 60_000;
const noticeRef = (id: string) => col(COLLECTIONS.partnerChatInbox).doc(id);

/** O número, se algum escritório o tem ligado. */
const linkedNumber = async (numberId: string): Promise<ChatChannel | null> => (await list<ChatChannel>(COLLECTIONS.partnerChatChannels, { where: [["numberId", "==", numberId], ["status", "!=", "desligado"]], limit: 1 }))[0] ?? null;

/** Guarda as mudanças de um aviso. Devolve as que esta execução deve tratar: a repetida já está com outra. */
export async function storeNotice(payload: unknown, now: Date = new Date()): Promise<string[]> {
  const receivedAt = now.toISOString();
  const mine: string[] = [];
  const homes = new Map<string, string>();
  for (const change of splitWebhook(payload)) {
    const raw = JSON.stringify(change);
    const id = createHash("sha256").update(raw).digest("hex");
    const number = numberOf(change);
    if (number && !homes.has(number)) homes.set(number, (await linkedNumber(number))?.id ?? "");
    const { created } = await createIfAbsent<InboxNotice>(COLLECTIONS.partnerChatInbox, id, { raw, receivedAt, ...(number ? { channelId: homes.get(number) } : {}), leaseUntil: new Date(now.getTime() + LEASE_MS).toISOString(), tries: 1 });
    if (created) mine.push(id);
  }
  return mine;
}

/** Trata avisos guardados. O que precisa da Meta (automáticas, arquivos) vem depois de gravar todas as mensagens. */
export async function handleNotices(ids: readonly string[], deadline = Infinity): Promise<{ done: number; waiting: number }> {
  const files: string[] = [];
  let waiting = 0;
  for (const id of ids) {
    const notice = await getById<InboxNotice>(COLLECTIONS.partnerChatInbox, id);
    if (!notice) continue;
    const now = new Date();
    let error: string | undefined;
    try {
      const { settled, follow, failure } = await handle(notice, now);
      files.push(...follow);
      if (failure) throw failure;
      if (!settled && notice.tries <= EARLY_TRIES) error = "Fala de uma mensagem que ainda não chegou.";
    } catch (e) {
      console.error("[connectinter] aviso não tratado", e);
      error = e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 300) : "Erro desconhecido";
    }
    if (error === undefined) await noticeRef(id).delete();
    else {
      waiting++;
      await postpone(notice, error, now);
    }
  }
  for (const id of new Set(files)) {
    if (Date.now() >= deadline) break;
    await fetchFile(id);
  }
  return { done: ids.length - waiting, waiting };
}

const givenUp = (now: Date) => ({ failedAt: now.toISOString(), leaseUntil: new Date(now.getTime() + KEEP_FAILED_MS).toISOString() });
const postpone = (notice: InboxNotice, error: string, now: Date) => {
  // 1, 2, 4… minutos: a primeira espera é a da mensagem que vem logo atrás.
  const wait = Math.min(2 ** (notice.tries - 1), 60) * 60_000;
  return noticeRef(notice.id).update({ error, ...(notice.tries >= MAX_TRIES ? givenUp(now) : { leaseUntil: new Date(now.getTime() + wait).toISOString() }) });
};

interface Handled {
  /** false = fala de algo que ainda não chegou. */
  settled: boolean;
  /** Mensagens com arquivo por buscar. */
  follow: string[];
  /** O primeiro erro: o resto do aviso foi tratado assim mesmo. */
  failure?: unknown;
}

async function handle(notice: InboxNotice, now: Date): Promise<Handled> {
  const change = JSON.parse(notice.raw) as RawChange;
  const events = readChange(change, notice.receivedAt);
  const number = numberOf(change);
  return number ? forNumber(number, notice.channelId, events, now) : forAccount(events, now);
}

async function forAccount(events: readonly ChatEvent[], now: Date): Promise<Handled> {
  for (const event of events) {
    if (event.type === "conta") await accountChanged(event, now);
    else if (event.type === "modelo") await templateChanged(event);
  }
  return { settled: true, follow: [] };
}

/**
 * Número que ninguém ligou, escritório suspenso ou módulo desligado: nada é guardado. `home`: onde ele estava ligado quando o
 * aviso chegou. Um pedaço que falha não segura os outros: o aviso volta inteiro, e o que já foi tratado não muda.
 */
async function forNumber(numberId: string, home: string | undefined, events: readonly ChatEvent[], now: Date): Promise<Handled> {
  const none = { settled: true, follow: [] };
  if (!events.length) return none;
  const channel = await linkedNumber(numberId);
  if (!channel || (home !== undefined && home !== channel.id) || !chatModuleOn(await getById<PartnerOffice>(COLLECTIONS.partnerOffices, channel.officeId))) return none;
  const follow: Follow = { files: [], replies: [], orphans: [] };
  const settings = await chatSettings(channel.officeId);
  let settled = true;
  let failure: unknown;
  const step = async (run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (error) {
      failure ??= error;
    }
  };
  // Um milésimo entre um e outro: no mesmo segundo do WhatsApp, vale a ordem em que vieram.
  for (const [i, event] of events.entries())
    await step(async () => {
      settled = (await applyEvent({ channel, settings, now: new Date(now.getTime() + i), follow }, event)) && settled;
    });
  if (follow.orphans.length) await step(() => discardChatFiles(channel.officeId, follow.orphans));
  for (const reply of follow.replies) await step(() => sendReply(channel, reply));
  // Voltou a chegar mensagem: o número pode ter voltado sem ninguém ligar de novo.
  if (channel.status === "caiu" && now.getTime() - Date.parse(channel.checkedAt ?? channel.statusAt) > RECHECK_MS) await step(() => checkChannel(channel.id, now));
  return { settled, follow: follow.files, failure };
}

/** A automática, já gravada na conversa. Se não sair, a situação dela diz. */
async function sendReply(channel: ChatChannel, { chat, message, menu }: AutoReplyOut): Promise<void> {
  const [to, sender] = [recipientOf(chat), senderOf(channel, message)];
  const result = menu ? await sendWhatsappList(to, { body: menu.body, button: MENU_BUTTON, options: menu.options }, sender) : await sendWhatsappText(to, message.text, undefined, sender);
  await applyState(message.id, newsOf(result, new Date()));
}

/** Avisos que ficaram para trás: a função morreu no meio, ou o tratamento falhou. */
export async function sweepNotices(now: Date, deadline: number): Promise<{ done: number; waiting: number; dropped: number }> {
  const at = now.toISOString();
  const due = await col(COLLECTIONS.partnerChatInbox).where("leaseUntil", "<=", at).orderBy("leaseUntil").select("failedAt", "leaseUntil").limit(500).get();
  const dead = due.docs.filter((d) => d.get("failedAt"));
  if (dead.length) {
    const batch = docdb.batch();
    for (const d of dead) batch.delete(d.ref);
    await batch.commit();
  }
  const out = { done: 0, waiting: 0, dropped: dead.length };
  for (const d of due.docs.filter((d) => !d.get("failedAt"))) {
    if (Date.now() >= deadline) break;
    if (!(await take(d.id, now))) continue;
    const { done, waiting } = await handleNotices([d.id], deadline);
    out.done += done;
    out.waiting += waiting;
  }
  return out;
}

/** Só um trata: quem renova o prazo primeiro. */
const take = (id: string, now: Date): Promise<boolean> =>
  docdb.runTransaction(async (tx) => {
    const snap = await tx.get(noticeRef(id));
    if (!snap.exists || String(snap.get("leaseUntil")) > now.toISOString()) return false;
    const tries = Number(snap.get("tries")) + 1;
    tx.update(snap.ref, tries > MAX_TRIES ? givenUp(now) : { tries, leaseUntil: new Date(now.getTime() + LEASE_MS).toISOString() });
    return tries <= MAX_TRIES;
  });
