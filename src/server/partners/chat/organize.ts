import "server-only";
/**
 * Portal do Contador — ConnectInter (seção 8.9): quem cuida da conversa, de que cliente ela é e quem a vê. Cada mudança
 * deixa uma linha na própria conversa, com o nome de quem mexeu. Excluir e marcar como particular apagam de verdade.
 */
import { COLLECTIONS } from "@/domain/types";
import { CHAT_NAME_MAX, asPersonal, canSeeChat, canSeeMessage, chatName, linkClient, type Chat, type ChatChannel, type ChatMessage } from "@/domain/partners/office-chat";
import { OFFICE_DEPARTMENT_LABELS, type OfficeClient, type OfficeDepartment } from "@/domain/partners/office-clients";
import type { DriveFile, DrivePlace } from "@/domain/partners/office-drive";
import type { OfficeTask } from "@/domain/partners/office-tasks";
import { BusinessError } from "../../auth/error-classes";
import { col, getById, orgQuery, stripUndefined } from "../../db";
import { docdb, type Transaction } from "../../docdb";
import { accountOf } from "../../integrations/meta-connect";
import { markWhatsappRead } from "../../integrations/whatsapp-cloud";
import { doomChatFiles, keepChatFile, wipeChatFiles, type DriveAccess } from "../drive";
import { noticeOffice } from "../notices";
import { draftTask, type NewTaskInput } from "../tasks";
import { auditChat } from "./channels";
import { CHAT_NOT_FOUND, chatRef, chatSettings, holdChat, keeperOf, lockChat, lockMessage, logInChat, officeAttendants, officeBook, touch, withMessage, writeChat, writeMessage, type ChatWho } from "./store";

const MESSAGE_NOT_FOUND = "Mensagem não encontrada. Recarregue a página.";
const ONLY_RESPONSIBLE = "Só o responsável pelo escritório pode fazer isso.";

export type ChatChange =
  | { kind: "assumir" | "encerrar" | "reabrir" }
  /** Sem pessoa nem departamento: volta para "sem dono". */
  | { kind: "passar"; personId?: string; department?: OfficeDepartment }
  | { kind: "cliente"; clientId: string; on: boolean }
  /** Vazio: volta o nome do celular ou do perfil. */
  | { kind: "nome"; name: string }
  | { kind: "lote"; receives: boolean }
  /** Só o responsável. */
  | { kind: "reservar"; on: boolean }
  | { kind: "liberar-antigas" };

interface Changed {
  chat: Partial<Chat>;
  /** Como fica escrito na conversa, depois do nome de quem mexeu. */
  log?: string;
  /** Quem passou a cuidar, e não foi quem mexeu. */
  tell?: string;
}

/** Muda a conversa e registra nela quem mudou. */
export async function changeChat(officeId: string, id: string, change: ChatChange, who: ChatWho, now: Date = new Date()): Promise<void> {
  if ((change.kind === "reservar" || change.kind === "liberar-antigas") && !who.responsible) throw new BusinessError(ONLY_RESPONSIBLE);
  const client = change.kind === "cliente" ? await getById<OfficeClient>(COLLECTIONS.partnerOfficeClients, change.clientId) : null;
  if (change.kind === "cliente" && client?.officeId !== officeId) throw new BusinessError("Cliente não encontrado.");
  const at = now.toISOString();
  const done = await docdb.runTransaction(async (tx) => {
    const chat = await holdChat(tx, officeId, id, who);
    const changed = await changeOf(tx, chat, change, who, client);
    if (!changed) return null;
    const next: Chat = { ...chat, ...changed.chat };
    writeChat(tx, next, at);
    if (changed.log) logInChat(tx, chat, `${who.actor.name} ${changed.log}`, who.actor, at);
    touch(tx, chat.channelId);
    return { chat: next, tell: changed.tell };
  });
  if (!done?.tell || done.tell === who.actor.id) return;
  const to = done.tell;
  await noticeOffice({
    officeId,
    kind: "conversa_esperando",
    title: `${who.actor.name} passou uma conversa para você`,
    body: chatName(done.chat),
    href: `/portal-contador/conversas?conversa=${encodeURIComponent(id)}`,
    entity: { type: "partner_chat", id },
    eventKey: `chat_passada_${id}_${now.getTime()}`,
    only: (m) => m.partnerUserId === to,
    email: null,
  });
}

