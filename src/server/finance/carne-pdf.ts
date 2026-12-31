import "server-only";
/**
 * PDF do carnê: A4 em pé dividido em 3 tiras iguais, para cortar e grampear pela esquerda. A primeira tira é a capa;
 * cada uma das outras é um boleto, com o canhoto (fica com o cliente) à esquerda e a ficha de compensação à direita.
 * Usa os mesmos campos conferidos do boleto avulso (src/domain/boleto-print.ts) e o código de barras na medida oficial.
 */
import PDFDocument from "pdfkit";
import type { BoletoPrintModel } from "@/domain/boleto-print";
import { drawBarcode, drawQr, field, INK, MM, MUTED, textLine, type Doc } from "./boleto-pdf";

export interface CarnePdfInput {
  contractNumber: string;
  sheets: { model: BoletoPrintModel; sheet: number; total: number }[];
}

/** Margem que as impressoras comuns respeitam (≈ 5 mm). */
const SIDE = 15;
const TOP = 11;
const STUB = 112;
const GAP = 12;
const ROW = 20;
const PER_PAGE = 3;
const QR = 78;

function dashed(doc: Doc, x1: number, y1: number, x2: number, y2: number) {
  doc.lineWidth(0.6).strokeColor(MUTED).dash(3, { space: 3 }).moveTo(x1, y1).lineTo(x2, y2).stroke().undash();
}

function small(doc: Doc, text: string, x: number, y: number, size = 6) {
  doc.font("Helvetica").fontSize(size).fillColor(MUTED);
  textLine(doc, text, x, y);
}

/** Canhoto: o que o cliente guarda depois de pagar. */
function drawStub(doc: Doc, { model, sheet, total }: CarnePdfInput["sheets"][number], x: number, y: number) {
  doc.font("Helvetica-Bold").fontSize(11).fillColor(INK);
  textLine(doc, `Parcela ${sheet}/${total}`, x, y + 5);
  doc.lineWidth(1.2).strokeColor(INK).moveTo(x, y + 20).lineTo(x + STUB, y + 20).stroke();
  let f = y + 22;
  const row = (label: string, value: string, h = ROW, bold = false) => {
    field(doc, x, f, STUB, h, label, value, { bold });
    f += h;
  };
  row("Vencimento", model.dueDate, ROW, true);
  row("(=) Valor do documento", model.amount, ROW, true);
  row("Nosso número", model.nossoNumero);
  row("Nº do documento", model.documentNumber);
  row("Beneficiário", `${model.beneficiary.name}\nCNPJ ${model.beneficiary.document}`, 42);
  row("Pagador", model.payer.name, 34);
  row("(=) Valor pago", "");
  row("Data do pagamento", "");
  small(doc, "Recibo do pagador", x, f + 4);
}

function drawTicket(doc: Doc, { model }: CarnePdfInput["sheets"][number], x: number, y: number, width: number) {
  doc.font("Helvetica-Bold").fontSize(12).fillColor(INK);
  textLine(doc, model.bank.name, x, y + 5);
  doc.lineWidth(1.2).strokeColor(INK).moveTo(x + 66, y + 2).lineTo(x + 66, y + 20).stroke().moveTo(x + 108, y + 2).lineTo(x + 108, y + 20).stroke();
  textLine(doc, model.bank.code, x + 71, y + 5);
  doc.fontSize(10.5);
  textLine(doc, model.linhaDigitavel, x + width - doc.widthOfString(model.linhaDigitavel), y + 7);
  doc.moveTo(x, y + 20).lineTo(x + width, y + 20).stroke();

  const right = 116;
  const left = width - right;
  let f = y + 22;
  field(doc, x, f, left, ROW, "Local de pagamento", model.paymentPlace);
  field(doc, x + left, f, right, ROW, "Vencimento", model.dueDate, { bold: true, align: "right" });
  f += ROW;
  field(doc, x, f, left, 30, "Beneficiário", `${model.beneficiary.name} · CNPJ ${model.beneficiary.document}\n${model.beneficiary.address}`);
  field(doc, x + left, f, right, 30, "Agência / Código do beneficiário", model.agencyAccount, { align: "right" });
  f += 30;
  const cells = (list: [string, string, number][]) => {
    let cx = x;
    list.forEach(([label, value, w], i) => {
      const cell = i === list.length - 1 ? x + left - cx : w;
      field(doc, cx, f, cell, ROW, label, value);
      cx += cell;
    });
  };
  cells([["Data do documento", model.documentDate, 66], ["Nº do documento", model.documentNumber, 104], ["Espécie doc.", model.species, 42], ["Aceite", model.accept, 32], ["Data processamento", model.processingDate, 0]]);
  field(doc, x + left, f, right, ROW, "Nosso número", model.nossoNumero, { align: "right" });
  f += ROW;
  cells([["Uso do banco", "", 66], ["Carteira", model.wallet, 52], ["Espécie", model.currency, 52], ["Quantidade", "", 74], ["(x) Valor", "", 0]]);
  field(doc, x + left, f, right, ROW, "(=) Valor do documento", model.amount, { bold: true, align: "right" });
  f += ROW;
  field(doc, x, f, left, ROW * 3, "Instruções (texto de responsabilidade do beneficiário)", [model.description, ...model.instructions].join("\n"));
  ["(-) Desconto / Abatimento", "(+) Mora / Multa", "(=) Valor cobrado"].forEach((label, i) => field(doc, x + left, f + ROW * i, right, ROW, label, ""));
  f += ROW * 3;
  // O QR Code do Pix fica no canto de baixo, ao lado do pagador e do código de barras.
  const payerWidth = model.pixCopiaECola ? width - QR - 6 : width;
  const payer = `${model.payer.name}${model.payer.document ? ` · CPF/CNPJ ${model.payer.document}` : ""}`;
  field(doc, x, f, payerWidth, 32, "Pagador", model.payer.address ? `${payer}\n${model.payer.address}` : payer);
  if (model.pixCopiaECola) {
    drawQr(doc, model.pixCopiaECola, x + width - QR, f + 7, QR);
    doc.font("Helvetica-Bold").fontSize(6.5).fillColor(INK);
    const text = "Pague com Pix";
    textLine(doc, text, x + width - QR / 2 - doc.widthOfString(text) / 2, f + 2);
  }
  f += 32;
  small(doc, "Autenticação mecânica · Ficha de Compensação", x, f + 2, 5.4);
  drawBarcode(doc, model.codigoBarras, x + 5 * MM, f + 10);
}

