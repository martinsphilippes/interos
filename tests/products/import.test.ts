/**
 * Importação da planilha de cadastro de produtos (modelo 1.0): leitura das células, conferência do arquivo .xlsx e o
 * plano (o que é criado, alterado ou fica igual; erros, avisos e permissões), sem banco.
 */
import { deflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import type { CommercialModule, PackageVersion, PriceVersion, ProductPackage } from "@/domain/products/commercial";
import type { ImplementationTemplate, Product, StockItem } from "@/domain/types";
import type { PermissionKey } from "@/domain/permissions";
import { quoteUnitsOf, referenceCatalogIndex } from "@/server/products/catalog";
import { SheetReader, cellText, serialToDateKey, toDateKey } from "@/server/products/import/cells";
import { EQUIPMENT, IMPLEMENTATION, MAP_SHEET, MODULES, PRODUCTS, TEMPLATE_VERSION, columnIndex } from "@/server/products/import/layout";
import { buildImportPlan, planDigest, planHasErrors, rowsText, toPreview, type ImportState } from "@/server/products/import/plan";
import type { CellValue, ImportIssue, ImportPlan } from "@/server/products/import/types";
import { assertSafeXlsx, plainValue, readImportWorkbook } from "@/server/products/import/workbook";
import { Sheet } from "./import-fixtures";

const TODAY = "2026-12-15";
const index = referenceCatalogIndex();
const UNITS = quoteUnitsOf(index);
const ACTOR = { id: "u1", name: "Ana" };

function emptyState(overrides: Partial<ImportState> = {}): ImportState {
  return {
    today: TODAY,
    catalogVersion: index.catalog.catalogVersion,
    products: [],
    templates: [],
    stockItems: [],
    modules: [],
    packages: [],
    units: UNITS,
    unitKinds: new Map(index.units.map((u) => [u.code, u.kinds])),
    ...overrides,
  };
}

function plan(sheet: Sheet, state: ImportState = emptyState(), denied: PermissionKey[] = []): ImportPlan {
  return buildImportPlan(sheet.data, state, { fileName: "cadastro.xlsx", fileHash: "f".repeat(64), can: (key) => !denied.includes(key) });
}

const errorsOf = (p: ImportPlan) => p.issues.filter((i) => i.severity === "error");
/** De → para com espaços comuns (o formato de moeda usa espaço não separável). */
const changesOf = (entry: { changes: { field: string; from: string; to: string }[] }) => entry.changes.map((c) => ({ field: c.field, from: c.from.replace(/\s/g, " "), to: c.to.replace(/\s/g, " ") }));
const messages = (issues: ImportIssue[]) => issues.map((i) => `${i.sheet}${i.row ? `:${i.row}` : ""}${i.column ? `:${i.column}` : ""} ${i.message}`);

function existingProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: "p1",
    code: "ERP-WEB",
    name: "ERP Web",
    category: "erp",
    setupPrice: 1500,
    monthlyPrice: 350,
    hardwarePrice: 0,
    billingType: "ambos",
    commission: { setupPct: 10, recurringPct: 5, hardwarePct: 0, recurringReleaseInstallment: 1 },
    active: true,
    order: 1,
    partnerSale: { enabled: false, maxDiscountPct: 0 },
    fiscal: { nature: "software", updatedAt: "2026-01-01T00:00:00Z", updatedBy: "u0" },
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  } as Product;
}

const sellable = [...UNITS.values()].filter((u) => u.sellable && u.requires.length === 0).map((u) => u.code);
const notSellable = [...UNITS.values()].find((u) => !u.sellable)!.code;

// ---------------------------------------------------------------------------
// Células
// ---------------------------------------------------------------------------

