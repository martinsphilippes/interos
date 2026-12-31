import "server-only";
/**
 * PDF do boleto emitido pelo INTEROS no Bradesco (parte 2b-2d-1; docs/integracao-bradesco.md): a API não devolve PDF,
 * então o INTEROS desenha o boleto (pdfkit, A4 retrato) com o que o banco devolveu e foi conferido — recibo do
 * pagador com o QR Code do Pix e o copia e cola em cima, linha de corte e a ficha de compensação com a linha digitável
 * e o código de barras "2 de 5 intercalado" embaixo. Gerado na hora e nunca guardado: sai sempre do que está gravado
 * na cobrança, conferido de novo (src/domain/boleto-print.ts). Não fala com o banco.
 */
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { getById } from "@/server/db";
import { BusinessError } from "@/server/auth/error-classes";
import { COLLECTIONS, type Billing, type Client, type Contract } from "@/domain/types";
import { BOLETO_PIX_HINT, boletoPrintModel, ITF_HEIGHT_MM, ITF_NARROW_MM, itfWidths, type BoletoPrintModel } from "@/domain/boleto-print";
import { breakLines, fitText, lineHeight, type MeasureText } from "@/domain/text-fit";
import { bradescoEnvironment, getBradescoIntegration } from "@/server/integrations/bradesco/store";
import { billingLabel } from "./billing-message";
import { billingNumber, isStandaloneBilling } from "@/domain/standalone-billing";

/** Milímetros → pontos do PDF. */
export const MM = 72 / 25.4;
const MARGIN = 28;
const LINE = 0.6;
export const INK = "#000000";
export const MUTED = "#4B5563";
const LABEL_SIZE = 5.6;
const VALUE_SIZE = 8.6;
/** Menor letra de um valor que não cabe na caixa; abaixo dela, reticências. */
const MIN_VALUE_SIZE = 6.4;
const ROW = 22;
/** Dentro da caixa: margem dos lados, do topo até o valor (depois do rótulo) e embaixo. */
const PAD_X = 3;
const VALUE_TOP = 9;
const PAD_BOTTOM = 1;
/** Pix copia e cola: letra máxima e mínima para sair numa linha só. */
const PIX_SIZE = 6.6;
const MIN_PIX_SIZE = 4.6;
/** Caixa do pagador na ficha: duas linhas (nome e endereço) e o sacador/avalista embaixo. */
const PAYER_BOX = 42;

/** Contrato de cobrança do Bradesco em produção (o único onde há boleto de cobrança de verdade). */
export async function productionCollection() {
  if (bradescoEnvironment() !== "producao") return undefined;
  return (await getBradescoIntegration("producao"))?.collection;
}

/** Modelo do boleto da cobrança, conferido; BusinessError com o motivo quando não dá para gerar o PDF. */
export async function boletoPrintData(billing: Billing): Promise<BoletoPrintModel> {
  const [contract, client, settings] = await Promise.all([
    getById<Contract>(COLLECTIONS.contracts, billing.contractId),
    getById<Client>(COLLECTIONS.clients, billing.clientId),
    productionCollection(),
  ]);
  if (!contract && !isStandaloneBilling(billing)) throw new BusinessError("Contrato da cobrança não encontrado");
  if (!client) throw new BusinessError("Cliente da cobrança não encontrado");
  const result = boletoPrintModel({ billing, billingLabel: billingLabel(billing), contractNumber: billingNumber(billing, contract), client, settings });
  if (!result.ok) throw new BusinessError(`Não foi possível gerar o PDF do boleto: ${result.problems.join(". ")}.`);
  return result.model;
}

export type Doc = PDFKit.PDFDocument;

const fontName = (bold?: boolean) => (bold ? "Helvetica-Bold" : "Helvetica");

/** Mede na fonte do PDF. */
export const measureIn = (doc: Doc, font: string): MeasureText => (text, size) => doc.font(font).fontSize(size).widthOfString(text);

/**
 * Uma linha solta, exatamente onde se pede. Sem `width`: com ele o pdfkit quebra a linha por conta própria (mesmo com
 * `lineBreak: false`), e a sobra saía por cima do campo de baixo.
 */
export function textLine(doc: Doc, text: string, x: number, y: number) {
  doc.text(text, x, y, { lineBreak: false });
}

