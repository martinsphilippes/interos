/**
 * Baixa automática dos boletos pagos (Bradesco 2b-2c-2), no banco de dados (npm run test:db), com um provedor de
 * cobrança de mentira (nada sai para a rede): a lista de pagos dá baixa uma vez só; valor fora da faixa baixa pelo
 * valor da cobrança com aviso (D-a); cobrança cancelada paga no banco só gera aviso, uma vez (D-b); cobrança já paga à
 * mão gera aviso de possível pagamento em dobro; boleto de fora do INTEROS só conta; janela da lista e consulta um a um
 * do boleto mais antigo; lista que falha cai na consulta; prazo da rodada; evento que terminou em erro é refeito;
 * «Conferir pagamento no banco» (2b-2c-2b): baixa em nome de quem conferiu, o que o banco respondeu e D-a/D-b.
 * Cancelamento que respeita o boleto pago (2b-2c-2c): a cobrança não é cancelada; no contrato cancelado e no aditivo,
 * ela fica em aberto (com nota e aviso ao Financeiro) e a conciliação dá a baixa.
 * «Achei o boleto no banco» (2b-2c-2d): o boleto da emissão em dúvida, achado pelo nosso número e conferido, é ligado à
 * cobrança (e baixado na hora se já foi pago); o que não confere é recusado e a cobrança fica como estava.
 * Boleto a conferir (2b-2c-2d-2): «Conferir de novo» libera o boleto que passou (e dá a baixa do pago); «Baixar no
 * banco» tira o boleto da cobrança em aberto, que espera «Emitir no banco» (D-c), e tira a marca do boleto "a baixar"
 * da cobrança cancelada ou paga no meio da emissão.
 * Boleto baixado pelo banco (2b-2d-3): a conciliação consulta o boleto vencido (data-limite desconhecida ou passada) e,
 * baixado no banco, ele sai da cobrança em aberto (histórico, evento, selo); ainda em aberto, a data-limite fica
 * guardada; o pagamento atrasado do boleto que saiu ainda acha a cobrança; «Conferir pagamento» faz o mesmo na hora.
 * Marca do que já foi lido (settings/conciliacao_banco): fatias de até 10 dias, avanço só depois da fatia completa e
 * sem erro, motivo da falha guardado e mostrado no resumo da rotina, consulta um a um uma vez por dia, aviso das 24 h.
 *
 * Isolamento: provedor com nome próprio ("fakepay"), nossos números e registros com prefixo próprio, apagados no fim.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Billing, Client, Contract, Department, Notification, Settings, User } from "@/domain/types";
import type { CancelChargeResult, ChargeDetail, ChargeResult, FoundCharge, ProviderPaymentList } from "@/server/integrations/billing-provider";

const fake = vi.hoisted(() => ({
  connected: true,
  withList: true,
  list: null as null | ((range: { from: string; to: string }) => ProviderPaymentList),
  details: new Map<string, ChargeDetail>(),
  /** Consultas que o banco não responde. */
  silent: null as null | ((id: string) => boolean),
  blocker: null as string | null,
  consulted: [] as string[],
  ranges: [] as { from: string; to: string }[],
  cancels: new Map<string, CancelChargeResult>(),
  cancelled: [] as string[],
  withFind: true,
  found: new Map<string, FoundCharge>(),
  searched: [] as string[],
  /** Cobranças cuja consulta falha: recusa só daquele boleto, ou o banco inteiro fora do ar (`systemic`). */
  failing: new Set<string>(),
  systemic: false,
}));

vi.mock("@/server/integrations/billing-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/integrations/billing-provider")>();
  const base = {
    name: "fakepay",
    async createCharge(): Promise<never> {
      throw new Error("sem emissão neste teste");
    },
    async getChargeStatus() {
      return "pendente" as const;
    },
    async getChargeDetail(b: Billing): Promise<ChargeDetail> {
      fake.consulted.push(b.id);
      if (fake.silent?.(b.id)) throw new Error("o banco não respondeu a consulta");
      if (fake.failing.has(b.id)) throw fake.systemic ? Object.assign(new Error("Não foi possível falar com o Bradesco (ETIMEDOUT)"), { code: "rede" }) : new Error("o banco não respondeu a consulta");
      return fake.details.get(b.id) ?? { status: "pendente" };
    },
    blocker: async () => fake.blocker,
    async cancelCharge(b: Billing): Promise<CancelChargeResult> {
      fake.cancelled.push(b.id);
      return fake.cancels.get(b.id) ?? { ok: true, message: "boleto baixado no banco de mentira" };
    },
    async findCharge(_b: Billing, externalId: string): Promise<FoundCharge> {
      fake.searched.push(externalId);
      const found = fake.found.get(externalId);
      if (!found) throw new Error("O banco não achou boleto com este nosso número");
      return found;
    },
    async handleWebhook() {
      return { handled: false, billingIds: [], message: "" };
    },
  };
  const withList = {
    ...base,
    async listPayments(range: { from: string; to: string }): Promise<ProviderPaymentList> {
      fake.ranges.push(range);
      if (!fake.list) throw new Error("o banco não respondeu a lista");
      return fake.list(range);
    },
  };
  const current = () => (fake.withList ? withList : base);
  return {
    ...actual,
    billingProviderConnected: () => fake.connected,
    getBillingProvider: () => (!fake.connected ? actual.manualBillingProvider : fake.withFind ? current() : { ...current(), findCharge: undefined }),
  };
});

const { create, createIfAbsent, getById } = await import("@/server/db");
const { docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { addDaysKey } = await import("@/domain/readjustment");
const { NOT_YET_PAID_HINT, adoptBankBoletoAndCheck, checkBankPayment, recheckBankBoletoAndCheck, reconcileBankPayments, watchBankPayments, watchSummary } = await import("@/server/finance/bank-payments");
const { writeOffBankBoleto } = await import("@/server/finance/bank-emission");
const { EMISSION_IN_PROGRESS, bankEmissionState, emissionBlocker, writtenOffBoleto } = await import("@/domain/billing-emission");
const { cancelBilling, cancelContract, paymentEventDocId, registerPayment } = await import("@/server/finance/service");
const { rebuildFutureBillings } = await import("@/server/finance/amendments");
const { SYSTEM_ACTOR, dueIso, todayKey } = await import("@/server/finance/billing");
const { SWEEPS } = await import("@/server/automations/sweeps");

const RUN = `bp${Date.now().toString(36)}`;
const ACTOR_ID = `${RUN}_fin`;
const CLIENT_ID = `${RUN}_cli`;
const CONTRACT_ID = `${RUN}_ct`;
const TODAY = todayKey();
const day = (n: number) => addDaysKey(TODAY, n);
const CHARGES = { finePct: 2, interestMonthPct: 1 };
/** Nossos números desta execução (11 dígitos). */
const NOSSO_BASE = Number(String(Date.now()).slice(-8)) * 100;
const nosso = (n: number) => String(NOSSO_BASE + n).padStart(11, "0");

let seq = 0;
async function billing(patch: Partial<Billing> = {}, opts: { emittedDaysAgo?: number; dueInDays?: number } = {}): Promise<Billing> {
  seq += 1;
  const n = nosso(seq);
  const dueInDays = opts.dueInDays ?? 17;
  return create<Billing>(
    COLLECTIONS.billing,
    {
      clientId: CLIENT_ID,
      contractId: CONTRACT_ID,
      type: "mensalidade",
      competence: day(dueInDays).slice(0, 7),
      installment: seq,
      amount: 150,
      dueDate: dueIso(day(dueInDays)),
      status: "aberta",
      method: "boleto",
      provider: "fakepay",
      externalId: n,
      chargeStatus: "pendente",
      boleto: { nossoNumero: n, linhaDigitavel: `23793.38128 ${n}`, banco: "Bradesco", emitidoEm: dueIso(day(-(opts.emittedDaysAgo ?? 3))) },
      ...patch,
    } as never,
    `${RUN}_b${seq}`,
  );
}
const load = async (id: string) => (await getById<Billing>(COLLECTIONS.billing, id))!;
const paid = (b: Billing, amount?: number, paidAt = day(-1)) => ({ externalId: b.externalId!, externalPaymentId: b.externalId!, ...(amount !== undefined ? { paidAmount: amount } : {}), paidAt });
const listOf = (...payments: ReturnType<typeof paid>[]) => () => ({ payments, complete: true, charges: CHARGES });
const notes = async (billingId: string) =>
  ((await docdb.sql()`select data from interos.events where data->>'entityId' = ${billingId} and data->>'type' = 'note.added'`) as unknown as { data: { title: string; description: string; payload: Record<string, unknown> } }[]).map(
    (r) => ({ ...r.data, description: r.data.description.replace(/\s/g, " ") }),
  );
/** O que a conciliação guarda de uma rodada para a outra. */
const STATE_ID = "setting_conciliacao_banco";
const savedState = async () => (await getById<Settings>(COLLECTIONS.settings, STATE_ID))?.value;
const forgetState = async () => void (await docdb.sql()`delete from interos.settings where id = ${STATE_ID}`);
const paymentEvents = async (billingId: string) => (await docdb.sql()`select id, data from interos.payment_events where data->>'billingId' = ${billingId}`) as unknown as { id: string; data: { result?: string } }[];

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  await create<Client>(COLLECTIONS.clients, { legalName: `Pagante ${RUN} LTDA`, tradeName: `Pagante ${RUN}`, document: "35176948000187", status: "ativo", email: `${RUN}@pagante-teste.com.br`, mrr: 0, tags: [] } as never, CLIENT_ID);
  await create<Contract>(
    COLLECTIONS.contracts,
    { clientId: CLIENT_ID, number: `CT-${RUN}`, version: 1, status: "liberado", items: [], setupTotal: 0, monthlyTotal: 150, hardwareTotal: 0, billingDay: 10, recurrence: "mensal", termMonths: 12, signers: [], financialStatus: "aprovado", documentIds: [], createdBy: ACTOR_ID } as never,
    CONTRACT_ID,
  );
});

beforeEach(async () => {
  await forgetState();
  fake.connected = true;
  fake.withList = true;
  fake.list = listOf();
  fake.details.clear();
  fake.silent = null;
  fake.blocker = null;
  fake.consulted = [];
  fake.ranges = [];
  fake.cancels.clear();
  fake.cancelled = [];
  fake.withFind = true;
  fake.found.clear();
  fake.searched = [];
  fake.failing.clear();
  fake.systemic = false;
});

afterAll(async () => {
  const sql = docdb.sql();
  await forgetState();
  await sql`delete from interos.departments where id like ${`${RUN}%`}`;
  await sql`delete from interos.users where id like ${`${RUN}%`}`;
  await sql`delete from interos.notifications where data->>'entityId' like ${`${RUN}%`} or data->>'userId' like ${`${RUN}%`}`;
  await sql`delete from interos.payment_events where data->>'billingId' like ${`${RUN}%`}`;
  await sql`delete from interos.events where data->>'clientId' = ${CLIENT_ID}`;
  await sql`delete from interos.billing where data->>'clientId' = ${CLIENT_ID}`;
  await sql`delete from interos.contracts where data->>'clientId' = ${CLIENT_ID}`;
  await sql`delete from interos.clients where id = ${CLIENT_ID}`;
});