describe("células da planilha", () => {
  it("datas: número de série (1900 e 1904), data e texto dd/mm/aaaa", () => {
    expect(serialToDateKey(46371)).toBe("2026-12-15");
    expect(serialToDateKey(46371 - 1462, true)).toBe("2026-12-15");
    expect(toDateKey(new Date(Date.UTC(2026, 11, 15)))).toBe("2026-12-15");
    expect(toDateKey("15/12/2026")).toBe("2026-12-15");
    expect(toDateKey("1/2/2027")).toBe("2027-02-01");
    expect(toDateKey("31/02/2027")).toBeNull();
    expect(cellText(0.1 + 0.2)).toBe("0.3");
  });

  it("percentual guardado como fração vira número do sistema; 25 numa célula sem formato é erro", () => {
    const issues: ImportIssue[] = [];
    const reader = new SheetReader("Produtos", { rows: [[0.25, "2,5%", 25, "1.500,00"]] }, issues);
    expect(reader.percent({ row: 1, col: "A", label: "x" })).toBe(25);
    expect(reader.percent({ row: 1, col: "B", label: "x" })).toBe(2.5);
    expect(reader.percent({ row: 1, col: "C", label: "x" })).toBeUndefined();
    expect(reader.money({ row: 1, col: "D", label: "x" })).toBe(1500);
    expect(issues.map((i) => i.message)).toEqual(["Percentual acima de 100%: digite 25 ou 25% numa célula com formato de percentual."]);
  });

  it("valor da célula do Excel: resultado da fórmula, texto formatado, link e erro", () => {
    expect(plainValue({ formula: "A1*2", result: 4 } as ExcelJS.CellValue)).toBe(4);
    expect(plainValue({ richText: [{ text: "ERP " }, { text: "Web" }] } as ExcelJS.CellValue)).toBe("ERP Web");
    expect(plainValue({ text: "site", hyperlink: "https://x" } as ExcelJS.CellValue)).toBe("site");
    expect(plainValue({ error: "#N/A" } as ExcelJS.CellValue)).toBeNull();
  });

  it("descreve as linhas em faixas", () => {
    expect(rowsText([7])).toBe("linha 7");
    expect(rowsText([10, 8, 9, 15])).toBe("linhas 8 a 10, 15");
  });
});

// ---------------------------------------------------------------------------
// Arquivo
// ---------------------------------------------------------------------------

/** Zip mínimo (deflate), com a opção de declarar um tamanho descompactado falso. */
function zipOf(entries: { name: string; data: Buffer; declaredSize?: number }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const compressed = deflateRawSync(e.data);
    const size = e.declaredSize ?? e.data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, compressed);
    centrals.push(central, name);
    offset += 30 + name.length + compressed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

describe("conferência do arquivo .xlsx", () => {
  it("aceita um zip coerente e recusa o que não é planilha, .xls/protegido e arquivo-bomba", () => {
    expect(() => assertSafeXlsx(zipOf([{ name: "a.xml", data: Buffer.from("<a/>") }]))).not.toThrow();
    expect(() => assertSafeXlsx(Buffer.from("nome;empresa\nAna;X"))).toThrow(/não é uma planilha/);
    expect(() => assertSafeXlsx(Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(100)]))).toThrow(/protegida por senha ou no formato antigo/);
    // 50 MB de zeros: compactado fica pequeno, descompactado passa do limite.
    expect(() => assertSafeXlsx(zipOf([{ name: "sheet.xml", data: Buffer.alloc(50 * 1024 * 1024) }]))).toThrow(/grande demais/);
    // Tamanho declarado mentiroso (diz 10 bytes, descompacta 5 MB): recusado sem descompactar tudo.
    expect(() => assertSafeXlsx(zipOf([{ name: "sheet.xml", data: Buffer.alloc(5 * 1024 * 1024), declaredSize: 10 }]))).toThrow(/corrompida/);
  });

  it("lê as abas do modelo de um .xlsx de verdade (fórmula, texto formatado, data e célula mesclada)", async () => {
    const wb = new ExcelJS.Workbook();
    const map = wb.addWorksheet(MAP_SHEET);
    map.getCell("B1").value = TEMPLATE_VERSION;
    const products = wb.addWorksheet(PRODUCTS.sheet);
    products.getCell("A6").value = { richText: [{ text: "ERP-" }, { text: "WEB" }] };
    products.getCell("F6").value = { formula: "1000+500", result: 1500 };
    products.getCell("D6").value = "Descrição";
    products.mergeCells("D6:E6");
    const modules = wb.addWorksheet(MODULES.sheet);
    modules.getCell("Z7").value = new Date(Date.UTC(2027, 0, 10));
    wb.addWorksheet("Outra aba").getCell("A1").value = "ignorada";
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());

    const data = await readImportWorkbook(buffer);
    expect(Object.keys(data.sheets).sort()).toEqual([MAP_SHEET, MODULES.sheet, PRODUCTS.sheet].sort());
    const row6 = data.sheets[PRODUCTS.sheet].rows[5];
    expect(row6[columnIndex("A")]).toBe("ERP-WEB");
    expect(row6[columnIndex("F")]).toBe(1500);
    expect(row6[columnIndex("D")]).toBe("Descrição");
    expect(row6[columnIndex("E")] ?? null).toBeNull();
    expect(toDateKey(data.sheets[MODULES.sheet].rows[6][columnIndex("Z")])).toBe("2027-01-10");
  });
});

