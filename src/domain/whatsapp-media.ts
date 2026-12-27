/**
 * Arquivos nas mensagens do WhatsApp (regras puras): o que a Meta aceita e até que tamanho, o texto que representa o
 * arquivo na lista, no chamado e nas buscas, e o que o navegador pode abrir. Limites da Cloud API (documentação da
 * Meta); documento fica em 50 MB, o limite dos arquivos guardados pelo INTEROS (a Meta aceita até 100 MB).
 */
import type { CommunicationMedia, WhatsappMediaKind } from "./types";
import { fileExtension, formatBytes } from "./stored-files";

const MB = 1024 * 1024;

/** Limite do que o INTEROS guarda por arquivo de conversa (recebido ou enviado). */
export const CONVERSATION_MEDIA_MAX_BYTES = 50 * MB;

/**
 * Até onde os arquivos das conversas podem encher o espaço da organização (3 GB): o resto fica reservado para os
 * documentos do cliente e os comprovantes do consentimento, que não podem ser recusados por causa de um vídeo.
 */
export const CONVERSATION_MEDIA_ORG_MAX_BYTES = 2 * 1024 * MB;

/** A Meta guarda o arquivo recebido por 7 dias; depois disso não há mais o que baixar. */
export const WHATSAPP_MEDIA_RETENTION_MS = 7 * 86_400_000;

/** Legenda de foto, vídeo e documento (limite da Meta). */
export const WHATSAPP_CAPTION_MAX = 1024;

const KIND_MAX: Record<Exclude<WhatsappMediaKind, "sticker">, number> = { image: 5 * MB, audio: 16 * MB, video: 16 * MB, document: CONVERSATION_MEDIA_MAX_BYTES };

/** Tipos que a Meta aceita no envio, com a extensão que o INTEROS usa. */
const SENDABLE: Record<string, { kind: Exclude<WhatsappMediaKind, "sticker">; ext: readonly string[] }> = {
  "image/jpeg": { kind: "image", ext: ["jpg", "jpeg"] },
  "image/png": { kind: "image", ext: ["png"] },
  "audio/aac": { kind: "audio", ext: ["aac"] },
  "audio/mp4": { kind: "audio", ext: ["m4a"] },
  "audio/mpeg": { kind: "audio", ext: ["mp3"] },
  "audio/amr": { kind: "audio", ext: ["amr"] },
  "audio/ogg": { kind: "audio", ext: ["ogg", "opus"] },
  "video/mp4": { kind: "video", ext: ["mp4"] },
  "video/3gpp": { kind: "video", ext: ["3gp"] },
  "application/pdf": { kind: "document", ext: ["pdf"] },
  "application/msword": { kind: "document", ext: ["doc"] },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { kind: "document", ext: ["docx"] },
  "application/vnd.ms-excel": { kind: "document", ext: ["xls"] },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { kind: "document", ext: ["xlsx"] },
  "application/vnd.ms-powerpoint": { kind: "document", ext: ["ppt"] },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": { kind: "document", ext: ["pptx"] },
  "text/plain": { kind: "document", ext: ["txt", "csv"] },
};

const MIME_BY_EXT = new Map(Object.entries(SENDABLE).flatMap(([mime, { ext }]) => ext.map((e) => [e, mime] as const)));

/** Valor do `accept` do seletor de arquivos. */
export const WHATSAPP_ATTACHMENT_ACCEPT = Array.from(MIME_BY_EXT.keys(), (e) => `.${e}`).join(",");

/** Tipos que só chegam (a Meta manda, mas não aceita no envio do INTEROS). */
const RECEIVED_ONLY: Record<string, string> = { "image/webp": "webp", "image/gif": "gif", "application/zip": "zip" };

/** O navegador abre sem risco; o resto (e o que não é conhecido) só baixa. */
const INLINE = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "text/plain", "audio/aac", "audio/mp4", "audio/mpeg", "audio/amr", "audio/ogg", "video/mp4", "video/3gpp"]);

