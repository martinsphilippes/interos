/**
 * Rotinas do Financeiro com o volume de um vencimento do mês, no banco de dados (npm run test:db) e com um provedor de
 * cobrança de mentira (nada sai para a rede): 1.076 boletos pagos de uma vez (rodada interrompida, retomada, repetida e
 * duas ao mesmo tempo: cada pagamento dá uma baixa só, pelo valor certo); 1.067 cobranças vencidas viram um aviso por
 * pessoa, não um por cobrança; o boleto do banco espera o dia em que o pagamento do vencimento aparece; horizonte das
 * mensalidades interrompido e retomado sem duplicar.
 *
 * Isolamento: registros com prefixo próprio, apagados no fim. As varreduras olham o banco inteiro; as conferências, só
 * os registros deste teste.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Billing } from "@/domain/types";
import type { ProviderPayment, ProviderPaymentList } from "@/server/integrations/billing-provider";

const bank = vi.hoisted(() => ({ payments: [] as ProviderPayment[], consulted: 0 }));
vi.mock("@/server/integrations/billing-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/integrations/billing-provider")>();
  const provider = {
    ...actual.manualBillingProvider,
    name: "fakevol",
    async getChargeDetail() {
      bank.consulted += 1;
      return { status: "pendente" as const };
    },
    async listPayments({ from, to }: { from: string; to: string }): Promise<ProviderPaymentList> {
      return { payments: bank.payments.filter((p) => p.paidAt! >= from && p.paidAt! <= to), complete: true };
    },
  };
  return { ...actual, billingProviderConnected: () => true, getBillingProvider: () => provider };
});

const { docdb, closeDocdb } = await import("@/server/docdb");
const { ORG_ID } = await import("@/server/db");
const { addDaysKey } = await import("@/domain/readjustment");
const { dueIso, sweepOverdue, todayKey } = await import("@/server/finance/billing");
const { ensureRecurringBillings, sweepAllOpenBillings } = await import("@/server/finance/alerts");
const { reconcileBankPayments } = await import("@/server/finance/bank-payments");

const RUN = `vol${Date.now().toString(36)}`;
const OWNER = `${RUN}_dono`;
const SELLER = `${RUN}_vendedor`;
const TODAY = todayKey();
const day = (n: number) => addDaysKey(TODAY, n);
const sql = docdb.sql();

type Row = Record<string, unknown> & { id: string };
/** Grava muitos documentos num comando só. */
async function seed(table: string, rows: Row[]): Promise<void> {
  const at = new Date().toISOString();
  const docs = rows.map(({ id, ...data }) => ({ id, data: { organizationId: ORG_ID, createdAt: at, updatedAt: at, ...data } }));
  await sql.unsafe(`insert into interos.${table} (id, data) select d->>'id', d->'data' from jsonb_array_elements($1::text::jsonb) d`, [JSON.stringify(docs)]);
}

/** `count` clientes, cada um com um contrato e a mensalidade do mês. `group` separa os testes. */
async function seedBillings(group: string, count: number, billing: (i: number) => Partial<Billing>, contract: Record<string, unknown> = {}): Promise<string[]> {
  const ids = Array.from({ length: count }, (_, i) => `${RUN}_${group}${String(i).padStart(4, "0")}`);
  await seed("clients", ids.map((id, i) => ({ id, legalName: `Cliente ${id} LTDA`, tradeName: `Cliente ${id}`, status: "ativo", mrr: 100, tags: [], ...(i < 10 ? { ownerSalesId: SELLER } : {}) })));
  await seed("contracts", ids.map((id) => ({ id: `${id}_ct`, clientId: id, number: `CT-${id}`, version: 1, status: "liberado", items: [], setupTotal: 0, monthlyTotal: 100, hardwareTotal: 0, billingDay: 5, recurrence: "mensal", termMonths: 12, signers: [], documentIds: [], ownerId: OWNER, createdBy: OWNER, ...contract })));
  await seed("billing", ids.map((id, i) => ({ id: `${id}_b`, clientId: id, contractId: `${id}_ct`, type: "mensalidade", installment: 1, competence: TODAY.slice(0, 7), amount: 100 + (i % 7), status: "aberta", method: "boleto", ...billing(i) })));
  return ids;
}

