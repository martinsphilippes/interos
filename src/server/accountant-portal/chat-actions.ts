"use server";
/**
 * Portal do Contador — ações do ConnectInter (seção 8.9): organizar as conversas, revisar um envio em lote, modelos e
 * ajustes. O escritório é sempre o da sessão; o `officeId` da tela só recusa quando o escritório ativo mudou em outra aba.
 * O que manda mensagem é rota (chat-http.ts). A tela de conversas se atualiza sozinha: aqui só as outras são recarregadas.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { AUTO_TEXT_MAX, CHANNEL_LABEL_MAX, CHAT_NAME_MAX, CHAT_NOTE_MAX, QUICK_REPLY_TEXT_MAX, QUICK_REPLY_TITLE_MAX, phoneToWrite, type QuickReply } from "@/domain/partners/office-chat";
import { BATCH_MAX } from "@/domain/partners/office-chat-batch";
import { FIELD_MAX, MAX_FIELDS, TEMPLATE_TEXT_MAX, TEMPLATE_TITLE_MAX, type ChatTemplateStatus } from "@/domain/partners/office-chat-templates";
import { OFFICE_DEPARTMENTS } from "@/domain/partners/office-clients";
import type { PortalPermissionKey } from "@/domain/permissions";
import { ACCESS_DENIED_MESSAGE, BusinessError, PermissionError, failAction } from "../auth/errors";
import { canPortal, requirePortalPermission, type PartnerContext } from "../auth/partner-session";
import { cancelBatch, reviewBatch, type BatchAsk, type BatchReview } from "../partners/chat/batches";
import { labelChannel, readyChannel, turnOff } from "../partners/chat/channels";
import { changeChat, deleteChat, keepFile, makePersonal, revealOriginal, taskFromChat, undoPersonal, type ChatChange } from "../partners/chat/organize";
import { openChat, writeNote } from "../partners/chat/send";
import { removeQuickReply, saveQuickReply, saveSettings, type SettingsChange } from "../partners/chat/settings";
import { createStandards, createTemplate, syncTemplates } from "../partners/chat/templates";
import { deletedFile, ownMessage, whoOf, type ChatFileView, type MessageView } from "./chat";
import { startAuthorization } from "./chat-connect";
import { actorOf } from "./http";
import { scopeOf } from "./scope";

const id = z.string().trim().min(1).max(300);
const officeOf = z.object({ officeId: id }).passthrough();
const text = (max: number) => z.string().trim().max(max);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida");
const department = z.enum(OFFICE_DEPARTMENTS);
/** Seletor vazio na tela = não escolhido. */
const optionalId = z.preprocess((v) => (v === "" ? undefined : v), id.optional());

/** O que mexe também em outro módulo exige o que ele exige. */
function alsoNeeds(ctx: PartnerContext, key: PortalPermissionKey) {
  if (!canPortal(ctx, key)) throw new PermissionError(ACCESS_DENIED_MESSAGE, key);
}

const CHATS = "/portal-contador/conversas";
const refresh = (...paths: string[]) => paths.forEach((path) => revalidatePath(path));

// ---------------------------------------------------------------------------
// Conversas
// ---------------------------------------------------------------------------

/** Acha a conversa com um cliente ou um telefone, ou abre uma. */
export async function openChatAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.atender", { officeId });
    const data = z.object({ channelId: id, phone: text(40), name: text(CHAT_NAME_MAX).optional(), clientId: optionalId }).parse(input);
    const phone = phoneToWrite(data.phone);
    if (!phone) throw new BusinessError("Confira o telefone, com o DDD.");
    return { ok: true, data: { id: await openChat(ctx.office.id, data.channelId, { phone, name: data.name || undefined, clientId: data.clientId }, whoOf(ctx)) } };
  } catch (error) {
    return failAction(error, "Não foi possível abrir a conversa", "portal-contador");
  }
}

const chatChange = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("assumir") }),
  z.object({ kind: z.literal("encerrar") }),
  z.object({ kind: z.literal("reabrir") }),
  z.object({ kind: z.literal("passar"), personId: optionalId, department: department.optional() }),
  z.object({ kind: z.literal("cliente"), clientId: id, on: z.boolean() }),
  z.object({ kind: z.literal("nome"), name: text(CHAT_NAME_MAX) }),
  z.object({ kind: z.literal("lote"), receives: z.boolean() }),
]);

/** Assume, passa, encerra, reabre, dá nome, liga a um cliente ou tira dos envios em lote. */
export async function changeChatAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.atender", { officeId });
    const data = z.object({ id, change: chatChange }).parse(input);
    await changeChat(ctx.office.id, data.id, data.change as ChatChange, whoOf(ctx));
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível mudar a conversa", "portal-contador");
  }
}

/** Recado interno: o cliente não vê. */
export async function writeChatNoteAction(input: unknown): Promise<ActionResult<MessageView>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.atender", { officeId });
    const data = z.object({ chatId: id, requestId: z.string().trim().min(8).max(100), text: z.string().max(CHAT_NOTE_MAX + 1) }).parse(input);
    return { ok: true, data: await ownMessage(scopeOf(ctx), await writeNote(ctx.office.id, data, whoOf(ctx))) };
  } catch (error) {
    return failAction(error, "Não foi possível guardar o recado", "portal-contador");
  }
}

