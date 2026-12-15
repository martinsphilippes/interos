import "server-only";
/**
 * Leitura do arquivo .xlsx enviado para a importação de produtos: confere o arquivo antes de abrir (tamanho, formato e
 * o conteúdo descompactado de cada parte do zip, contra arquivo-bomba) e devolve só as células que o importador usa,
 * já resolvidas (fórmula = resultado guardado, texto formatado = texto simples).
 */
import { inflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import { BusinessError } from "@/server/auth/error-classes";
import { EQUIPMENT, IMPLEMENTATION, MAP_SHEET, MODULES, PACKAGES, PRODUCTS, columnIndex, type TableLayout } from "./layout";
import type { CellValue, SheetData, WorkbookData } from "./types";

/** Maior arquivo aceito: o modelo preenchido fica perto de 300 KB; folga para planilhas cheias e imagens coladas. */
export const MAX_IMPORT_FILE_BYTES = 1_500_000;
/** Conteúdo descompactado: o modelo tem ~3 MB. Acima disso não é o modelo (ou é um arquivo-bomba). */
const MAX_UNCOMPRESSED_BYTES = 40 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 500;

const ZIP_LOCAL = 0x04034b50;
const ZIP_CENTRAL = 0x02014b50;
const ZIP_END = 0x06054b50;
/** Assinatura dos arquivos OLE: .xls antigo ou .xlsx protegido por senha (criptografado). */
const OLE_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

const NOT_XLSX = "O arquivo não é uma planilha do Excel (.xlsx). Envie o modelo de cadastro de produtos salvo em .xlsx.";
const DAMAGED = "A planilha está corrompida ou incompleta. Abra no Excel, salve de novo em .xlsx e envie outra vez.";

function endOfCentralDirectory(buf: Buffer): number {
  const min = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= min; i--) if (buf.readUInt32LE(i) === ZIP_END) return i;
  return -1;
}

/**
 * Confere a estrutura do zip sem confiar no que ele declara: descompacta cada parte com teto de tamanho (o tamanho
 * declarado) e confere o resultado. Recusa zip64, partes criptografadas e métodos de compressão desconhecidos.
 */
export function assertSafeXlsx(buf: Buffer): void {
  if (buf.length > MAX_IMPORT_FILE_BYTES) throw new BusinessError(`Arquivo grande demais (${(buf.length / 1_000_000).toFixed(1).replace(".", ",")} MB; o máximo é 1,5 MB). Apague imagens e abas extras e tente de novo.`);
  if (buf.length >= 8 && buf.subarray(0, 8).equals(OLE_SIGNATURE)) {
    throw new BusinessError("A planilha está protegida por senha ou no formato antigo (.xls). Salve sem senha, em .xlsx, e envie de novo.");
  }
  if (buf.length < 22 || buf.readUInt32LE(0) !== ZIP_LOCAL) throw new BusinessError(NOT_XLSX);
  const end = endOfCentralDirectory(buf);
  if (end < 0) throw new BusinessError(DAMAGED);
  const entries = buf.readUInt16LE(end + 10);
  const directorySize = buf.readUInt32LE(end + 12);
  const directoryOffset = buf.readUInt32LE(end + 16);
  if (entries === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) throw new BusinessError(NOT_XLSX);
  if (entries === 0 || entries > MAX_ZIP_ENTRIES || directoryOffset + directorySize > end) throw new BusinessError(DAMAGED);

  let pos = directoryOffset;
  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (pos + 46 > end || buf.readUInt32LE(pos) !== ZIP_CENTRAL) throw new BusinessError(DAMAGED);
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const size = buf.readUInt32LE(pos + 24);
    const nameLength = buf.readUInt16LE(pos + 28);
    const extraLength = buf.readUInt16LE(pos + 30);
    const commentLength = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) throw new BusinessError(NOT_XLSX);
    if (flags & 0x1) throw new BusinessError("A planilha está protegida por senha. Salve sem senha e envie de novo.");
    total += size;
    if (total > MAX_UNCOMPRESSED_BYTES) throw new BusinessError("O conteúdo da planilha é grande demais para o modelo de cadastro. Use o modelo de cadastro de produtos, sem abas ou imagens extras.");

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== ZIP_LOCAL) throw new BusinessError(DAMAGED);
    const start = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    if (start + compressedSize > buf.length) throw new BusinessError(DAMAGED);
    const data = buf.subarray(start, start + compressedSize);
    if (method === 0) {
      if (compressedSize !== size) throw new BusinessError(DAMAGED);
    } else if (method === 8) {
      let inflated: Buffer;
      try {
        inflated = inflateRawSync(data, { maxOutputLength: Math.max(size, 1) });
      } catch {
        throw new BusinessError(DAMAGED);
      }
      if (inflated.length !== size) throw new BusinessError(DAMAGED);
    } else {
      throw new BusinessError(NOT_XLSX);
    }
    pos += 46 + nameLength + extraLength + commentLength;
  }
}

// ---------------------------------------------------------------------------
// Células
// ---------------------------------------------------------------------------

/** Até onde ler em cada aba (linhas e colunas do modelo; o resto é ignorado). */
function limitsOf(layout: TableLayout<string>): { rows: number; cols: number } {
  return { rows: layout.lastRow, cols: Math.max(...Object.values(layout.columns).map((c) => columnIndex(c.col) + 1)) };
}

const READ_LIMITS: Record<string, { rows: number; cols: number }> = {
  [PRODUCTS.sheet]: limitsOf(PRODUCTS),
  [EQUIPMENT.sheet]: limitsOf(EQUIPMENT),
  [IMPLEMENTATION.sheet]: limitsOf(IMPLEMENTATION),
  [MODULES.sheet]: limitsOf(MODULES),
  [PACKAGES.sheet]: { rows: PACKAGES.matrixLastRow, cols: Math.max(...PACKAGES.columns.map((c) => columnIndex(c) + 1)) },
  [MAP_SHEET]: { rows: 1, cols: 4 },
};

/** Valor simples da célula: o resultado da fórmula, o texto do texto formatado ou do link; erro (#N/D) = vazio. */
export function plainValue(value: ExcelJS.CellValue | undefined): CellValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) return value.richText.map((part) => part.text ?? "").join("");
    if ("formula" in value || "sharedFormula" in value) return plainValue((value as { result?: ExcelJS.CellValue }).result);
    if ("hyperlink" in value) return plainValue((value as { text?: ExcelJS.CellValue }).text);
    if ("error" in value) return null;
  }
  return null;
}

/** Lê o arquivo (já conferido por assertSafeXlsx) e devolve as abas do modelo. */
export async function readImportWorkbook(buf: Buffer): Promise<WorkbookData> {
  assertSafeXlsx(buf);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buf as unknown as ArrayBuffer);
  } catch (error) {
    console.error("[produtos-importacao] falha ao abrir a planilha", error);
    throw new BusinessError(DAMAGED);
  }
  const sheets: Record<string, SheetData> = {};
  for (const worksheet of workbook.worksheets) {
    const limits = READ_LIMITS[worksheet.name];
    if (!limits) continue;
    const rows: CellValue[][] = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > limits.rows) return;
      const cells: CellValue[] = [];
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        if (colNumber > limits.cols) return;
        // Célula mesclada: só a principal tem valor (as demais repetiriam o valor dela).
        if (cell.type === ExcelJS.ValueType.Merge) return;
        cells[colNumber - 1] = plainValue(cell.value);
      });
      rows[rowNumber - 1] = cells;
    });
    sheets[worksheet.name] = { rows };
  }
  return { sheets, date1904: Boolean(workbook.properties?.date1904) };
}