/** null = já estava assim. */
async function changeOf(tx: Transaction, chat: Chat, change: ChatChange, who: ChatWho, client: OfficeClient | null): Promise<Changed | null> {
  switch (change.kind) {
    case "assumir":
      return chat.assigneeId === who.actor.id && chat.status === "aberta" ? null : { chat: { assigneeId: who.actor.id, status: "aberta" }, log: "assumiu a conversa" };
    case "encerrar":
      // Quem cuidava continua: se o cliente escrever de novo, volta para a mesma pessoa.
      return chat.status === "encerrada" ? null : { chat: { status: "encerrada", waitingSince: undefined, unread: undefined }, log: "encerrou a conversa" };
    case "reabrir":
      return chat.status === "aberta" ? null : { chat: { status: "aberta" }, log: "reabriu a conversa" };
    case "passar":
      return pass(tx, chat, change);
    case "cliente": {
      const { book } = await officeBook(chat.officeId, tx);
      const receives = change.on ? chat.receives : chat.receives?.filter((id) => id !== change.clientId);
      return { chat: { ...linkClient(chat, change.clientId, change.on, book), receives: receives?.length ? receives : undefined }, log: `${change.on ? "ligou a conversa a" : "desligou a conversa de"} ${client?.tradeName}` };
    }
    case "nome": {
      const name = change.name.replace(/\s+/g, " ").trim();
      if (name.length > CHAT_NAME_MAX) throw new BusinessError(`O nome pode ter até ${CHAT_NAME_MAX} letras.`);
      return name === (chat.name ?? "") ? null : { chat: { name: name || undefined } };
    }
    case "lote":
      return change.receives === !chat.noBatch ? null : { chat: { noBatch: change.receives ? undefined : true }, log: change.receives ? "voltou a incluir este contato nos envios em lote" : "tirou este contato dos envios em lote" };
    case "reservar":
      if (change.on === Boolean(chat.reserved)) return null;
      // Quem cuidava pode não ver mais: passa a cuidar quem reservou.
      return change.on ? { chat: { reserved: true, assigneeId: who.actor.id }, log: "reservou a conversa ao responsável" } : { chat: { reserved: undefined }, log: "abriu a conversa para a equipe" };
    case "liberar-antigas":
      return chat.oldHidden ? { chat: { oldHidden: false }, log: "mostrou as mensagens antigas para a equipe" } : null;
  }
}

async function pass(tx: Transaction, chat: Chat, { personId, department }: Extract<ChatChange, { kind: "passar" }>): Promise<Changed> {
  if (chat.reserved) throw new BusinessError("Esta conversa é reservada ao responsável. Tire a reserva para passar.");
  const people = await officeAttendants(chat.officeId, tx);
  if (personId && !people.has(personId)) throw new BusinessError("Esta pessoa não atende mais por aqui. Escolha outra.");
  const keeper = personId ?? (department ? await keeperOf(tx, chat, department) : undefined);
  const name = keeper && people.get(keeper);
  const where = department ? `passou a conversa para ${OFFICE_DEPARTMENT_LABELS[department]}${name ? `, com ${name}` : ""}` : name ? `passou a conversa para ${name}` : "deixou a conversa sem dono";
  return { chat: { assigneeId: keeper, status: "aberta", ...(department ? { department } : {}) }, log: where, tell: keeper };
}