describe("baixa automática pela lista de pagos (2b-2c-2)", () => {
  it("sem provedor conectado: ignorada, nada é consultado", async () => {
    fake.connected = false;
    const r = await reconcileBankPayments(new Date());
    expect(r).toMatchObject({ skipped: true, reason: "provedor de cobrança não conectado", paid: 0 });
    expect(fake.ranges).toEqual([]);
  });

  it("dá baixa pelo valor pago da lista (origem conciliação, id do pagamento = nosso número); a rodada seguinte não repete", async () => {
    const b = await billing();
    fake.list = listOf(paid(b, 150));
    const r = await reconcileBankPayments(new Date());
    expect(r.range).toEqual({ from: day(-7), to: day(-1) });
    expect(r).toMatchObject({ skipped: false, listed: 1, incomplete: false, paid: 1, divergent: 0, unmatched: 0, errors: [] });
    expect(await load(b.id)).toMatchObject({ status: "paga", paidAmount: 150, paidAt: dueIso(day(-1)), paymentSource: "conciliacao", externalPaymentId: b.externalId, chargeStatus: "pago" });

    const again = await reconcileBankPayments(new Date());
    expect(again).toMatchObject({ paid: 0, alreadyProcessed: 1 });
    expect(await paymentEvents(b.id)).toHaveLength(1);
  });

  it("D-a: R$ 1,50 informados para um boleto de R$ 150,00 → baixa pelo valor da cobrança e aviso com os dois valores", async () => {
    const b = await billing();
    fake.list = listOf(paid(b, 1.5, TODAY));
    const r = await reconcileBankPayments(new Date());
    expect(r).toMatchObject({ paid: 1, divergent: 1 });
    expect(await load(b.id)).toMatchObject({ status: "paga", paidAmount: 150, paymentSource: "conciliacao" });
    const [note] = await notes(b.id);
    expect(note.title).toBe(`Valor pago diferente do boleto: Mensalidade ${b.installment} · CT-${RUN}`);
    expect(note.description).toContain("O banco informou R$ 1,50 pagos");
    expect(note.description).toContain("pelo boleto de R$ 150,00");
    expect(note.description).toContain("a cobrança foi baixada pelo valor da cobrança, R$ 150,00");
    expect(note.payload).toMatchObject({ bankPayment: "valor_divergente", reportedAmount: 1.5, registeredAmount: 150 });
  });

  it("com atraso, multa e juros dentro do que o boleto aceita: baixa pelo valor pago, sem aviso", async () => {
    const b = await billing({}, { dueInDays: -10 });
    // 150 + 2% (3,00) + 1% ao mês por 9 dias (0,45) = 153,45
    fake.list = listOf(paid(b, 153.45, day(-1)));
    const r = await reconcileBankPayments(new Date());
    expect(r).toMatchObject({ paid: 1, divergent: 0 });
    expect(await load(b.id)).toMatchObject({ status: "paga", paidAmount: 153.45 });
    expect(await notes(b.id)).toEqual([]);
  });

  it("D-b: cobrança cancelada paga no banco → continua cancelada, aviso ao Financeiro uma vez só", async () => {
    const b = await billing({ status: "cancelada", cancelledAt: dueIso(day(-2)), cancelReason: "teste" });
    fake.list = listOf(paid(b, 150));
    const r = await reconcileBankPayments(new Date());
    expect(r).toMatchObject({ paid: 0, cancelledPaid: 1 });
    expect(await load(b.id)).toMatchObject({ status: "cancelada" });
    expect((await load(b.id)).paidAt).toBeUndefined();
    let list = await notes(b.id);
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe(`Pagamento de cobrança cancelada: Mensalidade ${b.installment} · CT-${RUN}`);
    expect(list[0].description).toContain("A cobrança continua cancelada: decida se devolve o dinheiro ao cliente ou reativa a cobrança");

    await reconcileBankPayments(new Date());
    list = await notes(b.id);
    expect(list).toHaveLength(1);
  });

  it("cobrança já paga à mão: aviso de possível pagamento em dobro, uma vez só; o mesmo pagamento do banco não avisa", async () => {
    const b = await billing({ status: "paga", paidAt: dueIso(day(-3)), paidAmount: 150, paymentSource: "manual", method: "pix" });
    fake.list = listOf(paid(b, 150));
    const r = await reconcileBankPayments(new Date());
    expect(r).toMatchObject({ paid: 0, paidElsewhere: 1 });
    expect(await load(b.id)).toMatchObject({ status: "paga", paidAmount: 150, paymentSource: "manual" });
    let list = await notes(b.id);
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe(`Possível pagamento em dobro: Mensalidade ${b.installment} · CT-${RUN}`);
    expect(list[0].description).toContain("A cobrança já estava paga por registro manual (pix)");
    await reconcileBankPayments(new Date());
    list = await notes(b.id);
    expect(list).toHaveLength(1);

    const same = await billing({ status: "paga", paidAt: dueIso(day(-1)), paidAmount: 150, paymentSource: "conciliacao" });
    await docdb.sql()`update interos.billing set data = jsonb_set(data, '{externalPaymentId}', to_jsonb(data->>'externalId')) where id = ${same.id}`;
    fake.list = listOf(paid(same, 150));
    expect(await reconcileBankPayments(new Date())).toMatchObject({ alreadyProcessed: 1, paidElsewhere: 0 });
    expect(await notes(same.id)).toEqual([]);
  });

  it("boleto pago que não é de cobrança do INTEROS: só conta", async () => {
    fake.list = () => ({ payments: [{ externalId: nosso(9_999), externalPaymentId: nosso(9_999), paidAmount: 10, paidAt: day(-1) }], complete: false, charges: CHARGES });
    const r = await reconcileBankPayments(new Date());
    expect(r).toMatchObject({ listed: 1, unmatched: 1, paid: 0, incomplete: true });
  });

  it("janela: desde a emissão do boleto em aberto mais antigo; o emitido antes de 60 dias é consultado um a um", async () => {
    const recent = await billing({}, { emittedDaysAgo: 30 });
    const r = await reconcileBankPayments(new Date());
    expect(r.range).toEqual({ from: day(-30), to: day(-1) });
    expect(fake.consulted.filter((id) => id.startsWith(RUN))).toEqual([]);

    const old = await billing({}, { emittedDaysAgo: 90, dueInDays: -70 });
    fake.details.set(old.id, { status: "pago", externalPaymentId: old.externalId, paidAmount: 150, paidAt: day(-65), charges: CHARGES });
    const r2 = await reconcileBankPayments(new Date());
    expect(r2.range).toEqual({ from: day(-60), to: day(-1) });
    expect(fake.consulted.filter((id) => id.startsWith(RUN))).toEqual([old.id]);
    expect(await load(old.id)).toMatchObject({ status: "paga", paidAmount: 150, paidAt: dueIso(day(-65)), paymentSource: "conciliacao" });

    fake.list = listOf(paid(recent, 150));
    await reconcileBankPayments(new Date());
    expect(await load(recent.id)).toMatchObject({ status: "paga" });
  });

  it("lista que falha: consulta uma a uma todas as em aberto; o prazo da rodada deixa o resto para a próxima", async () => {
    const b = await billing();
    fake.list = null;
    const late = await reconcileBankPayments(new Date(), { deadline: Date.now() });
    expect(late.errors).toContain("lista de pagos: o banco não respondeu a lista");
    expect(late.leftForNextRun).toBeGreaterThanOrEqual(1);
    expect(fake.consulted).toEqual([]);

    fake.details.set(b.id, { status: "pago", externalPaymentId: b.externalId, paidAt: day(-1) });
    const r = await reconcileBankPayments(new Date());
    expect(fake.consulted).toContain(b.id);
    // Pago sem o valor na consulta: baixa pelo valor da cobrança.
    expect(await load(b.id)).toMatchObject({ status: "paga", paidAmount: 150, paidAt: dueIso(day(-1)) });
    expect(r.paid).toBeGreaterThanOrEqual(1);
  });

  it("provedor sem a lista: consulta uma a uma (como antes da 2b-2c-2)", async () => {
    fake.withList = false;
    const b = await billing();
    fake.details.set(b.id, { status: "pago", externalPaymentId: b.externalId, paidAmount: 150, paidAt: "2026-12-09T15:30:00.000Z" });
    const r = await reconcileBankPayments(new Date());
    expect(r.range).toBeUndefined();
    expect(fake.ranges).toEqual([]);
    expect(await load(b.id)).toMatchObject({ status: "paga", paidAmount: 150, paidAt: dueIso("2026-12-09") });
  });

  it("o pagamento cuja tentativa anterior terminou em erro é refeito (antes ficava 'já processado' para sempre)", async () => {
    const b = await billing();
    const eventId = `conc_${b.externalId}_${b.externalId}`;
    await createIfAbsent(COLLECTIONS.paymentEvents, paymentEventDocId("fakepay", eventId), {
      provider: "fakepay",
      eventId,
      source: "conciliacao",
      billingId: b.id,
      externalPaymentId: b.externalId,
      paidAmount: 150,
      paidAt: dueIso(day(-1)),
      receivedAt: new Date().toISOString(),
      result: "erro",
      message: "falha passageira",
    } as never);
    fake.list = listOf(paid(b, 150));
    const r = await reconcileBankPayments(new Date());
    expect(r).toMatchObject({ paid: 1, alreadyProcessed: 0 });
    expect(await load(b.id)).toMatchObject({ status: "paga", paidAmount: 150 });
    const [event] = await paymentEvents(b.id);
    expect(event.data.result).toBe("processado");
  });
});

