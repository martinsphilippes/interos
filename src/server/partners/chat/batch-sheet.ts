import "server-only";
/** Portal do Contador — ConnectInter: a planilha de um envio em lote (seção 8.9), em Excel: quem recebeu, quem leu e o que não foi. */
import { PassThrough } from "node:stream";
import ExcelJS from "exceljs";
import { BATCH_ITEM_LABELS, type BatchItemState } from "@/domain/partners/office-chat-batch";
import { toZonedDate } from "@/lib/format";

export interface BatchSheetLine {
  clientName: string;
  contactName: string;
  phone?: string;
  title: string;
  fileName?: string;
  state: BatchItemState;
  error?: string;
  sentAt?: string;
  deliveredAt?: string;
  readAt?: string;
}

const COLUMNS: readonly { header: string; width: number; value: (l: BatchSheetLine) => string | undefined; at?: true }[] = [
  { header: "Cliente", width: 38, value: (l) => l.clientName },
  { header: "Contato", width: 28, value: (l) => l.contactName },
  { header: "Telefone", width: 20, value: (l) => l.phone },
  { header: "Documento ou aviso", width: 44, value: (l) => l.title },
  { header: "Arquivo", width: 40, value: (l) => l.fileName },
  { header: "Situação", width: 18, value: (l) => BATCH_ITEM_LABELS[l.state] },
  { header: "Motivo", width: 50, value: (l) => l.error },
  { header: "Enviada", width: 17, value: (l) => l.sentAt, at: true },
  { header: "Entregue", width: 17, value: (l) => l.deliveredAt, at: true },
  { header: "Lida", width: 17, value: (l) => l.readAt, at: true },
];

/** O Excel não tem fuso: a hora de São Paulo vai como se fosse UTC, e é ela que aparece. */
function localTime(iso: string): Date {
  const z = toZonedDate(new Date(iso));
  return new Date(Date.UTC(z.getFullYear(), z.getMonth(), z.getDate(), z.getHours(), z.getMinutes(), z.getSeconds()));
}

export async function batchSheet(lines: readonly BatchSheetLine[]): Promise<Buffer> {
  const out = new PassThrough();
  const parts: Buffer[] = [];
  out.on("data", (part: Buffer) => parts.push(part));
  const book = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true, useSharedStrings: false });
  const sheet = book.addWorksheet("Envio", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = COLUMNS.map(({ header, width, at }) => ({ header, width, style: at ? { numFmt: "dd/mm/yyyy hh:mm" } : {} }));
  sheet.getRow(1).font = { bold: true };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLUMNS.length } };
  for (const line of lines) {
    const row = COLUMNS.map(({ value, at }) => {
      const v = value(line);
      return v ? (at ? localTime(v) : v) : null;
    });
    sheet.addRow(row).commit();
  }
  sheet.commit();
  await book.commit();
  return Buffer.concat(parts);
}
