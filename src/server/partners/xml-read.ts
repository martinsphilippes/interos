/**
 * Portal do Contador — XMLInter (seção 8.8): abre, lê e comprime os XML que chegam. Sem banco: serve à importação e à
 * semente de demonstração.
 *
 * O navegador só separou os arquivos: aqui tudo é conferido de novo, com limite de tamanho já aberto.
 */
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { formatBytes } from "@/domain/stored-files";
import { XmlProblem, decodeXml, readFiscalXml, type XmlDoc } from "@/domain/partners/fiscal-xml";
import type { IncomingXml } from "@/domain/partners/office-xml";
import { XML_MAX_BYTES, type PackedXml, type XmlRefusedFile } from "@/domain/partners/xml-import";
import { clip } from "@/lib/text";

export interface ReadXmlFile {
  items: IncomingXml[];
  refused: XmlRefusedFile[];
  /** Tamanho do arquivo aberto. */
  opened: number;
}

/** Comprime de novo, no nível mais alto: o conteúdo fica anos guardado. */
const pack = (doc: XmlDoc, content: Uint8Array): IncomingXml => {
  const deflated = deflateRawSync(content, { level: 9 });
  return { doc, data: deflated.toString("base64"), size: content.byteLength, bytes: deflated.byteLength, crc: crc32(content) };
};

/**
 * Um arquivo aberto: um documento por item. O XML guardado é o que entrou, byte a byte; só o lote vira um XML por nota. O que
 * der errado fica neste arquivo: um XML estranho não pode parar os outros milhares da mesma importação.
 */
export function readXml(file: string, content: Uint8Array): ReadXmlFile {
  try {
    const { pieces, refused } = readFiscalXml(decodeXml(content));
    return {
      items: pieces.map(({ doc, source }) => pack(doc, source === undefined ? content : Buffer.from(source, "utf8"))),
      refused: refused.map(({ reason, format }) => ({ file, reason, format })),
      opened: content.byteLength,
    };
  } catch (error) {
    const known = error instanceof XmlProblem;
    if (!known) console.error("[xmlinter] um XML não pôde ser lido", error);
    return { items: [], refused: [{ file, reason: known ? error.message : "O arquivo não pôde ser lido." }], opened: content.byteLength };
  }
}

/** Um arquivo do lote, como o navegador o mandou (deflate cru). */
export function openPackedXml({ name, data }: PackedXml): ReadXmlFile {
  const file = clip(name, 200) || "arquivo.xml";
  let content: Uint8Array;
  try {
    content = inflateRawSync(data, { maxOutputLength: XML_MAX_BYTES });
  } catch (error) {
    const tooBig = (error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE";
    return { items: [], refused: [{ file, reason: tooBig ? `Passa de ${formatBytes(XML_MAX_BYTES)}.` : "O arquivo chegou corrompido." }], opened: tooBig ? XML_MAX_BYTES : 0 };
  }
  return readXml(file, content);
}