/** "audio/ogg; codecs=opus" → "audio/ogg". */
export function mimeBase(mime: string | undefined): string {
  return (mime ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * Tipo de um arquivo recebido, como o INTEROS guarda e serve: só tipos conhecidos passam. HTML, SVG e o que mais vier
 * de fora viram "application/octet-stream" (baixa, nunca abre no INTEROS).
 */
export function receivedMimeType(mime: string | undefined): string {
  const base = mimeBase(mime);
  return SENDABLE[base] || RECEIVED_ONLY[base] ? base : "application/octet-stream";
}

export function isInlineMedia(mimeType: string | undefined): boolean {
  return INLINE.has(mimeBase(mimeType));
}

function extensionOf(mimeType: string): string {
  return SENDABLE[mimeType]?.ext[0] ?? RECEIVED_ONLY[mimeType] ?? "bin";
}

const KIND_LABEL: Record<WhatsappMediaKind, string> = { image: "Imagem", audio: "Áudio", video: "Vídeo", document: "Documento", sticker: "Figurinha" };
const KIND_FILE: Record<WhatsappMediaKind, string> = { image: "imagem", audio: "audio", video: "video", document: "documento", sticker: "figurinha" };

/** Nome para guardar um arquivo recebido sem nome (foto, áudio…). */
export function receivedFileName(media: Pick<CommunicationMedia, "kind" | "name">, mimeType: string, at: string): string {
  if (media.name?.trim()) return media.name;
  const stamp = at.slice(0, 19).replace("T", "-").replace(/:/g, "");
  return `${KIND_FILE[media.kind]}-${stamp}.${extensionOf(mimeType)}`;
}

/** Texto que representa um arquivo sem legenda: "[Imagem]", "[Documento: contrato.pdf]". */
export function mediaLabel(media: Pick<CommunicationMedia, "kind" | "name">): string {
  return media.kind === "document" && media.name ? `[${KIND_LABEL.document}: ${media.name}]` : `[${KIND_LABEL[media.kind]}]`;
}

/** Tipo do arquivo escolhido para enviar: pela extensão (nunca pelo que o navegador declara). null = a Meta não aceita. */
export function attachmentMimeType(fileName: string): string | null {
  return MIME_BY_EXT.get(fileExtension(fileName)) ?? null;
}

export function attachmentKind(mimeType: string): Exclude<WhatsappMediaKind, "sticker"> | null {
  return SENDABLE[mimeType]?.kind ?? null;
}

/** Por que este arquivo não pode ser enviado pelo WhatsApp (null = pode). */
export function attachmentProblem(file: { name: string; size: number }): string | null {
  const mime = attachmentMimeType(file.name);
  const kind = mime ? attachmentKind(mime) : null;
  if (!kind) return "O WhatsApp não aceita este tipo de arquivo. Use JPG, PNG, PDF, Word, Excel, PowerPoint, TXT, MP3, M4A, OGG ou MP4.";
  if (file.size <= 0) return "O arquivo está vazio.";
  if (file.size > KIND_MAX[kind]) return `${KIND_LABEL[kind]} de ${formatBytes(file.size)}: o limite no WhatsApp é ${formatBytes(KIND_MAX[kind])}.`;
  return null;
}

/** Rota do arquivo de uma mensagem (serve do banco do INTEROS, com a conversa no escopo de quem abre). */
export function conversationMediaUrl(conversationId: string, communicationId: string, download = false): string {
  return `/api/conversas/${encodeURIComponent(conversationId)}/midia/${encodeURIComponent(communicationId)}${download ? "?download=1" : ""}`;
}

/** Espera até a próxima tentativa de baixar: 2, 4, 8… minutos, no máximo 1 hora. */
export function mediaRetryDelayMs(attempts: number): number {
  return Math.min(2 ** Math.max(1, attempts), 60) * 60_000;
}
