/**
 * Relatórios por e-mail no banco (seção 8.3): cada pessoa recebe só o que a função dela vê e só do próprio escritório; um
 * envio por período, mesmo com duas varreduras ao mesmo tempo; falha tenta de novo; nada do conteúdo fica gravado.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { create, getById, list, update } from "@/server/db";
import { closeDocdb, docdb } from "@/server/docdb";
import { COLLECTIONS, type Communication, type DomainEvent } from "@/domain/types";
import { officeClientId, type OfficeClient } from "@/domain/partners/office-clients";
import type { FinanceEntry, NewEntryInput } from "@/domain/partners/office-finance";
import { reportSubscriptionId, type ReportKind, type ReportSubscription } from "@/domain/partners/office-reports";
import { membershipId, type PartnerMembership, type PartnerOffice, type PartnerRole, type PartnerUser } from "@/domain/partners/types";
import { effectiveSubmodules } from "@/domain/partners/submodules";
import { resolvePartnerPermissions } from "@/server/auth/permissions";
import type { PartnerContext } from "@/server/auth/partner-session";
import { getReportsPage, shouldInviteToReports } from "@/server/accountant-portal/reports";
import { changeEntries, createEntries } from "@/server/partners/finance";
import { sendReportToMe, setReportSubscription, sweepReports } from "@/server/partners/reports";
import { setPartnerMemberExtra } from "@/server/partners/service";
import { createTask } from "@/server/partners/tasks";

const RUN = `rp${Date.now().toString(36)}`;
const [A, B, SUSP, NEW, FIN] = ["a", "b", "s", "n", "f"].map((x) => `${RUN}_${x}`);
const [ANA, BRUNO, CARLA, DAVI] = ["ana", "bruno", "carla", "davi"].map((x) => `pu_${RUN}_${x}`);
const OFFICES = [A, B, SUSP, NEW, FIN];
const ACTOR = { kind: "parceiro" as const, id: ANA, name: "Ana" };
/** Terça, quarta e quinta-feira úteis; a semana começou na segunda, 11/01. */
const at = (day: string) => new Date(`${day}T09:00:00Z`);
const [TUE, WED, THU, NEXT_MON] = ["2027-01-12", "2027-01-13", "2027-01-14", "2027-01-18"].map(at);

type Mail = { to: string[]; subject: string; text: string; html: string };
const inbox: Mail[] = [];
let refuse: (mail: Mail) => boolean = () => false;
let provider: "ok" | "fora" = "ok";

const sub = (officeId: string, person: string, kind: ReportKind) => getById<ReportSubscription>(COLLECTIONS.partnerReportSubscriptions, reportSubscriptionId(officeId, person, kind));
const turnOn = (officeId: string, person: string, ...kinds: ReportKind[]) => Promise.all(kinds.map((k) => setReportSubscription(officeId, person, k, true, ACTOR)));
const sweep = (now: Date, options: { deadline?: number } = {}) => sweepReports(now, { officeIds: OFFICES, ...options });
const to = (person: string) => inbox.filter((m) => m.to[0] === `${person}@x.test`);
/** Sessão da pessoa no escritório, como a do portal. */
async function session(officeId: string, person: string): Promise<PartnerContext> {
  const [office, user, membership] = await Promise.all([getById<PartnerOffice>(COLLECTIONS.partnerOffices, officeId), getById<PartnerUser>(COLLECTIONS.partnerUsers, person), getById<PartnerMembership>(COLLECTIONS.partnerMemberships, membershipId(officeId, person))]);
  const submodules = effectiveSubmodules(office!.submodules);
  const { role, extras } = membership!;
  return { office: office!, user: user!, membership: membership!, role, submodules, permissions: resolvePartnerPermissions({ id: person, role, extras, submodules }), via: "auth", issuedAtMs: 0, remember: false };
}

