import "server-only";
/**
 * Portal do Contador — ConnectInter (seção 8.9): a situação de cada mensagem do escritório, num lugar só. A resposta da
 * Meta ao envio, os avisos que chegam depois (fora de ordem e repetidos) e a rotina que encerra o que ficou no meio passam
 * todos por `applyState`, que acerta junto a conversa, o lote, o arquivo no DriveInter e a conta do mês.
 */
import { COLLECTIONS } from "@/domain/types";
import {
  DEFAULT_HOURS,
  advances,
  afterFailure,
  afterOutbound,
  chatName,
  openMinutes,
  previewOf,
  waitBucket,
  type Chat,
  type ChatBilling,
  type ChatChannel,
  type ChatMessage,
  type ChatMessageState,
  type ChatSettings,
  type WaitBucket,
} from "@/domain/partners/office-chat";
import { countChange, type ChatBatchItem } from "@/domain/partners/office-chat-batch";
import { withLog, type DriveFile } from "@/domain/partners/office-drive";
import { col, stripUndefined } from "../../db";
import { FieldValue, type DocumentSnapshot, type Transaction } from "../../docdb";
import type { ProviderResult } from "../../integrations/providers";
import type { WhatsappRecipient, WhatsappSender } from "../../integrations/whatsapp-cloud";
import { accountOf } from "../../integrations/meta-connect";
import { writeFile } from "../drive";
import { batchRef, countMonth, entityOf, itemRef, touch, withMessage, writeChat, writeMessage, type MonthCount } from "./store";

export interface StateNews {
  state: ChatMessageState;
  at: string;
  wamid?: string;
  /** Por que não foi, em português. */
  error?: string;
  code?: number;
  billing?: ChatBilling;
}

const went = (state: ChatMessageState | undefined): boolean => state === "enviada" || state === "entregue" || state === "lida";
/** A Meta cobra a entregue, uma vez. */
const billed = (m: ChatMessage): boolean => Boolean(m.billing) && (m.state === "entregue" || m.state === "lida");

function withNews(m: ChatMessage, news: StateNews): ChatMessage {
  const forward = advances(m.state, news.state);
  const arrived = news.state === "entregue" || news.state === "lida";
  return {
    ...m,
    ...(forward ? { state: news.state, error: news.state === "falhou" ? news.error : undefined, errorCode: news.state === "falhou" ? news.code : undefined } : {}),
    wamid: m.wamid ?? news.wamid,
    billing: m.billing ?? news.billing,
    deliveredAt: m.deliveredAt ?? (arrived ? news.at : undefined),
    readAt: m.readAt ?? (news.state === "lida" ? news.at : undefined),
  };
}

/** Em quanto tempo quem esperava foi respondido, contando só o horário de atendimento. */
export function waitOf(chat: Pick<Chat, "waitingSince">, at: string, settings: Pick<ChatSettings, "hours"> | null): WaitBucket | undefined {
  return chat.waitingSince && chat.waitingSince < at ? waitBucket(openMinutes(settings?.hours ?? DEFAULT_HOURS, new Date(chat.waitingSince), new Date(at))) : undefined;
}

/** O que muda na conversa quando a mensagem vai ou volta. As automáticas não são resposta de ninguém. */
function chatChange(chat: Chat, m: ChatMessage, was: boolean, is: boolean): Partial<Chat> {
  if (was === is || m.auto) return {};
  if (!is) return m.batchId ? {} : afterFailure(chat, m);
  return { ...afterOutbound(chat, { at: m.at, preview: previewOf(m), wamid: m.wamid }, m.batchId ? "lote" : "pessoa", m.byId), ...(m.template ? { templateAt: m.at } : {}) };
}

type Reach = "foi" | "incerta" | "nao";
const reachOf = (state: ChatMessageState | undefined): Reach => (went(state) ? "foi" : state === "incerta" ? "incerta" : "nao");

/**
 * O arquivo guarda para quem foi pelo WhatsApp, e se a Meta confirmou. Se a mensagem volta, a marca sai: ele ainda precisa
 * ser mandado.
 */
function fileChange(file: DriveFile, before: ChatMessage, m: ChatMessage, to: string, at: string): DriveFile | null {
  const [was, is] = [reachOf(before.state), reachOf(m.state)];
  if (was === is) return null;
  const byName = m.byName ?? "Escritório";
  const logged = (name: string, text: string) => withLog(file.log, { at, byName: name, text });
  if (is !== "nao") {
    const wa = { at: m.at, byName, messageId: m.id, ...(is === "incerta" ? { unsure: true as const } : {}) };
    if (was !== "incerta") return { ...file, wa, log: logged(byName, `Mandou pelo WhatsApp para ${to}${is === "incerta" ? ", sem confirmação" : ""}`) };
    // A confirmação atrasada não volta a marcar o arquivo que mudou de cliente, nem o que já foi de novo.
    return { ...file, ...(file.wa?.messageId === m.id ? { wa } : {}), log: logged("WhatsApp", `Confirmou que foi para ${to}`) };
  }
  return file.wa?.messageId === m.id ? { ...file, wa: undefined, log: logged("WhatsApp", `Não chegou a ${to}`) } : null;
}