describe("marca do que já foi lido, reserva um a um e aviso das 24 h", () => {
  const FIN = `${RUN}_gestor`;
  const ADMIN = `${RUN}_admin`;
  const RECENT = { from: day(-7), to: day(-1) };
  const mine = () => fake.consulted.filter((id) => id.startsWith(RUN));
  const setCheckedAt = (b: Billing, at: string) => docdb.sql()`update interos.billing set data = jsonb_set(data, '{boleto,checkedAt}', to_jsonb(${at}::text)) where id = ${b.id}`;
  const noticesOf = async (userId: string) => ((await docdb.sql()`select data from interos.notifications where data->>'userId' = ${userId}`) as unknown as { data: Notification }[]).map((r) => r.data);

  beforeAll(async () => {
    const user = (id: string, role: string, active = true) => create<User>(COLLECTIONS.users, { name: id, email: `${id}@teste.com.br`, role, departmentId: "financeiro", active } as never, id);
    await Promise.all([user(FIN, "gestor"), user(ADMIN, "admin"), user(`${RUN}_desligado`, "admin", false)]);
    await create<Department>(COLLECTIONS.departments, { key: "financeiro", name: "Financeiro", managerId: FIN, order: 1 }, `${RUN}_dep`);
  });

  beforeEach(async () => {
    // Só as cobranças de cada teste ficam em aberto.
    await docdb.sql()`update interos.billing set data = jsonb_set(data, '{status}', '"cancelada"') where data->>'provider' = 'fakepay' and data->>'status' in ('aberta', 'vencida')`;
  });

  it("lê em fatias de até 10 dias, desde o boleto em aberto mais antigo; a rodada seguinte só relê os últimos 7 dias", async () => {
    await billing({}, { emittedDaysAgo: 30 });
    expect(await reconcileBankPayments(new Date())).toMatchObject({ incomplete: false, checked: 0, errors: [] });
    expect(fake.ranges).toEqual([RECENT, { from: day(-17), to: day(-8) }, { from: day(-27), to: day(-18) }, { from: day(-30), to: day(-28) }]);
    // Lista vazia é resposta: a marca avança e nenhum boleto é consultado um a um.
    expect(await savedState()).toEqual({ provider: "fakepay", since: day(-30), until: day(-1), failingSince: null, lastError: null });
    expect(mine()).toEqual([]);

    fake.ranges = [];
    await reconcileBankPayments(new Date());
    expect(fake.ranges).toEqual([RECENT]);
    expect(await savedState()).toMatchObject({ since: day(-30), until: day(-1) });
  });

  it("dias sem rodar: continua de onde parou, sem deixar buraco; a marca de outro provedor não vale", async () => {
    await billing({}, { emittedDaysAgo: 40 });
    const save = (value: object) => create<Settings>(COLLECTIONS.settings, { key: "conciliacao_banco", value: { failingSince: null, lastError: null, ...value } }, STATE_ID);
    await save({ provider: "fakepay", since: day(-40), until: day(-15) });
    expect((await reconcileBankPayments(new Date())).range).toEqual({ from: day(-21), to: day(-1) });
    expect(fake.ranges).toEqual([{ from: day(-21), to: day(-12) }, { from: day(-11), to: day(-2) }, { from: day(-1), to: day(-1) }]);
    expect(await savedState()).toMatchObject({ since: day(-40), until: day(-1) });

    await forgetState();
    await save({ provider: "outro-banco", since: day(-40), until: day(-1) });
    expect((await reconcileBankPayments(new Date())).range).toEqual({ from: day(-40), to: day(-1) });
    expect(await savedState()).toMatchObject({ provider: "fakepay", since: day(-40) });
  });

  it("uma fatia falha: o que veio antes vale e a marca para ali; a rodada seguinte continua do que faltou", async () => {
    const b = await billing({}, { emittedDaysAgo: 30 });
    fake.list = (range) => {
      if (range.from === day(-17)) throw new Error("tempo esgotado no banco");
      return { payments: range.to === day(-1) ? [paid(b, 150)] : [], complete: true, charges: CHARGES };
    };
    await billing({}, { emittedDaysAgo: 30 });
    expect(await reconcileBankPayments(new Date())).toMatchObject({ paid: 1, incomplete: true, listError: "tempo esgotado no banco" });
    expect(await savedState()).toMatchObject({ since: day(-7), until: day(-1), lastError: "tempo esgotado no banco" });

    fake.list = listOf();
    fake.ranges = [];
    expect(await reconcileBankPayments(new Date())).toMatchObject({ incomplete: false, errors: [] });
    expect(fake.ranges[1]).toEqual({ from: day(-17), to: day(-8) });
    expect(await savedState()).toMatchObject({ since: day(-30), until: day(-1), failingSince: null, lastError: null });
  });

  it("fatia que o banco não entrega inteira volta dividida ao meio, sem repetir o que já veio; um dia só incompleto é erro", async () => {
    const b = await billing();
    fake.list = (range) => ({ payments: range.to === day(-1) ? [paid(b, 150)] : [], complete: range.from !== RECENT.from || range.to !== RECENT.to, charges: CHARGES });
    expect(await reconcileBankPayments(new Date())).toMatchObject({ listed: 1, paid: 1, incomplete: false, errors: [] });
    expect(fake.ranges).toEqual([RECENT, { from: day(-7), to: day(-4) }, { from: day(-3), to: day(-1) }]);
    expect(await savedState()).toMatchObject({ since: day(-7), until: day(-1) });

    await forgetState();
    fake.list = () => ({ payments: [], complete: false, charges: CHARGES });
    expect((await reconcileBankPayments(new Date())).listError).toBe(`o dia ${day(-7).split("-").reverse().join("/")} tem mais pagamentos do que a lista do banco entrega`);
    expect(await savedState()).toMatchObject({ since: null, until: null });
  });

  it("a baixa que falha segura a marca: a rodada seguinte relê e dá a baixa", async () => {
    const b = await billing({ amount: 0 }); // valor zero: a baixa recusa
    fake.list = listOf(paid(b));
    const r = await reconcileBankPayments(new Date());
    expect(r).toMatchObject({ paid: 0, incomplete: false });
    expect(r.errors).toEqual([expect.stringContaining(b.id)]);
    expect(await savedState()).toMatchObject({ since: null, until: null, lastError: expect.stringMatching(/^um pagamento informado pelo banco não pôde ser baixado/) });

    await docdb.sql()`update interos.billing set data = jsonb_set(data, '{amount}', '150') where id = ${b.id}`;
    expect(await reconcileBankPayments(new Date())).toMatchObject({ paid: 1, errors: [] });
    expect(await savedState()).toMatchObject({ since: day(-7), until: day(-1), failingSince: null });
  });

  it("lista que falha: o motivo aparece no resumo da rotina; consulta um a um, há mais tempo sem conferir primeiro, uma vez por dia", async () => {
    const yesterday = await billing();
    const never = await billing();
    const older = await billing();
    await setCheckedAt(yesterday, `${day(-1)}T15:00:00.000Z`);
    await setCheckedAt(older, `${day(-3)}T15:00:00.000Z`);
    fake.list = null;
    const now = new Date();
    const { summary } = await SWEEPS.conciliacao_bancaria(now, {});
    expect(summary).toContain("lista do banco falhou: o banco não respondeu a lista");
    expect(mine()).toEqual([never.id, older.id, yesterday.id]);
    expect((await load(never.id)).boleto?.checkedAt).toBe(now.toISOString());
    expect((await load(never.id)).updatedAt).toBe(never.updatedAt); // conferir não mexe na data da cobrança
    expect(await savedState()).toMatchObject({ failingSince: now.toISOString(), lastError: "o banco não respondeu a lista" });

    // Na mesma data, só o que ainda não foi conferido.
    fake.consulted = [];
    const later = await billing();
    await reconcileBankPayments(new Date());
    expect(mine()).toEqual([later.id]);

    fake.list = listOf();
    await reconcileBankPayments(new Date());
    expect(await savedState()).toMatchObject({ failingSince: null, lastError: null });
  });

  it("banco fora do ar: desiste depois de 8 consultas sem resposta e tenta todas de novo na rodada seguinte; um boleto mudo sozinho espera até amanhã", async () => {
    const all: Billing[] = [];
    for (let i = 0; i < 12; i++) all.push(await billing());
    fake.list = null;
    fake.silent = () => true;
    expect(await reconcileBankPayments(new Date())).toMatchObject({ checked: 8, leftForNextRun: 4 });
    expect((await load(all[0].id)).boleto?.checkedAt).toBeUndefined();

    fake.consulted = [];
    fake.silent = (id) => id === all[0].id;
    expect(await reconcileBankPayments(new Date())).toMatchObject({ checked: 12, leftForNextRun: 0 });
    expect(mine()[0]).toBe(all[0].id);
    expect((await load(all[0].id)).boleto?.checkedAt).toBeDefined();
    fake.consulted = [];
    await reconcileBankPayments(new Date());
    expect(mine()).toEqual([]);
  });

  it("falha há menos de 24 h não avisa; com 24 h, um aviso ao gestor do Financeiro e aos administradores, uma vez por falha", async () => {
    await billing();
    fake.list = null;
    const at = (hours: number) => new Date(Date.now() + hours * 3_600_000);
    await reconcileBankPayments(at(0));
    await reconcileBankPayments(at(23));
    expect([...(await noticesOf(FIN)), ...(await noticesOf(ADMIN))]).toEqual([]);

    await reconcileBankPayments(at(25));
    await reconcileBankPayments(at(26));
    for (const id of [FIN, ADMIN]) {
      const [notice, ...others] = await noticesOf(id);
      expect(others).toEqual([]);
      expect(notice).toMatchObject({ kind: "critica", title: "A baixa automática dos boletos falha há mais de 24 horas", href: "/financeiro/cobrancas" });
      expect(notice.body).toContain("Motivo: o banco não respondeu a lista. Enquanto isso, o INTEROS consulta os boletos em aberto um a um");
    }
    expect(await noticesOf(`${RUN}_desligado`)).toEqual([]);

    // Voltou e falhou de novo: é outra falha. Sem poder falar com o banco (certificado), o aviso diz que nada é conferido.
    fake.list = listOf();
    await reconcileBankPayments(at(27));
    fake.blocker = "Falta o certificado de produção";
    expect(await reconcileBankPayments(at(30))).toMatchObject({ skipped: true, reason: "Falta o certificado de produção" });
    await reconcileBankPayments(at(55));
    const bodies = (await noticesOf(FIN)).map((n) => n.body);
    expect(bodies).toHaveLength(2);
    expect(bodies.some((body) => body?.includes("Motivo: Falta o certificado de produção. Enquanto isso, nenhum pagamento é conferido"))).toBe(true);
  });
});

describe("«Conferir pagamento no banco» (2b-2c-2b)", () => {
  const USER = { id: `${RUN}_user`, name: "Fulana do Financeiro" };
  const br = (key: string) => key.split("-").reverse().join("/");
  const plain = <T extends { message: string }>(r: T) => ({ ...r, message: r.message.replace(/\s/g, " ") });
  const eventsOf = async (billingId: string, type: string) =>
    ((await docdb.sql()`select data from interos.events where data->>'entityId' = ${billingId} and data->>'type' = ${type}`) as unknown as { data: Record<string, unknown> }[]).map((r) => r.data);

  it("sem o banco conectado, ou cobrança sem boleto emitido pelo INTEROS: recusa e diz o caminho", async () => {
    const b = await billing();
    fake.connected = false;
    await expect(checkBankPayment(b.id, USER)).rejects.toThrow("O banco não está conectado ao INTEROS: confira o pagamento no Net Empresa");
    fake.connected = true;
    const manual = await billing({ provider: "manual", externalId: undefined });
    await expect(checkBankPayment(manual.id, USER)).rejects.toThrow("Esta cobrança não tem boleto emitido pelo INTEROS no banco");
    expect(fake.consulted).toEqual([]);
  });

  it("pago: dá a baixa em nome de quem conferiu; conferir de novo e a varredura seguinte não repetem a baixa", async () => {
    const b = await billing();
    fake.details.set(b.id, { status: "pago", providerStatus: "PAGO", externalPaymentId: b.externalId, paidAmount: 150, paidAt: day(-1), charges: CHARGES });
    expect(plain(await checkBankPayment(b.id, USER))).toEqual({ kind: "baixada", message: `Pagamento confirmado pelo banco: R$ 150,00 em ${br(day(-1))}. A cobrança foi baixada.`, providerStatus: "PAGO" });
    expect(await load(b.id)).toMatchObject({ status: "paga", paidAmount: 150, paidAt: dueIso(day(-1)), paymentSource: "conciliacao", externalPaymentId: b.externalId });
    expect(await eventsOf(b.id, "payment.approved")).toEqual([expect.objectContaining({ actorId: USER.id, actorName: USER.name })]);

    expect(await checkBankPayment(b.id, USER)).toMatchObject({ kind: "ja_processada", message: "O banco confirma o pagamento, que já estava registrado no INTEROS." });
    fake.list = listOf(paid(b, 150));
    expect(await reconcileBankPayments(new Date())).toMatchObject({ paid: 0, alreadyProcessed: 1 });
    expect(await paymentEvents(b.id)).toHaveLength(1);
  });

  it("pago com valor fora da faixa (D-a): baixa pelo valor da cobrança, com aviso, e o resultado pede conferência", async () => {
    const b = await billing();
    fake.details.set(b.id, { status: "pago", providerStatus: "PAGO", externalPaymentId: b.externalId, paidAmount: 1.5, paidAt: day(-1), charges: CHARGES });
    expect(plain(await checkBankPayment(b.id, USER))).toEqual({
      kind: "baixada",
      divergent: true,
      message: "O banco confirma o pagamento, mas informou R$ 1,50, fora da faixa que o boleto aceita. A cobrança foi baixada pelo valor da cobrança, R$ 150,00, e o Financeiro foi avisado para conferir no Net Empresa.",
      providerStatus: "PAGO",
    });
    expect(await load(b.id)).toMatchObject({ status: "paga", paidAmount: 150 });
    expect((await notes(b.id)).map((n) => n.title)).toEqual([`Valor pago diferente do boleto: Mensalidade ${b.installment} · CT-${RUN}`]);
  });

  it("sem pagamento: diz o que o banco respondeu e não muda a cobrança (boleto baixado no banco: 2b-2d-3, no fim do arquivo)", async () => {
    const b = await billing();
    fake.details.set(b.id, { status: "pendente", providerStatus: "A VENCER / VENCIDO" });
    expect(await checkBankPayment(b.id, USER)).toEqual({
      kind: "nao_pago",
      message: `O banco ainda não confirma o pagamento deste boleto (situação no banco: A VENCER / VENCIDO). ${NOT_YET_PAID_HINT}`,
      providerStatus: "A VENCER / VENCIDO",
    });
    fake.details.set(b.id, { status: "desconhecido", providerStatus: "PROTESTADO" });
    expect(await checkBankPayment(b.id, USER)).toMatchObject({ kind: "verificar", message: "O banco informou uma situação que o INTEROS não sabe ler (situação no banco: PROTESTADO): confira o boleto no Net Empresa." });
    expect(await load(b.id)).toMatchObject({ status: "aberta", chargeStatus: "pendente", externalId: b.externalId });
    expect(await paymentEvents(b.id)).toEqual([]);
    expect(fake.consulted.filter((id) => id === b.id)).toHaveLength(2);
  });

  it("cobrança cancelada que o banco diz paga (D-b): continua cancelada; o aviso sai uma vez", async () => {
    const b = await billing({ status: "cancelada", cancelledAt: dueIso(day(-2)), cancelReason: "teste" });
    fake.details.set(b.id, { status: "pago", providerStatus: "PAGO", externalPaymentId: b.externalId, paidAmount: 150, paidAt: day(-1) });
    const first = await checkBankPayment(b.id, USER);
    expect(first.kind).toBe("cancelada");
    expect(first.message).toContain("ela continua cancelada e o Financeiro foi avisado para decidir");
    expect((await checkBankPayment(b.id, USER)).message).toContain("o Financeiro já tinha sido avisado");
    expect(await load(b.id)).toMatchObject({ status: "cancelada" });
    expect(await notes(b.id)).toHaveLength(1);
  });
});

