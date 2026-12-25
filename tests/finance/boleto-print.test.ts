/**
 * PDF do boleto do Bradesco (parte 2b-2d-1; docs/integracao-bradesco.md): o dígito do nosso número, o código de
 * barras "2 de 5 intercalado", as instruções, o modelo do boleto — que só sai da cobrança em aberto com o boleto do
 * banco conferido de novo — e o PDF em si (uma página A4, com cada texto dentro da sua caixa).
 */
import { inflateSync } from "node:zlib";
import PDFDocument from "pdfkit";
import { describe, expect, it } from "vitest";
import {
  boletoInstructions,
  boletoPrintModel,
  formatNossoNumero,
  hasPrintableBoleto,
  itfWidths,
  nossoNumeroCheckDigit,
  speciesCode,
  type BoletoPrintInput,
} from "@/domain/boleto-print";
import { pixCrc16, type BankCollectionSettings } from "@/domain/bradesco-cobranca";
import { renderBoletoPdf } from "@/server/finance/boleto-pdf";

/** Pix copia e cola montado no formato EMV (identificador + tamanho + valor), com o CRC certo no fim. */
function emv(amount: string): string {
  const f = (id: string, value: string) => `${id}${String(value.length).padStart(2, "0")}${value}`;
  const body = [
    f("00", "01"),
    f("26", f("00", "br.gov.bcb.pix") + f("25", "qrpix.bradesco.com.br/qr/v2/cobv/teste")),
    f("52", "0000"),
    f("53", "986"),
    f("54", amount),
    f("58", "BR"),
    f("59", "EMPRESA TESTE LTDA"),
    f("60", "JUAZEIRO DO NORTE"),
    f("62", f("05", "***")),
  ].join("");
  return `${body}6304${pixCrc16(`${body}6304`)}`;
}

/** Contrato de cobrança do exemplo do manual (agência 3861, carteira 09, conta 0041000). */
const SETTINGS: BankCollectionSettings = {
  beneficiaryDocument: "68542653101838",
  beneficiaryName: "Empresa Teste Ltda",
  beneficiaryAddress: "Rua Exemplo, 100, Centro, Juazeiro do Norte/CE, CEP 63010-000",
  agency: "3861",
  account: "0041000",
  wallet: 9,
  species: 4,
  finePct: 2,
  interestMonthPct: 1,
  chargesFromDays: 1,
  writeOffDays: 30,
  updatedAt: "",
  updatedById: "",
  updatedByName: "",
};

/** Boleto do exemplo do manual: R$ 50,00, vencimento 11/12/2024, nosso número 46576895814. */
const INPUT: BoletoPrintInput = {
  billing: {
    type: "mensalidade",
    installment: 3,
    amount: 50,
    dueDate: "2024-12-11T12:00:00.000Z",
    status: "aberta",
    provider: "bradesco",
    externalId: "46576895814",
    boleto: {
      nossoNumero: "46576895814",
      linhaDigitavel: "23793.86101 94657.689587 14004.100005 1 99270000005000",
      codigoBarras: "23791992700000050003861094657689581400410000",
      emitidoEm: "2024-11-21T13:00:00.000Z",
      banco: "Bradesco",
    },
    pix: { copiaECola: emv("50.00") },
  },
  billingLabel: "Mensalidade 3",
  contractNumber: "CT-2026-0001",
  client: {
    legalName: "Cliente Teste Ltda",
    tradeName: "Cliente Teste",
    document: "11222333000181",
    address: { street: "Rua das Flores", number: "10", district: "Centro", city: "Crato", state: "ce", zip: "63100000" },
  },
  settings: SETTINGS,
};

const problemsOf = (over: Omit<Partial<BoletoPrintInput>, "billing"> & { billing?: Partial<BoletoPrintInput["billing"]> }) => {
  const r = boletoPrintModel({ ...INPUT, ...over, billing: { ...INPUT.billing, ...over.billing } });
  return r.ok ? [] : r.problems;
};

/** Lê de volta os dígitos das larguras do ITF (o caminho inverso do desenho). */
function decodeItf(widths: number[]): string {
  const PATTERNS = ["00110", "10001", "01001", "11000", "00101", "10100", "01100", "00011", "10010", "01010"];
  const data = widths.slice(4, -3);
  let out = "";
  for (let i = 0; i < data.length; i += 10) {
    const chunk = data.slice(i, i + 10);
    const bars = chunk.filter((_, k) => k % 2 === 0).map((w) => (w > 1 ? "1" : "0")).join("");
    const spaces = chunk.filter((_, k) => k % 2 === 1).map((w) => (w > 1 ? "1" : "0")).join("");
    out += `${PATTERNS.indexOf(bars)}${PATTERNS.indexOf(spaces)}`;
  }
  return out;
}

