/** Portal do Contador — TaskInter: leitura das tarefas e rotinas do escritório ativo (seção 8.2). */
import { COLLECTIONS } from "@/domain/types";
import { dateKey } from "@/lib/format";
import { addDays, addMonths, monthOf } from "@/domain/partners/bank-calendar";
import type { OfficeClient, OfficeDepartment, TaxRegime } from "@/domain/partners/office-clients";
import { tagsInUse } from "@/domain/partners/office-clients";
import {
  audienceOf,
  calendarOf,
  filterTasks,
  holderOf,
  inSituation,
  nextOccurrences,
  sortTasks,
  taskStats,
  tasksOfMonth,
  teamStats,
  type CalendarDay,
  type Occurrence,
  type OfficeRoutine,
  type OfficeTask,
  type TaskFilters,
  type TaskRow,
  type TaskSituation,
  type TaskStats,
} from "@/domain/partners/office-tasks";
import type { ReportPeriod } from "@/domain/partners/office-reports";
import { ROUTINE_STARTERS } from "@/domain/partners/routine-starters";
import { listOfficePeople, listOwn, type PortalScope } from "./scope";

/** Resultados das ações, para as telas do portal (que só importam desta pasta). */
export type { ChangeOutcome, TaskSync } from "../partners/tasks";

export interface TaskPerson {
  id: string;
  name: string;
}
export interface TaskClient {
  id: string;
  name: string;
}
export interface TaskModel {
  id: string;
  name: string;
  department: OfficeDepartment;
  due: OfficeRoutine["due"];
  steps: string[];
}