const one = async <T,>(query: Promise<unknown>) => ((await query) as T[])[0];
const count = async (query: Promise<unknown>) => Number((await one<{ n: number }>(query)).n);
const inGroup = (group: string) => `${RUN}\\_${group}%`;
const billingsWith = (group: string, status: string) => count(sql`select count(*)::int n from interos.billing where data->>'clientId' like ${inGroup(group)} and data->>'status' = ${status}`);
const eventsOf = (group: string, type: string) => count(sql`select count(*)::int n from interos.events where data->>'clientId' like ${inGroup(group)} and data->>'type' = ${type}`);
const noticesOf = async (userId: string) => ((await sql`select data from interos.notifications where data->>'userId' = ${userId}`) as unknown as { data: { title: string; body: string; href: string } }[]).map((r) => ({ ...r.data, body: r.data.body.replace(/\s/g, " ") }));
const clearNotices = () => sql`delete from interos.notifications where data->>'userId' in (${OWNER}, ${SELLER})`;

/** Roda `fn` com um prazo que vence assim que `when` for verdade (o relógio fica parado até lá). */
async function interruptedWhen<T>(when: () => Promise<boolean>, fn: (deadline: number) => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const deadline = Date.now() + 60_000;
    let ended = false;
    const run = fn(deadline).finally(() => (ended = true));
    run.catch(() => undefined);
    while (!ended && !(await when())) await new Promise((resolve) => setTimeout(resolve, 5));
    vi.setSystemTime(deadline);
    return await run;
  } finally {
    vi.useRealTimers();
  }
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  await sql`delete from interos.settings where id = 'setting_conciliacao_banco'`;
  // Vencidas que outro teste tenha deixado não entram nas contas deste.
  await sweepAllOpenBillings();
});

afterEach(clearNotices);

afterAll(async () => {
  await clearNotices();
  await sql`delete from interos.settings where id = 'setting_conciliacao_banco'`;
  await sql`delete from interos.payment_events where data->>'billingId' like ${`${RUN}%`}`;
  for (const table of ["health_scores", "events", "timeline_events", "notifications", "tasks", "billing", "contracts"]) {
    await sql.unsafe(`delete from interos.${table} where data->>'clientId' like $1`, [`${RUN}%`]);
  }
  await sql`delete from interos.clients where id like ${`${RUN}%`}`;
  await closeDocdb();
});

