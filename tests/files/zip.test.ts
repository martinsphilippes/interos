/**
 * Arquivo .zip gerado enquanto é baixado (src/server/files/zip.ts), relido por um leitor próprio do teste a partir do
 * índice, como os programas fazem: posições, tamanhos, CRC, nomes em UTF-8 e data.
 */
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readZip } from "@/lib/zip-read";
import { zipChunks, zipSize, type ZipEntry } from "@/server/files/zip";

const entry = (path: string, parts: readonly string[], modifiedAt = "2026-12-28T02:30:10.000Z"): ZipEntry => {
  const content = Buffer.from(parts.join(""));
  return {
    path,
    size: content.length,
    crc32: crc32(content),
    modifiedAt,
    async *content() {
      for (const p of parts) yield Buffer.from(p);
    },
  };
};
async function build(entries: readonly ZipEntry[]): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of zipChunks(entries)) chunks.push(chunk);
  return Buffer.concat(chunks);
}
/** Do fim para o começo: registro final → índice → cabeçalho e conteúdo de cada arquivo. */
function read(zip: Buffer) {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  expect(at + zip.readUInt32LE(end + 12)).toBe(end);
  return Array.from({ length: count }, () => {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const [flags, method, time, date, crc, packed, size, nameLength, offset] = [zip.readUInt16LE(at + 8), zip.readUInt16LE(at + 10), zip.readUInt16LE(at + 12), zip.readUInt16LE(at + 14), zip.readUInt32LE(at + 16), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28), zip.readUInt32LE(at + 42)];
    const path = zip.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength;
    // O cabeçalho do arquivo repete o índice, e o conteúdo vem logo depois do nome.
    expect(zip.readUInt32LE(offset)).toBe(0x04034b50);
    expect(zip.subarray(offset + 4, offset + 30).equals(zip.subarray(at - nameLength - 46 + 6, at - nameLength - 46 + 32))).toBe(true);
    expect(zip.toString("utf8", offset + 30, offset + 30 + nameLength)).toBe(path);
    const content = zip.subarray(offset + 30 + nameLength, offset + 30 + nameLength + size);
    expect([flags & 0x0800, method, packed, crc32(content)]).toEqual([0x0800, 0, size, crc]);
    const two = (v: number) => String(v).padStart(2, "0");
    return { path, text: content.toString(), date: `${1980 + (date >> 9)}-${two((date >> 5) & 15)}-${two(date & 31)} ${two(time >> 11)}:${two((time >> 5) & 63)}` };
  });
}

describe("arquivo .zip", () => {
  it("guarda cada arquivo inteiro, com pasta, acento e a data de Brasília; o tamanho é o anunciado", async () => {
    const entries = [entry("Padaria São João/Fiscal/Guia ção.pdf", ["parte 1, ", "parte 2"]), entry("Do escritório/Geral/vazio.txt", []), entry("nota.xml", ["<a/>"], "2027-01-02T15:00:00.000Z")];
    const zip = await build(entries);
    expect(zip.length).toBe(zipSize(entries));
    expect(read(zip)).toEqual([
      { path: "Padaria São João/Fiscal/Guia ção.pdf", text: "parte 1, parte 2", date: "2026-12-27 23:30" },
      { path: "Do escritório/Geral/vazio.txt", text: "", date: "2026-12-27 23:30" },
      { path: "nota.xml", text: "<a/>", date: "2027-01-02 12:00" },
    ]);
  });
  it("entrega como está o conteúdo que já vem comprimido", async () => {
    const text = "<nfeProc/>".repeat(100);
    const deflated = deflateRawSync(text, { level: 9 });
    const entries: ZipEntry[] = [
      { ...entry("nota.xml", [text]), deflated: deflated.length, async *content() { yield deflated; } },
      entry("depois.txt", ["fim"]),
    ];
    const zip = await build(entries);
    expect(zip.length).toBe(zipSize(entries));
    const { items } = await readZip(new Blob([new Uint8Array(zip)]));
    expect(items.map((i) => [i.name, i.size])).toEqual([["nota.xml", 1000], ["depois.txt", 3]]);
    expect(inflateRawSync(await items[0].deflated()).toString()).toBe(text);
  });
  it("sem arquivos, é um .zip vazio válido", async () => {
    const zip = await build([]);
    expect(zip.length).toBe(zipSize([]));
    expect(read(zip)).toEqual([]);
  });
  it("conteúdo menor que o anunciado interrompe o download em vez de entregar um .zip quebrado", async () => {
    await expect(build([{ ...entry("a.txt", ["abc"]), size: 4 }])).rejects.toThrow("mudou de tamanho");
  });
});