describe("Nosso número do Bradesco", () => {
  it("dígito confere com os pares nosso número/dígito da lista de pagos da Collection oficial (carteira 09)", () => {
    expect(nossoNumeroCheckDigit(9, "17080004198")).toBe("3");
    expect(nossoNumeroCheckDigit(9, "17124005842")).toBe("3");
    expect(nossoNumeroCheckDigit(9, "17124005843")).toBe("1");
    expect(nossoNumeroCheckDigit(9, "17075004058")).toBe("1");
  });

  it("resto 1 vira P e resto 0 vira 0; sai como carteira/nosso número-dígito", () => {
    expect(nossoNumeroCheckDigit(9, "2")).toBe("P");
    expect(nossoNumeroCheckDigit(9, "7")).toBe("0");
    expect(formatNossoNumero(9, "970021236")).toBe("09/00970021236-P");
    expect(formatNossoNumero(9, "46576895814")).toBe("09/46576895814-4");
  });
});

describe("Código de barras 2 de 5 intercalado (ITF)", () => {
  it("os 44 dígitos do boleto dão 405 barras estreitas (≈ 103 mm) e voltam iguais na leitura", () => {
    const code = INPUT.billing.boleto!.codigoBarras!;
    const widths = itfWidths(code);
    expect(widths.reduce((s, w) => s + w, 0)).toBe(405);
    expect(widths.slice(0, 4)).toEqual([1, 1, 1, 1]);
    expect(widths.slice(-3)).toEqual([3, 1, 1]);
    expect(widths.length % 2).toBe(1);
    expect(decodeItf(widths)).toBe(code);
  });

  it("recusa número ímpar de dígitos ou letras", () => {
    expect(() => itfWidths("123")).toThrow("número par de dígitos");
    expect(() => itfWidths("12a4")).toThrow("número par de dígitos");
  });
});

describe("Instruções e espécie", () => {
  it("multa e juros depois do vencimento e o prazo da baixa", () => {
    expect(boletoInstructions(SETTINGS)).toEqual(["Após o vencimento, cobrar multa de 2,00% e juros de 1,00% ao mês.", "Não receber após 30 dias do vencimento."]);
    expect(boletoInstructions({ ...SETTINGS, chargesFromDays: 5, interestMonthPct: 0, writeOffDays: 0 })).toEqual(["A partir de 5 dias após o vencimento, cobrar multa de 2,00%."]);
    expect(boletoInstructions({ ...SETTINGS, finePct: 0, interestMonthPct: 0.5, writeOffDays: 0 })).toEqual(["Após o vencimento, cobrar juros de 0,50% ao mês."]);
    expect(boletoInstructions({ ...SETTINGS, finePct: 0, interestMonthPct: 0, writeOffDays: 0 })).toEqual([]);
  });

  it("sigla da espécie do título", () => {
    expect(speciesCode(4)).toBe("DS");
    expect(speciesCode(2)).toBe("DM");
    expect(speciesCode(77)).toBe("77");
  });
});

