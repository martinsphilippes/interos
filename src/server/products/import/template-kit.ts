/**
 * Peças do gerador do modelo de planilha de cadastro de produtos (template.ts): estilos, validação de dados, formatação
 * condicional e a montagem das abas em formato de tabela (faixa de grupos, cabeçalho, ajuda, exemplos, linhas de dados
 * e a coluna Conferência, que mostra na própria planilha os mesmos erros e avisos que o importador aponta).
 */
import type ExcelJS from "exceljs";

export const FONT = "Arial";

export const COLOR = {
  navy: "0C1A2E",
  navy2: "26395A",
  orange: "F26A21",
  teal: "1B7F9C",
  grey: "64748B",
  text: "1F2937",
  muted: "334155",
  help: "475569",
  white: "FFFFFF",
  line: "D5DCE6",
  helpFill: "F5F7FA",
  exampleFill: "EAF1FB",
  autoFill: "EEF1F5",
  areaFill: "DCE4EF",
  okFill: "DCFCE7",
  okText: "15803D",
  warnFill: "FEF3C7",
  warnText: "92400E",
  errFill: "FEE2E2",
  errText: "B91C1C",
} as const;

/** Obrigatório, condicional, opcional, automático (fórmula) e pré-preenchido (catálogo do ERP). */
export type Level = "req" | "cond" | "opt" | "auto" | "pre";

export const LEVEL_FILL: Record<Level, string> = { req: COLOR.orange, cond: COLOR.teal, opt: COLOR.navy2, auto: COLOR.grey, pre: COLOR.grey };

export const FMT = {
  money: '"R$" #,##0.00',
  pct: "0.0#%",
  pct2: "0.00%",
  int: "0",
  date: "dd/mm/yyyy",
  text: "@",
} as const;

export const argb = (hex: string): string => `FF${hex}`;

export function solid(hex: string): ExcelJS.Fill {
  return { type: "pattern", pattern: "solid", fgColor: { argb: argb(hex) } };
}

export function font(size = 10, options: { bold?: boolean; italic?: boolean; color?: string } = {}): Partial<ExcelJS.Font> {
  return { name: FONT, size, bold: options.bold ?? false, italic: options.italic ?? false, color: { argb: argb(options.color ?? COLOR.text) } };
}

const thin = (hex: string): Partial<ExcelJS.Border> => ({ style: "thin", color: { argb: argb(hex) } });
export const BORDER: Partial<ExcelJS.Borders> = { top: thin(COLOR.line), left: thin(COLOR.line), bottom: thin(COLOR.line), right: thin(COLOR.line) };
export const WHITE_SIDES: Partial<ExcelJS.Borders> = { left: thin(COLOR.white), right: thin(COLOR.white) };

export const UNLOCKED: Partial<ExcelJS.Protection> = { locked: false };
export const LOCKED: Partial<ExcelJS.Protection> = { locked: true };

/** Nome de aba entre aspas, para fórmulas ('Módulos ERP'!A1). */
export const quoted = (sheet: string): string => `'${sheet.replace(/'/g, "''")}'`;

