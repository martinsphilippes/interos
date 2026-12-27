import "server-only";
/**
 * Portal do Contador — TaskInter (seção 8.2): rotinas e tarefas do escritório. O escritório vem sempre da sessão do
 * parceiro (quem chama confere a permissão) ou da varredura diária.
 *
 * Concorrência: gerar tarefas trava o documento do escritório (uma geração por vez em cada escritório) e as tarefas da
 * janela planejada (FOR UPDATE, numa consulta). Quem está concluindo uma tarefa termina antes, e o plano enxerga o
 * resultado: nada que alguém fez é sobrescrito, e rodar de novo não duplica.
 *
 * Privacidade (como em office-clients.ts): o evento de auditoria leva autor e quantidades, nunca cliente ou rotina. O
 * histórico de cada tarefa fica nela mesma, para o escritório.
 */
import { COLLECTIONS, type BaseEntity } from "@/domain/types";
import { dateKey } from "@/lib/format";
import { isBusinessDay, isDayKey, monthOf } from "@/domain/partners/bank-calendar";
import type { OfficeClient, OfficeDepartment } from "@/domain/partners/office-clients";
import {
  MAX_BULK_TASKS,
  MAX_NEW_TASKS,
  MAX_ROUTINES,
  MAX_STEPS,
  changeTask,
  holderOf,
  inSituation,
  isUntouched,
  planTasks,
  planningWindow,
  routineProblem,
  stepsFrom,
  type OfficeRoutine,
  type OfficeTask,
  type RoutineInput,
  type TaskChange,
  type TaskPlan,
} from "@/domain/partners/office-tasks";
import { STARTER_BY_KEY, routineFromStarter } from "@/domain/partners/routine-starters";
import { noticeId } from "@/domain/partners/notices";
import { effectiveSubmodules } from "@/domain/partners/submodules";
import type { PartnerMembership, PartnerNotice, PartnerOffice } from "@/domain/partners/types";
import { docdb, type Transaction } from "../docdb";
import { ORG_ID, col, create, getById, list, newId, orgQuery, remove, stripUndefined, txGetOwn, txList, type WhereClause } from "../db";
import { BusinessError } from "../auth/error-classes";
import { emitEvent } from "../events";
import { noticeRecipients } from "./notices";
import { activeOfficePerson } from "./office-people";
import type { PartnerActor } from "./service";

const routineRef = (id: string) => col(COLLECTIONS.partnerRoutines).doc(id);
const taskRef = (id: string) => col(COLLECTIONS.partnerTasks).doc(id);
const entityOf = <T>(snap: { id: string; data(): unknown }): T => ({ ...(snap.data() as object), id: snap.id }) as T;
const moduleOn = (office: PartnerOffice) => office.status === "ativo" && effectiveSubmodules(office.submodules).has("tarefas");

export interface TaskSync {
  created: number;
  updated: number;
  removed: number;
}
const NOTHING: TaskSync = { created: 0, updated: 0, removed: 0 };

// ---------------------------------------------------------------------------
// Geração
// ---------------------------------------------------------------------------

interface OfficeState {
  office: PartnerOffice;
  routines: OfficeRoutine[];
  clients: OfficeClient[];
  activePeople: Set<string>;
}

/** Trava o escritório (primeira leitura da transação) e lê o que o planejador usa. */
async function lockState(tx: Transaction, officeId: string): Promise<OfficeState> {
  const snap = await txGetOwn(tx, col(COLLECTIONS.partnerOffices).doc(officeId));
  if (!snap) throw new BusinessError("Escritório parceiro não encontrado.");
  const own: WhereClause[] = [["officeId", "==", officeId]];
  const routines = await txList<OfficeRoutine>(tx, COLLECTIONS.partnerRoutines, own);
  const clients = await txList<OfficeClient>(tx, COLLECTIONS.partnerOfficeClients, own);
  const members = await txList<PartnerMembership>(tx, COLLECTIONS.partnerMemberships, [...own, ["status", "==", "ativo"]]);
  return { office: entityOf<PartnerOffice>(snap), routines, clients, activePeople: new Set(members.map((m) => m.partnerUserId)) };
}