/** Alguém abriu a conversa: some a contagem de não lidas e, se o escritório quis, o cliente vê que foi lida. */
export async function markRead(officeId: string, id: string, who: ChatWho, now: Date = new Date()): Promise<void> {
  const seen = await docdb.runTransaction(async (tx) => {
    const chat = await holdChat(tx, officeId, id, who);
    if (!chat.unread) return null;
    writeChat(tx, { ...chat, unread: undefined }, now.toISOString());
    touch(tx, chat.channelId);
    return chat;
  });
  if (!seen?.lastInboundWamid || !(await chatSettings(officeId))?.showRead) return;
  const channel = await getById<ChatChannel>(COLLECTIONS.partnerChatChannels, seen.channelId);
  if (channel?.status === "ativo") await markWhatsappRead(seen.lastInboundWamid, accountOf(channel));
}

// ---------------------------------------------------------------------------
// Para o DriveInter e o TaskInter
// ---------------------------------------------------------------------------

/** Põe no DriveInter o arquivo de uma mensagem. Ele continua abrindo pela conversa. */
export async function keepFile(officeId: string, messageId: string, place: DrivePlace & { name: string }, who: ChatWho & { access: DriveAccess }, now: Date = new Date()): Promise<DriveFile> {
  const message = await getById<ChatMessage>(COLLECTIONS.partnerChatMessages, messageId);
  const chat = message?.officeId === officeId ? await getById<Chat>(COLLECTIONS.partnerChats, message.chatId) : null;
  if (!message || !chat || !canSeeChat(chat, who.responsible) || !canSeeMessage(chat, message, who.responsible) || message.deletedAt) throw new BusinessError(MESSAGE_NOT_FOUND);
  if (!message.file?.id) throw new BusinessError("O arquivo desta mensagem ainda não chegou.");
  return keepChatFile(officeId, message.file.id, { ...place, fromClient: message.from === "cliente" }, who.actor, who.access, now);
}

export type ChatTaskInput = Pick<NewTaskInput, "title" | "department" | "dueDate" | "assigneeId" | "note" | "clientId"> & { chatId: string; messageId?: string };

/** Cria a tarefa e a liga à mensagem que a pediu, se houver. */
export async function taskFromChat(officeId: string, { chatId, messageId, ...input }: ChatTaskInput, who: ChatWho, now: Date = new Date()): Promise<OfficeTask> {
  const task = await draftTask(officeId, { ...input, steps: [] }, who.actor, now);
  const at = now.toISOString();
  await docdb.runTransaction(async (tx) => {
    const chat = await holdChat(tx, officeId, chatId, who);
    const message = messageId ? await lockMessage(tx, chat, messageId) : null;
    if (messageId && !message) throw new BusinessError(MESSAGE_NOT_FOUND);
    if (message?.taskId && (await tx.getAllUnlocked(col(COLLECTIONS.partnerTasks).doc(message.taskId)))[0].exists) throw new BusinessError("Esta mensagem já virou uma tarefa.");
    const { id, ...data } = task;
    tx.set(col(COLLECTIONS.partnerTasks).doc(id), stripUndefined(data));
    if (message) writeMessage(tx, { ...message, taskId: id }, at);
    logInChat(tx, chat, `${who.actor.name} criou a tarefa “${task.title}”`, who.actor, at);
    touch(tx, chat.channelId);
  });
  return task;
}

// ---------------------------------------------------------------------------
// Só o responsável
// ---------------------------------------------------------------------------

/** O que a mensagem dizia antes de ser apagada ou editada. Fica registrado na conversa quem olhou. */
export async function revealOriginal(officeId: string, messageId: string, who: ChatWho, now: Date = new Date()): Promise<string> {
  if (!who.responsible) throw new BusinessError(ONLY_RESPONSIBLE);
  const at = now.toISOString();
  const original = await withMessage(messageId, async (tx, chat, m) => {
    if (chat.officeId !== officeId || !canSeeChat(chat, true) || m.original === undefined) return null;
    logInChat(tx, chat, `${who.actor.name} abriu ${m.deletedAt ? "uma mensagem apagada" : "o texto de antes de uma edição"}`, who.actor, at);
    if (m.deletedAt && !m.shownTo?.includes(who.actor.id)) writeMessage(tx, { ...m, shownTo: [...(m.shownTo ?? []), who.actor.id] }, at);
    touch(tx, chat.channelId);
    return m.original;
  });
  if (original === null) throw new BusinessError(MESSAGE_NOT_FOUND);
  return original;
}