describe("cancelamento que respeita o boleto pago (2b-2c-2c)", () => {
  const FIN = { id: `${RUN}_fin2`, name: "Beltrana do Financeiro" };
  const OWNER = `${RUN}_owner`;
  const plain = (text: string) => text.replace(/\s/g, " ");
  const eventsOf = async (entityId: string, type: string) =>
    ((await docdb.sql()`select data from interos.events where data->>'entityId' = ${entityId} and data->>'type' = ${type}`) as unknown as { data: { title: string; description: string; payload: Record<string, unknown> } }[]).map((r) => ({
      ...r.data,
      description: plain(r.data.description),
    }));
  const ownerNotices = async (billingId: string) =>
    ((await docdb.sql()`select data from interos.notifications where data->>'entityId' = ${billingId} and data->>'userId' = ${OWNER}`) as unknown as { data: { title: string; body: string } }[]).map((r) => ({
      title: r.data.title,
      body: plain(r.data.body),
    }));
  const paidAtBank = (b: Billing): CancelChargeResult => ({ ok: false, alreadyPaid: true, message: `o cliente já pagou este boleto no Bradesco (R$ 150,00 em 09/12/2026), nosso número ${b.externalId}` });
  const KEPT_TAIL = "A cobrança não foi cancelada: a baixa sai pela conciliação automática ou por «Conferir pagamento no banco».";

  let ctSeq = 0;
  async function ownContract(patch: Partial<Contract> = {}): Promise<Contract> {
    ctSeq += 1;
    return create<Contract>(
      COLLECTIONS.contracts,
      { clientId: CLIENT_ID, number: `CT-${RUN}-${ctSeq}`, version: 1, status: "aguardando_pagamento", items: [], setupTotal: 0, monthlyTotal: 150, hardwareTotal: 0, billingDay: 10, recurrence: "mensal", termMonths: 12, signers: [], financialStatus: "aprovado", documentIds: [], createdBy: ACTOR_ID, ownerId: OWNER, paymentMethod: "boleto", ...patch } as never,
      `${RUN}_cx${ctSeq}`,
    );
  }

  it("cobrança com o boleto já pago (ou com pagamento em processamento) no banco: não cancela e diz o caminho", async () => {
    const b = await billing();
    fake.cancels.set(b.id, paidAtBank(b));
    await expect(cancelBilling(b.id, "Cliente pediu o cancelamento", FIN)).rejects.toThrow(
      `A cobrança não foi cancelada: o cliente já pagou este boleto no Bradesco (R$ 150,00 em 09/12/2026), nosso número ${b.externalId}. Use «Conferir pagamento no banco» para dar a baixa.`,
    );
    fake.cancels.set(b.id, { ok: false, alreadyPaid: true, message: `o boleto tem pagamento em processamento no Bradesco (COM PAGAMENTO VINCULADO), nosso número ${b.externalId}` });
    await expect(cancelBilling(b.id, "Cliente pediu o cancelamento", FIN)).rejects.toThrow(
      `A cobrança não foi cancelada: o boleto tem pagamento em processamento no Bradesco (COM PAGAMENTO VINCULADO), nosso número ${b.externalId}. Use «Conferir pagamento no banco» para dar a baixa.`,
    );
    expect(await load(b.id)).toMatchObject({ status: "aberta", chargeStatus: "pendente" });
    expect(await eventsOf(b.id, "billing.cancelled")).toEqual([]);
  });

  it("baixa no banco aceita, ou que falha sem o boleto pago: a cobrança é cancelada, com a nota do banco (como antes)", async () => {
    const ok = await billing();
    await cancelBilling(ok.id, "Cliente pediu o cancelamento", FIN);
    expect(await load(ok.id)).toMatchObject({ status: "cancelada", chargeStatus: "cancelado", cancelReason: "Cliente pediu o cancelamento", cancelledBy: FIN.id });
    expect((await eventsOf(ok.id, "billing.cancelled")).map((e) => e.description)).toEqual(["Cliente pediu o cancelamento · cancelada também no provedor (boleto baixado no banco de mentira)"]);

    const failed = await billing();
    fake.cancels.set(failed.id, { ok: false, message: `O Bradesco recusou (400). Confira no Net Empresa o boleto de nosso número ${failed.externalId}.` });
    await cancelBilling(failed.id, "Cliente pediu o cancelamento", FIN);
    expect(await load(failed.id)).toMatchObject({ status: "cancelada" });
    expect((await eventsOf(failed.id, "billing.cancelled")).map((e) => e.description)).toEqual([
      `Cliente pediu o cancelamento · falha ao cancelar no provedor: O Bradesco recusou (400). Confira no Net Empresa o boleto de nosso número ${failed.externalId}. — cancele manualmente no provedor`,
    ]);
  });

  it("contrato cancelado: a de boleto já pago fica em aberto (nota e aviso), as outras são canceladas; a conciliação dá a baixa e o contrato continua cancelado", async () => {
    const ct = await ownContract();
    const keep = await billing({ contractId: ct.id });
    const drop = await billing({ contractId: ct.id });
    const manual = await billing({ contractId: ct.id, provider: "manual", externalId: undefined });
    fake.cancels.set(keep.id, paidAtBank(keep));
    const r = await cancelContract({ contractId: ct.id, reason: "Cliente desistiu da compra" }, FIN);
    expect(r.keptPaidBillingIds).toEqual([keep.id]);
    expect([...r.cancelledBillingIds].sort()).toEqual([drop.id, manual.id].sort());
    // A cobrança sem boleto emitido pelo INTEROS não vai ao banco.
    expect([...fake.cancelled].sort()).toEqual([keep.id, drop.id].sort());
    expect(await load(keep.id)).toMatchObject({ status: "aberta", chargeStatus: "pendente" });
    expect(await load(drop.id)).toMatchObject({ status: "cancelada", chargeStatus: "cancelado" });
    expect(await load(manual.id)).toMatchObject({ status: "cancelada" });

    const message = `O contrato ${ct.number} foi cancelado, mas o banco diz que o cliente já pagou este boleto no Bradesco (R$ 150,00 em 09/12/2026), nosso número ${keep.externalId}. ${KEPT_TAIL} Confira se o valor deve ser devolvido ao cliente.`;
    expect((await eventsOf(keep.id, "note.added")).map((n) => [n.title, n.description])).toEqual([[`Cobrança mantida, boleto pago no banco: Mensalidade ${keep.installment} · ${ct.number}`, message]]);
    expect(await ownerNotices(keep.id)).toEqual([{ title: `Boleto pago, cobrança mantida: Mensalidade ${keep.installment} · ${ct.number}`, body: message }]);
    const [cancelled] = await eventsOf(ct.id, "contract.cancelled");
    expect(cancelled.description).toBe("Cliente desistiu da compra · 2 cobrança(s) em aberto cancelada(s) (R$ 300,00) · 1 cobrança(s) com o boleto já pago no banco ficaram em aberto para a baixa");
    expect(cancelled.payload).toMatchObject({ keptPaidBillingIds: [keep.id] });
    const [providerNote] = await eventsOf(ct.id, "note.added");
    expect(providerNote.description).toContain(`Mensalidade ${keep.installment}: não cancelada, o cliente já pagou este boleto no Bradesco`);
    expect(providerNote.description).toContain(`Mensalidade ${drop.installment}: cancelada também no provedor (boleto baixado no banco de mentira)`);

    fake.list = listOf(paid(keep, 150));
    expect(await reconcileBankPayments(new Date())).toMatchObject({ paid: 1, errors: [] });
    expect(await load(keep.id)).toMatchObject({ status: "paga", paidAmount: 150, paymentSource: "conciliacao" });
    expect((await getById<Contract>(COLLECTIONS.contracts, ct.id))?.status).toBe("cancelado");
  });

  it("aditivo: a mensalidade de boleto já pago (pagamento adiantado) fica com o valor antigo, com nota e aviso; as outras são refeitas", async () => {
    const previous = await ownContract({ status: "liberado" });
    const next = { ...previous, version: 2, monthlyTotal: 200 };
    const keep = await billing({ contractId: previous.id }, { dueInDays: 17 });
    const redo = await billing({ contractId: previous.id }, { dueInDays: 47 });
    fake.cancels.set(keep.id, paidAtBank(keep));
    const amendment = { id: `${RUN}_adt`, number: `AD-${RUN}`, contractId: previous.id, effectiveFrom: TODAY, reason: "Plano maior" } as never;
    const r = await rebuildFutureBillings(next, previous, amendment, FIN);
    expect(r.keptPaid).toEqual([keep.id]);
    expect(r.cancelled).toEqual([redo.id]);
    expect(r.created).toHaveLength(1);
    expect(await load(keep.id)).toMatchObject({ status: "aberta", amount: 150 });
    expect(await load(redo.id)).toMatchObject({ status: "cancelada" });
    expect(await load(r.created[0])).toMatchObject({ status: "aberta", amount: 200, installment: redo.installment, dueDate: redo.dueDate, chargeStatus: "emissao_agendada" });

    const message = `O aditivo AD-${RUN} refez as mensalidades a partir de ${TODAY.slice(0, 7)}, mas o banco diz que o cliente já pagou este boleto no Bradesco (R$ 150,00 em 09/12/2026), nosso número ${keep.externalId}. ${KEPT_TAIL} A parcela fica com o valor antigo (R$ 150,00; o novo é R$ 200,00): combine a diferença com o cliente.`;
    expect((await eventsOf(keep.id, "note.added")).map((n) => n.description)).toEqual([message]);
    expect(await ownerNotices(keep.id)).toEqual([{ title: `Boleto pago, cobrança mantida: Mensalidade ${keep.installment} · ${previous.number}`, body: message }]);
    const [rebuilt] = await eventsOf(previous.id, "billing.created");
    expect(rebuilt.description).toContain("1 mensalidade(s) com o boleto já pago no banco mantida(s) com o valor antigo");
    expect(rebuilt.payload).toMatchObject({ cancelledBillingIds: [redo.id], keptPaidBillingIds: [keep.id] });

    // A conciliação dá a baixa da mantida pelo valor pago no banco.
    fake.list = listOf(paid(keep, 150));
    expect(await reconcileBankPayments(new Date())).toMatchObject({ paid: 1, errors: [] });
    expect(await load(keep.id)).toMatchObject({ status: "paga", paidAmount: 150 });
  });
});

