/**
 * TaskInter no banco (seção 8.2): geração sem duplicar nem sobrescrever o que alguém fez (mesmo ao mesmo tempo),
 * isolamento entre escritórios, mudança em lote, responsáveis e etiquetas em lote e o aviso único do dia por pessoa.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { create, getById, list } from "@/server/db";
import { closeDocdb, docdb } from "@/server/docdb";
import { COLLECTIONS, type DomainEvent } from "@/domain/types";
import { officeClientId, type OfficeClient } from "@/domain/partners/office-clients";
import type { OfficeRoutine, OfficeTask, RoutineInput } from "@/domain/partners/office-tasks";
import { membershipId, type PartnerNotice, type PartnerOffice, type PartnerRole } from "@/domain/partners/types";
import { getRoutineSettings, getTaskBoard, getTaskSummary } from "@/server/accountant-portal/tasks";
import { SWEEPS } from "@/server/automations/sweeps";
import { changeClientGroup, setOfficeClientStatus } from "@/server/partners/office-clients";
import { addStarterRoutines, changeTasks, createTask, removeRoutine, saveRoutine, setRoutineActive, sweepOfficeTasks, syncOfficeTasks } from "@/server/partners/tasks";

const RUN = `tk${Date.now().toString(36)}`;
const [A, B, OFF] = ["a", "b", "off"].map((x) => `${RUN}_${x}`);
const [ANA, BRUNO, CARLA] = ["ana", "bruno", "carla"].map((x) => `pu_${RUN}_${x}`);
const ACTOR = { kind: "parceiro" as const, id: ANA, name: "Ana" };
const [CNPJ, CNPJ2, CPF] = ["11222333000181", "11444777000161", "52998224725"];
/** Segunda-feira, dia útil. */
const NOW = new Date("2027-01-11T12:00:00Z");
const scope = (officeId: string, partnerUserId = ANA, role: PartnerRole = "responsavel") => ({ officeId, partnerUserId, role, submodules: new Set(["escritorio", "meus-clientes", "tarefas"] as const) });
const DAS: RoutineInput = { name: "DAS", department: "fiscal", recurrence: "mensal", due: { kind: "dia", day: 20, adjust: "postergar", monthsAfter: 1 }, goalDays: 2, audience: { mode: "filtro", regimes: ["simples"], tags: [], clientIds: [] }, steps: [{ id: "e1", label: "Apurar" }, { id: "e2", label: "Enviar" }] };

const tasksOf = async (officeId: string) => (await list<OfficeTask>(COLLECTIONS.partnerTasks, { where: [["officeId", "==", officeId]] })).sort((a, b) => a.id.localeCompare(b.id));
const noticesOf = (officeId: string) => list<PartnerNotice>(COLLECTIONS.partnerNotices, { where: [["officeId", "==", officeId]] });
const client = (officeId: string, document: string, data: Partial<OfficeClient>) =>
  create<OfficeClient>(COLLECTIONS.partnerOfficeClients, { officeId, document, tradeName: `Cliente ${document}`, status: "ativo", source: "manual", ...data }, officeClientId(officeId, document));

beforeAll(async () => {
  for (const [id, submodules] of [[A, ["meus-clientes", "tarefas"]], [B, ["meus-clientes", "tarefas"]], [OFF, ["meus-clientes"]]] as const) {
    await create<PartnerOffice>(COLLECTIONS.partnerOffices, { name: id, document: "45678912000155", kind: "contabil", status: "ativo", submodules: [...submodules] }, id);
  }
  for (const [id, name] of [[ANA, "Ana Souza"], [BRUNO, "Bruno Dias"], [CARLA, "Carla Luz"]]) await create(COLLECTIONS.partnerUsers, { name, email: `${id}@x.test` } as never, id);
  const now = new Date().toISOString();
  for (const [office, person, role] of [[A, ANA, "responsavel"], [A, BRUNO, "operador"], [A, CARLA, "consulta"], [B, ANA, "responsavel"]]) {
    await create(COLLECTIONS.partnerMemberships, { officeId: office, partnerUserId: person, role, status: "ativo", invitedAt: now, invitedBy: "user_admin", invitedByKind: "interno" } as never, membershipId(office, person));
  }
  await client(A, CNPJ, { taxRegime: "simples", owners: { fiscal: BRUNO } });
  await client(A, CNPJ2, { taxRegime: "simples" });
  await client(A, CPF, { taxRegime: "pessoa_fisica" });
  await client(B, CNPJ, { taxRegime: "simples" });
  await client(OFF, CNPJ, { taxRegime: "simples" });
});
afterAll(async () => {
  const sql = docdb.sql();
  const like = `${RUN}%`;
  await sql`delete from interos.partner_tasks where data->>'officeId' like ${like}`;
  await sql`delete from interos.partner_routines where data->>'officeId' like ${like}`;
  await sql`delete from interos.partner_notices where data->>'officeId' like ${like}`;
  await sql`delete from interos.partner_office_clients where data->>'officeId' like ${like}`;
  await sql`delete from interos.partner_memberships where data->>'officeId' like ${like}`;
  await sql`delete from interos.partner_users where id like ${`pu_${RUN}%`}`;
  await sql`delete from interos.events where data->'payload'->>'officeId' like ${like}`;
  await sql`delete from interos.partner_offices where id like ${like}`;
  await closeDocdb();
});

