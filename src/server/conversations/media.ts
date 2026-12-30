import "server-only";
/**
 * Arquivos das conversas do WhatsApp (fotos, áudios, vídeos, documentos e figurinhas). O conteúdo fica nos arquivos
 * guardados em partes (dono "conversation_media" = conversa) e só abre pela rota do INTEROS, com a conversa no escopo de
 * quem pede: nada tem link público.
 *
 * Recebido: a mensagem entra na hora com o arquivo "pendente" (o webhook responde logo) e o arquivo é baixado da Meta em
 * seguida; o que falhar volta no agendador da Central, com espera crescente, até a Meta apagar o arquivo (7 dias).
 * Enviado: o navegador manda em partes (limite de ~4,5 MB por requisição na Vercel) e o envio usa o arquivo guardado.
 */
import { createHash } from "node:crypto";
import { col, list, nowIso, txGetOwn } from "@/server/db";
import { docdb, FieldValue } from "@/server/docdb";
import { BusinessError } from "@/server/auth/error-classes";
import { StoredFileError, completeFile, createPendingFile, getOwnedFile, readFileBytes, startReplacingRetry, writeChunk, type StoredFileRef } from "@/server/files/store";
import { downloadWhatsappMedia, type OutboundWhatsappMedia } from "@/server/integrations/whatsapp-cloud";
import { SHA256_TAG, STORED_FILE_CHUNK_BYTES, formatBytes, safeFileName, sha256Tag } from "@/domain/stored-files";
import {
  CONVERSATION_MEDIA_MAX_BYTES,
  CONVERSATION_MEDIA_ORG_MAX_BYTES,
  WHATSAPP_MEDIA_RETENTION_MS,
  attachmentKind,
  attachmentMimeType,
  attachmentProblem,
  mediaRetryDelayMs,
  receivedFileName,
  receivedMimeType,
} from "@/domain/whatsapp-media";
import { COLLECTIONS, type Communication, type CommunicationMedia, type StoredFile, type UserRef } from "@/domain/types";

const OWNER = "conversation_media" as const;

/** Reserva de quem está baixando: outra tentativa só depois disto (a função pode ter morrido no meio). */
const DOWNLOAD_LEASE_MS = 5 * 60_000;

function refOf(conversationId: string, fileId: string): StoredFileRef {
  return { ownerKind: OWNER, ownerId: conversationId, fileId };
}

// ---------------------------------------------------------------------------
// Recebidos
// ---------------------------------------------------------------------------

/** Reserva o download (duas tentativas ao mesmo tempo: só uma baixa). null = já resolvido, ou outra está baixando. */
async function claimDownload(communicationId: string, now: Date): Promise<Communication | null> {
  return docdb.runTransaction(async (tx) => {
    const ref = col(COLLECTIONS.communications).doc(communicationId);
    const snap = await txGetOwn(tx, ref);
    const c = snap ? ({ ...snap.data(), id: snap.id } as Communication) : null;
    if (!c?.media || c.media.status !== "pendente" || !c.media.providerId || !c.conversationId) return null;
    if (c.media.nextAttemptAt && c.media.nextAttemptAt > now.toISOString()) return null;
    const attempts = (c.media.attempts ?? 0) + 1;
    tx.update(ref, { "media.attempts": attempts, "media.nextAttemptAt": new Date(now.getTime() + DOWNLOAD_LEASE_MS).toISOString(), updatedAt: nowIso() });
    return { ...c, media: { ...c.media, attempts } };
  });
}

/** Guarda um arquivo que já está inteiro na memória. */
async function storeBytes(owner: Pick<StoredFileRef, "ownerKind" | "ownerId">, uploader: UserRef, file: { name: string; mimeType: string; bytes: Uint8Array }): Promise<StoredFile> {
  const { bytes, mimeType } = file;
  const sha256 = sha256Tag(createHash("sha256").update(bytes).digest("hex"));
  const pending = await startReplacingRetry(owner.ownerKind, owner.ownerId, uploader.id, sha256, () =>
    createPendingFile({ ...owner, name: safeFileName(file.name), mimeType, size: bytes.byteLength, sha256, uploadedBy: uploader }, { orgMaxBytes: CONVERSATION_MEDIA_ORG_MAX_BYTES }),
  );
  const ref = { ...owner, fileId: pending.id };
  for (let index = 0; index < pending.chunkCount; index++) await writeChunk(ref, index, bytes.subarray(index * STORED_FILE_CHUNK_BYTES, (index + 1) * STORED_FILE_CHUNK_BYTES), uploader.id);
  return (await completeFile(ref, uploader.id)).file;
}

