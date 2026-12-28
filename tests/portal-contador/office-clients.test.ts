/** Portal do Contador — clientes próprios do escritório (src/domain/partners/office-clients.ts): documentos, colunas da planilha e revisão. */
import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { isValidCnpj, isValidCnpjAny } from "@/domain/documents";
import { MAX_IMPORT_ROWS, checkOfficeClient, filterOfficeClients, formatAnyDocument, importTemplateCsv, normalizeDocument, parseTaxRegime, readClientTable, reviewImport } from "@/domain/partners/office-clients";
import { parseCsv } from "@/lib/csv";
import { matchFees, readFeeTable } from "@/domain/partners/office-fees";
import { readClientsFile, readSheet } from "@/server/partners/office-clients-sheet";

const CNPJ = "11222333000181";
const CPF = "52998224725";

describe("documentos", () => {
  it("CNPJ alfanumérico: exemplo oficial da Receita; numérico igual ao validador de sempre", () => {
    expect(isValidCnpjAny("12.ABC.345/01DE-35")).toBe(true);
    expect(isValidCnpjAny("12.abc.345/01de-35")).toBe(true);
    expect(isValidCnpjAny("12.ABC.345/01DE-36")).toBe(false);
    for (const d of [CNPJ, "35176948000187", "11222333000180", "00000000000000", "123"]) expect(isValidCnpjAny(d), d).toBe(isValidCnpj(d));
  });
  it("recupera os zeros à esquerda que o Excel perde, só com dígito verificador correto", () => {
    expect(normalizeDocument("191")).toBeNull();
    expect(normalizeDocument("360305000104")).toBe("00360305000104");
    expect(normalizeDocument("1234567890")).toBe("01234567890");
    expect(normalizeDocument("360305000105")).toBeNull();
    expect(normalizeDocument("529.982.247-25")).toBe(CPF);
  });
  it("máscara, inclusive com letras", () => {
    expect(formatAnyDocument("12ABC34501DE35")).toBe("12.ABC.345/01DE-35");
    expect(formatAnyDocument(CPF)).toBe("529.982.247-25");
  });
});

describe("conferência do cadastro", () => {
  it("só a razão social basta; regime em texto livre", () => {
    const { data, errors } = checkOfficeClient({ document: CNPJ, legalName: " Padaria  Sol Ltda ", taxRegime: "Simples Nacional - ME", state: "ce", email: "A@B.com" });
    expect(errors).toEqual({});
    expect(data).toMatchObject({ document: CNPJ, tradeName: "Padaria Sol Ltda", legalName: "Padaria Sol Ltda", taxRegime: "simples", state: "CE", email: "a@b.com" });
  });
  it("aponta cada erro no campo", () => {
    expect(Object.keys(checkOfficeClient({ document: "1", email: "x", state: "Ceará", taxRegime: "xpto" }).errors).sort()).toEqual(["document", "email", "state", "taxRegime", "tradeName"]);
  });
  it("regimes", () => {
    expect(["MEI", "SN", "Lucro Presumido", "Lucro Real", "Imune", "PF", "xx"].map(parseTaxRegime)).toEqual(["mei", "simples", "presumido", "real", "isento", "pessoa_fisica", undefined]);
  });
});