/** Guarda no DriveInter o arquivo que chegou na conversa. */
export async function keepChatFileAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.atender", { officeId });
    alsoNeeds(ctx, "contador.documentos.organizar");
    const { messageId, ...place } = z.object({ messageId: id, clientId: id.nullable(), folder: id, competence: z.string().max(10).nullable(), name: z.string().trim().min(1, "Dê um nome ao arquivo").max(300) }).parse(input);
    const file = await keepFile(ctx.office.id, messageId, place, whoOf(ctx));
    refresh("/portal-contador/documentos");
    return { ok: true, data: { id: file.id } };
  } catch (error) {
    return failAction(error, "Não foi possível guardar o arquivo", "portal-contador");
  }
}

/** Cria no TaskInter a tarefa que nasceu da conversa. */
export async function createChatTaskAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.atender", { officeId });
    alsoNeeds(ctx, "contador.tarefas.executar");
    const data = z.object({ chatId: id, messageId: optionalId, title: text(160), department, dueDate: day, assigneeId: optionalId, clientId: optionalId, note: text(2000).optional() }).parse(input);
    await taskFromChat(ctx.office.id, data, whoOf(ctx));
    refresh("/portal-contador/tarefas");
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível criar a tarefa", "portal-contador");
  }
}

// ---------------------------------------------------------------------------
// Só o responsável
// ---------------------------------------------------------------------------

const restriction = z.discriminatedUnion("kind", [z.object({ kind: z.literal("reservar"), on: z.boolean() }), z.object({ kind: z.literal("liberar-antigas") }), z.object({ kind: z.literal("particular"), on: z.boolean() })]);

/** Reserva a conversa, mostra à equipe as mensagens antigas, ou marca o contato como particular (e apaga o que havia). */
export async function restrictChatAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.reservar", { officeId });
    const { id: chatId, change } = z.object({ id, change: restriction }).parse(input);
    if (change.kind !== "particular") await changeChat(ctx.office.id, chatId, change, whoOf(ctx));
    else {
      await (change.on ? makePersonal : undoPersonal)(ctx.office.id, chatId, whoOf(ctx));
      refresh(`${CHATS}/ajustes`);
    }
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível mudar a conversa", "portal-contador");
  }
}

/** Apaga a conversa inteira. O que foi guardado no DriveInter fica. */
export async function deleteChatAction(input: unknown): Promise<ActionResult<{ messages: number }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.reservar", { officeId });
    return { ok: true, data: await deleteChat(ctx.office.id, z.object({ id }).parse(input).id, whoOf(ctx)) };
  } catch (error) {
    return failAction(error, "Não foi possível excluir a conversa", "portal-contador");
  }
}

/** O que a mensagem dizia antes de ser apagada ou editada. A abertura fica registrada na conversa. */
export async function revealMessageAction(input: unknown): Promise<ActionResult<{ text: string; file?: ChatFileView }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.reservar", { officeId });
    const { id: messageId } = z.object({ id }).parse(input);
    const original = await revealOriginal(ctx.office.id, messageId, whoOf(ctx));
    return { ok: true, data: { text: original, file: await deletedFile(scopeOf(ctx), messageId) } };
  } catch (error) {
    return failAction(error, "Não foi possível abrir a mensagem", "portal-contador");
  }
}

// ---------------------------------------------------------------------------
// Envios em lote
// ---------------------------------------------------------------------------

const ids = z.array(id).max(BATCH_MAX, `No máximo ${BATCH_MAX} arquivos por envio.`);
const askSchema: z.ZodType<BatchAsk> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("documentos"), channelId: id, from: z.union([z.object({ fileIds: ids }), z.object({ folder: id, competence: z.string().max(10) })]), forced: ids.optional() }),
  z.object({ kind: z.literal("aviso"), channelId: id }),
]);

/** Quem recebe o quê, quem fica de fora e por quê, antes de mandar. Não muda nada. */
export async function reviewBatchAction(input: unknown): Promise<ActionResult<BatchReview>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.enviar-lote", { officeId });
    return { ok: true, data: await reviewBatch(ctx.office.id, z.object({ ask: askSchema }).parse(input).ask, whoOf(ctx)) };
  } catch (error) {
    return failAction(error, "Não foi possível montar a revisão", "portal-contador");
  }
}

/** O que ainda está na fila não sai mais. */
export async function cancelBatchAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.enviar-lote", { officeId });
    await cancelBatch(ctx.office.id, z.object({ id }).parse(input).id, actorOf(ctx));
    refresh(`${CHATS}/envios`);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível cancelar o envio", "portal-contador");
  }
}

// ---------------------------------------------------------------------------
// Modelos
// ---------------------------------------------------------------------------