async function storeReceived(c: Communication, media: CommunicationMedia, bytes: Uint8Array, mimeType: string): Promise<StoredFile> {
  const conversationId = c.conversationId!;
  // O limite de envios abertos é por pessoa: cada conversa conta como uma, para uma não travar as outras.
  return storeBytes({ ownerKind: OWNER, ownerId: conversationId }, { id: `whatsapp:${conversationId}`, name: "Cliente (WhatsApp)" }, { name: receivedFileName(media, mimeType, c.createdAt), mimeType, bytes });
}

export type DownloadOutcome = "pronta" | "adiada" | "falha" | "ignorada";

/** Baixa o arquivo de uma mensagem recebida e guarda na conversa. Nunca lança. */
export async function downloadReceivedMedia(communicationId: string, now: Date = new Date()): Promise<DownloadOutcome> {
  let claimed: Communication | null = null;
  let error = "Falha ao guardar o arquivo";
  let permanent = false;
  const doc = col(COLLECTIONS.communications).doc(communicationId);
  try {
    claimed = await claimDownload(communicationId, now);
    if (!claimed?.media) return "ignorada";
    const media = claimed.media;
    const r = await downloadWhatsappMedia(media.providerId!, CONVERSATION_MEDIA_MAX_BYTES, `Arquivo maior que ${formatBytes(CONVERSATION_MEDIA_MAX_BYTES)}: peça para enviar por outro meio.`);
    if (r.ok) {
      const file = await storeReceived(claimed, media, r.bytes, receivedMimeType(r.mimeType ?? media.mimeType));
      await doc.update({ "media.status": "pronta", "media.fileId": file.id, "media.mimeType": file.mimeType, "media.size": file.size, "media.nextAttemptAt": FieldValue.delete(), "media.error": FieldValue.delete(), updatedAt: nowIso() });
      return "pronta";
    }
    error = r.error;
    permanent = Boolean(r.permanent);
  } catch (e) {
    console.error("[conversas] arquivo recebido não foi guardado agora", e);
    if (e instanceof StoredFileError) error = e.message;
    if (!claimed) return "adiada";
  }
  const attempts = claimed.media?.attempts ?? 1;
  const next = now.getTime() + mediaRetryDelayMs(attempts);
  const expired = next > new Date(claimed.createdAt).getTime() + WHATSAPP_MEDIA_RETENTION_MS;
  const failed = permanent || expired;
  try {
    await doc.update({ "media.status": failed ? "falha" : "pendente", "media.error": error, "media.nextAttemptAt": failed ? FieldValue.delete() : new Date(next).toISOString(), updatedAt: nowIso() });
  } catch (e) {
    console.error("[conversas] falha ao registrar a tentativa de baixar o arquivo", e);
  }
  return failed ? "falha" : "adiada";
}

/** Baixa em sequência (um arquivo por vez na memória). Usado depois da resposta do webhook. */
export async function downloadReceivedMediaBatch(communicationIds: readonly string[]): Promise<void> {
  for (const id of communicationIds) await downloadReceivedMedia(id);
}

