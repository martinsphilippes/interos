/**
 * Financeiro do escritório no banco (seção 8.6), pelas portas de entrada: as telas, as ações e a planilha. Lista, somas,
 * resumo e resultado dizem o mesmo número, antes e depois da geração do mês; quem não cuida do financeiro não entra, e
 * um escritório não vê o outro.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined), set: () => undefined })) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import MovementScreen from "@/app/(contador)/portal-contador/financeiro/page";
import FeesScreen from "@/app/(contador)/portal-contador/financeiro/honorarios/page";
import ResultScreen from "@/app/(contador)/portal-contador/financeiro/resultado/page";
import SettingsScreen from "@/app/(contador)/portal-contador/financeiro/ajustes/page";
import { GET as SHEET } from "@/app/api/portal-contador/financeiro/route";
import type { ActionResult } from "@/domain/types";
import { addMonths } from "@/domain/partners/bank-calendar";
import { feeAt } from "@/domain/partners/office-fees";
import { resultPeriods } from "@/domain/partners/office-finance";
import type { PartnerRole } from "@/domain/partners/types";
import { getFeeBoard, getFinanceBoard, getFinanceConfig, getFinanceResult, getFinanceSummary, listFinanceEntries, type FinanceQuery } from "@/server/accountant-portal/finance";
import * as actions from "@/server/accountant-portal/finance-actions";
import { setPortalMemberExtraAction } from "@/server/accountant-portal/team-actions";
import { PARTNER_SESSION_COOKIE, encodePartnerSession } from "@/server/auth/partner-session-token";
import { sweepOfficeFinance } from "@/server/partners/finance";
import { setOfficeClientStatus } from "@/server/partners/office-clients";
import { CNPJ, CNPJ2, CNPJ3, NOW, fakeOutside, removeWorlds, restoreOutside, world, type World } from "./client-app-world";

// 10/12/2026, quinta-feira.
const TODAY = "2026-12-10";
beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
beforeEach(() => {
  jar.clear();
  vi.setSystemTime(NOW);
  fakeOutside();
});
afterEach(restoreOutside);
afterAll(async () => {
  vi.useRealTimers();
  await removeWorlds();
});

const SUBMODULES = ["escritorio", "meus-clientes", "financeiro-escritorio"] as const;
const scope = (w: World, role: PartnerRole = "responsavel") => ({ officeId: w.id, partnerUserId: w.ana.id, role, submodules: new Set(SUBMODULES) });
const signIn = (w: World, who: World["ana"]) => jar.set(PARTNER_SESSION_COOKIE, encodePartnerSession(who.id, w.id, "auth", Date.now(), false));
async function ok<T>(result: Promise<ActionResult<T>>): Promise<T> {
  const r = await result;
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
const board = (w: World, query: Partial<FinanceQuery & { page: number }> = {}, now = NOW) => getFinanceBoard(scope(w), { month: "2026-12", page: 1, ...query }, now);

const entry = (officeId: string, data: object) => ({ officeId, kind: "pagar", description: "Aluguel", category: "aluguel", amount: 2500, dueDate: "2026-12-05", ...data });
/** Escritório em uso: dois honorários (um com 13º em dezembro), aluguel que se repete, a luz de hoje e um aporte. */
async function busy(): Promise<World> {
  const w = await world({ app: false, submodules: SUBMODULES.slice(1) });
  signIn(w, w.ana);
  const officeId = w.id;
  await ok(actions.saveFeesAction({ officeId, from: "2026-12", changes: [{ clientId: w.padaria, amount: 500, day: 5 }, { clientId: w.oficina, amount: 350.5, day: 20, thirteenth: 12 }] }));
  await ok(actions.createEntryAction(entry(officeId, { clientId: "", method: "boleto", repeat: { frequency: "mensal", until: "" }, paidOn: "2026-12-05" })));
  await ok(actions.createEntryAction(entry(officeId, { description: "Luz", category: "contas", amount: 90, dueDate: TODAY })));
  await ok(actions.createEntryAction(entry(officeId, { kind: "receber", description: "Sócios", category: "aportes", amount: 1000, dueDate: TODAY, paidOn: TODAY })));
  return w;
}

