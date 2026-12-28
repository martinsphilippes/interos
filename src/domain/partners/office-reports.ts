/**
 * Portal do Contador — relatórios por e-mail (seção 8.3): quando cada um sai e o que diz a cada pessoa. Puro.
 *
 * Três envios: do dia, da semana e o fechamento do mês. A pessoa só recebe o que a função dela já vê nas telas; o
 * operador recebe as próprias tarefas. Sem nada a dizer, não há relatório (`buildReport` devolve null).
 */
import { dateKey, formatCurrency, formatNumber } from "@/lib/format";
import type { BaseEntity } from "../types";
import type { CertificateSituation } from "../certificates";
import type { PortalCommissionGroup } from "./commissions";
import type { LicenseSituation } from "./licenses";
import { entryTitle, isLate, payableUntil, type FinanceEntry, type ResultMonth } from "./office-finance";
import { MONTH_NAMES, NO_ONE, brDate, competenceLabel, inSituation, monthLabel, onTimePct, taskStats, type TaskRow } from "./office-tasks";
import { addBusinessDays, addDays, addMonths, daysBetween, isBusinessDay, monthOf, toBusinessDay, weekdayOf } from "./bank-calendar";

export const REPORT_KINDS = ["dia", "semana", "mes"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_INFO: Record<ReportKind, { label: string; when: string; what: string }> = {
  dia: { label: "Resumo do dia", when: "Todo dia útil", what: "O que vence hoje e o que está atrasado." },
  semana: { label: "Resumo da semana", when: "No primeiro dia útil da semana", what: "O que vence até domingo, como foi a semana passada e o que precisa ser renovado." },
  mes: { label: "Fechamento do mês", when: "No primeiro dia útil do mês", what: "Pontualidade do mês, onde houve atraso e o que pede atenção." },
};

// ---------------------------------------------------------------------------
// Assinaturas e envios
// ---------------------------------------------------------------------------

export const REPORT_SEND_STATUSES = ["enviando", "enviado", "falhou", "vazio"] as const;
export type ReportSendStatus = (typeof REPORT_SEND_STATUSES)[number];
export const REPORT_SEND_STATUS_LABELS: Record<ReportSendStatus, string> = { enviando: "Enviando", enviado: "Enviado", falhou: "Não saiu", vazio: "Nada a informar" };

/** Um envio: só data e resultado. O conteúdo não é guardado. */
export interface ReportSend {
  period: string;
  at: string;
  status: ReportSendStatus;
  attempts: number;
  error?: string;
}

/** Relatório de uma pessoa num escritório. Id `<escritório>__<pessoa>__<relatório>`. */
export interface ReportSubscription extends BaseEntity {
  officeId: string;
  partnerUserId: string;
  kind: ReportKind;
  active: boolean;
  /** Do mais recente para o mais antigo. */
  sends: ReportSend[];
  /** Último "Enviar para mim agora", para não repetir em seguida. */
  manualAt?: string;
  updatedBy?: string;
}

export const reportSubscriptionId = (officeId: string, partnerUserId: string, kind: ReportKind): string => `${officeId}__${partnerUserId}__${kind}`;

const MAX_SENDS = 12;
const MAX_ATTEMPTS = 3;
const STALE_MS = 3_600_000;

/** Situação do envio agora: o que ficou no meio (o servidor caiu) conta como falha depois de uma hora. */
export const sendStatusAt = ({ status, at }: Pick<ReportSend, "status" | "at">, now: Date): ReportSendStatus => (status === "enviando" && now.getTime() - Date.parse(at) > STALE_MS ? "falhou" : status);

/** O envio do período ainda falta: nunca tentado ou com falha, até três tentativas. */
export function sendIsPending(sends: readonly ReportSend[], period: string, now: Date): boolean {
  const last = sends[0];
  return last?.period !== period || (sendStatusAt(last, now) === "falhou" && last.attempts < MAX_ATTEMPTS);
}

/** Registra a tentativa: a do mesmo período é atualizada; a de um período novo entra na frente. */
export function withSend(sends: readonly ReportSend[], period: string, status: ReportSendStatus, at: string, error?: string): ReportSend[] {
  const [last, ...older] = sends;
  const same = last?.period === period ? last : undefined;
  // A resposta do provedor fecha a tentativa que já foi contada ao reservar.
  const attempts = (same?.attempts ?? 0) + (same?.status === "enviando" && status !== "enviando" ? 0 : 1);
  return [{ period, at, status, attempts, ...(error ? { error } : {}) }, ...(same ? older : sends)].slice(0, MAX_SENDS);
}

// ---------------------------------------------------------------------------
// Quando sai
// ---------------------------------------------------------------------------

export interface DayRange {
  from: string;
  to: string;
}
export interface ReportPeriod {
  /** Dia a que o relatório se refere. */
  day: string;
  /** Um envio por pessoa e período. */
  key: string;
  /** O que ainda vence. */
  ahead: DayRange;
  /** O que já fechou: a semana ou o mês anterior. */
  back?: DayRange;
}

const mondayOf = (day: string) => addDays(day, -((weekdayOf(day) + 6) % 7));
const lastDayOf = (month: string) => addDays(`${addMonths(month, 1)}-01`, -1);

/** O período do relatório de hoje. Fora de dia útil (só a prévia), o do próximo dia útil, que é o que vai sair. */
export function reportPeriod(kind: ReportKind, today: string): ReportPeriod {
  const day = toBusinessDay(today, "postergar");
  if (kind === "dia") {
    // Vai até a véspera do próximo envio: o que vence no fim de semana ou no feriado não pode esperar.
    return { day, key: day, ahead: { from: day, to: addDays(addBusinessDays(day, 1), -1) } };
  }
  if (kind === "semana") {
    const monday = mondayOf(day);
    return { day, key: monday, ahead: { from: day, to: addDays(monday, 6) }, back: { from: addDays(monday, -7), to: addDays(monday, -1) } };
  }
  const month = monthOf(day);
  const closed = addMonths(month, -1);
  return { day, key: closed, ahead: { from: day, to: lastDayOf(month) }, back: { from: `${closed}-01`, to: lastDayOf(closed) } };
}

const firstSendDay = (kind: ReportKind, day: string) => toBusinessDay(kind === "dia" ? day : kind === "semana" ? mondayOf(day) : `${monthOf(day)}-01`, "postergar");
/** Se a varredura falhar ou não der tempo no primeiro dia, o envio ainda sai nos dias úteis desta folga. */
const GRACE_DAYS: Record<ReportKind, number> = { dia: 0, semana: 2, mes: 4 };

export function isReportDay(kind: ReportKind, today: string): boolean {
  const first = firstSendDay(kind, today);
  return isBusinessDay(today) && today >= first && today <= addDays(first, GRACE_DAYS[kind]);
}

/**
 * O que falta enviar agora a uma pessoa, das assinaturas ligadas dela. No dia em que sai o da semana, o do dia não vai: o
 * da semana já traz tudo.
 */
export function reportsToSend<S extends Pick<ReportSubscription, "kind" | "sends">>(subscriptions: readonly S[], today: string, now: Date): S[] {
  const pending = subscriptions.filter((s) => isReportDay(s.kind, today) && sendIsPending(s.sends, reportPeriod(s.kind, today).key, now));
  const weekly = subscriptions.find((s) => s.kind === "semana");
  const weeklyToday = weekly && (pending.includes(weekly) || (weekly.sends[0] && dateKey(weekly.sends[0].at) === today));
  return weeklyToday ? pending.filter((s) => s.kind !== "dia") : pending;
}

/** Próximo dia, depois de hoje, em que o relatório sai para a pessoa, pelas mesmas regras do envio. `subscriptions`: as ligadas dela. */
export function nextSendDay(kind: ReportKind, subscriptions: readonly Pick<ReportSubscription, "kind" | "sends">[], today: string): string {
  let all = subscriptions.some((s) => s.kind === kind) ? [...subscriptions] : [...subscriptions, { kind, sends: [] }];
  for (let day = addDays(today, 1); ; day = addDays(day, 1)) {
    const at = new Date(`${day}T12:00:00Z`);
    const going = reportsToSend(all, day, at);
    if (going.some((s) => s.kind === kind)) return day;
    // O que sai antes conta como enviado: o da semana só segura o do dia no próprio dia em que sai.
    all = all.map((s) => (going.includes(s) ? { ...s, sends: withSend(s.sends, reportPeriod(s.kind, day).key, "enviado", at.toISOString()) } : s));
  }
}

// ---------------------------------------------------------------------------
// O que diz
// ---------------------------------------------------------------------------

export type ReportTone = "ruim" | "atencao" | "bom";
export interface ReportTile {
  label: string;
  value: string;
  tone?: ReportTone;
}
export interface ReportLine {
  title: string;
  detail?: string;
  /** À direita: prazo, valor ou percentual. */
  end?: string;
  tone?: ReportTone;
}
export interface ReportSection {
  title: string;
  lines: ReportLine[];
  /** Quantas ficaram fora da lista. */
  more: number;
  link: { label: string; href: string };
}
export interface OfficeReport {
  kind: ReportKind;
  subject: string;
  title: string;
  /** Período por extenso. */
  period: string;
  officeName: string;
  tiles: ReportTile[];
  sections: ReportSection[];
}

/** Dados do escritório, os mesmos das telas. Assunto que o escritório não tem: lista vazia. */
export interface ReportData {
  officeName: string;
  /** Pessoas do escritório, por id. */
  people: ReadonlyMap<string, string>;
  /** Abertas e as que venciam no período fechado. */
  tasks: readonly TaskRow[];
  certificates: readonly { clientName: string; productName: string; situation: CertificateSituation; validUntil?: string; daysToEnd?: number; renewedBy?: string }[];
  licenses: readonly { clientName: string; system: string; situation: LicenseSituation; endDateKey?: string; autoRenew: boolean }[];
  commissions: readonly { group: PortalCommissionGroup; amount: number; paidOn?: string }[];
  finance?: ReportFinance;
}
/** O caixa do escritório (seção 8.6). */
export interface ReportFinance {
  /** Contas do escritório em aberto. */
  bills: readonly Pick<FinanceEntry, "description" | "installment" | "amount" | "dueDate" | "open" | "status" | "told">[];
  /** Clientes em atraso; `told`: destas contas, as que eles avisaram que pagaram. */
  owing: readonly { clientName: string; count: number; total: number; oldest: string; told: number }[];
  /** O que entrou e saiu no mês fechado; só no fechamento. */
  closed?: Omit<ResultMonth, "month">;
}

/** Quem lê: o que a função da pessoa permite ver. */
export interface ReportReader {
  id: string;
  /** "proprias": só as que estão com a pessoa. */
  tasks: "escritorio" | "proprias" | null;
  team: boolean;
  certificates: boolean;
  licenses: boolean;
  commissions: boolean;
  finance: boolean;
}

/** O relatório tem de onde tirar conteúdo para a pessoa: o do dia só fala de tarefas; os outros, do que ela vê. */
export const reportHasSource = (kind: ReportKind, reader: ReportReader): boolean => Boolean(reader.tasks) || (kind !== "dia" && (reader.certificates || reader.licenses || reader.commissions || reader.finance));

const TASKS = "/portal-contador/tarefas";
const FINANCE = "/portal-contador/financeiro";
const MAX_LINES = 10;
const MAX_SHORT = 5;
/** Certificado vencido há mais tempo que isto deixa de ser lembrado. */
const EXPIRED_DAYS = 60;
const WEEKDAYS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];

