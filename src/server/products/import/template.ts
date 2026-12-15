/**
 * Gerador do modelo de planilha de cadastro de produtos (versão 1.0), em branco ou já com o cadastro atual do INTEROS
 * (export.ts monta o conteúdo). É o mesmo arquivo que a importação lê: as colunas importadas saem nas letras e com os
 * cabeçalhos de layout.ts, e a geração para com erro se algo sair do lugar (o arquivo nunca sai ilegível para o
 * importador).
 *
 * Abas: Leia-me (como preencher, situação do preenchimento e avisos do arquivo), Produtos, Equipamentos, Implantação,
 * Módulos ERP (uma linha por unidade do catálogo do ERP em uso), Pacotes ERP (um pacote por coluna), Listas (valores
 * das listas suspensas, oculta) e _mapa_importacao (versão do modelo e dicionário de dados, oculta).
 */
import ExcelJS from "exceljs";
import { PRODUCT_CATEGORIES, PRODUCT_CATEGORY_LABELS, ROLE_LABELS } from "@/domain/constants";
import { CERTIFICATE_HOLDER_LABELS, CERTIFICATE_MEDIA_LABELS } from "@/domain/certificates";
import { PRODUCT_FISCAL_NATURE_LABELS } from "@/domain/fiscal";
import {
  COMMERCIAL_SEGMENTS,
  COMMERCIAL_SEGMENT_LABELS,
  COMMERCIAL_STATUS_LABELS,
  PACKAGE_STATUS_LABELS,
  PRICE_MODEL_LABELS,
  QUANTITY_UNIT_SUGGESTIONS,
} from "@/domain/products/commercial";
import { ERP_PACKAGES } from "@/domain/erp/packages";
import { STOCK_ORIGIN_LABELS } from "@/domain/stock";
import { IMPLEMENTATION_PHASES } from "@/domain/types";
import { IMPLEMENTATION_PHASE_LABELS } from "@/components/clients/labels";
import { BILLING_LABELS, EQUIPMENT, IMPLEMENTATION, ITEM_KIND_LABELS, MAP_SHEET, MODULES, NO_STARTER, PACKAGES, PRODUCTS, SHEET, TEMPLATE_VERSION, type PackageRowKey, type TableLayout } from "./layout";
import {
  COLOR,
  ERR_STYLE,
  FMT,
  FONT,
  OK_STYLE,
  addRule,
  argb,
  columnLetter,
  columnRange,
  font,
  protect,
  quoted,
  solid,
  writeRow,
  type Column,
  type FillValue,
  type TableInfo,
} from "./template-kit";
import {
  MODULE_HAS_PRICE_COL,
  equipmentSheet,
  implementationSheet,
  modulesSheet,
  packagesSheet,
  productsSheet,
  type CatalogUnitRow,
  type EquipmentKey,
  type ImplementationKey,
  type ModuleKey,
  type PackageFill,
  type ProductKey,
} from "./template-sheets";

export type { CatalogUnitRow, PackageFill } from "./template-sheets";

/** Valores de uma linha (por chave da coluna em layout.ts) e notas de célula. */
export interface RowFill<K extends string> {
  values: Partial<Record<K, FillValue>>;
  notes?: Partial<Record<K, string>>;
}

export interface ModuleFill extends RowFill<ModuleKey> {
  /** O módulo já tem preço no INTEROS: À venda sem preço na planilha mantém o atual (a Conferência não acusa). */
  hasPrice: boolean;
}

export interface TemplateContent {
  /** Data e hora da geração, no fuso da operação (dd/mm/aaaa hh:mm). */
  generatedAt: string;
  catalog: { version: string; source: "erp" | "referencia" };
  /** Unidades do catálogo do ERP em uso, em ordem de código. */
  units: CatalogUnitRow[];
  products: RowFill<ProductKey>[];
  equipment: RowFill<EquipmentKey>[];
  implementation: RowFill<ImplementationKey>[];
  /** Ficha e preço por código de unidade. */
  modules: ReadonlyMap<string, ModuleFill>;
  /** Até 10 pacotes, na ordem das colunas F a O. */
  packages: PackageFill[];
  /** Resumo do cadastro que veio no arquivo; null = modelo em branco. */
  summary: string | null;
  /** O que o arquivo não conseguiu trazer (ou trouxe com sugestão) e o que fazer. */
  warnings: string[];
}