beforeAll(async () => {
  for (const [id, status, submodules] of [[A, "ativo", ["meus-clientes", "tarefas"]], [B, "ativo", ["meus-clientes", "tarefas"]], [SUSP, "suspenso", ["meus-clientes", "tarefas"]], [NEW, "ativo", ["meus-clientes", "tarefas"]], [FIN, "ativo", ["meus-clientes", "financeiro-escritorio"]]] as const) {
    await create<PartnerOffice>(COLLECTIONS.partnerOffices, { name: `Escritório ${id}`, document: "45678912000155", kind: "contabil", status, submodules: [...submodules] }, id);
  }
  for (const [id, name] of [[ANA, "Ana Souza"], [BRUNO, "Bruno Dias"], [CARLA, "Carla Luz"], [DAVI, "Davi Reis"]]) await create(COLLECTIONS.partnerUsers, { name, email: `${id}@x.test`, active: true } as never, id);
  const members: [string, string, PartnerRole, string][] = [[A, ANA, "responsavel", "ativo"], [A, BRUNO, "operador", "ativo"], [A, CARLA, "consulta", "ativo"], [A, DAVI, "operador", "convidado"], [B, ANA, "responsavel", "ativo"], [SUSP, ANA, "responsavel", "ativo"], [NEW, ANA, "responsavel", "ativo"], [FIN, ANA, "responsavel", "ativo"], [FIN, BRUNO, "operador", "ativo"], [FIN, CARLA, "consulta", "ativo"]];
  for (const [officeId, partnerUserId, role, status] of members) await create(COLLECTIONS.partnerMemberships, { officeId, partnerUserId, role, status, invitedAt: "2026-01-01T00:00:00Z", invitedBy: "user_admin", invitedByKind: "interno" } as never, membershipId(officeId, partnerUserId));
  const task = (officeId: string, title: string, dueDate: string, assigneeId?: string) => createTask(officeId, { title, department: "fiscal", dueDate, assigneeId, steps: [] }, ACTOR, at("2027-01-04"));
  await task(A, "Tarefa da Ana", "2027-01-12", ANA);
  await task(A, "Tarefa do Bruno", "2027-01-12", BRUNO);
  await task(A, "Atrasada sem dono", "2027-01-08");
  await task(B, "Segredo do B", "2027-01-12", ANA);
  await task(SUSP, "Do suspenso", "2027-01-12", ANA);
});
beforeEach(() => {
  inbox.length = 0;
  refuse = () => false;
  provider = "ok";
  vi.stubEnv("RESEND_API_KEY", "re_teste");
  vi.stubEnv("EMAIL_FROM", "Intercert <portal@x.test>");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://portal.x.test");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (!url.startsWith("https://api.resend.com/")) throw new Error(`chamada inesperada: ${url}`);
    if (provider === "fora") return new Response(JSON.stringify({ message: "fora do ar" }), { status: 503 });
    const body = JSON.parse(String(init.body)) as Mail | Mail[];
    const mails = Array.isArray(body) ? body : [body];
    if (mails.some(refuse)) return new Response(JSON.stringify({ message: "Invalid `to` field" }), { status: 422 });
    inbox.push(...mails);
    return new Response(JSON.stringify(Array.isArray(body) ? { data: mails.map(() => ({ id: "x" })) } : { id: "x" }), { status: 200 });
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await docdb.sql()`delete from interos.partner_report_subscriptions where data->>'officeId' like ${`${RUN}%`}`;
});
afterAll(async () => {
  const sql = docdb.sql();
  const like = `${RUN}%`;
  for (const table of ["partner_tasks", "partner_finance_entries", "partner_finance_rules", "partner_office_clients", "partner_notices"]) await sql.unsafe(`delete from interos.${table} where data->>'officeId' like $1`, [like]);
  await sql`delete from interos.partner_finance_settings where id like ${like}`;
  await sql`delete from interos.partner_memberships where data->>'officeId' like ${like}`;
  await sql`delete from interos.partner_users where id like ${`pu_${RUN}%`}`;
  await sql`delete from interos.events where data->'payload'->>'officeId' like ${like}`;
  await sql`delete from interos.partner_offices where id like ${like}`;
  await closeDocdb();
});

