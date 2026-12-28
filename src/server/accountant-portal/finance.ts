/** Portal do Contador — Financeiro do escritório: leitura do escritório ativo (seção 8.6). */
import { COLLECTIONS } from "@/domain/types";
import { dateKey } from "@/lib/format";
import { qrSvg } from "@/lib/qr";
import { addMonths, isDayKey, monthOf } from "@/domain/partners/bank-calendar";
import { pixCode, pixKeyText } from "@/domain/partners/office-charges";
import type { OfficeClient } from "@/domain/partners/office-clients";
import { feeRows, feeStartMonth, feeTotals, owedByClient, type FeeRow, type FeeTotals } from "@/domain/partners/office-fees";
import {
  ENTRY_KINDS,
  ENTRY_SITUATIONS,
  FINANCE_CATEGORIES,
  FORECAST_MONTHS,
  balanceOf,
  categoriesOf,
  defaultFinanceSettings,
  expectedBalance,
  filterEntries,
  financeCalendar,
  forecastFrom,
  inEntrySituation,
  inMonthView,
  isFinanceMonth,
  isMonthly,
  lastDayOf,
  listSums,
  monthTotals,
  projectedEntries,
  resultByCategory,
  resultByMonth,
  ruleLabel,
  sortEntries,
  type EntryDay,
  type EntryFilters,
  type EntryKind,
  type EntryRow,
  type EntrySituation,
  type EntryStatus,
  type FinanceCategory,
  type FinanceEntry,
  type FinanceEntryData,
  type FinanceRule,
  type FinanceSettings,
  type MonthTotals,
  type OfficePix,
  type ResultBasis,
  type ResultMonth,
  type ResultPeriod,
  type ResultSummary,
} from "@/domain/partners/office-finance";
import type { ReportFinance } from "@/domain/partners/office-reports";
import { hasApp } from "./client-app";
import { fieldsOwn, getManyOwn, getOwn, inflation12m, listOwn, sumsOwn, type PortalScope } from "./scope";

/** Resultados das ações, para as telas do portal (que só importam desta pasta). */
export type { EntryOutcome, EntrySync, FeeSync } from "../partners/finance";

const { partnerFinanceSettings: SETTINGS, partnerFinanceRules: RULES, partnerFinanceEntries: ENTRIES, partnerOfficeClients: CLIENTS } = COLLECTIONS;
type Where = NonNullable<Parameters<typeof listOwn>[2]>;

/** Os ajustes do escritório; enquanto ninguém usou o módulo, os iniciais. */
const settingsOf = async (scope: PortalScope, today: string): Promise<Omit<FinanceSettings, "id" | "organizationId" | "createdAt" | "updatedAt">> => (await getOwn<FinanceSettings>(SETTINGS, scope, scope.officeId)) ?? defaultFinanceSettings(scope.officeId, today);
/** O que entrou e saiu desde o saldo de abertura. */
const movedSince = (scope: PortalScope, from: string) => sumsOwn(ENTRIES, scope, [], "paidAmount", ["kind"], { field: "paidOn", from });

// ---------------------------------------------------------------------------
// Movimento do mês
// ---------------------------------------------------------------------------

/** O que a lista filtra, ordena e soma. O histórico só vem para os da página. */
const LISTED = ["kind", "description", "category", "clientId", "amount", "dueDate", "dueMonth", "competence", "status", "open", "paidOn", "paidMonth", "paidAmount", "method", "document", "note", "installment", "told"] as const;
type Listed = Pick<FinanceEntry, "id" | (typeof LISTED)[number]> & { clientName?: string };

const monthsBetween = (from: string, to: string): string[] => {
  const out = [from];
  while (out[out.length - 1] < to) out.push(addMonths(out[out.length - 1], 1));
  return out;
};
/** O 13º já lançado nos anos destes meses: é um por ano, e pode estar em outro mês se o dele mudou. */
const thirteenths = async (scope: PortalScope, months: readonly string[]): Promise<string[]> =>
  (await fieldsOwn<FinanceEntry, "competence">(ENTRIES, scope, [["competence", "in", [...new Set(months.map((m) => m.slice(0, 4)))]]], ["competence"])).map((e) => e.id);

/**
 * O que entra na lista e nas contas do mês: o que vence nele, o que foi pago nele e, do mês corrente em diante, tudo o que
 * está em aberto. Onde a geração ainda não chegou, a previsão das repetições vem junto.
 */