describe("planilha", () => {
  it("acha o cabeçalho depois de títulos, reconhece nomes variados e informa o que ignorou", () => {
    const r = readClientTable([["Relação de empresas"], [], ["Cód.", "Razão Social", "CNPJ/CPF", "Município", "Honorário"], ["12", "Sol Ltda", CNPJ, "Crato", "500"], ["", "", "", "", ""]])!;
    expect(r.recognized.sort()).toEqual(["city", "document", "externalCode", "legalName"]);
    expect(r.ignored).toEqual(["Honorário"]);
    expect(r.rows).toEqual([{ line: 4, draft: { externalCode: "12", legalName: "Sol Ltda", document: CNPJ, city: "Crato" } }]);
  });
  it("sem documento ou nome no cabeçalho: não reconhece", () => {
    expect(readClientTable([["Nome", "Telefone"], ["Ana", "1"]])).toBeNull();
  });
  it("o modelo que o portal oferece é lido sem erro", () => {
    const r = readClientTable(parseCsv(importTemplateCsv()))!;
    expect(r.ignored).toEqual([]);
    expect(reviewImport(r.rows.map((x) => x.draft), new Set())[0].situation).toBe("novo");
  });
  it("situação: novo, repetido no arquivo, já cadastrado e erro", () => {
    const rows = [{ document: CNPJ, tradeName: "A1" }, { document: "11.222.333/0001-81", tradeName: "A1 de novo" }, { document: CPF, tradeName: "Zé" }, { document: "9", tradeName: "X1" }];
    expect(reviewImport(rows, new Set([CPF])).map((r) => r.situation)).toEqual(["novo", "repetido", "existente", "erro"]);
  });
  it("lê .xlsx com CNPJ numérico e CSV do Excel em Windows-1252", async () => {
    const book = new ExcelJS.Workbook();
    book.addWorksheet("Capa").addRow(["Relatório"]);
    const s = book.addWorksheet("Clientes");
    s.addRow(["CNPJ", "Nome fantasia"]);
    s.addRow([360305000104, "Banco"]);
    const x = await readClientsFile("c.xlsx", Buffer.from(await book.xlsx.writeBuffer()));
    expect(x.rows[0].draft).toEqual({ document: "360305000104", tradeName: "Banco" });
    const csv = await readClientsFile("c.csv", Buffer.from(`Razão Social;CNPJ\r\nPadaria São José;${CNPJ}\r\n`, "latin1"));
    expect(csv.rows[0].draft.legalName).toBe("Padaria São José");
  });
  it("honorário calculado por fórmula no Excel: 380 × 1,0462 é 397,56, e não 397.556", async () => {
    const book = new ExcelJS.Workbook();
    const s = book.addWorksheet("Honorários");
    s.addRow(["CNPJ", "Atual", "Reajuste", "Honorário"]);
    // 1,005 × 100 dá 100,49999999999999: quinze algarismos, como o Excel mostra.
    for (const [document, base, times] of [[CNPJ, 380, 1.0462], [CPF, 1.005, 100], ["191", 1200, 1]] as const) s.addRow([document, base, times, { formula: "B2*C2", result: base * times }]);
    const rows = (await readSheet("honorarios.xlsx", Buffer.from(await book.xlsx.writeBuffer()), readFeeTable))!;
    expect(rows.map((r) => r.amount)).toEqual(["397,556", "100,5", "1200"]);
    const clients = [CNPJ, CPF].map((document) => ({ id: document, document, tradeName: "", legalName: "", status: "ativo" as const }));
    expect(matchFees(rows, clients).map((m) => m.amount)).toEqual([397.56, 100.5, undefined]);
  });
  it("a planilha no limite de clientes, com sessenta colunas, é lida em segundos", async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Clientes");
    const others = Array.from({ length: 58 }, (_, c) => `Coluna ${c}`);
    sheet.addRow(["CNPJ", "Nome fantasia", ...others]);
    for (let r = 0; r < MAX_IMPORT_ROWS; r++) sheet.addRow([CNPJ, `Cliente ${r}`, ...others]);
    const data = Buffer.from(await book.xlsx.writeBuffer());
    const started = performance.now();
    expect((await readClientsFile("c.xlsx", data)).rows).toHaveLength(MAX_IMPORT_ROWS);
    expect(performance.now() - started).toBeLessThan(5_000);
  }, 60_000);
  it("abas quase vazias, com um valor lá no fim, não enchem a memória; o número da linha continua certo", async () => {
    const book = new ExcelJS.Workbook();
    for (let i = 1; i <= 40; i++) {
      const sheet = book.addWorksheet(`Aba ${i}`);
      sheet.getCell("A1").value = "x";
      sheet.getCell("BH2201").value = "x";
    }
    const clients = book.addWorksheet("Clientes");
    clients.getRow(3).values = ["CNPJ", undefined, "Nome fantasia"];
    clients.getRow(2000).values = [CNPJ, undefined, "Padaria"];
    const data = Buffer.from(await book.xlsx.writeBuffer());
    const before = process.memoryUsage().heapUsed;
    expect((await readClientsFile("c.xlsx", data)).rows).toEqual([{ line: 2000, draft: { document: CNPJ, tradeName: "Padaria" } }]);
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(200_000_000);
  }, 60_000);
  it("recusa formato errado e arquivo sem as colunas, com orientação", async () => {
    await expect(readClientsFile("c.xls", Buffer.from("x"))).rejects.toThrow(/xlsx/);
    await expect(readClientsFile("c.xlsx", Buffer.from("não é zip, é só um texto qualquer"))).rejects.toThrow(/planilha do Excel/);
    await expect(readClientsFile("c.csv", Buffer.from("a;b\n1;2"))).rejects.toThrow(/CPF ou CNPJ/);
  });
});

it("busca sem acento e por documento com máscara; etiqueta e regime que falta", () => {
  const rows = [{ tradeName: "Padaria São José", document: CNPJ, status: "ativo" as const, taxRegime: "simples" as const }, { tradeName: "Zé", document: CPF, status: "inativo" as const }];
  expect(filterOfficeClients(rows, { q: "sao jose" })).toHaveLength(1);
  expect(filterOfficeClients(rows, { q: "529.982" })).toHaveLength(1);
  expect(filterOfficeClients(rows, { status: "ativo", regime: "mei" })).toHaveLength(0);
  expect(filterOfficeClients(rows, { regime: "sem" })).toEqual([rows[1]]);
  const tagged = { ...rows[0], tags: ["Tem folha"] };
  expect(filterOfficeClients([...rows, tagged], { tag: "tem  FOLHA" })).toEqual([tagged]);
});