/** Leva a mensagem à situação nova, se ela anda para a frente. Devolve como ficou; null = não existe mais. */
export const applyState = (messageId: string, news: StateNews): Promise<ChatMessage | null> => withMessage(messageId, (tx, chat, before) => change(tx, chat, before, news));

async function change(tx: Transaction, chat: Chat, before: ChatMessage, news: StateNews): Promise<ChatMessage> {
  let after = withNews(before, news);
  if (after.state === before.state && after.wamid === before.wamid && after.billing === before.billing && after.deliveredAt === before.deliveredAt && after.readAt === before.readAt) return before;
  // Arquivo do DriveInter que o escritório mandou: guarda para quem foi. O do celular não tem o que guardar.
  const fileId = before.byPhone ? undefined : before.file?.id;
  const refs = [...(before.itemId ? [itemRef(before.itemId)] : []), ...(fileId ? [col(COLLECTIONS.partnerFiles).doc(fileId)] : [])];
  const snaps = refs.length ? await tx.getAll(...refs) : [];
  const [settingsSnap] = await tx.getAllUnlocked(col(COLLECTIONS.partnerChatSettings).doc(chat.officeId));
  const settings = settingsSnap.exists ? entityOf<ChatSettings>(settingsSnap) : null;
  const read = <T>(id: string | undefined): T | null => {
    const snap = id ? snaps.find((s: DocumentSnapshot) => s.id === id && s.exists) : undefined;
    return snap ? entityOf<T>(snap) : null;
  };
  const now = new Date().toISOString();
  const [was, is] = [went(before.state), went(after.state)];
  const person = !after.batchId && !after.auto;
  if (is && !was && person && chat.waitingSince && chat.waitingSince < after.at) after = { ...after, answers: chat.waitingSince };

  const patch = chatChange(chat, after, was, is);
  if (Object.keys(patch).length) writeChat(tx, { ...chat, ...patch }, now);
  writeMessage(tx, after, now);
  const item = read<ChatBatchItem>(before.itemId);
  if (item && item.messageId === after.id && after.state && after.state !== item.state) {
    const { id, ...data } = item;
    const count = countChange(item.state, after.state);
    tx.set(itemRef(id), stripUndefined({ ...data, state: after.state, error: after.error, sentAt: is && !was ? after.at : item.sentAt, deliveredAt: after.deliveredAt, readAt: after.readAt, updatedAt: now }));
    tx.update(batchRef(item.batchId), Object.fromEntries(Object.entries(count).filter(([, n]) => n).map(([key, n]) => [key, FieldValue.increment(n)])));
  }
  const file = read<DriveFile>(fileId);
  // O arquivo é visto por quem não vê a conversa reservada.
  const marked = file?.status === "ativo" ? fileChange(file, before, after, chat.reserved ? "uma conversa reservada" : chatName(chat), now) : null;
  if (marked) writeFile(tx, marked, now);

  const month: MonthCount = {
    ...(was === is ? {} : { sent: is ? 1 : -1 }),
    ...(is && !was && person ? { wait: waitOf(chat, after.at, settings) } : {}),
    ...(was && !is && person && before.answers ? { unwait: waitOf({ waitingSince: before.answers }, after.at, settings) } : {}),
    ...(billed(after) && !billed(before) ? { billed: after.billing } : {}),
  };
  if (Object.keys(month).length) countMonth(tx, chat, new Date(after.at), month);
  touch(tx, chat.channelId);
  return after;
}

/** O que a resposta da Meta diz da mensagem. Sem resposta, pode ter ido: nunca se manda de novo sozinha. */
export function newsOf(result: ProviderResult, now: Date): StateNews {
  const at = now.toISOString();
  if (result.ok) return { state: "enviada", at, wamid: result.externalId };
  if (result.unanswered) return { state: "incerta", at };
  return { state: "falhou", at, error: result.error, code: result.code };
}

/** Quem manda (com o nosso código, que volta em cada aviso) e para quem: o telefone ou o código da pessoa na Meta. */
export const senderOf = (channel: ChatChannel, message: Pick<ChatMessage, "id">): WhatsappSender => ({ account: accountOf(channel), ref: message.id });
export const recipientOf = (chat: Pick<Chat, "phone" | "userId">): WhatsappRecipient => (chat.phone ? `+${chat.phone}` : { userId: chat.userId ?? "" });