async function loadMonth(scope: PortalScope, settings: Pick<FinanceSettings, "through" | "feeCompetence">, activeClients: ReadonlySet<string>, month: string, today: string) {
  const read = (where: Where) => fieldsOwn<FinanceEntry, (typeof LISTED)[number]>(ENTRIES, scope, where, LISTED);
  const forecast = forecastFrom(today, settings.through);
  // Muito à frente o caixa não é previsto: bastam as repetições do próprio mês.
  const begin = month <= addMonths(monthOf(today), FORECAST_MONTHS) ? forecast : [forecast, `${month}-01`].sort()[1];
  const ahead = begin <= lastDayOf(month) ? monthsBetween(monthOf(begin), month) : null;
  const [due, paid, open, slots, yearly, rules] = await Promise.all([
    read([["dueMonth", "==", month]]),
    read([["paidMonth", "==", month]]),
    month >= monthOf(today) ? read([["open", "==", true]]) : [],
    ahead ? read([["slotMonth", "in", ahead]]) : [],
    ahead ? thirteenths(scope, ahead) : [],
    ahead ? listOwn<FinanceRule>(RULES, scope) : [],
  ]);
  const saved = new Map<string, Listed>([...due, ...paid, ...open, ...slots].map((e) => [e.id, e]));
  const projected = new Map(projectedEntries({ rules, activeClients, feeCompetence: settings.feeCompetence, known: new Set([...saved.keys(), ...yearly]) }, begin, lastDayOf(month)).map((e) => [e.id, e]));
  return { entries: [...saved.values(), ...projected.values()], projected };
}

export interface FinanceQuery extends EntryFilters {
  month: string;
  situation?: EntrySituation;
  day?: string;
}
/** Os filtros da URL, iguais na tela e na planilha. O que não vale é ignorado. */
export function financeQuery(param: (name: string) => string | undefined, today: string): FinanceQuery {
  const pick = <T extends string>(name: string, options: readonly T[]) => options.find((o) => o === param(name));
  const month = isFinanceMonth(param("mes") ?? "", today) ? param("mes")! : monthOf(today);
  const kind = pick("tipo", ENTRY_KINDS);
  const category = pick("categoria", (kind ? categoriesOf(kind) : FINANCE_CATEGORIES).map((c) => c.key));
  const day = param("dia") ?? "";
  return { month, kind, category, situation: pick("situacao", ENTRY_SITUATIONS), clientId: param("cliente")?.slice(0, 300) || undefined, q: param("q")?.trim().slice(0, 100) || undefined, day: isDayKey(day) && monthOf(day) === month ? day : undefined };
}

async function findMonth(scope: PortalScope, query: FinanceQuery, today: string) {
  const [settings, clients] = await Promise.all([settingsOf(scope, today), fieldsOwn<OfficeClient, "tradeName" | "document" | "status">(CLIENTS, scope, [], ["tradeName", "document", "status"])]);
  const { entries, projected } = await loadMonth(scope, settings, new Set(clients.filter((c) => c.status === "ativo").map((c) => c.id)), query.month, today);
  const names = new Map(clients.map((c) => [c.id, c.tradeName]));
  const all = entries.map((e): Listed => ({ ...e, clientName: e.clientId ? (names.get(e.clientId) ?? "Cliente") : undefined }));
  const found = filterEntries(all, query);
  const shown = sortEntries(found.filter((e) => inMonthView(e, query.month, today, query.situation) && (!query.day || e.dueDate === query.day)));
  return { settings, clients, all, projected, found, shown };
}

export interface FinanceClientOption {
  id: string;
  name: string;
  document: string;
  inactive: boolean;
}
export interface FinanceRow extends EntryRow {
  /** Vem de uma conta que se repete. */
  repeats?: { label: string; until?: string; fee?: boolean; monthly: boolean };
}

export const FINANCE_PAGE_SIZE = 50;