describe("«Achei o boleto no banco» (2b-2c-2d)", () => {
  const USER = { id: `${RUN}_user3`, name: "Sicrana do Financeiro" };
  const UNCERTAIN_AT = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const NO_PIX = "A consulta do banco não trouxe o Pix copia e cola deste boleto: ele vale pelo código de barras.";
  const br = (key: string) => key.split("-").reverse().join("/");
  const plain = <T extends { message: string }>(r: T) => ({ ...r, message: r.message.replace(/\s/g, " ") });
  const linked = (n: string) => `Boleto ligado à cobrança: nosso número ${n}, conferido no banco (seu número, valor, vencimento e conta).`;
  const eventsOf = async (billingId: string, type: string) =>
    ((await docdb.sql()`select data from interos.events where data->>'entityId' = ${billingId} and data->>'type' = ${type}`) as unknown as { data: Record<string, unknown> }[]).map((r) => r.data);

  /** Cobrança cuja emissão ficou em dúvida: sem boleto, travada até alguém conferir no Net Empresa. */
  const doubtful = (patch: Partial<Billing> = {}, opts: { dueInDays?: number } = {}) =>
    billing(
      {
        provider: undefined,
        externalId: undefined,
        boleto: undefined,
        chargeStatus: "emissao_agendada",
        emissionUncertain: true,
        emissionUncertainAt: UNCERTAIN_AT,
        emissionError: "Sem resposta do banco. Não dá para saber se o boleto foi registrado: confira no Net Empresa pelo seu número.",
        ...patch,
      },
      opts,
    );

  let atBankSeq = 0;
  /** Boleto que o banco de mentira acha pelo nosso número: conferido (sem problemas) ou não. Devolve o nosso número. */
  function atBank(detail: ChargeDetail = { status: "pendente", providerStatus: "A VENCER / VENCIDO" }, problems: string[] = [], extra: Partial<ChargeResult> = {}): string {
    atBankSeq += 1;
    const n = nosso(5000 + atBankSeq);
    const charge: ChargeResult =
      problems.length > 0
        ? { provider: "fakepay", externalId: n, status: "desconhecido" }
        : { provider: "fakepay", externalId: n, status: "pendente", boleto: { linhaDigitavel: `23793.38128 ${n}`, nossoNumero: n, codigoBarras: `2379${n}`, banco: "Bradesco", emitidoEm: new Date().toISOString() }, pix: { copiaECola: `000201${n}` }, ...extra };
    fake.found.set(n, { charge, detail: detail.status === "pago" ? { externalPaymentId: n, ...detail } : detail, problems });
    return n;
  }

  it("liga o boleto conferido: dados do banco, fim da dúvida, evento em nome de quem informou; a conciliação passa a dar a baixa dele", async () => {
    const b = await doubtful();
    const n = atBank();
    expect(plain(await adoptBankBoletoAndCheck(b.id, n, USER))).toEqual({ kind: "ligado", message: `${linked(n)} A dúvida da emissão acabou. Situação no banco: A VENCER / VENCIDO.`, warnings: [] });
    expect(fake.searched).toEqual([n]);
    const after = await load(b.id);
    // A emissão é a da tentativa que ficou em dúvida (foi ali que o banco registrou o boleto).
    expect(after).toMatchObject({ status: "aberta", provider: "fakepay", externalId: n, chargeStatus: "pendente", boleto: { nossoNumero: n, linhaDigitavel: `23793.38128 ${n}`, banco: "Bradesco", emitidoEm: UNCERTAIN_AT }, pix: { copiaECola: `000201${n}` } });
    for (const k of ["emissionUncertain", "emissionUncertainAt", "emissionError", "emissionClaimedAt", "emissionProblems"] as const) expect(after[k]).toBeUndefined();
    expect(await eventsOf(b.id, "billing.updated")).toEqual([
      expect.objectContaining({ actorId: USER.id, title: `Boleto achado no banco ligado à cobrança: Mensalidade ${b.installment} do contrato CT-${RUN}`, payload: expect.objectContaining({ emission: "ligado", provider: "fakepay", externalId: n }) }),
    ]);
    // Daqui em diante a conciliação automática cuida dele (o boleto registrado à mão, com «Registrar boleto», não).
    fake.list = listOf(paid(after, 150));
    await reconcileBankPayments(new Date());
    expect(await load(b.id)).toMatchObject({ status: "paga", paidAmount: 150, paymentSource: "conciliacao", chargeStatus: "pago" });
  });

  it("boleto já pago no banco: liga e dá a baixa na hora, em nome de quem informou (D-a vale); a conciliação não repete", async () => {
    const b = await doubtful();
    const n = atBank({ status: "pago", providerStatus: "PAGO", paidAmount: 150, paidAt: day(-1), charges: CHARGES });
    expect(plain(await adoptBankBoletoAndCheck(b.id, n, USER))).toEqual({ kind: "baixada", message: `${linked(n)} Pagamento confirmado pelo banco: R$ 150,00 em ${br(day(-1))}. A cobrança foi baixada.`, warnings: [] });
    const after = await load(b.id);
    expect(after).toMatchObject({ status: "paga", paidAmount: 150, paidAt: dueIso(day(-1)), paymentSource: "conciliacao", externalPaymentId: n, externalId: n, chargeStatus: "pago" });
    expect(await eventsOf(b.id, "payment.approved")).toEqual([expect.objectContaining({ actorId: USER.id, actorName: USER.name })]);
    fake.list = listOf(paid(after, 150));
    await reconcileBankPayments(new Date());
    expect(await paymentEvents(b.id)).toHaveLength(1);

    const odd = await doubtful();
    const nOdd = atBank({ status: "pago", providerStatus: "PAGO", paidAmount: 1.5, paidAt: day(-1), charges: CHARGES });
    expect(await adoptBankBoletoAndCheck(odd.id, nOdd, USER)).toMatchObject({ kind: "baixada", divergent: true });
    expect(await load(odd.id)).toMatchObject({ status: "paga", paidAmount: 150 });
  });

  it("vencida, com a reserva velha no lugar da marca de dúvida, e sem o Pix na consulta: fica 'vencido', com o aviso", async () => {
    const claimedAt = new Date(Date.now() - 86_400_000).toISOString();
    const b = await doubtful({ status: "vencida", emissionUncertain: undefined, emissionUncertainAt: undefined, emissionError: undefined, emissionClaimedAt: claimedAt }, { dueInDays: -3 });
    const n = atBank(undefined, [], { pix: undefined, warnings: [NO_PIX] });
    expect(await adoptBankBoletoAndCheck(b.id, n, USER)).toMatchObject({ kind: "ligado", warnings: [NO_PIX] });
    const after = await load(b.id);
    expect(after).toMatchObject({ status: "vencida", chargeStatus: "vencido", externalId: n, boleto: { emitidoEm: claimedAt }, emissionWarnings: [NO_PIX] });
    expect(after.pix).toBeUndefined();
    expect(after.emissionClaimedAt).toBeUndefined();
  });

  it("não confere, ou o banco não acha: recusa com o motivo e a cobrança continua em dúvida, sem boleto", async () => {
    const b = await doubtful();
    const n = atBank(undefined, ["O seu número do boleto (CT-9-M9) não é o desta cobrança (CT-1-M1)"]);
    await expect(adoptBankBoletoAndCheck(b.id, n, USER)).rejects.toThrow("O boleto não foi ligado à cobrança: O seu número do boleto (CT-9-M9) não é o desta cobrança (CT-1-M1).");
    await expect(adoptBankBoletoAndCheck(b.id, nosso(9999), USER)).rejects.toThrow("O banco não achou boleto com este nosso número");
    // Baixado no banco: não serve mais — o caminho é emitir outro.
    const gone = atBank({ status: "cancelado", providerStatus: "BAIXADO" }, ["O boleto está baixado no banco (BAIXADO) e não recebe mais pagamento"]);
    await expect(adoptBankBoletoAndCheck(b.id, gone, USER)).rejects.toThrow(
      "O boleto não foi ligado à cobrança: O boleto está baixado no banco (BAIXADO) e não recebe mais pagamento. Para emitir outro, use «Liberar nova emissão».",
    );
    const after = await load(b.id);
    expect(after).toMatchObject({ status: "aberta", emissionUncertain: true, chargeStatus: "emissao_agendada" });
    expect(after.externalId).toBeUndefined();
    expect(after.boleto).toBeUndefined();
    expect(await eventsOf(b.id, "billing.updated")).toEqual([]);
  });

  it("nosso número já ligado a outra cobrança: recusa (a baixa pelo banco não saberia qual cobrança pagar)", async () => {
    const other = await billing();
    const b = await doubtful();
    const n = other.externalId!;
    fake.found.set(n, { charge: { provider: "fakepay", externalId: n, status: "pendente", boleto: { nossoNumero: n, linhaDigitavel: `23793.38128 ${n}` } }, detail: { status: "pendente" }, problems: [] });
    await expect(adoptBankBoletoAndCheck(b.id, n, USER)).rejects.toThrow(`Este boleto (nosso número ${n}) já está ligado a outra cobrança (Mensalidade ${other.installment}): confira o nosso número no Net Empresa`);
    expect(await load(b.id)).toMatchObject({ emissionUncertain: true });
  });

  it("só a cobrança em dúvida, em aberto e sem boleto; sem o banco conectado, ou sem a procura no provedor, recusa sem ir ao banco", async () => {
    const n = atBank();
    const notInDoubt = await billing({ provider: undefined, externalId: undefined, boleto: undefined, chargeStatus: "emissao_agendada" });
    await expect(adoptBankBoletoAndCheck(notInDoubt.id, n, USER)).rejects.toThrow("Esta cobrança não está com a emissão em dúvida");
    const withBoleto = await billing({ emissionUncertain: true });
    await expect(adoptBankBoletoAndCheck(withBoleto.id, n, USER)).rejects.toThrow("Esta cobrança já tem boleto");
    const cancelled = await doubtful({ status: "cancelada", cancelledAt: dueIso(day(-1)), cancelReason: "teste" });
    await expect(adoptBankBoletoAndCheck(cancelled.id, n, USER)).rejects.toThrow("Só a cobrança em aberto recebe o boleto achado no banco");
    const emitting = await doubtful({ emissionUncertain: undefined, emissionClaimedAt: new Date().toISOString() });
    await expect(adoptBankBoletoAndCheck(emitting.id, n, USER)).rejects.toThrow(EMISSION_IN_PROGRESS);
    const b = await doubtful();
    fake.withFind = false;
    await expect(adoptBankBoletoAndCheck(b.id, n, USER)).rejects.toThrow("O provedor de cobrança não procura boleto pelo nosso número");
    fake.connected = false;
    await expect(adoptBankBoletoAndCheck(b.id, n, USER)).rejects.toThrow("O banco não está conectado ao INTEROS");
    expect(fake.searched).toEqual([]);
    expect((await load(b.id)).emissionUncertain).toBe(true);
  });

  it("a baixa do boleto já pago falha: o boleto continua ligado e a mensagem diz o caminho", async () => {
    // Cobrança de valor zero: o único jeito, aqui, de a baixa recusar (valor pago precisa ser maior que zero).
    const b = await doubtful({ amount: 0 });
    const n = atBank({ status: "pago", providerStatus: "PAGO", paidAmount: 150, paidAt: day(-1), charges: CHARGES });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const r = await adoptBankBoletoAndCheck(b.id, n, USER);
      expect(plain(r)).toEqual({ kind: "ligado", message: `${linked(n)} O banco mostra o boleto pago, mas a baixa não saiu agora: use «Conferir pagamento no banco» ou aguarde a conciliação automática.`, warnings: [] });
      expect(logged).toHaveBeenCalledWith("[financeiro] baixa do boleto ligado", b.id, expect.any(Error));
    } finally {
      logged.mockRestore();
    }
    expect(await load(b.id)).toMatchObject({ status: "aberta", externalId: n, provider: "fakepay" });
  });
});