/** Quantas unidades do catálogo cabem na aba Módulos ERP e na matriz de Pacotes ERP (com uma linha por área). */
export function unitCapacity(units: readonly CatalogUnitRow[]): number {
  const moduleRows = MODULES.lastRow - MODULES.firstRow + 1;
  const matrixRows = PACKAGES.matrixLastRow - PACKAGES.matrixFirstRow + 1;
  let fit = 0;
  let rows = 0;
  let lastArea: string | null = null;
  for (const u of units) {
    const need = u.area !== lastArea ? 2 : 1;
    if (fit + 1 > moduleRows || rows + need > matrixRows) break;
    rows += need;
    fit += 1;
    lastArea = u.area;
  }
  return fit;
}

// ---------------------------------------------------------------------------
// Listas (aba oculta) e nomes definidos
// ---------------------------------------------------------------------------

const entries = <K extends string>(labels: Readonly<Record<K, string>>): [string, string][] => (Object.entries(labels) as [K, string][]).map(([k, v]) => [v, k]);

/** Combinações de segmentos para "Oferecer para" (uma, duas ou as três). */
function segmentCombos(): [string, string][] {
  const keys = [...COMMERCIAL_SEGMENTS];
  const combos: (typeof keys)[] = [];
  for (let mask = 1; mask < 1 << keys.length; mask++) combos.push(keys.filter((_, i) => mask & (1 << i)));
  return combos.sort((a, b) => a.length - b.length).map((list) => [list.map((k) => COMMERCIAL_SEGMENT_LABELS[k]).join(" + "), list.join(",")]);
}

function listsSheet(ws: ExcelJS.Worksheet, wb: ExcelJS.Workbook): void {
  const lists: [string, [string, string][]][] = [
    ["lst_categorias", PRODUCT_CATEGORIES.map((k) => [PRODUCT_CATEGORY_LABELS[k], k])],
    ["lst_cobranca", entries(BILLING_LABELS)],
    ["lst_simnao", [["Sim", "true"], ["Não", "false"]]],
    ["lst_natureza", entries(PRODUCT_FISCAL_NATURE_LABELS)],
    ["lst_midia", entries(CERTIFICATE_MEDIA_LABELS)],
    ["lst_titular", entries(CERTIFICATE_HOLDER_LABELS)],
    ["lst_origem", entries(STOCK_ORIGIN_LABELS)],
    ["lst_fases", IMPLEMENTATION_PHASES.map((k) => [IMPLEMENTATION_PHASE_LABELS[k], k])],
    ["lst_tipo_item", entries(ITEM_KIND_LABELS)],
    ["lst_papeis", entries(ROLE_LABELS)],
    ["lst_situacao_modulo", entries(COMMERCIAL_STATUS_LABELS)],
    ["lst_segmentos_combo", segmentCombos()],
    ["lst_modelo_preco", entries(PRICE_MODEL_LABELS)],
    ["lst_contado", QUANTITY_UNIT_SUGGESTIONS.map((v) => [v, v])],
    ["lst_segmento", entries(COMMERCIAL_SEGMENT_LABELS)],
    ["lst_situacao_pacote", entries(PACKAGE_STATUS_LABELS)],
    ["lst_pacote_partida", [...ERP_PACKAGES.map((p): [string, string] => [p.name, p.key]), [NO_STARTER, ""]]],
    ["lst_x", [["X", "true"]]],
  ];
  let col = 1;
  for (const [name, items] of lists) {
    const label = columnLetter(col);
    const key = columnLetter(col + 1);
    ws.getCell(`${label}1`).value = name;
    ws.getCell(`${label}1`).font = font(9, { bold: true });
    ws.getCell(`${key}1`).value = "chave no sistema";
    ws.getCell(`${key}1`).font = font(9, { bold: true, color: COLOR.grey });
    items.forEach(([text, value], i) => {
      ws.getCell(`${label}${i + 2}`).value = text;
      ws.getCell(`${key}${i + 2}`).value = value;
    });
    ws.getColumn(label).width = Math.max(14, ...items.map(([text]) => text.length + 2));
    ws.getColumn(key).width = 18;
    wb.definedNames.add(`Listas!${columnRange(label, 2, items.length + 1)}`, name);
    col += 3;
  }
}

// ---------------------------------------------------------------------------
// Leia-me
// ---------------------------------------------------------------------------

interface PanelRange {
  label: string;
  range: string;
}