describe("movimento do mês", () => {
  it("lista, situações, totais e saldo do mês corrente", async () => {
    const w = await busy();
    const b = await board(w);
    expect(b.rows.map((r) => [r.description, r.clientName, r.dueDate, r.amount, r.status])).toEqual([
      // Primeiro o que falta resolver, do mais antigo; depois o resolvido, do mais novo.
      ["Honorários de 11/2026", "Padaria Central", "2026-12-05", 500, "aberto"],
      ["Luz", undefined, TODAY, 90, "aberto"],
      ["Honorários de 11/2026", "Oficina Boa Vista", "2026-12-20", 350.5, "aberto"],
      ["13º honorário de 2026", "Oficina Boa Vista", "2026-12-20", 350.5, "aberto"],
      ["Sócios", undefined, TODAY, 1000, "pago"],
      ["Aluguel", undefined, "2026-12-05", 2500, "pago"],
    ]);
    expect(b).toMatchObject({ total: 6, page: 1, any: true, hasPix: false, balanceInformed: false, counts: { vencido: 1, hoje: 1, avisado: 0, aberto: 4, pago: 2, cancelado: 0 }, sums: { receber: 2201, pagar: 2590 } });
    // O aporte entra no caixa, mas não é receita. O aluguel saiu antes de o escritório começar a usar: já não estava no saldo.
    expect(b.totals).toMatchObject({ receber: { total: 1201, paid: 0, open: 1201 }, pagar: { total: 2590, paid: 2500, open: 90 }, profit: -1389, cashIn: 1000, cashOut: 2500 });
    expect([b.balance, b.expected]).toEqual([1000, 2111]);
    expect(b.rows[5].repeats).toEqual({ label: "Todo mês, dia 5", until: undefined, fee: undefined, monthly: true });
    expect(b.rows[0].repeats).toMatchObject({ fee: true });
    expect(b.calendar.find((d) => d.day === "2026-12-20")).toMatchObject({ income: 701, expense: 0, count: 2 });
    expect(b.clients.map((c) => c.name)).toEqual(["Clínica Vida", "Oficina Boa Vista", "Padaria Central"]);
  });

  it("filtros somam só o que mostram; a planilha leva os mesmos; os totais do mês não mudam", async () => {
    const w = await busy();
    const all = await board(w);
    for (const [query, names] of [
      [{ q: "padaria" }, ["Honorários de 11/2026"]],
      [{ q: "350,50" }, ["Honorários de 11/2026", "13º honorário de 2026"]],
      [{ kind: "pagar" }, ["Luz", "Aluguel"]],
      [{ category: "contas" }, ["Luz"]],
      [{ clientId: w.oficina }, ["Honorários de 11/2026", "13º honorário de 2026"]],
      [{ situation: "vencido" }, ["Honorários de 11/2026"]],
      [{ situation: "pago", kind: "pagar" }, ["Aluguel"]],
      [{ day: TODAY }, ["Luz", "Sócios"]],
      [{ situation: "cancelado" }, []],
    ] as [Partial<FinanceQuery>, string[]][]) {
      const b = await board(w, query);
      expect(b.rows.map((r) => r.description), JSON.stringify(query)).toEqual(names);
      expect(b.sums.receber + b.sums.pagar).toBeCloseTo(b.rows.reduce((s, r) => s + (r.paidAmount ?? r.amount), 0), 2);
      expect(b.totals).toEqual(all.totals);
      expect((await listFinanceEntries(scope(w), { month: "2026-12", ...query }, NOW)).rows.map((r) => r.id)).toEqual(b.rows.map((r) => r.id));
    }
  });

  it("meses à frente: o que já foi gerado e a previsão das repetições, com o caixa acumulado", async () => {
    const w = await busy();
    const [jan, feb, mar] = await Promise.all(["2027-01", "2027-02", "2027-03"].map((month) => board(w, { month })));
    expect(jan.rows.map((r) => [r.description, r.projected])).toEqual([["Aluguel", undefined], ["Honorários de 12/2026", undefined], ["Honorários de 12/2026", undefined]]);
    expect(mar.rows.map((r) => [r.description, r.dueDate, r.projected, r.repeats?.monthly])).toEqual([["Aluguel", "2027-03-05", true, true], ["Honorários de 02/2027", "2027-03-05", true, true], ["Honorários de 02/2027", "2027-03-20", true, true]]);
    expect([jan.expected, feb.expected, mar.expected]).toEqual([461.5, -1188, -2837.5]);
    // Passado e muito à frente não têm previsão de caixa.
    expect((await board(w, { month: "2026-11" })).expected).toBeUndefined();
    const far = await board(w, { month: "2030-05" });
    expect([far.expected, far.total, far.totals.profit]).toEqual([undefined, 3, -1649.5]);
  });

  it("no dia 1º, antes de a geração do mês rodar, a tela já diz o que vai dizer depois", async () => {
    const w = await busy();
    const first = new Date("2027-02-01T09:00:00Z");
    const said = async () => {
      const { rows, ...b } = await board(w, { month: "2027-02" }, first);
      return { ...b, rows: rows.map((r) => [r.id, r.description, r.dueDate, r.amount]) };
    };
    const before = await said();
    expect(before).toMatchObject({ total: 10, counts: { vencido: 7, aberto: 10 } });
    expect(await sweepOfficeFinance(first, { officeIds: [w.id] })).toMatchObject({ offices: 1, created: 6 });
    expect(await said()).toEqual(before);
  });

  it("o previsto de cliente que ficou inativo sai da tela", async () => {
    const w = await busy();
    await setOfficeClientStatus(w.id, w.oficina, "inativo", w.ana);
    expect((await board(w, { month: "2027-03" })).rows.map((r) => r.clientName)).toEqual([undefined, "Padaria Central"]);
  });

  it("um escritório não vê nem soma o que é do outro, e quem ainda não usou não tem nada", async () => {
    const w = await busy();
    const other = await world({ app: false, submodules: SUBMODULES.slice(1) });
    expect(await board(other)).toMatchObject({ total: 0, any: false, balance: 0, sums: { receber: 0, pagar: 0 }, totals: { profit: 0 } });
    expect(await board(other, { clientId: w.padaria })).toMatchObject({ total: 0 });
    expect(await getFinanceSummary(scope(other), NOW)).toEqual({ balance: 0, dueToday: 0, lateBills: 0, owing: { clients: 0, total: 0 }, told: 0 });
    expect((await getFeeBoard(scope(other), NOW)).totals).toMatchObject({ monthly: 0, clients: 0 });
    expect((await getFinanceResult(scope(other), resultPeriods(TODAY)[1], "vencimento", NOW)).summary).toMatchObject({ income: 0, expense: 0 });
    // Mesmo assinando como o vizinho, o lançamento alheio não existe.
    const [rent] = (await board(w)).rows;
    signIn(other, other.ana);
    expect(await actions.changeEntriesAction({ officeId: other.id, ids: [rent.id], change: { kind: "reabrir" } })).toMatchObject({ ok: false, error: expect.stringMatching(/não encontrado/) });
    expect(await actions.chargeClientAction({ officeId: other.id, clientId: w.padaria })).toMatchObject({ ok: false });
    // A tela aberta em outra aba com o escritório anterior não grava no novo.
    expect(await actions.createEntryAction(entry(w.id, {}))).toMatchObject({ ok: false });
  });
});