/** Cria o modelo na conta do escritório e o manda para a análise da Meta. */
export async function createChatTemplateAction(input: unknown): Promise<ActionResult<{ status: ChatTemplateStatus }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.criar-modelo", { officeId });
    const { channelId, ...data } = z.object({ channelId: id, title: text(TEMPLATE_TITLE_MAX * 2), text: text(TEMPLATE_TEXT_MAX * 2), promotional: z.boolean().default(false), withDocument: z.boolean().default(false), examples: z.array(text(FIELD_MAX * 2)).max(MAX_FIELDS).default([]) }).parse(input);
    const template = await createTemplate(ctx.office.id, channelId, data, actorOf(ctx));
    refresh(`${CHATS}/modelos`);
    return { ok: true, data: { status: template.status } };
  } catch (error) {
    return failAction(error, "Não foi possível criar o modelo", "portal-contador");
  }
}

/** Os quatro de todo escritório, num clique. */
export async function createStandardTemplatesAction(input: unknown): Promise<ActionResult<{ created: number; problem?: string }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.criar-modelo", { officeId });
    const result = await createStandards(ctx.office.id, z.object({ channelId: id }).parse(input).channelId, actorOf(ctx));
    refresh(`${CHATS}/modelos`);
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível criar os modelos", "portal-contador");
  }
}

/** Busca na Meta como estão os modelos da conta. */
export async function syncChatTemplatesAction(input: unknown): Promise<ActionResult<{ total: number }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.criar-modelo", { officeId });
    const synced = await syncTemplates(await readyChannel(ctx.office.id, z.object({ channelId: id }).parse(input).channelId));
    if (!synced.ok) throw new BusinessError(synced.error);
    refresh(`${CHATS}/modelos`);
    return { ok: true, data: { total: synced.total } };
  } catch (error) {
    return failAction(error, "Não foi possível atualizar os modelos", "portal-contador");
  }
}

// ---------------------------------------------------------------------------
// Ajustes
// ---------------------------------------------------------------------------

/** Começa a ligar um número: devolve o endereço da página da Meta em que o responsável autoriza. */
export async function startNumberAction(input: unknown): Promise<ActionResult<{ url: string }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.configurar", { officeId });
    return { ok: true, data: { url: await startAuthorization(ctx.office.id) } };
  } catch (error) {
    return failAction(error, "Não foi possível abrir a página da Meta", "portal-contador");
  }
}

/** Desliga o número. As conversas ficam. Devolve o código que a Meta pede para usá-lo em outro lugar, se foi criado aqui. */
export async function turnOffNumberAction(input: unknown): Promise<ActionResult<{ pin?: string }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.configurar", { officeId });
    const result = await turnOff(ctx.office.id, z.object({ id }).parse(input).id, actorOf(ctx));
    refresh(`${CHATS}/ajustes`);
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível desligar o número", "portal-contador");
  }
}

export async function labelNumberAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.configurar", { officeId });
    const data = z.object({ id, label: text(CHANNEL_LABEL_MAX * 2) }).parse(input);
    await labelChannel(ctx.office.id, data.id, data.label);
    refresh(`${CHATS}/ajustes`);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível dar o nome", "portal-contador");
  }
}

const hour = z.string().regex(/^\d{2}:\d{2}$/, "Confira os horários");
const settingsSchema: z.ZodType<SettingsChange> = z.object({
  sign: z.boolean().optional(),
  showRead: z.boolean().optional(),
  hours: z.array(z.object({ from: hour, to: hour }).nullable()).length(7).optional(),
  closedOn: z.boolean().optional(),
  closedText: text(AUTO_TEXT_MAX * 2).optional(),
  menuOn: z.boolean().optional(),
  menuText: text(AUTO_TEXT_MAX * 2).optional(),
  menuDepartments: z.array(department).max(OFFICE_DEPARTMENTS.length).optional(),
  warnMinutes: z.number().int().optional(),
});

/** Assinatura, confirmação de leitura, horário, mensagens automáticas e aviso de espera. Só muda o que vier. */
export async function saveChatSettingsAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.configurar", { officeId });
    await saveSettings(ctx.office.id, z.object({ settings: settingsSchema }).parse(input).settings);
    refresh(`${CHATS}/ajustes`);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível salvar os ajustes", "portal-contador");
  }
}

export async function saveQuickReplyAction(input: unknown): Promise<ActionResult<QuickReply>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.configurar", { officeId });
    const data = z.object({ id: optionalId, title: text(QUICK_REPLY_TITLE_MAX * 2), text: text(QUICK_REPLY_TEXT_MAX * 2) }).parse(input);
    const reply = await saveQuickReply(ctx.office.id, data);
    refresh(`${CHATS}/ajustes`);
    return { ok: true, data: reply };
  } catch (error) {
    return failAction(error, "Não foi possível salvar a resposta pronta", "portal-contador");
  }
}

export async function removeQuickReplyAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.conversas.configurar", { officeId });
    await removeQuickReply(ctx.office.id, z.object({ id }).parse(input).id);
    refresh(`${CHATS}/ajustes`);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível excluir a resposta pronta", "portal-contador");
  }
}
