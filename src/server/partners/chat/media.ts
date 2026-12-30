import "server-only";
/**
 * Portal do Contador — ConnectInter (seção 8.9): os arquivos que chegam pelo WhatsApp. A mensagem entra na hora, com o
 * arquivo por buscar; ele vai para o espaço do escritório no DriveInter, fora das pastas. O que não vem agora (falta de
 * espaço, Meta fora do ar) volta na rotina, com espera crescente, até a Meta apagar: sete dias.
 */
import { COLLECTIONS, type WhatsappMediaKind } from "@/domain/types";
import { chatName, type ChatChannel, type ChatFile, type ChatMessage, type ChatMessageKind } from "@/domain/partners/office-chat";
import { formatBytes } from "@/domain/stored-files";
import { CONVERSATION_MEDIA_MAX_BYTES, WHATSAPP_MEDIA_RETENTION_MS, mediaRetryDelayMs, receivedFileName, receivedMimeType } from "@/domain/whatsapp-media";
import { BusinessError } from "../../auth/error-classes";
import { getById, list } from "../../db";
import { accountOf } from "../../integrations/meta-connect";
import { downloadWhatsappMedia } from "../../integrations/whatsapp-cloud";
import { assertChatRoom, discardChatFiles, storeChatFile } from "../drive";
import type { PartnerActor } from "../service";
import { WHATSAPP_ACTOR, stableId, touch, withMessage, writeMessage } from "./store";

/** Quem está buscando tem este tempo; depois, outro pode tentar (a função pode ter morrido no meio). */
const LEASE_MS = 5 * 60_000;
/** O que a pessoa lê quando o arquivo se perde. */
const TOO_LATE = "o WhatsApp só guarda arquivos por sete dias, e este não veio a tempo. Peça de novo ou veja no celular.";
const META_KIND: Partial<Record<ChatMessageKind, WhatsappMediaKind>> = { imagem: "image", audio: "audio", video: "video", documento: "document", figurinha: "sticker" };
/** Horário de São Paulo, que é o que o nome "imagem-2026-12-29-1530" quer dizer para quem lê. */
const localTime = (at: string) => new Date(Date.parse(at) - 3 * 3_600_000).toISOString();

interface Claimed {
  message: ChatMessage;
  file: ChatFile & { mediaId: string; tries: number };
  /** De quem é o arquivo, no registro do DriveInter. */
  from: PartnerActor;
}

/** Reserva a busca. null = já veio, já falhou, ou alguém está buscando. */
const claim = (messageId: string, now: Date): Promise<Claimed | null> =>
  withMessage(messageId, async (tx, chat, message) => {
    const { file } = message;
    if (file?.state !== "chegando" || !file.mediaId || (file.nextAt && file.nextAt > now.toISOString())) return null;
    const next = { ...file, mediaId: file.mediaId, tries: (file.tries ?? 0) + 1, nextAt: new Date(now.getTime() + LEASE_MS).toISOString() };
    writeMessage(tx, { ...message, file: next }, now.toISOString());
    const from: PartnerActor = message.from === "cliente" ? { kind: "cliente", id: chat.id, name: chatName(chat) } : { kind: "parceiro", id: WHATSAPP_ACTOR, name: "Celular do escritório" };
    return { message, file: next, from };
  });

/** Troca o arquivo da mensagem. null = a conversa foi excluída, ou virou particular, enquanto ele vinha. */
const settle = (messageId: string, file: ChatFile, now: Date): Promise<true | null> =>
  withMessage(messageId, async (tx, chat, message) => {
    writeMessage(tx, { ...message, file }, now.toISOString());
    touch(tx, chat.channelId);
    return true as const;
  });

export type FetchOutcome = "pronto" | "adiado" | "falhou" | "ignorado";

/** Busca o arquivo de uma mensagem e guarda. Não lança por causa da Meta nem por falta de espaço. */
export async function fetchFile(messageId: string, now: Date = new Date()): Promise<FetchOutcome> {
  const claimed = await claim(messageId, now);
  if (!claimed) return "ignorado";
  const { message, file, from } = claimed;
  const { name, voice, mediaId, tries } = file;
  // O que o escritório pode resolver aparece na conversa enquanto o arquivo espera; o resto vai para os registros.
  let error: string | undefined;
  let permanent = false;
  try {
    const channel = await getById<ChatChannel>(COLLECTIONS.partnerChatChannels, message.channelId);
    const id = stableId("arquivo", message.id);
    const tooBig = `Passa de ${formatBytes(CONVERSATION_MEDIA_MAX_BYTES)}. Veja no celular.`;
    const got = await downloadWhatsappMedia(mediaId, CONVERSATION_MEDIA_MAX_BYTES, tooBig, channel ? accountOf(channel) : {}, (size) => assertChatRoom(message.officeId, id, size, now));
    if (got.ok) {
      const mimeType = receivedMimeType(got.mimeType ?? file.mime);
      const fullName = receivedFileName({ kind: META_KIND[message.kind] ?? "document", name }, mimeType, localTime(message.at));
      const stored = await storeChatFile(message.officeId, { id, name: fullName, mimeType, bytes: got.bytes }, from, now);
      if (await settle(messageId, { id: stored.id, name: stored.name, mime: stored.mimeType, size: stored.size, voice, state: "pronto" }, now)) return "pronto";
      await discardChatFiles(message.officeId, [stored.id]);
      return "ignorado";
    }
    permanent = Boolean(got.permanent);
    if (permanent) error = got.error;
  } catch (e) {
    if (e instanceof BusinessError) error = e.message;
    else console.error("[connectinter] arquivo recebido não foi guardado agora", e);
  }
  const nextAt = new Date(now.getTime() + mediaRetryDelayMs(tries));
  const failed = permanent || nextAt.getTime() > Date.parse(message.createdAt) + WHATSAPP_MEDIA_RETENTION_MS;
  await settle(messageId, failed ? { name, mime: file.mime, voice, state: "falhou", error: permanent ? error : TOO_LATE } : { ...file, nextAt: nextAt.toISOString(), error }, now);
  return failed ? "falhou" : "adiado";
}

/** O que ficou para trás, do mais novo para o mais antigo, até o prazo. Um por vez: cada um pode ter 50 MB. */
export async function sweepFiles(now: Date, deadline: number): Promise<Record<FetchOutcome, number> & { left: number }> {
  const at = now.toISOString();
  const waiting = await list<ChatMessage>(COLLECTIONS.partnerChatMessages, { where: [["file.state", "==", "chegando"]] });
  const due = waiting.filter((m) => !m.file?.nextAt || m.file.nextAt <= at).sort((a, b) => b.at.localeCompare(a.at));
  const out = { pronto: 0, adiado: 0, falhou: 0, ignorado: 0, left: due.length };
  for (const m of due) {
    if (Date.now() >= deadline) break;
    out[await fetchFile(m.id, now)]++;
    out.left--;
  }
  return out;
}