describe("resumo, honorários, resultado e ajustes", () => {
  it("a Visão geral repete os números do mês", async () => {
    const w = await busy();
    const b = await board(w);
    expect(await getFinanceSummary(scope(w), NOW)).toEqual({ balance: b.balance, dueToday: 1, lateBills: 0, owing: { clients: 1, total: 500 }, told: 0 });
  });

  it("honorários: carteira ativa, valor de cada mês, atraso e o mês sugerido", async () => {
    const w = await busy();
    const b = await getFeeBoard(scope(w), NOW);
    expect(b.rows.map((r) => [r.name, r.amount, r.day, feeAt(r, "2026-12").thirteenth, r.late.total])).toEqual([["Clínica Vida", 0, 10, undefined, 0], ["Oficina Boa Vista", 350.5, 20, 12, 0], ["Padaria Central", 500, 5, undefined, 500]]);
    expect(b.totals).toEqual({ monthly: 850.5, clients: 2, average: 425.25, late: { clients: 1, total: 500 } });
    expect(b.hasPix).toBe(false);
    // A Padaria vence no dia 5: depois dele, mudar dezembro mexeria no que ela já deve.
    const start = async (now: string) => (await getFeeBoard(scope(w), new Date(`${now}T12:00:00Z`))).startMonth;
    expect([await start("2026-12-04"), await start("2026-12-07")]).toEqual(["2026-12", "2027-01"]);
  });

  it("13º já recebido: mudar o mês dele não o traz de volta na previsão nem no resultado do ano", async () => {
    const w = await world({ app: false, submodules: SUBMODULES.slice(1) });
    const jan = new Date("2027-01-12T12:00:00Z");
    vi.setSystemTime(jan);
    signIn(w, w.ana);
    const save = (data: object) => ok(actions.saveFeesAction({ officeId: w.id, from: "2027-01", changes: [{ clientId: w.padaria, ...data }] }));
    await save({ amount: 500, day: 10, thirteenth: 1 });
    const paid = (await board(w, { month: "2027-01", q: "13º" }, jan)).rows;
    await ok(actions.changeEntriesAction({ officeId: w.id, ids: paid.map((r) => r.id), change: { kind: "baixar", on: "2027-01-12" } }));
    await save({ thirteenth: 11 });
    expect((await board(w, { month: "2027-11" }, jan)).rows.map((r) => r.description)).toEqual(["Honorários de 10/2027"]);
    expect((await board(w, { month: "2028-11" }, jan)).rows.map((r) => r.description)).toEqual(["Honorários de 10/2028", "13º honorário de 2028"]);
    const { summary } = await getFinanceResult(scope(w), resultPeriods("2027-01-12")[1], "vencimento", jan);
    expect([paid.length, summary.income]).toEqual([1, 12 * 500 + 500]);
  });

  it("honorários: quem saiu devendo continua à vista até pagar, com o mesmo atraso das outras telas", async () => {
    const w = await busy();
    await setOfficeClientStatus(w.id, w.padaria, "inativo", w.ana);
    const b = await getFeeBoard(scope(w), NOW);
    expect(b.rows.map((r) => [r.name, r.inactive, r.amount, r.late.total])).toEqual([["Clínica Vida", undefined, 0, 0], ["Oficina Boa Vista", undefined, 350.5, 0], ["Padaria Central", true, 0, 500]]);
    expect(b.totals).toEqual({ monthly: 350.5, clients: 1, average: 350.5, late: { clients: 1, total: 500 } });
    // Só a Oficina ainda paga honorário, no dia 20.
    expect(b.startMonth).toBe("2026-12");
    expect((await getFinanceSummary(scope(w), NOW)).owing).toEqual(b.totals.late);
    const late = await board(w, { situation: "vencido" });
    expect([late.total, late.sums.receber]).toEqual([1, 500]);
    await ok(actions.changeEntriesAction({ officeId: w.id, ids: [late.rows[0].id], change: { kind: "baixar", on: TODAY } }));
    expect((await getFeeBoard(scope(w), NOW)).rows.map((r) => r.name)).toEqual(["Clínica Vida", "Oficina Boa Vista"]);
  });

  it("a planilha de honorários acha o cliente pelo documento e só preenche: não grava", async () => {
    const w = await busy();
    const form = new FormData();
    form.set("officeId", w.id);
    form.set("arquivo", new File([`CNPJ;Honorário;Dia\n${CNPJ};600,00;7\n${CNPJ2};380;\n99999999000191;100;5\n${CNPJ3};abc;5\n`], "honorarios.csv", { type: "text/csv" }));
    const matches = await ok(actions.readFeesFileAction(form));
    expect(matches.map((m) => [m.clientId, m.amount, m.day, Boolean(m.problem)])).toEqual([[w.padaria, 600, 7, false], [w.oficina, 380, undefined, false], [undefined, undefined, undefined, true], [w.clinica, undefined, undefined, true]]);
    expect((await getFeeBoard(scope(w), NOW)).totals.monthly).toBe(850.5);
  });

  it("o resultado pelo vencimento soma, mês a mês, o mesmo que o Movimento de cada mês", async () => {
    const w = await busy();
    const [last, next] = resultPeriods(TODAY);
    const { months, summary } = await getFinanceResult(scope(w), next, "vencimento", NOW);
    for (const m of months.slice(0, 5)) {
      const { totals } = await board(w, { month: m.month });
      expect([m.income, m.expense, m.profit], m.month).toEqual([totals.receber.total, totals.pagar.total, totals.profit]);
    }
    expect(summary).toMatchObject({ income: 1201 + 11 * 850.5, expense: 2590 + 11 * 2500 });
    // Pelo caixa, só o que foi pago; o aporte não é receita.
    const cash = await getFinanceResult(scope(w), last, "caixa", NOW);
    expect(cash.summary).toMatchObject({ income: 0, expense: 2500, profit: -2500, margin: null });
    await ok(actions.changeEntriesAction({ officeId: w.id, ids: [(await board(w, { q: "padaria" })).rows[0].id], change: { kind: "baixar", on: TODAY, amount: 510, method: "pix" } }));
    const after = await getFinanceResult(scope(w), last, "caixa", NOW);
    expect(after.months.at(-1)).toEqual({ month: "2026-12", income: 510, expense: 2500, profit: -1990 });
    expect(after.months[0].month).toBe(addMonths("2026-12", -11));
    expect((await board(w)).balance).toBe(1510);
  });

  it("ajustes: saldo, preferências e a chave Pix com o código de teste", async () => {
    const w = await busy();
    const officeId = w.id;
    expect(await getFinanceConfig(scope(w), NOW)).toEqual({ today: TODAY, balance: 1000, balanceFrom: undefined, feeCompetence: "anterior", feeDay: 10, inApp: true, pix: undefined, hasApp: false });
    await ok(actions.setBalanceAction({ officeId, balance: -320.4 }));
    await ok(actions.savePreferencesAction({ officeId, feeCompetence: "atual", feeDay: 7, inApp: false }));
    await ok(actions.savePixAction({ officeId, pix: { kind: "email", key: "Financeiro@Alfa.example", name: "Alfa Contábil", city: "Crateús" } }));
    const config = await getFinanceConfig(scope(w), NOW);
    expect(config).toMatchObject({ balance: -320.4, balanceFrom: TODAY, feeCompetence: "atual", feeDay: 7, inApp: false, pix: { text: "financeiro@alfa.example", name: "Alfa Contabil", city: "Crateus", updatedByName: "Ana" } });
    expect(config.pix!.test).toMatch(/^000201.*54040\.01.*6304[0-9A-F]{4}$/);
    expect(config.pix!.testQr).toMatch(/^<svg/);
    expect(await board(w)).toMatchObject({ balance: -320.4, balanceInformed: true, hasPix: true });
    // A cobrança sai pronta, com o telefone do cadastro e o link do Pix.
    const charge = await ok(actions.chargeClientAction({ officeId, clientId: w.padaria }));
    const url = new URL(charge.whatsapp);
    expect([charge.withPix, url.host, url.pathname]).toEqual([true, "wa.me", "/5588999112233"]);
    expect(url.searchParams.get("text")).toMatch(/https:\/\/sistema\.example\/cobranca\/[\w-]{20,}/);
  });
});