// ---------------------------------------------------------------------------
// Estrutura
// ---------------------------------------------------------------------------

describe("estrutura do modelo", () => {
  it("recusa arquivo sem a aba de controle, de outra versão ou com coluna movida", () => {
    const noMap = new Sheet();
    delete noMap.data.sheets[MAP_SHEET];
    expect(messages(errorsOf(plan(noMap)))[0]).toMatch(/falta a aba de controle/);

    expect(messages(errorsOf(plan(new Sheet().put(MAP_SHEET, 1, "B", "0.9"))))[0]).toMatch(/versão 0.9: este importador lê a versão 1.0/);

    const moved = new Sheet().put(PRODUCTS.sheet, 2, "G", "Hardware (R$) *");
    const result = plan(moved.product(6));
    expect(result.products).toEqual([]);
    expect(messages(errorsOf(result))).toEqual(['Produtos:2:G Cabeçalho diferente do modelo: esperado "Mensalidade (R$) *", encontrado "Hardware (R$) *". Não mova, insira nem apague colunas.']);
  });

  it("planilha sem nada preenchido não grava nada", () => {
    const result = plan(new Sheet());
    expect(planHasErrors(result)).toBe(false);
    expect(toPreview(result).changes).toBe(0);
    expect(messages(result.issues)).toEqual(["Arquivo Nenhuma linha preenchida: não há nada para importar."]);
  });
});

// ---------------------------------------------------------------------------
// Produtos
// ---------------------------------------------------------------------------

describe("produtos", () => {
  it("cria o produto com os valores convertidos (percentual, dinheiro, código em maiúsculas)", () => {
    const result = plan(new Sheet().product(6, { code: "erp-web", commissionSetup: 0.125, portal: "Sim", portalDiscount: 0.1 }));
    expect(errorsOf(result)).toEqual([]);
    expect(result.products).toHaveLength(1);
    const [entry] = result.products;
    expect(entry).toMatchObject({ kind: "create", code: "ERP-WEB", fieldsChanged: true, fiscal: { nature: "software" } });
    expect(entry.fields).toMatchObject({ code: "ERP-WEB", name: "ERP Web", category: "erp", billingType: "ambos", setupPrice: 1500, monthlyPrice: 350, active: true, partnerSale: { enabled: true, maxDiscountPct: 10 } });
    expect(entry.fields.commission).toEqual({ setupPct: 12.5, recurringPct: 5, hardwarePct: 0, recurringReleaseInstallment: 1 });
  });

  it("produto existente (pelo código): só o que mudou aparece, com de → para; igual = sem mudança", () => {
    const state = emptyState({ products: [existingProduct()] });
    const same = plan(new Sheet().product(6), state);
    expect(same.products[0]).toMatchObject({ kind: "unchanged", id: "p1", changes: [] });

    const changed = plan(new Sheet().product(6, { monthly: 390, description: "Gestão completa" }), state);
    expect(changed.products[0]).toMatchObject({ kind: "update", id: "p1", fieldsChanged: true, fiscal: null });
    expect(changesOf(changed.products[0])).toEqual([
      { field: "Descrição", from: "—", to: "Gestão completa" },
      { field: "Mensalidade", from: "R$ 350,00", to: "R$ 390,00" },
    ]);
  });

  it("só o perfil fiscal muda: grava o fiscal sem regravar o produto (e exige a permissão do fiscal, não a de editar produto)", () => {
    const state = emptyState({ products: [existingProduct()] });
    const result = plan(new Sheet().product(6, { ncm: "8471.50.10", nature: "Equipamento (hardware)" }), state, ["admin.produtos.editar"]);
    expect(errorsOf(result)).toEqual([]);
    expect(result.products[0]).toMatchObject({ kind: "update", fieldsChanged: false, fiscal: { nature: "equipamento", ncm: "84715010" } });

    const denied = plan(new Sheet().product(6, { ncm: "8471.50.10" }), state, ["financeiro.faturamento.configuracao.editar"]);
    expect(messages(errorsOf(denied))).toEqual(['Produtos:6:O Seu perfil não tem a permissão "Editar configuração fiscal e perfil fiscal dos produtos" para gravar o perfil fiscal dos produtos.']);
  });

  it("produto antigo sem código é encontrado pelo nome e recebe o código; nome de outro código é erro", () => {
    const byName = plan(new Sheet().product(6), emptyState({ products: [existingProduct({ code: undefined, name: "erp  web" })] }));
    expect(byName.products[0]).toMatchObject({ kind: "update", id: "p1", matchedBy: "encontrado pelo nome; recebe o código ERP-WEB" });
    expect(changesOf(byName.products[0])).toContainEqual({ field: "Código", from: "—", to: "ERP-WEB" });

    const clash = plan(new Sheet().product(6), emptyState({ products: [existingProduct({ code: "ERP-OLD" })] }));
    expect(messages(errorsOf(clash))).toEqual(["Produtos:6:A Já existe o produto \"ERP Web\" com o código ERP-OLD: use esse código na planilha ou outro nome."]);
  });

  it("código e nome repetidos na planilha, roteiro desconhecido e permissão de criar", () => {
    const sheet = new Sheet().product(6).product(7, { name: "Outro" }).product(8, { code: "OUTRO", name: "erp web" }).product(9, { code: "TEF", name: "TEF", template: "Roteiro X" });
    expect(messages(errorsOf(plan(sheet)))).toEqual([
      "Produtos:7:A Código repetido (já usado na linha 6).",
      "Produtos:8:B Nome repetido (já usado na linha 6).",
      'Produtos:9:M O roteiro "Roteiro X" não está na aba Implantação nem cadastrado no INTEROS (o nome precisa ser igual).',
    ]);
    expect(messages(errorsOf(plan(new Sheet().product(6), emptyState(), ["admin.produtos.criar"])))).toEqual(['Produtos:6 Seu perfil não tem a permissão "Criar produto" para criar produtos.']);
  });
});