describe("Boleto a conferir: «Conferir de novo» e «Baixar no banco» (2b-2c-2d-2)", () => {
  const USER = { id: `${RUN}_user4`, name: "Beltrana do Financeiro" };
  const PROBLEM = "O valor do boleto (R$ 160,00) é diferente do da cobrança (R$ 150,00)";
  const LEFTOVER = "A cobrança foi cancelada enquanto o boleto era registrado no banco: peça a baixa do boleto — «Baixar boleto no banco», no menu da cobrança — para o cliente não pagar de novo.";
  const PAID_AT_BANK = { status: "pago" as const, providerStatus: "PAGO", paidAmount: 150, paidAt: day(-1), charges: CHARGES };
  const br = (key: string) => key.split("-").reverse().join("/");
  const plain = <T extends { message: string }>(r: T) => ({ ...r, message: r.message.replace(/\s/g, " ") });
  const eventsOf = async (billingId: string, type: string) =>
    ((await docdb.sql()`select data from interos.events where data->>'entityId' = ${billingId} and data->>'type' = ${type}`) as unknown as { data: Record<string, unknown> }[]).map((r) => r.data);

  /** Boleto registrado pelo INTEROS no banco, mas a conferir: com o nosso número e as diferenças, sem os dados do boleto. */
  const toReview = (patch: Partial<Billing> = {}, opts: { dueInDays?: number } = {}) => billing({ boleto: undefined, chargeStatus: "desconhecido", emissionProblems: [PROBLEM], ...patch }, opts);

  /** O que a consulta do banco de mentira devolve para o boleto da cobrança: conferido (sem diferenças) ou não. */
  function bankSays(b: Billing, detail: ChargeDetail = { status: "pendente", providerStatus: "A VENCER / VENCIDO" }, problems: string[] = []): void {
    const n = b.externalId!;
    const charge: ChargeResult =
      problems.length > 0
        ? { provider: "fakepay", externalId: n, status: "desconhecido" }
        : { provider: "fakepay", externalId: n, status: "pendente", boleto: { linhaDigitavel: `23793.38128 ${n}`, nossoNumero: n, codigoBarras: `2379${n}`, banco: "Bradesco", emitidoEm: new Date().toISOString() }, pix: { copiaECola: `000201${n}` } };
    fake.found.set(n, { charge, detail: detail.status === "pago" ? { externalPaymentId: n, ...detail } : detail, problems });
  }

  it("«Conferir de novo» passou: grava os dados do boleto, as diferenças somem e ele fica liberado para envio", async () => {
    const b = await toReview();
    bankSays(b);
    expect(plain(await recheckBankBoletoAndCheck(b.id, USER))).toEqual({
      kind: "liberado",
      message: `Boleto conferido de novo no banco: as diferenças sumiram e ele está liberado para envio (nosso número ${b.externalId}). Situação no banco: A VENCER / VENCIDO.`,
      details: [],
    });
    expect(fake.searched).toEqual([b.externalId]);
    const after = await load(b.id);
    expect(after).toMatchObject({ status: "aberta", provider: "fakepay", externalId: b.externalId, chargeStatus: "pendente", boleto: { nossoNumero: b.externalId, linhaDigitavel: `23793.38128 ${b.externalId}` }, pix: { copiaECola: `000201${b.externalId}` } });
    expect(after.emissionProblems).toBeUndefined();
    expect(bankEmissionState(after)).toBeNull();
    expect(await eventsOf(b.id, "billing.updated")).toEqual([
      expect.objectContaining({
        actorId: USER.id,
        title: `Boleto conferido de novo no banco e liberado: Mensalidade ${b.installment} do contrato CT-${RUN}`,
        payload: expect.objectContaining({ emission: "conferido", externalId: b.externalId, previousProblems: [PROBLEM] }),
      }),
    ]);
  });

  it("«Conferir de novo» com diferenças: continua a conferir, com as diferenças de agora, e nada vai à cobrança", async () => {
    const b = await toReview();
    const DUE = "O vencimento do boleto é diferente do da cobrança";
    bankSays(b, undefined, [DUE]);
    expect(plain(await recheckBankBoletoAndCheck(b.id, USER))).toEqual({
      kind: "a_conferir",
      message: `O boleto (nosso número ${b.externalId}) continua com diferenças e não vai ao cliente. Se ele não for corrigido no banco, use «Baixar no banco» e depois «Emitir no banco». Situação no banco: A VENCER / VENCIDO.`,
      details: [DUE],
    });
    const after = await load(b.id);
    expect(after).toMatchObject({ status: "aberta", chargeStatus: "desconhecido", externalId: b.externalId, emissionProblems: [DUE] });
    expect(after.boleto).toBeUndefined();
    expect(bankEmissionState(after)).toBe("a_conferir");
    expect(await eventsOf(b.id, "billing.updated")).toEqual([]);
    // Já baixado no banco (por fora): o caminho é baixar também no INTEROS.
    bankSays(b, { status: "cancelado", providerStatus: "BAIXADO" }, ["O boleto está baixado no banco (BAIXADO) e não recebe mais pagamento"]);
    expect((await recheckBankBoletoAndCheck(b.id, USER)).message).toContain("Use «Baixar no banco» para tirá-lo da cobrança e depois «Emitir no banco».");
  });

  it("«Conferir de novo» com o boleto já pago: dá a baixa na hora, com ou sem diferenças, e o 'a conferir' acaba", async () => {
    const b = await toReview();
    bankSays(b, PAID_AT_BANK, [PROBLEM]);
    expect(plain(await recheckBankBoletoAndCheck(b.id, USER))).toEqual({
      kind: "baixada",
      message: `O boleto (nosso número ${b.externalId}) tem diferenças, mas o banco já recebeu o pagamento. Pagamento confirmado pelo banco: R$ 150,00 em ${br(day(-1))}. A cobrança foi baixada.`,
      details: [],
    });
    const after = await load(b.id);
    expect(after).toMatchObject({ status: "paga", paidAmount: 150, paymentSource: "conciliacao", externalPaymentId: b.externalId, chargeStatus: "pago" });
    // Pago pelo próprio boleto: não sobra boleto "a baixar".
    expect(after.emissionProblems).toBeUndefined();
    expect(bankEmissionState(after)).toBeNull();

    const ok = await toReview();
    bankSays(ok, PAID_AT_BANK);
    expect(await recheckBankBoletoAndCheck(ok.id, USER)).toMatchObject({ kind: "baixada", message: expect.stringContaining(`Boleto conferido de novo no banco (nosso número ${ok.externalId}).`) });
    expect(await load(ok.id)).toMatchObject({ status: "paga", boleto: { nossoNumero: ok.externalId } });
  });

  it("a baixa do boleto pago falha: a conferência fica gravada e a mensagem diz o caminho", async () => {
    // Cobrança de valor zero: o único jeito, aqui, de a baixa recusar (valor pago precisa ser maior que zero).
    const b = await toReview({ amount: 0 });
    bankSays(b, PAID_AT_BANK);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(plain(await recheckBankBoletoAndCheck(b.id, USER))).toEqual({
        kind: "liberado",
        message: `Boleto conferido de novo no banco (nosso número ${b.externalId}). O banco mostra o boleto pago, mas a baixa não saiu agora: use «Conferir pagamento no banco» ou aguarde a conciliação automática.`,
        details: [],
      });
      expect(logged).toHaveBeenCalledWith("[financeiro] baixa do boleto conferido de novo", b.id, expect.any(Error));
    } finally {
      logged.mockRestore();
    }
    expect(await load(b.id)).toMatchObject({ status: "aberta", boleto: { nossoNumero: b.externalId } });
  });

  it("«Conferir de novo» só no boleto a conferir da cobrança em aberto; sem o banco conectado ou sem a consulta, recusa sem ir ao banco", async () => {
    const normal = await billing();
    await expect(recheckBankBoletoAndCheck(normal.id, USER)).rejects.toThrow("Esta cobrança não tem boleto a conferir");
    const manual = await toReview({ provider: "manual" });
    await expect(recheckBankBoletoAndCheck(manual.id, USER)).rejects.toThrow("Esta cobrança não tem boleto emitido pelo INTEROS no banco");
    const cancelled = await toReview({ status: "cancelada", cancelledAt: dueIso(day(-1)), cancelReason: "teste", emissionProblems: [LEFTOVER] });
    await expect(recheckBankBoletoAndCheck(cancelled.id, USER)).rejects.toThrow("A cobrança está cancelada: o boleto não vai ao cliente — use «Baixar boleto no banco»");
    const emitting = await toReview({ emissionClaimedAt: new Date().toISOString() });
    await expect(recheckBankBoletoAndCheck(emitting.id, USER)).rejects.toThrow(EMISSION_IN_PROGRESS);
    const b = await toReview();
    fake.withFind = false;
    await expect(recheckBankBoletoAndCheck(b.id, USER)).rejects.toThrow("O provedor de cobrança não consulta o boleto para conferir");
    fake.connected = false;
    await expect(recheckBankBoletoAndCheck(b.id, USER)).rejects.toThrow("O banco não está conectado ao INTEROS");
    expect(fake.searched).toEqual([]);
  });

  it("«Baixar no banco» na cobrança em aberto: o boleto sai da cobrança e ela espera «Emitir no banco» (D-c), sem emissão automática", async () => {
    const b = await toReview();
    expect(plain(await writeOffBankBoleto(b.id, USER))).toMatchObject({
      kind: "baixado",
      externalId: b.externalId,
      reopened: true,
      attention: false,
      message: `Boleto baixado no banco (nosso número ${b.externalId}): o cliente não pode mais pagá-lo. A cobrança ficou sem boleto: corrija a causa das diferenças e use «Emitir no banco».`,
    });
    expect(fake.cancelled).toEqual([b.id]);
    const after = await load(b.id);
    expect(after).toMatchObject({ status: "aberta", chargeStatus: "aguardando_emissao_manual" });
    for (const k of ["provider", "externalId", "boleto", "pix", "paymentUrl", "emissionProblems", "emissionWarnings", "emissionClaimedAt"] as const) expect(after[k]).toBeUndefined();
    expect(bankEmissionState(after)).toBeNull();
    // «Emitir no banco» volta a valer (com a confirmação de que não há outro boleto); a emissão automática, não.
    const at = { today: TODAY, dueKey: day(17), nowMs: Date.now() };
    expect(emissionBlocker(after, { ...at, mode: "manual", confirmedNoBoleto: true })).toBeNull();
    expect(emissionBlocker(after, { ...at, mode: "automatica" })).toBe("Cobrança fora da emissão automática");
    expect(await eventsOf(b.id, "billing.updated")).toEqual([
      expect.objectContaining({
        actorId: USER.id,
        title: `Boleto baixado no banco: Mensalidade ${b.installment} do contrato CT-${RUN}`,
        payload: expect.objectContaining({ emission: "baixado", externalId: b.externalId, problems: [PROBLEM], reopened: true }),
      }),
    ]);

    // Vencida: o banco não registra boleto vencido — a mensagem pede atenção e diz o caminho.
    const late = await toReview({ status: "vencida" }, { dueInDays: -3 });
    expect(await writeOffBankBoleto(late.id, USER)).toMatchObject({
      kind: "baixado",
      reopened: true,
      attention: true,
      message: expect.stringContaining("o vencimento já passou (o banco não registra boleto vencido): combine o pagamento com o cliente ou emita um boleto novo no Net Empresa e use «Registrar boleto»."),
    });
    expect(await load(late.id)).toMatchObject({ status: "vencida", chargeStatus: "aguardando_emissao_manual" });
  });

  it("«Baixar no banco» recusada (boleto já pago, ou o banco não baixou): nada muda na cobrança", async () => {
    const b = await toReview();
    fake.cancels.set(b.id, { ok: false, alreadyPaid: true, message: `o cliente já pagou este boleto no Bradesco, nosso número ${b.externalId}` });
    await expect(writeOffBankBoleto(b.id, USER)).rejects.toThrow(
      `O boleto não foi baixado: o cliente já pagou este boleto no Bradesco, nosso número ${b.externalId}. Use «Conferir de novo» para dar a baixa na cobrança pelo pagamento do banco.`,
    );
    const refused = await toReview();
    fake.cancels.set(refused.id, { ok: false, message: "pedido de baixa recusado pelo banco" });
    await expect(writeOffBankBoleto(refused.id, USER)).rejects.toThrow(
      `O banco não baixou o boleto (nosso número ${refused.externalId}): pedido de baixa recusado pelo banco. Tente de novo ou peça a baixa no Net Empresa.`,
    );
    for (const x of [b, refused]) {
      expect(await load(x.id)).toMatchObject({ status: "aberta", provider: "fakepay", externalId: x.externalId, chargeStatus: "desconhecido", emissionProblems: [PROBLEM] });
      expect(await eventsOf(x.id, "billing.updated")).toEqual([]);
    }
  });

  it("«Baixar no banco» só no boleto a conferir do INTEROS; sem o banco conectado, recusa sem ir ao banco", async () => {
    const normal = await billing();
    await expect(writeOffBankBoleto(normal.id, USER)).rejects.toThrow("Esta cobrança não tem boleto a conferir");
    const emitting = await toReview({ emissionClaimedAt: new Date().toISOString() });
    await expect(writeOffBankBoleto(emitting.id, USER)).rejects.toThrow(EMISSION_IN_PROGRESS);
    const b = await toReview();
    fake.connected = false;
    await expect(writeOffBankBoleto(b.id, USER)).rejects.toThrow("O banco não está conectado ao INTEROS: peça a baixa do boleto no Net Empresa");
    expect(fake.cancelled).toEqual([]);
    expect((await load(b.id)).emissionProblems).toEqual([PROBLEM]);
  });

  it("boleto 'a baixar' (cobrança cancelada ou paga no meio da emissão): a baixa tira só a marca — o nosso número fica para a conciliação", async () => {
    const cancelled = await billing({ status: "cancelada", cancelledAt: dueIso(day(-1)), cancelReason: "teste", chargeStatus: "emissao_agendada", emissionProblems: [LEFTOVER] });
    expect(bankEmissionState(cancelled)).toBe("a_baixar");
    expect(await writeOffBankBoleto(cancelled.id, USER)).toMatchObject({
      kind: "baixado",
      reopened: false,
      attention: false,
      message: `Boleto baixado no banco (nosso número ${cancelled.externalId}): o cliente não pode mais pagá-lo. A cobrança continua cancelada.`,
    });
    const after = await load(cancelled.id);
    expect(after).toMatchObject({ status: "cancelada", provider: "fakepay", externalId: cancelled.externalId, chargeStatus: "emissao_agendada" });
    expect(after.emissionProblems).toBeUndefined();
    expect(bankEmissionState(after)).toBeNull();

    // Paga à mão no meio da emissão, e o cliente pagou também o boleto: não há o que baixar — a conciliação avisa do
    // possível pagamento em dobro (achando a cobrança pelo nosso número).
    const byHand = await billing({ status: "paga", paidAt: dueIso(day(-2)), paidAmount: 150, paymentSource: "manual", chargeStatus: "pago", emissionProblems: [LEFTOVER.replace("cancelada", "paga")] });
    fake.cancels.set(byHand.id, { ok: false, alreadyPaid: true, message: `o cliente já pagou este boleto no Bradesco, nosso número ${byHand.externalId}` });
    expect(await writeOffBankBoleto(byHand.id, USER)).toMatchObject({
      kind: "ja_pago",
      reopened: false,
      attention: true,
      message: `O boleto (nosso número ${byHand.externalId}) não precisa de baixa: o cliente já pagou este boleto no Bradesco, nosso número ${byHand.externalId}. A cobrança continua paga; a conciliação automática trata o pagamento e avisa o Financeiro.`,
    });
    expect((await load(byHand.id)).emissionProblems).toBeUndefined();
    fake.list = listOf(paid(byHand, 150));
    expect(await reconcileBankPayments(new Date())).toMatchObject({ paidElsewhere: 1, errors: [] });
  });

  it("o pagamento do próprio boleto (conciliação) encerra o 'a conferir'; o pagamento à mão não — o boleto fica 'a baixar'", async () => {
    const b = await toReview();
    fake.list = listOf(paid(b, 150));
    await reconcileBankPayments(new Date());
    const after = await load(b.id);
    expect(after).toMatchObject({ status: "paga", paymentSource: "conciliacao" });
    expect(after.emissionProblems).toBeUndefined();
    expect(bankEmissionState(after)).toBeNull();

    const byHand = await toReview();
    await registerPayment({ billingId: byHand.id, paidAt: TODAY, amount: 150, method: "pix" }, USER);
    const paidByHand = await load(byHand.id);
    expect(paidByHand).toMatchObject({ status: "paga", paymentSource: "manual", emissionProblems: [PROBLEM] });
    expect(bankEmissionState(paidByHand)).toBe("a_baixar");
  });
});

