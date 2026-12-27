/** TaskInter: prazos, planejador, mudanças da tarefa e indicadores (src/domain/partners/office-tasks.ts). Puro. */
import { describe, expect, it } from "vitest";
import {
  NO_ONE,
  calendarOf,
  changeTask,
  competenceEnd,
  competenceLabel,
  dueLabel,
  dueText,
  filterTasks,
  holderOf,
  nextOccurrences,
  occurrenceIn,
  onDemandDue,
  onTimePct,
  planTasks,
  planningWindow,
  routineProblem,
  sortTasks,
  taskStats,
  tasksOfMonth,
  teamStats,
  type AudienceClient,
  type OfficeRoutine,
  type OfficeTask,
  type PlanInput,
  type TaskChange,
  type TaskRow,
} from "@/domain/partners/office-tasks";
import { ROUTINE_STARTERS, routineFromStarter } from "@/domain/partners/routine-starters";
import { SUGGESTED_TAGS, checkOfficeClient, hasTag, parseTags, tagsInUse } from "@/domain/partners/office-clients";

const base = { organizationId: "org", createdAt: "", updatedAt: "" };
const routine = (over: Partial<OfficeRoutine> = {}): OfficeRoutine => ({
  ...base,
  id: "das",
  officeId: "A",
  name: "DAS",
  department: "fiscal",
  recurrence: "mensal",
  due: { kind: "dia", day: 20, adjust: "postergar", monthsAfter: 1 },
  goalDays: 3,
  audience: { mode: "filtro", regimes: ["simples"], tags: [], clientIds: [] },
  assigneeId: "ana",
  steps: [{ id: "e1", label: "Apurar" }, { id: "e2", label: "Enviar", assigneeId: "bia" }],
  active: true,
  ...over,
});
const client = (document: string, over: Partial<AudienceClient> = {}): AudienceClient => ({ id: `A__${document}`, document, status: "ativo", taxRegime: "simples", ...over });
const TODAY = "2026-12-28";
const input = (over: Partial<PlanInput> = {}): PlanInput => ({ today: TODAY, officeId: "A", routines: [routine()], clients: [client("1"), client("2", { taxRegime: "mei" })], tasks: [], activePeople: new Set(["ana", "bia"]), ...over });
/** Tarefas gravadas a partir do plano. */
const saved = (i: PlanInput): OfficeTask[] => planTasks(i).create.map((t) => ({ ...base, ...t }));
const ctx = { at: "2026-12-28T12:00:00.000Z", today: TODAY, by: { id: "ana", name: "Ana" } };
const apply = (t: OfficeTask, change: TaskChange) => {
  const r = changeTask(t, change, ctx);
  if ("error" in r) throw new Error(r.error);
  return r.task;
};
const refusal = (t: OfficeTask, change: TaskChange) => {
  const r = changeTask(t, change, ctx);
  return "error" in r ? r.error : null;
};

