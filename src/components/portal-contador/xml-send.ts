/**
 * XMLInter (seção 8.8): junta no navegador os XML do que foi solto ou escolhido (arquivos, pastas, .zip e .zip dentro de
 * .zip) e os manda em lotes. Quem lê e confere as notas é o servidor.
 */
import { XML_BATCH_BYTES, XML_BATCH_FILES, XML_BATCH_OPEN_BYTES, XML_MAX_BYTES, closedReason, importKind, type PackedXml, type XmlProblemFile } from "@/domain/partners/xml-import";
import { formatBytes } from "@/domain/stored-files";
import { ZipProblem, deflate, inflate, readZip } from "@/lib/zip-read";
import { CONNECTION_LOST, TransferError } from "@/components/files/stored-file-transfer";

/** Arquivo solto ou escolhido, com a pasta em que estava. */
export interface PickedFile {
  path: string;
  open: () => Promise<Blob>;
}

export const pickedFrom = (files: Iterable<File>): PickedFile[] => Array.from(files, (file) => ({ path: file.webkitRelativePath || file.name, open: async () => file }));

/** Tudo o que foi solto, com as pastas. Elas só podem ser pedidas durante o evento: chamar sem esperar nada antes. */
export function dropped(data: DataTransfer): () => Promise<PickedFile[]> {
  const files = Array.from(data.files);
  const entries = Array.from(data.items).flatMap((item) => item.webkitGetAsEntry?.() ?? []);
  return async () => {
    if (!entries.length) return pickedFrom(files);
    const found: PickedFile[] = [];
    for (const entry of entries) await walk(entry, found);
    return found;
  };
}

async function walk(entry: FileSystemEntry, found: PickedFile[]): Promise<void> {
  if (entry.isFile) {
    found.push({ path: entry.fullPath.replace(/^\//, ""), open: () => new Promise((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)) });
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  // Vêm aos poucos (100 no Chrome), até a lista vazia.
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!some.length) return;
    for (const inner of some) await walk(inner, found);
  }
}

// ---------------------------------------------------------------------------
// Juntar
// ---------------------------------------------------------------------------

/** Um XML à espera da vez. */
export interface XmlSource {
  name: string;
  size: number;
  /** Conteúdo comprimido, lido só na hora de mandar. */
  deflated: () => Promise<Uint8Array<ArrayBuffer>>;
}

/** O que ficou de fora antes de chegar ao servidor. */
export interface XmlLeftOut {
  /** Não são XML. */
  skipped: number;
  refused: number;
  problems: XmlProblemFile[];
}

const MAX_ZIP_DEPTH = 3;
/** Um .zip dentro de outro é aberto na memória. */
const MAX_INNER_ZIP_BYTES = 500 * 1024 * 1024;

const refuse = (left: XmlLeftOut, file: string, reason: string, count = 1) => {
  left.refused += count;
  left.problems.push({ file, reason });
};
const reasonOf = (error: unknown): string => (error instanceof ZipProblem ? error.message : "Não foi possível ler o arquivo. Ele pode ter sido movido ou alterado.");

/** Acha os XML, abrindo os .zip. Os conteúdos ainda não são lidos: uma pasta com 1 GB é listada em segundos. */
export async function collectXmls(picked: readonly PickedFile[], left: XmlLeftOut, onFound: (xmls: number) => void = () => undefined): Promise<XmlSource[]> {
  const sources: XmlSource[] = [];
  const add = (name: string, size: number, deflated: XmlSource["deflated"]) => {
    if (size > XML_MAX_BYTES) return refuse(left, name, `Passa de ${formatBytes(XML_MAX_BYTES)}.`);
    sources.push({ name, size, deflated });
    if (sources.length % XML_BATCH_FILES === 0) onFound(sources.length);
  };
  const leave = (name: string, kind: "fechado" | "outro") => {
    if (kind === "fechado") refuse(left, name, closedReason(name));
    else left.skipped++;
  };
  const attempt = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      refuse(left, name, reasonOf(error));
    }
  };
  const openZip = async (path: string, file: Blob, depth: number): Promise<void> => {
    const { items, refused } = await readZip(file);
    const closed = new Map<string, string[]>();
    for (const { name, reason } of refused) {
      if (importKind(name) === "outro") left.skipped++;
      else closed.set(reason, [...(closed.get(reason) ?? []), name]);
    }
    // Um .zip com senha tem todos os arquivos trancados: um aviso só.
    for (const [reason, names] of closed) refuse(left, names.length === 1 ? `${path}/${names[0]}` : `${path} (${names.length.toLocaleString("pt-BR")} arquivos)`, reason, names.length);
    for (const item of items) {
      const name = `${path}/${item.name}`;
      const kind = importKind(item.name);
      if (kind === "xml") add(name, item.size, item.deflated);
      else if (kind !== "zip") leave(name, kind);
      else if (depth === MAX_ZIP_DEPTH) refuse(left, name, "Há .zip demais um dentro do outro. Descompacte e arraste a pasta.");
      else await attempt(name, async () => openZip(name, await inflate(await item.deflated(), MAX_INNER_ZIP_BYTES), depth + 1));
    }
  };
  for (const { path, open } of picked) {
    const kind = importKind(path);
    if (kind === "zip") await attempt(path, async () => openZip(path, await open(), 1));
    else if (kind !== "xml") leave(path, kind);
    else
      await attempt(path, async () => {
        const file = await open();
        add(path, file.size, () => deflate(file));
      });
  }
  onFound(sources.length);
  return sources;
}

