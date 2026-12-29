/**
 * Portal do Contador — XMLInter (seção 8.8): os números de cada série e quais faltam. Puro.
 *
 * A empresa numera as notas em sequência, por série. Guardando que números há em cada mês, um número pulado entre dois que
 * existem é nota que não chegou, foi inutilizada ou nunca existiu: é o que se cobra do cliente, ou se dispensa.
 */
import type { BaseEntity } from "../types";
import { addMonths } from "./bank-calendar";

/** Faixa de números, com as duas pontas. */
export type NumberRange = readonly [from: number, to: number];

/** Números que não precisam ser cobrados, com o motivo. */
export interface XmlExcuse {
  /** "8-9,1205-1206" */
  numbers: string;
  reason: string;
  at: string;
  byName: string;
}

/** Os números de uma série. Id = `<escritório>__<emitente>__<modelo>__<série>`; na nota de serviço, a série é o ano ou `NATIONAL_SERIE`. */
export interface XmlSeries extends BaseEntity {
  officeId: string;
  clientId: string;
  issuer: string;
  /** "55", "65", "57"… ou "nfse". */
  model: string;
  serie: string;
  /** Números de cada mês: "1-50,52". Com "~" na frente, espalhados demais para conferir: só o primeiro e o último. */
  months: Record<string, string>;
  /** Números inutilizados. */
  voided: string;
  excused: XmlExcuse[];
  /** Quantos faltam em cada mês, já sem os dispensados e os inutilizados. */
  gaps: Record<string, number>;
  /** Os meses de `gaps`: é por eles que a tela procura. */
  gapMonths: string[];
  /** Tem salto grande ou numeração espalhada: ninguém é cobrado por isso, mas o contador precisa ver. */
  odd?: true;
}

/** A numeração das notas de serviço geradas pelo Sistema Nacional: uma só por emitente, que não recomeça com o ano. */
export const NATIONAL_SERIE = "nacional";

/** Série das notas avulsas, emitidas no site do Fisco: é ele quem numera, e vários contribuintes dividem a sequência. */
export const isSharedSerie = (model: string, serie: string): boolean => model === "55" && Number(serie) >= 890 && Number(serie) <= 919;

// ---------------------------------------------------------------------------
// Faixas
// ---------------------------------------------------------------------------

const SCATTERED = "~";

export const parseRanges = (text: string | undefined): NumberRange[] =>
  (text ?? "")
    .replace(SCATTERED, "")
    .split(",")
    .filter(Boolean)
    .map((part) => {
      const [from, to = from] = part.split("-").map(Number);
      return [from, to];
    });

export const formatRanges = (ranges: readonly NumberRange[]): string => ranges.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(",");

/** Em ordem e sem repetição; faixas encostadas viram uma. */
export function joinRanges(ranges: readonly NumberRange[]): NumberRange[] {
  const out: [number, number][] = [];
  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

/** O que sobra de `ranges` sem os números de `removed`. As duas em ordem. */
export function withoutRanges(ranges: readonly NumberRange[], removed: readonly NumberRange[]): NumberRange[] {
  const out: NumberRange[] = [];
  let r = 0;
  for (const [from, to] of ranges) {
    let start = from;
    while (r < removed.length && removed[r][1] < start) r++;
    for (let i = r; i < removed.length && removed[i][0] <= to; i++) {
      if (removed[i][0] > start) out.push([start, removed[i][0] - 1]);
      start = Math.max(start, removed[i][1] + 1);
    }
    if (start <= to) out.push([start, to]);
  }
  return out;
}

export const countNumbers = (ranges: readonly NumberRange[]): number => ranges.reduce((sum, [from, to]) => sum + to - from + 1, 0);

/** Faixas guardadas por mês: acima disso a numeração não é sequencial, e só o primeiro e o último ficam. */
const MAX_MONTH_RANGES = 500;

const monthText = (ranges: readonly NumberRange[]): string => (ranges.length > MAX_MONTH_RANGES ? `${SCATTERED}${ranges[0][0]}-${ranges.at(-1)![1]}` : formatRanges(ranges));

/** Acrescenta números a um mês. */
export function addNumbers(months: Readonly<Record<string, string>>, month: string, numbers: readonly number[]): Record<string, string> {
  if (!numbers.length) return { ...months };
  const all = joinRanges([...parseRanges(months[month]), ...numbers.map((n): NumberRange => [n, n])]);
  return { ...months, [month]: months[month]?.startsWith(SCATTERED) ? `${SCATTERED}${all[0][0]}-${all.at(-1)![1]}` : monthText(all) };
}

/** Refaz o mês com os números que existem (depois de excluir notas). */
export function setNumbers(months: Readonly<Record<string, string>>, month: string, numbers: readonly number[]): Record<string, string> {
  const rest = Object.entries(months).filter(([m]) => m !== month);
  return Object.fromEntries(numbers.length ? [...rest, [month, monthText(joinRanges(numbers.map((n) => [n, n])))]] : rest);
}

// ---------------------------------------------------------------------------
// Números que faltam
// ---------------------------------------------------------------------------

export interface XmlGap {
  from: number;
  to: number;
  /** Mês em que é cobrado. */
  month: string;
  /** A nota anterior é deste outro mês: o número pode ser dele. */
  or?: string;
}

export interface SeriesReport {
  gaps: XmlGap[];
  /** Mudança de numeração: salto grande demais para ser nota faltando. */
  jumps: XmlGap[];
  /** Meses com a numeração espalhada: não dá para dizer o que falta. */
  scattered: string[];
}

/** Buracos maiores que isto, e que o triplo das notas do mês, são mudança de numeração. */
const JUMP_MIN = 50;
const JUMP_TIMES = 3;
/** Na nota de serviço, a numeração pode ser da prefeitura inteira: só vale cobrar o que é pouco perto do que existe. */
const SERVICE_JUMP_MIN = 10;
/** Buracos ou saltos demais no mesmo mês: a numeração não é sequencial. */
export const MAX_HOLES = 200;
const MAX_JUMPS = 3;
/** Notas com mais de um ano entre elas não dizem nada sobre o meio. */
const MAX_DISTANCE = 12;

const monthsBetween = (from: string, to: string): number => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));

