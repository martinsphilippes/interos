import "server-only";
/**
 * Portal do Contador — DriveInter: o conteúdo dos arquivos (seção 8.4). Cada arquivo diz onde está: no armazenamento de
 * arquivos (FILES_S3_*) ou, sem ele, no banco. Ligar o armazenamento depois não move os antigos: eles continuam abrindo.
 *
 * O conteúdo só passa por aqui; quem chama já conferiu quem pode ver o arquivo.
 */
import { COLLECTIONS } from "@/domain/types";
import { chunkBytesAt, safeFileName } from "@/domain/stored-files";
import type { DriveFile, DriveFilePart, DriveStorage } from "@/domain/partners/office-drive";
import { freeName } from "@/domain/partners/office-drive";
import { BusinessError } from "../auth/error-classes";
import { ORG_ID, col, getById, nowIso } from "../db";
import { docdb } from "../docdb";
import { storedFileHeaders } from "../files/http";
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

/** O conteúdo em ordem, com a parte seguinte já a caminho enquanto a atual é entregue. */
export async function* contentOf(file: DriveFile): AsyncGenerator<Uint8Array> {
  const read = (index: number) => {
    const part = readPart(file, index);
    // A falha aparece quando a parte for esperada; até lá, não é "erro sem tratamento".
    part.catch(() => undefined);
    return part;
  };
  let next = read(0);
  for (let index = 0; index < file.chunkCount; index++) {
    const current = next;
    if (index + 1 < file.chunkCount) next = read(index + 1);
    yield await current;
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

/**
 * Responde só depois de ler os `ahead` primeiros pedaços: se o conteúdo não abre, quem chamou ainda pode mostrar uma
 * mensagem, em vez de um download cortado no começo.
 */
async function streamOf(source: AsyncGenerator<Uint8Array>, ahead: number): Promise<ReadableStream<Uint8Array>> {
  const ready: Uint8Array[] = [];
  for (let n = 0; n < ahead; n++) {
    const { done, value } = await source.next();
    if (done) break;
    ready.push(value);
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const first = ready.shift();
      if (first) return controller.enqueue(first);
      const { done, value } = await source.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    async cancel() {
      await source.return(undefined);
    },
  });
}

/** O arquivo, para abrir no navegador ou baixar. */
export const fileResponse = async (file: DriveFile, download: boolean): Promise<Response> => new Response(await streamOf(contentOf(file), 1), { headers: storedFileHeaders(file, download) });

/** Vários arquivos num .zip. `folderOf` diz a pasta de cada um dentro dele ("" = na raiz). */
export async function zipResponse(name: string, files: readonly DriveFile[], folderOf: (file: DriveFile) => string[]): Promise<Response> {
  if (files.some((f) => f.storage === "objetos")) objects();
  const taken = new Map<string, Set<string>>();
  const entries = files.map((file): ZipEntry => {
    // O Windows não abre pasta com ponto no fim ("Padaria Central Ltda."), e a barra criaria outra pasta.
    const folder = folderOf(file).map((part) => safeFileName(part.replace(/[\\/]/g, "-").replace(/[.\s]+$/, ""), "Pasta"));
    const inFolder = taken.get(folder.join("/")) ?? new Set<string>();
    const unique = freeName(file.name, inFolder);
    taken.set(folder.join("/"), inFolder.add(unique.toLowerCase()));
    if (file.crc32 === undefined) throw new BusinessError("O envio de um dos arquivos ainda não terminou.");
    return { path: [...folder, unique].join("/"), size: file.size, crc32: file.crc32, modifiedAt: file.completedAt ?? file.createdAt, content: () => contentOf(file) };
  });
  // Dois pedaços: o cabeçalho do primeiro arquivo e o começo do conteúdo dele.
  return new Response(await streamOf(zipChunks(entries), 2), { headers: storedFileHeaders({ name, mimeType: "application/zip", size: zipSize(entries) }, true) });
}
