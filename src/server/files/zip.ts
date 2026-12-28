import "server-only";
/**
 * Arquivo .zip gerado enquanto é baixado, sem compressão (PDF e imagem já são comprimidos): a memória usada é a de uma
 * parte por vez, e o tamanho total é conhecido antes de começar (o navegador mostra o progresso).
 *
 * Formato ZIP básico (APPNOTE 6.3.x da PKWARE), com nomes em UTF-8. Sem ZIP64: até 4 GB e 65 mil arquivos, muito acima
 * do que o DriveInter deixa baixar de uma vez.
 */
export interface ZipEntry {
  /** Caminho dentro do .zip, com "/" entre as pastas. */
  path: string;
  size: number;
  crc32: number;
  modifiedAt: string;
  content: () => AsyncIterable<Uint8Array>;
}

const LOCAL_HEADER = 30;
const CENTRAL_HEADER = 46;
const END_RECORD = 22;
const VERSION = 20;
/** Nomes em UTF-8. */
const UTF8_FLAG = 0x0800;

const encoder = new TextEncoder();

export const zipSize = (entries: readonly Pick<ZipEntry, "path" | "size">[]): number => entries.reduce((sum, e) => sum + LOCAL_HEADER + CENTRAL_HEADER + 2 * encoder.encode(e.path).length + e.size, END_RECORD);

/** Data e hora do formato MS-DOS, no horário de Brasília (o .zip não guarda fuso). */
function dosDateTime(iso: string): { date: number; time: number } {
  const d = new Date(Date.parse(iso) - 3 * 3_600_000);
  const year = Math.max(1980, d.getUTCFullYear());
  return { date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(), time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1) };
}

/** Campos comuns ao cabeçalho do arquivo e ao índice, da versão ao tamanho do nome. */
function commonFields(entry: ZipEntry, nameLength: number): Buffer {
  const { date, time } = dosDateTime(entry.modifiedAt);
  const b = Buffer.alloc(26);
  b.writeUInt16LE(VERSION, 0);
  b.writeUInt16LE(UTF8_FLAG, 2);
  b.writeUInt16LE(0, 4); // sem compressão
  b.writeUInt16LE(time, 6);
  b.writeUInt16LE(date, 8);
  b.writeUInt32LE(entry.crc32 >>> 0, 10);
  b.writeUInt32LE(entry.size, 14);
  b.writeUInt32LE(entry.size, 18);
  b.writeUInt16LE(nameLength, 22);
  return b;
}

export async function* zipChunks(entries: readonly ZipEntry[]): AsyncGenerator<Uint8Array> {
  const index: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.path);
    const common = commonFields(entry, name.length);
    const signature = Buffer.alloc(4);
    signature.writeUInt32LE(0x04034b50);
    yield Buffer.concat([signature, common, name]);

    const head = Buffer.alloc(6);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(VERSION, 4);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    // O índice repete os campos até o tamanho do nome e do extra; depois vêm comentário, disco, atributos e a posição.
    index.push(Buffer.concat([head, common, tail, name]));
    offset += LOCAL_HEADER + name.length + entry.size;

    let sent = 0;
    for await (const chunk of entry.content()) {
      sent += chunk.byteLength;
      yield chunk;
    }
    if (sent !== entry.size) throw new Error(`"${entry.path}" mudou de tamanho durante o download`);
  }
  const central = Buffer.concat(index);
  const end = Buffer.alloc(END_RECORD);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  yield central;
  yield end;
}