// ---------------------------------------------------------------------------
// Roteiros de implantação
// ---------------------------------------------------------------------------

describe("roteiros de implantação", () => {
  const steps = (sheet: Sheet, template = "Implantação ERP") =>
    sheet
      .row(IMPLEMENTATION, 8, { template, phase: "Configuração", kind: "Tarefa", description: "Cadastrar produtos", due: 3, required: "Sim", role: "Implantação" })
      .row(IMPLEMENTATION, 9, { template, phase: "Kickoff", kind: "Tarefa", description: "Reunião de início", due: 1, required: "Sim" })
      .row(IMPLEMENTATION, 10, { template: template.toUpperCase(), phase: "Kickoff", kind: "Item de checklist", description: "Contrato assinado", required: "Não" });

  it("agrupa as linhas pelo nome, ordena as fases e usa o prazo do produto", () => {
    const result = plan(steps(new Sheet().product(6, { template: "Implantação ERP", implementationDays: 20 })));
    expect(errorsOf(result)).toEqual([]);
    expect(result.templates).toHaveLength(1);
    const [entry] = result.templates;
    expect(entry).toMatchObject({ kind: "create", label: "Implantação ERP", where: "linhas 8 a 10" });
    expect(entry.input.totalDays).toBe(20);
    expect(entry.input.phases.map((p) => [p.key, p.tasks.length, p.checklist.length])).toEqual([
      ["kickoff", 1, 1],
      ["configuracao", 1, 0],
    ]);
    expect(messages(result.issues)).toContain('Implantação:10:A Grafia diferente do roteiro "Implantação ERP" (vale a da primeira linha).');
  });

  it("roteiro igual ao cadastrado não muda; tarefa diferente vira alteração", () => {
    const first = plan(steps(new Sheet().product(6, { template: "Implantação ERP", implementationDays: 20 })));
    const existing = { id: "t1", ...first.templates[0].input, createdAt: "", updatedAt: "" } as unknown as ImplementationTemplate;
    const again = plan(steps(new Sheet().product(6, { template: "Implantação ERP", implementationDays: 20 })), emptyState({ templates: [existing] }));
    expect(again.templates[0]).toMatchObject({ kind: "unchanged", id: "t1" });

    const edited = steps(new Sheet().product(6, { template: "Implantação ERP", implementationDays: 20 })).put(IMPLEMENTATION.sheet, 8, "F", 5);
    const changed = plan(edited, emptyState({ templates: [existing] }));
    expect(changed.templates[0].kind).toBe("update");
    expect(changed.templates[0].changes.map((c) => c.field)).toEqual(["Fases, tarefas e checklist"]);
  });
});