// ---------------------------------------------------------------------------
// Mandar
// ---------------------------------------------------------------------------

interface XmlBatch {
  index: number;
  files: PackedXml[];
}

/** Lotes montados quando chega a vez: a memória nunca guarda a importação inteira. */
async function* batchesOf(sources: readonly XmlSource[], left: XmlLeftOut): AsyncGenerator<XmlBatch, void> {
  let index = 0;
  let files: PackedXml[] = [];
  let bytes = 0;
  let open = 0;
  for (const { name, size, deflated } of sources) {
    let data: Uint8Array<ArrayBuffer>;
    try {
      data = await deflated();
    } catch (error) {
      refuse(left, name, reasonOf(error));
      continue;
    }
    if (data.length > XML_BATCH_BYTES) {
      refuse(left, name, "Grande demais, mesmo comprimido.");
      continue;
    }
    if (files.length && (files.length === XML_BATCH_FILES || bytes + data.length > XML_BATCH_BYTES || open + size > XML_BATCH_OPEN_BYTES)) {
      yield { index: index++, files };
      [files, bytes, open] = [[], 0, 0];
    }
    files.push({ name, data });
    bytes += data.length;
    open += size;
  }
  if (files.length) yield { index, files };
}

/** Lotes ao mesmo tempo: o servidor grava um por vez em cada escritório, e o ganho está em não esperar a internet. */
const PARALLEL = 3;

export interface SendOptions {
  /** Falha com `TransferError`; o mesmo lote pode ser mandado de novo. */
  send: (batch: XmlBatch) => Promise<unknown>;
  onProgress: (files: number) => void;
  /** A conexão caiu: espera a pessoa dizer se continua (true) ou encerra. */
  onLost: (message: string) => Promise<boolean>;
  signal: AbortSignal;
}

/** Manda tudo. Devolve quantos arquivos chegaram e, se parou antes do fim, por quê ("" = a pessoa quis). */
export async function sendXmls(sources: readonly XmlSource[], left: XmlLeftOut, { send, onProgress, onLost, signal }: SendOptions): Promise<{ sent: number; stopped?: string }> {
  const batches = batchesOf(sources, left);
  let sent = 0;
  let stopped: string | undefined;
  let asking: Promise<boolean> | null = null;
  const work = async () => {
    while (stopped === undefined) {
      const { value: batch } = await batches.next();
      if (!batch) return;
      while (stopped === undefined) {
        try {
          await send(batch);
          onProgress((sent += batch.files.length));
          break;
        } catch (error) {
          const [message, retryable] = error instanceof TransferError ? [error.message, error.retryable] : [CONNECTION_LOST, true];
          if (signal.aborted) stopped ??= "";
          else if (!retryable) stopped ??= message;
          else {
            // Uma pergunta só, mesmo que os lotes caiam juntos.
            asking ??= onLost(message).finally(() => (asking = null));
            if (!(await asking)) stopped ??= "";
          }
        }
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, work));
  return { sent, stopped };
}