describe("Boleto baixado pelo banco (2b-2d-3)", () => {
  const USER = { id: `${RUN}_user4`, name: "Fulana do Financeiro" };
  const br = (key: string) => key.split("-").reverse().join("/");
  const flat = (text: unknown) => String(text).replace(/\s/g, " ");
  const eventsOf = async (billingId: string, type: string) =>
    ((await docdb.sql()`select data from interos.events where data->>'entityId' = ${billingId} and data->>'type' = ${type}`) as unknown as { data: Record<string, unknown> }[]).map((r) => r.data);
  const DECURSO = "BAIXADO POR DECURSO DE PRAZO";
  const overdue = (dueInDays: number, patch: Partial<Billing> = {}) => billing({ status: "vencida", chargeStatus: "vencido", ...patch }, { dueInDays, emittedDaysAgo: 20 - dueInDays });
  const OVERDUE_NEXT =
    "Para cobrar: o vencimento já passou (o banco não registra boleto vencido): combine o pagamento com o cliente ou emita um boleto novo no Net Empresa e use «Registrar boleto».";

  it("a conciliação consulta o boleto vencido; baixado no banco, ele sai da cobrança (histórico, evento, selo) e não é consultado de novo", async () => {
    const b = await overdue(-25);
    fake.details.set(b.id, { status: "cancelado", providerStatus: DECURSO, paymentDeadline: day(-4), writtenOffAt: day(-3) });
    const r = await reconcileBankPayments(new Date());
    expect(fake.consulted).toContain(b.id);
    expect(r).toMatchObject({ writtenOff: 1, paid: 0, errors: [] });

    const after = await load(b.id);
    expect(after).toMatchObject({
      status: "vencida",
      chargeStatus: "aguardando_emissao_manual",
      writtenOffBoletos: [{ provider: "fakepay", externalId: b.externalId, bankStatus: DECURSO, writtenOffAt: day(-3), paymentDeadline: day(-4), removedAt: expect.any(String) }],
    });
    for (const k of ["provider", "externalId", "boleto", "pix", "paymentUrl"] as const) expect(after[k]).toBeUndefined();
    expect(bankEmissionState(after)).toBe("baixado_pelo_banco");
    expect(writtenOffBoleto(after)).toMatchObject({ externalId: b.externalId });

    const events = await eventsOf(b.id, "billing.updated");
    expect(events).toEqual([
      expect.objectContaining({
        actorId: SYSTEM_ACTOR.id,
        title: `Boleto baixado pelo banco: Mensalidade ${b.installment} do contrato CT-${RUN}`,
        payload: expect.objectContaining({ emission: "baixado_pelo_banco", externalId: b.externalId, bankStatus: DECURSO, writtenOffAt: day(-3), paymentDeadline: day(-4) }),
      }),
    ]);
    expect(flat(events[0].description)).toBe(
      `O banco baixou o boleto desta cobrança (nosso número ${b.externalId}; situação no banco: ${DECURSO}, prazo para pagar até ${br(day(-4))}) e o cliente não pode mais pagá-lo. O boleto saiu da cobrança: o INTEROS não o envia mais e o Portal do Cliente mostra «Solicitar 2ª via». ${OVERDUE_NEXT}`,
    );

    // A rodada seguinte não consulta de novo nem repete o evento (nem o aviso).
    fake.consulted = [];
    const again = await reconcileBankPayments(new Date());
    expect(fake.consulted).not.toContain(b.id);
    expect(again.writtenOff).toBe(0);
    expect(await eventsOf(b.id, "billing.updated")).toHaveLength(1);
  });

  it("boleto vencido ainda em aberto no banco: a data-limite fica guardada e ele só volta a ser consultado depois dela", async () => {
    const b = await overdue(-5);
    fake.details.set(b.id, { status: "pendente", providerStatus: "A VENCER / VENCIDO", paymentDeadline: day(16) });
    expect(await reconcileBankPayments(new Date())).toMatchObject({ writtenOff: 0, errors: [] });
    expect(fake.consulted).toContain(b.id);
    expect(await load(b.id)).toMatchObject({ chargeStatus: "vencido", externalId: b.externalId, boleto: { nossoNumero: b.externalId, paymentDeadline: day(16) } });

    fake.consulted = [];
    await reconcileBankPayments(new Date());
    expect(fake.consulted).not.toContain(b.id);

    // Data-limite que já passou: consultado de novo; baixado → sai, com a data-limite guardada.
    const late = await overdue(-30, { boleto: { nossoNumero: nosso(seq + 1), linhaDigitavel: "23793.38128 x", banco: "Bradesco", emitidoEm: dueIso(day(-33)), paymentDeadline: day(-1) } });
    fake.details.set(late.id, { status: "cancelado", providerStatus: DECURSO });
    const r = await reconcileBankPayments(new Date());
    expect(fake.consulted).toContain(late.id);
    expect(r.writtenOff).toBe(1);
    expect((await load(late.id)).writtenOffBoletos).toEqual([expect.objectContaining({ externalId: late.externalId, bankStatus: DECURSO, paymentDeadline: day(-1) })]);
  });

  it("antes do vencimento a lista de pagos basta: o boleto não é consultado um a um", async () => {
    const b = await billing({}, { dueInDays: 5 });
    await reconcileBankPayments(new Date());
    expect(fake.consulted).not.toContain(b.id);
  });

  it("pagamento atrasado do boleto que saiu da cobrança: a lista de pagos ainda acha a cobrança e dá a baixa", async () => {
    const b = await overdue(-25);
    fake.details.set(b.id, { status: "cancelado", providerStatus: DECURSO });
    await reconcileBankPayments(new Date());
    expect((await load(b.id)).externalId).toBeUndefined();

    fake.list = listOf(paid(b, 150));
    const r = await reconcileBankPayments(new Date());
    expect(r).toMatchObject({ paid: 1, unmatched: 0, errors: [] });
    expect(await load(b.id)).toMatchObject({ status: "paga", paidAmount: 150, paymentSource: "conciliacao", externalPaymentId: b.externalId });
    expect(await reconcileBankPayments(new Date())).toMatchObject({ paid: 0, alreadyProcessed: 1 });
  });

  it("«Conferir pagamento»: o boleto baixado sai da cobrança em aberto, em nome de quem conferiu; na cobrança cancelada, só a situação", async () => {
    const b = await overdue(-25);
    fake.details.set(b.id, { status: "cancelado", providerStatus: DECURSO, paymentDeadline: day(-4) });
    const r = await checkBankPayment(b.id, USER);
    expect({ ...r, message: flat(r.message) }).toEqual({
      kind: "boleto_baixado",
      message: `O banco baixou o boleto desta cobrança (nosso número ${b.externalId}; situação no banco: ${DECURSO}, prazo para pagar até ${br(day(-4))}) e o cliente não pode mais pagá-lo. O boleto saiu da cobrança: o INTEROS não o envia mais e o Portal do Cliente mostra «Solicitar 2ª via». ${OVERDUE_NEXT}`,
      providerStatus: DECURSO,
    });
    expect(await load(b.id)).toMatchObject({ chargeStatus: "aguardando_emissao_manual", writtenOffBoletos: [expect.objectContaining({ externalId: b.externalId, paymentDeadline: day(-4) })] });
    expect(await eventsOf(b.id, "billing.updated")).toEqual([expect.objectContaining({ actorId: USER.id, actorName: USER.name })]);
    // Sem boleto na cobrança, não há o que consultar.
    await expect(checkBankPayment(b.id, USER)).rejects.toThrow("Esta cobrança não tem boleto emitido pelo INTEROS no banco");

    // Baixado antes do vencimento (pedido no Net Empresa): sai igual, e «Emitir no banco» volta a valer.
    const early = await billing();
    fake.details.set(early.id, { status: "cancelado", providerStatus: "BAIXADO CONFORME SEU PEDIDO" });
    const r2 = await checkBankPayment(early.id, USER);
    expect(flat(r2.message)).toBe(
      `O banco baixou o boleto desta cobrança (nosso número ${early.externalId}; situação no banco: BAIXADO CONFORME SEU PEDIDO) e o cliente não pode mais pagá-lo. O boleto saiu da cobrança: o INTEROS não o envia mais e o Portal do Cliente mostra «Solicitar 2ª via». Para cobrar, use «Emitir no banco» ou registre um boleto emitido no Net Empresa com «Registrar boleto».`,
    );
    const afterEarly = await load(early.id);
    expect(emissionBlocker(afterEarly, { today: TODAY, dueKey: day(17), nowMs: Date.now(), mode: "manual", confirmedNoBoleto: true })).toBeNull();

    // Cobrança cancelada no INTEROS: nada muda, só a situação no banco.
    const cancelled = await billing({ status: "cancelada", cancelledAt: dueIso(day(-2)), cancelReason: "teste" });
    fake.details.set(cancelled.id, { status: "cancelado", providerStatus: "BAIXADO CONFORME SEU PEDIDO" });
    expect(await checkBankPayment(cancelled.id, USER)).toMatchObject({
      kind: "baixado_no_banco",
      message: "O boleto está baixado no banco (situação no banco: BAIXADO CONFORME SEU PEDIDO) e não recebe mais pagamento. Se o cliente pagou de outro jeito, use «Registrar pagamento».",
    });
    expect(await load(cancelled.id)).toMatchObject({ status: "cancelada", externalId: cancelled.externalId });
    expect(await eventsOf(cancelled.id, "billing.updated")).toEqual([]);
  });

  it("«Conferir pagamento» com o boleto em aberto guarda a data-limite para pagamento", async () => {
    const b = await billing();
    fake.details.set(b.id, { status: "pendente", providerStatus: "A VENCER / VENCIDO", paymentDeadline: day(38) });
    expect(await checkBankPayment(b.id, USER)).toMatchObject({ kind: "nao_pago" });
    expect((await load(b.id)).boleto).toMatchObject({ nossoNumero: b.externalId, paymentDeadline: day(38) });
  });
});

