/**
 * Portal do Contador — TaskInter: rotinas (modelos) e tarefas do escritório (seção 8.2 da especificação). Puro.
 *
 * - Rotina: o que se repete (DAS todo mês, ECD todo ano) ou um processo que se inicia à mão (abertura de empresa), com
 *   prazo, quem entra (regime, etiqueta, clientes escolhidos ou o próprio escritório), responsável e etapas.
 * - Tarefa: a rotina de um cliente numa competência, ou uma avulsa. O planejador (`planTasks`) compara o que as rotinas
 *   pedem com o que existe e devolve o que criar, atualizar ou retirar; tarefa em que alguém mexeu nunca muda sozinha.
 * - Quem faz: o responsável do departamento no cadastro do cliente ou, sem ele, o da rotina. A etapa pode ter o próprio
 *   responsável (cascata): a tarefa "está com" quem tem a primeira etapa aberta.
 */
import type { BaseEntity } from "../types";
import type { OfficeClient, OfficeDepartment, TaxRegime } from "./office-clients";
import { TAX_REGIME_LABELS, hasTag, plain } from "./office-clients";
import {
  addBusinessDays,
  addDays,
  addMonths,
  dayKeyOf,
  daysBetween,
  daysInMonth,
  isDayKey,
  isMonthKey,
  lastBusinessDay,
  monthOf,
  nthBusinessDay,
  toBusinessDay,
} from "./bank-calendar";

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export const ROUTINE_RECURRENCES = ["mensal", "trimestral", "anual", "sob_demanda"] as const;
export type RoutineRecurrence = (typeof ROUTINE_RECURRENCES)[number];
export const ROUTINE_RECURRENCE_LABELS: Record<RoutineRecurrence, string> = {
  mensal: "Todo mês",
  trimestral: "Todo trimestre",
  anual: "Todo ano",
  sob_demanda: "Só quando eu iniciar",
};

export const DUE_KINDS = ["dia", "dia_util", "ultimo_dia_util"] as const;
export type DueKind = (typeof DUE_KINDS)[number];
export const DUE_ADJUSTS = ["antecipar", "postergar", "manter"] as const;
export type DueAdjust = (typeof DUE_ADJUSTS)[number];

/** Prazo da rotina. Sob demanda: `day` são dias corridos depois do início. */
export interface RoutineDue {
  kind: DueKind;
  /** "dia": 1 a 31 (mês menor usa o último dia). "dia_util": 1 a 22. Sob demanda: 0 a 365. */
  day?: number;
  /** Só "dia" (e sob demanda): o que fazer quando não é dia útil. */
  adjust?: DueAdjust;
  /** Só "dia_util": conta como a CLT para o salário (sábado conta). */
  saturday?: boolean;
  /** Mensal e trimestral: em que mês vence, contado do fim da competência (0 = no próprio mês). */
  monthsAfter?: number;
  /** Anual: mês do vencimento (1 a 12). */
  month?: number;
  /** Anual: 1 = refere-se ao ano anterior; 0 = ao próprio ano. */
  yearsAfter?: number;
}

export const AUDIENCE_MODES = ["filtro", "clientes", "escritorio"] as const;
export type AudienceMode = (typeof AUDIENCE_MODES)[number];

/** Quem entra na rotina. "filtro" sem regime nem etiqueta = todos os clientes ativos. */
export interface RoutineAudience {
  mode: AudienceMode;
  regimes: TaxRegime[];
  /** Basta o cliente ter uma delas. */
  tags: string[];
  clientIds: string[];
}

export interface RoutineStep {
  id: string;
  label: string;
  /** Pessoa do escritório que faz a etapa; sem ela, quem faz é o responsável da tarefa. */
  assigneeId?: string;
}

export interface OfficeRoutine extends BaseEntity {
  officeId: string;
  name: string;
  department: OfficeDepartment;
  recurrence: RoutineRecurrence;
  due: RoutineDue;
  /** Meta interna: dias úteis antes do prazo. */
  goalDays: number;
  /** Primeira competência (aaaa-mm; no trimestre e no ano, o último mês). Vazia: do próximo vencimento em diante. */
  startCompetence?: string;
  audience: RoutineAudience;
  /** Responsável de quem não tem responsável do departamento no cadastro do cliente. */
  assigneeId?: string;
  steps: RoutineStep[];
  /** Base legal ou orientação, em texto livre. */
  reference?: string;
  /** Veio do pacote de rotinas prontas (não é oferecida de novo). */
  starterKey?: string;
  active: boolean;
  updatedBy?: string;
}

