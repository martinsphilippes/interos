import "server-only";
/**
 * Portal do Contador — ConnectInter (seção 8.9): escrever para o cliente. A mensagem é gravada antes de ir, com o id tirado
 * do clique: o mesmo clique duas vezes não manda duas. Sem resposta da Meta, ela fica "sem confirmação" e nada a repete
 * sozinha.
 */
import { COLLECTIONS } from "@/domain/types";
import { CHAT_NOTE_MAX, CHAT_TEXT_MAX, canSeeChat, chatTextProblem, signed, signsByDefault, windowUntil, type Chat, type ChatChannel, type ChatFile, type ChatMessage, type ChatMessageKind, type ChatSettings, type ContactRef } from "@/domain/partners/office-chat";
import { templateText, usableTemplate, type ChatTemplate } from "@/domain/partners/office-chat-templates";
import { ONLY_PDF } from "@/domain/partners/office-chat-batch";
import { hiddenFolders, type DriveFile, type OfficeDrive } from "@/domain/partners/office-drive";
import type { PartnerMembership } from "@/domain/partners/types";
import { WHATSAPP_CAPTION_MAX, attachmentKind, attachmentMimeType, attachmentProblem } from "@/domain/whatsapp-media";
import { BusinessError } from "../../auth/error-classes";
import { getById, list } from "../../db";
import { docdb } from "../../docdb";
import type { ProviderResult } from "../../integrations/providers";
import { sendWhatsappMedia, sendWhatsappTemplate, sendWhatsappText } from "../../integrations/whatsapp-cloud";
import { lockChatUpload, readChatUpload, writeFile, type DriveAccess } from "../drive";
import { contentOf } from "../drive-content";
import { readyChannel } from "./channels";
import { applyState, newsOf, recipientOf, senderOf } from "./states";
import { CHAT_NOT_FOUND, chatSettings, entityOf, holdChat, holdContact, lockMessage, messageRef, newMessage, stableId, touch, writeChat, writeMessage, type ChatWho } from "./store";

export const CLOSED_WINDOW = "Passaram 24 horas desde a última mensagem do cliente. Mande um modelo ou escreva pelo celular.";

export interface SendInput {
  chatId: string;
  /** Do clique: repetir devolve a mesma mensagem. */
  requestId: string;
  text?: string;
  /** Mensagem respondida. */
  quoteId?: string;
  /** Anexo que acabou de subir. */
  uploadId?: string;
  /** Arquivo que já está no DriveInter. */
  driveFileId?: string;
  templateId?: string;
  /** Os campos do modelo, na ordem. */
  values?: string[];
  /** Mensagem que não foi: vai de novo como estava. */
  again?: string;
}

/** O que sai para a Meta. */
export interface Parcel {
  kind: ChatMessageKind;
  file?: DriveFile;
  bytes?: Uint8Array<ArrayBuffer>;
  template?: { model: Pick<ChatTemplate, "name" | "language">; values: string[] };
  quote?: string;
}

/** O que vai, já conferido. */
interface Outgoing extends Parcel {
  /** Sem a assinatura: a tela diz quem escreveu. */
  text: string;
  /** O arquivo acabou de subir: entra na conversa junto com a mensagem. */
  fresh?: boolean;
  template?: { model: ChatTemplate; values: string[] };
  replaces?: ChatMessage;
}

const KIND = { image: "imagem", audio: "audio", video: "video", document: "documento" } as const;
const isPdf = (file: Pick<DriveFile, "name">) => attachmentMimeType(file.name) === "application/pdf";