export interface FinanceBoard {
  today: string;
  rows: FinanceRow[];
  total: number;
  page: number;
  /** Quanto a lista soma, contando todas as páginas. */
  sums: Record<EntryKind, number>;
  counts: Record<EntrySituation, number>;
  /** Receitas, despesas e lucro do mês inteiro, sem os filtros. */
  totals: MonthTotals;
  balance: number;
  /** Alguém já informou o saldo do caixa. */
  balanceInformed: boolean;
  /** Saldo no fim do mês, se tudo o que está em aberto for recebido e pago. Ausente no passado e muito à frente. */
  expected?: number;
  calendar: EntryDay[];
  /** O escritório já lançou alguma coisa. */
  any: boolean;
  hasPix: boolean;
  clients: FinanceClientOption[];
}

/** Os lançamentos da página, inteiros, com a repetição de que vieram. */
async function fullRows(scope: PortalScope, page: readonly Listed[], projected: ReadonlyMap<string, FinanceEntryData>, today: string): Promise<FinanceRow[]> {
  const saved = new Map((await getManyOwn<FinanceEntry>(ENTRIES, scope, page.filter((e) => !projected.has(e.id)).map((e) => e.id))).map((e) => [e.id, e]));
  const rows = page.flatMap((e): FinanceRow[] => {
    const entry = saved.get(e.id) ?? projected.get(e.id);
    return entry ? [{ ...entry, clientName: e.clientName, projected: projected.has(e.id) || undefined }] : [];
  });
  const rules = new Map((await getManyOwn<FinanceRule>(RULES, scope, [...new Set(rows.flatMap((r) => r.ruleId ?? []))])).map((r) => [r.id, r]));
  return rows.map((r) => {
    const rule = rules.get(r.ruleId ?? "");
    return rule ? { ...r, repeats: { label: ruleLabel(rule, today), until: rule.until, fee: rule.fee, monthly: isMonthly(rule.frequency) } } : r;
  });
}

