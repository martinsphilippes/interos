/**
 * XMLInter (seção 8.8): junta no navegador os XML do que foi solto ou escolhido (arquivos, pastas, .zip e .zip dentro de
 * .zip) e os manda em lotes. Quem lê e confere as notas é o servidor.
 */
import { XML_BATCH_BYTES, XML_BATCH_FILES, XML_BATCH_OPEN_BYTES, XML_MAX_BYTES, closedReason, importKind, shortPath, type PackedXml, type XmlProblemFile } from "@/domain/partners/xml-import";
import { formatBytes } from "@/domain/stored-files";
import { ZipProblem, deflate, inflate, isMacExtra, readZip } from "@/lib/zip-read";
import { CONNECTION_LOST, TransferError } from "@/components/files/stored-file-transfer";

/** Arquivo solto ou escolhido, com a pasta em que estava. */
export interface PickedFile {
  path: string;
  open: () => Promise<Blob>;
}

/** O que ficou de fora antes de chegar ao servidor. */
export interface XmlLeftOut {
  /** Não são XML. */
  skipped: number;
  refused: number;
  problems: XmlProblemFile[];
}

const refuse = (left: XmlLeftOut, file: string, reason: string, count = 1) => {
  left.refused += count;
  left.problems.push({ file: shortPath(file), reason });
};

/** Lista o que foi escolhido, com as pastas. A que não abrir vai para `left`, e as outras seguem. */
export type PickFiles = (left: XmlLeftOut, signal: AbortSignal) => Promise<PickedFile[]>;

export const pickedFrom = (files: Iterable<File>): PickedFile[] => Array.from(files, (file) => ({ path: file.webkitRelativePath || file.name, open: async () => file }));

/** Tudo o que foi solto, com as pastas. Elas só podem ser pedidas durante o evento: chamar sem esperar nada antes. */
export function dropped(data: DataTransfer): PickFiles {
  const files = Array.from(data.files);
  const entries = Array.from(data.items).flatMap((item) => item.webkitGetAsEntry?.() ?? []);
  return async (left, signal) => {
    if (!entries.length) return pickedFrom(files);
    const found: PickedFile[] = [];
    const walk = async (entry: FileSystemEntry): Promise<void> => {
      if (signal.aborted) return;
      const path = entry.fullPath.replace(/^\//, "");
      if (entry.isFile) return void found.push({ path, open: () => new Promise((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)) });
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      // Vêm aos poucos (100 no Chrome), até a lista vazia.
      const next = () => new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject)).catch(() => refuse(left, path, "Não foi possível ler esta pasta até o fim. Ela pode ter sido movida ou alterada."));
      for (let some = await next(); some?.length; some = await next()) for (const inner of some) await walk(inner);
    };
    for (const entry of entries) await walk(entry);
    return found;
  };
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

const MAX_ZIP_DEPTH = 3;
/** Um .zip dentro de outro é aberto na memória. */
const MAX_INNER_ZIP_BYTES = 500 * 1024 * 1024;

const reasonOf = (error: unknown): string => (error instanceof ZipProblem ? error.message : "Não foi possível ler o arquivo. Ele pode ter sido movido ou alterado.");

export interface CollectOptions {
  onFound?: (xmls: number) => void;
  signal?: AbortSignal;
}