describe("prazos", () => {
  it("mensal: competência do mês anterior, com ajuste e meta em dias úteis", () => {
    expect(occurrenceIn(routine(), "2027-06")).toEqual({ competence: "2027-05", dueDate: "2027-06-21", goalDate: "2027-06-16" });
    expect(occurrenceIn(routine({ due: { kind: "dia", day: 20, adjust: "antecipar", monthsAfter: 1 }, goalDays: 0 }), "2027-06")).toEqual({ competence: "2027-05", dueDate: "2027-06-18", goalDate: "2027-06-18" });
    expect(occurrenceIn(routine({ due: { kind: "dia", day: 31, adjust: "manter", monthsAfter: 0 }, goalDays: 0 }), "2027-02")).toMatchObject({ competence: "2027-02", dueDate: "2027-02-28" });
  });
  it("trimestral e anual só no mês certo", () => {
    const q = routine({ recurrence: "trimestral", due: { kind: "ultimo_dia_util", monthsAfter: 1 } });
    expect(["2027-01", "2027-02", "2027-04"].map((m) => occurrenceIn(q, m)?.competence)).toEqual(["2026-T4", undefined, "2027-T1"]);
    const y = routine({ recurrence: "anual", due: { kind: "ultimo_dia_util", month: 6, yearsAfter: 1 } });
    expect(["2027-05", "2027-06"].map((m) => occurrenceIn(y, m)?.competence)).toEqual([undefined, "2026"]);
  });
  it("competência inicial compara mês, trimestre e ano pelo último mês", () => {
    expect(["2027-01", "2027-T1", "2026"].map(competenceEnd)).toEqual(["2027-01", "2027-03", "2026-12"]);
    expect(["2027-01", "2027-T1", "2026", undefined].map(competenceLabel)).toEqual(["01/2027", "1º tri/2027", "2026", ""]);
    expect(occurrenceIn(routine({ startCompetence: "2027-01" }), "2027-01")).toBeNull();
    expect(occurrenceIn(routine({ startCompetence: "2027-01" }), "2027-02")?.competence).toBe("2027-01");
  });
  it("próximos prazos e processo iniciado à mão", () => {
    expect(nextOccurrences(routine(), TODAY, 2).map((o) => o.dueDate)).toEqual(["2027-01-20", "2027-02-22"]);
    expect(nextOccurrences(routine({ recurrence: "sob_demanda" }), TODAY, 2)).toEqual([]);
    expect(onDemandDue({ kind: "dia", day: 10, adjust: "antecipar" }, "2026-12-30")).toBe("2027-01-08");
  });
  it("texto do prazo", () => {
    expect(dueLabel(routine())).toBe("Dia 20 do mês seguinte (adia se não for dia útil)");
    expect(dueLabel(routine({ due: { kind: "dia", day: 1, monthsAfter: 0 } }))).toBe("Dia 1º do próprio mês");
    expect(dueLabel(routine({ recurrence: "anual", due: { kind: "ultimo_dia_util", month: 6, yearsAfter: 1 } }))).toBe("Último dia útil de junho");
    expect(dueLabel(routine({ due: { kind: "dia_util", day: 5, saturday: true, monthsAfter: 1 } }))).toBe("5º dia útil do mês seguinte (sábado conta)");
  });
});

