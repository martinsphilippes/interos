/** Leitura de .zip no navegador (src/lib/zip-read.ts), com arquivos feitos pelo gerador do servidor e adulterados aqui. */
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ZipProblem, deflate, inflate, readZip } from "@/lib/zip-read";
import { zipChunks, type ZipEntry } from "@/server/files/zip";

const stored = (path: string, text: string): ZipEntry => {
  const content = Buffer.from(text);
  return {
    path,
    size: content.length,
    crc32: crc32(content),
    modifiedAt: "2026-12-28T12:00:00.000Z",
    async *content() {
      yield content;
    },
  };
};
const packed = (path: string, text: string): ZipEntry => {
  const data = deflateRawSync(Buffer.from(text), { level: 9 });
  return {
    ...stored(path, text),
    deflated: data.length,
    async *content() {
      yield data;
    },
  };
};
async function build(entries: readonly ZipEntry[]): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of zipChunks(entries)) chunks.push(chunk);
  return Buffer.concat(chunks);
}
const blob = (bytes: Buffer) => new Blob([new Uint8Array(bytes)]);
const open = async (zip: Buffer) => {
  const { items, refused } = await readZip(blob(zip));
  const files: [string, string][] = [];
  for (const item of items) files.push([item.name, inflateRawSync(await item.deflated()).toString()]);
  return { files, refused };
};
/** Onde começa o registro de cada arquivo no índice. */
function indexOf(zip: Buffer): number[] {
  const at: number[] = [];
  for (let next = zip.readUInt32LE(zip.length - 6); at.length < zip.readUInt16LE(zip.length - 12); next += 46 + zip.readUInt16LE(next + 28)) at.push(next);
  return at;
}

const NOTES: [string, string][] = [
  ["Novembro/São José/nota 1.xml", "<nfeProc>".repeat(50)],
  ["nota 2.xml", "<a/>"],
];

describe("abrir .zip", () => {
  it("lê arquivos comprimidos e sem compressão, na ordem em que estão", async () => {
    const zip = await build([packed(...NOTES[0]), stored(...NOTES[1])]);
    expect(await open(zip)).toEqual({ files: NOTES, refused: [] });
    expect((await readZip(blob(zip))).items.map((i) => i.size)).toEqual([450, 4]);
  });

  it("ignora pastas e o que o macOS acrescenta", async () => {
    const zip = await build([stored("pasta/", ""), stored("__MACOSX/pasta/._a.xml", "x"), stored("pasta/._a.xml", "x"), stored("pasta/a.xml", "<a/>")]);
    expect((await open(zip)).files).toEqual([["pasta/a.xml", "<a/>"]]);
  });

  it("diz qual arquivo tem senha ou uma compressão que não abre, e lê os outros", async () => {
    const zip = await build([packed("a.xml", "<a/>"), packed("b.xml", "<b/>"), packed("c.xml", "<c/>")]);
    const [first, second] = indexOf(zip);
    zip.writeUInt16LE(zip.readUInt16LE(first + 8) | 1, first + 8);
    zip.writeUInt16LE(9, second + 10);
    const { files, refused } = await open(zip);
    expect(files).toEqual([["c.xml", "<c/>"]]);
    expect(refused).toMatchObject([
      { name: "a.xml", reason: expect.stringContaining("senha") },
      { name: "b.xml", reason: expect.stringContaining("formato") },
    ]);
  });

  it("abre com comentário no fim e com um programa na frente", async () => {
    const zip = await build(NOTES.map(([name, text]) => packed(name, text)));
    const comment = Buffer.from("gerado pelo emissor PK\u0005\u0006");
    zip.writeUInt16LE(comment.length, zip.length - 2);
    expect((await open(Buffer.concat([Buffer.from("MZ programa que se abre sozinho"), zip, comment]))).files).toEqual(NOTES);
  });

  it("abre ZIP64", async () => {
    const zip = await build([packed(...NOTES[1])]);
    const [entry] = indexOf(zip);
    const end = zip.length - 22;
    // O registro do arquivo passa a dizer os tamanhos e a posição no campo extra; o final, no registro de 64 bits.
    const extra = Buffer.alloc(28);
    extra.writeUInt16LE(1, 0);
    extra.writeUInt16LE(24, 2);
    extra.writeBigUInt64LE(BigInt(zip.readUInt32LE(entry + 24)), 4);
    extra.writeBigUInt64LE(BigInt(zip.readUInt32LE(entry + 20)), 12);
    extra.writeBigUInt64LE(BigInt(zip.readUInt32LE(entry + 42)), 20);
    const index = Buffer.concat([zip.subarray(entry, end), extra]);
    index.writeUInt16LE(extra.length, 30);
    for (const field of [20, 24, 42]) index.writeUInt32LE(0xffffffff, field);
    const record = Buffer.alloc(56);
    record.writeUInt32LE(0x06064b50, 0);
    record.writeBigUInt64LE(BigInt(1), 32);
    record.writeBigUInt64LE(BigInt(index.length), 40);
    record.writeBigUInt64LE(BigInt(entry), 48);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(entry + index.length), 8);
    const last = Buffer.from(zip.subarray(end));
    const parts = [zip.subarray(0, entry), index, record, locator, last];
    // Há quem repita os valores de 32 bits no fim, e quem mande procurar os de 64.
    expect(await open(Buffer.concat(parts))).toEqual({ files: [NOTES[1]], refused: [] });
    last.writeUInt16LE(0xffff, 10);
    last.writeUInt32LE(0xffffffff, 12);
    last.writeUInt32LE(0xffffffff, 16);
    expect(await open(Buffer.concat(parts))).toEqual({ files: [NOTES[1]], refused: [] });
    expect(await open(Buffer.concat([Buffer.from("MZ"), ...parts]))).toEqual({ files: [NOTES[1]], refused: [] });
  });

  it("entende os acentos gravados pelo Windows", async () => {
    const zip = await build([packed("S?o Jos?.xml", "<a/>")]);
    const [entry] = indexOf(zip);
    zip[entry + 46 + 1] = 0xc6;
    zip[entry + 46 + 7] = 0x82;
    expect((await open(zip)).files[0][0]).toBe("São José.xml");
  });

  it("recusa o que não é .zip ou está cortado", async () => {
    const zip = await build(NOTES.map(([name, text]) => packed(name, text)));
    for (const broken of [Buffer.from("não é um zip"), Buffer.alloc(0), zip.subarray(0, zip.length - 30), zip.subarray(40)]) await expect(open(broken)).rejects.toBeInstanceOf(ZipProblem);
  });

  it("lê do meio do arquivo sem depender da ordem", async () => {
    const big = Array.from({ length: 30 }, (_, i): [string, string] => [`${i}.xml`, `${i}`.repeat(300_000)]);
    const { items } = await readZip(blob(await build(big.map(([name, text]) => stored(name, text)))));
    const contents = await Promise.all([...items].reverse().map(async (item) => inflateRawSync(await item.deflated()).toString()));
    expect(contents.reverse()).toEqual(big.map(([, text]) => text));
  });
});

describe("comprimir e abrir", () => {
  it("volta igual, e para no limite", async () => {
    const text = "nota ".repeat(10_000);
    const bytes = await deflate(new Blob([text]));
    expect(bytes.length).toBeLessThan(1000);
    expect(await (await inflate(bytes, 50_000)).text()).toBe(text);
    await expect(inflate(bytes, 49_999)).rejects.toThrow("Grande demais");
    await expect(inflate(bytes.slice(10), 1e6)).rejects.toBeInstanceOf(ZipProblem);
  });
});