describe("relatórios por e-mail no banco", () => {
  it("cada pessoa recebe o que a função dela vê, só do próprio escritório", async () => {
    await turnOn(A, ANA, "dia");
    await turnOn(A, BRUNO, "dia");
    await turnOn(B, ANA, "dia");
    await turnOn(SUSP, ANA, "dia");
    expect(await sweep(TUE)).toEqual({ offices: 2, sent: 3, empty: 0, refused: 0, failed: 0, pending: 0 });

    const [bruno] = to(BRUNO);
    expect(bruno.text).toContain("Tarefa do Bruno");
    expect(bruno.text).not.toMatch(/Tarefa da Ana|Atrasada sem dono|Segredo/);
    const [fromA, fromB] = [A, B].map((id) => to(ANA).find((m) => m.subject.includes(`Escritório ${id}`))!);
    expect(fromA.subject).toBe(`Hoje: 2 vencem, 1 atrasada · Escritório ${A}`);
    expect(fromA.text).toMatch(/Tarefa da Ana[\s\S]*Tarefa do Bruno/);
    expect(fromA.text).not.toContain("Segredo");
    expect(fromB.text).toContain("Segredo do B");
    expect(fromA.html).toContain("https://portal.x.test/portal-contador/tarefas?situacao=atrasada");
    // Escritório suspenso não recebe.
    expect(inbox).toHaveLength(3);
  });

  it("um envio por período, mesmo com duas varreduras juntas, e nada do conteúdo fica gravado", async () => {
    await turnOn(A, ANA, "dia");
    const before = (await list<Communication>(COLLECTIONS.communications)).length;
    const runs = await Promise.all([sweep(TUE), sweep(TUE)]);
    expect(runs.map((r) => r.sent).sort()).toEqual([0, 1]);
    expect((await sweep(TUE)).sent).toBe(0);
    expect(inbox).toHaveLength(1);
    expect((await sub(A, ANA, "dia"))?.sends).toEqual([{ period: "2027-01-12", at: TUE.toISOString(), status: "enviado", attempts: 1 }]);
    expect(await list<Communication>(COLLECTIONS.communications)).toHaveLength(before);
    // No dia seguinte, sai de novo.
    expect((await sweep(WED)).sent).toBe(1);
  });

  it("no dia do semanal, o do dia não vai; sem nada a informar, registra e não envia", async () => {
    await turnOn(A, ANA, "dia", "semana");
    await turnOn(A, BRUNO, "dia");
    // Escritório que ainda não tem nenhuma tarefa.
    await turnOn(NEW, ANA, "semana");
    expect(await sweep(NEXT_MON)).toMatchObject({ sent: 2, empty: 1 });
    expect(to(ANA).map((m) => m.subject)).toEqual([`Semana: 3 atrasadas · Escritório ${A}`]);
    expect(to(BRUNO).map((m) => m.subject)).toEqual([`Hoje: 1 atrasada · Escritório ${A}`]);
    expect((await sub(A, ANA, "dia"))?.sends).toEqual([]);
    expect((await sub(NEW, ANA, "semana"))?.sends[0]).toMatchObject({ period: "2027-01-18", status: "vazio" });
  });

  it("o que falhou tenta de novo na folga; um endereço ruim não impede os outros", async () => {
    await turnOn(A, ANA, "semana");
    await turnOn(A, BRUNO, "semana");
    provider = "fora";
    const start = Date.now();
    expect(await sweep(TUE)).toMatchObject({ sent: 0, refused: 2, failed: 0 });
    expect(Date.now() - start).toBeLessThan(10_000);
    expect((await sub(A, ANA, "semana"))?.sends).toEqual([{ period: "2027-01-11", at: TUE.toISOString(), status: "falhou", attempts: 1, error: "fora do ar" }]);

    provider = "ok";
    refuse = (m) => m.to[0].startsWith(BRUNO);
    expect(await sweep(WED)).toMatchObject({ sent: 1, refused: 1 });
    expect((await sub(A, ANA, "semana"))?.sends).toEqual([{ period: "2027-01-11", at: WED.toISOString(), status: "enviado", attempts: 2 }]);
    // Quinta: a folga da semana acabou; não insiste.
    refuse = () => false;
    expect((await sweep(THU)).sent).toBe(0);
  });

  it("quem saiu, foi desativado ou só foi convidado não recebe", async () => {
    await turnOn(A, ANA, "dia");
    await turnOn(A, BRUNO, "dia");
    await turnOn(A, CARLA, "dia");
    await expect(setReportSubscription(A, DAVI, "dia", true, ACTOR)).rejects.toThrow();
    await expect(setReportSubscription(B, BRUNO, "dia", true, ACTOR)).rejects.toThrow();
    await update<PartnerMembership>(COLLECTIONS.partnerMemberships, membershipId(A, BRUNO), { status: "desligado" });
    await update<PartnerUser>(COLLECTIONS.partnerUsers, CARLA, { active: false });
    await sweep(TUE);
    await update<PartnerMembership>(COLLECTIONS.partnerMemberships, membershipId(A, BRUNO), { status: "ativo" });
    await update<PartnerUser>(COLLECTIONS.partnerUsers, CARLA, { active: true });
    expect(inbox.map((m) => m.to[0])).toEqual([`${ANA}@x.test`]);
  });

  it("sem e-mail ligado ou sem tempo, nada é marcado como enviado", async () => {
    await turnOn(A, ANA, "dia");
    vi.stubEnv("RESEND_API_KEY", "");
    expect(await sweep(TUE)).toMatchObject({ emailOff: true, sent: 0 });
    vi.stubEnv("RESEND_API_KEY", "re_teste");
    expect(await sweep(TUE, { deadline: Date.now() - 1 })).toMatchObject({ sent: 0, pending: 1 });
    expect((await sub(A, ANA, "dia"))?.sends).toEqual([]);
    expect((await sweep(TUE)).sent).toBe(1);
  });

  it("o financeiro do escritório vai só a quem o vê: as contas da semana, quem está devendo e o mês fechado", async () => {
    const client = officeClientId(FIN, "11222333000181");
    await create<OfficeClient>(COLLECTIONS.partnerOfficeClients, { officeId: FIN, document: "11222333000181", tradeName: "Padaria Sol", status: "ativo", source: "manual" }, client);
    const day = at("2027-01-04");
    const add = (over: Partial<NewEntryInput>) => createEntries(FIN, { kind: "pagar", description: "Aluguel", category: "aluguel", amount: 1500, dueDate: "2027-01-15", ...over }, ACTOR, day);
    await add({});
    await add({ description: "Internet", category: "contas", amount: 99.9, dueDate: "2027-01-06" });
    await add({ description: "Fora da semana", dueDate: "2027-01-18" });
    await add({ kind: "receber", description: "Honorários de novembro", category: "honorarios", amount: 350.5, dueDate: "2026-12-10", clientId: client });
    await add({ kind: "receber", description: "Abertura", category: "servicos", amount: 800, dueDate: "2026-12-20", clientId: client, paidOn: "2026-12-21" });
    await add({ kind: "receber", description: "Aporte", category: "aportes", amount: 5000, dueDate: "2026-12-20", paidOn: "2026-12-20" });
    for (const person of [ANA, BRUNO, CARLA]) await turnOn(FIN, person, "semana", "mes");

    expect(await sweep(day)).toMatchObject({ sent: 2, empty: 4, failed: 0 });
    const [week, month] = ["Resumo da semana", "Fechamento de dezembro"].map((s) => to(ANA).find((m) => m.subject.startsWith(s))!.text.replace(/\u00a0/g, " "));
    expect(week).toMatch(/CONTAS DO ESCRITÓRIO A PAGAR\n- Internet · R\$ 99,90 · vence 06\/01\/2027\n[\s\S]*CLIENTES EM ATRASO\n- Padaria Sol · Venceu 10\/12\/2026 · R\$ 350,50/);
    // O aporte dos sócios não é receita.
    expect(month).toMatch(/O QUE ENTROU E SAIU EM DEZEMBRO\n- Receitas · R\$ 800,00\n- Despesas · R\$ 0,00\n- Lucro · R\$ 800,00/);
    expect(week + month).not.toMatch(/Fora da semana|Aporte/);
    expect(inbox.map((m) => m.to[0])).toEqual([`${ANA}@x.test`, `${ANA}@x.test`]);

    // Liberado o financeiro, o operador passa a receber. Paga a conta, ela sai.
    await setPartnerMemberExtra(FIN, BRUNO, "financeiro", true, ACTOR);
    const bills = await list<FinanceEntry>(COLLECTIONS.partnerFinanceEntries, { where: [["officeId", "==", FIN], ["kind", "==", "pagar"]] });
    await changeEntries(FIN, bills.map((b) => b.id), { kind: "baixar", on: "2027-01-05" }, ACTOR, at("2027-01-05"));
    inbox.length = 0;
    expect(await sweep(at("2027-01-11"))).toMatchObject({ sent: 2 });
    expect(inbox.map((m) => m.to[0]).sort()).toEqual([`${ANA}@x.test`, `${BRUNO}@x.test`].sort());
    expect(to(BRUNO)[0].text).toContain("Padaria Sol");
    expect(to(BRUNO)[0].text).not.toMatch(/A PAGAR|Internet/);

    const gets = async (person: string) => (await getReportsPage(await session(FIN, person), "semana", { all: false }, day)).me;
    expect((await Promise.all([ANA, BRUNO, CARLA].map(gets))).map((p) => p.available)).toEqual([["semana", "mes"], ["semana", "mes"], []]);
  });

  it("a tela mostra a cada um o que é dele; mudar o de outra pessoa fica na auditoria", async () => {
    await turnOn(A, ANA, "semana");
    await turnOn(A, BRUNO, "dia");
    await sweep(TUE);
    const events = (await list<DomainEvent>(COLLECTIONS.events, { where: [["type", "==", "partner.reports_changed"]] })).filter((e) => e.payload.officeId === A && e.payload.partnerUserId === BRUNO);
    expect(events.length).toBeGreaterThan(0);
    expect(JSON.stringify(events)).not.toContain("Bruno Dias");

    const boss = await getReportsPage(await session(A, ANA), "semana", { all: true }, TUE);
    expect(boss.me).toMatchObject({ id: ANA, on: ["semana"], available: ["dia", "semana", "mes"] });
    expect(boss.others.map((p) => [p.name, p.on, p.gets])).toEqual([["Bruno Dias", ["dia"], "Operador: as próprias tarefas"], ["Carla Luz", [], "Consulta: o escritório, sem a equipe"]]);
    expect(boss.history.map((h) => [h.personName, h.kind, h.status]).sort()).toEqual([["Ana Souza", "semana", "enviado"], ["Bruno Dias", "dia", "enviado"]]);
    expect(boss.next).toEqual({ dia: "2027-01-13", semana: "2027-01-18", mes: "2027-02-01" });
    expect(boss.preview?.html).toContain("Tarefa da Ana");

    const operator = await getReportsPage(await session(A, BRUNO), "dia", { all: false }, TUE);
    expect(operator.others).toEqual([]);
    expect(operator.history.map((h) => h.personName)).toEqual(["Bruno Dias"]);
    expect(operator.preview?.html).not.toContain("Tarefa da Ana");
    // O convite da Visão geral é para quem ainda não ligou nenhum e tem o que receber.
    const carla = await session(A, CARLA);
    expect(await Promise.all([await session(A, BRUNO), carla, { ...carla, permissions: resolvePartnerPermissions({ id: CARLA, role: "consulta", submodules: new Set(["escritorio"]) }) }].map(shouldInviteToReports))).toEqual([false, true, false]);
  });

  it("enviar para mim agora: vai só para a pessoa, espera um minuto e não conta como o do período", async () => {
    const ctx = await session(A, BRUNO);
    expect(await sendReportToMe(ctx, "dia", TUE)).toEqual({ email: `${BRUNO}@x.test` });
    expect(inbox.map((m) => m.to)).toEqual([[`${BRUNO}@x.test`]]);
    await expect(sendReportToMe(ctx, "dia", new Date(TUE.getTime() + 30_000))).rejects.toThrow(/acabou de pedir/);
    // Pedir na hora não liga o relatório nem substitui o envio do dia.
    expect(await sub(A, BRUNO, "dia")).toMatchObject({ active: false, sends: [] });
    await turnOn(A, BRUNO, "dia");
    expect((await sweep(TUE)).sent).toBe(1);
    await expect(sendReportToMe(ctx, "dia", at("2026-12-01"))).rejects.toThrow(/nada a informar/);
    vi.stubEnv("RESEND_API_KEY", "");
    await expect(sendReportToMe(ctx, "dia", WED)).rejects.toThrow(/não está ligado/);
  });
});
