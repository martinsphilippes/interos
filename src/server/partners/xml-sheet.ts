import "server-only";
/**
 * Portal do Contador — XMLInter: a planilha das notas (seção 8.8), em Excel. Em CSV, a chave de acesso de 44 números viraria
 * notação científica ao abrir. Escrita linha a linha: 20 mil notas não ficam montadas na memória.
 */
import { PassThrough } from "node:stream";
import ExcelJS from "exceljs";
import { sheetColumns, type XmlColumn, type XmlRow } from "@/domain/partners/xml-export";

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const FORMATS: Record<NonNullable<XmlColumn["format"]>, string> = { valor: "#,##0.00", data: "dd/mm/yyyy", numero: "0" };

function cell({ format, value }: XmlColumn, row: XmlRow): ExcelJS.CellValue {
  const v = value(row);
  if (v === undefined || v === "") return null;
  // O Excel não tem fuso: meia-noite em UTC mostra o dia certo.
  return format === "data" ? new Date(`${v}T00:00:00Z`) : v;
}

export async function notesSheet(rows: readonly XmlRow[]): Promise<Buffer> {
  const out = new PassThrough();
  const parts: Buffer[] = [];
  out.on("data", (part: Buffer) => parts.push(part));
  const book = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true, useSharedStrings: false });
  const sheet = book.addWorksheet("Notas", { views: [{ state: "frozen", ySplit: 1 }] });
  const columns = sheetColumns(rows);
  sheet.columns = columns.map(({ header, width, format }) => ({ header, width, style: format ? { numFmt: FORMATS[format] } : {} }));
  sheet.getRow(1).font = { bold: true };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  for (const row of rows) sheet.addRow(columns.map((column) => cell(column, row))).commit();
  sheet.commit();
  await book.commit();
  return Buffer.concat(parts);
}