describe("1.076 boletos pagos de uma vez", () => {
  const TOTAL = 1076;
  const base = Number(String(Date.now()).slice(-6)) * 10_000;
  const nosso = (i: number) => String(base + i).padStart(11, "0");
  const settled = () => one<{ n: number; total: number; ids: number }>(sql`select count(*)::int n, sum((data->>'paidAmount')::numeric)::float total, count(distinct data->>'externalPaymentId')::int ids from interos.billing where data->>'clientId' like ${inGroup("p")} and data->>'status' = 'paga'`);
  let expectedTotal = 0;

  beforeAll(async () => {
    await seedBillings("p", TOTAL, (i) => ({ dueDate: dueIso(day(5)), provider: "fakevol", externalId: nosso(i), chargeStatus: "pendente", boleto: { nossoNumero: nosso(i), emitidoEm: dueIso(day(-25)) } }));
    // Pagos em 25 dias diferentes: três fatias da lista.
    bank.payments = Array.from({ length: TOTAL }, (_, i) => ({ externalId: nosso(i), externalPaymentId: nosso(i), paidAmount: 100 + (i % 7), paidAt: day(-1 - (i % 25)) }));
    expectedTotal = bank.payments.reduce((sum, p) => sum + p.paidAmount!, 0);
  });

  it("rodada interrompida pelo prazo: as baixas feitas valem, a marca não pula o que faltou, e a seguinte termina", async () => {
    const first = await interruptedWhen(async () => (await billingsWith("p", "paga")) >= 100, (deadline) => reconcileBankPayments(new Date(), { deadline: deadline + 10_000 }));
    expect(first.errors).toEqual([]);
    expect(first.paid).toBeGreaterThanOrEqual(100);
    expect(first.paid).toBeLessThan(TOTAL);
    expect(first.incomplete).toBe(true);
    expect((await settled()).n).toBe(first.paid);

    const second = await reconcileBankPayments(new Date());
    expect(second).toMatchObject({ incomplete: false, leftForNextRun: 0, errors: [], divergent: 0, unmatched: 0 });
    expect(first.paid + second.paid).toBe(TOTAL);
    expect(await settled()).toEqual({ n: TOTAL, total: expectedTotal, ids: TOTAL });
    expect(bank.consulted).toBe(0); // a lista basta: nenhum boleto consultado um a um
  }, 180_000);

  it("rodadas repetidas, também ao mesmo tempo e relendo tudo, não dão baixa de novo", async () => {
    await sql`delete from interos.settings where id = 'setting_conciliacao_banco'`;
    for (const r of await Promise.all([reconcileBankPayments(new Date()), reconcileBankPayments(new Date())])) expect(r).toMatchObject({ paid: 0, errors: [] });
    expect(await count(sql`select count(*)::int n from interos.payment_events where data->>'billingId' like ${inGroup("p")}`)).toBe(TOTAL);
    expect(await eventsOf("p", "payment.approved")).toBe(TOTAL);
    expect(await settled()).toEqual({ n: TOTAL, total: expectedTotal, ids: TOTAL });
  }, 60_000);

  it("duas rodadas ao mesmo tempo dando as mesmas baixas: cada pagamento entra uma vez", async () => {
    await seedBillings("q", 60, (i) => ({ dueDate: dueIso(day(5)), provider: "fakevol", externalId: nosso(5000 + i), chargeStatus: "pendente", boleto: { nossoNumero: nosso(5000 + i), emitidoEm: dueIso(day(-3)) } }));
    bank.payments = Array.from({ length: 60 }, (_, i) => ({ externalId: nosso(5000 + i), externalPaymentId: nosso(5000 + i), paidAmount: 100 + (i % 7), paidAt: day(-1) }));
    const runs = await Promise.all([reconcileBankPayments(new Date()), reconcileBankPayments(new Date())]);
    expect(runs.flatMap((r) => r.errors)).toEqual([]);
    expect(runs[0].paid + runs[1].paid).toBe(60);
    expect(await billingsWith("q", "paga")).toBe(60);
    expect(await eventsOf("q", "payment.approved")).toBe(60);
  }, 60_000);
});