describe("planejador", () => {
  it("cria só o que ainda não venceu, para quem entra na rotina, e repetir não muda nada", () => {
    const i = input();
    const plan = planTasks(i);
    expect(plan.create.map((t) => [t.id, t.dueDate, t.assigneeId])).toEqual([["das__1__2026-12", "2027-01-20", "ana"]]);
    expect(planTasks({ ...i, tasks: saved(i) })).toEqual({ create: [], update: [], remove: [] });
  });
  it("o banco devolve as chaves das etapas em outra ordem: não conta como mudança", () => {
    const i = input();
    const tasks = saved(i).map((t) => ({ ...t, steps: t.steps.map((s) => ({ ...(s.assigneeId ? { assigneeId: s.assigneeId } : {}), label: s.label, id: s.id })) }));
    expect(planTasks({ ...i, tasks }).update).toEqual([]);
  });
  it("responsável: o do departamento no cliente, depois o da rotina; quem saiu do escritório não recebe", () => {
    const clients = [client("1", { owners: { fiscal: "bia" } }), client("2", { owners: { pessoal: "bia" } }), client("3", { owners: { fiscal: "saiu" } })];
    expect(planTasks(input({ clients })).create.map((t) => t.assigneeId)).toEqual(["bia", "ana", "ana"]);
    const alone = planTasks(input({ activePeople: new Set(["bia"]) })).create[0];
    expect([alone.assigneeId, alone.steps[1].assigneeId]).toEqual([undefined, "bia"]);
  });
  it("mudou a rotina: atualiza as que ninguém mexeu e retira as de quem saiu; o que começou fica como está", () => {
    const i = input({ clients: [client("1"), client("2"), client("3")] });
    const [a, b, c] = saved(i);
    const started = apply(b, { kind: "iniciar" });
    const changed = routine({ name: "DAS do Simples", due: { kind: "dia", day: 18, adjust: "manter", monthsAfter: 1 } });
    const plan = planTasks({ ...i, routines: [changed], clients: [client("1"), client("2", { status: "inativo" }), client("3", { status: "inativo" })], tasks: [a, started, c] });
    expect(plan.update.map((t) => [t.id, t.title, t.dueDate, t.goalDate])).toEqual([["das__1__2026-12", "DAS do Simples", "2027-01-18", "2027-01-13"]]);
    expect(plan.remove).toEqual(["das__3__2026-12"]);
  });
  it("rotina pausada retira as futuras; a atrasada que ninguém fez continua cobrando", () => {
    const i = input();
    const [t] = saved(i);
    const late = { ...t, id: "das__1__2026-11", dueDate: "2026-12-21" };
    expect(planTasks({ ...i, routines: [routine({ active: false })], tasks: [t, late] }).remove).toEqual([t.id]);
  });
  it("responsável escolhido à mão não volta atrás, nem o da etapa da vez", () => {
    const i = input({ routines: [routine({ steps: [{ id: "e1", label: "Apurar", assigneeId: "bia" }] })] });
    const moved = apply(saved(i)[0], { kind: "atribuir", assigneeId: "caio", assigneeName: "Caio" });
    expect([moved.assigneeId, holderOf(moved), moved.touched]).toEqual(["caio", "caio", undefined]);
    expect(planTasks({ ...i, tasks: [moved] }).update).toEqual([]);
    const renamed = planTasks({ ...i, routines: [routine({ name: "Outro nome", steps: [{ id: "e1", label: "Apurar", assigneeId: "bia" }] })], tasks: [moved] }).update[0];
    expect([renamed.title, holderOf(renamed)]).toEqual(["Outro nome", "caio"]);
  });
  it("prazo do dia 31 adiado para o mês seguinte não some no dia do vencimento", () => {
    // 31/01/2027 é domingo: vence em 01/02.
    const r = routine({ due: { kind: "dia", day: 31, adjust: "postergar", monthsAfter: 0 } });
    const before = input({ today: "2027-01-29", routines: [r] });
    const task = saved(before).find((t) => t.competence === "2027-01")!;
    expect(task.dueDate).toBe("2027-02-01");
    const plan = planTasks({ ...before, today: "2027-02-01", tasks: [task] });
    expect(plan.remove).toEqual([]);
    expect(plan.create.map((t) => t.competence)).toEqual(["2027-02", "2027-03"]);
    expect(planningWindow("2027-02-01")).toEqual(["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"]);
  });
  it("tarefa do próprio escritório, por etiqueta, por clientes escolhidos, e a anual com 3 meses de antecedência", () => {
    const office = planTasks(input({ routines: [routine({ audience: { mode: "escritorio", regimes: [], tags: [], clientIds: [] } })] })).create;
    expect(office.map((t) => [t.id, t.clientId])).toEqual([["das__escritorio__2026-12", undefined]]);
    const clients = [client("1", { tags: ["tem FOLHA"] }), client("2", { tags: ["Comércio"] }), client("3", { status: "inativo", tags: ["Tem folha"] })];
    const byTag = planTasks(input({ clients, routines: [routine({ audience: { mode: "filtro", regimes: [], tags: ["Tem folha"], clientIds: [] } })] })).create;
    expect(byTag.map((t) => t.clientId)).toEqual(["A__1"]);
    const chosen = planTasks(input({ clients, routines: [routine({ audience: { mode: "clientes", regimes: [], tags: [], clientIds: ["A__2", "A__3"] } })] })).create;
    expect(chosen.map((t) => t.clientId)).toEqual(["A__2"]);
    const yearly = routine({ recurrence: "anual", due: { kind: "dia", day: 31, month: 3, yearsAfter: 1 } });
    expect(planTasks(input({ routines: [yearly] })).create.map((t) => t.competence)).toEqual(["2026"]);
    expect(planTasks(input({ routines: [yearly], today: "2026-11-30" })).create).toEqual([]);
  });
});