describe("TaskInter no banco", () => {
  let das = "";

  it("salvar a rotina cria as tarefas de quem entra, com prazo, etapas e responsável do cliente", async () => {
    const saved = await saveRoutine(A, undefined, DAS, ACTOR, NOW);
    das = saved.id;
    // Vencimentos de janeiro e fevereiro para os dois clientes do Simples.
    expect(saved).toMatchObject({ created: 4, updated: 0, removed: 0 });
    const [first] = await tasksOf(A);
    expect(first).toMatchObject({ officeId: A, routineId: das, clientId: officeClientId(A, CNPJ), competence: "2026-12", dueDate: "2027-01-20", goalDate: "2027-01-18", dueMonth: "2027-01", status: "a_fazer", open: true, assigneeId: BRUNO });
    expect(first.steps.map((s) => s.label)).toEqual(["Apurar", "Enviar"]);
    expect(await tasksOf(B)).toHaveLength(0);
  });

  it("gerar de novo, mesmo duas vezes ao mesmo tempo, não duplica nem altera", async () => {
    const before = await tasksOf(A);
    const results = await Promise.all([syncOfficeTasks(A, NOW), syncOfficeTasks(A, NOW), syncOfficeTasks(A, NOW, [officeClientId(A, CNPJ)])]);
    for (const r of results) expect(r).toEqual({ created: 0, updated: 0, removed: 0 });
    expect(await tasksOf(A)).toEqual(before);
  });

  it("quem conclui durante a geração não perde o que fez, e a tarefa iniciada não acompanha mais a rotina", async () => {
    const [first, , third] = await tasksOf(A);
    const [outcome] = await Promise.all([changeTasks(A, [first.id], { kind: "concluir", completeSteps: true, note: "Recibo 9" }, ACTOR, NOW), saveRoutine(A, das, { ...DAS, name: "DAS do Simples", due: { ...DAS.due, day: 18 } }, ACTOR, NOW), changeTasks(A, [third.id], { kind: "etapa", stepId: "e1", done: true }, ACTOR, NOW)]);
    expect(outcome).toEqual({ changed: 1, refused: [] });
    const after = await tasksOf(A);
    expect(after[0]).toMatchObject({ status: "concluida", open: false, closedOn: "2027-01-11", closeNote: "Recibo 9", closedByName: "Ana" });
    expect(after[2]).toMatchObject({ status: "em_andamento", steps: [{ id: "e1", doneByName: "Ana" }, { id: "e2" }] });
    // As que ninguém tocou seguem a rotina: 18/02/2027 (e 18/01 nas do segundo cliente).
    expect(after.filter((t) => t.status === "a_fazer").every((t) => t.title === "DAS do Simples" && t.dueDate.endsWith("-18"))).toBe(true);
    await syncOfficeTasks(A, NOW);
    expect(await tasksOf(A)).toEqual(after);
  });

  it("tarefa com o prazo mudado para longe continua a mesma: a rotina não cria outra por cima", async () => {
    const extra = await saveRoutine(A, undefined, { ...DAS, name: "Adiável" }, ACTOR, NOW);
    const [far, done] = (await tasksOf(A)).filter((t) => t.routineId === extra.id);
    await changeTasks(A, [far.id, done.id], { kind: "prazo", dueDate: "2027-09-10" }, ACTOR, NOW);
    await changeTasks(A, [done.id], { kind: "concluir", completeSteps: true }, ACTOR, NOW);
    const before = await tasksOf(A);
    expect(await syncOfficeTasks(A, NOW)).toEqual({ created: 0, updated: 0, removed: 0 });
    expect(await saveRoutine(A, extra.id, { ...DAS, name: "Adiável 2" }, ACTOR, NOW)).toMatchObject({ created: 0, updated: 2 });
    expect((await tasksOf(A)).filter((t) => t.dueMonth === "2027-09")).toEqual(before.filter((t) => t.dueMonth === "2027-09"));
    await changeTasks(A, [far.id], { kind: "dispensar", reason: "Fim do teste" }, ACTOR, NOW);
    await removeRoutine(A, extra.id, ACTOR);
  });

  it("pausar retira só o que ninguém começou; reativar traz de volta; excluir preserva o histórico", async () => {
    expect(await setRoutineActive(A, das, false, ACTOR, NOW)).toMatchObject({ removed: 2 });
    expect((await tasksOf(A)).filter((t) => t.routineId === das).map((t) => t.status).sort()).toEqual(["concluida", "em_andamento"]);
    expect(await setRoutineActive(A, das, true, ACTOR, NOW)).toMatchObject({ created: 2 });
    const extra = await saveRoutine(A, undefined, { ...DAS, name: "Temporária" }, ACTOR, NOW);
    const [mine] = (await tasksOf(A)).filter((t) => t.routineId === extra.id);
    await changeTasks(A, [mine.id], { kind: "dispensar", reason: "Sem movimento" }, ACTOR, NOW);
    expect(await removeRoutine(A, extra.id, ACTOR)).toMatchObject({ removed: 3 });
    expect((await tasksOf(A)).filter((t) => t.routineId === extra.id)).toMatchObject([{ status: "dispensada", closeNote: "Sem movimento" }]);
    expect(await getById<OfficeRoutine>(COLLECTIONS.partnerRoutines, extra.id)).toBeNull();
  });

  it("o cadastro do cliente decide quem entra e quem recebe", async () => {
    const id = officeClientId(A, CNPJ2);
    expect(await changeClientGroup(A, { kind: "responsavel", department: "fiscal", personId: BRUNO }, { add: [id, officeClientId(A, CPF)], drop: [] }, ACTOR)).toBe(2);
    expect(await changeClientGroup(A, { kind: "responsavel", department: "fiscal", personId: ANA }, { add: [], drop: [id] }, ACTOR)).toBe(0);
    await syncOfficeTasks(A, NOW, [id]);
    expect((await tasksOf(A)).filter((t) => t.clientId === id && t.status === "a_fazer").every((t) => t.assigneeId === BRUNO)).toBe(true);
    await setOfficeClientStatus(A, id, "inativo", ACTOR);
    const { removed } = await syncOfficeTasks(A, NOW, [id]);
    expect(removed).toBeGreaterThan(0);
    await setOfficeClientStatus(A, id, "ativo", ACTOR);
    expect((await syncOfficeTasks(A, NOW, [id])).created).toBe(removed);
    expect(await changeClientGroup(A, { kind: "etiqueta", tag: "Tem folha" }, { add: [id], drop: [] }, ACTOR)).toBe(1);
    expect(await changeClientGroup(A, { kind: "etiqueta", tag: "tem  folha" }, { add: [], drop: [id] }, ACTOR)).toBe(1);
    expect(await getById<OfficeClient>(COLLECTIONS.partnerOfficeClients, id)).not.toHaveProperty("tags");
  });

  it("um escritório não lê nem muda nada do outro", async () => {
    const [task] = await tasksOf(A);
    await expect(changeTasks(B, [task.id], { kind: "reabrir" }, ACTOR, NOW)).rejects.toThrow(/não encontrada/);
    await expect(saveRoutine(B, das, DAS, ACTOR, NOW)).rejects.toThrow(/não encontrada/);
    await expect(setRoutineActive(B, das, false, ACTOR, NOW)).rejects.toThrow(/não encontrada/);
    await expect(removeRoutine(B, das, ACTOR)).rejects.toThrow(/não encontrada/);
    await expect(createTask(B, { title: "Espiar", department: "fiscal", dueDate: "2027-01-20", clientId: officeClientId(A, CNPJ), steps: [] }, ACTOR, NOW)).rejects.toThrow(/Cliente não encontrado/);
    await expect(createTask(B, { title: "Espiar", department: "fiscal", dueDate: "2027-01-20", routineId: das, steps: [] }, ACTOR, NOW)).rejects.toThrow(/Modelo não encontrado/);
    await expect(createTask(B, { title: "Passar", department: "fiscal", dueDate: "2027-01-20", assigneeId: BRUNO, steps: [] }, ACTOR, NOW)).rejects.toThrow(/acesso ativo/);
    await expect(changeClientGroup(B, { kind: "responsavel", department: "fiscal", personId: BRUNO }, { add: [officeClientId(B, CNPJ)], drop: [] }, ACTOR)).rejects.toThrow(/acesso ativo/);
    expect(await changeClientGroup(B, { kind: "etiqueta", tag: "X" }, { add: [officeClientId(A, CNPJ)], drop: [] }, ACTOR)).toBe(0);
    const board = await getTaskBoard(scope(B), { month: "2027-01", page: 1 }, NOW);
    expect(board).toMatchObject({ total: 0, any: false, hasRoutines: false, people: [{ name: "Ana Souza" }] });
    expect((await getRoutineSettings(scope(B), NOW)).routines).toEqual([]);
    // O lote mistura a própria com a de outro escritório: só a própria muda.
    const own = await createTask(B, { title: "Do escritório B", department: "outro", dueDate: "2027-01-12", steps: ["Um", "Dois"] }, ACTOR, NOW);
    expect(await changeTasks(B, [own.id, task.id], { kind: "iniciar" }, ACTOR, NOW)).toMatchObject({ changed: 1, refused: [{ title: "Tarefa" }] });
    expect(await getById<OfficeTask>(COLLECTIONS.partnerTasks, task.id)).toEqual(task);
  });

  it("rotinas prontas entram uma vez só e o processo é iniciado com as etapas do modelo", async () => {
    const added = await addStarterRoutines(B, ["pgdas-d", "abertura-empresa", "nao-existe"], ANA, ACTOR, NOW);
    expect(added).toMatchObject({ routines: 2, created: 2 });
    await expect(addStarterRoutines(B, ["pgdas-d"], undefined, ACTOR, NOW)).rejects.toThrow(/ainda não tem/);
    const settings = await getRoutineSettings(scope(B), NOW);
    expect(settings.missingStarters).not.toContain("pgdas-d");
    const model = settings.routines.find((r) => r.recurrence === "sob_demanda")!;
    const task = await createTask(B, { title: "Abrir a Flor", department: "societario", dueDate: "2027-02-10", routineId: model.id, steps: ["ignorada"] }, ACTOR, NOW);
    expect(task).toMatchObject({ manual: true, assigneeId: ANA, routineId: model.id });
    expect(task.steps).toHaveLength(model.steps.length);
    // Nem a geração nem a exclusão do modelo mexem no processo iniciado.
    await syncOfficeTasks(B, NOW);
    await removeRoutine(B, model.id, ACTOR);
    expect(await getById<OfficeTask>(COLLECTIONS.partnerTasks, task.id)).toMatchObject({ status: "a_fazer" });
  });

  it("a tela do mês traz as atrasadas de antes e os próximos 7 dias, e o resumo bate com ela", async () => {
    await createTask(A, { title: "Esquecida", department: "fiscal", dueDate: "2026-11-30", steps: [], assigneeId: BRUNO }, ACTOR, NOW);
    await createTask(A, { title: "Longe", department: "fiscal", dueDate: "2027-03-10", steps: [] }, ACTOR, NOW);
    const board = await getTaskBoard(scope(A), { month: "2027-01", page: 1 }, NOW);
    expect(board.rows[0]).toMatchObject({ title: "Esquecida", holderId: BRUNO });
    expect(board.rows.some((t) => t.title === "Longe" || t.dueMonth === "2027-02")).toBe(false);
    expect((await getTaskBoard(scope(A), { month: "2027-01", page: 1 }, new Date("2027-01-28T12:00:00Z"))).rows.every((t) => t.dueMonth !== "2027-03")).toBe(true);
    const summary = await getTaskSummary(scope(A, BRUNO, "operador"), NOW);
    expect(summary.office).toEqual(board.stats);
    expect(summary.mine.atrasada).toBe(1);
    expect((await getTaskBoard(scope(A), { month: "2027-03", page: 1 }, NOW)).rows.map((t) => t.title)).toEqual(["Longe"]);
  });

  it("um aviso por pessoa com a situação do dia: não repete, acompanha e some; sem dono vai para o responsável", async () => {
    await createTask(A, { title: "Sem dono", department: "outro", dueDate: "2027-01-13", steps: [] }, ACTOR, NOW);
    await createTask(A, { title: "Do Bruno", department: "outro", dueDate: "2027-01-18", steps: [], assigneeId: BRUNO }, ACTOR, NOW);
    const run = (at: string) => sweepOfficeTasks(new Date(at), { officeIds: [A, OFF] });
    expect(await run("2027-01-11T12:00:00Z")).toMatchObject({ offices: 1, failed: 0, notices: 2 });
    const byPerson = async () => Object.fromEntries((await noticesOf(A)).map((n) => [n.partnerUserId, n]));
    let notices = await byPerson();
    expect(Object.keys(notices).sort()).toEqual([ANA, BRUNO].sort());
    expect(notices[ANA]).toMatchObject({ title: "Tarefas: 1 sem responsável", href: "/portal-contador/tarefas?quem=ninguem" });
    expect(notices[BRUNO]).toMatchObject({ title: "Tarefas: 1 atrasada", href: `/portal-contador/tarefas?quem=${BRUNO}`, kind: "tarefas_do_dia" });
    expect((await run("2027-01-11T18:00:00Z")).notices).toBe(0);
    // Sábado: silêncio. Segunda, dia 18: a situação nova troca o aviso da pessoa (não acumula).
    expect((await run("2027-01-16T12:00:00Z")).notices).toBe(0);
    await run("2027-01-18T12:00:00Z");
    notices = await byPerson();
    expect(await noticesOf(A)).toHaveLength(2);
    expect(notices[BRUNO].title).toBe("Tarefas: 1 vence hoje, 1 atrasada");
    expect(await tasksOf(OFF)).toHaveLength(0);
    // Tudo encerrado: o aviso sai.
    const open = (await tasksOf(A)).filter((t) => t.open).map((t) => t.id);
    await changeTasks(A, open, { kind: "dispensar", reason: "Fim do teste" }, ACTOR, NOW);
    await sweepOfficeTasks(new Date("2027-01-19T12:00:00Z"), { officeIds: [A] });
    expect(await noticesOf(A)).toHaveLength(0);
  });

  it("com vários escritórios ao mesmo tempo, o resumo soma os avisos de todos", async () => {
    for (const id of [A, B]) await createTask(id, { title: "Atrasada", department: "outro", dueDate: "2027-01-14", steps: [], assigneeId: ANA }, ACTOR, NOW);
    const { notices } = await sweepOfficeTasks(new Date("2027-01-15T12:00:00Z"), { officeIds: [A, B] });
    expect(notices).toBeGreaterThanOrEqual(2);
    expect(notices).toBe((await noticesOf(A)).length + (await noticesOf(B)).length);
  });

  it("a varredura diária tem tempo próprio: roda mesmo se as do banco gastaram o prazo comum", async () => {
    const { data } = await SWEEPS.tarefas_escritorios(new Date("2027-01-19T12:00:00Z"), { deadline: Date.now() - 1 });
    expect(data).toMatchObject({ pending: 0, failed: 0 });
    expect(data.offices).toBeGreaterThanOrEqual(2);
  });

  it("a auditoria que a Intercert lê não traz cliente nem rotina", async () => {
    const events = (await list<DomainEvent>(COLLECTIONS.events, { where: [["type", "==", "partner.routines_changed"]] })).filter((e) => String(e.payload.officeId).startsWith(RUN));
    expect(events.length).toBeGreaterThan(6);
    expect(JSON.stringify(events.map((e) => [e.title, e.description, e.payload]))).not.toMatch(/DAS|Cliente \d|11222333|Temporária/);
  });
});