function drawCover(doc: Doc, { sheets, contractNumber }: CarnePdfInput, x: number, y: number, width: number) {
  const { model } = sheets[0];
  doc.font("Helvetica-Bold").fontSize(20).fillColor(INK);
  textLine(doc, "Carnê de pagamento", x, y + 4);
  doc.lineWidth(1.2).strokeColor(INK).moveTo(x, y + 29).lineTo(x + width, y + 29).stroke();
  field(doc, x, y + 34, width, 32, "Beneficiário", `${model.beneficiary.name} · CNPJ ${model.beneficiary.document}\n${model.beneficiary.address}`);
  field(doc, x, y + 66, width - 130, ROW, "Cliente", model.payer.name, { bold: true });
  field(doc, x + width - 130, y + 66, 130, ROW, "Contrato", contractNumber);

  // Todas as parcelas, em até 3 colunas de 8.
  const top = y + 94;
  const colWidth = width / 3;
  small(doc, "PARCELA", x, top);
  sheets.forEach((s, i) => {
    const cx = x + Math.floor(i / 8) * colWidth;
    const cy = top + 10 + (i % 8) * 13;
    if (i % 8 === 0 && i > 0) small(doc, "PARCELA", cx, top);
    if (i % 8 === 0) {
      small(doc, "VENCIMENTO", cx + 44, top);
      small(doc, "VALOR", cx + 108, top);
    }
    doc.font("Helvetica").fontSize(9).fillColor(INK);
    textLine(doc, `${s.sheet}/${s.total}`, cx, cy);
    textLine(doc, s.model.dueDate, cx + 44, cy);
    textLine(doc, s.model.amount, cx + 108, cy);
  });
  const foot = y + 214;
  doc.font("Helvetica-Bold").fontSize(9).fillColor(INK);
  textLine(doc, "Como pagar", x, foot);
  doc.font("Helvetica").fontSize(8.5);
  textLine(doc, "Pague uma folha por mês, pelo código de barras ou pelo QR Code do Pix. Os dois quitam o mesmo boleto: use só um.", x, foot + 13);
  textLine(doc, "Guarde o canhoto da esquerda como controle, junto com o comprovante do banco.", x, foot + 25);
}

export function renderCarnePdf(input: CarnePdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 0, info: { Title: `Carnê · ${input.contractNumber}`, Author: "INTEROS" } });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const slot = doc.page.height / PER_PAGE;
    const width = doc.page.width - SIDE * 2;
    for (let i = 0; i <= input.sheets.length; i++) {
      const at = i % PER_PAGE;
      if (i > 0 && at === 0) doc.addPage();
      const y = at * slot;
      if (at > 0) dashed(doc, 0, y, doc.page.width, y);
      if (i === 0) {
        // A capa deixa livre a faixa do grampo.
        drawCover(doc, input, SIDE + 24, y + TOP, width - 24);
        continue;
      }
      const sheet = input.sheets[i - 1];
      drawStub(doc, sheet, SIDE, y + TOP);
      dashed(doc, SIDE + STUB + GAP / 2, y + 4, SIDE + STUB + GAP / 2, y + slot - 4);
      drawTicket(doc, sheet, SIDE + STUB + GAP, y + TOP, width - STUB - GAP);
    }
    doc.end();
  });
}
