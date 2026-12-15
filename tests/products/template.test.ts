/**
 * Modelo de planilha de cadastro de produtos gerado pelo INTEROS (botão "Baixar modelo"), em branco e com o cadastro
 * atual. A garantia principal: baixar a planilha e importá-la sem mudar nada não muda nada (só o que o Leia-me avisa).
 */
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { suggestProductCode } from "@/domain/products/code";
import { compareCodes } from "@/domain/erp/catalog";
import { blankTemplateContent, currentTemplateContent, type ExportVisibility } from "@/server/products/import/export";
import { toDateKey } from "@/server/products/import/cells";
import { MAP_SHEET, MODULES, PACKAGES, PRODUCTS, TEMPLATE_VERSION, columnIndex } from "@/server/products/import/layout";
import { buildImportPlan, planHasErrors, toPreview, type ImportState } from "@/server/products/import/plan";
import { buildProductTemplate } from "@/server/products/import/template";
import type { ImportPlan, WorkbookData } from "@/server/products/import/types";
import { MAX_IMPORT_FILE_BYTES, readImportWorkbook } from "@/server/products/import/workbook";
import { ALL, C1, C2, C3, C4, CATALOG, GENERATED_AT, NONE, UNITS, emptyState, notSellable, richState } from "./template-fixtures";

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------

function plan(data: WorkbookData, state: ImportState): ImportPlan {
  return buildImportPlan(data, state, { fileName: "cadastro.xlsx", fileHash: "f".repeat(64), can: () => true });
}

async function download(state: ImportState, visibility: ExportVisibility = ALL) {
  const content = currentTemplateContent(state, CATALOG, visibility, GENERATED_AT);
  const buffer = await buildProductTemplate(content);
  return { content, buffer, data: await readImportWorkbook(buffer) };
}

const errorsOf = (p: ImportPlan) => p.issues.filter((i) => i.severity === "error").map((i) => `${i.sheet}:${i.row ?? ""}:${i.column ?? ""} ${i.message}`);
const entriesOf = (p: ImportPlan) => [...p.templates, ...p.products, ...p.items, ...p.modules, ...p.packages];
const changedOf = (p: ImportPlan) => entriesOf(p).filter((e) => e.kind !== "unchanged");
const cellOf = (data: WorkbookData, sheet: string, row: number, col: string) => data.sheets[sheet]?.rows[row - 1]?.[columnIndex(col)] ?? null;

async function excelOf(buffer: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  return wb;
}

function sheetText(ws: ExcelJS.Worksheet): string {
  const lines: string[] = [];
  ws.eachRow((row) => row.eachCell((cell) => lines.push(cell.text)));
  return lines.join("\n");
}

/** Texto da nota da célula (ao ler o arquivo, o ExcelJS devolve a nota como objeto com trechos). */
function noteOf(cell: ExcelJS.Cell): string {
  const note = cell.note as string | { texts?: { text: string }[] } | undefined;
  return typeof note === "string" ? note : (note?.texts ?? []).map((t) => t.text).join("");
}

// ---------------------------------------------------------------------------
// Ida e volta
// ---------------------------------------------------------------------------