/** Pessoas com acesso ativo ao escritório, em ordem de nome. */
export const activePeople = async (scope: PortalScope): Promise<TaskPerson[]> =>
  (await listOfficePeople(scope, ["ativo"])).map(({ person }) => ({ id: person.id, name: person.name })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
const byName = <T extends { name: string }>(rows: T[]) => rows.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

/** Tarefa com o nome do cliente e com quem está (quem saiu do escritório não conta). */
function rowsOf(tasks: readonly OfficeTask[], names: ReadonlyMap<string, string>, active: ReadonlySet<string>): TaskRow[] {
  return tasks.map((t) => {
    const holder = holderOf(t);
    return { ...t, clientName: t.clientId ? (names.get(t.clientId) ?? "Cliente") : undefined, holderId: holder && active.has(holder) ? holder : undefined };
  });
}

/**
 * Tarefas da tela do mês: as que vencem nele e, no mês corrente, as abertas que pedem atenção (atrasadas de antes e os
 * próximos 7 dias). As já geradas para os meses seguintes não saem do banco.
 */
async function monthTasks(scope: PortalScope, month: string, today: string): Promise<OfficeTask[]> {
  const current = monthOf(today) === month;
  // O mês seguinte só entra quando os próximos 7 dias chegam nele.
  const skipped = monthOf(addDays(today, 7)) === month ? addMonths(month, 1) : month;
  const [ofMonth, others] = await Promise.all([
    listOwn<OfficeTask>(COLLECTIONS.partnerTasks, scope, [["dueMonth", "==", month]]),
    current ? listOwn<OfficeTask>(COLLECTIONS.partnerTasks, scope, [["open", "==", true], ["dueMonth", "!=", month], ["dueMonth", "!=", skipped]]) : [],
  ]);
  return tasksOfMonth([...ofMonth, ...others], month, today);
}

export const TASKS_PAGE_SIZE = 50;

export interface TaskBoardQuery extends TaskFilters {
  month: string;
  situation?: TaskSituation;
  day?: string;
  page: number;
}

export interface TaskBoard {
  today: string;
  rows: TaskRow[];
  total: number;
  page: number;
  /** Indicadores do que os filtros mostram, antes de escolher um cartão ou um dia. */
  stats: TaskStats;
  calendar: CalendarDay[];
  team: { person: TaskPerson | null; stats: TaskStats }[];
  /** O mês tem alguma tarefa, sem contar os filtros. */
  any: boolean;
  people: TaskPerson[];
  clients: TaskClient[];
  routines: { id: string; name: string }[];
  /** Modelos de processo que podem ser iniciados. */
  models: TaskModel[];
  hasRoutines: boolean;
}

/** Tela de tarefas do mês: filtra, conta e pagina no servidor; só a página vai para o navegador. */
export async function getTaskBoard(scope: PortalScope, query: TaskBoardQuery, now: Date = new Date()): Promise<TaskBoard> {
  const today = dateKey(now);
  const [tasks, clients, routines, team] = await Promise.all([
    monthTasks(scope, query.month, today),
    listOwn<OfficeClient>(COLLECTIONS.partnerOfficeClients, scope),
    listOwn<OfficeRoutine>(COLLECTIONS.partnerRoutines, scope),
    activePeople(scope),
  ]);
  const inMonth = rowsOf(tasks, new Map(clients.map((c) => [c.id, c.tradeName])), new Set(team.map((p) => p.id)));
  const filtered = filterTasks(inMonth, query);
  const shown = sortTasks(filtered.filter((t) => (!query.situation || inSituation(t, query.situation, today)) && (!query.day || t.dueDate === query.day)));
  const page = Math.min(Math.max(1, query.page), Math.max(1, Math.ceil(shown.length / TASKS_PAGE_SIZE)));
  const references = new Map(routines.map((r) => [r.id, r.reference]));
  const names = new Map<string, string>();
  for (const t of inMonth) if (t.routineId && !t.manual) names.set(t.routineId, t.title);
  return {
    today,
    rows: shown.slice((page - 1) * TASKS_PAGE_SIZE, page * TASKS_PAGE_SIZE).map((t) => ({ ...t, reference: t.routineId ? references.get(t.routineId) : undefined })),
    total: shown.length,
    page,
    stats: taskStats(filtered, today),
    calendar: calendarOf(filtered, query.month, today),
    team: teamStats(filterTasks(inMonth, { ...query, who: undefined }), team, today),
    any: inMonth.length > 0,
    people: team,
    clients: byName(clients.filter((c) => c.status === "ativo").map((c) => ({ id: c.id, name: c.tradeName }))),
    routines: byName([...names].map(([id, name]) => ({ id, name }))),
    models: byName(routines.filter((r) => r.active && r.recurrence === "sob_demanda").map((r) => ({ id: r.id, name: r.name, department: r.department, due: r.due, steps: r.steps.map((s) => s.label) }))),
    hasRoutines: routines.length > 0,
  };
}

export interface TaskSummary {
  office: TaskStats;
  mine: TaskStats;
}

/** Resumo da Visão geral: o mesmo recorte da tela no mês corrente, do escritório e da própria pessoa. */
export async function getTaskSummary(scope: PortalScope, now: Date = new Date()): Promise<TaskSummary> {
  const today = dateKey(now);
  const me = scope.partnerUserId;
  const rows = rowsOf(await monthTasks(scope, monthOf(today), today), new Map(), new Set([me]));
  return { office: taskStats(rows, today), mine: taskStats(filterTasks(rows, { who: me }), today) };
}

/** Meses de aaaa-mm-dd a aaaa-mm-dd. */
function monthsBetween(from: string, to: string): string[] {
  const out = [monthOf(from)];
  while (out[out.length - 1] < monthOf(to)) out.push(addMonths(out[out.length - 1], 1));
  return out;
}

/** Tarefas dos relatórios por e-mail: as abertas que vencem até o fim do período e as que venciam no período fechado. */
export async function getReportTasks(scope: PortalScope, periods: readonly ReportPeriod[], team: readonly TaskPerson[]): Promise<TaskRow[]> {
  const last = monthOf(periods.map((p) => p.ahead.to).sort().at(-1)!);
  // As já geradas para os meses seguintes (até três) não saem do banco.
  const later = [1, 2, 3].map((n): ["dueMonth", "!=", string] => ["dueMonth", "!=", addMonths(last, n)]);
  const closed = [...new Set(periods.flatMap((p) => (p.back ? monthsBetween(p.back.from, p.back.to) : [])))];
  const [open, past, clients] = await Promise.all([
    listOwn<OfficeTask>(COLLECTIONS.partnerTasks, scope, [["open", "==", true], ...later]),
    closed.length ? listOwn<OfficeTask>(COLLECTIONS.partnerTasks, scope, [["open", "==", false], ["dueMonth", "in", closed]]) : [],
    listOwn<OfficeClient>(COLLECTIONS.partnerOfficeClients, scope),
  ]);
  return rowsOf([...open, ...past], new Map(clients.map((c) => [c.id, c.tradeName])), new Set(team.map((p) => p.id)));
}

/** Cliente nas telas de rotina: o que decide quem entra e quem recebe. */
export interface RoutineClient extends TaskClient {
  status: OfficeClient["status"];
  taxRegime?: TaxRegime;
  tags?: string[];
  owners?: OfficeClient["owners"];
}

export interface RoutineView extends OfficeRoutine {
  clientCount: number;
  next?: Occurrence;
}

export interface RoutineSettings {
  today: string;
  routines: RoutineView[];
  /** Chaves das rotinas prontas que o escritório ainda não tem. */
  missingStarters: string[];
  people: TaskPerson[];
  clients: RoutineClient[];
  tags: string[];
}

export async function getRoutineSettings(scope: PortalScope, now: Date = new Date()): Promise<RoutineSettings> {
  const today = dateKey(now);
  const [routines, clients, team] = await Promise.all([listOwn<OfficeRoutine>(COLLECTIONS.partnerRoutines, scope), listOwn<OfficeClient>(COLLECTIONS.partnerOfficeClients, scope), activePeople(scope)]);
  const have = new Set(routines.map((r) => r.starterKey));
  return {
    today,
    routines: byName(routines.map((r) => ({ ...r, clientCount: audienceOf(r.audience, clients).length, next: nextOccurrences(r, today, 1)[0] }))),
    missingStarters: ROUTINE_STARTERS.filter((s) => !have.has(s.key)).map((s) => s.key),
    people: team,
    clients: byName(clients.filter((c) => c.status === "ativo").map((c) => ({ id: c.id, name: c.tradeName, status: c.status, taxRegime: c.taxRegime, tags: c.tags, owners: c.owners }))),
    tags: tagsInUse(clients),
  };
}
