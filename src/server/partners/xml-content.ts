import "server-only";
/**
 * Portal do Contador — XMLInter: o conteúdo das notas (seção 8.8), um XML por vez ou a exportação inteira. O conteúdo está
 * no banco, comprimido, e vai para o .zip como está. Quem chama já conferiu quem pode ver.
 */
import { crc32, inflateRawSync } from "node:zlib";
import { COLLECTIONS } from "@/domain/types";
import type { OfficeClient } from "@/domain/partners/office-clients";
import type { XmlContent, XmlFile, XmlNote } from "@/domain/partners/office-xml";
import { exportFiles, exportName, exportRows, type XmlExport, type XmlExportFile } from "@/domain/partners/xml-export";
import { BusinessError } from "../auth/error-classes";
import { getById, getManyByIds } from "../db";
import { storedFileHeaders, streamOf } from "../files/http";
import { zipChunks, zipSize, type ZipEntry } from "../files/zip";
import { exportQueries } from "./xml";
import { XLSX_TYPE, notesSheet } from "./xml-sheet";

const GONE = "O XML desta nota não foi encontrado. Fale com a Intercert.";

function deflatedOf(file: XmlFile | null | undefined, officeId: string): Buffer {
  if (!file || file.officeId !== officeId) throw new BusinessError(GONE);
  return Buffer.from(file.data, "base64");
}

/** O XML como entrou. */
export async function readXmlContent(officeId: string, id: string, { size, crc }: XmlContent): Promise<Buffer> {
  const content = inflateRawSync(deflatedOf(await getById<XmlFile>(COLLECTIONS.partnerXmlFiles, id), officeId), { maxOutputLength: size });
  if (crc32(content) !== crc) throw new BusinessError(GONE);
  return content;
}

/** Conteúdos por ida ao banco, com a leva seguinte já a caminho enquanto a atual é entregue. */
const FILES_PER_READ = 200;

function contentReader(officeId: string, files: readonly XmlExportFile[]): (index: number) => Promise<Buffer> {
  const loads = new Map<number, Promise<Map<string, XmlFile>>>();
  const load = (n: number) => {
    if (n * FILES_PER_READ >= files.length || loads.has(n)) return loads.get(n);
    const read = getManyByIds<XmlFile>(COLLECTIONS.partnerXmlFiles, files.slice(n * FILES_PER_READ, (n + 1) * FILES_PER_READ).map((f) => f.id));
    // A falha aparece quando a leva for esperada; até lá, não é "erro sem tratamento".
    read.catch(() => undefined);
    loads.set(n, read);
    return read;
  };
  return async (index) => {
    const n = Math.floor(index / FILES_PER_READ);
    const found = await load(n)!;
    loads.delete(n - 1);
    load(n + 1);
    return deflatedOf(found.get(files[index].id), officeId);
  };
}

/** O que está na memória sai aos poucos: num pedaço só, o fim do arquivo viria antes de quem baixa receber o começo. */
const PART_BYTES = 64 * 1024;
const partsOf = (content: Buffer): number => Math.ceil(content.byteLength / PART_BYTES);

const inMemory = (path: string, content: Buffer, modifiedAt: string): ZipEntry => ({
  path,
  size: content.byteLength,
  crc32: crc32(content),
  modifiedAt,
  content: async function* () {
    for (let at = 0; at < content.byteLength; at += PART_BYTES) yield content.subarray(at, at + PART_BYTES);
  },
});

/**
 * Avisa `delivered` depois do último pedaço e antes de encerrar: quem recebeu o fim do arquivo já vê o mês exportado. Se o
 * aviso falhar, o arquivo chegou inteiro assim mesmo: o download termina bem, e o mês continua por exportar.
 */
async function* thenDeliver(source: AsyncIterable<Uint8Array>, delivered: () => Promise<void>): AsyncGenerator<Uint8Array> {
  yield* source;
  await delivered().catch((error: unknown) => console.error("[xmlinter] o arquivo foi entregue, mas os meses não foram marcados como exportados", error));
}

/** O arquivo de uma exportação: o .zip com os XML e a planilha, ou só a planilha. */
export async function exportResponse(move: XmlExport, delivered: () => Promise<void>): Promise<Response> {
  const { officeId, layout, cards } = move;
  const clients = new Map([...(await getManyByIds<OfficeClient>(COLLECTIONS.partnerOfficeClients, cards.map((c) => c.clientId)))].filter(([, c]) => c.officeId === officeId));
  const notes = new Map<string, XmlNote>();
  for (const query of exportQueries(officeId, cards)) for (const d of (await query.get()).docs) notes.set(d.id, { ...(d.data() as unknown as XmlNote), id: d.id });
  const rows = exportRows([...notes.values()], move, clients);
  if (!rows.length) throw new BusinessError("As notas desta exportação foram excluídas.");
  const name = exportName(cards, clients);
  const sheet = await notesSheet(rows);
  if (layout === "planilha") {
    const stream = await streamOf(thenDeliver(inMemory("", sheet, move.at).content(), delivered), 1);
    return new Response(stream, { headers: storedFileHeaders({ name: `${name}.xlsx`, mimeType: XLSX_TYPE, size: sheet.byteLength }, true) });
  }
  const files = exportFiles(rows, layout);
  const read = contentReader(officeId, files);
  const entries: ZipEntry[] = [
    inMemory("Notas.xlsx", sheet, move.at),
    ...files.map(({ path, content, at }, index): ZipEntry => ({
      path,
      size: content.size,
      deflated: content.bytes,
      crc32: content.crc,
      modifiedAt: at,
      content: async function* () {
        yield await read(index);
      },
    })),
  ];
  // Só responde depois de abrir o primeiro XML: antes dele vêm o cabeçalho e os pedaços da planilha, e o cabeçalho dele.
  return new Response(await streamOf(thenDeliver(zipChunks(entries), delivered), 1 + partsOf(sheet) + 2), { headers: storedFileHeaders({ name: `${name}.zip`, mimeType: "application/zip", size: zipSize(entries) }, true) });
}
