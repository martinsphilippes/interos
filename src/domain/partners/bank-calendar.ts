/**
 * Calendário de dias úteis para os prazos do escritório contábil (TaskInter, seção 8.2). Puro: datas em aaaa-mm-dd e
 * meses em aaaa-mm, sem fuso.
 *
 * Dois calendários:
 * - bancário (padrão): sem sábados, domingos, feriados nacionais, segunda e terça de Carnaval, Sexta-feira Santa e
 *   Corpus Christi (Resolução CMN nº 4.880/2020). 31/12 também não conta: não há atendimento ao público nos bancos, e
 *   antecipar o último prazo do ano é o lado seguro;
 * - trabalhista: para o "5º dia útil" do salário (CLT, art. 459, § 1º). O sábado conta; só saem domingos, feriados
 *   nacionais e a Sexta-feira Santa.
 * Feriado estadual ou municipal não entra: não muda prazo federal.
 */
export type Calendar = "bancario" | "trabalhista";

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");

/** Data aaaa-mm-dd a partir do ano, do mês (1 a 12) e do dia. */
export const dayKeyOf = (year: number, month: number, day: number): string => `${year}-${pad(month)}-${pad(day)}`;
const msOf = (key: string) => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));
const keyOfMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A data existe (31/02 não). */
export function isDayKey(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && keyOfMs(msOf(value)) === value;
}
export const isMonthKey = (value: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

export const addDays = (key: string, n: number): string => keyOfMs(msOf(key) + n * DAY_MS);
export const weekdayOf = (key: string): number => new Date(msOf(key)).getUTCDay();
export const monthOf = (key: string): string => key.slice(0, 7);
export const daysBetween = (from: string, to: string): number => Math.round((msOf(to) - msOf(from)) / DAY_MS);

/** Soma meses a aaaa-mm. */
export function addMonths(month: string, n: number): string {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}
export const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Domingo de Páscoa (algoritmo de Meeus, calendário gregoriano). */
export function easterOf(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return dayKeyOf(year, month, ((h + l - 7 * m + 114) % 31) + 1);
}

const cache = new Map<string, ReadonlySet<string>>();

/** Dias sem expediente do ano (fora sábado e domingo). */
export function holidaysOf(year: number, calendar: Calendar = "bancario"): ReadonlySet<string> {
  const id = `${calendar}:${year}`;
  const cached = cache.get(id);
  if (cached) return cached;
  const easter = easterOf(year);
  const fixed = ["01-01", "04-21", "05-01", "09-07", "10-12", "11-02", "11-15", "12-25", ...(year >= 2024 ? ["11-20"] : [])];
  const days = new Set(fixed.map((d) => `${year}-${d}`));
  days.add(addDays(easter, -2));
  if (calendar === "bancario") for (const d of [addDays(easter, -48), addDays(easter, -47), addDays(easter, 60), `${year}-12-31`]) days.add(d);
  cache.set(id, days);
  return days;
}

export function isBusinessDay(key: string, calendar: Calendar = "bancario"): boolean {
  const weekday = weekdayOf(key);
  if (weekday === 0 || (weekday === 6 && calendar === "bancario")) return false;
  return !holidaysOf(Number(key.slice(0, 4)), calendar).has(key);
}

/** O próprio dia, se útil; senão o dia útil anterior (antecipar) ou o seguinte (postergar). */
export function toBusinessDay(key: string, direction: "antecipar" | "postergar"): string {
  let day = key;
  while (!isBusinessDay(day)) day = addDays(day, direction === "antecipar" ? -1 : 1);
  return day;
}

/** Dia útil bancário `n` dias úteis depois (ou antes, se negativo). Com 0, a própria data. */
export function addBusinessDays(key: string, n: number): string {
  let day = key;
  for (let left = Math.abs(n); left > 0; ) {
    day = addDays(day, n < 0 ? -1 : 1);
    if (isBusinessDay(day)) left--;
  }
  return day;
}

/** Enésimo dia útil do mês; se o mês não tem tantos, o último. */
export function nthBusinessDay(month: string, n: number, calendar: Calendar = "bancario"): string {
  const [year, m] = [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
  let last = "";
  let count = 0;
  for (let d = 1; d <= daysInMonth(year, m); d++) {
    const key = dayKeyOf(year, m, d);
    if (!isBusinessDay(key, calendar)) continue;
    last = key;
    if (++count === n) break;
  }
  return last;
}

export function lastBusinessDay(month: string): string {
  return toBusinessDay(dayKeyOf(Number(month.slice(0, 4)), Number(month.slice(5, 7)), daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)))), "antecipar");
}
