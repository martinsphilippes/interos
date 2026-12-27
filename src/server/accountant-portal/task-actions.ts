"use server";
/**
 * Portal do Contador — ações do TaskInter (seção 8.2). O escritório é sempre o da sessão; o `officeId` da tela só recusa
 * quando o escritório ativo mudou em outra aba.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { MAX_OFFICE_CLIENTS, OFFICE_DEPARTMENTS, TAX_REGIMES } from "@/domain/partners/office-clients";
import { AUDIENCE_MODES, DUE_ADJUSTS, DUE_KINDS, MAX_BULK_TASKS, MAX_STEPS, ROUTINE_RECURRENCES, type TaskChange } from "@/domain/partners/office-tasks";
import { failAction } from "../auth/errors";
import { requirePortalPermission, type PartnerContext } from "../auth/partner-session";
import { changeClientGroup } from "../partners/office-clients";
import type { PartnerActor } from "../partners/service";
import { addStarterRoutines, changeTasks, createTask, removeRoutine, saveRoutine, setRoutineActive, syncOfficeTasks, type ChangeOutcome, type TaskSync } from "../partners/tasks";

const PATH = "/portal-contador/tarefas";
const id = z.string().trim().min(1).max(300);
const officeOf = z.object({ officeId: id }).passthrough();
const text = (max: number) => z.string().trim().max(max);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida");
const department = z.enum(OFFICE_DEPARTMENTS);
/** Seletor vazio na tela = não escolhido. */
const optionalId = z.preprocess((v) => (v === "" ? undefined : v), id.optional());
const actorOf = (ctx: PartnerContext): PartnerActor => ({ kind: "parceiro", id: ctx.user.id, name: ctx.user.name });

function refresh() {
  revalidatePath(PATH, "layout");
  revalidatePath("/portal-contador");
}

const createSchema = z.object({
  title: text(160),
  department,
  dueDate: day,
  clientId: optionalId,
  assigneeId: optionalId,
  routineId: optionalId,
  steps: z.array(text(160)).max(MAX_STEPS, `No máximo ${MAX_STEPS} etapas`),
  note: text(2000).optional(),
});

export async function createTaskAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.tarefas.executar", { officeId });
    await createTask(ctx.office.id, createSchema.parse(input), actorOf(ctx));
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível criar a tarefa", "portal-contador");
  }
}

const changeSchema: z.ZodType<TaskChange> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("iniciar") }),
  z.object({ kind: z.literal("etapa"), stepId: id, done: z.boolean() }),
  z.object({ kind: z.literal("concluir"), note: text(500).optional(), completeSteps: z.boolean().optional() }),
  z.object({ kind: z.literal("dispensar"), reason: text(500) }),
  z.object({ kind: z.literal("reabrir") }),
  z.object({ kind: z.literal("desfazer") }),
  z.object({ kind: z.literal("atribuir"), assigneeId: optionalId }),
  z.object({ kind: z.literal("anotar"), note: text(2000) }),
  z.object({ kind: z.literal("prazo"), dueDate: day }),
]) as z.ZodType<TaskChange>;

/** Muda uma ou várias tarefas (começar, etapa, concluir, dispensar, reabrir, desfazer, passar, anotar, novo prazo). */
export async function changeTasksAction(input: unknown): Promise<ActionResult<ChangeOutcome>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.tarefas.executar", { officeId });
    const { ids, change } = z.object({ ids: z.array(id).min(1).max(MAX_BULK_TASKS, `No máximo ${MAX_BULK_TASKS} tarefas por vez`), change: changeSchema }).parse(input);
    const outcome = await changeTasks(ctx.office.id, ids, change, actorOf(ctx));
    refresh();
    return { ok: true, data: outcome };
  } catch (error) {
    return failAction(error, "Não foi possível alterar a tarefa", "portal-contador");
  }
}

const routineSchema = z.object({
  name: text(120),
  department,
  recurrence: z.enum(ROUTINE_RECURRENCES),
  due: z.object({
    kind: z.enum(DUE_KINDS),
    day: z.number().int().optional(),
    adjust: z.enum(DUE_ADJUSTS).optional(),
    saturday: z.boolean().optional(),
    monthsAfter: z.number().int().optional(),
    month: z.number().int().optional(),
    yearsAfter: z.number().int().optional(),
  }),
  goalDays: z.number().int(),
  startCompetence: z.string().max(7).optional(),
  audience: z.object({ mode: z.enum(AUDIENCE_MODES), regimes: z.array(z.enum(TAX_REGIMES)).max(TAX_REGIMES.length), tags: z.array(text(60)).max(30), clientIds: z.array(id).max(MAX_OFFICE_CLIENTS) }),
  assigneeId: optionalId,
  steps: z.array(z.object({ id: text(40).min(1), label: text(160), assigneeId: optionalId })).max(MAX_STEPS, `No máximo ${MAX_STEPS} etapas`),
  reference: text(500).optional(),
});

export async function saveRoutineAction(input: unknown): Promise<ActionResult<TaskSync>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.tarefas.configurar", { officeId });
    const { id: routineId, routine } = z.object({ id: optionalId, routine: routineSchema }).parse(input);
    const result = await saveRoutine(ctx.office.id, routineId, routine, actorOf(ctx));
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível salvar a rotina", "portal-contador");
  }
}

export async function setRoutineActiveAction(input: unknown): Promise<ActionResult<TaskSync>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.tarefas.configurar", { officeId });
    const data = z.object({ id, active: z.boolean() }).parse(input);
    const result = await setRoutineActive(ctx.office.id, data.id, data.active, actorOf(ctx));
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível mudar a rotina", "portal-contador");
  }
}

export async function removeRoutineAction(input: unknown): Promise<ActionResult<TaskSync>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.tarefas.configurar", { officeId });
    const result = await removeRoutine(ctx.office.id, z.object({ id }).parse(input).id, actorOf(ctx));
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível excluir a rotina", "portal-contador");
  }
}

export async function addStarterRoutinesAction(input: unknown): Promise<ActionResult<TaskSync & { routines: number }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.tarefas.configurar", { officeId });
    const data = z.object({ keys: z.array(id).max(100), assigneeId: optionalId }).parse(input);
    const result = await addStarterRoutines(ctx.office.id, data.keys, data.assigneeId, actorOf(ctx));
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível adicionar as rotinas", "portal-contador");
  }
}

/** Define quem cuida de um departamento em vários clientes e passa as próximas tarefas para a pessoa. */
export async function setClientOwnersAction(input: unknown): Promise<ActionResult<{ changed: number }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.tarefas.configurar", { officeId });
    const data = z.object({ department, personId: id, add: z.array(id).max(MAX_OFFICE_CLIENTS), drop: z.array(id).max(MAX_OFFICE_CLIENTS) }).parse(input);
    const changed = await changeClientGroup(ctx.office.id, { kind: "responsavel", department: data.department, personId: data.personId }, data, actorOf(ctx));
    if (changed) await syncOfficeTasks(ctx.office.id, new Date(), [...data.add, ...data.drop]);
    refresh();
    revalidatePath("/portal-contador/meus-clientes");
    return { ok: true, data: { changed } };
  } catch (error) {
    return failAction(error, "Não foi possível definir os responsáveis", "portal-contador");
  }
}