function readmeSheet(ws: ExcelJS.Worksheet, content: TemplateContent, panel: PanelRange[]): void {
  ws.views = [{ showGridLines: false }];
  ws.getColumn("A").width = 2;
  ws.getColumn("B").width = 30;
  for (const L of ["C", "D", "E", "F"]) ws.getColumn(L).width = 15;
  ws.getColumn("G").width = 46;
  ws.getColumn("H").width = 2;

  const para = (r: number, text: string, options: { size?: number; bold?: boolean; italic?: boolean; color?: string; height?: number; from?: string; to?: string } = {}) => {
    const from = options.from ?? "B";
    ws.mergeCells(`${from}${r}:${options.to ?? "G"}${r}`);
    const cell = ws.getCell(`${from}${r}`);
    cell.value = text;
    cell.font = font(options.size ?? 10, { bold: options.bold, italic: options.italic, color: options.color });
    cell.alignment = { wrapText: true, vertical: "top" };
    if (options.height) ws.getRow(r).height = options.height;
  };
  /** Altura aproximada de um parágrafo de B a G (~120 caracteres por linha). */
  const heightOf = (text: string, perLine = 120) => Math.max(18, Math.ceil(text.length / perLine) * 14 + 4);
  const section = (r: number, text: string) => {
    para(r, text, { size: 12, bold: true, color: COLOR.orange, height: 22 });
    for (const L of ["B", "C", "D", "E", "F", "G"]) ws.getCell(`${L}${r}`).border = { bottom: { style: "medium", color: { argb: argb(COLOR.orange) } } };
  };

  const catalog = `catálogo do ERP Intercert ${content.catalog.version}${content.catalog.source === "referencia" ? " (catálogo de referência do INTEROS)" : ""}`;
  para(2, "INTEROS · Modelo de cadastro de produtos", { size: 18, bold: true, color: COLOR.navy, height: 30 });
  para(3, `Modelo ${TEMPLATE_VERSION} · ${catalog} · gerado em ${content.generatedAt}`, { size: 9, color: COLOR.grey, height: 16 });
  const intro =
    "Este arquivo reúne tudo o que o INTEROS precisa saber de cada produto para usá-lo em propostas, contratos, cobrança, nota fiscal, comissão, implantação, estoque e Portal do Contador. " +
    "Cada coluna corresponde a um campo do sistema: a planilha preenchida é importada direto, sem redigitar.";
  para(5, intro, { height: 44 });
  let r = 6;
  if (content.summary) {
    const text = `Já vem com o cadastro atual do INTEROS (${content.summary}). Altere o que precisar, acrescente linhas e importe em Admin › Produtos › Importar planilha: o que você não alterar continua igual, e a importação não apaga nada.`;
    para(r, text, { bold: true, color: COLOR.navy, height: heightOf(text, 105) });
    r += 1;
  }

  if (content.warnings.length) {
    r += 1;
    section(r, "Avisos deste arquivo");
    r += 1;
    for (const w of content.warnings) {
      para(r, `•  ${w}`, { height: heightOf(w, 115), color: COLOR.warnText });
      r += 1;
    }
  }

  r += 1;
  section(r, "Situação do preenchimento");
  r += 1;
  const headerRow = r;
  ["Aba", "Preenchidos", "OK", "Atenção", "Corrigir"].forEach((h, j) => {
    const c = ws.getCell(headerRow, 2 + j);
    c.value = h;
    c.font = { name: FONT, size: 9.5, bold: true, color: { argb: argb(COLOR.white) } };
    c.fill = solid(COLOR.navy2);
    c.alignment = { horizontal: j ? "center" : "left", vertical: "middle", indent: j ? 0 : 1 };
  });
  const colors = [COLOR.text, COLOR.okText, COLOR.warnText, COLOR.errText];
  const formulas = (range: string) => [
    `SUMPRODUCT(--(LEN(${range})>0))-COUNTIF(${range},"Não será importado")`,
    `COUNTIF(${range},"OK")`,
    `SUMPRODUCT(--(LEFT(${range},7)="Atenção"))`,
    `SUMPRODUCT(--(LEFT(${range},8)="Corrigir"))`,
  ];
  const firstPanel = headerRow + 1;
  panel.forEach(({ label, range }, i) => {
    const row = firstPanel + i;
    const b = ws.getCell(`B${row}`);
    b.value = label;
    b.font = font(10, { bold: true });
    b.alignment = { indent: 1 };
    formulas(range).forEach((formula, j) => {
      const c = ws.getCell(row, 3 + j);
      c.value = { formula };
      c.font = font(10, { bold: true, color: colors[j] });
      c.alignment = { horizontal: "center" };
      c.numFmt = FMT.int;
    });
    for (let j = 2; j <= 6; j++) ws.getCell(row, j).border = { bottom: { style: "thin", color: { argb: argb(COLOR.line) } } };
  });
  const tot = firstPanel + panel.length;
  const totalLabel = ws.getCell(`B${tot}`);
  totalLabel.value = "Total";
  totalLabel.font = font(10, { bold: true });
  totalLabel.alignment = { indent: 1 };
  totalLabel.fill = solid(COLOR.helpFill);
  for (let j = 0; j < 4; j++) {
    const L = columnLetter(3 + j);
    const c = ws.getCell(`${L}${tot}`);
    c.value = { formula: `SUM(${L}${firstPanel}:${L}${tot - 1})` };
    c.font = font(10, { bold: true, color: colors[j] });
    c.alignment = { horizontal: "center" };
    c.fill = solid(COLOR.helpFill);
  }
  const st = tot + 1;
  ws.mergeCells(`B${st}:G${st}`);
  const status = ws.getCell(`B${st}`);
  status.value = {
    formula: `IF(C${tot}=0,"Planilha ainda vazia.",IF(F${tot}>0,"Ainda há "&F${tot}&" cadastro(s) com Corrigir: veja a Conferência de cada aba.","Pronto para importar"&IF(E${tot}>0," (confira os "&E${tot}&" aviso(s) de Atenção).",".")))`,
  };
  status.font = font(10, { bold: true, color: COLOR.navy });
  status.alignment = { wrapText: true, vertical: "middle", indent: 1 };
  ws.getRow(st).height = 22;
  addRule(ws, `B${st}`, `F${tot}>0`, ERR_STYLE);
  addRule(ws, `B${st}`, `AND(C${tot}>0,F${tot}=0)`, OK_STYLE);
  para(st + 1, "Pacotes de partida do ERP ainda não criados no INTEROS vêm com Usar este pacote? = Não e não contam aqui: troque para Sim, ajuste os módulos e dê o preço para usar um deles.", {
    size: 8.5,
    italic: true,
    color: COLOR.grey,
    height: 26,
  });

  r = st + 3;
  section(r, "Como preencher");
  r += 1;
  const steps: [string, string][] = [
    ["1. Produtos", "Uma linha por produto vendido (ERP, TEF, maquininha, certificado, serviços…). O Código é a chave que as outras abas usam. O ERP também precisa da sua linha aqui: é ela que entra no contrato hoje (comissão, implantação e nota)."],
    ["2. Equipamentos", "Só para produtos que levam equipamento físico do estoque. Uma linha por produto × equipamento."],
    ["3. Implantação", "O roteiro (fases, tarefas e checklist) de cada produto que exige implantação. Use o mesmo nome do roteiro na coluna Roteiro de implantação da aba Produtos. Um roteiro pode servir a vários produtos."],
    ["4. Módulos ERP", `Ficha comercial e preço de cada módulo do ERP. Os ${content.units.length} módulos do catálogo já estão listados: preencha só os que vão ser oferecidos agora. As 3 linhas de exemplo mostram os três modelos de preço.`],
    ["5. Pacotes ERP", "Um pacote por coluna. Os já cadastrados vêm preenchidos; os de partida do ERP ainda não criados vêm com os módulos marcados e Usar este pacote? = Não: troque para Sim, ajuste os módulos e dê o preço. Célula vermelha = falta um módulo que aquele exige."],
    ["6. Antes de importar", "Confira a coluna (ou linha) Conferência de cada aba e o quadro acima: nenhuma linha pode ficar com Corrigir. Atenção é só um aviso para revisar."],
    ["7. Importar", "Admin › Produtos › Importar planilha. A prévia mostra o que será criado e alterado (de → para) antes de gravar; importar de novo o mesmo arquivo não duplica nada."],
  ];
  for (const [title, text] of steps) {
    const t = ws.getCell(`B${r}`);
    t.value = title;
    t.font = font(10, { bold: true, color: COLOR.navy });
    t.alignment = { vertical: "top", indent: 1 };
    para(r, text, { from: "C", height: Math.max(30, heightOf(text, 95)) });
    r += 1;
  }

  r += 1;
  section(r, "Legenda");
  r += 1;
  const legend: [string, string, string, string][] = [
    [COLOR.orange, "Nome *", "Obrigatório.", COLOR.white],
    [COLOR.teal, "Condicional", "Obrigatório só em alguns casos (a linha de ajuda explica quando).", COLOR.white],
    [COLOR.navy2, "Opcional", "Preencha se fizer sentido; vazio usa o padrão indicado na ajuda.", COLOR.white],
    [COLOR.grey, "Automático", "Calculado pela planilha ou vindo do catálogo do ERP. Protegido: não precisa (nem dá para) editar.", COLOR.white],
    [COLOR.exampleFill, "Exemplo", "Linhas em itálico azul-claro mostram o formato esperado e não são importadas.", COLOR.muted],
    [COLOR.okFill, "OK", "Linha completa e coerente.", COLOR.okText],
    [COLOR.warnFill, "Atenção", "Aviso: confira, mas não impede a importação.", COLOR.warnText],
    [COLOR.errFill, "Corrigir", "Falta algo obrigatório ou há erro: impede a importação da linha.", COLOR.errText],
  ];
  for (const [fillColor, label, meaning, textColor] of legend) {
    const c = ws.getCell(`B${r}`);
    c.value = label;
    c.fill = solid(fillColor);
    c.font = { name: FONT, size: 9.5, bold: true, color: { argb: argb(textColor) } };
    c.alignment = { horizontal: "center", vertical: "middle" };
    para(r, meaning, { from: "C", height: 18 });
    ws.getCell(`C${r}`).alignment = { wrapText: true, vertical: "middle", indent: 1 };
    r += 1;
  }

  r += 1;
  section(r, "Regras importantes");
  r += 1;
  const rules = [
    "Valores em reais, sem R$ (ex.: 1500 ou 1.500,00). Use 0 quando não houver cobrança daquele tipo.",
    "Percentuais: digite 25 ou 25% (a célula já é de percentual). Datas no formato dd/mm/aaaa.",
    "Ao clicar numa célula aparece uma dica; nas colunas com lista, use a seta para escolher.",
    "Não renomeie abas nem colunas e não insira colunas: a importação lê esta estrutura. Para tirar uma linha, apague o conteúdo dela.",
    "Cada registro é encontrado por uma chave: produto pelo código, equipamento pelo SKU, módulo pelo código, roteiro e pacote pelo nome. Mudar o nome de um roteiro ou de um pacote aqui cria outro: para renomear, use a tela do INTEROS.",
    "Apagar uma linha não apaga nada no INTEROS. Para tirar um produto de venda, use Ativo? = Não; um módulo ou pacote, Situação = Descontinuado.",
    "Preço de módulo e de pacote vale a partir de uma data (hoje ou futura). Para mudar um preço, altere o valor: a importação cria uma versão nova a partir da data informada (vazio = dia da importação).",
    "O saldo do estoque não entra aqui: é lançado no sistema (Operação › Estoque › Entrada) no dia da carga, para não ficar desatualizado.",
    "Regras de comissão por vendedor, por contrato ou com carência ficam no Financeiro (Comissões › Regras); aqui vai só o padrão do produto.",
    "O que não couber nas colunas vai em Observações para o time do INTEROS.",
    "As abas são protegidas sem senha só para evitar apagar fórmulas por engano (Revisão › Desproteger planilha, se precisar).",
  ];
  for (const text of rules) {
    para(r, `•  ${text}`, { height: heightOf(text, 118) });
    r += 1;
  }

  r += 1;
  section(r, "Quem preenche o quê (sugestão)");
  r += 1;
  const who: [string, string][] = [
    ["Produtos — identificação, preço, comissão, portal", "Comercial e Diretoria"],
    ["Produtos — nota fiscal", "Financeiro, com a contabilidade"],
    ["Equipamentos", "Administrativo (estoque)"],
    ["Implantação", "Implantação"],
    ["Módulos ERP e Pacotes ERP", "Diretoria e Comercial"],
  ];
  for (const [area, team] of who) {
    para(r, area, { to: "D", height: 18, bold: true, color: COLOR.navy });
    para(r, team, { from: "E", height: 18 });
    r += 1;
  }

  ws.properties.tabColor = { argb: argb(COLOR.orange) };
  ws.pageSetup.orientation = "portrait";
  ws.pageSetup.fitToPage = true;
  ws.pageSetup.fitToWidth = 1;
  ws.pageSetup.fitToHeight = 0;
}

