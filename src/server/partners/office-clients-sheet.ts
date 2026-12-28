import "server-only";
/** Leitura das planilhas que o escritório envia (clientes e honorários): .xlsx (primeira aba reconhecida) ou .csv/.txt. */
import ExcelJS from "exceljs";
import { parseCsv } from "@/lib/csv";
import { MAX_IMPORT_ROWS, MAX_OFFICE_CLIENTS, readClientTable, type SheetReading } from "@/domain/partners/office-clients";
import { BusinessError } from "../auth/error-classes";
import { MAX_IMPORT_FILE_BYTES, assertSafeXlsx, plainValue } from "../products/import/workbook";

const NO_HEADER = 'A planilha não tem as colunas esperadas. A primeira linha precisa ter "CPF ou CNPJ" e "Nome" (ou "Razão social"). Baixe o modelo se preferir.';
/** Linhas e colunas lidas de cada aba (folga para títulos e linhas em branco). */
const MAX_ROWS = MAX_OFFICE_CLIENTS + 200;
const MAX_COLS = 60;

/** CSV salvo pelo Excel em português costuma vir em Windows-1252: tenta UTF-8 e cai para ele se houver byte inválido. */
function decodeText(data: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return new TextDecoder("windows-1252").decode(data);
  }
}

/** A célula como a pessoa a digitaria. O número com decimais leva vírgula: 397.556 com ponto seria lido como milhar. */
function cellText(v: ReturnType<typeof plainValue>): string {
  if (v === null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  // 15 algarismos, como o Excel: sem o resto da conta (0.1 + 0.2).
  return typeof v === "number" && !Number.isInteger(v) ? String(Number(v.toPrecision(15))).replace(".", ",") : String(v);
}

async function tablesOf(name: string, data: Buffer): Promise<string[][][]> {
  if (/\.(csv|txt)$/i.test(name)) return [parseCsv(decodeText(data)).slice(0, MAX_ROWS + 1)];
  assertSafeXlsx(data, "a planilha");
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    throw new BusinessError("A planilha está corrompida ou incompleta. Abra no Excel, salve de novo em .xlsx e envie outra vez.");
  }
  return book.worksheets
    .filter((w) => w.state === "visible")
    .map((sheet) => {
      const rows: string[][] = [];
      // A biblioteca reconta a planilha inteira a cada `columnCount`: dentro do laço, 5.000 linhas levavam um minuto.
      const [height, width] = [Math.min(sheet.rowCount, MAX_ROWS + 1), Math.min(sheet.columnCount, MAX_COLS)];
      for (let r = 1; r <= height; r++) {
        const row = sheet.getRow(r);
        const cells: string[] = [];
        for (let c = 1; c <= width; c++) cells.push(cellText(plainValue(row.getCell(c).value)));
        rows.push(cells);
      }
      return rows;
    });
}

/** O que `read` achou na primeira aba que ele reconhece; null = nenhuma. */
export async function readSheet<T>(name: string, data: Buffer, read: (table: string[][]) => T | null): Promise<T | null> {
  if (!data.length) throw new BusinessError("O arquivo está vazio.");
  if (data.length > MAX_IMPORT_FILE_BYTES) throw new BusinessError("Arquivo grande demais (máximo 1,5 MB).");
  if (!/\.(xlsx|csv|txt)$/i.test(name)) throw new BusinessError("Envie um arquivo .xlsx ou .csv. Se for .xls, abra no Excel e salve como .xlsx.");
  for (const table of await tablesOf(name, data)) {
    const reading = read(table);
    if (reading) return reading;
  }
  return null;
}

export async function readClientsFile(name: string, data: Buffer): Promise<SheetReading> {
  const reading = await readSheet(name, data, readClientTable);
  if (!reading) throw new BusinessError(NO_HEADER);
  if (!reading.rows.length) throw new BusinessError("A planilha tem o cabeçalho, mas nenhum cliente.");
  if (reading.rows.length > MAX_IMPORT_ROWS) throw new BusinessError(`A planilha tem mais de ${MAX_IMPORT_ROWS} clientes. Divida em arquivos menores.`);
  return reading;
}