/** Altura de uma linha do recibo: cresce quando o valor comprido (o da esquerda) precisa de duas linhas. */
function rowHeight(doc: Doc, value: string, width: number): number {
  const measure = measureIn(doc, fontName());
  const lines = breakLines(value, (line) => measure(line, VALUE_SIZE) <= width - PAD_X * 2);
  return lines.length > 1 ? ROW + lineHeight(VALUE_SIZE) : ROW;
}

/** Caixa de um campo: moldura, rótulo pequeno em cima e o valor, sempre dentro dela (`fitText`). `reserve`: espaço livre embaixo. */
export function field(doc: Doc, x: number, y: number, w: number, h: number, label: string, value: string, opts: { bold?: boolean; align?: "left" | "right"; reserve?: number } = {}) {
  doc.lineWidth(LINE).strokeColor(INK).rect(x, y, w, h).stroke();
  doc.font("Helvetica").fontSize(LABEL_SIZE).fillColor(MUTED);
  textLine(doc, label, x + PAD_X, y + 2);
  if (!value) return;
  const measure = measureIn(doc, fontName(opts.bold));
  const box = { width: w - PAD_X * 2, height: h - VALUE_TOP - PAD_BOTTOM - (opts.reserve ?? 0), size: VALUE_SIZE, minSize: MIN_VALUE_SIZE };
  const { size, lines } = fitText(value, box, measure);
  lines.forEach((line, i) => {
    const left = opts.align === "right" ? x + w - PAD_X - measure(line, size) : x + PAD_X;
    doc.font(fontName(opts.bold)).fontSize(size).fillColor(INK);
    textLine(doc, line, left, y + VALUE_TOP + i * lineHeight(size));
  });
}

/**
 * Pix copia e cola numa linha só, na largura da página: copiado do PDF em várias linhas, ele pode chegar ao aplicativo
 * do banco com quebra no meio. Só o código comprido demais para a menor letra ocupa mais de uma linha.
 */
function pixCode(doc: Doc, code: string, x: number, y: number, width: number): number {
  const measure = measureIn(doc, "Helvetica");
  const size = Math.max(MIN_PIX_SIZE, Math.min(PIX_SIZE, width / measure(code, 1)));
  const lines = measure(code, size) <= width + 0.01 ? [code] : breakLines(code, (line) => measure(line, size) <= width, "letra");
  lines.forEach((line, i) => {
    doc.font("Helvetica").fontSize(size).fillColor(INK);
    textLine(doc, line, x, y + i * lineHeight(size));
  });
  return lines.length * lineHeight(size);
}

/** Cabeçalho de cada parte: banco, código de compensação e, à direita, o título ou a linha digitável. */
function bankHeader(doc: Doc, model: BoletoPrintModel, y: number, right: string, rightBold: boolean, rightSize: number) {
  const x = MARGIN;
  const width = doc.page.width - MARGIN * 2;
  doc.font("Helvetica-Bold").fontSize(15).fillColor(INK).text(model.bank.name, x, y + 4, { width: 110, lineBreak: false });
  doc.lineWidth(1.4).strokeColor(INK).moveTo(x + 112, y).lineTo(x + 112, y + 20).stroke().moveTo(x + 166, y).lineTo(x + 166, y + 20).stroke();
  doc.font("Helvetica-Bold").fontSize(13).text(model.bank.code, x + 112, y + 4, { width: 54, align: "center", lineBreak: false });
  doc.font(rightBold ? "Helvetica-Bold" : "Helvetica").fontSize(rightSize).text(right, x + 172, y + 20 - rightSize - 3, { width: width - 172, align: "right", lineBreak: false });
  doc.lineWidth(1.4).moveTo(x, y + 20).lineTo(x + width, y + 20).stroke();
}

/** QR Code desenhado em vetor (quadrados), com a zona de silêncio de 4 módulos. */
export function drawQr(doc: Doc, text: string, x: number, y: number, size: number) {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const cell = size / (n + 8);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; ) {
      if (!qr.modules.get(r, c)) {
        c++;
        continue;
      }
      let run = 1;
      while (c + run < n && qr.modules.get(r, c + run)) run++;
      doc.rect(x + (4 + c) * cell, y + (4 + r) * cell, run * cell, cell);
      c += run;
    }
  }
  doc.fillColor(INK).fill();
}