const count = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;
const within = (day: string | undefined, range: DayRange) => Boolean(day && day >= range.from && day <= range.to);
const shortDay = (day: string) => `${WEEKDAYS[weekdayOf(day)].slice(0, 3)}, ${brDate(day).slice(0, 5)}`;
/** Até quando o do dia vai: "hoje" ou, na véspera de folga, "até domingo". */
const untilText = ({ day, ahead }: ReportPeriod) => (ahead.to === day ? "hoje" : `até ${WEEKDAYS[weekdayOf(ahead.to)]}`);
const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const byText = (a: string, b: string) => a.localeCompare(b, "pt-BR");
const joined = (parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" · ") || undefined;

function section(title: string, lines: ReportLine[], max: number, label: string, href: string): ReportSection[] {
  return lines.length ? [{ title, lines: lines.slice(0, max), more: Math.max(0, lines.length - max), link: { label, href } }] : [];
}

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

const taskName = (t: TaskRow) => (t.competence ? `${t.title} ${competenceLabel(t.competence)}` : t.title);

interface TaskPart {
  late: number;
  due: number;
  pct: number | null;
  tiles: ReportTile[];
  sections: ReportSection[];
}

function taskPart(kind: ReportKind, period: ReportPeriod, data: ReportData, reader: ReportReader): TaskPart {
  const { day } = period;
  const rows = reader.tasks === "proprias" ? data.tasks.filter((t) => t.holderId === reader.id) : reader.tasks ? data.tasks : [];
  const mine = reader.tasks === "proprias";
  const personOf = (t: TaskRow) => (mine ? undefined : ((t.holderId && data.people.get(t.holderId)) ?? "sem responsável"));

  const late = rows.filter((t) => inSituation(t, "atrasada", day)).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || byText(a.title, b.title) || byText(a.clientName ?? "", b.clientName ?? ""));
  const due = rows.filter((t) => t.open && within(t.dueDate, period.ahead));
  const closed = period.back ? rows.filter((t) => within(t.dueDate, period.back!)) : [];
  const stats = taskStats(closed, day);
  const pct = onTimePct(stats);

  const lateLines = late.map((t): ReportLine => {
    const days = daysBetween(t.dueDate, day);
    return { title: taskName(t), detail: joined([t.clientName, personOf(t)]), end: `há ${count(days, "dia", "dias")}`, tone: "ruim" };
  });
  // A mesma obrigação de muitos clientes vira uma linha: "DAS 11/2026 · 118 clientes".
  const dueLines = [...groupBy(due, (t) => `${t.dueDate}|${taskName(t)}`).entries()]
    .sort(([a], [b]) => byText(a, b))
    .map(([, group]): ReportLine => {
      const [t] = group;
      return { title: taskName(t), detail: group.length > 1 ? `${formatNumber(group.length)} clientes` : joined([t.clientName, personOf(t)]), end: shortDay(t.dueDate) };
    });

  const pctTone = (value: number): ReportTone => (value >= 95 ? "bom" : value >= 80 ? "atencao" : "ruim");
  const pctTile = (label: string): ReportTile[] => (pct === null ? [] : [{ label, value: `${pct}%`, tone: pctTone(pct) }]);

  const holders = (list: readonly TaskRow[]) => groupBy(list, (t) => t.holderId ?? NO_ONE);
  const nameOf = (id: string) => data.people.get(id) ?? "Sem responsável";
  /** Da semana: a carga de cada pessoa daqui para a frente. */
  const teamLoad = (): ReportLine[] => {
    const [lateBy, dueBy] = [holders(late), holders(due)];
    return [...new Set([...lateBy.keys(), ...dueBy.keys()])]
      .map((id) => ({ name: nameOf(id), late: lateBy.get(id)?.length ?? 0, due: dueBy.get(id)?.length ?? 0 }))
      .sort((a, b) => b.late - a.late || b.due - a.due || byText(a.name, b.name))
      .map((p) => ({ title: p.name, detail: p.due ? `${count(p.due, "vence", "vencem")} nesta semana` : "Nada vence nesta semana", ...(p.late ? { end: count(p.late, "atrasada", "atrasadas"), tone: "ruim" as const } : {}) }));
  };
  /** Do mês: o resultado de cada pessoa no mês fechado, de quem mais atrasou para quem menos atrasou. */
  const teamResult = (): ReportLine[] =>
    [...holders(closed).entries()]
      .map(([id, list]) => ({ name: nameOf(id), stats: taskStats(list, day) }))
      .flatMap(({ name, stats }) => {
        const own = onTimePct(stats);
        return own === null ? [] : [{ own, line: { title: name, detail: joined([count(stats.concluida, "concluída", "concluídas"), stats.aberta > 0 && `${formatNumber(stats.aberta)} em aberto`]), end: `${own}% no prazo`, tone: pctTone(own) } }];
      })
      .sort((a, b) => a.own - b.own || byText(a.line.title, b.line.title))
      .map(({ line }) => line);
  /** Onde o atraso do período fechado se concentra: por cliente e por rotina. */
  const worst = (keyOf: (t: TaskRow) => string | undefined): ReportLine[] =>
    [...groupBy(closed.filter((t) => t.status !== "dispensada" && keyOf(t)), (t) => keyOf(t)!).entries()]
      .map(([title, list]) => ({ title, total: list.length, bad: list.length - taskStats(list, day).onTime }))
      .filter((g) => g.bad > 0)
      .sort((a, b) => b.bad - a.bad || byText(a.title, b.title))
      .map((g) => ({ title: g.title, end: `${formatNumber(g.bad)} de ${formatNumber(g.total)}`, tone: "ruim" as const }));

  if (kind === "mes") {
    const month = monthOf(period.back!.from);
    const lateDone = stats.concluida - stats.onTime;
    return {
      late: late.length,
      due: due.length,
      pct,
      tiles: closed.length ? [...pctTile("Pontualidade"), { label: "No prazo", value: formatNumber(stats.onTime) }, { label: "Com atraso", value: formatNumber(lateDone), tone: lateDone ? "atencao" : undefined }, { label: "Ainda em aberto", value: formatNumber(stats.aberta), tone: stats.aberta ? "ruim" : undefined }] : [],
      sections: [
        ...(reader.team ? section("Equipe", teamResult(), MAX_LINES, "Ver a equipe", `${TASKS}?mes=${month}&visao=equipe`) : []),
        ...section("Clientes com mais tarefas fora do prazo", worst((t) => t.clientName), MAX_SHORT, "Ver as tarefas do mês", `${TASKS}?mes=${month}`),
        ...section("Rotinas com mais tarefas fora do prazo", worst((t) => t.title), MAX_SHORT, "Ver as tarefas do mês", `${TASKS}?mes=${month}`),
        ...section("Atrasadas agora", lateLines, MAX_LINES, "Ver as atrasadas", `${TASKS}?situacao=atrasada`),
      ],
    };
  }
  const window = kind === "semana" ? "Vencem nesta semana" : `Vencem ${untilText(period)}`;
  return {
    late: late.length,
    due: due.length,
    pct,
    tiles: late.length || due.length || closed.length ? [{ label: "Atrasadas", value: formatNumber(late.length), tone: late.length ? "ruim" : "bom" }, { label: window, value: formatNumber(due.length) }, ...pctTile("Pontualidade na semana passada")] : [],
    sections: [
      ...section("Atrasadas", lateLines, MAX_LINES, "Ver as atrasadas", `${TASKS}?situacao=atrasada`),
      ...section(window, dueLines, MAX_LINES, "Ver as tarefas", TASKS),
      ...(reader.team && kind === "semana" ? section("Equipe", teamLoad(), MAX_LINES, "Ver a equipe", `${TASKS}?visao=equipe`) : []),
    ],
  };
}

