/**
 * Portal do Contador — honorários dos clientes do escritório (seção 8.6). Puro.
 *
 * O honorário é uma repetição mensal, uma por cliente, com o histórico de valor, dia e 13º: mudar vale de um mês em diante
 * e não mexe no que veio antes. Encerrado = valor zero; voltar a cobrar é só pôr um valor de novo.
 */
import { parseMoneyInput } from "../stock";
import type { BaseEntity } from "../types";
import { addMonths, isDayKey, isMonthKey, monthOf } from "./bank-calendar";
import { MAX_OFFICE_CLIENTS, formatAnyDocument, normalizeDocument, plain, type OfficeClient } from "./office-clients";
import { amountProblem, changeTerms, dayIn, isLate, isTold, lastDayOf, sumAmounts, termAt, type FinanceEntry, type FinanceRule, type RuleTerm, type TermPatch } from "./office-finance";

export type FinanceRuleData = Omit<FinanceRule, keyof BaseEntity> & { id: string };

export const feeRuleId = (clientId: string): string => `hon__${clientId}`;

/** O que muda no honorário de um cliente; o que não vem fica como está. */
export interface FeeChange {
  clientId: string;
  /** Zero = sem honorário daí em diante. */
  amount?: number;
  day?: number;
  /** Mês (1 a 12) em que vence também o 13º; null = não cobra. */
  thirteenth?: number | null;
}

/** O reajuste muda a carteira inteira de uma vez. */
export const MAX_FEE_CHANGES = MAX_OFFICE_CLIENTS;
/** A mudança pode valer desde o mês passado (o honorário que ficou para trás) até um ano à frente. */
export const feeMonths = (today: string): string[] => Array.from({ length: 14 }, (_, i) => addMonths(monthOf(today), i - 1));

/** O mês que a tela sugere: o corrente, enquanto nenhum honorário dele venceu (`firstDay`: o menor dia em uso); depois, o seguinte. */
export const feeStartMonth = (today: string, firstDay: number): string => (today < dayIn(monthOf(today), firstDay) ? monthOf(today) : addMonths(monthOf(today), 1));

const isMonthNumber = (v: number, max: number) => Number.isInteger(v) && v >= 1 && v <= max;

export function feeProblem(c: FeeChange): string | null {
  if (c.amount !== undefined && c.amount !== 0) {
    const problem = amountProblem(c.amount);
    if (problem) return problem;
  }
  if (c.day !== undefined && !isMonthNumber(c.day, 31)) return "O dia do vencimento vai de 1 a 31.";
  if (c.thirteenth !== undefined && c.thirteenth !== null && !isMonthNumber(c.thirteenth, 12)) return "Escolha o mês do 13º honorário.";
  return null;
}

/** O honorário depois da mudança, que vale a partir de um mês (aaaa-mm). null = não há o que gravar. */
export function applyFee(current: FinanceRule | undefined, { clientId, amount, day, thirteenth }: FeeChange, from: string, base: { officeId: string; feeDay: number }): FinanceRuleData | null {
  if (!current && !amount) return null;
  const start = `${from}-01`;
  const patch: TermPatch = { ...(amount === undefined ? {} : { amount }), ...(day === undefined ? {} : { day }), ...(thirteenth === undefined ? {} : { thirteenth: thirteenth ?? undefined }) };
  const identity = { description: "Honorários", category: "honorarios" as const, clientId, method: current?.method };
  return {
    ...identity,
    id: feeRuleId(clientId),
    officeId: base.officeId,
    kind: "receber",
    frequency: "mensal",
    start: current && current.start < start ? current.start : start,
    terms: changeTerms({ ...identity, terms: current?.terms ?? [] }, start, patch, { day: base.feeDay }),
    fee: true,
  };
}

type FeeTerm = Pick<RuleTerm, "amount" | "day" | "thirteenth">;
/** Nada muda de um para o outro. Campo a campo: o banco não guarda a ordem deles. */
export const sameFee = (a: Pick<FinanceRule, "start" | "terms">, b: Pick<FinanceRule, "start" | "terms">): boolean =>
  a.start === b.start && a.terms.length === b.terms.length && a.terms.every((t, i) => t.from === b.terms[i].from && t.amount === b.terms[i].amount && t.day === b.terms[i].day && t.thirteenth === b.terms[i].thirteenth);