/** Manda uma mensagem e devolve como ela ficou. A recusa da Meta não é erro: a mensagem aparece como "não foi", com o motivo. */
export async function sendMessage(officeId: string, input: SendInput, who: ChatWho & { access: DriveAccess }, now: Date = new Date()): Promise<ChatMessage> {
  const id = stableId("saida", officeId, who.actor.id, input.requestId);
  const [sent, chat, settings] = await Promise.all([getById<ChatMessage>(COLLECTIONS.partnerChatMessages, id), getById<Chat>(COLLECTIONS.partnerChats, input.chatId), chatSettings(officeId)]);
  if (chat?.officeId !== officeId || !canSeeChat(chat, who.responsible)) throw new BusinessError(CHAT_NOT_FOUND);
  if (sent?.chatId === chat.id) return sent;
  const channel = await readyChannel(officeId, chat.channelId);
  const out = await outgoing(officeId, chat, channel, input, who);
  if (!out.template && !windowUntil(chat, now)) throw new BusinessError(CLOSED_WINDOW);
  if (out.file && out.template && !isPdf(out.file)) throw new BusinessError(ONLY_PDF);
  const text = out.template || !(await signs(officeId, settings)) ? out.text : signed(out.text, who.actor.name);
  if (out.kind === "texto" && !out.template) assertText(text, CHAT_TEXT_MAX);
  else if (out.text && !out.template) assertText(text, WHATSAPP_CAPTION_MAX, "Com arquivo, o texto pode ter até 1.024 letras. Mande o resto em outra mensagem.");

  const at = now.toISOString();
  const { message, mine } = await docdb.runTransaction(async (tx) => {
    const current = await holdChat(tx, officeId, chat.id, who);
    const again = await tx.get(messageRef(id));
    if (again.exists) return { message: entityOf<ChatMessage>(again), mine: false };
    const old = out.replaces && (await lockMessage(tx, current, out.replaces.id));
    if (out.replaces && old?.state !== out.replaces.state) throw new BusinessError("Esta mensagem já mudou de situação. Recarregue a página.");
    const upload = out.file && out.fresh ? await lockChatUpload(tx, out.file, at) : null;
    if (upload) writeFile(tx, upload, at);
    const file: ChatFile | undefined = out.file && { id: out.file.id, name: out.file.name, mime: out.file.mimeType, size: out.file.size, state: "pronto", ...(out.replaces?.file?.voice ? { voice: true as const } : {}) };
    const created = newMessage(
      current,
      id,
      {
        at,
        from: "escritorio",
        kind: out.kind,
        text: out.text,
        file,
        byId: who.actor.id,
        byName: who.actor.name,
        requestId: input.requestId,
        state: "enviando",
        quote: out.quote,
        template: out.template && { id: out.template.model.id, title: out.template.model.title, values: out.template.values },
      },
      at,
    );
    // A que não foi sai; a sem confirmação fica, porque pode ter chegado.
    if (old?.state === "falhou") tx.delete(messageRef(old.id));
    // Reabre agora, e não quando a Meta confirmar: até lá, alguém pode ter encerrado de novo.
    if (current.status !== "aberta") writeChat(tx, { ...current, status: "aberta" }, at);
    writeMessage(tx, created, at);
    touch(tx, current.channelId);
    return { message: created, mine: true };
  });
  // Outro pedido com o mesmo clique já gravou, e está mandando.
  if (!mine) return message;
  const result = await deliver(channel, chat, message, text, out);
  return (await applyState(message.id, newsOf(result, new Date()))) ?? message;
}

function assertText(text: string, max: number, tooLong?: string) {
  const problem = chatTextProblem(text, max);
  if (problem) throw new BusinessError(text.length > max && tooLong ? tooLong : problem);
}

/** Assina quando mais de uma pessoa responde, a não ser que o escritório tenha escolhido. */
async function signs(officeId: string, settings: ChatSettings | null): Promise<boolean> {
  if (settings?.sign !== undefined) return settings.sign;
  const members = await list<PartnerMembership>(COLLECTIONS.partnerMemberships, { where: [["officeId", "==", officeId], ["status", "==", "ativo"]] });
  return signsByDefault(members.filter((m) => m.role !== "consulta").length);
}

/** Entrega à Meta uma mensagem já gravada. `text`: como o cliente lê, com a assinatura se houver. */
export const deliver = (channel: ChatChannel, chat: Pick<Chat, "phone" | "userId">, message: Pick<ChatMessage, "id">, text: string, { kind, file, bytes, template, quote }: Parcel): Promise<ProviderResult> => {
  const [to, sender] = [recipientOf(chat), senderOf(channel, message)];
  if (template) {
    const document = file && bytes ? { bytes, filename: file.name } : undefined;
    return sendWhatsappTemplate(to, { name: template.model.name, language: template.model.language, params: template.values, document }, sender);
  }
  if (!file || !bytes) return sendWhatsappText(to, text, quote, sender);
  const media = { kind: attachmentKind(file.mimeType) ?? "document", bytes, mimeType: file.mimeType, filename: file.name, caption: kind === "audio" ? undefined : text || undefined };
  return sendWhatsappMedia(to, media, quote, sender);
};