function certificateLines(data: ReportData): ReportLine[] {
  return data.certificates
    .filter((c) => !c.renewedBy && (c.situation === "a_vencer" || (c.situation === "vencido" && (c.daysToEnd ?? 0) >= -EXPIRED_DAYS)))
    .sort((a, b) => (a.validUntil ?? "").localeCompare(b.validUntil ?? ""))
    .map((c) => ({ title: c.clientName, detail: c.productName, end: `${c.situation === "vencido" ? "venceu" : "vence"} ${brDate(c.validUntil ?? "")}`, tone: c.situation === "vencido" ? "ruim" : "atencao" }));
}

function licenseLines(data: ReportData): ReportLine[] {
  const order: LicenseSituation[] = ["vencida", "suspensa", "a_vencer"];
  const rows = data.licenses
    .filter((l) => order.includes(l.situation) && !(l.situation === "a_vencer" && l.autoRenew))
    .sort((a, b) => order.indexOf(a.situation) - order.indexOf(b.situation) || (a.endDateKey ?? "").localeCompare(b.endDateKey ?? "") || byText(a.clientName, b.clientName));
  // Um cliente com vários sistemas na mesma situação é uma linha só.
  return [...groupBy(rows, (l) => `${l.clientName}|${l.situation}|${l.situation === "suspensa" ? "" : l.endDateKey}`).values()].map((group) => {
    const [l] = group;
    return {
      title: l.clientName,
      detail: group.map((g) => g.system).join(", "),
      end: l.situation === "suspensa" ? "suspensa" : `${l.situation === "vencida" ? "venceu" : "vence"}${l.endDateKey ? ` ${brDate(l.endDateKey)}` : ""}`,
      tone: l.situation === "a_vencer" ? "atencao" : "ruim",
    };
  });
}