/** O que o cliente paga muda de uma condição para a outra (sem valor, dia e 13º não contam). */
const changesFee = (a: FeeTerm | undefined, b: FeeTerm): boolean => (a?.amount ?? 0) !== b.amount || (b.amount > 0 && (a?.day !== b.day || a?.thirteenth !== b.thirteenth));

// ---------------------------------------------------------------------------
// Reajuste
// ---------------------------------------------------------------------------

export const FEE_ROUNDINGS = ["centavo", "real", "cinco"] as const;
export type FeeRounding = (typeof FEE_ROUNDINGS)[number];
export const FEE_ROUNDING_LABELS: Record<FeeRounding, string> = { centavo: "Manter os centavos", real: "Arredondar para reais inteiros", cinco: "Arredondar de 5 em 5 reais" };
const ROUND_TO: Record<FeeRounding, number> = { centavo: 1, real: 100, cinco: 500 };
export const MIN_ADJUST = -50;
export const MAX_ADJUST = 100;

export function adjustedFee(amount: number, percent: number, rounding: FeeRounding): number {
  const unit = ROUND_TO[rounding];
  // Percentual com até 4 casas: a conta em inteiros não perde o meio centavo.
  const raw = (Math.round(amount * 100) * (1_000_000 + Math.round(percent * 10_000))) / 1_000_000;
  return Math.max(unit, Math.round(raw / unit) * unit) / 100;
}

/** Desde que mês vale o valor do mês dado; undefined = sem honorário nele. */
export function feeSince(terms: readonly RuleTerm[], month: string): string | undefined {
  const begun = terms.filter((t) => monthOf(t.from) <= month);
  let i = begun.length - 1;
  if (!begun[i]?.amount) return undefined;
  while (i > 0 && begun[i - 1].amount === begun[i].amount) i--;
  return monthOf(begun[i].from);
}

const monthIndex = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
/** Meses com o mesmo valor. */
export const monthsUnchanged = (since: string | undefined, month: string): number => (since ? Math.max(0, monthIndex(month) - monthIndex(since)) : 0);
/** Honorário sem reajuste há um ano ou mais. */
export const STALE_FEE_MONTHS = 12;

// ---------------------------------------------------------------------------
// Tela
// ---------------------------------------------------------------------------

export interface FeeRow {
  clientId: string;
  name: string;
  document: string;
  phone?: string;
  /** Não está mais ativo: só aparece enquanto deve, para ser cobrado. */
  inactive?: boolean;
  /** Valor e dia do mês da tela; zero = sem honorário. */
  amount: number;
  day: number;
  /** As condições que valem do mês passado em diante, para mostrar o honorário de qualquer mês da tela. */
  terms: RuleTerm[];
  /** Próxima mudança já marcada. */
  next?: { from: string; amount: number; day: number; thirteenth?: number };
  /** Desde que mês vale o valor de hoje. */
  since?: string;
  /** Tudo o que o cliente deve e já passou do prazo, honorário ou não. */
  late: Pick<ClientDebt, "count" | "total" | "told">;
  charged?: FinanceEntry["charged"];
}

/** A condição que vale no mês, contada desde quando o valor dela vale, e as que vêm depois. */
const termsSince = (terms: readonly RuleTerm[], month: string): RuleTerm[] => {
  const now = termAt(terms, lastDayOf(month));
  const since = feeSince(terms, month);
  return terms.filter((t) => t === now || monthOf(t.from) > month).map((t) => ({ from: t === now && since ? `${since}-01` : t.from, amount: t.amount, day: t.day, thirteenth: t.thirteenth }));
};

export function feeRows(
  clients: readonly Pick<OfficeClient, "id" | "tradeName" | "document" | "phone" | "status">[],
  rules: readonly FinanceRule[],
  open: readonly OpenEntry[],
  { today, feeDay }: { today: string; feeDay: number },
): FeeRow[] {
  const month = monthOf(today);
  const ruleOf = new Map(rules.filter((r) => r.fee).map((r) => [r.clientId, r]));
  const debts = owedByClient(open, today);
  return clients.flatMap((c): FeeRow[] => {
    const debt = debts.get(c.id);
    const who = { clientId: c.id, name: c.tradeName, document: c.document, phone: c.phone, late: { count: debt?.count ?? 0, total: debt?.total ?? 0, told: debt?.told ?? 0 }, charged: debt?.charged };
    if (c.status !== "ativo") return debt ? [{ ...who, inactive: true, amount: 0, day: feeDay, terms: [] }] : [];
    const terms = ruleOf.get(c.id)?.terms ?? [];
    const now = termAt(terms, lastDayOf(month));
    const next = terms.find((t, i) => monthOf(t.from) > month && changesFee(terms[i - 1], t));
    return [
      {
        ...who,
        amount: now?.amount ?? 0,
        day: now?.day ?? next?.day ?? feeDay,
        terms: termsSince(terms, addMonths(month, -1)),
        next: next && { from: monthOf(next.from), amount: next.amount, day: next.day ?? feeDay, thirteenth: next.thirteenth },
        since: feeSince(terms, month),
      },
    ];
  });
}

