/**
 * Portal do Contador — XMLInter (seção 8.8): o caminho dos arquivos até o servidor e o que fica no histórico. Puro, usado
 * dos dois lados.
 *
 * O navegador só separa os XML e os manda em lotes, comprimidos: um pedido tem no máximo ~4,5 MB na Vercel. Quem lê e
 * confere tudo é o servidor.
 */
import type { BaseEntity } from "../types";
import { storable } from "../../lib/text";
import { fileExtension } from "../stored-files";
import { linksOf, type XmlMerge, type XmlTally } from "./office-xml";

const MB = 1024 * 1024;
/** Um XML, aberto. A nota com 990 itens fica em torno de 2 MB; o arquivo de prefeitura com milhares de notas, acima. */
export const XML_MAX_BYTES = 10 * MB;
export const XML_BATCH_BYTES = 3_500_000;
export const XML_BATCH_FILES = 200;
/** Soma dos XML de um lote, abertos. */
export const XML_BATCH_OPEN_BYTES = 16 * MB;

/** Notas que o escritório guarda: padrão e intervalo do que a Intercert ajusta. */
export const XML_NOTES_DEFAULT = 100_000;
export const XML_NOTES_MIN = 1_000;
export const XML_NOTES_MAX = 5_000_000;
/** Conteúdo comprimido por nota do limite: perto do dobro da média (3,7 KB), que inclui produtos e eventos. */
export const XML_NOTE_BYTES = 6 * 1024;
/** Conteúdo comprimido somado de todos os escritórios: ele fica no banco, que é de todos. */
export const XML_TOTAL_BYTES = 1024 * MB;

const MAX_PATH = 200;
/** Caminho comprido perde o começo: quem diz qual é o arquivo é o fim. */
export const shortPath = (path: string): string => storable(path.length > MAX_PATH ? `…${path.slice(1 - MAX_PATH)}` : path);

/** Um XML comprimido (deflate cru), com o nome que a pessoa reconhece. */
export interface PackedXml {
  name: string;
  data: Uint8Array;
}

// Um lote: 4 bytes com o tamanho do índice, o índice em JSON ([nome, bytes] de cada um) e os conteúdos em seguida.

export function packXmls(files: readonly PackedXml[]): Uint8Array<ArrayBuffer> {
  const index = new TextEncoder().encode(JSON.stringify(files.map((f) => [f.name, f.data.length])));
  const out = new Uint8Array(4 + index.length + files.reduce((sum, f) => sum + f.data.length, 0));
  new DataView(out.buffer).setUint32(0, index.length, true);
  out.set(index, 4);
  let at = 4 + index.length;
  for (const { data } of files) {
    out.set(data, at);
    at += data.length;
  }
  return out;
}

/** null = não é um lote inteiro. */
export function unpackXmls(body: Uint8Array): PackedXml[] | null {
  if (body.length < 4) return null;
  const length = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(0, true);
  if (4 + length > body.length) return null;
  let index: unknown;
  try {
    index = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body.subarray(4, 4 + length)));
  } catch {
    return null;
  }
  if (!Array.isArray(index) || index.length > XML_BATCH_FILES) return null;
  let at = 4 + length;
  const files: PackedXml[] = [];
  for (const entry of index as unknown[]) {
    const [name, size] = Array.isArray(entry) ? (entry as unknown[]) : [];
    if (typeof name !== "string" || typeof size !== "number" || !Number.isInteger(size) || size < 0 || at + size > body.length) return null;
    files.push({ name, data: body.subarray(at, at + size) });
    at += size;
  }
  return at === body.length ? files : null;
}

/** O que fazer com o arquivo solto na tela. "outro" (PDF, imagem) fica de fora sem incomodar: vem junto na pasta. */
export function importKind(name: string): "xml" | "zip" | "fechado" | "outro" {
  const extension = fileExtension(name.split("/").at(-1) ?? "");
  if (extension === "xml" || extension === "zip") return extension;
  return ["rar", "7z", "tar", "gz", "tgz"].includes(extension) ? "fechado" : "outro";
}

/** Por que um arquivo "fechado" não entra. */
export const closedReason = (name: string): string => `Arquivo .${fileExtension(name)} não abre aqui. Descompacte e arraste a pasta.`;

// ---------------------------------------------------------------------------
// Histórico
// ---------------------------------------------------------------------------

export interface XmlProblemFile {
  file: string;
  reason: string;
}

/** Um arquivo, ou uma nota dentro dele, que não entrou. */
export interface XmlRefusedFile extends XmlProblemFile {
  /** Formato que ainda não é lido. */
  format?: string;
}

/** O que importações e exportações têm em comum. */
export interface XmlMove extends BaseEntity {
  officeId: string;
  byId: string;
  byName: string;
  finishedAt?: string;
}

/** Id = `<escritório>__<id criado no navegador>`: repetir o envio não duplica. */
export interface XmlImport extends XmlMove {
  type: "importacao";
  /** interrompida: a aba foi fechada no meio, e a varredura diária a encerrou. O que entrou vale. */
  status: "andamento" | "concluida" | "interrompida" | "desfazendo" | "desfeita";
  /** Arquivos XML recebidos. */
  files: number;
  tally: XmlTally;
  /** Notas novas por cliente (até `MAX_LISTED`) e por mês. */
  clients: Record<string, number>;
  months: Record<string, number>;
  refused: number;
  /** Até `MAX_PROBLEMS`. */
  problems: XmlProblemFile[];
  /** Formatos que ainda não são lidos: vão para a Intercert saber o que falta. */
  formats: string[];
  /** Arquivos que não são XML, contados pelo navegador. */
  skipped: number;
  /** Arquivos que a pessoa escolheu e não chegaram, porque a importação parou antes do fim. */
  unsent?: number;
  /** Blocos já gravados de cada lote: o lote reenviado continua de onde parou. */
  blocks: Record<string, number>;
  undone?: { at: string; byName: string; notes: number };
}

const MAX_LISTED = 500;
export const MAX_PROBLEMS = 200;
const MAX_FORMATS = 20;

const addTally = (a: XmlTally, b: XmlTally): XmlTally => Object.fromEntries(Object.entries(a).map(([key, n]) => [key, n + b[key as keyof XmlTally]])) as unknown as XmlTally;

/** Soma ao histórico o que um bloco trouxe. */
export function withBlock(move: XmlImport, block: Pick<XmlMerge, "changes" | "tally"> & { batch: number; index: number; files: number; refused: readonly XmlRefusedFile[] }): XmlImport {
  const clients = { ...move.clients };
  const months = { ...move.months };
  for (const { before, after } of block.changes) {
    if (before || !after || after.kind === "inutilizacao") continue;
    months[after.month] = (months[after.month] ?? 0) + 1;
    for (const { clientId } of linksOf(after)) if (clients[clientId] || Object.keys(clients).length < MAX_LISTED) clients[clientId] = (clients[clientId] ?? 0) + 1;
  }
  return {
    ...move,
    files: move.files + block.files,
    tally: addTally(move.tally, block.tally),
    clients,
    months,
    refused: move.refused + block.refused.length,
    problems: [...move.problems, ...block.refused.map(({ file, reason }) => ({ file, reason }))].slice(0, MAX_PROBLEMS),
    formats: [...new Set([...move.formats, ...block.refused.flatMap((r) => r.format ?? [])])].slice(0, MAX_FORMATS),
    blocks: { ...move.blocks, [block.batch]: block.index + 1 },
  };
}
