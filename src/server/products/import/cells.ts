/**
 * Leitura das células da planilha com os problemas anotados no lugar exato (aba, linha, coluna e campo).
 *
 * Conversões: número digitado como texto no formato brasileiro ("1.500,00"), percentual guardado como fração
 * (25% = 0,25 → 25), data como número de série do Excel, data de verdade ou texto (dd/mm/aaaa), Sim/Não e valores de
 * lista comparados sem diferença de acento, caixa ou espaços.
 */
import { isDateKey } from "@/domain/products/commercial";
import { parseMoneyInput } from "@/domain/stock";
import { columnIndex } from "./layout";
import type { CellValue, ImportIssue, SheetData } from "./types";

/** Onde está o campo e como ele se chama na planilha. */
export interface FieldRef {
  row: number;
  col: string;
  label: string;
}

/** Texto comparável de um rótulo: sem acento, sem diferença de caixa e com espaços simples. */
export function normalizeLabel(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function isBlank(value: CellValue | undefined): boolean {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "");
}

/** Data (AAAA-MM-DD) a partir dos componentes em UTC: o leitor devolve as datas da planilha à meia-noite UTC. */
function dateKeyOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Data do número de série do Excel (sistema de 1900, ou de 1904 nos arquivos antigos de Mac). */
export function serialToDateKey(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return dateKeyOf(new Date(base + Math.floor(serial) * 86_400_000));
}

/** Texto da célula: números sem notação científica e sem casas inúteis, datas em dd/mm/aaaa. */
export function cellText(value: CellValue | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(10)));
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  const [y, m, d] = dateKeyOf(value).split("-");
  return `${d}/${m}/${y}`;
}

/** Número da célula: null quando vazia, NaN quando não é número (aceita texto como "1.500,00" e "R$ 89,90"). */
export function cellNumber(value: CellValue | undefined): number | null {
  if (isBlank(value ?? null)) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (typeof value === "string") return parseMoneyInput(value.replace(/\s+/g, " ").trim());
  return NaN;
}

interface TextOptions {
  required?: boolean;
  min?: number;
  max?: number;
}

interface NumberOptions {
  required?: boolean;
  min?: number;
  max?: number;
  integer?: boolean;
}

/**
 * Leitor de uma aba: devolve os valores convertidos e registra os problemas em `issues`. `errors` conta os erros já
 * registrados por este leitor (para saber se uma linha saiu limpa: compare antes e depois).
 */
export class SheetReader {
  private errorCount = 0;

  constructor(
    readonly sheet: string,
    private readonly data: SheetData | undefined,
    private readonly issues: ImportIssue[],
    private readonly date1904 = false,
  ) {}

  get errors(): number {
    return this.errorCount;
  }

  value(row: number, col: string): CellValue {
    const cells = this.data?.rows[row - 1];
    if (!cells) return null;
    return cells[columnIndex(col)] ?? null;
  }

  blank(ref: Pick<FieldRef, "row" | "col">): boolean {
    return isBlank(this.value(ref.row, ref.col));
  }

  error(ref: Partial<FieldRef>, message: string): void {
    this.errorCount += 1;
    this.issues.push({ severity: "error", sheet: this.sheet, row: ref.row, column: ref.col, field: ref.label, message });
  }

  warning(ref: Partial<FieldRef>, message: string): void {
    this.issues.push({ severity: "warning", sheet: this.sheet, row: ref.row, column: ref.col, field: ref.label, message });
  }

  /** Texto aparado (vazio = undefined). */
  text(ref: FieldRef, options: TextOptions = {}): string | undefined {
    const text = cellText(this.value(ref.row, ref.col));
    if (!text) {
      if (options.required) this.error(ref, "Preencha este campo.");
      return undefined;
    }
    if (options.max !== undefined && text.length > options.max) {
      this.error(ref, `Texto muito longo: ${text.length} caracteres (máximo ${options.max}).`);
      return undefined;
    }
    if (options.min !== undefined && text.length < options.min) {
      this.error(ref, `Texto muito curto (mínimo ${options.min} caracteres).`);
      return undefined;
    }
    return text;
  }

  number(ref: FieldRef, options: NumberOptions = {}): number | undefined {
    const n = cellNumber(this.value(ref.row, ref.col));
    if (n === null) {
      if (options.required) this.error(ref, "Informe um número.");
      return undefined;
    }
    if (Number.isNaN(n)) {
      this.error(ref, `"${cellText(this.value(ref.row, ref.col))}" não é um número.`);
      return undefined;
    }
    if (options.integer && !Number.isInteger(n)) {
      this.error(ref, "Use um número inteiro.");
      return undefined;
    }
    if (options.min !== undefined && n < options.min) {
      this.error(ref, options.min === 0 ? "O valor não pode ser negativo." : `O mínimo é ${options.min}.`);
      return undefined;
    }
    if (options.max !== undefined && n > options.max) {
      this.error(ref, `O máximo é ${options.max.toLocaleString("pt-BR")}.`);
      return undefined;
    }
    return n;
  }