// ---------------------------------------------------------------------------
// Mapa de importação (oculta): versão do modelo e dicionário de dados
// ---------------------------------------------------------------------------

const PACKAGE_FIELDS: Record<PackageRowKey, string> = {
  use: "(controle: Não = não importar a coluna)",
  name: "product_packages.name",
  segment: "product_packages.segment",
  description: "product_packages.description",
  status: "product_packages.status",
  basedOn: "product_packages.basedOn",
  monthly: "versions[].monthly",
  setup: "versions[].setup",
  validFrom: "versions[].validFrom",
  portal: "partnerSale.enabled",
  contract: "partnerSale.contractProductId (pelo código)",
  discount: "partnerSale.maxDiscountPct (planilha 10% = sistema 10)",
  notes: "(não importado)",
};

function mapSheet(ws: ExcelJS.Worksheet, content: TemplateContent, tables: { sheet: string; info: TableInfo<string> }[], matrix: { first: number; last: number }): void {
  ws.addRow(["Modelo", TEMPLATE_VERSION, "Catálogo do ERP", content.catalog.version, "Gerado em", content.generatedAt]);
  ws.addRow([]);
  const header = ws.addRow(["Aba", "Coluna", "Cabeçalho", "Campo no INTEROS", "Primeira linha de dados", "Última linha de dados"]);
  header.font = font(9, { bold: true });
  for (const { sheet, info } of tables) {
    info.columns.forEach((c: Column<string>) => ws.addRow([sheet, info.letter[c.key], c.header, c.field, info.first, info.last]));
  }
  const cols = PACKAGES.columns;
  for (const [key, def] of Object.entries(PACKAGES.rows) as [PackageRowKey, { row: number; label: string }][]) {
    ws.addRow([PACKAGES.sheet, `${cols[0]}${def.row}:${cols[cols.length - 1]}${def.row}`, def.label, PACKAGE_FIELDS[key], def.row, def.row]);
  }
  ws.addRow([PACKAGES.sheet, `${cols[0]}${matrix.first}:${cols[cols.length - 1]}${matrix.last}`, "Módulos marcados com X (código na coluna A)", "versions[].units", matrix.first, matrix.last]);
  [14, 12, 36, 52, 12, 12].forEach((w, i) => (ws.getColumn(i + 1).width = w));
}

