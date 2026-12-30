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
  /** Quem está tratando tem até aqui; depois, a rotina pega. */
  leaseUntil: string;
  tries: number;
  error?: string;
  /** Desistiu. Fica mais uma semana, para se procurar o motivo, e some. */
  failedAt?: string;
}

const LEASE_MS = 5 * 60_000;
const MAX_TRIES = 10;
const KEEP_FAILED_MS = 7 * 86_400_000;
/** O aviso sobre uma mensagem pode chegar antes dela: vale uma segunda tentativa. */
const EARLY_MS = 2 * 60_000;
/** De um número caído chegam muitos avisos juntos: a Meta é consultada uma vez a cada tanto. */
const RECHECK_MS = 10 * 60_000;
const noticeRef = (id: string) => col(COLLECTIONS.partnerChatInbox).doc(id);

/** Guarda as mudanças de um aviso. Devolve as que esta execução deve tratar: a repetida já está com outra. */
export async function storeNotice(payload: unknown, now: Date = new Date()): Promise<string[]> {
  const receivedAt = now.toISOString();
  const mine: string[] = [];
  for (const change of splitWebhook(payload)) {
    const raw = JSON.stringify(change);
    const id = createHash("sha256").update(raw).digest("hex");
    const { created } = await createIfAbsent<InboxNotice>(COLLECTIONS.partnerChatInbox, id, { raw, receivedAt, leaseUntil: new Date(now.getTime() + LEASE_MS).toISOString(), tries: 0 });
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
      const { settled, follow } = await handle(notice, now);
      files.push(...follow);
      if (!settled && notice.tries === 0 && now.getTime() - Date.parse(notice.receivedAt) < EARLY_MS) error = "Fala de uma mensagem que ainda não chegou.";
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

const postpone = (notice: InboxNotice, error: string, now: Date) => {
  const tries = notice.tries + 1;
  const given = tries >= MAX_TRIES;
  // 1, 2, 4… minutos: a primeira espera é a da mensagem que vem logo atrás.
  const leaseUntil = new Date(now.getTime() + (given ? KEEP_FAILED_MS : Math.min(2 ** (tries - 1), 60) * 60_000)).toISOString();
  return noticeRef(notice.id).update({ tries, error, leaseUntil, ...(given ? { failedAt: now.toISOString() } : {}) });
};

async function handle(notice: InboxNotice, now: Date): Promise<{ settled: boolean; follow: string[] }> {
  const change = JSON.parse(notice.raw) as RawChange;
  const events = readChange(change, notice.receivedAt);
  const number = numberOf(change);
  return number ? forNumber(number, events, now) : forAccount(events, now);
}

async function forAccount(events: readonly ChatEvent[], now: Date): Promise<{ settled: boolean; follow: string[] }> {
  for (const event of events) {
    if (event.type === "conta") await accountChanged(event, now);
    else if (event.type === "modelo") await templateChanged(event);
  }
  return { settled: true, follow: [] };
}

/** Número que ninguém ligou, escritório suspenso ou módulo desligado: nada é guardado. */
async function forNumber(numberId: string, events: readonly ChatEvent[], now: Date): Promise<{ settled: boolean; follow: string[] }> {
  const none = { settled: true, follow: [] };
  if (!events.length) return none;
  const [channel] = await list<ChatChannel>(COLLECTIONS.partnerChatChannels, { where: [["numberId", "==", numberId], ["status", "!=", "desligado"]], limit: 1 });
  if (!channel || !chatModuleOn(await getById<PartnerOffice>(COLLECTIONS.partnerOffices, channel.officeId))) return none;
  const follow: Follow = { files: [], replies: [], orphans: [] };
  const to = { channel, settings: await chatSettings(channel.officeId), now, follow };
  let settled = true;
  for (const event of events) settled = (await applyEvent(to, event)) && settled;
  if (follow.orphans.length) await discardChatFiles(channel.officeId, follow.orphans);
  for (const reply of follow.replies) await sendReply(channel, reply);
  // Voltou a chegar mensagem: o número pode ter voltado sem ninguém ligar de novo.
  if (channel.status === "caiu" && now.getTime() - Date.parse(channel.checkedAt ?? channel.statusAt) > RECHECK_MS) await checkChannel(channel.id, now);
  return { settled, follow: follow.files };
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
  const due = await col(COLLECTIONS.partnerChatInbox).where("leaseUntil", "<=", at).orderBy("leaseUntil").limit(500).get();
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
    tx.update(snap.ref, { leaseUntil: new Date(now.getTime() + LEASE_MS).toISOString() });
    return true;
  });