/** Tarefas do escritório travadas para mudar (FOR UPDATE). */
async function lockTasks(tx: Transaction, officeId: string, where: WhereClause[]): Promise<OfficeTask[]> {
  const snap = await tx.get(orgQuery(COLLECTIONS.partnerTasks, [["officeId", "==", officeId], ...where]));
  return snap.docs.map((d) => entityOf<OfficeTask>(d));
}

async function planFor(tx: Transaction, state: OfficeState, routines: OfficeRoutine[], now: Date, where: WhereClause[] = []): Promise<TaskPlan> {
  const today = dateKey(now);
  const tasks = await lockTasks(tx, state.office.id, [["dueMonth", "in", planningWindow(today)], ...where]);
  const plan = planTasks({ today, officeId: state.office.id, routines, clients: state.clients, tasks, activePeople: state.activePeople });
  if (!plan.create.length) return plan;
  // A tarefa que alguém adiou para fora da janela não veio na leitura acima, mas existe: não nasce outra por cima.
  const competences = [...new Set(plan.create.map((t) => t.competence))];
  const known = new Set((await txList<OfficeTask>(tx, COLLECTIONS.partnerTasks, [["officeId", "==", state.office.id], ["competence", "in", competences], ...where])).map((t) => t.id));
  return { ...plan, create: plan.create.filter((t) => !known.has(t.id)) };
}

function writePlan(tx: Transaction, plan: TaskPlan, now: Date): TaskSync {
  const at = now.toISOString();
  for (const { id, ...data } of plan.create) tx.set(taskRef(id), stripUndefined({ ...data, organizationId: ORG_ID, createdAt: at, updatedAt: at }));
  for (const { id, ...data } of plan.update) tx.set(taskRef(id), stripUndefined({ ...data, updatedAt: at }));
  for (const id of plan.remove) tx.delete(taskRef(id));
  return { created: plan.create.length, updated: plan.update.length, removed: plan.remove.length };
}

/** Tarefas criadas por transação na sincronização: o escritório grande recebe as dele em lotes. */
const SYNC_BATCH = 5_000;
const MAX_SYNC_BATCHES = 40;

/**
 * Põe as tarefas em dia com as rotinas, os clientes e a equipe. Com `clientIds` (até 30), só as deles: para depois de
 * mudar o cadastro. Escritório suspenso ou sem o módulo: nada.
 */