/** Tela do mês: filtra, soma e pagina no servidor; só a página vai para o navegador. */
export async function getFinanceBoard(scope: PortalScope, query: FinanceQuery & { page: number }, now: Date = new Date()): Promise<FinanceBoard> {
  const today = dateKey(now);
  const { settings, clients, all, projected, found, shown } = await findMonth(scope, query, today);
  const page = Math.min(Math.max(1, query.page), Math.max(1, Math.ceil(shown.length / FINANCE_PAGE_SIZE)));
  const [rows, moved, some] = await Promise.all([
    fullRows(scope, shown.slice((page - 1) * FINANCE_PAGE_SIZE, page * FINANCE_PAGE_SIZE), projected, today),
    movedSince(scope, settings.opening.date),
    all.length ? 1 : fieldsOwn<FinanceEntry, "createdAt">(ENTRIES, scope, [], ["createdAt"], { by: "createdAt", limit: 1 }).then((r) => r.length),
  ]);
  const balance = balanceOf(settings.opening, moved);
  const [month, first, last] = [query.month, monthOf(today), addMonths(monthOf(today), FORECAST_MONTHS)];
  return {
    today,
    rows,
    total: shown.length,
    page,
    sums: listSums(shown),
    counts: Object.fromEntries(ENTRY_SITUATIONS.map((s) => [s, found.filter((e) => inMonthView(e, month, today, s)).length])) as Record<EntrySituation, number>,
    totals: monthTotals(all, month),
    balance,
    balanceInformed: Boolean(settings.opening.informed),
    expected: month >= first && month <= last ? expectedBalance(balance, all, lastDayOf(month)) : undefined,
    calendar: financeCalendar(found, month, today),
    any: some > 0,
    hasPix: Boolean(settings.pix),
    clients: clients.map((c) => ({ id: c.id, name: c.tradeName, document: c.document, inactive: c.status !== "ativo" })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
  };
}

/** Tudo o que a lista mostra com estes filtros, para a planilha. */
export async function listFinanceEntries(scope: PortalScope, query: FinanceQuery, now: Date = new Date()): Promise<{ today: string; rows: Listed[] }> {
  const today = dateKey(now);
  return { today, rows: (await findMonth(scope, query, today)).shown };
}

export interface FinanceSummary {
  balance: number;
  /** Contas a pagar que vencem hoje e as que passaram do prazo. */
  dueToday: number;
  lateBills: number;
  /** Clientes em atraso e quanto devem. */
  owing: { clients: number; total: number };
  /** Pagamentos que os clientes avisaram pelo app e ninguém conferiu. */
  told: number;
}
/** Resumo da Visão geral: os mesmos números da tela no mês corrente. */
export async function getFinanceSummary(scope: PortalScope, now: Date = new Date()): Promise<FinanceSummary> {
  const today = dateKey(now);
  const settings = await settingsOf(scope, today);
  const [open, moved] = await Promise.all([fieldsOwn<FinanceEntry, "kind" | "clientId" | "amount" | "open" | "status" | "dueDate" | "charged" | "told">(ENTRIES, scope, [["open", "==", true]], ["kind", "clientId", "amount", "open", "status", "dueDate", "charged", "told"]), movedSince(scope, settings.opening.date)]);
  const bills = open.filter((e) => e.kind === "pagar");
  const debts = [...owedByClient(open, today).values()];
  return {
    balance: balanceOf(settings.opening, moved),
    dueToday: bills.filter((e) => inEntrySituation(e, "hoje", today)).length,
    lateBills: bills.filter((e) => inEntrySituation(e, "vencido", today)).length,
    owing: { clients: debts.length, total: balanceOf({ amount: 0 }, debts.map((d) => ({ kind: "receber", total: d.total }))) },
    told: open.filter((e) => inEntrySituation(e, "avisado", today)).length,
  };
}

/** O que os relatórios por e-mail dizem do financeiro (seção 8.3). `month`: o mês fechado, para o que entrou e saiu nele. */
export async function getReportFinance(scope: PortalScope, month: string | undefined, now: Date): Promise<ReportFinance> {
  const today = dateKey(now);
  const [open, result] = await Promise.all([
    fieldsOwn<FinanceEntry, "kind" | "clientId" | "description" | "installment" | "amount" | "open" | "status" | "dueDate" | "charged" | "told">(ENTRIES, scope, [["open", "==", true]], ["kind", "clientId", "description", "installment", "amount", "open", "status", "dueDate", "charged", "told"]),
    month ? getFinanceResult(scope, { key: month, label: "", months: [month] }, "caixa", now) : null,
  ]);
  const debts = owedByClient(open, today);
  const names = new Map((await getManyOwn<OfficeClient>(CLIENTS, scope, [...debts.keys()])).map((c) => [c.id, c.tradeName]));
  return {
    bills: open.filter((e) => e.kind === "pagar"),
    owing: [...debts].map(([id, { count, total, oldest, told }]) => ({ clientName: names.get(id) ?? "Cliente", count, total, oldest, told })),
    closed: result?.months[0],
  };
}

// ---------------------------------------------------------------------------
// Honorários
// ---------------------------------------------------------------------------

export interface FeeBoard {
  today: string;
  rows: FeeRow[];
  totals: FeeTotals;
  /** A partir de que mês a tela sugere mudar: o primeiro em que nenhum honorário venceu ainda. */
  startMonth: string;
  /** IPCA dos últimos 12 meses, para sugerir o reajuste. */
  inflation: { pct: number; month: string } | null;
  hasPix: boolean;
}
export async function getFeeBoard(scope: PortalScope, now: Date = new Date()): Promise<FeeBoard> {
  const today = dateKey(now);
  const [settings, clients, rules, open, inflation] = await Promise.all([
    settingsOf(scope, today),
    fieldsOwn<OfficeClient, "tradeName" | "document" | "phone" | "status">(CLIENTS, scope, [], ["tradeName", "document", "phone", "status"]),
    listOwn<FinanceRule>(RULES, scope, [["fee", "==", true]]),
    fieldsOwn<FinanceEntry, "kind" | "clientId" | "amount" | "open" | "status" | "dueDate" | "charged" | "told">(ENTRIES, scope, [["open", "==", true], ["kind", "==", "receber"]], ["kind", "clientId", "amount", "open", "status", "dueDate", "charged", "told"]),
    inflation12m(),
  ]);
  const rows = feeRows(clients, rules, open, { today, feeDay: settings.feeDay }).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const days = rows.filter((r) => r.amount > 0).map((r) => r.day);
  return { today, rows, totals: feeTotals(rows), startMonth: feeStartMonth(today, days.length ? Math.min(...days) : settings.feeDay), inflation, hasPix: Boolean(settings.pix) };
}

/** Clientes ativos, para achar o de cada linha da planilha de honorários. */
export const feeSheetClients = (scope: PortalScope) => fieldsOwn<OfficeClient, "document" | "externalCode" | "tradeName" | "legalName" | "status">(CLIENTS, scope, [["status", "==", "ativo"]], ["document", "externalCode", "tradeName", "legalName", "status"]);

// ---------------------------------------------------------------------------
// Resultado
// ---------------------------------------------------------------------------

export interface FinanceResult {
  months: ResultMonth[];
  summary: ResultSummary;
}
/** Receitas, despesas e lucro de doze meses. As somas são feitas no banco: uma linha por mês e categoria. */
export async function getFinanceResult(scope: PortalScope, period: ResultPeriod, basis: ResultBasis, now: Date = new Date()): Promise<FinanceResult> {
  const today = dateKey(now);
  const month = basis === "caixa" ? "paidMonth" : "dueMonth";
  const within: Where[number] = [month, "in", period.months];
  const sumOf = async (status: EntryStatus, field: "amount" | "paidAmount") =>
    (await sumsOwn(ENTRIES, scope, [["status", "==", status], within], field, ["kind", "category", month])).map((g) => ({
      kind: g.kind as EntryKind,
      category: g.category as FinanceCategory,
      status,
      open: status === "aberto",
      amount: g.total,
      paidAmount: g.total,
      dueMonth: g[month] ?? "",
      paidMonth: g[month] ?? undefined,
    }));
  const [paid, open, planned] = await Promise.all([sumOf("pago", "paidAmount"), basis === "vencimento" ? sumOf("aberto", "amount") : [], basis === "vencimento" ? forecastOf(scope, period.months, today) : []]);
  const all = [...paid, ...open, ...planned];
  return { months: resultByMonth(all, period.months, basis), summary: resultByCategory(all, period.months, basis) };
}

/** O que as repetições ainda vão lançar nestes meses. */
async function forecastOf(scope: PortalScope, months: readonly string[], today: string): Promise<FinanceEntryData[]> {
  const settings = await settingsOf(scope, today);
  const last = months[months.length - 1];
  const begin = [forecastFrom(today, settings.through), `${months[0]}-01`].sort()[1];
  if (begin > lastDayOf(last)) return [];
  const ahead = monthsBetween(monthOf(begin), last);
  const [rules, clients, slots, yearly] = await Promise.all([
    listOwn<FinanceRule>(RULES, scope),
    fieldsOwn<OfficeClient, "status">(CLIENTS, scope, [["status", "==", "ativo"]], ["status"]),
    fieldsOwn<FinanceEntry, "slotMonth">(ENTRIES, scope, [["slotMonth", "in", ahead]], ["slotMonth"]),
    thirteenths(scope, ahead),
  ]);
  return projectedEntries({ rules, activeClients: new Set(clients.map((c) => c.id)), feeCompetence: settings.feeCompetence, known: new Set([...slots.map((e) => e.id), ...yearly]) }, begin, lastDayOf(last));
}

// ---------------------------------------------------------------------------
// Ajustes
// ---------------------------------------------------------------------------

export interface FinanceConfig extends Pick<FinanceSettings, "feeCompetence" | "feeDay" | "inApp"> {
  today: string;
  balance: number;
  /** Desde quando o saldo vale; ausente = ninguém informou. */
  balanceFrom?: string;
  pix?: OfficePix & {
    /** A chave como se lê. */
    text: string;
    /** Pix de um centavo, para conferir no banco para quem o dinheiro vai: o código e o QR Code (SVG). */
    test: string;
    testQr: string;
  };
  /** O app dos clientes está ligado e criado. */
  hasApp: boolean;
}
export async function getFinanceConfig(scope: PortalScope, now: Date = new Date()): Promise<FinanceConfig> {
  const today = dateKey(now);
  const [settings, app] = await Promise.all([settingsOf(scope, today), scope.submodules.has("app-cliente") ? hasApp(scope) : false]);
  const { opening, pix, feeCompetence, feeDay, inApp } = settings;
  const test = pix && pixCode(pix, { amount: 0.01, text: "Teste da chave Pix" });
  return {
    today,
    balance: balanceOf(opening, await movedSince(scope, opening.date)),
    balanceFrom: opening.informed ? opening.date : undefined,
    feeCompetence,
    feeDay,
    inApp,
    pix: pix && test ? { ...pix, text: pixKeyText(pix), test, testQr: await qrSvg(test) } : undefined,
    hasApp: app,
  };
}