function commissionLines(kind: ReportKind, back: DayRange, data: ReportData): ReportLine[] {
  const sum = (rows: ReportData["commissions"]) => rows.reduce((total, c) => total + Math.round(c.amount * 100), 0) / 100;
  const line = (title: string, amount: number, tone?: ReportTone): ReportLine[] => (amount > 0 ? [{ title, end: formatCurrency(amount), tone }] : []);
  const of = (group: PortalCommissionGroup) => data.commissions.filter((c) => c.group === group);
  return [
    ...line(kind === "mes" ? `Pagas em ${MONTH_NAMES[Number(back.from.slice(5, 7)) - 1]}` : "Pagas na semana passada", sum(of("paga").filter((c) => within(c.paidOn, back))), "bom"),
    ...line("A receber", sum(of("a_receber"))),
    ...(kind === "mes" ? line("Previstas", sum(of("prevista"))) : []),
  ];
}

function financeSections(kind: ReportKind, { day, ahead, back }: ReportPeriod, { bills, owing, closed }: ReportFinance): ReportSection[] {
  const billLines = bills
    .filter((b) => b.dueDate <= ahead.to)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || byText(a.description, b.description))
    .map((b): ReportLine => {
      const late = isLate(b, day);
      // Venceu no fim de semana ou feriado: ainda dá para pagar em dia.
      const until = !late && b.dueDate < day ? payableUntil(b.dueDate) : b.dueDate;
      return { title: entryTitle(b), detail: formatCurrency(b.amount), end: `${late ? "venceu" : "vence"} ${brDate(until)}`, tone: late ? "ruim" : undefined };
    });
  const owingLines = [...owing]
    .sort((a, b) => b.total - a.total || byText(a.clientName, b.clientName))
    .map((o): ReportLine => {
      const checking = o.told === o.count;
      return { title: o.clientName, detail: checking ? "Avisou que pagou: falta conferir" : o.count === 1 ? `Venceu ${brDate(o.oldest)}` : `${formatNumber(o.count)} contas, desde ${brDate(o.oldest)}`, end: formatCurrency(o.total), tone: checking ? undefined : "ruim" };
    });
  const resultLines: ReportLine[] =
    closed?.income || closed?.expense
      ? [
          { title: "Receitas", end: formatCurrency(closed.income) },
          { title: "Despesas", end: formatCurrency(closed.expense) },
          { title: closed.profit < 0 ? "Prejuízo" : "Lucro", end: formatCurrency(closed.profit), tone: closed.profit < 0 ? "ruim" : "bom" },
        ]
      : [];
  return [
    ...(kind === "mes" ? section(`O que entrou e saiu em ${MONTH_NAMES[Number(back!.from.slice(5, 7)) - 1]}`, resultLines, MAX_SHORT, "Ver o resultado", `${FINANCE}/resultado`) : section("Contas do escritório a pagar", billLines, MAX_LINES, "Ver as despesas", `${FINANCE}?tipo=pagar`)),
    ...section("Clientes em atraso", owingLines, MAX_SHORT, "Ver e cobrar", `${FINANCE}?tipo=receber&situacao=vencido`),
  ];
}