/** Tempo para apagar o conteúdo dos arquivos na hora; o resto sai na limpeza diária. */
const WIPE_MS = 20_000;

interface Erased {
  messages: number;
  files: DriveFile[];
}

/** Tudo o que existe da conversa, menos a própria. São as últimas leituras da transação; daí em diante, só gravações. */
async function eraseContent(tx: Transaction, chat: Chat): Promise<Erased> {
  const [messages, notices] = await Promise.all([
    tx.getUnlocked(orgQuery(COLLECTIONS.partnerChatMessages, [["chatId", "==", chat.id]]).select("file", "state")),
    tx.getUnlocked(orgQuery(COLLECTIONS.partnerNotices, [["officeId", "==", chat.officeId], ["entityId", "==", chat.id]]).select("entityId")),
  ]);
  if (messages.docs.some((d) => d.get("state") === "enviando")) throw new BusinessError("Uma mensagem está saindo para este contato agora. Tente de novo em instantes.");
  const ids = messages.docs.map((d) => d.get("file.id")).filter((v): v is string => typeof v === "string");
  const files = await doomChatFiles(tx, chat.officeId, ids);
  for (const d of [...messages.docs, ...notices.docs]) tx.delete(d.ref);
  return { messages: messages.docs.length, files };
}

/** Conversa pessoal de quem usa o mesmo celular: o que havia é apagado e nada mais dela é guardado. */
export async function makePersonal(officeId: string, id: string, who: ChatWho, now: Date = new Date()): Promise<void> {
  if (!who.responsible) throw new BusinessError(ONLY_RESPONSIBLE);
  const { files } = await docdb.runTransaction(async (tx) => {
    const chat = await holdChat(tx, officeId, id, who);
    const erased = await eraseContent(tx, chat);
    writeChat(tx, asPersonal(chat), now.toISOString());
    touch(tx, chat.channelId);
    return erased;
  });
  await wipeChatFiles(files, Date.now() + WIPE_MS);
}

/** Volta a guardar o que a pessoa escrever daqui em diante. */
export async function undoPersonal(officeId: string, id: string, who: ChatWho, now: Date = new Date()): Promise<void> {
  if (!who.responsible) throw new BusinessError(ONLY_RESPONSIBLE);
  await docdb.runTransaction(async (tx) => {
    const chat = await lockChat(tx, id);
    if (chat?.officeId !== officeId) throw new BusinessError(CHAT_NOT_FOUND);
    if (chat.personal) writeChat(tx, { ...chat, personal: undefined }, now.toISOString());
  });
}

/** Apaga a conversa inteira: mensagens, arquivos que só existiam nela e o contato. O que foi guardado no DriveInter fica. */
export async function deleteChat(officeId: string, id: string, who: ChatWho): Promise<{ messages: number }> {
  if (!who.responsible) throw new BusinessError(ONLY_RESPONSIBLE);
  const { messages, files } = await docdb.runTransaction(async (tx) => {
    const chat = await holdChat(tx, officeId, id, who);
    // O envio em lote continua no registro do escritório. Sem a conversa, é a linha dele que guarda que ela era reservada.
    const lines = chat.reserved ? (await tx.getUnlocked(orgQuery(COLLECTIONS.partnerChatBatchItems, [["chatId", "==", id]]).select("chatId"))).docs : [];
    const erased = await eraseContent(tx, chat);
    for (const line of lines) tx.update(line.ref, { reserved: true });
    tx.delete(chatRef(id));
    touch(tx, chat.channelId);
    return erased;
  });
  await wipeChatFiles(files, Date.now() + WIPE_MS);
  await auditChat(officeId, who.actor, "Escritório excluiu uma conversa do ConnectInter", { action: "excluir", messages });
  return { messages };
}