describe("Modelo do boleto", () => {
  it("cobrança em aberto com o boleto do banco conferido: os campos do boleto", () => {
    const r = boletoPrintModel(INPUT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.model).toMatchObject({
      bank: { name: "Bradesco", code: "237-2" },
      linhaDigitavel: "23793.86101 94657.689587 14004.100005 1 99270000005000",
      codigoBarras: "23791992700000050003861094657689581400410000",
      dueDate: "11/12/2024",
      beneficiary: { name: "Empresa Teste Ltda", document: "68.542.653/1018-38", address: SETTINGS.beneficiaryAddress },
      agencyAccount: "3861 / 0041000",
      nossoNumero: "09/46576895814-4",
      documentNumber: "CT-2026-0001-M3",
      documentDate: "21/11/2024",
      processingDate: "21/11/2024",
      species: "DS",
      accept: "N",
      wallet: "09",
      currency: "R$",
      instructions: ["Após o vencimento, cobrar multa de 2,00% e juros de 1,00% ao mês.", "Não receber após 30 dias do vencimento."],
      description: "Mensalidade 3 · contrato CT-2026-0001",
      payer: { name: "Cliente Teste Ltda", document: "11.222.333/0001-81", address: "Rua das Flores, 10 · Centro · Crato/CE · CEP 63100-000" },
      pixCopiaECola: INPUT.billing.pix!.copiaECola,
    });
    expect(r.model.amount.replace(/\s/g, " ")).toBe("R$ 50,00");
    expect(hasPrintableBoleto(INPUT.billing)).toBe(true);
  });

  it("vencida também imprime; paga, cancelada, boleto à mão e boleto a conferir não", () => {
    expect(problemsOf({ billing: { status: "vencida" } })).toEqual([]);
    expect(problemsOf({ billing: { status: "paga" } })).toEqual(["A cobrança está paga: o boleto não vai mais ao cliente"]);
    expect(problemsOf({ billing: { status: "cancelada" } })).toEqual(["A cobrança está cancelada: o boleto não vai mais ao cliente"]);
    expect(problemsOf({ billing: { provider: "manual", externalId: undefined } })[0]).toContain("não tem boleto emitido pelo INTEROS no banco");
    expect(problemsOf({ billing: { emissionProblems: ["O valor no código de barras é diferente"] } })[0]).toContain("está a conferir");
    expect(hasPrintableBoleto({ ...INPUT.billing, status: "paga" })).toBe(false);
    expect(hasPrintableBoleto({ ...INPUT.billing, provider: "manual" })).toBe(false);
    expect(hasPrintableBoleto({ ...INPUT.billing, emissionProblems: ["x"] })).toBe(false);
  });

  it("sem contrato de cobrança ou sem a razão social e o endereço do beneficiário, não sai", () => {
    expect(problemsOf({ settings: undefined })[0]).toContain("Informe os dados do contrato de cobrança");
    expect(problemsOf({ settings: { ...SETTINGS, beneficiaryName: undefined } })[0]).toContain("Informe a razão social e o endereço do beneficiário");
    expect(problemsOf({ settings: { ...SETTINGS, beneficiaryAddress: "  " } })[0]).toContain("Informe a razão social e o endereço do beneficiário");
  });

  it("boleto gravado que não confere com a cobrança ou com o contrato não vira PDF", () => {
    // Linha digitável de outro boleto: não bate com o código de barras gravado.
    expect(problemsOf({ billing: { boleto: { ...INPUT.billing.boleto, linhaDigitavel: "23793.86101 94657.689587 14004.100005 1 99270000005001" } } })).toContain(
      "A linha digitável e o código de barras gravados na cobrança não conferem entre si",
    );
    // Valor da cobrança mudou depois da emissão: o código de barras (e o Pix) cobram outro valor.
    const changed = problemsOf({ billing: { amount: 60 } });
    expect(changed.some((p) => p.startsWith("O valor no código de barras"))).toBe(true);
    expect(changed.some((p) => p.startsWith("O valor do Pix copia e cola"))).toBe(true);
    // Vencimento mudou.
    expect(problemsOf({ billing: { dueDate: "2024-12-12T12:00:00.000Z" } })).toContain("O vencimento no código de barras é diferente do pedido");
    // Contrato de cobrança trocado: o dinheiro iria para outra conta.
    expect(problemsOf({ settings: { ...SETTINGS, account: "0041001" } })[0]).toContain("não da conta do contrato de cobrança");
    // Pix com CRC errado.
    const pix = INPUT.billing.pix!.copiaECola!;
    expect(problemsOf({ billing: { pix: { copiaECola: `${pix.slice(0, -4)}0000` } } })).toContain("O código de conferência (CRC) do Pix copia e cola não confere");
  });

  it("sem Pix o boleto sai só com o código de barras", () => {
    const r = boletoPrintModel({ ...INPUT, billing: { ...INPUT.billing, pix: undefined } });
    expect(r.ok && r.model.pixCopiaECola).toBeUndefined();
    expect(r.ok).toBe(true);
  });
});