/** Monta o relatório de uma pessoa; null quando não há nada a dizer. */
export function buildReport(kind: ReportKind, today: string, data: ReportData, reader: ReportReader): OfficeReport | null {
  const period = reportPeriod(kind, today);
  const tasks = taskPart(kind, period, data, reader);
  // O do dia é só das tarefas: o resto já tem aviso próprio no portal e entra no da semana e no do mês.
  const extra = period.back
    ? [
        ...(reader.finance && data.finance ? financeSections(kind, period, data.finance) : []),
        ...(reader.certificates ? section("Certificados para renovar", certificateLines(data), MAX_SHORT, "Renovar no portal", "/portal-contador/certificados?situacao=a_vencer") : []),
        ...(reader.licenses ? section("Licenças que pedem atenção", licenseLines(data), MAX_SHORT, "Ver as licenças", "/portal-contador/licencas") : []),
        ...(reader.commissions ? section("Comissões do escritório", commissionLines(kind, period.back, data), MAX_SHORT, "Ver as comissões", "/portal-contador/comissoes") : []),
      ]
    : [];
  const sections = [...tasks.sections, ...extra];
  // Só números, sem nenhuma linha: vale enviar quando houve o que fechar no período.
  if (!sections.length && tasks.pct === null) return null;

  const own = reader.tasks === "proprias";
  const month = period.back ? monthLabel(monthOf(period.back.from)) : "";
  const pending = [tasks.due ? count(tasks.due, "vence", "vencem") : "", tasks.late ? count(tasks.late, "atrasada", "atrasadas") : ""].filter(Boolean).join(", ");
  const text = {
    dia: { headline: `${upperFirst(untilText(period))}: ${pending}`, title: own ? "Seu dia" : "O dia do escritório", period: `${upperFirst(WEEKDAYS[weekdayOf(period.day)])}, ${brDate(period.day)}` },
    semana: { headline: pending ? `Semana: ${pending}` : "Resumo da semana", title: own ? "Sua semana" : "A semana do escritório", period: `${brDate(period.key)} a ${brDate(period.ahead.to)}` },
    mes: { headline: tasks.pct === null ? `Fechamento de ${month}` : `${upperFirst(month)}: ${tasks.pct}% no prazo`, title: own ? "Seu fechamento do mês" : "Fechamento do mês", period: upperFirst(month) },
  }[kind];
  return { kind, subject: `${text.headline} · ${data.officeName}`.replace(/\s+/g, " "), title: text.title, period: text.period, officeName: data.officeName, tiles: tasks.tiles, sections };
}
