/**
 * Lê um .zip no navegador, sem dependências. O índice fica no fim do arquivo: lendo só ele, um .zip de 1 GB abre na hora,
 * e cada conteúdo é buscado quando chega a vez. O conteúdo sai como está guardado (deflate): quem recebe é que abre.
 *
 * Formato: APPNOTE da PKWARE, com ZIP64. Senha e compressões fora do comum são recusadas arquivo a arquivo.
 */

/** O .zip não abre; a mensagem vai para a tela. */
export class ZipProblem extends Error {}

export interface ZipItem {
  /** Com as pastas. */
  name: string;
  /** Tamanho aberto. */
  size: number;
  /** Conteúdo comprimido (deflate cru). */
  deflated: () => Promise<Uint8Array<ArrayBuffer>>;
}

export interface ZipListing {
  /** Na ordem em que estão no arquivo: ler nesta ordem evita voltar atrás. */
  items: ZipItem[];
  refused: { name: string; reason: string }[];
}

const END_SIGNATURE = 0x06054b50;
const LOCATOR_SIGNATURE = 0x07064b50;
const END64_SIGNATURE = 0x06064b50;
const ENTRY_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const END_BYTES = 22;
const END64_BYTES = 56;
const LOCATOR_BYTES = 20;
const MAX_COMMENT = 0xffff;
const LOCAL_BYTES = 30;
/** Lidos de uma vez, mesmo que se peça menos: milhares de arquivos pequenos viram poucas leituras. */
const WINDOW_BYTES = 4 * 1024 * 1024;

const BROKEN = "O .zip está incompleto ou corrompido. Peça de novo a quem mandou.";

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Leitura por posição, guardando o último trecho lido. */
function readerOf(file: Blob): (at: number, length: number) => Promise<Uint8Array<ArrayBuffer>> {
  let start = 0;
  let cached = new Uint8Array(0);
  return async (at, length) => {
    if (at < start || at + length > start + cached.length) {
      const bytes = new Uint8Array(await file.slice(at, at + Math.max(length, WINDOW_BYTES)).arrayBuffer());
      [start, cached] = [at, bytes];
      if (bytes.length < length) throw new ZipProblem(BROKEN);
      return bytes.subarray(0, length);
    }
    return cached.subarray(at - start, at - start + length);
  };
}

/** Passa pelo compressor do navegador. Acima de `limit`, para: um .zip pequeno pode abrir em gigabytes. */
async function through(bytes: Uint8Array<ArrayBuffer> | Blob, stream: CompressionStream | DecompressionStream, limit = Infinity): Promise<Blob> {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(parts);
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new ZipProblem("Grande demais para abrir aqui. Descompacte e arraste a pasta.");
    }
    parts.push(value);
  }
}

export const deflate = async (content: Uint8Array<ArrayBuffer> | Blob): Promise<Uint8Array<ArrayBuffer>> => new Uint8Array(await (await through(content, new CompressionStream("deflate-raw"))).arrayBuffer());

/** Abre o que `deflated` devolveu, até `limit` bytes. */
export async function inflate(bytes: Uint8Array<ArrayBuffer>, limit: number): Promise<Blob> {
  try {
    return await through(bytes, new DecompressionStream("deflate-raw"), limit);
  } catch (error) {
    throw error instanceof ZipProblem ? error : new ZipProblem(BROKEN);
  }
}

/** O Windows grava os nomes em CP850: as letras do português que mudam. O resto vira "_". */
const CP850: Record<number, string> = {
  ...{ 0x80: "Ç", 0x82: "é", 0x83: "â", 0x85: "à", 0x87: "ç", 0x88: "ê", 0x90: "É", 0x93: "ô", 0xa0: "á", 0xa1: "í", 0xa2: "ó", 0xa3: "ú", 0xa6: "ª", 0xa7: "º" },
  ...{ 0xb5: "Á", 0xb6: "Â", 0xb7: "À", 0xc6: "ã", 0xc7: "Ã", 0xd2: "Ê", 0xd6: "Í", 0xe0: "Ó", 0xe2: "Ô", 0xe4: "õ", 0xe5: "Õ", 0xe9: "Ú" },
};

function nameOf(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return Array.from(bytes, (b) => (b < 0x80 ? String.fromCharCode(b) : (CP850[b] ?? "_"))).join("");
  }
}

interface Directory {
  entries: number;
  size: number;
  offset: number;
  /** O índice termina aqui. */
  end: number;
}