describe("mudanças da tarefa", () => {
  const task = () => saved(input({ routines: [routine({ assigneeId: undefined })] }))[0];
  it("quem começa uma tarefa sem dono assume; a última etapa conclui sozinha", () => {
    const one = apply(task(), { kind: "etapa", stepId: "e1", done: true });
    expect([one.status, one.assigneeId, holderOf(one), one.open, one.touched]).toEqual(["em_andamento", "ana", "bia", true, true]);
    expect(refusal(one, { kind: "etapa", stepId: "e1", done: true })).toMatch(/já foi feita/);
    const two = apply(one, { kind: "etapa", stepId: "e2", done: true });
    expect([two.status, two.open, two.closedOn, two.log.length]).toEqual(["concluida", false, TODAY, 2]);
    expect(refusal(two, { kind: "etapa", stepId: "e1", done: false })).toMatch(/Reabra/);
    // Reabrir devolve a etapa que encerrou; a outra continua feita.
    const back = apply(two, { kind: "reabrir" });
    expect([back.status, back.closedOn, back.assigneeId, back.steps.map((x) => Boolean(x.doneAt))]).toEqual(["em_andamento", undefined, "ana", [true, false]]);
  });
  it("desfazer devolve como estava, só para quem clicou e só a última mudança", () => {
    const same = (t: OfficeTask) => ({ ...t, log: [], updatedBy: undefined });
    const start = task();
    const step = apply(start, { kind: "etapa", stepId: "e1", done: true });
    expect(same(apply(step, { kind: "desfazer" }))).toEqual(same(start));
    const done = apply(step, { kind: "concluir", completeSteps: true, note: "prot. 1" });
    expect(same(apply(done, { kind: "desfazer" }))).toEqual({ ...same(step), before: undefined });
    expect(same(apply(apply(start, { kind: "dispensar", reason: "sem movimento" }), { kind: "desfazer" }))).toEqual(same(start));
    // De volta ao começo, a tarefa segue a rotina de novo.
    const i = input({ routines: [routine({ assigneeId: undefined, name: "DAS novo" })], tasks: [apply(step, { kind: "desfazer" })] });
    expect(planTasks(i).update.map((t) => t.title)).toEqual(["DAS novo"]);
    expect(refusal(start, { kind: "desfazer" })).toMatch(/Não dá mais/);
    expect(refusal(apply(step, { kind: "prazo", dueDate: "2027-02-05" }), { kind: "desfazer" })).toMatch(/Não dá mais/);
    expect(changeTask(done, { kind: "desfazer" }, { ...ctx, by: { id: "bia", name: "Bia" } })).toEqual({ error: expect.stringMatching(/Não dá mais/) });
    expect(apply(done, { kind: "desfazer" }).log.map((l) => l.text)).toEqual(["Fez a etapa: Apurar", "Concluiu a tarefa e marcou a etapa que faltava", "Desfez a última mudança"]);
  });
  it("concluir com etapa em aberto pede confirmação; dispensar pede motivo", () => {
    expect(refusal(task(), { kind: "concluir" })).toBe("Faltam 2 etapas.");
    const done = apply(task(), { kind: "concluir", completeSteps: true, note: " prot. 123 " });
    expect([done.status, done.closeNote, done.steps.every((s) => s.doneByName === "Ana")]).toEqual(["concluida", "prot. 123", true]);
    expect(refusal(task(), { kind: "dispensar", reason: " " })).toMatch(/motivo/);
    expect(apply(task(), { kind: "dispensar", reason: "sem movimento" })).toMatchObject({ status: "dispensada", open: false, closeNote: "sem movimento" });
  });
  it("mudar o prazo muda o mês; anotação vale até encerrada", () => {
    expect(apply(task(), { kind: "prazo", dueDate: "2027-02-05" })).toMatchObject({ dueDate: "2027-02-05", goalDate: "2027-02-05", dueMonth: "2027-02", touched: true });
    expect(refusal(task(), { kind: "prazo", dueDate: "2027-02-31" })).toMatch(/inválida/);
    expect(apply(apply(task(), { kind: "concluir", completeSteps: true }), { kind: "anotar", note: "guardado" }).note).toBe("guardado");
  });
});