describe("quem entra", () => {
  const nothing = { searchParams: Promise.resolve({}) };
  const screens = [() => MovementScreen(nothing), () => FeesScreen(), () => ResultScreen(nothing), () => SettingsScreen()];
  const attempts = (w: World): Record<string, () => Promise<ActionResult<unknown>>> => ({
    lancar: () => actions.createEntryAction(entry(w.id, { description: "Café", category: "contas", amount: 10 })),
    mudar: () => actions.changeEntriesAction({ officeId: w.id, ids: ["x"], change: { kind: "reabrir" } }),
    proximos: () => actions.changeFollowingAction({ officeId: w.id, id: "x", change: { kind: "cancelar" } }),
    cobrar: () => actions.chargeClientAction({ officeId: w.id, clientId: w.padaria }),
    honorarios: () => actions.saveFeesAction({ officeId: w.id, from: "2026-12", changes: [{ clientId: w.clinica, amount: 100 }] }),
    saldo: () => actions.setBalanceAction({ officeId: w.id, balance: 5 }),
    ajustes: () => actions.savePreferencesAction({ officeId: w.id, feeCompetence: "anterior", feeDay: 9, inApp: true }),
    pix: () => actions.savePixAction({ officeId: w.id, pix: null }),
  });
  const refused = async (w: World) => {
    const out: string[] = [];
    for (const [name, attempt] of Object.entries(attempts(w))) {
      const r = await attempt();
      if (!r.ok && /permiss|acesso/i.test(r.error)) out.push(name);
    }
    return out;
  };
  const sheet = () => SHEET(new Request("https://sistema.example/api/portal-contador/financeiro?mes=2026-12&tipo=pagar"));

  it("o operador só entra depois de liberado, e a chave Pix continua com o responsável", async () => {
    const w = await busy();
    signIn(w, w.bruno);
    for (const screen of screens) await expect(screen()).rejects.toThrow(/REDIRECT .*sem-permissao/);
    expect(await refused(w)).toEqual(["lancar", "mudar", "proximos", "cobrar", "honorarios", "saldo", "ajustes", "pix"]);
    expect((await sheet()).status).toBe(403);

    signIn(w, w.ana);
    await ok(setPortalMemberExtraAction({ officeId: w.id, partnerUserId: w.bruno.id, extra: "financeiro", on: true }));
    signIn(w, w.bruno);
    for (const screen of screens) await screen();
    expect(await refused(w)).toEqual(["pix"]);
    expect((await sheet()).status).toBe(200);

    signIn(w, w.carla);
    for (const screen of screens) await expect(screen()).rejects.toThrow(/REDIRECT/);
    expect(await refused(w)).toHaveLength(8);
  });

  it("a planilha sai com os filtros da tela e abre no Excel", async () => {
    await busy();
    const response = await sheet();
    expect([response.headers.get("content-type"), response.headers.get("content-disposition"), response.headers.get("cache-control")]).toEqual(["text/csv; charset=utf-8", 'attachment; filename="financeiro-2026-12.csv"', "private, no-store"]);
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = new TextDecoder().decode(bytes).trim().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("Luz;;Água, luz e internet;;10/12/2026;90,00;Em aberto");
    expect(lines[2]).toContain("Aluguel");
  });

  it("sem o módulo, nada abre", async () => {
    const w = await world({ app: false, submodules: ["meus-clientes"] });
    signIn(w, w.ana);
    for (const screen of screens) await expect(screen()).rejects.toThrow(/REDIRECT/);
    expect(await refused(w)).toHaveLength(8);
  });
});