describe("cobranças vencidas", () => {
  it("1.067 vencidas: uma marcação e um evento por cobrança, um aviso por pessoa com o que é dela; interrompida, continua", async () => {
    const TOTAL = 1067;
    await seedBillings("v", TOTAL, () => ({ dueDate: dueIso(day(-1)) }));
    const first = await interruptedWhen(async () => (await billingsWith("v", "vencida")) >= 100, (deadline) => sweepAllOpenBillings({ deadline }));
    expect(first.errors).toEqual([]);
    expect(first.flipped).toBeGreaterThanOrEqual(100);
    expect(first.flipped + first.left).toBe(TOTAL);
    expect(first.left).toBeGreaterThan(0);
    // Interrompida, toda cobrança marcada já tem o seu evento.
    expect(await eventsOf("v", "payment.overdue")).toBe(first.flipped);
    expect((await noticesOf(OWNER)).map((n) => n.title)).toEqual([`${first.flipped} cobranças venceram sem pagamento`]);

    await clearNotices();
    expect(await sweepAllOpenBillings()).toEqual({ flipped: first.left, left: 0, errors: [] });
    expect(await billingsWith("v", "vencida")).toBe(TOTAL);
    expect(await eventsOf("v", "payment.overdue")).toBe(TOTAL);
    expect(await noticesOf(OWNER)).toHaveLength(1);
    expect(await sweepAllOpenBillings()).toEqual({ flipped: 0, left: 0, errors: [] });
    expect(await noticesOf(OWNER)).toHaveLength(1);
  }, 180_000);

  it("de uma vez só: o responsável recebe a quantidade e o total de tudo, o vendedor só dos clientes dele", async () => {
    await seedBillings("w", 40, (i) => ({ amount: 100, dueDate: dueIso(day(i < 20 ? -1 : -3)) }));
    // Duas rodadas ao mesmo tempo: nenhuma cobrança é marcada nem avisada duas vezes.
    const runs = await Promise.all([sweepAllOpenBillings(), sweepAllOpenBillings()]);
    expect(runs[0].flipped + runs[1].flipped).toBe(40);
    expect(await eventsOf("w", "payment.overdue")).toBe(40);

    await clearNotices();
    const br = (key: string) => key.split("-").reverse().join("/");
    await sql`update interos.billing set data = jsonb_set(data, '{status}', '"aberta"') where data->>'clientId' like ${inGroup("w")}`;
    expect(await sweepAllOpenBillings()).toMatchObject({ flipped: 40, left: 0 });
    expect(await noticesOf(OWNER)).toEqual([
      expect.objectContaining({ title: "40 cobranças venceram sem pagamento", body: `Total de R$ 4.000,00, com vencimento de ${br(day(-3))} a ${br(day(-1))}. A lista está em Cobranças, no filtro Vencida.`, href: "/financeiro/cobrancas?status=vencida" }),
    ]);
    expect(await noticesOf(SELLER)).toEqual([expect.objectContaining({ title: "10 cobranças venceram sem pagamento", body: expect.stringContaining("Total de R$ 1.000,00") })]);
  }, 60_000);

  it("até 5 na rodada: um aviso por cobrança, como antes", async () => {
    const ids = await seedBillings("x", 5, () => ({ dueDate: dueIso(day(-1)) }));
    expect(await sweepAllOpenBillings()).toEqual({ flipped: 5, left: 0, errors: [] });
    expect((await noticesOf(OWNER)).map((n) => n.title).sort()).toEqual(ids.map((id) => `Cobrança vencida: Cliente ${id}`).sort());
  }, 60_000);

  it("a tela que encontra muitas vencidas mostra a situação certa sem gravar nada; com poucas, grava", async () => {
    await seedBillings("y", 6, () => ({ dueDate: dueIso(day(-1)) }));
    const load = async () => ((await sql`select id, data from interos.billing where data->>'clientId' like ${inGroup("y")} order by id`) as unknown as { id: string; data: Billing }[]).map((r) => ({ ...r.data, id: r.id }));
    const all = await load();
    expect((await sweepOverdue(all)).map((b) => b.status)).toEqual(Array(6).fill("vencida"));
    expect(await billingsWith("y", "vencida")).toBe(0);
    expect((await sweepOverdue(all.slice(0, 5))).map((b) => b.status)).toEqual(Array(5).fill("vencida"));
    expect(await billingsWith("y", "vencida")).toBe(5);
    expect(await noticesOf(OWNER)).toHaveLength(5);
  }, 60_000);
});