// ---------------------------------------------------------------------------
// Equipamentos
// ---------------------------------------------------------------------------

describe("equipamentos", () => {
  const item = (sheet: Sheet, row: number, product: string, extra: Partial<Record<keyof typeof EQUIPMENT.columns, CellValue>> = {}) =>
    sheet.row(EQUIPMENT, row, { product, item: "Impressora térmica", sku: "imp-01", units: 1, serial: "Sim", origin: "Estoque próprio", ...extra });

  it("o mesmo SKU em várias linhas vira um item ligado a vários produtos; campo divergente é aviso", () => {
    const sheet = new Sheet().product(6).product(7, { code: "PDV", name: "PDV" });
    item(sheet, 5, "ERP-WEB", { manufacturer: "Elgin" });
    item(sheet, 6, "PDV", { units: 2, manufacturer: "Bematech" });
    const result = plan(sheet);
    expect(errorsOf(result)).toEqual([]);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ kind: "create", rows: [5, 6], data: { name: "Impressora térmica", sku: "IMP-01", manufacturer: "Elgin", serialControlled: true, origin: "estoque" } });
    expect(result.items[0].links).toEqual([
      { productCode: "ERP-WEB", productId: undefined, units: 1 },
      { productCode: "PDV", productId: undefined, units: 2 },
    ]);
    expect(messages(result.issues)).toContain('Equipamentos:6 Equipamento "Impressora térmica": fabricante diferente da linha 5 (vale o da linha 5).');
  });

  it("item existente (pelo SKU) mantém os vínculos com produtos fora da planilha; série com saldo não muda", () => {
    const stock = {
      id: "s1",
      name: "Impressora térmica",
      sku: "IMP-01",
      unit: "un",
      serialControlled: true,
      origin: "estoque",
      minQuantity: 0,
      products: [{ productId: "p9", productName: "Balcão", units: 1 }],
      onHand: 3,
      reserved: 0,
      avgCost: 100,
      active: true,
      createdBy: "u0",
    } as unknown as StockItem;
    const state = emptyState({ products: [existingProduct()], stockItems: [stock] });
    const result = plan(item(new Sheet().product(6), 5, "ERP-WEB"), state);
    expect(errorsOf(result)).toEqual([]);
    expect(result.items[0]).toMatchObject({ kind: "update", id: "s1", keptLinks: [{ productId: "p9", units: 1 }], links: [{ productCode: "ERP-WEB", productId: "p1", units: 1 }] });
    expect(changesOf(result.items[0])).toEqual([{ field: "Produtos vinculados", from: "Balcão ×1", to: "Balcão ×1, ERP Web ×1" }]);

    const serial = plan(item(new Sheet().product(6), 5, "ERP-WEB", { serial: "Não" }), state);
    expect(messages(errorsOf(serial))).toEqual(['Equipamentos:5:I O item "Impressora térmica" tem saldo ou reservas: o controle por nº de série só muda com o item zerado.']);
  });

  it("produto desconhecido e SKU de outro item com o mesmo nome são erros", () => {
    expect(messages(errorsOf(plan(item(new Sheet(), 5, "NAO-EXISTE"))))).toEqual(["Equipamentos:5:A O produto NAO-EXISTE não está na aba Produtos nem cadastrado no INTEROS."]);
    const other = { id: "s2", name: "Impressora térmica", sku: "OUTRO", active: true, products: [], serialControlled: true, origin: "estoque", onHand: 0, reserved: 0 } as unknown as StockItem;
    const clash = plan(item(new Sheet().product(6), 5, "ERP-WEB"), emptyState({ stockItems: [other] }));
    expect(messages(errorsOf(clash))).toEqual(['Equipamentos:5:D Já existe o item "Impressora térmica" com o SKU OUTRO: use esse SKU na planilha ou outro nome.']);
  });
});

