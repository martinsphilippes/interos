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
const EMPTY_ROW: string[] = [];

/** CSV salvo pelo Excel em português costuma vir em Windows-1252: tenta UTF-8 e cai para ele se houver byte inválido. */
export function decodeText(data: Buffer): string {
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

export interface SheetText {
  /** O .csv é uma aba só, sem nome. */
  title: string;
  rows: string[][];
  /** Tem conteúdo além do que foi lido. */
  cut: boolean;
}

/** Abas visíveis, com o nome. */
export async function sheetsOf(name: string, data: Buffer): Promise<SheetText[]> {
  if (/\.(csv|txt)$/i.test(name)) {
    const rows = parseCsv(decodeText(data));
    return [{ title: "", rows: rows.slice(0, MAX_ROWS + 1), cut: rows.length > MAX_ROWS + 1 }];
  }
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
      let cut = false;
      // Só as células que existem. Pedir as outras faz a biblioteca criar uma a uma: a planilha quase vazia, com um valor
      // lá no fim de cada aba, enchia a memória do servidor.
      sheet.eachRow((row, r) => {
        if (r > MAX_ROWS + 1) return void (cut = true);
        const cells: string[] = [];
        row.eachCell((cell, c) => {
          if (c > MAX_COLS) return void (cut = true);
          while (cells.length < c - 1) cells.push("");
          cells.push(cellText(plainValue(cell.value)));
        });
        // A linha vazia ocupa o lugar dela: a revisão da importação diz o número da linha.
        while (rows.length < r - 1) rows.push(EMPTY_ROW);
        rows.push(cells);
      });
      return { title: sheet.name, rows, cut };
    });
}

/** O que `read` achou na primeira aba que ele reconhece; null = nenhuma. */
export async function readSheet<T>(name: string, data: Buffer, read: (table: string[][]) => T | null): Promise<T | null> {
  if (!data.length) throw new BusinessError("O arquivo está vazio.");
  if (data.length > MAX_IMPORT_FILE_BYTES) throw new BusinessError("Arquivo grande demais (máximo 1,5 MB).");
  if (!/\.(xlsx|csv|txt)$/i.test(name)) throw new BusinessError("Envie um arquivo .xlsx ou .csv. Se for .xls, abra no Excel e salve como .xlsx.");
  for (const { rows } of await sheetsOf(name, data)) {
    const reading = read(rows);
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