// ---------------------------------------------------------------------------
// O que vai
// ---------------------------------------------------------------------------

async function outgoing(officeId: string, chat: Chat, channel: ChatChannel, input: SendInput, who: ChatWho & { access: DriveAccess }): Promise<Outgoing> {
  if (input.again) return resend(officeId, chat, channel, input.again, who.access);
  const quote = input.quoteId ? await quoted(chat, input.quoteId) : undefined;
  const attached = input.uploadId ? await readChatUpload(officeId, input.uploadId, who.actor) : input.driveFileId ? await fromDrive(officeId, input.driveFileId, who.access) : null;
  const text = input.text?.trim() ?? "";
  if (input.templateId) {
    const template = await usable(channel, input.templateId, input.values ?? [], Boolean(attached));
    return { ...attached, kind: attached ? "documento" : "texto", text: templateText(template.model, template.values), template, fresh: Boolean(input.uploadId) };
  }
  if (!attached) return { kind: "texto", text, quote };
  const kind = KIND[attachmentKind(attached.file.mimeType) ?? "document"];
  if (kind === "audio" && text) throw new BusinessError("O WhatsApp não leva texto junto com áudio. Mande em duas mensagens.");
  return { ...attached, kind, text, quote, fresh: Boolean(input.uploadId) };
}

async function quoted(chat: Chat, id: string): Promise<string> {
  const m = await getById<ChatMessage>(COLLECTIONS.partnerChatMessages, id);
  if (m?.chatId !== chat.id || !m.wamid) throw new BusinessError("Não dá para responder a esta mensagem. Mande sem a citação.");
  return m.wamid;
}

/** Inteiro na memória: a Meta recebe o arquivo de uma vez, e ele tem no máximo 50 MB. */
export async function bytesOf(file: DriveFile): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array[] = [];
  for await (const part of contentOf(file)) parts.push(part);
  return Buffer.concat(parts);
}

/** Um arquivo do DriveInter que esta pessoa alcança e o WhatsApp aceita. */
async function fromDrive(officeId: string, id: string, access: DriveAccess): Promise<{ file: DriveFile; bytes: Uint8Array<ArrayBuffer> }> {
  const [file, drive] = await Promise.all([getById<DriveFile>(COLLECTIONS.partnerFiles, id), getById<OfficeDrive>(COLLECTIONS.partnerDrives, officeId)]);
  if (file?.officeId !== officeId || file.status !== "ativo" || hiddenFolders(drive?.folders ?? [], access.restricted).includes(file.folder)) throw new BusinessError("Arquivo não encontrado no DriveInter. Recarregue a página.");
  const problem = attachmentProblem(file);
  if (problem) throw new BusinessError(problem);
  // O tipo que vale aqui é o que a Meta aceita: o DriveInter guarda .csv, por exemplo, com outro nome.
  return { file: { ...file, mimeType: attachmentMimeType(file.name)! }, bytes: await bytesOf(file) };
}

/** O modelo, se é da conta deste número e dá para mandar agora. */
async function usable(channel: ChatChannel, id: string, typed: readonly string[], withFile: boolean): Promise<{ model: ChatTemplate; values: string[] }> {
  const model = await getById<ChatTemplate>(COLLECTIONS.partnerChatTemplates, id);
  if (!model || model.officeId !== channel.officeId || model.wabaId !== channel.wabaId) throw new BusinessError("Modelo não encontrado. Recarregue a página.");
  if (!usableTemplate(model, withFile)) throw new BusinessError(model.status !== "aprovado" ? "A Meta ainda não aprovou este modelo, ou parou de aceitá-lo." : withFile ? "Este modelo não leva arquivo." : "Este modelo precisa de um PDF junto.");
  const values = model.fields.map((_, i) => (typed[i] ?? "").replace(/\s+/g, " ").trim());
  const missing = model.fields.find((_, i) => !values[i]);
  if (missing) throw new BusinessError(`Preencha: ${missing.label}.`);
  return { model, values };
}