describe("tela", () => {
  const row = (id: string, over: Partial<TaskRow>): TaskRow => ({ ...base, id, officeId: "A", title: id, department: "fiscal", dueDate: TODAY, goalDate: TODAY, dueMonth: "2026-12", status: "a_fazer", open: true, steps: [], log: [], ...over });
  const rows = [
    row("atrasada", { dueDate: "2026-11-20", goalDate: "2026-11-20", dueMonth: "2026-11", assigneeId: "ana", holderId: "ana" }),
    row("hoje", { clientName: "Padaria São João" }),
    row("vira-o-mes", { dueDate: "2027-01-04", goalDate: "2027-01-04", dueMonth: "2027-01", assigneeId: "ana", holderId: "bia" }),
    row("longe", { dueDate: "2027-01-20", goalDate: "2027-01-15", dueMonth: "2027-01" }),
    row("feita", { dueDate: "2026-12-10", open: false, status: "concluida", closedOn: "2026-12-10", closedAt: "2026-12-10T10:00:00Z", assigneeId: "ana", holderId: "ana" }),
    row("feita-tarde", { dueDate: "2026-12-10", open: false, status: "concluida", closedOn: "2026-12-11", closedAt: "2026-12-11T10:00:00Z", assigneeId: "saiu" }),
  ];
  const ids = (r: TaskRow[]) => r.map((t) => t.id);
  it("mês corrente mostra também atrasadas antigas e os próximos 7 dias", () => {
    expect(ids(tasksOfMonth(rows, "2026-12", TODAY))).toEqual(["atrasada", "hoje", "vira-o-mes", "feita", "feita-tarde"]);
    expect(ids(tasksOfMonth(rows, "2027-01", TODAY))).toEqual(["vira-o-mes", "longe"]);
  });
  it("filtros, ordem e indicadores", () => {
    expect(ids(filterTasks(rows, { q: "são joao" }))).toEqual(["hoje"]);
    expect(ids(filterTasks(rows, { who: "ana" }))).toEqual(["atrasada", "feita"]);
    expect(ids(filterTasks(rows, { who: NO_ONE }))).toEqual(["hoje", "longe", "feita-tarde"]);
    expect(ids(sortTasks(rows))).toEqual(["atrasada", "hoje", "vira-o-mes", "longe", "feita-tarde", "feita"]);
    const s = taskStats(rows, TODAY);
    expect(s).toEqual({ atrasada: 1, hoje: 1, semana: 1, aberta: 4, concluida: 2, dispensada: 0, onTime: 1 });
  });
  it("pontualidade conta a atrasada em aberto e só dá 100% sem nenhum atraso", () => {
    expect(onTimePct(taskStats(rows, TODAY))).toBe(33);
    expect(onTimePct({ concluida: 1, atrasada: 9, onTime: 1 })).toBe(10);
    expect(onTimePct({ concluida: 200, atrasada: 0, onTime: 199 })).toBe(99);
    expect(onTimePct({ concluida: 0, atrasada: 2, onTime: 0 })).toBe(0);
    expect(onTimePct({ concluida: 0, atrasada: 0, onTime: 0 })).toBeNull();
  });
  it("equipe: aberta conta para quem está com ela; sem responsável fica no fim", () => {
    const team = teamStats(rows, [{ id: "ana", name: "Ana" }, { id: "bia", name: "Bia" }], TODAY);
    expect(team.map((t) => [t.person?.id ?? null, t.stats.aberta, t.stats.concluida])).toEqual([["ana", 1, 1], ["bia", 1, 0], [null, 2, 1]]);
    // Clicar na pessoa abre a lista com os mesmos números.
    for (const { person, stats } of team) expect(taskStats(filterTasks(rows, { who: person?.id ?? NO_ONE }), TODAY)).toEqual(stats);
  });
  it("prazo dito pelo que importa", () => {
    const text = (over: Partial<TaskRow>) => dueText(row("t", over), TODAY);
    expect(["2026-12-25", "2026-12-27", TODAY, "2026-12-29", "2027-01-04", "2027-01-05"].map((dueDate) => text({ dueDate }))).toEqual(["Atrasada há 3 dias", "Atrasada há 1 dia", "Vence hoje", "Vence amanhã", "Vence em 7 dias", "Vence em 05/01/2027"]);
    expect([rows[4], rows[5]].map((t) => dueText(t, TODAY))).toEqual(["Concluída em 10/12/2026", "Concluída em 11/12/2026, fora do prazo"]);
    expect(text({ open: false, status: "dispensada", closedOn: "2027-01-10" })).toBe("Dispensada em 10/01/2027");
  });
  it("calendário conta por dia de vencimento", () => {
    const days = calendarOf(rows, "2026-12", TODAY);
    expect(days).toHaveLength(31);
    expect([days[9], days[27]]).toEqual([{ day: "2026-12-10", open: 0, late: 0, done: 2 }, { day: "2026-12-28", open: 1, late: 0, done: 0 }]);
  });
});