  /** Valor em reais, arredondado para centavos. */
  money(ref: FieldRef, options: NumberOptions = {}): number | undefined {
    const n = this.number(ref, { min: 0, ...options });
    return n === undefined ? undefined : Math.round((n + Number.EPSILON) * 100) / 100;
  }

  /**
   * Percentual: a planilha guarda a fração (25% = 0,25); o sistema guarda 25. Texto com "%" também vale ("2,5%").
   * Acima de 100% é erro (quem digitou 25 numa célula sem formato de percentual gravou 2500%).
   */
  percent(ref: FieldRef, options: { required?: boolean } = {}): number | undefined {
    const raw = this.value(ref.row, ref.col);
    let fraction: number | null;
    if (typeof raw === "string" && raw.trim().endsWith("%")) {
      const n = cellNumber(raw.trim().slice(0, -1));
      fraction = n === null ? null : n / 100;
    } else {
      fraction = cellNumber(raw);
    }
    if (fraction === null) {
      if (options.required) this.error(ref, "Informe o percentual (ex.: 25%).");
      return undefined;
    }
    if (Number.isNaN(fraction)) {
      this.error(ref, `"${cellText(raw)}" não é um percentual.`);
      return undefined;
    }
    if (fraction < 0) {
      this.error(ref, "O percentual não pode ser negativo.");
      return undefined;
    }
    if (fraction > 1 + 1e-9) {
      this.error(ref, "Percentual acima de 100%: digite 25 ou 25% numa célula com formato de percentual.");
      return undefined;
    }
    return Math.round(fraction * 100 * 100) / 100;
  }

  /** Sim/Não (vazio = `fallback`). */
  yesNo(ref: FieldRef, options: { required?: boolean; fallback?: boolean } = {}): boolean | undefined {
    const raw = this.value(ref.row, ref.col);
    if (typeof raw === "boolean") return raw;
    const text = normalizeLabel(cellText(raw));
    if (!text) {
      if (options.required) this.error(ref, "Escolha Sim ou Não.");
      return options.fallback;
    }
    if (["sim", "s", "yes", "true", "verdadeiro", "1", "x"].includes(text)) return true;
    if (["nao", "n", "no", "false", "falso", "0"].includes(text)) return false;
    this.error(ref, `"${cellText(raw)}": escolha Sim ou Não.`);
    return undefined;
  }

  /** Valor de uma lista: compara com os rótulos (e com as próprias chaves) sem acento, caixa ou espaços extras. */
  choice<K extends string>(ref: FieldRef, labels: Readonly<Record<K, string>>, options: { required?: boolean } = {}): K | undefined {
    const text = cellText(this.value(ref.row, ref.col));
    if (!text) {
      if (options.required) this.error(ref, "Escolha um valor da lista.");
      return undefined;
    }
    const key = matchChoice(text, labels);
    if (key === undefined) {
      this.error(ref, `"${text}" não está na lista (${Object.values<string>(labels).join(", ")}).`);
      return undefined;
    }
    return key;
  }

  /** Data (AAAA-MM-DD): data da planilha, número de série ou texto dd/mm/aaaa. */
  date(ref: FieldRef, options: { required?: boolean } = {}): string | undefined {
    const raw = this.value(ref.row, ref.col);
    if (isBlank(raw)) {
      if (options.required) this.error(ref, "Informe a data (dd/mm/aaaa).");
      return undefined;
    }
    const key = toDateKey(raw, this.date1904);
    if (!key) {
      this.error(ref, `"${cellText(raw)}" não é uma data (use dd/mm/aaaa).`);
      return undefined;
    }
    return key;
  }
}

/** Chave da lista que corresponde ao texto, ou undefined. */
export function matchChoice<K extends string>(text: string, labels: Readonly<Record<K, string>>): K | undefined {
  const wanted = normalizeLabel(text);
  for (const [key, label] of Object.entries(labels) as [K, string][]) {
    if (normalizeLabel(label) === wanted || normalizeLabel(key) === wanted) return key;
  }
  return undefined;
}

/** Converte a data da célula para AAAA-MM-DD, ou null quando não é uma data válida. */
export function toDateKey(raw: CellValue, date1904 = false): string | null {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : dateKeyOf(raw);
  if (typeof raw === "number") return serialToDateKey(raw, date1904);
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  const br = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const key = br ? `${br[3]}-${br[2].padStart(2, "0")}-${br[1].padStart(2, "0")}` : iso ? text : null;
  return key && isDateKey(key) ? key : null;
}