/** Agendador: arquivos que ainda não foram baixados e já podem tentar de novo. Para ao passar de `budgetMs`. */
export async function sweepReceivedMedia(now: Date, budgetMs: number): Promise<string> {
  const started = Date.now();
  const iso = now.toISOString();
  // Mensagem de menos de 1 minuto: o próprio webhook ainda está baixando.
  const fresh = new Date(now.getTime() - 60_000).toISOString();
  const pending = (await list<Communication>(COLLECTIONS.communications, { where: [["media.status", "==", "pendente"]] }))
    .filter((c) => c.createdAt < fresh && (!c.media?.nextAttemptAt || c.media.nextAttemptAt <= iso))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const count: Record<DownloadOutcome, number> = { pronta: 0, adiada: 0, falha: 0, ignorada: 0 };
  let left = pending.length;
  for (const c of pending) {
    if (Date.now() - started > budgetMs) break;
    count[await downloadReceivedMedia(c.id, now)] += 1;
    left -= 1;
  }
  return `${count.pronta} arquivo(s) baixado(s) · ${count.adiada} para tentar de novo · ${count.falha} sem conserto${left > 0 ? ` · ${left} para a próxima vez` : ""}`;
}

// ---------------------------------------------------------------------------
// Enviados
// ---------------------------------------------------------------------------

export async function startAttachment(conversationId: string, input: { name: string; size: number; sha256: string }, actor: UserRef): Promise<StoredFile> {
  const name = safeFileName(input.name);
  const problem = attachmentProblem({ name, size: input.size });
  const mimeType = attachmentMimeType(name);
  if (problem || !mimeType) throw new BusinessError(problem ?? "Tipo de arquivo não aceito.");
  if (!SHA256_TAG.test(input.sha256)) throw new BusinessError("Não foi possível identificar o arquivo (SHA-256). Tente de novo.");
  return startReplacingRetry(OWNER, conversationId, actor.id, input.sha256, () =>
    createPendingFile({ ownerKind: OWNER, ownerId: conversationId, name, mimeType, size: input.size, sha256: input.sha256, uploadedBy: { id: actor.id, name: actor.name } }, { orgMaxBytes: CONVERSATION_MEDIA_ORG_MAX_BYTES }),
  );
}

export async function putAttachmentChunk(conversationId: string, fileId: string, index: number, bytes: Uint8Array, actor: UserRef): Promise<void> {
  await writeChunk(refOf(conversationId, fileId), index, bytes, actor.id);
}

export async function completeAttachment(conversationId: string, fileId: string, actor: UserRef): Promise<StoredFile> {
  return (await completeFile(refOf(conversationId, fileId), actor.id)).file;
}

/** Arquivo já conferido, pronto para mandar à Meta (só o de quem anexou, nesta conversa). */
export async function loadAttachment(conversationId: string, fileId: string, actor: UserRef): Promise<{ media: CommunicationMedia; outbound: OutboundWhatsappMedia }> {
  const file = await getOwnedFile(refOf(conversationId, fileId));
  const kind = file ? attachmentKind(file.mimeType) : null;
  if (!file || file.status !== "ativo" || file.uploadedById !== actor.id || !kind) throw new BusinessError("Arquivo não encontrado: anexe de novo.");
  return {
    media: { kind, status: "pronta", name: file.name, mimeType: file.mimeType, size: file.size, fileId: file.id },
    outbound: { kind, bytes: await readFileBytes(file), mimeType: file.mimeType, filename: file.name },
  };
}

/**
 * Guarda o PDF que saiu no cabeçalho de um modelo (o boleto), para o chat baixar o mesmo arquivo que o cliente recebeu:
 * depois de paga, a cobrança não gera mais o boleto. O dono é a comunicação, que pode não ter conversa. Nunca lança: a
 * mensagem já foi.
 */
export async function storeSentDocument(communicationId: string, document: { bytes: Uint8Array; filename: string }): Promise<CommunicationMedia | null> {
  try {
    const file = await storeBytes({ ownerKind: "sent_document", ownerId: communicationId }, { id: `envio:${communicationId}`, name: "INTEROS (envio)" }, { name: document.filename, mimeType: "application/pdf", bytes: document.bytes });
    const media: CommunicationMedia = { kind: "document", status: "pronta", name: file.name, mimeType: file.mimeType, size: file.size, fileId: file.id };
    await col(COLLECTIONS.communications).doc(communicationId).update({ media, updatedAt: nowIso() });
    return media;
  } catch (error) {
    console.error("[conversas] anexo enviado não foi guardado", error);
    return null;
  }
}
