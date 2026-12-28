import "server-only";
/** Leitura do arquivo da importação de clientes do escritório: .xlsx (primeira aba com o cabeçalho) ou .csv/.txt. */
import ExcelJS from "exceljs";
import { parseCsv } from "@/lib/csv";
import { MAX_IMPORT_ROWS, readClientTable, type SheetReading } from "@/domain/partners/office-clients";
import { BusinessError } from "../auth/error-classes";
import { MAX_IMPORT_FILE_BYTES, assertSafeXlsx, plainValue } from "../products/import/workbook";

const NO_HEADER = 'Não achei as colunas na planilha. A primeira linha precisa ter "CPF ou CNPJ" e "Nome" (ou "Razão social"). Baixe o modelo se preferir.';
/** Linhas e colunas lidas de cada aba (folga para títulos e linhas em branco). */
const MAX_ROWS = MAX_IMPORT_ROWS + 200;
const MAX_COLS = 60;
const EMPTY_ROW: string[] = [];

/** CSV salvo pelo Excel em português costuma vir em Windows-1252: tenta UTF-8 e cai para ele se houver byte inválido. */
function decodeText(data: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return new TextDecoder("windows-1252").decode(data);
  }
}

async function tablesOf(name: string, data: Buffer): Promise<string[][][]> {
  if (/\.(csv|txt)$/i.test(name)) return [parseCsv(decodeText(data)).slice(0, MAX_ROWS + 1)];
  assertSafeXlsx(data, "a planilha de clientes");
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
      // Só as células que existem. Pedir as outras faz a biblioteca criar uma a uma: a planilha quase vazia, com um valor
      // lá no fim de cada aba, enchia a memória do servidor.
      sheet.eachRow((row, r) => {
        if (r > MAX_ROWS + 1) return;
        const cells: string[] = [];
        row.eachCell((cell, c) => {
          if (c > MAX_COLS) return;
          const v = plainValue(cell.value);
          while (cells.length < c - 1) cells.push("");
          cells.push(v === null ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v));
        });
        // A linha vazia ocupa o lugar dela: a revisão da importação diz o número da linha.
        while (rows.length < r - 1) rows.push(EMPTY_ROW);
        rows.push(cells);
      });
      return rows;
    });
}

export async function readClientsFile(name: string, data: Buffer): Promise<SheetReading> {
  if (!data.length) throw new BusinessError("O arquivo está vazio.");
  if (data.length > MAX_IMPORT_FILE_BYTES) throw new BusinessError("Arquivo grande demais (máximo 1,5 MB).");
  if (!/\.(xlsx|csv|txt)$/i.test(name)) throw new BusinessError("Envie um arquivo .xlsx ou .csv. Se for .xls, abra no Excel e salve como .xlsx.");
  for (const table of await tablesOf(name, data)) {
    const reading = readClientTable(table);
    if (!reading) continue;
    if (!reading.rows.length) throw new BusinessError("A planilha tem o cabeçalho, mas nenhum cliente.");
    if (reading.rows.length > MAX_IMPORT_ROWS) throw new BusinessError(`A planilha tem mais de ${MAX_IMPORT_ROWS} clientes. Divida em arquivos menores.`);
    return reading;
  }
  throw new BusinessError(NO_HEADER);
}