// ---------------------------------------------------------------------------
// Módulos do ERP
// ---------------------------------------------------------------------------

function moduleWithPrice(code: string, monthly: number): CommercialModule {
  const price: PriceVersion = { version: 1, model: "fixo", monthly, unitPrice: 0, includedQuantity: 0, unitLabel: null, tiers: [], setup: 0, validFrom: "2026-01-01", validTo: null, reason: "inicial", createdAt: "", createdBy: ACTOR };
  return { id: code, code, name: UNITS.get(code)!.name, summary: null, status: "a_venda", segments: [], requiresCommercial: [], notes: null, prices: [price], createdAt: "", updatedAt: "", updatedBy: ACTOR };
}

describe("módulos do ERP", () => {
  const code = sellable[0];
  const moduleRow = (sheet: Sheet, values: Partial<Record<keyof typeof MODULES.columns, CellValue>>) => sheet.row(MODULES, 7, { code, ...values });

  it("ficha nova e preço fixo; igual ao cadastrado = sem versão nova", () => {
    const result = plan(moduleRow(new Sheet(), { status: "À venda", model: "Mensalidade fixa", monthly: 49.9 }));
    expect(errorsOf(result)).toEqual([]);
    expect(result.modules[0]).toMatchObject({ kind: "create", code, ficha: { status: "a_venda", name: UNITS.get(code)!.name }, price: { model: "fixo", monthly: 49.9, validFrom: TODAY } });

    const same = plan(moduleRow(new Sheet(), { status: "À venda", model: "Mensalidade fixa", monthly: 49.9 }), emptyState({ modules: [moduleWithPrice(code, 49.9)] }));
    expect(same.modules[0]).toMatchObject({ kind: "unchanged", ficha: null, price: null });

    const raised = plan(moduleRow(new Sheet(), { status: "À venda", model: "Mensalidade fixa", monthly: 59.9 }), emptyState({ modules: [moduleWithPrice(code, 49.9)] }));
    expect(raised.modules[0]).toMatchObject({ kind: "update", ficha: null, price: { monthly: 59.9 } });
    expect(changesOf(raised.modules[0])).toEqual([{ field: "Preço", from: "R$ 49,90/mês (desde 01/01/2026)", to: "R$ 59,90/mês a partir de 15/12/2026" }]);
  });

  it("à venda exige módulo vendável no ERP e preço; data no passado é erro; preço exige a permissão de precificar", () => {
    const unsellable = plan(new Sheet().row(MODULES, 7, { code: notSellable, status: "À venda", model: "Mensalidade fixa", monthly: 10 }));
    expect(messages(errorsOf(unsellable))).toEqual(["Módulos ERP:7:I O ERP ainda não vende este módulo (não homologado): use Em definição ou Sob consulta."]);
    expect(messages(errorsOf(plan(moduleRow(new Sheet(), { status: "À venda" }))))).toEqual(["Módulos ERP:7:M Obrigatório para À venda: o módulo ainda não tem preço no INTEROS."]);
    expect(messages(errorsOf(plan(moduleRow(new Sheet(), { status: "Em definição", model: "Mensalidade fixa", monthly: 10, validFrom: "01/12/2026" }))))).toEqual([
      "Módulos ERP:7:Z Data no passado: o preço vale de hoje em diante.",
    ]);
    expect(messages(errorsOf(plan(moduleRow(new Sheet(), { status: "Em definição", model: "Mensalidade fixa", monthly: 10 }), emptyState(), ["admin.produtos.modulos.precificar"])))).toEqual([
      'Módulos ERP:7:M Seu perfil não tem a permissão "Criar e cancelar versões de preço dos módulos do ERP" para criar versões de preço dos módulos.',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Pacotes
// ---------------------------------------------------------------------------

function existingPackage(units: string[], monthly: number): ProductPackage {
  const version: PackageVersion = { version: 1, units, monthly, setup: 0, validFrom: "2026-01-01", validTo: null, reason: "inicial", createdAt: "", createdBy: ACTOR };
  return { id: "k1", name: "Varejo essencial", segment: "varejo", description: null, status: "rascunho", basedOn: null, versions: [version], createdAt: "", updatedAt: "", updatedBy: ACTOR };
}

describe("pacotes do ERP", () => {
  const units = sellable.slice(0, 2);

  it("pacote novo à venda: cria a versão 1 e grava a situação depois", () => {
    const result = plan(new Sheet().pkg("F", { name: "Varejo essencial", segment: "Varejo", status: "À venda", monthly: 299 }, units));
    expect(errorsOf(result)).toEqual([]);
    expect(result.packages[0]).toMatchObject({ kind: "create", infoChanged: true, info: { name: "Varejo essencial", segment: "varejo", status: "a_venda" }, version: { units: [...units].sort(), monthly: 299, setup: 0, validFrom: TODAY }, partner: null });
  });

  it("pacote existente igual não muda; preço novo cria versão; nome sem acento/caixa casa", () => {
    const state = emptyState({ packages: [existingPackage([...units].sort(), 299)] });
    const same = plan(new Sheet().pkg("F", { name: "VAREJO ESSENCIAL", segment: "Varejo", status: "Em definição", monthly: 299 }, units), state);
    expect(same.packages[0]).toMatchObject({ kind: "update", infoChanged: true, version: null });
    expect(changesOf(same.packages[0])).toEqual([{ field: "Nome", from: "Varejo essencial", to: "VAREJO ESSENCIAL" }]);

    const unchanged = plan(new Sheet().pkg("F", { name: "Varejo essencial", segment: "Varejo", status: "Em definição", monthly: 299 }, units), state);
    expect(unchanged.packages[0]).toMatchObject({ kind: "unchanged", version: null, infoChanged: false, partner: null });

    const repriced = plan(new Sheet().pkg("F", { name: "Varejo essencial", segment: "Varejo", status: "Em definição", monthly: 329 }, units), state);
    expect(repriced.packages[0]).toMatchObject({ kind: "update", version: { monthly: 329 } });
  });

  it("portal exige produto do contrato ERP e ativo; coluna com Usar = Não é ignorada", () => {
    const inactive = existingProduct({ active: false });
    const result = plan(new Sheet().pkg("F", { name: "Varejo essencial", segment: "Varejo", status: "Em definição", monthly: 299, portal: "Sim", contract: "ERP-WEB" }, units), emptyState({ products: [inactive] }));
    expect(messages(errorsOf(result))).toEqual(["Pacotes ERP:13:F O produto do contrato (ERP Web) precisa estar ativo."]);

    const skipped = plan(new Sheet().pkg("F", { use: "Não", name: "Varejo essencial" }, units));
    expect(skipped.packages).toEqual([]);
    expect(planHasErrors(skipped)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Impressão digital e prévia
// ---------------------------------------------------------------------------

describe("impressão digital do plano e prévia", () => {
  it("mesmo arquivo e mesmo cadastro = mesma impressão; cadastro mudou = outra (a gravação pede prévia nova)", () => {
    const sheet = new Sheet().product(6, { monthly: 390 });
    const state = emptyState({ products: [existingProduct()] });
    const a = planDigest(plan(sheet, state));
    expect(planDigest(plan(sheet, emptyState({ products: [existingProduct()] })))).toBe(a);
    expect(planDigest(plan(sheet, emptyState({ products: [existingProduct({ monthlyPrice: 370 })] })))).toBe(a);
    expect(planDigest(plan(sheet, emptyState({ products: [existingProduct({ id: "p2" })] })))).not.toBe(a);
    expect(planDigest(plan(sheet, { ...state, today: "2026-12-16" }))).not.toBe(a);
  });

  it("a prévia conta o que muda e leva as observações da equipe, sem os dados de gravação", () => {
    const sheet = new Sheet().product(6, { notes: "Conferir preço com o comercial" }).product(7, { code: "TEF", name: "TEF", category: "TEF" });
    const preview = toPreview(plan(sheet, emptyState({ products: [existingProduct()] })));
    expect(preview.sections.find((s) => s.key === "products")?.counts).toEqual({ create: 1, update: 0, unchanged: 1 });
    expect(preview.changes).toBe(1);
    expect(preview.notes).toEqual([{ sheet: "Produtos", where: "linha 6", label: "ERP-WEB · ERP Web", text: "Conferir preço com o comercial" }]);
    expect(JSON.stringify(preview)).not.toContain("commission");
    expect(preview.planHash).toMatch(/^[0-9a-f]{64}$/);
  });
});