describe("modelo com o cadastro atual", () => {
  it("baixar e importar sem mudar nada não muda nada (só o código sugerido para o produto que não tinha)", async () => {
    const state = richState();
    const { buffer, data } = await download(state);
    expect(buffer.length).toBeLessThan(MAX_IMPORT_FILE_BYTES);

    const result = plan(data, state);
    expect(errorsOf(result)).toEqual([]);
    expect(result.sheetCatalogVersion).toBe(CATALOG.version);
    expect(result.products.map((e) => e.label)).toEqual(["ERP-WEB · ERP Web", "PDV-TOUCH · PDV Touch", "CERTIFICADO-DIGITAL-A1 · Certificado Digital A1", "CONSULTORIA · Consultoria avulsa"]);
    expect(result.templates.map((e) => e.label)).toEqual(["Implantação ERP"]);
    expect(result.items.map((e) => e.label)).toEqual(["Etiqueta adesiva", "Impressora térmica"]);
    expect(result.modules.map((e) => e.code)).toEqual([C1, C2, C3, C4].sort(compareCodes));
    expect(result.packages.map((e) => e.label)).toEqual(["Varejo essencial", "Escritório básico"]);

    expect(changedOf(result).map((e) => ({ label: e.label, changes: e.changes }))).toEqual([
      { label: "CERTIFICADO-DIGITAL-A1 · Certificado Digital A1", changes: [{ field: "Código", from: "—", to: "CERTIFICADO-DIGITAL-A1" }] },
    ]);
    expect(result.products[2]).toMatchObject({ kind: "update", id: "p3", matchedBy: "encontrado pelo nome; recebe o código CERTIFICADO-DIGITAL-A1" });
    expect(toPreview(result).changes).toBe(1);
  });

  it("valores no vocabulário do leitor: percentual como fração, NCM formatado, data futura, segmentos e fases na ordem", async () => {
    const { data } = await download(richState());
    const product = (col: string) => cellOf(data, PRODUCTS.sheet, PRODUCTS.firstRow, col);
    expect(product(PRODUCTS.columns.commissionSetup.col)).toBe(0.125);
    expect(product(PRODUCTS.columns.portalDiscount.col)).toBe(0.1);
    expect(product(PRODUCTS.columns.serviceCode.col)).toBe("1.05");
    expect(product(PRODUCTS.columns.template.col)).toBe("Implantação ERP");
    expect(cellOf(data, PRODUCTS.sheet, PRODUCTS.firstRow + 1, PRODUCTS.columns.ncm.col)).toBe("8471.50.10");
    // Produto sem código: sugestão a partir do nome.
    expect(cellOf(data, PRODUCTS.sheet, PRODUCTS.firstRow + 2, PRODUCTS.columns.code.col)).toBe("CERTIFICADO-DIGITAL-A1");

    const moduleRow = (code: string) => {
      for (let row = MODULES.firstRow; row <= MODULES.lastRow; row++) if (cellOf(data, MODULES.sheet, row, MODULES.columns.code.col) === code) return row;
      throw new Error(`módulo ${code} fora da planilha`);
    };
    const moduleCell = (code: string, key: keyof typeof MODULES.columns) => cellOf(data, MODULES.sheet, moduleRow(code), MODULES.columns[key].col);
    expect(moduleCell(C1, "name")).toBe("PDV Plus");
    expect(moduleCell(C1, "segments")).toBe("Varejo + Escritório contábil");
    expect(moduleCell(C2, "name")).toBeNull();
    expect(toDateKey(moduleCell(C2, "validFrom"))).toBe("2027-01-01");
    expect(moduleCell(C4, "status")).toBe("À venda");
    expect(moduleCell(C4, "model")).toBeNull();
    expect(moduleCell(notSellable, "status")).toBeNull();

    // Pacotes: cadastrados primeiro (à venda, em definição, descontinuados); os que não voltariam iguais vêm com Não.
    const use = PACKAGES.columns.map((col) => [cellOf(data, PACKAGES.sheet, PACKAGES.rows.name.row, col), cellOf(data, PACKAGES.sheet, PACKAGES.rows.use.row, col)]);
    expect(use.slice(0, 4)).toEqual([
      ["Varejo essencial", "Sim"],
      ["Escritório básico", "Sim"],
      ["Pacote cancelado", "Não"],
      ["Pacote legado", "Não"],
    ]);
    // Pacotes de partida ainda não criados, sempre com Não (o "Varejo essencial" já existe).
    const starters = use.slice(4).filter(([name]) => name !== null);
    expect(starters.length).toBeGreaterThan(0);
    expect(starters.every(([name, flag]) => name !== "Varejo essencial" && flag === "Não")).toBe(true);
    expect(cellOf(data, PACKAGES.sheet, PACKAGES.rows.contract.row, "G")).toBe("ERP-WEB");
  });

  it("o Leia-me resume o que veio e avisa o que ficou de fora", async () => {
    const { content, buffer } = await download(richState());
    expect(content.summary).toBe("4 produtos, 2 equipamentos, 1 roteiro de implantação, 4 fichas de módulos e 2 pacotes");
    const expected = [
      "1 produto ainda não tinha código e recebeu uma sugestão a partir do nome (Certificado Digital A1 → CERTIFICADO-DIGITAL-A1)",
      "1 roteiro não tem tarefa nem item de checklist (Roteiro em branco)",
      "1 item de estoque ativo não está ligado a nenhum produto da planilha e ficou de fora da aba Equipamentos (Leitor de código de barras)",
      `O módulo ${notSellable} `,
      `O preço de ${C4} `,
      'O pacote "Pacote legado" tem na versão atual 1 módulo fora do catálogo do ERP em uso (99.99)',
      'O pacote "Pacote cancelado" não tem versão de preço ativa',
    ];
    for (const text of expected) expect(content.warnings.some((w) => w.includes(text)), text).toBe(true);
    expect(content.warnings).toHaveLength(expected.length);

    const wb = await excelOf(buffer);
    const readme = sheetText(wb.worksheets[0]);
    expect(readme).toContain(content.summary);
    for (const warning of content.warnings) expect(readme).toContain(warning);
    const products = wb.getWorksheet(PRODUCTS.sheet)!;
    expect(noteOf(products.getCell(`${PRODUCTS.columns.code.col}${PRODUCTS.firstRow + 2}`))).toMatch(/^Código sugerido/);
    expect(wb.getWorksheet(MAP_SHEET)!.getCell("B1").value).toBe(TEMPLATE_VERSION);
  });

  it("mudar um valor na planilha baixada mostra só essa mudança", async () => {
    const state = richState();
    const { data } = await download(state);
    data.sheets[PRODUCTS.sheet].rows[PRODUCTS.firstRow - 1][columnIndex(PRODUCTS.columns.monthly.col)] = 389.9;
    const result = plan(data, state);
    expect(errorsOf(result)).toEqual([]);
    const changed = changedOf(result).filter((e) => e.label !== "CERTIFICADO-DIGITAL-A1 · Certificado Digital A1");
    expect(changed.map((e) => [e.label, e.changes.map((c) => c.field)])).toEqual([["ERP-WEB · ERP Web", ["Mensalidade"]]]);
  });

  it("sem permissão de ver uma tela, a parte dela vem vazia e a importação não a altera", async () => {
    const state = richState();
    const { content, data } = await download(state, NONE);
    expect(content.equipment).toEqual([]);
    expect(content.implementation).toEqual([]);
    expect(content.modules.size).toBe(0);
    expect(content.packages).toEqual([]);
    expect(cellOf(data, PRODUCTS.sheet, PRODUCTS.firstRow, PRODUCTS.columns.nature.col)).toBeNull();
    // O roteiro do produto continua na coluna (sem ela, a importação desfaria o vínculo).
    expect(cellOf(data, PRODUCTS.sheet, PRODUCTS.firstRow, PRODUCTS.columns.template.col)).toBe("Implantação ERP");
    expect(content.warnings.filter((w) => w.startsWith("Seu perfil não vê"))).toHaveLength(5);

    const result = plan(data, state);
    expect(errorsOf(result)).toEqual([]);
    expect([result.templates, result.items, result.modules, result.packages]).toEqual([[], [], [], []]);
    expect(changedOf(result).map((e) => e.label)).toEqual(["CERTIFICADO-DIGITAL-A1 · Certificado Digital A1"]);
  });

  it("produto que aponta para um roteiro apagado: a coluna vem vazia e o aviso diz que o vínculo será desfeito", async () => {
    const state = richState();
    state.products[3] = { ...state.products[3], implementationTemplateId: "t-apagado" };
    const { content, data } = await download(state);
    expect(content.warnings.some((w) => w.includes("roteiro de implantação que não existe mais (Consultoria avulsa)"))).toBe(true);
    const result = plan(data, state);
    expect(result.products[3].changes).toEqual([{ field: "Roteiro de implantação", from: "(roteiro removido)", to: "—" }]);
  });
});