export async function syncOfficeTasks(officeId: string, now: Date = new Date(), clientIds?: readonly string[]): Promise<TaskSync> {
  const some = clientIds && clientIds.length <= 30 ? new Set(clientIds) : null;
  const total: TaskSync = { ...NOTHING };
  for (let batch = 0; batch < MAX_SYNC_BATCHES; batch++) {
    const step = await docdb.runTransaction(async (tx) => {
      const state = await lockState(tx, officeId);
      if (!moduleOn(state.office)) return { ...NOTHING, more: false };
      const plan = some
        ? await planFor(
            tx,
            { ...state, clients: state.clients.filter((c) => some.has(c.id)) },
            // A tarefa do próprio escritório não é de cliente nenhum: fica fora do recorte.
            state.routines.filter((r) => r.audience.mode !== "escritorio"),
            now,
            [["clientId", "in", [...some]]],
          )
        : await planFor(tx, state, state.routines, now);
      // As que vencem antes entram primeiro; o resto fica para o próximo lote.
      const next = plan.create.length > SYNC_BATCH ? [...plan.create].sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, SYNC_BATCH) : plan.create;
      return { ...writePlan(tx, { ...plan, create: next }, now), more: next.length < plan.create.length };
    });
    total.created += step.created;
    total.updated += step.updated;
    total.removed += step.removed;
    if (!step.more) break;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Rotinas
// ---------------------------------------------------------------------------

async function audit(officeId: string, actor: PartnerActor, title: string, payload: Record<string, unknown>) {
  await emitEvent({ type: "partner.routines_changed", actor: { id: actor.id, name: actor.name }, entity: { type: "partner_office", id: officeId }, title, payload: { officeId, actorKind: actor.kind, ...payload } });
}

function ownRoutine(state: OfficeState, id: string): OfficeRoutine {
  const routine = state.routines.find((r) => r.id === id);
  if (!routine) throw new BusinessError("Rotina não encontrada.");
  return routine;
}

/** Só os campos da tela, conferidos: pessoa e cliente têm de ser do escritório. */
function checkedInput(input: RoutineInput, state: OfficeState): RoutineInput {
  const problem = routineProblem(input);
  if (problem) throw new BusinessError(problem);
  if ([input.assigneeId, ...input.steps.map((s) => s.assigneeId)].some((id) => id && !state.activePeople.has(id))) throw new BusinessError("Há uma pessoa escolhida que não tem mais acesso ao escritório. Troque o responsável.");
  const known = new Set(state.clients.map((c) => c.id));
  if (input.audience.clientIds.some((id) => !known.has(id))) throw new BusinessError("Há um cliente escolhido que não é do escritório. Recarregue a página.");
  const { mode, regimes, tags, clientIds } = input.audience;
  return {
    name: input.name.trim(),
    department: input.department,
    recurrence: input.recurrence,
    due: input.due,
    goalDays: input.goalDays,
    startCompetence: input.startCompetence || undefined,
    // Guarda só o que vale no modo escolhido.
    audience: { mode, regimes: mode === "filtro" ? regimes : [], tags: mode === "filtro" ? tags : [], clientIds: mode === "clientes" ? [...new Set(clientIds)] : [] },
    assigneeId: input.assigneeId || undefined,
    steps: input.steps.map((s) => ({ id: s.id, label: s.label.trim(), assigneeId: s.assigneeId || undefined })),
    reference: input.reference?.trim() || undefined,
  };
}

/** Grava as rotinas e as tarefas delas juntas: ou vale tudo, ou nada. */
async function saveAll(tx: Transaction, state: OfficeState, routines: OfficeRoutine[], actor: PartnerActor, now: Date): Promise<TaskSync> {
  const plan = await planFor(tx, state, routines, now, routines.length === 1 ? [["routineId", "==", routines[0].id]] : []);
  if (plan.create.length > MAX_NEW_TASKS) {
    const many = plan.create.length.toLocaleString("pt-BR");
    throw new BusinessError(routines.length > 1 ? `Juntas, essas rotinas criariam ${many} tarefas. Adicione menos rotinas por vez.` : `Isso criaria ${many} tarefas de uma vez. Confira quem entra na rotina ou fale com a Intercert.`);
  }
  for (const { id, ...data } of routines) tx.set(routineRef(id), stripUndefined({ ...data, updatedAt: now.toISOString(), updatedBy: actor.id }));
  return writePlan(tx, plan, now);
}

const newRoutine = (officeId: string, input: RoutineInput & { starterKey?: string }, actor: PartnerActor, now: Date): OfficeRoutine => ({
  ...input,
  id: newId(COLLECTIONS.partnerRoutines),
  organizationId: ORG_ID,
  officeId,
  active: true,
  createdAt: now.toISOString(),
  updatedAt: now.toISOString(),
  createdBy: actor.id,
});

function assertRoom(state: OfficeState, adding: number) {
  if (state.routines.length + adding > MAX_ROUTINES) throw new BusinessError(`O escritório pode ter até ${MAX_ROUTINES} rotinas. Exclua as que não usa.`);
}

/** Cria ou altera a rotina e já põe as tarefas em dia. */
export async function saveRoutine(officeId: string, id: string | undefined, input: RoutineInput, actor: PartnerActor, now: Date = new Date()): Promise<TaskSync & { id: string }> {
  const result = await docdb.runTransaction(async (tx) => {
    const state = await lockState(tx, officeId);
    const data = checkedInput(input, state);
    if (!id) assertRoom(state, 1);
    const routine = id ? { ...ownRoutine(state, id), ...data } : newRoutine(officeId, data, actor, now);
    return { ...(await saveAll(tx, state, [routine], actor, now)), id: routine.id };
  });
  await audit(officeId, actor, id ? "Escritório alterou uma rotina" : "Escritório criou uma rotina", { action: id ? "editar" : "criar", created: result.created, updated: result.updated, removed: result.removed });
  return result;
}

/** Pausar retira as tarefas futuras que ninguém começou; reativar as cria de novo. */
export async function setRoutineActive(officeId: string, id: string, active: boolean, actor: PartnerActor, now: Date = new Date()): Promise<TaskSync> {
  const result = await docdb.runTransaction(async (tx) => {
    const state = await lockState(tx, officeId);
    return saveAll(tx, state, [{ ...ownRoutine(state, id), active }], actor, now);
  });
  await audit(officeId, actor, active ? "Escritório reativou uma rotina" : "Escritório pausou uma rotina", { action: active ? "reativar" : "pausar", ...result });
  return result;
}

/** Exclui a rotina e as tarefas dela que ninguém começou (mesmo atrasadas); o que foi feito continua no histórico. */
export async function removeRoutine(officeId: string, id: string, actor: PartnerActor): Promise<TaskSync> {
  const result = await docdb.runTransaction(async (tx) => {
    ownRoutine(await lockState(tx, officeId), id);
    const doomed = (await lockTasks(tx, officeId, [["routineId", "==", id], ["open", "==", true]])).filter((t) => !t.manual && isUntouched(t));
    tx.delete(routineRef(id));
    return writePlan(tx, { create: [], update: [], remove: doomed.map((t) => t.id) }, new Date());
  });
  await audit(officeId, actor, "Escritório excluiu uma rotina", { action: "excluir", ...result });
  return result;
}

/** Adiciona rotinas prontas (as que o escritório já tem são ignoradas). */
export async function addStarterRoutines(officeId: string, keys: readonly string[], assigneeId: string | undefined, actor: PartnerActor, now: Date = new Date()): Promise<TaskSync & { routines: number }> {
  const result = await docdb.runTransaction(async (tx) => {
    const state = await lockState(tx, officeId);
    const have = new Set(state.routines.map((r) => r.starterKey));
    const chosen = [...new Set(keys)].flatMap((k) => {
      const starter = have.has(k) ? undefined : STARTER_BY_KEY.get(k);
      return starter ? [starter] : [];
    });
    if (!chosen.length) throw new BusinessError("Escolha ao menos uma rotina que o escritório ainda não tem.");
    assertRoom(state, chosen.length);
    const routines = chosen.map((s) => newRoutine(officeId, { ...checkedInput(routineFromStarter(s, assigneeId), state), starterKey: s.key }, actor, now));
    return { ...(await saveAll(tx, state, routines, actor, now)), routines: routines.length };
  });
  await audit(officeId, actor, `Escritório adicionou ${result.routines} rotina(s) pronta(s)`, { action: "prontas", ...result });
  return result;
}

// ---------------------------------------------------------------------------
// Tarefas
// ---------------------------------------------------------------------------

export interface NewTaskInput {
  title: string;
  department: OfficeDepartment;
  dueDate: string;
  clientId?: string;
  /** Vazio: o responsável do departamento no cliente, o do modelo ou ninguém. */
  assigneeId?: string;
  /** Etapas digitadas (só na avulsa). */
  steps: string[];
  note?: string;
  /** Modelo de processo ("só quando iniciar"): as etapas vêm dele. */
  routineId?: string;
}

/** Cria uma tarefa avulsa ou inicia um processo a partir do modelo. */
export async function createTask(officeId: string, input: NewTaskInput, actor: PartnerActor, now: Date = new Date()): Promise<OfficeTask> {
  const title = input.title.trim();
  if (title.length < 3) throw new BusinessError("Diga o que precisa ser feito.");
  if (!isDayKey(input.dueDate)) throw new BusinessError("Informe o prazo.");
  if (input.steps.length > MAX_STEPS) throw new BusinessError(`No máximo ${MAX_STEPS} etapas.`);
  const [client, model, members, chosen] = await Promise.all([
    input.clientId ? getById<OfficeClient>(COLLECTIONS.partnerOfficeClients, input.clientId) : null,
    input.routineId ? getById<OfficeRoutine>(COLLECTIONS.partnerRoutines, input.routineId) : null,
    list<PartnerMembership>(COLLECTIONS.partnerMemberships, { where: [["officeId", "==", officeId], ["status", "==", "ativo"]] }),
    input.assigneeId ? activeOfficePerson(officeId, input.assigneeId) : null,
  ]);
  if (input.clientId && client?.officeId !== officeId) throw new BusinessError("Cliente não encontrado.");
  if (input.routineId && (model?.officeId !== officeId || model.recurrence !== "sob_demanda")) throw new BusinessError("Modelo não encontrado.");
  const active = new Set(members.map((m) => m.partnerUserId));
  const fallback = [client?.owners?.[input.department], model?.assigneeId].find((id) => id && active.has(id));
  return create<OfficeTask>(COLLECTIONS.partnerTasks, {
    officeId,
    manual: true,
    routineId: model?.id,
    clientId: client?.id,
    title,
    department: input.department,
    dueDate: input.dueDate,
    goalDate: input.dueDate,
    dueMonth: monthOf(input.dueDate),
    status: "a_fazer",
    open: true,
    assigneeId: chosen?.id ?? fallback,
    steps: model ? stepsFrom(model.steps, active) : input.steps.map((s) => s.trim()).filter(Boolean).map((label, i) => ({ id: `e${i + 1}`, label })),
    note: input.note?.trim() || undefined,
    log: [{ at: now.toISOString(), byName: actor.name, text: model ? "Iniciou o processo" : "Criou a tarefa" }],
    createdBy: actor.id,
  });
}

export interface ChangeOutcome {
  changed: number;
  refused: { title: string; reason: string }[];
}

/** Aplica a mesma mudança a uma ou várias tarefas. Uma só: a recusa vira erro. Várias: muda as que podem e diz quais não. */
export async function changeTasks(officeId: string, ids: readonly string[], change: TaskChange, actor: PartnerActor, now: Date = new Date()): Promise<ChangeOutcome> {
  const unique = [...new Set(ids)];
  if (!unique.length) throw new BusinessError("Escolha ao menos uma tarefa.");
  if (unique.length > MAX_BULK_TASKS) throw new BusinessError(`Escolha no máximo ${MAX_BULK_TASKS} tarefas por vez.`);
  const applied: TaskChange = change.kind === "atribuir" && change.assigneeId ? { ...change, assigneeName: (await activeOfficePerson(officeId, change.assigneeId)).name } : change;
  const ctx = { at: now.toISOString(), today: dateKey(now), by: { id: actor.id, name: actor.name } };
  return docdb.runTransaction(async (tx) => {
    const outcome: ChangeOutcome = { changed: 0, refused: [] };
    const next: OfficeTask[] = [];
    for (const snap of await tx.getAll(...unique.map(taskRef))) {
      const task = snap.exists && snap.get("organizationId") === ORG_ID && snap.get("officeId") === officeId ? entityOf<OfficeTask>(snap) : null;
      const result = task ? changeTask(task, applied, ctx) : { error: "Tarefa não encontrada. Recarregue a página." };
      if ("error" in result) {
        if (unique.length === 1) throw new BusinessError(result.error);
        outcome.refused.push({ title: task?.title ?? "Tarefa", reason: result.error });
      } else next.push(result.task);
    }
    for (const { id, ...data } of next) tx.set(taskRef(id), stripUndefined({ ...data, updatedAt: ctx.at }));
    outcome.changed = next.length;
    return outcome;
  });
}

// ---------------------------------------------------------------------------
// Varredura diária
// ---------------------------------------------------------------------------

export interface TaskSweepResult extends TaskSync {
  offices: number;
  notices: number;
  failed: number;
  /** Escritórios que ficaram para a próxima rodada (o tempo acabou). */
  pending: number;
}

/** Gera as tarefas e avisa as pessoas, escritório por escritório. A falha de um não para os outros. */
export async function sweepOfficeTasks(now: Date = new Date(), options: { deadline?: number; officeIds?: readonly string[] } = {}): Promise<TaskSweepResult> {
  const offices = (await list<PartnerOffice>(COLLECTIONS.partnerOffices, { where: [["status", "==", "ativo"]] })).filter((o) => moduleOn(o) && (!options.officeIds || options.officeIds.includes(o.id)));
  // Começa cada dia por um escritório diferente: se o tempo acabar, não são sempre os mesmos que esperam.
  const start = offices.length ? Math.floor(now.getTime() / 86_400_000) % offices.length : 0;
  const out: TaskSweepResult = { offices: 0, notices: 0, failed: 0, pending: 0, ...NOTHING };
  for (const office of [...offices.slice(start), ...offices.slice(0, start)]) {
    if (options.deadline && Date.now() >= options.deadline) {
      out.pending++;
      continue;
    }
    try {
      const r = await syncOfficeTasks(office.id, now);
      out.created += r.created;
      out.updated += r.updated;
      out.removed += r.removed;
      out.notices += await noticeDay(office, now);
      out.offices++;
    } catch (error) {
      console.error(`[taskinter] tarefas do escritório ${office.id} falharam`, error);
      out.failed++;
    }
  }
  return out;
}

/**
 * Aviso do dia no sino: um por pessoa, sempre com a situação de hoje (o de ontem é trocado, e some quando não há nada).
 * O responsável também fica sabendo do que vence em até 7 dias e não tem dono. Fim de semana e feriado: silêncio.
 */
async function noticeDay(office: PartnerOffice, now: Date): Promise<number> {
  const today = dateKey(now);
  if (!isBusinessDay(today)) return 0;
  const [recipients, open] = await Promise.all([
    noticeRecipients(office, "tarefas_do_dia"),
    list<OfficeTask>(COLLECTIONS.partnerTasks, { where: [["officeId", "==", office.id], ["open", "==", true]] }),
  ]);
  const active = new Set(recipients.map((m) => m.partnerUserId));
  const count = { late: new Map<string, number>(), today: new Map<string, number>() };
  let orphans = 0;
  for (const t of open) {
    const holder = holderOf(t);
    const [late, due] = [inSituation(t, "atrasada", today), inSituation(t, "hoje", today)];
    if (!holder || !active.has(holder)) orphans += late || due || inSituation(t, "semana", today) ? 1 : 0;
    else if (late || due) {
      const map = late ? count.late : count.today;
      map.set(holder, (map.get(holder) ?? 0) + 1);
    }
  }
  let created = 0;
  for (const m of recipients) {
    const [late, due, none] = [count.late.get(m.partnerUserId) ?? 0, count.today.get(m.partnerUserId) ?? 0, m.role === "responsavel" ? orphans : 0];
    const parts = [due ? `${due} ${due === 1 ? "vence" : "vencem"} hoje` : "", late ? `${late} ${late === 1 ? "atrasada" : "atrasadas"}` : "", none ? `${none} sem responsável` : ""].filter(Boolean);
    const eventKey = `tarefas_${office.id}`;
    const id = noticeId(eventKey, m.partnerUserId);
    const current = await getById<PartnerNotice>(COLLECTIONS.partnerNotices, id);
    if (!parts.length) {
      if (current) await remove(COLLECTIONS.partnerNotices, id);
      continue;
    }
    const title = `Tarefas: ${parts.join(", ")}`;
    if (current?.title === title && dateKey(new Date(current.createdAt)) === today) continue;
    const at = now.toISOString();
    const href = `/portal-contador/tarefas?quem=${late || due ? m.partnerUserId : "ninguem"}`;
    await create<PartnerNotice & BaseEntity>(COLLECTIONS.partnerNotices, { officeId: office.id, partnerUserId: m.partnerUserId, kind: "tarefas_do_dia", title, href, eventKey, createdAt: at, updatedAt: at }, id);
    created++;
  }
  return created;
}