describe("boleto do banco vencido ontem", () => {
  it("quem pagou no dia ainda não aparece no banco: ninguém vira inadimplente antes; o que segue sem pagamento, sim", async () => {
    const ids = await seedBillings("z", 8, (i) => ({ dueDate: dueIso("2027-01-05"), provider: "fakevol", externalId: `9${RUN}${i}`, chargeStatus: "pendente", boleto: { nossoNumero: `9${RUN}${i}`, emitidoEm: dueIso("2026-12-29") } }));
    const at = async (when: string) => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date(when) });
      try {
        await reconcileBankPayments(new Date());
        const read = await sweepOverdue((await sql`select id, data from interos.billing where data->>'clientId' like ${inGroup("z")} and data->>'status' = 'aberta'` as unknown as { id: string; data: Billing }[]).map((r) => ({ ...r.data, id: r.id })));
        await sweepAllOpenBillings();
        return { read: new Set(read.map((b) => b.status)), stored: await billingsWith("z", "vencida"), paid: await billingsWith("z", "paga"), events: await eventsOf("z", "payment.overdue") };
      } finally {
        vi.useRealTimers();
      }
    };
    // 5h30 do dia seguinte: a tela já mostra vencida, mas nada é gravado nem avisado.
    expect(await at("2027-01-06T08:30:00Z")).toEqual({ read: new Set(["vencida"]), stored: 0, paid: 0, events: 0 });
    // Durante o dia 6 o banco mostra os seis pagamentos do vencimento; no dia 7 só dois seguem em aberto.
    bank.payments = ids.slice(0, 6).map((_, i) => ({ externalId: `9${RUN}${i}`, externalPaymentId: `9${RUN}${i}`, paidAmount: 100 + (i % 7), paidAt: "2027-01-05" }));
    expect(await at("2027-01-06T15:30:00Z")).toMatchObject({ stored: 0, paid: 6, events: 0 });
    expect(await at("2027-01-07T08:30:00Z")).toMatchObject({ stored: 2, paid: 6, events: 2 });
  }, 60_000);
});

describe("horizonte das mensalidades", () => {
  it("interrompido no meio, continua na rodada seguinte de onde parou, sem cobrança repetida", async () => {
    const TOTAL = 60;
    // Só a mensalidade deste mês: faltam as que cobrem os próximos 3 meses.
    await seedBillings("h", TOTAL, () => ({ dueDate: dueIso(`${TODAY.slice(0, 7)}-05`), status: "paga" }), { autoRenew: true });
    const created = () => count(sql`select count(*)::int n from interos.billing where data->>'clientId' like ${inGroup("h")} and (data->>'installment')::int > 1`);
    const extended = () => count(sql`select count(distinct data->>'contractId')::int n from interos.billing where data->>'clientId' like ${inGroup("h")} and (data->>'installment')::int > 1`);

    const first = await interruptedWhen(async () => (await extended()) >= 10, (deadline) => ensureRecurringBillings(new Date(), { deadline }));
    expect(first.errors).toEqual([]);
    expect(first.left).toBeGreaterThan(0);
    expect(first.extended).toBe(TOTAL - first.left);
    expect(await extended()).toBe(first.extended); // contrato começado é contrato terminado
    expect(await created()).toBe(first.created);
    const perContract = first.created / first.extended;
    expect(perContract).toBeGreaterThanOrEqual(3);

    const second = await ensureRecurringBillings(new Date());
    expect(second).toMatchObject({ extended: first.left, created: first.left * perContract, left: 0, errors: [] });
    const rows = (await sql`select data->>'contractId' c, array_agg((data->>'installment')::int order by (data->>'installment')::int) i, count(distinct data->>'dueDate')::int d from interos.billing where data->>'clientId' like ${inGroup("h")} group by 1`) as unknown as { c: string; i: number[]; d: number }[];
    expect(rows).toHaveLength(TOTAL);
    const installments = Array.from({ length: perContract + 1 }, (_, i) => i + 1);
    for (const row of rows) expect(row).toMatchObject({ i: installments, d: installments.length });
    expect(await ensureRecurringBillings(new Date())).toMatchObject({ extended: 0, created: 0, left: 0 });
  }, 120_000);
});