/** Valor, dia e mês do 13º a partir de um mês; valor zero = sem honorário. */
export function feeAt(row: Pick<FeeRow, "terms" | "day">, month: string): { amount: number; day: number; thirteenth?: number } {
  const term = termAt(row.terms, lastDayOf(month));
  return { amount: term?.amount ?? 0, day: term?.day ?? row.day, thirteenth: term?.thirteenth };
}

/** Os campos da linha como estão escritos; ausente = ninguém mexeu. */
export interface FeeDraft {
  /** Vazio = sem honorário. */
  amount?: string;
  day?: string;
  /** Mês do 13º (1 a 12); vazio = não cobra. */
  thirteenth?: string;
}
/** O que o texto da linha muda a partir do mês; null = nada. Valor que não se entende vem como NaN, e `feeProblem` avisa. */
export function draftChange(row: FeeRow, draft: FeeDraft, from: string): FeeChange | null {
  const now = feeAt(row, from);
  const change: FeeChange = { clientId: row.clientId };
  const amount = draft.amount === undefined ? now.amount : draft.amount.trim() ? parseMoneyInput(draft.amount) : 0;
  const day = draft.day === undefined ? now.day : Number(draft.day.trim() || NaN);
  const had = now.thirteenth ?? null;
  const thirteenth = draft.thirteenth === undefined ? had : draft.thirteenth ? Number(draft.thirteenth) : null;
  // Dia e 13º de quem não tem honorário não são mudança.
  const charged = Boolean(amount || now.amount || row.next?.amount);
  if (amount !== now.amount) change.amount = amount;
  if (charged && day !== now.day) change.day = day;
  if (charged && thirteenth !== had) change.thirteenth = thirteenth;
  return Object.keys(change).length > 1 ? change : null;
}

export interface FeeSweep {
  /** Reajuste em %, para mais ou para menos. */
  percent?: number;
  rounding: FeeRounding;
  day?: number;
  thirteenth?: number | null;
  /** Deixa de fora quem teve o valor mudado há menos de um ano. */
  skipRecent: boolean;
}
/** A mesma mudança em vários honorários, a partir do mês. Quem não tem honorário fica de fora. */
export function sweepFees(rows: readonly FeeRow[], from: string, sweep: FeeSweep): FeeChange[] {
  return rows.flatMap((row): FeeChange[] => {
    const { amount } = feeAt(row, from);
    if (!amount) return [];
    const recent = sweep.skipRecent && monthsUnchanged(feeSince(row.terms, from), from) < STALE_FEE_MONTHS;
    const change: FeeChange = { clientId: row.clientId };
    if (sweep.percent && !recent) change.amount = adjustedFee(amount, sweep.percent, sweep.rounding);
    if (sweep.day) change.day = sweep.day;
    if (sweep.thirteenth !== undefined) change.thirteenth = sweep.thirteenth;
    return Object.keys(change).length > 1 ? [change] : [];
  });
}

export const FEE_VIEWS = ["com", "sem", "atraso", "sem_reajuste"] as const;
export type FeeView = (typeof FEE_VIEWS)[number];
export const FEE_VIEW_LABELS: Record<FeeView, string> = { com: "Com honorário", sem: "Sem honorário", atraso: "Com atraso", sem_reajuste: "Sem reajuste há 1 ano" };

export function inFeeView(row: FeeRow, view: FeeView, month: string): boolean {
  if (view === "atraso") return row.late.count > 0;
  if (row.inactive) return false;
  if (view === "sem_reajuste") return monthsUnchanged(row.since, month) >= STALE_FEE_MONTHS && !row.terms.some((t) => monthOf(t.from) > month && t.amount !== row.amount);
  // O que já está marcado para começar conta como quem tem.
  return (row.amount > 0 || Boolean(row.next?.amount)) === (view === "com");
}