export const TASK_STATUSES = ["a_fazer", "em_andamento", "concluida", "dispensada"] as const;
export type OfficeTaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABELS: Record<OfficeTaskStatus, string> = { a_fazer: "A fazer", em_andamento: "Em andamento", concluida: "Concluída", dispensada: "Dispensada" };

export interface TaskStep extends RoutineStep {
  doneAt?: string;
  doneByName?: string;
}
export interface TaskLogEntry {
  at: string;
  byName: string;
  text: string;
}

export interface OfficeTask extends BaseEntity {
  officeId: string;
  routineId?: string;
  /** Criada à mão (avulsa ou de um processo iniciado): o planejador não mexe nela. */
  manual?: boolean;
  /** Cliente do escritório (`OfficeClient.id`); vazio = do próprio escritório. */
  clientId?: string;
  title: string;
  department: OfficeDepartment;
  /** aaaa-mm, aaaa-Tn ou aaaa. */
  competence?: string;
  dueDate: string;
  /** Meta interna (igual ao prazo quando a rotina não tem meta). */
  goalDate: string;
  /** Mês do prazo (aaaa-mm): consulta por igualdade. */
  dueMonth: string;
  status: OfficeTaskStatus;
  /** A fazer ou em andamento: consulta por igualdade. */
  open: boolean;
  assigneeId?: string;
  /** Alguém escolheu o responsável desta tarefa: a rotina não troca mais. */
  assignedManually?: boolean;
  /** Alguém trabalhou nela: a rotina não altera nem retira mais. */
  touched?: boolean;
  /** Como estava antes da última etapa ou encerramento: desfaz o clique. Qualquer outra mudança apaga. */
  before?: Pick<OfficeTask, "status" | "assigneeId" | "touched"> & { byId: string; steps: string[] };
  steps: TaskStep[];
  note?: string;
  closedAt?: string;
  /** Dia do encerramento no fuso da operação (aaaa-mm-dd), para saber se foi no prazo. */
  closedOn?: string;
  closedByName?: string;
  /** Protocolo ou observação da conclusão; motivo da dispensa. */
  closeNote?: string;
  log: TaskLogEntry[];
  updatedBy?: string;
}

export const MAX_ROUTINES = 100;
export const MAX_STEPS = 20;
export const MAX_BULK_TASKS = 200;
/** Tarefas que uma mudança pode criar de uma vez: acima disso, quase sempre é engano na escolha dos clientes. */
export const MAX_NEW_TASKS = 20_000;
const MAX_LOG = 40;

// ---------------------------------------------------------------------------
// Prazos e competências
// ---------------------------------------------------------------------------

export interface Occurrence {
  competence: string;
  dueDate: string;
  goalDate: string;
}

const adjusted = (day: string, adjust: DueAdjust | undefined) => (adjust === "antecipar" || adjust === "postergar" ? toBusinessDay(day, adjust) : day);