describe("conferência rápida a cada 5 minutos (2b-2c-2e)", () => {
  /** Todas as cobranças em aberto entram na conta (as dos outros testes também): sem limite por rodada aqui. */
  const ALL = { max: 1000 };
  const at = (base: Date, minutes: number) => new Date(base.getTime() + minutes * 60_000);

  it("sem provedor conectado: ignorada, nada é consultado nem gravado", async () => {
    fake.connected = false;
    const r = await watchBankPayments(new Date(), ALL);
    expect(r).toMatchObject({ skipped: true, reason: "provedor de cobrança não conectado", checked: 0 });
    expect(watchSummary(r)).toBe("ignorada: provedor de cobrança não conectado");
    expect(fake.consulted).toEqual([]);
  });

  it("Pix do boleto confirmado na consulta: baixa na hora (origem conciliação), sem repetir na conciliação diária", async () => {
    const b = await billing({}, { dueInDays: 7 });
    fake.details.set(b.id, { status: "pago", providerStatus: "PAGO NO DIA", externalPaymentId: b.externalId, paidAmount: 150, paidAt: TODAY, charges: CHARGES });
    const r = await watchBankPayments(new Date(), ALL);
    expect(fake.consulted).toContain(b.id);
    expect(r).toMatchObject({ skipped: false, paid: 1, errors: [] });
    expect(watchSummary(r)).toMatch(/^\d+ de \d+ boleto\(s\) em aberto consultado\(s\) · 1 baixada\(s\)/);
    expect(await load(b.id)).toMatchObject({ status: "paga", paidAmount: 150, paidAt: dueIso(TODAY), paymentSource: "conciliacao", externalPaymentId: b.externalId, chargeStatus: "pago" });
    // Paga, sai da fila: a rodada seguinte não a consulta mais; a lista de pagos do dia seguinte não baixa de novo.
    fake.consulted = [];
    await watchBankPayments(new Date(Date.now() + 30 * 60_000), ALL);
    expect(fake.consulted).not.toContain(b.id);
    fake.list = listOf(paid(b, 150, TODAY));
    expect(await reconcileBankPayments(new Date())).toMatchObject({ paid: 0, alreadyProcessed: 1 });
    expect(await paymentEvents(b.id)).toHaveLength(1);
  });

  it("perto do vencimento: consultado a cada rodada de 5 minutos; longe dele: a cada 15 minutos", async () => {
    const near = await billing({}, { dueInDays: 3 });
    const far = await billing({}, { dueInDays: 30 });
    const t0 = new Date();
    await watchBankPayments(t0, ALL);
    expect(fake.consulted).toEqual(expect.arrayContaining([near.id, far.id]));

    fake.consulted = [];
    await watchBankPayments(at(t0, 2), ALL);
    expect(fake.consulted).not.toContain(near.id);
    expect(fake.consulted).not.toContain(far.id);

    fake.consulted = [];
    await watchBankPayments(at(t0, 5), ALL);
    expect(fake.consulted).toContain(near.id);
    expect(fake.consulted).not.toContain(far.id);

    fake.consulted = [];
    await watchBankPayments(at(t0, 16), ALL);
    expect(fake.consulted).toEqual(expect.arrayContaining([near.id, far.id]));
    // Em aberto no banco: nada muda na cobrança.
    expect(await load(near.id)).toMatchObject({ status: "aberta", chargeStatus: "pendente", externalId: near.externalId });
  });

  it("no máximo N por rodada: quem nunca foi consultado vai primeiro e o resto fica para a próxima", async () => {
    const t0 = at(new Date(), 200);
    // Põe em dia todas as cobranças em aberto (as dos outros testes também).
    await watchBankPayments(t0, ALL);
    const fresh = await billing({}, { dueInDays: 1 });
    const fresh2 = await billing({}, { dueInDays: 2 });
    fake.consulted = [];
    const r = await watchBankPayments(at(t0, 1), { max: 1 });
    expect(fake.consulted).toEqual([fresh.id]);
    // O que estava no prazo e não coube fica para a próxima rodada (e aparece no resumo).
    expect(r).toMatchObject({ checked: 1, leftForNextRun: 1 });
    expect(watchSummary(r)).toContain("1 para a próxima rodada");
    fake.consulted = [];
    await watchBankPayments(at(t0, 2), { max: 1 });
    expect(fake.consulted).toEqual([fresh2.id]);
  });

  it("consulta que falha não derruba a rodada: conta o erro e segue com as outras", async () => {
    const broken = await billing({}, { dueInDays: 4 });
    const ok = await billing({}, { dueInDays: 4 });
    fake.failing.add(broken.id);
    fake.details.set(ok.id, { status: "pago", providerStatus: "PAGO NO DIA", externalPaymentId: ok.externalId, paidAmount: 150, paidAt: TODAY, charges: CHARGES });
    const r = await watchBankPayments(at(new Date(), 400), ALL);
    expect(r.errors).toEqual([`${broken.id}: o banco não respondeu a consulta`]);
    expect(await load(ok.id)).toMatchObject({ status: "paga" });
    expect(await load(broken.id)).toMatchObject({ status: "aberta" });
    // Marcada como consultada (a mesma marca da conciliação): volta à fila só no próprio intervalo.
    expect((await load(broken.id)).boleto?.checkedAt).toBeDefined();
  });

  it("banco fora do ar (rede, certificado, credencial): a rodada para na primeira falha e o resto fica para a próxima", async () => {
    const t0 = at(new Date(), 500);
    await watchBankPayments(t0, ALL);
    const first = await billing({}, { dueInDays: 1 });
    const second = await billing({}, { dueInDays: 1 });
    fake.failing.add(first.id);
    fake.failing.add(second.id);
    fake.systemic = true;
    fake.consulted = [];
    const r = await watchBankPayments(at(t0, 1), ALL);
    expect(fake.consulted).toHaveLength(1);
    expect(r).toMatchObject({ checked: 1, leftForNextRun: 1 });
    expect(r.errors).toEqual([expect.stringContaining("Não foi possível falar com o Bradesco")]);
    // Banco fora do ar: nenhum dos dois conta como consultado (a reserva da conciliação continua valendo hoje).
    expect((await load(first.id)).boleto?.checkedAt).toBeUndefined();
    expect((await load(second.id)).boleto?.checkedAt).toBeUndefined();
  });

  it("boleto baixado pelo banco sai da cobrança em aberto (2b-2d-3), como na conciliação diária", async () => {
    const b = await billing({}, { dueInDays: -5 });
    fake.details.set(b.id, { status: "cancelado", providerStatus: "BAIXADO POR DECURSO DE PRAZO", paymentDeadline: day(-1) });
    const r = await watchBankPayments(at(new Date(), 600), ALL);
    expect(r.writtenOff).toBeGreaterThanOrEqual(1);
    expect(await load(b.id)).toMatchObject({ chargeStatus: "aguardando_emissao_manual", writtenOffBoletos: [expect.objectContaining({ externalId: b.externalId })] });
  });
});