describe("rotinas prontas", () => {
  it("todas válidas, com chave única e etiquetas sugeridas", () => {
    expect(new Set(ROUTINE_STARTERS.map((s) => s.key)).size).toBe(ROUTINE_STARTERS.length);
    for (const s of ROUTINE_STARTERS) {
      expect(routineProblem(routineFromStarter(s)), s.key).toBeNull();
      for (const t of s.audience.tags) expect(SUGGESTED_TAGS).toContain(t);
    }
  });
  it("primeiros prazos de 2027", () => {
    const next = Object.fromEntries(ROUTINE_STARTERS.map((s) => [s.key, nextOccurrences(routineFromStarter(s), "2027-01-04", 1)[0]]));
    const due = (key: string) => [next[key].competence, next[key].dueDate];
    expect(due("pgdas-d")).toEqual(["2026-12", "2027-01-20"]);
    expect(due("folha")).toEqual(["2026-12", "2027-01-07"]);
    expect(due("esocial-fechamento")).toEqual(["2026-12", "2027-01-15"]);
    expect(due("dctfweb")).toEqual(["2026-12", "2027-01-29"]);
    expect(due("cbs")).toEqual(["2027-01", "2027-02-26"]);
    expect(due("irpj-csll")).toEqual(["2026-T4", "2027-01-29"]);
    expect(due("informacoes-anuais-simples")).toEqual(["2026", "2027-03-31"]);
    expect(due("ecd")).toEqual(["2026", "2027-06-30"]);
    expect(due("decimo-terceiro-2")).toEqual(["2027", "2027-12-20"]);
    expect(due("honorarios")).toEqual(["2027-01", "2027-01-04"]);
  });
  it("rotina sem o essencial não salva", () => {
    const r = routine();
    expect(routineProblem({ ...r, name: " " })).toMatch(/nome/);
    expect(routineProblem({ ...r, due: { kind: "dia", day: 32 } })).toMatch(/1 a 31/);
    expect(routineProblem({ ...r, recurrence: "anual", due: { kind: "dia", day: 1 } })).toMatch(/mês/);
    expect(routineProblem({ ...r, audience: { mode: "clientes", regimes: [], tags: [], clientIds: [] } })).toMatch(/cliente/);
    expect(routineProblem({ ...r, steps: [{ id: "e1", label: " " }] })).toMatch(/etapa/);
  });
});

it("etiquetas: separadores, repetidas e limites", () => {
  expect(parseTags("Tem folha; tem  FOLHA, Comércio | ")).toEqual(["Tem folha", "Comércio"]);
  expect(hasTag({ tags: ["Tem retenções"] }, "tem retencoes")).toBe(true);
  expect(tagsInUse([{ tags: ["Zeta"] }, {}, { tags: ["alfa", "zeta"] }])).toEqual(["alfa", "Zeta"]);
  const draft = { document: "11222333000181", tradeName: "Padaria" };
  expect(checkOfficeClient({ ...draft, tags: "a, b" }).data?.tags).toEqual(["a", "b"]);
  expect(checkOfficeClient(draft).data?.tags).toBeUndefined();
  expect(checkOfficeClient({ ...draft, tags: Array.from({ length: 11 }, (_, i) => `t${i}`).join(",") }).errors.tags).toMatch(/10/);
  expect(checkOfficeClient({ ...draft, tags: "x".repeat(31) }).errors.tags).toMatch(/30/);
});
