/**
 * Baixa automática dos boletos pagos (Bradesco 2b-2c-2), no banco de dados (npm run test:db), com um provedor de
 * cobrança de mentira (nada sai para a rede): a lista de pagos dá baixa uma vez só; valor fora da faixa baixa pelo
 * valor da cobrança com aviso (D-a); cobrança cancelada paga no banco só gera aviso, uma vez (D-b); cobrança já paga à
 * mão gera aviso de possível pagamento em dobro; boleto de fora do INTEROS só conta; janela da lista e consulta um a um
 * do boleto mais antigo; lista que falha cai na consulta; prazo da rodada; evento que terminou em erro é refeito;
 * «Conferir pagamento no banco» (2b-2c-2b): baixa em nome de quem conferiu, o que o banco respondeu e D-a/D-b.
 *
 * Isolamento: provedor com nome próprio ("fakepay"), nossos números e registros com prefixo próprio, apagados no fim.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Billing, Client, Contract } from "@/domain/types";
import type { ChargeDetail, ProviderPaymentList } from "@/server/integrations/billing-provider";

const fake = vi.hoisted(() => ({
  connected: true,
  withList: true,
  list: null as null | ((range: { from: string; to: string }) => ProviderPaymentList),
  details: new Map<string, ChargeDetail>(),
  consulted: [] as string[],
  ranges: [] as { from: string; to: string }[],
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
      return fake.details.get(b.id) ?? { status: "pendente" };
    },
    async cancelCharge() {
      return { ok: true };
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
  return { ...actual, billingProviderConnected: () => fake.connected, getBillingProvider: () => (!fake.connected ? actual.manualBillingProvider : fake.withList ? withList : base) };
});

const { create, createIfAbsent, getById } = await import("@/server/db");
const { docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { addDaysKey } = await import("@/domain/readjustment");
const { checkBankPayment, reconcileBankPayments } = await import("@/server/finance/bank-payments");
const { paymentEventDocId } = await import("@/server/finance/service");
const { dueIso, todayKey } = await import("@/server/finance/billing");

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

beforeEach(() => {
  fake.connected = true;
  fake.withList = true;
  fake.list = listOf();
  fake.details.clear();
  fake.consulted = [];
  fake.ranges = [];
});

afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.notifications where data->>'entityId' like ${`${RUN}%`}`;
  await sql`delete from interos.payment_events where data->>'billingId' like ${`${RUN}%`}`;
  await sql`delete from interos.events where data->>'clientId' = ${CLIENT_ID}`;
  await sql`delete from interos.billing where data->>'clientId' = ${CLIENT_ID}`;
  await sql`delete from interos.contracts where id = ${CONTRACT_ID}`;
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
    expect(r.range).toEqual({ from: day(-7), to: TODAY });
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
    expect(r.range).toEqual({ from: day(-30), to: TODAY });
    expect(fake.consulted.filter((id) => id.startsWith(RUN))).toEqual([]);

    const old = await billing({}, { emittedDaysAgo: 90, dueInDays: -70 });
    fake.details.set(old.id, { status: "pago", externalPaymentId: old.externalId, paidAmount: 150, paidAt: day(-65), charges: CHARGES });
    const r2 = await reconcileBankPayments(new Date());
    expect(r2.range).toEqual({ from: day(-60), to: TODAY });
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

  it("sem pagamento: diz o que o banco respondeu e não muda a cobrança", async () => {
    const b = await billing();
    fake.details.set(b.id, { status: "pendente", providerStatus: "A VENCER / VENCIDO" });
    expect(await checkBankPayment(b.id, USER)).toEqual({
      kind: "nao_pago",
      message: "O banco ainda não confirma o pagamento deste boleto (situação no banco: A VENCER / VENCIDO). Se o cliente pagou há pouco, confira de novo amanhã.",
      providerStatus: "A VENCER / VENCIDO",
    });
    fake.details.set(b.id, { status: "cancelado", providerStatus: "BAIXADO CONFORME SEU PEDIDO" });
    expect(await checkBankPayment(b.id, USER)).toMatchObject({
      kind: "baixado_no_banco",
      message: "O boleto está baixado no banco (situação no banco: BAIXADO CONFORME SEU PEDIDO) e não recebe mais pagamento. Se o cliente pagou de outro jeito, use «Registrar pagamento».",
    });
    fake.details.set(b.id, { status: "desconhecido", providerStatus: "PROTESTADO" });
    expect(await checkBankPayment(b.id, USER)).toMatchObject({ kind: "verificar", message: "O banco informou uma situação que o INTEROS não sabe ler (situação no banco: PROTESTADO): confira o boleto no Net Empresa." });
    expect(await load(b.id)).toMatchObject({ status: "aberta", chargeStatus: "pendente" });
    expect(await paymentEvents(b.id)).toEqual([]);
    expect(fake.consulted.filter((id) => id === b.id)).toHaveLength(3);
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