/** Letra da coluna (1 = A). */
export function columnLetter(index: number): string {
  let n = index;
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Faixa absoluta de uma coluna ($A$6:$A$205). */
export const columnRange = (col: string, first: number, last: number): string => `$${col}$${first}:$${col}$${last}`;

// ---------------------------------------------------------------------------
// Validação de dados
// ---------------------------------------------------------------------------

export type Validation =
  | { kind: "list"; source: string; error: string; warning?: boolean }
  | { kind: "length"; max: number; min?: number }
  | { kind: "decimal"; min: number; max: number; error: string }
  | { kind: "whole"; min: number; max: number; error: string }
  /** Fórmula relativa à primeira célula da faixa (o Excel desloca para as demais). */
  | { kind: "custom"; formula: (first: number) => string; error: string; warning?: boolean };

export const V = {
  list: (source: string, error = "Escolha um valor da lista.", warning = false): Validation => ({ kind: "list", source, error, warning }),
  len: (max: number, min?: number): Validation => ({ kind: "length", max, min }),
  decimal: (min: number, max: number, error: string): Validation => ({ kind: "decimal", min, max, error }),
  whole: (min: number, max: number, error: string): Validation => ({ kind: "whole", min, max, error }),
  custom: (formula: (first: number) => string, error: string, warning = false): Validation => ({ kind: "custom", formula, error, warning }),
};

export const V_MONEY = V.decimal(0, 10_000_000, "Informe um valor em reais, sem R$ (ex.: 1500 ou 1.500,00). Use 0 se não houver.");
export const V_MONEY_ERP = V.decimal(0, 1_000_000, "Informe um valor em reais entre 0 e 1.000.000.");
export const V_PCT = V.decimal(0, 1, "Informe um percentual entre 0% e 100% (digite 25 ou 25%).");
/** Hoje ou data futura: validação por fórmula (a de data do Excel não aceita HOJE() no arquivo). */
export const V_FUTURE_DATE = (col: string): Validation => V.custom((f) => `AND(ISNUMBER(${col}${f}),${col}${f}>=TODAY())`, "Use hoje ou uma data futura (dd/mm/aaaa).");

/** `dataValidations` existe no ExcelJS, mas fica fora da tipagem pública. */
type WithValidations = { dataValidations: { add(address: string, validation: ExcelJS.DataValidation | Record<string, unknown>): void } };

/**
 * Validação (com a dica que aparece ao clicar na célula) numa faixa "B6:B205". Sem `v`, só a dica. Títulos e textos
 * respeitam os limites do Excel (32 caracteres no título, 255 na dica, 225 na mensagem de erro).
 */
export function addValidation(ws: ExcelJS.Worksheet, range: string, v: Validation | null, prompt?: { title: string; text: string }): void {
  const tip = prompt ? { showInputMessage: true, promptTitle: prompt.title.slice(0, 32), prompt: prompt.text.slice(0, 255) } : {};
  const fail = (error: string, warning?: boolean) => ({ showErrorMessage: true, errorStyle: warning ? "warning" : "stop", errorTitle: "Valor não aceito", error: error.slice(0, 225) });
  const first = Number(/\d+/.exec(range)?.[0] ?? 1);
  let rule: Record<string, unknown>;
  if (!v) rule = { type: "any", allowBlank: true, ...tip };
  else if (v.kind === "list") rule = { type: "list", allowBlank: true, formulae: [v.source], ...tip, ...fail(v.error, v.warning) };
  else if (v.kind === "length") {
    rule = v.min
      ? { type: "textLength", operator: "between", allowBlank: true, formulae: [v.min, v.max], ...tip, ...fail(`Use de ${v.min} a ${v.max} caracteres.`) }
      : { type: "textLength", operator: "lessThanOrEqual", allowBlank: true, formulae: [v.max], ...tip, ...fail(`Use no máximo ${v.max} caracteres.`) };
  } else if (v.kind === "decimal" || v.kind === "whole") rule = { type: v.kind, operator: "between", allowBlank: true, formulae: [v.min, v.max], ...tip, ...fail(v.error) };
  else rule = { type: "custom", allowBlank: true, formulae: [v.formula(first)], ...tip, ...fail(v.error, v.warning) };
  (ws as unknown as WithValidations).dataValidations.add(range, rule);
}

// ---------------------------------------------------------------------------
// Formatação condicional
// ---------------------------------------------------------------------------

const priorities = new WeakMap<ExcelJS.Worksheet, number>();

/** Regra por fórmula (relativa à primeira célula da faixa). A de prioridade maior vence quando duas se aplicam. */
export function addRule(ws: ExcelJS.Worksheet, ref: string, formula: string, style: { fill?: string; font?: Partial<ExcelJS.Font> }): void {
  const priority = (priorities.get(ws) ?? 0) + 1;
  priorities.set(ws, priority);
  const rule: ExcelJS.ExpressionRuleType = {
    type: "expression",
    priority,
    formulae: [formula],
    style: {
      ...(style.fill ? { fill: { type: "pattern", pattern: "solid", bgColor: { argb: argb(style.fill) } } as ExcelJS.Fill } : {}),
      ...(style.font ? { font: style.font } : {}),
    },
  };
  ws.addConditionalFormatting({ ref, rules: [rule] });
}

export const OK_STYLE = { fill: COLOR.okFill, font: { name: FONT, size: 9, bold: true, color: { argb: argb(COLOR.okText) } } };
export const WARN_STYLE = { fill: COLOR.warnFill, font: { name: FONT, size: 9, bold: true, color: { argb: argb(COLOR.warnText) } } };
export const ERR_STYLE = { fill: COLOR.errFill, font: { name: FONT, size: 9, bold: true, color: { argb: argb(COLOR.errText) } } };

/** Cores da Conferência: OK em verde, Atenção em amarelo, Corrigir em vermelho. */
export function addStatusRules(ws: ExcelJS.Worksheet, ref: string, firstCell: string): void {
  addRule(ws, ref, `LEFT(${firstCell},8)="Corrigir"`, ERR_STYLE);
  addRule(ws, ref, `LEFT(${firstCell},7)="Atenção"`, WARN_STYLE);
  addRule(ws, ref, `LEFT(${firstCell},2)="OK"`, OK_STYLE);
}

// ---------------------------------------------------------------------------
// Conferência por fórmula
// ---------------------------------------------------------------------------

/** Condição (fórmula sem "=") e a mensagem mostrada quando ela é verdadeira. */
export type Check = [condition: string, message: string];

/** Junta as mensagens das condições verdadeiras ("a; b; "). */
export function concatChecks(checks: readonly Check[]): string {
  return checks.length ? checks.map(([cond, msg]) => `IF(${cond},"${msg}; ","")`).join("&") : '""';
}

/** "OK", "Atenção: …" ou "Corrigir: … · Atenção: …" a partir das colunas auxiliares de erros e avisos. */
export function statusFormula(emptyCheck: string, errRef: string, warnRef: string): string {
  const w = `LEFT(${warnRef},LEN(${warnRef})-2)`;
  const e = `LEFT(${errRef},LEN(${errRef})-2)`;
  return `IF(${emptyCheck},"",IF(${errRef}="",IF(${warnRef}="","OK","Atenção: "&${w}),"Corrigir: "&${e}&IF(${warnRef}="",""," · Atenção: "&${w})))`;
}

// ---------------------------------------------------------------------------
// Aba em formato de tabela
// ---------------------------------------------------------------------------

export type FillValue = string | number | Date | null;

export interface Column<K extends string = string> {
  key: K;
  header: string;
  /** Faixa da linha 1 (colunas vizinhas do mesmo grupo são mescladas). */
  group: string;
  width: number;
  level: Level;
  help: string;
  /** Campo do INTEROS (dicionário de dados na aba _mapa_importacao). */
  field: string;
  fmt?: string;
  wrap?: boolean;
  /** Validação; ausente = só a dica (exceto nas colunas automáticas e pré-preenchidas). */
  dv?: Validation;
  /** Fórmula da coluna automática na linha dada. */
  formula?: (row: number) => string;
}

export interface TableSpec<K extends string> {
  columns: Column<K>[];
  /** Linhas de exemplo (4 em diante), não importadas. */
  examples: Partial<Record<K, FillValue>>[];
  /** Linhas de dados. */
  rows: number;
  checks: (cell: (key: K) => string, row: number) => { errors: Check[]; warnings: Check[] };
  /** Colunas (ou faixas) que, todas vazias, deixam a Conferência em branco. */
  emptyWhen: [K, K | null][];
  tabColor: string;
}

export interface TableInfo<K extends string> {
  columns: Column<K>[];
  letter: Record<K, string>;
  first: number;
  last: number;
  /** Coluna da Conferência e as auxiliares ocultas de erros e avisos. */
  conf: string;
  errCol: string;
  warnCol: string;
}

const HEADER_FONT = { name: FONT, size: 9.5, bold: true, color: { argb: argb(COLOR.white) } };
const GROUP_FONT = { name: FONT, size: 9, bold: true, color: { argb: argb(COLOR.white) } };
const HELP_FONT = font(8, { italic: true, color: COLOR.help });
const EXAMPLE_FONT = font(9, { italic: true, color: COLOR.muted });
const DATA_FONT = font(10);
const AUTO_FONT = font(9, { color: COLOR.muted });
const CONF_FONT = font(9);

/**
 * Monta a aba: faixa de grupos (linha 1), cabeçalho colorido pelo nível (2), ajuda (3), exemplos (4…), linhas de dados
 * com formato, validação e dica, a Conferência por linha (colunas auxiliares ocultas logo depois dela), a coluna
 * congelada e a proteção (sem senha) que impede apagar fórmulas e o catálogo por engano.
 */
export function buildTable<K extends string>(ws: ExcelJS.Worksheet, spec: TableSpec<K>): TableInfo<K> {
  const { columns } = spec;
  const letter = Object.fromEntries(columns.map((c, i) => [c.key, columnLetter(i + 1)])) as Record<K, string>;
  const first = 4 + spec.examples.length;
  const last = first + spec.rows - 1;
  const confIndex = columns.length;
  const conf = columnLetter(confIndex);
  const errCol = columnLetter(confIndex + 1);
  const warnCol = columnLetter(confIndex + 2);
  const confKey = columns[confIndex - 1].key;

  // Faixa de grupos
  let start = 0;
  for (let i = 1; i <= columns.length; i++) {
    if (i < columns.length && columns[i].group === columns[start].group) continue;
    const a = columnLetter(start + 1);
    const b = columnLetter(i);
    if (a !== b) ws.mergeCells(`${a}1:${b}1`);
    const cell = ws.getCell(`${a}1`);
    cell.value = columns[start].group;
    cell.font = GROUP_FONT;
    cell.alignment = { horizontal: "center", vertical: "middle" };
    for (let j = start + 1; j <= i; j++) {
      const c = ws.getCell(1, j);
      c.fill = solid(COLOR.navy);
      c.border = { left: thin(COLOR.white) };
    }
    start = i;
  }
  ws.getRow(1).height = 20;

  // Cabeçalho e ajuda
  columns.forEach((c, i) => {
    ws.getColumn(i + 1).width = c.width;
    const h = ws.getCell(2, i + 1);
    h.value = c.header;
    h.font = HEADER_FONT;
    h.fill = solid(LEVEL_FILL[c.level]);
    h.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    h.border = WHITE_SIDES;
    const help = ws.getCell(3, i + 1);
    help.value = c.help;
    help.font = HELP_FONT;
    help.fill = solid(COLOR.helpFill);
    help.alignment = { vertical: "top", wrapText: true };
    help.border = BORDER;
  });
  ws.getRow(2).height = 42;
  ws.getRow(3).height = 104;

  // Exemplos
  spec.examples.forEach((example, offset) => {
    const r = 4 + offset;
    columns.forEach((c, i) => {
      const cell = ws.getCell(r, i + 1);
      cell.value = c.key === confKey ? "Exemplo — não é importado" : (example[c.key] ?? null);
      cell.font = EXAMPLE_FONT;
      cell.fill = solid(COLOR.exampleFill);
      cell.border = BORDER;
      cell.alignment = { vertical: "top", wrapText: c.wrap ?? false };
      if (c.fmt) cell.numFmt = c.fmt;
    });
    ws.getRow(r).height = 30;
  });

  // Linhas de dados
  const autoFill = solid(COLOR.autoFill);
  const emptyRefs = (r: number) => spec.emptyWhen.map(([a, b]) => (b ? `${letter[a]}${r}:${letter[b]}${r}` : `${letter[a]}${r}`)).join(",");
  for (let r = first; r <= last; r++) {
    const row = ws.getRow(r);
    columns.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      cell.border = BORDER;
      cell.alignment = { vertical: "top", wrapText: c.wrap ?? false };
      if (c.fmt) cell.numFmt = c.fmt;
      if (c.level === "auto" || c.level === "pre") {
        cell.fill = autoFill;
        cell.protection = LOCKED;
        cell.font = c.level === "auto" ? AUTO_FONT : DATA_FONT;
      } else {
        cell.font = DATA_FONT;
        cell.protection = UNLOCKED;
      }
      if (c.formula) cell.value = { formula: c.formula(r) };
    });
    const { errors, warnings } = spec.checks((key) => `${letter[key]}${r}`, r);
    row.getCell(errCol).value = { formula: concatChecks(errors) };
    row.getCell(warnCol).value = { formula: concatChecks(warnings) };
    const confCell = row.getCell(conf);
    confCell.value = { formula: statusFormula(`COUNTA(${emptyRefs(r)})=0`, `${errCol}${r}`, `${warnCol}${r}`) };
    confCell.alignment = { vertical: "top", wrapText: true };
    confCell.font = CONF_FONT;
  }
  ws.getColumn(errCol).hidden = true;
  ws.getColumn(warnCol).hidden = true;

  // Validações e dicas (só nas linhas de dados)
  columns.forEach((c) => {
    if (c.level === "auto" || c.level === "pre") return;
    const L = letter[c.key];
    addValidation(ws, `${L}${first}:${L}${last}`, c.dv ?? null, { title: c.header.replace(/ \*$/, ""), text: c.help });
  });

  addStatusRules(ws, `${conf}${first}:${conf}${last}`, `${conf}${first}`);
  ws.views = [{ state: "frozen", xSplit: 2, ySplit: first - 1, topLeftCell: `C${first}`, activeCell: `C${first}` }];
  ws.properties.tabColor = { argb: argb(spec.tabColor) };
  return { columns, letter, first, last, conf, errCol, warnCol };
}

/** Grava os valores de uma linha (por chave de coluna) mantendo o estilo já aplicado. */
export function writeRow<K extends string>(ws: ExcelJS.Worksheet, letter: Record<K, string>, row: number, values: Partial<Record<K, FillValue>>, notes?: Partial<Record<K, string>>): void {
  for (const [key, value] of Object.entries(values) as [K, FillValue | undefined][]) {
    if (value === undefined || value === null || value === "") continue;
    ws.getCell(`${letter[key]}${row}`).value = value;
  }
  for (const [key, text] of Object.entries(notes ?? {}) as [K, string | undefined][]) {
    if (text) ws.getCell(`${letter[key]}${row}`).note = text;
  }
}

/** Proteção sem senha: impede apagar fórmulas e o catálogo por engano; colunas e linhas continuam ajustáveis. */
export async function protect(ws: ExcelJS.Worksheet): Promise<void> {
  await ws.protect("", { formatColumns: true, formatRows: true });
}