/** Código de barras ITF nas medidas do padrão (barra estreita de 0,254 mm, larga = 3 estreitas, 13 mm de altura). */
export function drawBarcode(doc: Doc, digits: string, x: number, y: number) {
  const narrow = ITF_NARROW_MM * MM;
  const height = ITF_HEIGHT_MM * MM;
  let cursor = x;
  itfWidths(digits).forEach((units, i) => {
    const w = units * narrow;
    if (i % 2 === 0) doc.rect(cursor, y, w, height);
    cursor += w;
  });
  doc.fillColor(INK).fill();
  return height;
}

/** Desenha o boleto (uma página A4). */
export function renderBoletoPdf(model: BoletoPrintModel): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 0, info: { Title: `Boleto · ${model.description}`, Author: "INTEROS", Subject: `Vencimento ${model.dueDate} · ${model.amount}` } });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const x = MARGIN;
    const width = doc.page.width - MARGIN * 2;
    const side = 118;
    const main = width - side * 2;
    const beneficiary = `${model.beneficiary.name} · CNPJ ${model.beneficiary.document}`;
    const payer = `${model.payer.name}${model.payer.document ? ` · CPF/CNPJ ${model.payer.document}` : ""}`;

    // Recibo do pagador.
    let y = MARGIN;
    bankHeader(doc, model, y, "Recibo do Pagador", true, 10);
    y += 24;
    let h = rowHeight(doc, beneficiary, main);
    field(doc, x, y, main, h, "Beneficiário", beneficiary);
    field(doc, x + main, y, side, h, "Agência / Código do beneficiário", model.agencyAccount);
    field(doc, x + main + side, y, side, h, "Vencimento", model.dueDate, { bold: true, align: "right" });
    y += h;
    h = rowHeight(doc, model.beneficiary.address, main);
    field(doc, x, y, main, h, "Endereço do beneficiário", model.beneficiary.address);
    field(doc, x + main, y, side, h, "Nosso número", model.nossoNumero);
    field(doc, x + main + side, y, side, h, "Valor do documento", model.amount, { bold: true, align: "right" });
    y += h;
    h = rowHeight(doc, payer, main);
    field(doc, x, y, main, h, "Pagador", payer);
    field(doc, x + main, y, side, h, "Nº do documento", model.documentNumber);
    field(doc, x + main + side, y, side, h, "Data do documento", model.documentDate);
    y += h;
    field(doc, x, y, width, ROW, "Referente a", model.description);
    y += ROW;
    field(doc, x, y, width, ROW, "Linha digitável", model.linhaDigitavel, { bold: true });
    y += ROW + 8;

    // Pix do boleto híbrido: QR Code e copia e cola (o pagamento por Pix quita o boleto).
    if (model.pixCopiaECola) {
      const qrSize = 112;
      drawQr(doc, model.pixCopiaECola, x, y, qrSize);
      const tx = x + qrSize + 10;
      const tw = width - qrSize - 10;
      doc.font("Helvetica-Bold").fontSize(10.5).fillColor(INK).text("Pague com Pix", tx, y + 8, { width: tw });
      doc.font("Helvetica").fontSize(8).fillColor(INK).text(BOLETO_PIX_HINT, tx, doc.y + 3, { width: tw });
      y += qrSize;
      doc.font("Helvetica").fontSize(LABEL_SIZE + 0.6).fillColor(MUTED);
      textLine(doc, "Pix copia e cola", x, y);
      y += lineHeight(LABEL_SIZE + 0.6) + 1;
      y += pixCode(doc, model.pixCopiaECola, x, y, width) + 8;
    } else {
      doc.font("Helvetica").fontSize(8).fillColor(INK).text("Este boleto não tem QR Code Pix: pague pelo código de barras ou pela linha digitável.", x, y, { width });
      y += 18;
    }
    doc.font("Helvetica").fontSize(LABEL_SIZE + 0.4).fillColor(MUTED).text("Autenticação mecânica", x, y, { width, align: "right", lineBreak: false });

    // Ficha de compensação, no pé da página.
    const fichaHeight = 24 + ROW * 4 + 26 + ROW * 5 + PAYER_BOX + 62;
    let f = doc.page.height - MARGIN - fichaHeight;
    const cut = f - 14;
    doc.font("Helvetica").fontSize(LABEL_SIZE + 0.4).fillColor(MUTED).text("Corte na linha pontilhada", x, cut - 9, { width, align: "right", lineBreak: false });
    doc.lineWidth(0.8).strokeColor(INK).dash(3, { space: 3 }).moveTo(x, cut).lineTo(x + width, cut).stroke().undash();

    const right = 150;
    const left = width - right;
    bankHeader(doc, model, f, model.linhaDigitavel, true, 11.5);
    f += 24;
    field(doc, x, f, left, ROW, "Local de pagamento", model.paymentPlace);
    field(doc, x + left, f, right, ROW, "Vencimento", model.dueDate, { bold: true, align: "right" });
    f += ROW;
    field(doc, x, f, left, 26 + ROW, "Beneficiário", `${beneficiary}\n${model.beneficiary.address}`);
    field(doc, x + left, f, right, ROW, "Agência / Código do beneficiário", model.agencyAccount, { align: "right" });
    field(doc, x + left, f + ROW, right, 26, "Nosso número", model.nossoNumero, { align: "right" });
    f += 26 + ROW;
    const c3 = [78, 118, 52, 38];
    const c3Last = left - c3.reduce((s, n) => s + n, 0);
    const row3: [string, string][] = [
      ["Data do documento", model.documentDate],
      ["Nº do documento", model.documentNumber],
      ["Espécie doc.", model.species],
      ["Aceite", model.accept],
      ["Data processamento", model.processingDate],
    ];
    let cx = x;
    row3.forEach(([label, value], i) => {
      const w = c3[i] ?? c3Last;
      field(doc, cx, f, w, ROW, label, value);
      cx += w;
    });
    field(doc, x + left, f, right, ROW, "(=) Valor do documento", model.amount, { bold: true, align: "right" });
    f += ROW;
    const c4 = [78, 60, 52, 80];
    const c4Last = left - c4.reduce((s, n) => s + n, 0);
    const row4: [string, string][] = [
      ["Uso do banco", ""],
      ["Carteira", model.wallet],
      ["Espécie", model.currency],
      ["Quantidade", ""],
      ["(x) Valor", ""],
    ];
    cx = x;
    row4.forEach(([label, value], i) => {
      const w = c4[i] ?? c4Last;
      field(doc, cx, f, w, ROW, label, value);
      cx += w;
    });
    field(doc, x + left, f, right, ROW, "(-) Desconto / Abatimento", "");
    f += ROW;
    const instructions = model.instructions.length > 0 ? model.instructions.join("\n") : "";
    field(doc, x, f, left, ROW * 4, "Instruções (texto de responsabilidade do beneficiário)", instructions);
    ["(-) Outras deduções", "(+) Mora / Multa", "(+) Outros acréscimos", "(=) Valor cobrado"].forEach((label, i) => field(doc, x + left, f + ROW * i, right, ROW, label, ""));
    f += ROW * 4;
    field(doc, x, f, width, PAYER_BOX, "Pagador", model.payer.address ? `${payer}\n${model.payer.address}` : payer, { reserve: 8 });
    doc.font("Helvetica").fontSize(LABEL_SIZE).fillColor(MUTED).text("Sacador / Avalista:", x + 3, f + PAYER_BOX - 8, { width: width - 6, lineBreak: false });
    f += PAYER_BOX;
    doc.font("Helvetica").fontSize(LABEL_SIZE + 0.4).fillColor(MUTED).text("Autenticação mecânica — Ficha de Compensação", x, f + 3, { width, align: "right", lineBreak: false });
    // Zona de silêncio à esquerda (5 mm) antes da primeira barra.
    drawBarcode(doc, model.codigoBarras, x + 5 * MM, f + 10);

    doc.end();
  });
}

/** PDF do boleto da cobrança e o nome do arquivo (BusinessError com o motivo quando não dá para gerar). */
export async function billingBoletoPdf(billing: Billing): Promise<{ buffer: Buffer; fileName: string }> {
  const model = await boletoPrintData(billing);
  const buffer = await renderBoletoPdf(model);
  const slug = model.documentNumber.replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "cobranca";
  return { buffer, fileName: `boleto-${slug}.pdf` };
}