/**
 * O que falta entre os números que existem. Entre duas notas do mesmo mês, falta nesse mês. Entre meses diferentes, é do mês sem
 * nota nenhuma no meio, se houver: os números provam que houve notas nele. Não havendo, conta no segundo, dizendo que pode ser do
 * primeiro.
 */
export function seriesReport({ model, months, voided, excused }: Pick<XmlSeries, "model" | "months" | "voided" | "excused">): SeriesReport {
  const service = model === "nfse";
  const known = Object.entries(months).flatMap(([month, text]) => parseRanges(text).map(([from, to]) => ({ from, to, month })));
  // O mês desempata: sem ele, o resultado dependeria da ordem em que as notas foram importadas.
  known.sort((a, b) => a.from - b.from || a.to - b.to || a.month.localeCompare(b.month));
  // Do mês espalhado só se sabe que passou do limite: a faixa dele, do primeiro ao último, não é quantidade de notas.
  const counts = new Map(Object.entries(months).map(([month, text]) => [month, text.startsWith(SCATTERED) ? MAX_MONTH_RANGES + 1 : countNumbers(parseRanges(text))]));
  const settled = joinRanges([voided, ...excused.map((e) => e.numbers)].flatMap(parseRanges));
  const gaps: XmlGap[] = [];
  const jumps: XmlGap[] = [];
  let last = known[0];
  for (const next of known) {
    if (next.from > last.to + 1) {
      const missing = withoutRanges([[last.to + 1, next.from - 1]], settled);
      const [early, late] = last.month <= next.month ? [last.month, next.month] : [next.month, last.month];
      const distance = monthsBetween(early, late);
      if (missing.length && distance <= MAX_DISTANCE) {
        const most = Math.max(counts.get(early)!, counts.get(late)!);
        const limit = service ? Math.max(SERVICE_JUMP_MIN, most) : Math.max(JUMP_MIN, JUMP_TIMES * most * Math.max(1, distance));
        const between = Array.from({ length: Math.max(0, distance - 1) }, (_, i) => addMonths(late, -1 - i));
        const empty = between.find((month) => !counts.has(month));
        const list = countNumbers(missing) > limit ? jumps : gaps;
        for (const [from, to] of missing) list.push({ from, to, month: empty ?? late, ...(distance && !empty ? { or: early } : {}) });
      }
    }
    if (next.to > last.to) last = next;
  }
  const scattered = new Set(Object.keys(months).filter((month) => months[month].startsWith(SCATTERED)));
  for (const month of new Set([...gaps, ...jumps].map((g) => g.month))) {
    const holes = gaps.filter((g) => g.month === month);
    const missing = countNumbers(holes.map((g) => [g.from, g.to]));
    const tooMany = service && missing > Math.max(SERVICE_JUMP_MIN, counts.get(month) ?? 0);
    if (tooMany || holes.length > MAX_HOLES || jumps.filter((j) => j.month === month).length > MAX_JUMPS) scattered.add(month);
  }
  const clear = (g: XmlGap) => !scattered.has(g.month);
  return { gaps: gaps.filter(clear), jumps: jumps.filter(clear), scattered: [...scattered].sort() };
}

/** O que fica gravado do relatório: a tela acha a série sem ler todas. */
export function seriesStatus(series: Pick<XmlSeries, "model" | "months" | "voided" | "excused">): Pick<XmlSeries, "gaps" | "gapMonths" | "odd"> {
  const report = seriesReport(series);
  const gaps: Record<string, number> = {};
  for (const gap of report.gaps) gaps[gap.month] = (gaps[gap.month] ?? 0) + gap.to - gap.from + 1;
  return { gaps, gapMonths: Object.keys(gaps).sort(), odd: report.jumps.length + report.scattered.length > 0 || undefined };
}