/** Acha os XML, abrindo os .zip. Os conteúdos ainda não são lidos: uma pasta com 1 GB é listada em segundos. */
export async function collectXmls(picked: readonly PickedFile[], left: XmlLeftOut, { onFound, signal }: CollectOptions = {}): Promise<XmlSource[]> {
  const sources: XmlSource[] = [];
  const add = (name: string, size: number, deflated: XmlSource["deflated"]) => {
    if (size > XML_MAX_BYTES) return refuse(left, name, `Passa de ${formatBytes(XML_MAX_BYTES)}.`);
    sources.push({ name: shortPath(name), size, deflated });
    if (sources.length % XML_BATCH_FILES === 0) onFound?.(sources.length);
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
      if (signal?.aborted) return;
      const name = `${path}/${item.name}`;
      const kind = importKind(item.name);
      if (kind === "xml") add(name, item.size, item.deflated);
      else if (kind !== "zip") leave(name, kind);
      else if (depth === MAX_ZIP_DEPTH) refuse(left, name, "Há .zip demais um dentro do outro. Descompacte e arraste a pasta.");
      else await attempt(name, async () => openZip(name, await inflate(await item.deflated(), MAX_INNER_ZIP_BYTES), depth + 1));
    }
  };
  for (const { path, open } of picked) {
    if (signal?.aborted) break;
    if (isMacExtra(path)) continue;
    const kind = importKind(path);
    if (kind === "zip") await attempt(path, async () => openZip(path, await open(), 1));
    else if (kind !== "xml") leave(path, kind);
    else
      await attempt(path, async () => {
        const file = await open();
        add(path, file.size, () => deflate(file));
      });
  }
  onFound?.(sources.length);
  return sources;
}

// ---------------------------------------------------------------------------
// Mandar
// ---------------------------------------------------------------------------

export interface XmlBatch {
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
  /**
   * Um lote não passa: `reply(true)` tenta de novo, `reply(false)` encerra. É uma pergunta só, mesmo que os lotes caiam
   * juntos, e fica sem efeito quando outro lote passa: a conexão voltou, e todos continuam sozinhos.
   */
  ask: (message: string, reply: (again: boolean) => void) => void;
  /** Interromper corta também os lotes que estão a caminho. */
  abort: AbortController;
}

export interface XmlSent {
  /** Arquivos que o servidor confirmou, e os que ele não confirmou porque parou antes. */
  sent: number;
  missing: number;
  /** Algum lote saiu daqui: mesmo sem confirmação, pode ter chegado. */
  tried: boolean;
  /** Por que parou antes do fim; "" = a pessoa quis. */
  stopped?: string;
}

/** Manda tudo, ou até a pessoa parar ou o servidor recusar de vez. */
export async function sendXmls(sources: readonly XmlSource[], left: XmlLeftOut, { send, onProgress, ask, abort }: SendOptions): Promise<XmlSent> {
  const batches = batchesOf(sources, left);
  const early = left.refused;
  let sent = 0;
  let tried = false;
  let refusal = "";
  /** Quantas vezes se decidiu continuar: a falha de quem já estava a caminho não faz a pergunta voltar. */
  let round = 0;
  let question: { answer: Promise<boolean>; reply: (again: boolean) => void } | null = null;
  const lost = (message: string): Promise<boolean> => {
    if (question) return question.answer;
    let resolve!: (again: boolean) => void;
    const answer = new Promise<boolean>((done) => (resolve = done));
    const reply = (again: boolean) => {
      if (question?.reply !== reply) return;
      question = null;
      round += Number(again);
      resolve(again);
    };
    question = { answer, reply };
    ask(message, reply);
    return answer;
  };
  abort.signal.addEventListener("abort", () => question?.reply(false));
  /** Falso: parou com um lote por mandar. */
  const work = async (): Promise<boolean> => {
    for (;;) {
      const { value: batch } = await batches.next();
      if (!batch) return true;
      for (let delivered = false; !delivered; ) {
        if (abort.signal.aborted) return false;
        const since = round;
        tried = true;
        try {
          await send(batch);
          delivered = true;
        } catch (error) {
          if (abort.signal.aborted) return false;
          const { message, retryable } = error instanceof TransferError ? error : new TransferError(CONNECTION_LOST, true);
          if (retryable && (since < round || (await lost(message)))) continue;
          if (!retryable) refusal ||= message;
          abort.abort();
        }
      }
      onProgress((sent += batch.files.length));
      question?.reply(true);
    }
  };
  const stopped = (await Promise.all(Array.from({ length: PARALLEL }, work))).includes(false);
  return { sent, missing: stopped ? sources.length - sent - (left.refused - early) : 0, tried, stopped: stopped ? refusal : undefined };
}