describe("PDF do boleto", () => {
  const model = (() => {
    const r = boletoPrintModel(INPUT);
    if (!r.ok) throw new Error(r.problems.join("; "));
    return r.model;
  })();
  const pages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length;

  it("uma página A4, com e sem o QR Code do Pix", async () => {
    const withPix = await renderBoletoPdf(model);
    expect(withPix.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(pages(withPix)).toBe(1);
    expect(withPix.toString("latin1")).toContain("/MediaBox [0 0 595.28 841.89]");
    const noPix = await renderBoletoPdf({ ...model, pixCopiaECola: undefined });
    expect(pages(noPix)).toBe(1);
    // O QR Code é desenhado em vetor: sem ele o arquivo fica menor.
    expect(noPix.length).toBeLessThan(withPix.length);
  });

  /** Endereço que não cabe numa linha do recibo (saía por cima do pagador) e nomes bem compridos. */
  const longAddress = { ...model, beneficiary: { ...model.beneficiary, name: "Empresa Teste de Serviços Administrativos Ltda", address: "AVENIDA PREFEITO EXEMPLO GOMES DE TESTE, 4900, BAIRRO SECO, JUAZEIRO DO NORTE/CE, CEP 63010-000" } };
  const longNames = {
    ...longAddress,
    beneficiary: { ...longAddress.beneficiary, name: "EMPRESA DE NOME MUITO COMPRIDO COMERCIO E SERVICOS ADMINISTRATIVOS E DE TECNOLOGIA DO CARIRI LTDA EPP" },
    payer: {
      ...model.payer,
      name: "COMERCIAL ATACADISTA E VAREJISTA DE ALIMENTOS E BEBIDAS IRMAOS EXEMPLO DE OLIVEIRA LTDA",
      address: "Rua Coronel Exemplo Fernandes Coimbra de Albuquerque, 1439 · Loja 2, galeria, fundos · Conjunto Habitacional Nossa Senhora de Fátima · Juazeiro do Norte/CE · CEP 63040-000",
    },
  };

  it("todo texto fica dentro da sua caixa, sem um campo por cima do outro", async () => {
    for (const m of [model, longAddress, longNames]) {
      const pdf = await renderBoletoPdf(m);
      expect(pages(pdf)).toBe(1);
      expect(layoutProblems(pdf)).toEqual([]);
    }
  });

  it("o endereço quebra na vírgula, sem partir o nome da cidade, e o nome comprido sai inteiro", async () => {
    const address = ["AVENIDA PREFEITO EXEMPLO GOMES DE TESTE, 4900, BAIRRO SECO,", "JUAZEIRO DO NORTE/CE, CEP 63010-000"];
    const lines = readPdf(await renderBoletoPdf(longAddress)).texts.map((t) => t.text);
    // Uma vez no recibo e outra na ficha de compensação.
    for (const line of address) expect(lines.filter((l) => l === line)).toHaveLength(2);
    const all = readPdf(await renderBoletoPdf(longNames)).texts.map((t) => t.text).join(" ");
    expect(all).toContain(longNames.beneficiary.name);
    expect(all).toContain(`${longNames.payer.name} · CPF/CNPJ ${longNames.payer.document}`);
    expect(all).toContain(longNames.payer.address);
  });

  it("o Pix copia e cola sai inteiro numa linha só, para copiar do PDF sem quebra no meio", async () => {
    const { texts } = readPdf(await renderBoletoPdf(model));
    expect(texts.filter((t) => t.text === model.pixCopiaECola)).toHaveLength(1);
  });
});

interface PdfText {
  text: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Lê do PDF as caixas dos campos e os textos com o espaço que ocupam (pontos, a partir do alto da página). */
function readPdf(pdf: Buffer): { boxes: { x: number; y: number; w: number; h: number }[]; texts: PdfText[] } {
  const stream = [...pdf.toString("latin1").matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)]
    .map((m) => {
      try {
        return inflateSync(Buffer.from(m[1], "latin1")).toString("latin1");
      } catch {
        return "";
      }
    })
    .join("\n");
  const boxes = [...stream.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) re\nS\n/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }));
  const ruler = new PDFDocument({ size: "A4" });
  const texts = [...stream.matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm\n\/F(\d) ([\d.]+) Tf\n\[(.*?)\] TJ/g)].map((m) => {
    const text = [...m[5].matchAll(/<([0-9a-f]+)>/g)].map((h) => Buffer.from(h[1], "hex").toString("latin1")).join("");
    const [left, base, size] = [Number(m[1]), 841.89 - Number(m[2]), Number(m[4])];
    // F2 é a negrito (o cabeçalho, desenhado primeiro, usa F2; a normal é a F1 do documento).
    const width = ruler.font(m[3] === "2" ? "Helvetica-Bold" : "Helvetica").fontSize(size).widthOfString(text);
    return { text, left, right: left + width, top: base - size * 0.72, bottom: base + size * 0.21 };
  });
  return { boxes, texts };
}

/** Textos que passam da borda da caixa onde começam ou que ficam por cima de outro texto. */
function layoutProblems(pdf: Buffer): string[] {
  const { boxes, texts } = readPdf(pdf);
  expect(boxes.length).toBeGreaterThan(25);
  expect(texts.length).toBeGreaterThan(50);
  const slack = 0.05;
  const out = texts.flatMap((t) => {
    const box = boxes.find((b) => t.left >= b.x && t.left < b.x + b.w && t.top >= b.y && t.top < b.y + b.h);
    if (!box) return [];
    return t.right > box.x + box.w + slack || t.bottom > box.y + box.h + slack ? [`"${t.text}" passa da borda da caixa`] : [];
  });
  const over = texts.flatMap((a, i) =>
    texts
      .slice(i + 1)
      .filter((b) => a.left < b.right - slack && b.left < a.right - slack && a.top < b.bottom - slack && b.top < a.bottom - slack)
      .map((b) => `"${b.text}" fica por cima de "${a.text}"`),
  );
  return [...out, ...over];
}