async function findDirectory(file: Blob): Promise<Directory> {
  const from = Math.max(0, file.size - LOCATOR_BYTES - END_BYTES - MAX_COMMENT);
  const tail = new Uint8Array(await file.slice(from).arrayBuffer());
  const view = viewOf(tail);
  let at = tail.length - END_BYTES;
  while (at >= 0 && view.getUint32(at, true) !== END_SIGNATURE) at--;
  if (at < 0) throw new ZipProblem(BROKEN);
  const locator = at - LOCATOR_BYTES;
  if (locator < 0 || view.getUint32(locator, true) !== LOCATOR_SIGNATURE) return { entries: view.getUint16(at + 10, true), size: view.getUint32(at + 12, true), offset: view.getUint32(at + 16, true), end: from + at };
  // Há programa que grava os registros de 64 bits mesmo num .zip pequeno, entre o índice e o fim.
  for (const position of [from + locator - END64_BYTES, Number(view.getBigUint64(locator + 8, true))]) {
    const record = viewOf(new Uint8Array(await file.slice(Math.max(0, position), position + END64_BYTES).arrayBuffer()));
    if (record.byteLength === END64_BYTES && record.getUint32(0, true) === END64_SIGNATURE)
      return { entries: Number(record.getBigUint64(32, true)), size: Number(record.getBigUint64(40, true)), offset: Number(record.getBigUint64(48, true)), end: position };
  }
  throw new ZipProblem(BROKEN);
}

/** Tamanhos e posição que não cabem em 32 bits vêm no campo extra, nesta ordem, só os que faltam. */
function zip64Of(extra: Uint8Array, values: { size: number; packed: number; offset: number }): typeof values {
  const view = viewOf(extra);
  const out = { ...values };
  for (let at = 0; at + 4 <= extra.length; at += 4 + view.getUint16(at + 2, true)) {
    if (view.getUint16(at, true) !== 1) continue;
    const end = Math.min(extra.length, at + 4 + view.getUint16(at + 2, true));
    let next = at + 4;
    for (const field of ["size", "packed", "offset"] as const) {
      if (out[field] !== 0xffffffff || next + 8 > end) continue;
      out[field] = Number(view.getBigUint64(next, true));
      next += 8;
    }
  }
  return out;
}

/** O que o macOS acrescenta: num .zip, e na pasta de quem o descompactou. */
export const isMacExtra = (path: string): boolean => /(^|\/)(__MACOSX\/|\._)/.test(path);

const REASONS = {
  password: "Está com senha. Descompacte e arraste a pasta.",
  method: "Foi compactado num formato que o navegador não abre. Descompacte e arraste a pasta.",
};

/** Arquivos do .zip, sem as pastas e sem o que o macOS acrescenta. */
export async function readZip(file: Blob): Promise<ZipListing> {
  const directory = await findDirectory(file);
  const start = directory.end - directory.size;
  if (start < 0) throw new ZipProblem(BROKEN);
  // Há quem ponha algo antes do .zip (o que se abre sozinho no Windows): as posições contam a partir de onde ele começa.
  const shift = start - directory.offset;
  const index = new Uint8Array(await file.slice(start, directory.end).arrayBuffer());
  const view = viewOf(index);
  const read = readerOf(file);
  const found: (ZipItem & { at: number })[] = [];
  const refused: ZipListing["refused"] = [];
  let at = 0;
  for (let n = 0; n < directory.entries; n++) {
    if (at + 46 > index.length || view.getUint32(at, true) !== ENTRY_SIGNATURE) throw new ZipProblem(BROKEN);
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const [nameLength, extraLength, commentLength] = [28, 30, 32].map((field) => view.getUint16(at + field, true));
    const name = nameOf(index.subarray(at + 46, at + 46 + nameLength)).replaceAll("\\", "/");
    const { size, packed, offset } = zip64Of(index.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength), {
      size: view.getUint32(at + 24, true),
      packed: view.getUint32(at + 20, true),
      offset: view.getUint32(at + 42, true),
    });
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith("/") || isMacExtra(name)) continue;
    if (flags & 1) refused.push({ name, reason: REASONS.password });
    else if (method !== 0 && method !== 8) refused.push({ name, reason: REASONS.method });
    else {
      const local = offset + shift;
      const content = async () => {
        const head = viewOf(await read(local, LOCAL_BYTES));
        if (head.getUint32(0, true) !== LOCAL_SIGNATURE) throw new ZipProblem(BROKEN);
        const bytes = await read(local + LOCAL_BYTES + head.getUint16(26, true) + head.getUint16(28, true), packed);
        // Cópia: o trecho lido é trocado pelo seguinte.
        return bytes.slice();
      };
      found.push({ name, size, at: local, deflated: method === 8 ? content : async () => deflate(await content()) });
    }
  }
  return { items: found.sort((a, b) => a.at - b.at).map(({ name, size, deflated }) => ({ name, size, deflated })), refused };
}
