/**
 * TaskInter — dados de demonstração do escritório Alfa: algumas rotinas prontas, as tarefas que elas geram desde o mês
 * passado (quase todas feitas, algumas atrasadas), um processo em andamento e uma tarefa avulsa sem responsável. Usa o
 * mesmo planejador e as mesmas mudanças do sistema, então os dados nunca ficam diferentes do que ele geraria.
 */
import { COLLECTIONS } from "../../src/domain/types";
import { addDays, monthOf } from "../../src/domain/partners/bank-calendar";
import type { OfficeClient } from "../../src/domain/partners/office-clients";
import { changeTask, onDemandDue, planTasks, stepsFrom, type OfficeRoutine, type OfficeTask, type TaskChange } from "../../src/domain/partners/office-tasks";
import { STARTER_BY_KEY, routineFromStarter } from "../../src/domain/partners/routine-starters";
import { dateKey } from "../../src/lib/format";
import { daysAgo } from "./lib";
import type { SeedContext } from "./context";

const ANA = { id: "pu_demo_ana", name: "Ana Ribeiro" };
const BRUNO = { id: "pu_demo_bruno", name: "Bruno Teixeira" };

/** Rotina pronta → quem recebe quando o cliente não tem responsável no departamento. */
const ROUTINES: [key: string, assigneeId: string][] = [
  ["pgdas-d", BRUNO.id],
  ["dctfweb", BRUNO.id],
  ["irpj-csll", ANA.id],
  ["folha", BRUNO.id],
  ["esocial-fechamento", BRUNO.id],
  ["fgts-digital", BRUNO.id],
  ["cobrar-documentos", BRUNO.id],
  ["fechamento-contabil", ANA.id],
  ["honorarios", ANA.id],
  ["informacoes-anuais-simples", ANA.id],
  ["abertura-empresa", ANA.id],
  ["entrada-cliente", ANA.id],
];

export function seedOfficeTasks({ store }: SeedContext, officeId: string, clients: readonly OfficeClient[]): void {
  const today = dateKey(new Date());
  const people = new Set([ANA.id, BRUNO.id, "pu_demo_carla"]);
  const base = { organizationId: "", createdAt: daysAgo(35), updatedAt: daysAgo(35) };
  const routines: OfficeRoutine[] = ROUTINES.map(([key, assigneeId]) => ({ ...routineFromStarter(STARTER_BY_KEY.get(key)!, assigneeId), ...base, id: `partner_routine_alfa_${key.replace(/-/g, "_")}`, officeId, active: true, createdBy: ANA.id }));
  for (const { id, organizationId, ...routine } of routines) {
    void organizationId;
    store.add(COLLECTIONS.partnerRoutines, id, routine);
  }

  // O escritório começou a usar há 35 dias: gera como naquele dia e, depois, como hoje.
  const tasks: OfficeTask[] = [];
  for (const at of [addDays(today, -35), today]) {
    const plan = planTasks({ today: at, officeId, routines, clients, tasks, activePeople: people });
    tasks.push(...plan.create.map((t) => ({ ...base, ...t })));
  }
  const work = (task: OfficeTask, change: TaskChange, day: string, by = task.assigneeId === ANA.id ? ANA : BRUNO): OfficeTask => {
    const result = changeTask(task, change, { at: `${day}T14:00:00.000Z`, today: day, by });
    return "task" in result ? result.task : task;
  };
  const worked = tasks
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id))
    .map((t, i) => {
      const [first] = t.steps;
      if (t.dueDate < today) {
        if (i % 8 === 3) return t;
        const late = addDays(t.dueDate, 2);
        return work(t, { kind: "concluir", completeSteps: true, note: i % 3 ? undefined : `Recibo ${1000 + i}` }, i % 7 === 5 && late <= today ? late : t.goalDate < today ? t.goalDate : t.dueDate);
      }
      return i % 4 === 1 && first && monthOf(t.dueDate) === monthOf(today) ? work(t, { kind: "etapa", stepId: first.id, done: true }, today) : t;
    });

  const opening = routines.find((r) => r.starterKey === "abertura-empresa")!;
  const started = addDays(today, -6);
  const dueDate = onDemandDue(opening.due, started);
  const manual = { ...base, officeId, manual: true, status: "a_fazer" as const, open: true };
  let process: OfficeTask = {
    ...manual,
    id: "partner_task_alfa_abertura",
    routineId: opening.id,
    title: "Abertura de empresa: Ateliê Flor do Sertão",
    department: opening.department,
    dueDate,
    goalDate: dueDate,
    dueMonth: monthOf(dueDate),
    assigneeId: ANA.id,
    steps: stepsFrom(opening.steps, people),
    log: [{ at: `${started}T12:00:00.000Z`, byName: ANA.name, text: "Iniciou o processo" }],
    createdBy: ANA.id,
  };
  for (const step of process.steps.slice(0, 2)) process = work(process, { kind: "etapa", stepId: step.id, done: true }, addDays(today, -3), ANA);
  const soon = addDays(today, 2);
  const loose: OfficeTask = {
    ...manual,
    id: "partner_task_alfa_avulsa",
    clientId: clients[1]?.id,
    title: "Enviar a certidão negativa para a licitação",
    department: "fiscal",
    dueDate: soon,
    goalDate: soon,
    dueMonth: monthOf(soon),
    steps: [],
    note: "O cliente precisa até o fim da tarde.",
    log: [{ at: daysAgo(1), byName: ANA.name, text: "Criou a tarefa" }],
    createdBy: ANA.id,
  };
  for (const { id, organizationId, ...task } of [...worked, process, loose]) {
    void organizationId;
    store.add(COLLECTIONS.partnerTasks, id, task);
  }
}