/** Sem visão, a carteira ativa: o inativo que deve só aparece em "Com atraso". */
export function filterFees(rows: readonly FeeRow[], f: { q?: string; view?: FeeView }, month: string): FeeRow[] {
  const q = plain(f.q ?? "");
  return rows.filter((r) => (f.view ? inFeeView(r, f.view, month) : !r.inactive) && (!q || plain(r.name).includes(q) || plain(r.document).includes(q)));
}

export interface FeeTotals {
  /** Soma dos honorários do mês. */
  monthly: number;
  clients: number;
  average: number;
  late: { clients: number; total: number };
}
export function feeTotals(rows: readonly FeeRow[]): FeeTotals {
  const paying = rows.filter((r) => r.amount > 0);
  const monthly = sumAmounts(paying.map((r) => r.amount));
  const owing = rows.filter((r) => r.late.count);
  return { monthly, clients: paying.length, average: paying.length ? Math.round((monthly * 100) / paying.length) / 100 : 0, late: { clients: owing.length, total: sumAmounts(owing.map((r) => r.late.total)) } };
}

type OpenEntry = Pick<FinanceEntry, "clientId" | "kind" | "amount" | "open" | "status" | "dueDate" | "charged" | "told">;

export interface ClientDebt {
  count: number;
  total: number;
  oldest: string;
  /** Destas, as que o cliente avisou que pagou: é conferir no extrato, e não cobrar. */
  told: number;
  /** A cobrança mais recente entre as contas em atraso. */
  charged?: FinanceEntry["charged"];
}
/** O que cada cliente deve e já passou do prazo. */
export function owedByClient(entries: Iterable<OpenEntry>, today: string): Map<string, ClientDebt> {
  const out = new Map<string, ClientDebt>();
  for (const e of entries) {
    if (!e.clientId || e.kind !== "receber" || !isLate(e, today)) continue;
    const d = out.get(e.clientId);
    if (!d) out.set(e.clientId, { count: 1, total: e.amount, oldest: e.dueDate, told: isTold(e) ? 1 : 0, charged: e.charged });
    else {
      d.count++;
      if (isTold(e)) d.told++;
      d.total = sumAmounts([d.total, e.amount]);
      if (e.dueDate < d.oldest) d.oldest = e.dueDate;
      if (e.charged && (!d.charged || e.charged.at > d.charged.at)) d.charged = e.charged;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Planilha
// ---------------------------------------------------------------------------

type FeeColumn = "document" | "code" | "name" | "legalName" | "amount" | "day";
/** Nomes de coluna aceitos, já sem acento e pontuação. */
const HEADERS: Record<FeeColumn, readonly string[]> = {
  document: ["cpfoucnpj", "cpfcnpj", "cnpjcpf", "cnpj", "cpf", "documento", "inscricaofederal"],
  code: ["codigo", "cod", "codigodaempresa", "codigodocliente", "codempresa", "codigonosistemacontabil"],
  name: ["nome", "nomefantasia", "fantasia", "cliente", "apelido", "nomedocliente"],
  legalName: ["razaosocial", "razao", "empresa", "nomeempresarial", "nomedaempresa"],
  amount: ["honorario", "honorarios", "valor", "valordohonorario", "valordoshonorarios", "valorhonorario", "valorhonorarios", "mensalidade", "valormensal", "valordamensalidade", "honorariomensal", "honorariosmensais"],
  day: ["dia", "diadovencimento", "diavencimento", "diadevencimento", "vencimento", "venc"],
};

export interface FeeSheetRow {
  line: number;
  document?: string;
  code?: string;
  name?: string;
  amount?: string;
  day?: string;
}

/** Lê a tabela (o cabeçalho está entre as 15 primeiras linhas). null = não há uma coluna de valor e uma do cliente. */
export function readFeeTable(table: readonly (readonly string[])[]): FeeSheetRow[] | null {
  const columnOf = (header: string) => {
    const h = plain(header);
    return h ? (Object.keys(HEADERS) as FeeColumn[]).find((c) => HEADERS[c].includes(h)) : undefined;
  };
  const head = table.slice(0, 15).findIndex((r) => {
    const found = r.map(columnOf);
    return found.includes("amount") && found.some((c) => c === "document" || c === "code" || c === "name" || c === "legalName");
  });
  if (head < 0) return null;
  const columns = new Map<FeeColumn, number>();
  table[head].forEach((h, i) => {
    const c = columnOf(h);
    if (c && !columns.has(c)) columns.set(c, i);
  });
  return table.slice(head + 1).flatMap((r, i) => {
    const cell = (c: FeeColumn) => (columns.has(c) ? (r[columns.get(c)!] ?? "").trim() || undefined : undefined);
    const row = { line: head + i + 2, document: cell("document"), code: cell("code"), name: cell("name") ?? cell("legalName"), amount: cell("amount"), day: cell("day") };
    // Linha de total no fim da planilha: valor sem cliente.
    return row.document || row.code || row.name ? [row] : [];
  });
}

export interface FeeMatch {
  line: number;
  /** Como o cliente está escrito na planilha. */
  label: string;
  clientId?: string;
  amount?: number;
  day?: number;
  /** Por que a linha não entra. */
  problem?: string;
}

/** Dia do vencimento: "10", "10/01/2027" ou "2027-01-10". */
function dayOf(raw: string): number | null {
  const day = isDayKey(raw.slice(0, 10)) ? Number(raw.slice(8, 10)) : Number(/^(\d{1,2})(?:\/\d{1,2}(?:\/\d{2,4})?)?$/.exec(raw)?.[1] ?? NaN);
  return isMonthNumber(day, 31) ? day : null;
}

type SheetClient = Pick<OfficeClient, "id" | "document" | "externalCode" | "tradeName" | "legalName" | "status">;
/** Quem atende por cada escrita. A que serve a dois clientes não serve a nenhum: null. */
function clientsBy(clients: readonly SheetClient[], keysOf: (c: SheetClient) => (string | undefined)[]): Map<string, SheetClient | null> {
  const found = new Map<string, SheetClient | null>();
  for (const c of clients) for (const key of new Set(keysOf(c).map((k) => plain(k ?? "")))) if (key) found.set(key, found.has(key) ? null : c);
  return found;
}

/** Acha o cliente de cada linha pelo documento, pelo código ou pelo nome, nesta ordem. */
export function matchFees(rows: readonly FeeSheetRow[], clients: readonly SheetClient[]): FeeMatch[] {
  const active = clients.filter((c) => c.status === "ativo");
  const documents = new Map(active.map((c) => [c.document, c]));
  const codes = clientsBy(active, (c) => [c.externalCode]);
  const names = clientsBy(active, (c) => [c.tradeName, c.legalName]);
  const seen = new Set<string>();
  return rows.map((r) => {
    const match: FeeMatch = { line: r.line, label: r.name ?? r.document ?? `Código ${r.code}` };
    const document = normalizeDocument(r.document);
    // Documento preenchido manda: o nome parecido de outro cliente não serve.
    const client = r.document ? document && documents.get(document) : (codes.get(plain(r.code ?? "")) ?? names.get(plain(r.name ?? "")));
    if (!client) return { ...match, problem: r.document && !document ? "CPF ou CNPJ inválido." : "Não está em Meus clientes." };
    if (seen.has(client.id)) return { ...match, clientId: client.id, problem: "Cliente repetido na planilha: vale a primeira linha." };
    if (!r.amount) return { ...match, clientId: client.id, problem: "Sem valor." };
    const raw = parseMoneyInput(r.amount);
    // Valor calculado no Excel vem com mais casas que as da tela. O que arredondaria para zero não vira "encerrar".
    const amount = Math.round(raw * 100) / 100;
    if (raw !== 0 && amountProblem(amount)) return { ...match, clientId: client.id, problem: `Valor “${r.amount}” não reconhecido.` };
    const day = r.day ? dayOf(r.day) : undefined;
    if (day === null) return { ...match, clientId: client.id, problem: `Dia “${r.day}” não reconhecido.` };
    seen.add(client.id);
    return { ...match, clientId: client.id, amount, day };
  });
}

/** Modelo da planilha, já com os clientes e o que vale no mês escolhido: mandar de volta sem mexer não muda nada. */
export function feeTemplateRows(rows: readonly Pick<FeeRow, "document" | "name" | "terms" | "day">[], month: string): string[][] {
  const line = (r: (typeof rows)[number]) => {
    const { amount, day } = feeAt(r, month);
    return [formatAnyDocument(r.document), r.name, amount ? amount.toFixed(2).replace(".", ",") : "", String(day)];
  };
  return [["CPF ou CNPJ", "Nome", "Honorário", "Dia do vencimento"], ...rows.map(line)];
}

export const isFeeMonth = (month: string, today: string): boolean => isMonthKey(month) && feeMonths(today).includes(month);