// ---------------------------------------------------------------------------
// Montagem
// ---------------------------------------------------------------------------

/** A aba gerada lê-se exatamente onde o importador lê (letra de cada coluna e primeira linha de dados). */
function assertLayout(layout: TableLayout<string>, info: TableInfo<string>): void {
  for (const [key, def] of Object.entries(layout.columns)) {
    if (info.letter[key] !== def.col) throw new Error(`Modelo de cadastro: a coluna "${def.header}" de ${layout.sheet} saiu em ${info.letter[key] ?? "(nenhuma)"} e o importador lê ${def.col}.`);
  }
  if (info.first !== layout.firstRow || info.last > layout.lastRow) throw new Error(`Modelo de cadastro: as linhas de dados de ${layout.sheet} (${info.first} a ${info.last}) não batem com o importador (${layout.firstRow} a ${layout.lastRow}).`);
}

function fillRows<K extends string>(ws: ExcelJS.Worksheet, info: TableInfo<string>, rows: readonly RowFill<K>[]): void {
  const capacity = info.last - info.first + 1;
  rows.slice(0, capacity).forEach((row, i) => writeRow(ws, info.letter as Record<K, string>, info.first + i, row.values, row.notes));
}

/** Gera o arquivo .xlsx do modelo com o conteúdo dado. */
export async function buildProductTemplate(content: TemplateContent): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "INTEROS";
  wb.title = "INTEROS · Modelo de cadastro de produtos";
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  const readme = wb.addWorksheet("Leia-me");
  const wsProducts = wb.addWorksheet(SHEET.products);
  const wsEquipment = wb.addWorksheet(SHEET.equipment);
  const wsImplementation = wb.addWorksheet(SHEET.implementation);
  const wsModules = wb.addWorksheet(SHEET.modules);
  const wsPackages = wb.addWorksheet(SHEET.packages);
  const wsLists = wb.addWorksheet("Listas", { state: "hidden" });
  const wsMap = wb.addWorksheet(MAP_SHEET, { state: "hidden" });

  listsSheet(wsLists, wb);

  const products = productsSheet(wsProducts);
  assertLayout(PRODUCTS, products);
  fillRows(wsProducts, products, content.products);

  const equipment = equipmentSheet(wsEquipment);
  assertLayout(EQUIPMENT, equipment);
  fillRows(wsEquipment, equipment, content.equipment);

  const implementation = implementationSheet(wsImplementation);
  assertLayout(IMPLEMENTATION, implementation);
  fillRows(wsImplementation, implementation, content.implementation);

  const units = content.units.slice(0, unitCapacity(content.units));
  const modules = modulesSheet(wsModules, units, content.catalog.version);
  assertLayout(MODULES, modules);
  for (const [code, fill] of content.modules) {
    const row = modules.rowOf.get(code);
    if (!row) continue;
    writeRow(wsModules, modules.letter, row, fill.values, fill.notes);
    if (fill.hasPrice) wsModules.getCell(`${MODULE_HAS_PRICE_COL}${row}`).value = "1";
  }

  const packages = packagesSheet(wsPackages, units, modules, content.packages.slice(0, PACKAGES.columns.length));
  if (packages.matrixLast > PACKAGES.matrixLastRow) throw new Error("Modelo de cadastro: a matriz de módulos dos pacotes passou da última linha lida pelo importador.");

  const productCodes = `Produtos!${columnRange(PRODUCTS.columns.code.col, products.first, products.last)}`;
  wb.definedNames.add(productCodes, "lst_codigos_produtos");
  wb.definedNames.add(`${quoted(SHEET.implementation)}!${columnRange(IMPLEMENTATION.columns.template.col, implementation.first, implementation.last)}`, "lst_roteiros");
  wb.definedNames.add(`Produtos!$A$${products.first}:$${PRODUCTS.columns.notes.col}$${products.last}`, "dados_produtos");
  wb.definedNames.add(`Equipamentos!$A$${equipment.first}:$${EQUIPMENT.columns.notes.col}$${equipment.last}`, "dados_equipamentos");
  wb.definedNames.add(`${quoted(SHEET.implementation)}!$A$${implementation.first}:$${IMPLEMENTATION.columns.role.col}$${implementation.last}`, "dados_implantacao");
  wb.definedNames.add(`${quoted(SHEET.modules)}!$A$${modules.first}:$${MODULES.columns.notes.col}$${modules.last}`, "dados_modulos");
  const pkgCols = PACKAGES.columns;
  wb.definedNames.add(`${quoted(SHEET.packages)}!$${pkgCols[0]}$${PACKAGES.rows.name.row}:$${pkgCols[pkgCols.length - 1]}$${PACKAGES.rows.notes.row}`, "dados_pacotes");
  wb.definedNames.add(`${quoted(SHEET.packages)}!$A$${packages.matrixFirst}:$${pkgCols[pkgCols.length - 1]}$${packages.matrixLast}`, "dados_pacotes_modulos");

  const confRange = (sheet: string, info: TableInfo<string>) => `${quoted(sheet)}!${columnRange(info.conf, info.first, info.last)}`;
  readmeSheet(readme, content, [
    { label: "Produtos", range: confRange(SHEET.products, products) },
    { label: "Equipamentos", range: confRange(SHEET.equipment, equipment) },
    { label: "Implantação", range: confRange(SHEET.implementation, implementation) },
    { label: "Módulos ERP (fichas usadas)", range: confRange(SHEET.modules, modules) },
    { label: "Pacotes ERP (um por coluna)", range: `${quoted(SHEET.packages)}!${packages.confRange.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2")}` },
  ]);

  mapSheet(
    wsMap,
    content,
    [
      { sheet: SHEET.products, info: products },
      { sheet: SHEET.equipment, info: equipment },
      { sheet: SHEET.implementation, info: implementation },
      { sheet: SHEET.modules, info: modules },
    ],
    { first: packages.matrixFirst, last: packages.matrixLast },
  );

  for (const ws of [readme, wsProducts, wsEquipment, wsImplementation, wsModules, wsPackages, wsLists, wsMap]) await protect(ws);
  wb.views = [{ x: 0, y: 0, width: 28_800, height: 16_000, firstSheet: 0, activeTab: 0, visibility: "visible" }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}