/** A mensagem que não foi, como estava. A do envio em lote é mandada de novo por ele. */
async function resend(officeId: string, chat: Chat, channel: ChatChannel, id: string, access: DriveAccess): Promise<Outgoing> {
  const old = await getById<ChatMessage>(COLLECTIONS.partnerChatMessages, id);
  if (old?.chatId !== chat.id || old.from !== "escritorio" || (old.state !== "falhou" && old.state !== "incerta") || old.byPhone) throw new BusinessError("Esta mensagem não pode ser mandada de novo.");
  if (old.batchId) throw new BusinessError("Esta mensagem é de um envio em lote. Mande de novo em Envios.");
  const [file, drive] = await Promise.all([old.file?.id ? getById<DriveFile>(COLLECTIONS.partnerFiles, old.file.id) : null, getById<OfficeDrive>(COLLECTIONS.partnerDrives, officeId)]);
  if (old.file && (file?.officeId !== officeId || (file.status !== "ativo" && file.status !== "conversa"))) throw new BusinessError("O arquivo desta mensagem foi excluído do DriveInter.");
  if (file?.status === "ativo" && hiddenFolders(drive?.folders ?? [], access.restricted).includes(file.folder)) throw new BusinessError("O arquivo desta mensagem está numa pasta reservada. Fale com o responsável.");
  const template = old.template && (await usable(channel, old.template.id, old.template.values, Boolean(file)));
  return { kind: old.kind, text: old.text, quote: old.quote, template, replaces: old, ...(file ? { file: { ...file, mimeType: old.file?.mime ?? file.mimeType }, bytes: await bytesOf(file) } : {}) };
}

// ---------------------------------------------------------------------------
// Recado interno e conversa nova
// ---------------------------------------------------------------------------

/** O cliente não vê. Não muda a vez de ninguém na lista. */
export async function writeNote(officeId: string, input: { chatId: string; requestId: string; text: string }, who: ChatWho, now: Date = new Date()): Promise<ChatMessage> {
  assertText(input.text, CHAT_NOTE_MAX);
  const id = stableId("recado", officeId, who.actor.id, input.requestId);
  const at = now.toISOString();
  return docdb.runTransaction(async (tx) => {
    const chat = await holdChat(tx, officeId, input.chatId, who);
    const before = await tx.get(messageRef(id));
    if (before.exists) return entityOf<ChatMessage>(before);
    const note = newMessage(chat, id, { at, from: "recado", kind: "texto", text: input.text.trim(), byId: who.actor.id, byName: who.actor.name, requestId: input.requestId }, at);
    writeMessage(tx, note, at);
    touch(tx, chat.channelId);
    return note;
  });
}

/** Acha a conversa com este contato ou abre uma, encerrada até alguém escrever. */
export async function openChat(officeId: string, channelId: string, contact: ContactRef & { name?: string; clientId?: string }, who: ChatWho, now: Date = new Date()): Promise<string> {
  const channel = await readyChannel(officeId, channelId);
  const at = now.toISOString();
  return docdb.runTransaction(async (tx) => {
    const { chat, save } = await holdContact(tx, channel, { phone: contact.phone, userId: contact.userId }, at);
    if (chat.personal && who.responsible) throw new BusinessError("Este contato está marcado como particular. Tire a marca em Ajustes para conversar por aqui.");
    if (chat.personal || (chat.status && !canSeeChat(chat, who.responsible))) throw new BusinessError("A conversa com este contato é reservada. Fale com o responsável.");
    const known = chat.name || chat.savedName || chat.profileName;
    const linked = contact.clientId && !chat.linked?.includes(contact.clientId) ? [...(chat.linked ?? []), contact.clientId] : chat.linked;
    save({ status: chat.status ?? "encerrada", linked, ...(contact.name && !known ? { name: contact.name } : {}) });
    touch(tx, channel.id);
    return chat.id;
  });
}