/** Data do prazo no mês do vencimento (o ajuste de dia útil pode cair no mês vizinho). */
export function dueDateIn(due: RoutineDue, month: string): string {
  if (due.kind === "ultimo_dia_util") return lastBusinessDay(month);
  const n = Math.max(1, due.day ?? 1);
  if (due.kind === "dia_util") return nthBusinessDay(month, n, due.saturday ? "trabalhista" : "bancario");
  const [year, m] = [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
  return adjusted(dayKeyOf(year, m, Math.min(n, daysInMonth(year, m))), due.adjust);
}

const QUARTER = /^(\d{4})-T([1-4])$/;
const quarterOf = (month: string) => `${month.slice(0, 4)}-T${Math.ceil(Number(month.slice(5, 7)) / 3)}`;

/** Último mês da competência (aaaa-mm), para comparar competências de tamanhos diferentes. */
export function competenceEnd(competence: string): string {
  if (/^\d{4}$/.test(competence)) return `${competence}-12`;
  const q = QUARTER.exec(competence);
  return q ? `${q[1]}-${String(Number(q[2]) * 3).padStart(2, "0")}` : competence;
}

export function competenceLabel(competence: string | undefined): string {
  if (!competence) return "";
  const q = QUARTER.exec(competence);
  if (q) return `${q[2]}º tri/${q[1]}`;
  return isMonthKey(competence) ? `${competence.slice(5, 7)}/${competence.slice(0, 4)}` : competence;
}

export const goalFor = (dueDate: string, goalDays: number): string => (goalDays > 0 ? addBusinessDays(dueDate, -goalDays) : dueDate);

type Schedule = Pick<OfficeRoutine, "recurrence" | "due" | "goalDays" | "startCompetence">;

/** O que a rotina vence no mês (aaaa-mm), ou null. */
export function occurrenceIn(routine: Schedule, month: string): Occurrence | null {
  const { recurrence, due } = routine;
  let competence: string;
  if (recurrence === "mensal") competence = addMonths(month, -(due.monthsAfter ?? 0));
  else if (recurrence === "trimestral") {
    const end = addMonths(month, -(due.monthsAfter ?? 0));
    if (Number(end.slice(5, 7)) % 3 !== 0) return null;
    competence = quarterOf(end);
  } else if (recurrence === "anual") {
    if (Number(month.slice(5, 7)) !== due.month) return null;
    competence = String(Number(month.slice(0, 4)) - (due.yearsAfter ?? 0));
  } else return null;
  if (routine.startCompetence && competenceEnd(competence) < routine.startCompetence) return null;
  const dueDate = dueDateIn(due, month);
  return { competence, dueDate, goalDate: goalFor(dueDate, routine.goalDays) };
}

/** Próximos prazos da rotina a partir de hoje (prévia do formulário e lista de rotinas). */
export function nextOccurrences(routine: Schedule, today: string, count: number): Occurrence[] {
  const out: Occurrence[] = [];
  for (let i = -1; i < 40 && out.length < count; i++) {
    const o = occurrenceIn(routine, addMonths(monthOf(today), i));
    if (o && o.dueDate >= today) out.push(o);
  }
  return out;
}

/** Prazo de um processo iniciado à mão. */
export const onDemandDue = (due: RoutineDue, start: string): string => adjusted(addDays(start, due.day ?? 0), due.adjust);

/** Quantos meses à frente as tarefas já aparecem: o anual pede mais antecedência. */
const leadMonths = (recurrence: RoutineRecurrence): number => (recurrence === "anual" ? 3 : 1);
const MAX_LEAD = 3;

/**
 * Meses de vencimento que a rotina já deve ter gerado. Começa no mês anterior: o prazo do dia 31 que não é dia útil
 * pode vencer no começo deste mês.
 */
const plannedMonths = (recurrence: RoutineRecurrence, today: string): string[] =>
  recurrence === "sob_demanda" ? [] : Array.from({ length: leadMonths(recurrence) + 2 }, (_, i) => addMonths(monthOf(today), i - 1));

/** Meses em que pode haver tarefa planejada (com a folga do ajuste de dia útil): o que o planejador precisa ler. */
export const planningWindow = (today: string): string[] => Array.from({ length: MAX_LEAD + 3 }, (_, i) => addMonths(monthOf(today), i - 1));

const MONTHS_AFTER = ["do próprio mês", "do mês seguinte", "do 2º mês seguinte", "do 3º mês seguinte"];
export const MONTH_NAMES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"] as const;
export const monthLabel = (month: string): string => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`;
/** O mês como se fala no rótulo dos cartões: "dezembro" no ano de `today`; "dezembro de 2025" em outro ano. */
export const monthName = (month: string, today: string): string => (month.slice(0, 4) === today.slice(0, 4) ? MONTH_NAMES[Number(month.slice(5, 7)) - 1] : monthLabel(month));

/** Prazo em texto: "Dia 20 do mês seguinte (antecipa se não for dia útil)". */
export function dueLabel({ due, recurrence }: Pick<OfficeRoutine, "recurrence" | "due">): string {
  const adjust = due.adjust === "antecipar" ? " (antecipa se não for dia útil)" : due.adjust === "postergar" ? " (adia se não for dia útil)" : "";
  if (recurrence === "sob_demanda") return `${due.day ?? 0} ${due.day === 1 ? "dia" : "dias"} depois do início${adjust}`;
  const when = recurrence === "anual" ? `de ${MONTH_NAMES[(due.month ?? 1) - 1]}` : MONTHS_AFTER[due.monthsAfter ?? 0];
  if (due.kind === "ultimo_dia_util") return `Último dia útil ${when}`;
  if (due.kind === "dia_util") return `${due.day}º dia útil ${when}${due.saturday ? " (sábado conta)" : ""}`;
  return `Dia ${due.day === 1 ? "1º" : due.day} ${when}${adjust}`;
}

// ---------------------------------------------------------------------------
// Conferência da rotina
// ---------------------------------------------------------------------------

export type RoutineInput = Pick<OfficeRoutine, "name" | "department" | "recurrence" | "due" | "goalDays" | "startCompetence" | "audience" | "assigneeId" | "steps" | "reference">;

/** Primeiro problema da rotina, em texto para a tela; null = pode salvar. */
export function routineProblem(r: RoutineInput): string | null {
  if (r.name.trim().length < 3) return "Dê um nome à rotina.";
  const { due } = r;
  const between = (v: number | undefined, min: number, max: number) => v !== undefined && Number.isInteger(v) && v >= min && v <= max;
  if (r.recurrence === "sob_demanda") {
    if (!between(due.day, 0, 365)) return "Informe em quantos dias o processo deve terminar (0 a 365).";
  } else {
    if (due.kind === "dia" && !between(due.day, 1, 31)) return "Informe o dia do vencimento (1 a 31).";
    if (due.kind === "dia_util" && !between(due.day, 1, 22)) return "Informe qual dia útil (1 a 22).";
    if (r.recurrence === "anual" ? !between(due.month, 1, 12) || !between(due.yearsAfter ?? 0, 0, 1) : !between(due.monthsAfter ?? 0, 0, 3)) return "Informe o mês do vencimento.";
  }
  if (!between(r.goalDays, 0, 20)) return "A meta interna vai de 0 a 20 dias úteis.";
  if (r.startCompetence && !isMonthKey(r.startCompetence)) return "Competência inicial inválida.";
  if (r.audience.mode === "clientes" && !r.audience.clientIds.length && r.recurrence !== "sob_demanda") return "Escolha ao menos um cliente.";
  if (r.steps.length > MAX_STEPS) return `No máximo ${MAX_STEPS} etapas.`;
  if (r.steps.some((s) => !s.label.trim())) return "Há uma etapa sem descrição.";
  return null;
}

// ---------------------------------------------------------------------------
// Quem entra
// ---------------------------------------------------------------------------

export type AudienceClient = Pick<OfficeClient, "id" | "document" | "status" | "taxRegime" | "tags" | "owners">;

/** Clientes ativos que entram na rotina (vazio no modo "escritorio"). */
export function audienceOf<T extends Pick<AudienceClient, "id" | "status" | "taxRegime" | "tags">>(audience: RoutineAudience, clients: readonly T[]): T[] {
  if (audience.mode === "escritorio") return [];
  const chosen = new Set(audience.clientIds);
  return clients.filter(
    (c) =>
      c.status === "ativo" &&
      (audience.mode === "clientes"
        ? chosen.has(c.id)
        : (!audience.regimes.length || (c.taxRegime !== undefined && audience.regimes.includes(c.taxRegime))) && (!audience.tags.length || audience.tags.some((t) => hasTag(c, t)))),
  );
}

export function audienceLabel(a: RoutineAudience): string {
  if (a.mode === "escritorio") return "O próprio escritório";
  if (a.mode === "clientes") return "Clientes escolhidos";
  const parts = [a.regimes.map((r) => TAX_REGIME_LABELS[r]).join(", "), a.tags.length ? `etiqueta ${a.tags.join(" ou ")}` : ""].filter(Boolean);
  return parts.length ? parts.join(" com ") : "Todos os clientes";
}

// ---------------------------------------------------------------------------
// Planejador
// ---------------------------------------------------------------------------

export type OfficeTaskData = Omit<OfficeTask, keyof BaseEntity> & { id: string };

export interface TaskPlan {
  create: OfficeTaskData[];
  /** Tarefas já com a mudança aplicada. */
  update: OfficeTask[];
  remove: string[];
}

/** Id da tarefa de rotina: a mesma rotina, cliente e competência nunca duplica. */
export const routineTaskId = (routineId: string, document: string | undefined, competence: string): string => `${routineId}__${document ?? "escritorio"}__${competence}`;

/** Ninguém trabalhou nela: a rotina ainda pode atualizar ou retirar. */
export const isUntouched = (t: Pick<OfficeTask, "status" | "touched">): boolean => t.status === "a_fazer" && !t.touched;

const sameLabels = (a: readonly RoutineStep[], b: readonly RoutineStep[]) => a.length === b.length && a.every((s, i) => s.id === b[i].id && s.label === b[i].label);
const sameSteps = (a: readonly RoutineStep[], b: readonly RoutineStep[]) => sameLabels(a, b) && a.every((s, i) => s.assigneeId === b[i].assigneeId);

/** Cópia limpa das etapas do modelo; quem saiu do escritório não recebe etapa. */
export const stepsFrom = (steps: readonly RoutineStep[], activePeople: ReadonlySet<string>): TaskStep[] =>
  steps.map((s) => (s.assigneeId && activePeople.has(s.assigneeId) ? { id: s.id, label: s.label, assigneeId: s.assigneeId } : { id: s.id, label: s.label }));

export interface PlanInput {
  today: string;
  officeId: string;
  routines: readonly OfficeRoutine[];
  clients: readonly AudienceClient[];
  /** Tarefas (de qualquer situação) dos clientes dados que vencem na janela de `planningWindow`. */
  tasks: readonly OfficeTask[];
  /** Pessoas com vínculo ativo no escritório. */
  activePeople: ReadonlySet<string>;
}

/**
 * Compara o que as rotinas pedem com o que existe:
 * - falta e o prazo ainda não passou → criar (nunca nasce atrasada);
 * - existe, ninguém mexeu e o prazo não passou → acompanhar a rotina (prazo, etapas, nome, responsável);
 * - existe, ninguém mexeu, o prazo não passou e a rotina não pede mais (pausada, cliente fora) → retirar;
 * - atrasada, iniciada, concluída ou dispensada → nunca muda.
 */
export function planTasks({ today, officeId, routines, clients, tasks, activePeople }: PlanInput): TaskPlan {
  const plan: TaskPlan = { create: [], update: [], remove: [] };
  // Só as tarefas das rotinas dadas: planejar uma rotina nunca mexe nas das outras.
  const asked = new Set(routines.map((r) => r.id));
  const planned = tasks.filter((t) => t.routineId && !t.manual && asked.has(t.routineId));
  const existing = new Map(planned.map((t) => [t.id, t]));
  const wanted = new Set<string>();
  const active = (id: string | undefined) => (id && activePeople.has(id) ? id : undefined);

  for (const routine of routines) {
    if (!routine.active) continue;
    const occurrences = plannedMonths(routine.recurrence, today).flatMap((m) => occurrenceIn(routine, m) ?? []);
    if (!occurrences.length) continue;
    const targets: (AudienceClient | null)[] = routine.audience.mode === "escritorio" ? [null] : audienceOf(routine.audience, clients);
    const steps = stepsFrom(routine.steps, activePeople);
    for (const occ of occurrences) {
      for (const client of targets) {
        const id = routineTaskId(routine.id, client?.document, occ.competence);
        wanted.add(id);
        const current = existing.get(id);
        if (current ? !isUntouched(current) || current.dueDate < today : occ.dueDate < today) continue;
        const shape = { title: routine.name, department: routine.department, dueDate: occ.dueDate, goalDate: occ.goalDate, dueMonth: monthOf(occ.dueDate) };
        const assigneeId = active(client?.owners?.[routine.department]) ?? active(routine.assigneeId);
        if (!current) {
          plan.create.push({ id, officeId, routineId: routine.id, clientId: client?.id, competence: occ.competence, ...shape, assigneeId, steps, status: "a_fazer", open: true, log: [] });
          continue;
        }
        const next: OfficeTask = { ...current, ...shape };
        if (current.assignedManually) next.steps = sameLabels(current.steps, steps) ? current.steps : steps;
        else Object.assign(next, { assigneeId, steps });
        const changed = (Object.keys(shape) as (keyof typeof shape)[]).some((k) => next[k] !== current[k]) || next.assigneeId !== current.assigneeId || !sameSteps(next.steps, current.steps);
        if (changed) plan.update.push(next);
      }
    }
  }
  for (const t of planned) if (!wanted.has(t.id) && isUntouched(t) && t.dueDate >= today) plan.remove.push(t.id);
  return plan;
}

// ---------------------------------------------------------------------------
// Trabalho na tarefa
// ---------------------------------------------------------------------------

export type TaskChange =
  | { kind: "iniciar" }
  | { kind: "etapa"; stepId: string; done: boolean }
  | { kind: "concluir"; note?: string; completeSteps?: boolean }
  | { kind: "dispensar"; reason: string }
  | { kind: "reabrir" }
  /** Volta a última etapa ou encerramento, só de quem fez. */
  | { kind: "desfazer" }
  | { kind: "atribuir"; assigneeId?: string; assigneeName?: string }
  | { kind: "anotar"; note: string }
  | { kind: "prazo"; dueDate: string };

export interface ChangeContext {
  at: string;
  today: string;
  by: { id: string; name: string };
}

export const pendingSteps = (t: Pick<OfficeTask, "steps">): TaskStep[] => t.steps.filter((s) => !s.doneAt);

/** Com quem a tarefa está: a pessoa da primeira etapa aberta ou, sem ela (e na encerrada), o responsável. */
export const holderOf = (t: Pick<OfficeTask, "steps" | "assigneeId" | "open">): string | undefined => (t.open ? pendingSteps(t)[0]?.assigneeId : undefined) ?? t.assigneeId;

export const brDate = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;

/** Aplica a mudança (sem gravar). Devolve a tarefa nova, ou o motivo da recusa. */
export function changeTask(task: OfficeTask, change: TaskChange, ctx: ChangeContext): { task: OfficeTask } | { error: string } {
  const next = (patch: Partial<OfficeTask>, text: string): { task: OfficeTask } => {
    const merged = { ...task, touched: true, before: undefined, ...patch, updatedBy: ctx.by.id };
    return { task: { ...merged, open: merged.status === "a_fazer" || merged.status === "em_andamento", log: [...task.log, { at: ctx.at, byName: ctx.by.name, text }].slice(-MAX_LOG) } };
  };
  const closing = { closedAt: ctx.at, closedOn: ctx.today, closedByName: ctx.by.name };
  const reopening = { closedAt: undefined, closedOn: undefined, closedByName: undefined, closeNote: undefined };
  /** Guarda como está, com as etapas que esta mudança vai marcar. */
  const undoable = (steps: readonly TaskStep[]) => ({ before: { status: task.status, assigneeId: task.assigneeId, touched: task.touched, byId: ctx.by.id, steps: steps.map((s) => s.id) } });
  const unmarked = (ids: readonly string[] = []) => task.steps.map((s) => (ids.includes(s.id) ? { ...s, doneAt: undefined, doneByName: undefined } : s));
  // Quem começa ou conclui uma tarefa sem dono assume.
  const claimed = task.assigneeId ? {} : { assigneeId: ctx.by.id };

  if (change.kind === "reabrir") {
    if (task.open) return { error: "A tarefa já está aberta." };
    // As etapas que o encerramento marcou voltam a faltar.
    return next({ ...reopening, status: "em_andamento", steps: unmarked(task.before?.steps) }, "Reabriu a tarefa");
  }
  if (change.kind === "desfazer") {
    if (task.before?.byId !== ctx.by.id) return { error: "Não dá mais para desfazer. Abra a tarefa para mudar." };
    const { status, assigneeId, touched, steps } = task.before;
    return next({ ...reopening, status, assigneeId, touched, steps: unmarked(steps) }, "Desfez a última mudança");
  }
  if (change.kind === "anotar") return next({ note: change.note.trim() || undefined, before: task.before }, change.note.trim() ? "Atualizou a anotação" : "Apagou a anotação");
  if (!task.open) return { error: "A tarefa está encerrada. Reabra antes de alterar." };

  switch (change.kind) {
    case "iniciar":
      return task.status === "em_andamento" ? { error: "A tarefa já está em andamento." } : next({ status: "em_andamento", ...claimed }, "Começou a tarefa");
    case "etapa": {
      const step = task.steps.find((s) => s.id === change.stepId);
      if (!step) return { error: "Etapa não encontrada. Recarregue a página." };
      if (Boolean(step.doneAt) === change.done) return { error: change.done ? "Esta etapa já foi feita." : "Esta etapa já está aberta." };
      if (!change.done) return next({ steps: unmarked([step.id]), status: "em_andamento", ...claimed }, `Desmarcou a etapa: ${step.label}`);
      const steps = task.steps.map((s) => (s.id === step.id ? { ...s, doneAt: ctx.at, doneByName: ctx.by.name } : s));
      // A última etapa encerra a tarefa: um clique a menos.
      if (steps.every((s) => s.doneAt)) return next({ steps, status: "concluida", ...claimed, ...closing, ...undoable([step]) }, `Fez a última etapa (${step.label}) e concluiu a tarefa`);
      return next({ steps, status: "em_andamento", ...claimed, ...undoable([step]) }, `Fez a etapa: ${step.label}`);
    }
    case "concluir": {
      const left = pendingSteps(task);
      const pending = left.length;
      if (pending && !change.completeSteps) return { error: pending === 1 ? "Falta uma etapa." : `Faltam ${pending} etapas.` };
      const steps = task.steps.map((s) => (s.doneAt ? s : { ...s, doneAt: ctx.at, doneByName: ctx.by.name }));
      return next({ status: "concluida", steps, closeNote: change.note?.trim() || undefined, ...claimed, ...closing, ...undoable(left) }, pending ? `Concluiu a tarefa e marcou ${pending === 1 ? "a etapa que faltava" : `as ${pending} etapas que faltavam`}` : "Concluiu a tarefa");
    }
    case "dispensar":
      if (change.reason.trim().length < 3) return { error: "Informe o motivo da dispensa." };
      return next({ status: "dispensada", closeNote: change.reason.trim(), ...closing, ...undoable([]) }, "Dispensou a tarefa");
    case "atribuir": {
      const current = pendingSteps(task)[0];
      // Passar a tarefa também passa a etapa da vez, se ela tinha dono próprio.
      const steps = current?.assigneeId ? task.steps.map((s) => (s.id === current.id ? { ...s, assigneeId: change.assigneeId } : s)) : task.steps;
      return next({ assigneeId: change.assigneeId, assignedManually: true, touched: task.touched, steps }, change.assigneeId ? `Passou a tarefa para ${change.assigneeName ?? "outra pessoa"}` : "Deixou a tarefa sem responsável");
    }
    case "prazo":
      if (!isDayKey(change.dueDate)) return { error: "Data inválida." };
      return next({ dueDate: change.dueDate, goalDate: change.dueDate, dueMonth: monthOf(change.dueDate) }, `Mudou o prazo de ${brDate(task.dueDate)} para ${brDate(change.dueDate)}`);
  }
}

// ---------------------------------------------------------------------------
// Situação, filtros e indicadores
// ---------------------------------------------------------------------------

export const TASK_SITUATIONS = ["atrasada", "hoje", "semana", "aberta", "concluida", "dispensada"] as const;
export type TaskSituation = (typeof TASK_SITUATIONS)[number];
export const TASK_SITUATION_LABELS: Record<TaskSituation, string> = {
  atrasada: "Atrasadas",
  hoje: "Vencem hoje",
  semana: "Próximos 7 dias",
  aberta: "Em aberto",
  concluida: "Concluídas",
  dispensada: "Dispensadas",
};

type Timed = Pick<OfficeTask, "open" | "status" | "dueDate" | "goalDate" | "closedOn">;

export function inSituation(t: Timed, situation: TaskSituation, today: string): boolean {
  if (situation === "concluida" || situation === "dispensada") return t.status === situation;
  if (!t.open) return false;
  if (situation === "aberta") return true;
  const days = daysBetween(today, t.dueDate);
  return situation === "atrasada" ? days < 0 : situation === "hoje" ? days === 0 : days > 0 && days <= 7;
}

/** Prazo dito pelo que importa: "Atrasada há 3 dias", "Vence hoje", "Vence em 20/01/2027", "Concluída em 18/01/2027". */
export function dueText(t: Timed, today: string): string {
  if (!t.open) return `${TASK_STATUS_LABELS[t.status]}${t.closedOn ? ` em ${brDate(t.closedOn)}` : ""}${t.status === "concluida" && !doneOnTime(t) ? ", fora do prazo" : ""}`;
  const days = daysBetween(today, t.dueDate);
  if (days < 0) return days === -1 ? "Atrasada há 1 dia" : `Atrasada há ${-days} dias`;
  if (days === 0) return "Vence hoje";
  if (days === 1) return "Vence amanhã";
  return days <= 7 ? `Vence em ${days} dias` : `Vence em ${brDate(t.dueDate)}`;
}

/** Passou da meta interna, mas ainda está no prazo. */
export const missedGoal = (t: Timed, today: string): boolean => t.open && t.goalDate < today && t.dueDate >= today;
export const doneOnTime = (t: Timed): boolean => t.status === "concluida" && Boolean(t.closedOn && t.closedOn <= t.dueDate);

/**
 * Tarefas da tela do mês: as que vencem nele e, no mês corrente, também o que pede atenção agora — as atrasadas dos
 * meses anteriores e as dos próximos 7 dias que caem no mês seguinte.
 */
export function tasksOfMonth<T extends Timed & Pick<OfficeTask, "dueMonth">>(tasks: readonly T[], month: string, today: string): T[] {
  const current = monthOf(today) === month;
  return tasks.filter((t) => t.dueMonth === month || (current && (inSituation(t, "atrasada", today) || inSituation(t, "semana", today))));
}

/** Filtro e quadro da equipe: tarefas sem responsável, ou de quem saiu do escritório. */
export const NO_ONE = "ninguem";

/** Tarefa com os nomes resolvidos pelo servidor. */
export interface TaskRow extends OfficeTask {
  clientName?: string;
  /** Com quem está (`holderOf`), se a pessoa ainda é do escritório. Uma por vez: filtro, equipe e aviso dão o mesmo número. */
  holderId?: string;
  /** Base legal ou orientação da rotina de origem. */
  reference?: string;
}

export interface TaskFilters {
  q?: string;
  department?: OfficeDepartment;
  who?: string;
  routineId?: string;
  clientId?: string;
}

export function filterTasks(tasks: readonly TaskRow[], f: TaskFilters): TaskRow[] {
  const q = plain(f.q ?? "");
  return tasks.filter(
    (t) =>
      (!f.department || t.department === f.department) &&
      (!f.routineId || t.routineId === f.routineId) &&
      (!f.clientId || t.clientId === f.clientId) &&
      (!f.who || (t.holderId ?? NO_ONE) === f.who) &&
      (!q || [t.title, t.clientName].some((v) => v && plain(v).includes(q))),
  );
}

/** Abertas pela meta e pelo prazo; encerradas no fim, da mais recente para a mais antiga. */
export function sortTasks(tasks: readonly TaskRow[]): TaskRow[] {
  const text = (a: string | undefined, b: string | undefined) => (a ?? "").localeCompare(b ?? "", "pt-BR");
  return [...tasks].sort((a, b) => {
    if (a.open !== b.open) return a.open ? -1 : 1;
    if (!a.open) return (b.closedAt ?? "").localeCompare(a.closedAt ?? "") || a.id.localeCompare(b.id);
    return a.goalDate.localeCompare(b.goalDate) || a.dueDate.localeCompare(b.dueDate) || text(a.title, b.title) || text(a.clientName, b.clientName) || a.id.localeCompare(b.id);
  });
}

export interface TaskStats {
  atrasada: number;
  hoje: number;
  semana: number;
  aberta: number;
  concluida: number;
  dispensada: number;
  /** Concluídas até o prazo. */
  onTime: number;
}

export function taskStats(tasks: readonly Timed[], today: string): TaskStats {
  const s: TaskStats = { atrasada: 0, hoje: 0, semana: 0, aberta: 0, concluida: 0, dispensada: 0, onTime: 0 };
  for (const t of tasks) {
    for (const k of TASK_SITUATIONS) if (inSituation(t, k, today)) s[k]++;
    if (doneOnTime(t)) s.onTime++;
  }
  return s;
}

/**
 * Pontualidade: concluídas no prazo sobre as concluídas e as atrasadas em aberto (deixar atrasar também conta). Arredonda
 * para baixo: 100% só sem nenhum atraso. Nada concluído nem atrasado: null.
 */
export function onTimePct(s: Pick<TaskStats, "concluida" | "atrasada" | "onTime">): number | null {
  const total = s.concluida + s.atrasada;
  return total ? Math.floor((s.onTime / total) * 100) : null;
}

/** Quadro da equipe: abertas de quem está com elas; encerradas do responsável. A última linha é "sem responsável". */
export function teamStats<P extends { id: string; name: string }>(tasks: readonly TaskRow[], people: readonly P[], today: string): { person: P | null; stats: TaskStats }[] {
  const by = new Map<string, TaskRow[]>();
  for (const t of tasks) {
    const key = t.holderId ?? NO_ONE;
    const list = by.get(key);
    if (list) list.push(t);
    else by.set(key, [t]);
  }
  const rows: { person: P | null; stats: TaskStats }[] = people.map((person) => ({ person, stats: taskStats(by.get(person.id) ?? [], today) }));
  if (by.has(NO_ONE)) rows.push({ person: null, stats: taskStats(by.get(NO_ONE)!, today) });
  return rows;
}

export interface CalendarDay {
  day: string;
  open: number;
  late: number;
  done: number;
}

/** Contagem por dia de vencimento do mês. */
export function calendarOf(tasks: readonly (Timed & Pick<OfficeTask, "dueMonth">)[], month: string, today: string): CalendarDay[] {
  const [year, m] = [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
  const days = Array.from({ length: daysInMonth(year, m) }, (_, i): CalendarDay => ({ day: dayKeyOf(year, m, i + 1), open: 0, late: 0, done: 0 }));
  for (const t of tasks) {
    if (t.dueMonth !== month) continue;
    const d = days[Number(t.dueDate.slice(8, 10)) - 1];
    if (t.status === "concluida") d.done++;
    else if (t.open) d[t.dueDate < today ? "late" : "open"]++;
  }
  return days;
}