// ---------------------------------------------------------------------------
// Modelo em branco
// ---------------------------------------------------------------------------

describe("modelo em branco", () => {
  it("só o catálogo e os pacotes de partida (com Não): importado como veio, não grava nada", async () => {
    const content = blankTemplateContent(CATALOG, GENERATED_AT);
    expect(content.summary).toBeNull();
    expect(content.warnings).toEqual([]);
    const buffer = await buildProductTemplate(content);
    expect(buffer.length).toBeLessThan(MAX_IMPORT_FILE_BYTES);
    const data = await readImportWorkbook(buffer);
    expect(cellOf(data, MAP_SHEET, 1, "B")).toBe(TEMPLATE_VERSION);
    expect(cellOf(data, MAP_SHEET, 1, "D")).toBe(CATALOG.version);
    expect(cellOf(data, MODULES.sheet, MODULES.firstRow, MODULES.columns.code.col)).toBe([...UNITS.keys()].sort(compareCodes)[0]);
    expect(PACKAGES.columns.filter((col) => cellOf(data, PACKAGES.sheet, PACKAGES.rows.name.row, col)).every((col) => cellOf(data, PACKAGES.sheet, PACKAGES.rows.use.row, col) === "Não")).toBe(true);

    const result = plan(data, emptyState());
    expect(planHasErrors(result)).toBe(false);
    expect(entriesOf(result)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Código sugerido
// ---------------------------------------------------------------------------

describe("código sugerido para produto sem código", () => {
  it("vem do nome (sem acento, em maiúsculas, hífen no lugar de espaço) e não repete os já usados", () => {
    expect(suggestProductCode("Certificado Digital A1", new Set())).toBe("CERTIFICADO-DIGITAL-A1");
    expect(suggestProductCode("  Ponto eletrônico (REP) ", new Set())).toBe("PONTO-ELETRONICO-REP");
    expect(suggestProductCode("TEF", new Set(["TEF", "TEF-2"]))).toBe("TEF-3");
    expect(suggestProductCode("!!!", new Set())).toBe("PRODUTO");
    const long = suggestProductCode("Integração com marketplaces e lojas virtuais", new Set());
    expect(long.length).toBeLessThanOrEqual(30);
    expect(long).toBe("INTEGRACAO-COM-MARKETPLACES-E");
    expect(suggestProductCode("Integração com marketplaces e lojas virtuais", new Set([long]))).toMatch(/^INTEGRACAO-COM-MARKETPLACES-2$/);
  });
});
