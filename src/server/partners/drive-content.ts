import "server-only";
/**
 * Portal do Contador — DriveInter: o conteúdo dos arquivos (seção 8.4). Cada arquivo diz onde está: no armazenamento de
 * arquivos (FILES_S3_*) ou, sem ele, no banco. Ligar o armazenamento depois não move os antigos: eles continuam abrindo.
 *
 * O conteúdo só passa por aqui; quem chama já conferiu quem pode ver o arquivo.
 */
import { COLLECTIONS } from "@/domain/types";
import { chunkBytesAt, parseByteRange, safeFolderName, type ByteRange } from "@/domain/stored-files";
import type { DriveFile, DriveFilePart, DriveStorage } from "@/domain/partners/office-drive";
import { freeName } from "@/domain/partners/office-drive";
import { BusinessError } from "../auth/error-classes";
import { ORG_ID, col, getById, nowIso } from "../db";
import { docdb } from "../docdb";
import { storedFileHeaders, streamOf } from "../files/http";
import { createObjectStorage, objectStorageConfig, type ObjectStorage } from "../files/object-storage";
import { zipChunks, zipSize, type ZipEntry } from "../files/zip";

/** Onde ficam os arquivos novos. */
export const driveStorage = (): DriveStorage => (objectStorageConfig() ? "objetos" : "banco");

function objects(): ObjectStorage {
  const config = objectStorageConfig();
  if (!config) throw new BusinessError("O armazenamento de arquivos está desligado. Fale com a Intercert.");
  return createObjectStorage(config);
}

const pad = (index: number) => String(index).padStart(5, "0");
const partId = (fileId: string, index: number) => `${fileId}__${pad(index)}`;
export const partRef = (fileId: string, index: number) => col(COLLECTIONS.partnerFileParts).doc(partId(fileId, index));
const prefixOf = (file: DriveFile) => `${file.organizationId}/${file.officeId}/${file.id}/`;
/** O SHA-256 da parte entra no nome: um reenvio com outro conteúdo não troca o que já foi conferido. */
const keyOf = (file: DriveFile, index: number, sha: string) => `${prefixOf(file)}${pad(index)}-${sha}`;

export const partDoc = (fileId: string, bytes: Uint8Array): Omit<DriveFilePart, "id"> => {
  const at = nowIso();
  return { organizationId: ORG_ID, fileId, contentBase64: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64"), createdAt: at, updatedAt: at };
};

export const putObjectPart = (file: DriveFile, index: number, sha: string, bytes: Uint8Array): Promise<void> => objects().put(keyOf(file, index, sha), bytes);
export const removeObjectPart = (file: DriveFile, index: number, sha: string): Promise<void> => objects().remove(keyOf(file, index, sha));

/** Uma parte, com o tamanho conferido. */
export async function readPart(file: DriveFile, index: number): Promise<Uint8Array> {
  let bytes: Uint8Array | null;
  if (file.storage === "objetos") bytes = await objects().get(keyOf(file, index, file.parts[index]));
  else {
    const part = await getById<DriveFilePart>(COLLECTIONS.partnerFileParts, partId(file.id, index));
    bytes = part ? Buffer.from(part.contentBase64, "base64") : null;
  }
  if (!bytes || bytes.byteLength !== chunkBytesAt(file.size, index, file.chunkSize)) throw new BusinessError("Parte do conteúdo deste arquivo não foi encontrada. Fale com a Intercert.");
  return bytes;
}

/** O conteúdo (ou um trecho) em ordem, com a parte seguinte já a caminho enquanto a atual é entregue. */
export async function* contentOf(file: DriveFile, range: ByteRange = { start: 0, end: file.size - 1 }): AsyncGenerator<Uint8Array> {
  const read = (index: number) => {
    const part = readPart(file, index);
    // A falha aparece quando a parte for esperada; até lá, não é "erro sem tratamento".
    part.catch(() => undefined);
    return part;
  };
  const partAt = (byte: number) => Math.floor(byte / file.chunkSize);
  const last = partAt(range.end);
  let next = read(partAt(range.start));
  for (let index = partAt(range.start); index <= last; index++) {
    const current = next;
    if (index < last) next = read(index + 1);
    const from = index * file.chunkSize;
    yield (await current).subarray(Math.max(0, range.start - from), range.end + 1 - from);
  }
}

/** Apaga todo o conteúdo do arquivo. Repetir não é erro. */
export async function removeContent(file: DriveFile): Promise<void> {
  if (file.storage === "objetos") {
    const storage = objects();
    // Pela listagem, e não pelas partes gravadas: leva junto o que um envio interrompido deixou.
    for (const key of await storage.list(prefixOf(file))) await storage.remove(key);
    return;
  }
  const batch = docdb.batch();
  for (let index = 0; index < file.chunkCount; index++) batch.delete(partRef(file.id, index));
  await batch.commit();
}

// ---------------------------------------------------------------------------
// Respostas
// ---------------------------------------------------------------------------

/** O arquivo, para abrir no navegador ou baixar. */
export const fileResponse = async (file: DriveFile, download: boolean): Promise<Response> => new Response(await streamOf(contentOf(file), 1), { headers: storedFileHeaders(file, download) });

/** Áudio e vídeo de uma conversa: o navegador pede em trechos (o Safari só toca assim). */
export async function mediaResponse(file: DriveFile, request: Request, download: boolean): Promise<Response> {
  const range = parseByteRange(request.headers.get("range"), file.size);
  if (range === "invalido") return new Response(null, { status: 416, headers: { "content-range": `bytes */${file.size}` } });
  const headers = { ...storedFileHeaders(file, download), "accept-ranges": "bytes" };
  if (!range) return new Response(await streamOf(contentOf(file), 1), { headers });
  return new Response(await streamOf(contentOf(file, range), 1), {
    status: 206,
    headers: { ...headers, "content-length": String(range.end - range.start + 1), "content-range": `bytes ${range.start}-${range.end}/${file.size}` },
  });
}

/** Vários arquivos num .zip. `folderOf` diz a pasta de cada um dentro dele ("" = na raiz). */
export async function zipResponse(name: string, files: readonly DriveFile[], folderOf: (file: DriveFile) => string[]): Promise<Response> {
  if (files.some((f) => f.storage === "objetos")) objects();
  const taken = new Map<string, Set<string>>();
  const entries = files.map((file): ZipEntry => {
    const folder = folderOf(file).map(safeFolderName);
    const inFolder = taken.get(folder.join("/")) ?? new Set<string>();
    const unique = freeName(file.name, inFolder);
    taken.set(folder.join("/"), inFolder.add(unique.toLowerCase()));
    if (file.crc32 === undefined) throw new BusinessError("O envio de um dos arquivos ainda não terminou.");
    return { path: [...folder, unique].join("/"), size: file.size, crc32: file.crc32, modifiedAt: file.completedAt ?? file.createdAt, content: () => contentOf(file) };
  });
  // Dois pedaços: o cabeçalho do primeiro arquivo e o começo do conteúdo dele.
  return new Response(await streamOf(zipChunks(entries), 2), { headers: storedFileHeaders({ name, mimeType: "application/zip", size: zipSize(entries) }, true) });
}
