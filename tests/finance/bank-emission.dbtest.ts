/**
 * Emissão do boleto no banco pela cobrança já gravada (Bradesco 2b-2c), no banco de dados (npm run test:db), com um
 * provedor de cobrança de mentira (nada sai para a rede): reserva (uma emissão por vez), boleto em dobro impossível
 * com duas emissões simultâneas, recusa (tenta de novo no dia seguinte), dúvida (trava até conferir; «Registrar
 * boleto» ou «Liberar nova emissão» destravam), reserva velha, janela de 20 dias, vencida sem boleto, cobrança
 * cancelada no meio da emissão, e nada disso sem provedor conectado. Muitas recusas (ou vencidas sem boleto) na mesma
 * rodada viram um aviso só.
 *
 * Isolamento: cliente, contrato, cobranças, eventos e avisos com prefixo próprio, apagados no fim. A varredura olha o
 * banco inteiro; as conferências olham só as cobranças deste teste (o provedor de mentira recusa as de fora).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Billing, Client, Contract } from "@/domain/types";
import type { ChargeResult } from "@/server/integrations/billing-provider";

const fake = vi.hoisted(() => ({
  connected: true,
  leadDays: 20,
  calls: [] as string[],
  impl: null as null | ((b: Billing) => Promise<ChargeResult>),
}));

vi.mock("@/server/integrations/billing-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/integrations/billing-provider")>();
  const provider = {
    name: "fake",
    async createCharge(b: Billing): Promise<ChargeResult> {
      fake.calls.push(b.id);
      if (!fake.impl) throw new Error("provedor de mentira sem resposta");
      return fake.impl(b);
    },
    async getChargeStatus() {
      return "pendente" as const;
    },
    async cancelCharge() {
      return { ok: true, message: "baixa de mentira" };
    },
    async handleWebhook() {
      return { handled: false, billingIds: [], message: "" };
    },
    async emissionLeadDays() {
      return fake.leadDays;
    },
  };
  return { ...actual, billingProviderConnected: () => fake.connected, getBillingProvider: () => (fake.connected ? provider : actual.manualBillingProvider) };
});

const { create, getById, update } = await import("@/server/db");
const { docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { ChargeUncertainError } = await import("@/server/integrations/billing-provider");
const { EMISSION_IN_PROGRESS, EMISSION_NEEDS_CHECK, EMISSION_UNCERTAIN } = await import("@/domain/billing-emission");
const { addDaysKey } = await import("@/domain/readjustment");
const { emitBillingAtBank, getEmissionLeadDays, initialChargeStatus, releaseBankEmission, runBankEmissions, scheduleBankEmission } = await import("@/server/finance/bank-emission");
const { billingCancellationPatch, cancelBilling, registerBoleto } = await import("@/server/finance/service");
const { dueIso, todayKey } = await import("@/server/finance/billing");

const RUN = `be${Date.now().toString(36)}`;
const ACTOR = { id: `${RUN}_fin`, name: "Financeiro Teste" };
const CLIENT_ID = `${RUN}_cli`;
const CONTRACT_ID = `${RUN}_ct`;
const TODAY = todayKey();
const day = (n: number) => addDaysKey(TODAY, n);
const mine = () => fake.calls.filter((id) => id.startsWith(RUN));
const callsFor = (id: string) => fake.calls.filter((c) => c === id).length;

let seq = 0;
async function billing(patch: Partial<Billing> = {}, dueInDays = 10): Promise<Billing> {
  seq += 1;
  return create<Billing>(
    COLLECTIONS.billing,
    { clientId: CLIENT_ID, contractId: CONTRACT_ID, type: "mensalidade", competence: day(dueInDays).slice(0, 7), installment: seq, amount: 290, dueDate: dueIso(day(dueInDays)), status: "aberta", chargeStatus: "emissao_agendada", ...patch } as never,
    `${RUN}_b${seq}`,
  );
}
const load = async (id: string) => (await getById<Billing>(COLLECTIONS.billing, id))!;

/** Boleto de mentira com o nosso número pedido (11 dígitos). */
function issued(nossoNumero: string): ChargeResult {
  return {
    provider: "fake",
    externalId: nossoNumero,
    status: "pendente",
    boleto: { linhaDigitavel: `23793.38128 ${nossoNumero}`, nossoNumero, codigoBarras: `2379${nossoNumero}`, banco: "Bradesco", emitidoEm: new Date().toISOString() },
    pix: { copiaECola: `000201${nossoNumero}` },
  };
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  await create<Client>(COLLECTIONS.clients, { legalName: `Quantso ${RUN} LTDA`, tradeName: `Quantso ${RUN}`, document: "35176948000187", status: "ativo", email: `${RUN}@quantso-teste.com.br`, mrr: 0, tags: [] } as never, CLIENT_ID);
  await create<Contract>(
    COLLECTIONS.contracts,
    { clientId: CLIENT_ID, number: `CT-${RUN}`, version: 1, status: "liberado", items: [], setupTotal: 0, monthlyTotal: 290, hardwareTotal: 0, billingDay: 10, recurrence: "mensal", termMonths: 12, signers: [], financialStatus: "aprovado", documentIds: [], createdBy: ACTOR.id } as never,
    CONTRACT_ID,
  );
});

beforeEach(() => {
  fake.connected = true;
  fake.leadDays = 20;
  // Só as cobranças deste teste recebem boleto; as de fora (outra execução) são recusadas.
  fake.impl = async (b) => {
    if (!b.id.startsWith(RUN)) throw new Error("cobrança de fora do teste");
    return issued(String(10_000_000_000 + seq * 100 + mine().length));
  };
});

afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.notifications where data->>'entityId' like ${`${RUN}%`} or data->>'userId' like ${`${RUN}%`}`;
  await sql`delete from interos.events where data->>'clientId' = ${CLIENT_ID}`;
  await sql`delete from interos.billing where data->>'clientId' = ${CLIENT_ID}`;
  await sql`delete from interos.contracts where data->>'clientId' = ${CLIENT_ID}`;
  await sql`delete from interos.clients where id = ${CLIENT_ID}`;
});

describe("emissão no banco (2b-2c)", () => {
  it("cobrança nova nasce agendada com o banco conectado; sem ele, emissão manual; prazo vem do provedor", async () => {
    expect(initialChargeStatus()).toBe("emissao_agendada");
    expect(await getEmissionLeadDays()).toBe(20);
    fake.leadDays = 99; // inválido: volta ao padrão
    expect(await getEmissionLeadDays()).toBe(20);
    fake.connected = false;
    expect(initialChargeStatus()).toBe("aguardando_emissao_manual");
  });

  it("emite: reserva antes de chamar o banco, grava o boleto, limpa a reserva e registra o evento", async () => {
    const b = await billing();
    let claimedDuringCall: string | undefined;
    fake.impl = async (current) => {
      claimedDuringCall = (await load(current.id)).emissionClaimedAt;
      return issued("12345678901");
    };
    const out = await emitBillingAtBank(b.id, ACTOR, { mode: "automatica" });
    expect(out).toMatchObject({ kind: "emitido", message: "Boleto registrado no banco (nosso número 12345678901)" });
    expect(claimedDuringCall).toBeTruthy();
    const after = await load(b.id);
    expect(after).toMatchObject({ provider: "fake", externalId: "12345678901", chargeStatus: "pendente", boleto: { nossoNumero: "12345678901", banco: "Bradesco" }, pix: { copiaECola: "00020112345678901" } });
    expect(after.emissionClaimedAt).toBeUndefined();
    expect(after.emissionError).toBeUndefined();
    const [event] = (await docdb.sql()`select data from interos.events where data->>'entityId' = ${b.id} and data->>'type' = 'billing.updated'`) as unknown as { data: { title: string } }[];
    expect(event?.data.title).toMatch(/^Boleto registrado no banco: Mensalidade/);
    // Já tem boleto: nova emissão não vai ao banco.
    expect(await emitBillingAtBank(b.id, ACTOR, { mode: "manual" })).toMatchObject({ kind: "bloqueado", message: "Esta cobrança já tem boleto" });
    expect(callsFor(b.id)).toBe(1);
  });

  it("duas emissões ao mesmo tempo: o banco é chamado uma única vez (nunca boleto em dobro)", async () => {
    const b = await billing();
    fake.impl = async () => {
      await new Promise((r) => setTimeout(r, 300));
      return issued("22222222222");
    };
    const outs = await Promise.all([emitBillingAtBank(b.id, ACTOR, { mode: "manual" }), emitBillingAtBank(b.id, ACTOR, { mode: "automatica" })]);
    expect(outs.map((o) => o.kind).sort()).toEqual(["bloqueado", "emitido"]);
    expect(outs.find((o) => o.kind === "bloqueado")?.message).toBe(EMISSION_IN_PROGRESS);
    expect(callsFor(b.id)).toBe(1);
  });

  it("recusa: nada registrado, motivo guardado, segue agendada; a varredura tenta de novo só no dia seguinte", async () => {
    const b = await billing();
    fake.impl = async (current) => {
      if (current.id === b.id) throw new Error("CEP do pagador inválido");
      throw new Error("cobrança de fora do teste");
    };
    expect(await emitBillingAtBank(b.id, ACTOR, { mode: "automatica" })).toMatchObject({ kind: "recusado", message: "O boleto não foi emitido: CEP do pagador inválido" });
    let after = await load(b.id);
    expect(after).toMatchObject({ chargeStatus: "emissao_agendada", emissionError: "CEP do pagador inválido" });
    expect(after.emissionClaimedAt).toBeUndefined();
    expect(after.externalId).toBeUndefined();

    await runBankEmissions(new Date());
    expect(callsFor(b.id)).toBe(1); // recusada hoje: espera amanhã

    fake.impl = async (current) => (current.id === b.id ? issued("33333333333") : Promise.reject(new Error("cobrança de fora do teste")));
    const tomorrow = new Date(Date.parse(`${day(1)}T12:00:00.000Z`));
    await runBankEmissions(tomorrow);
    expect(callsFor(b.id)).toBe(2);
    after = await load(b.id);
    expect(after).toMatchObject({ externalId: "33333333333", chargeStatus: "pendente" });
    expect(after.emissionError).toBeUndefined();
  });

  it("dúvida: trava a cobrança (nem o botão nem a varredura reenviam); «Registrar boleto» encerra a dúvida", async () => {
    const b = await billing();
    fake.impl = async (current) => {
      if (current.id === b.id) throw new ChargeUncertainError("A conexão caiu depois do envio.");
      throw new Error("cobrança de fora do teste");
    };
    expect(await emitBillingAtBank(b.id, ACTOR, { mode: "manual" })).toMatchObject({ kind: "duvida", message: "A conexão caiu depois do envio." });
    expect(await load(b.id)).toMatchObject({ emissionUncertain: true, chargeStatus: "desconhecido", emissionError: "A conexão caiu depois do envio." });
    expect(await emitBillingAtBank(b.id, ACTOR, { mode: "manual" })).toMatchObject({ kind: "bloqueado", message: EMISSION_UNCERTAIN });
    await runBankEmissions(new Date());
    expect(callsFor(b.id)).toBe(1);

    // Achou o boleto no Net Empresa: registra à mão e a emissão no banco termina.
    await registerBoleto({ billingId: b.id, linhaDigitavel: "23793.38128 60000.000003 00000.000000 1 00000000029000", nossoNumero: "44444444444", banco: "Bradesco" }, ACTOR);
    const after = await load(b.id);
    expect(after).toMatchObject({ provider: "manual", chargeStatus: "pendente", boleto: { nossoNumero: "44444444444" } });
    expect(after.emissionUncertain).toBeUndefined();
    expect(after.emissionError).toBeUndefined();
  });

  it("«Liberar nova emissão» (o boleto não existe no banco): volta para a emissão automática", async () => {
    const b = await billing();
    fake.impl = async () => {
      throw new ChargeUncertainError("Tempo esgotado.");
    };
    await emitBillingAtBank(b.id, ACTOR, { mode: "automatica" });
    await expect(releaseBankEmission(`${RUN}_nao_existe`, ACTOR)).rejects.toThrow("Cobrança não encontrada");
    const released = await releaseBankEmission(b.id, ACTOR);
    expect(released.chargeStatus).toBe("emissao_agendada");
    const after = await load(b.id);
    expect(after).toMatchObject({ chargeStatus: "emissao_agendada" });
    expect(after.emissionUncertain).toBeUndefined();
    expect(after.emissionError).toBeUndefined();
    await expect(releaseBankEmission(b.id, ACTOR)).rejects.toThrow("não está com a emissão em dúvida");
    fake.impl = async () => issued("55555555555");
    expect(await emitBillingAtBank(b.id, ACTOR, { mode: "automatica" })).toMatchObject({ kind: "emitido" });
    expect(callsFor(b.id)).toBe(2);
  });

  it("«Voltar para a emissão automática»: a cobrança aguardando emissão manual volta para a rotina, sem chamar o banco", async () => {
    const far = await billing({ chargeStatus: "aguardando_emissao_manual" }, 60);
    const near = await billing({ chargeStatus: "aguardando_emissao_manual" }, 10);
    await expect(scheduleBankEmission(far.id, ACTOR, { confirmedNoBoleto: false })).rejects.toThrow(EMISSION_NEEDS_CHECK);
    const out = await scheduleBankEmission(far.id, ACTOR, { confirmedNoBoleto: true });
    expect(out.emitFrom).toBe(day(60 - fake.leadDays));
    expect(await load(far.id)).toMatchObject({ chargeStatus: "emissao_agendada" });
    // Já dentro da janela: a rotina emite na próxima rodada.
    expect((await scheduleBankEmission(near.id, ACTOR, { confirmedNoBoleto: true })).emitFrom).toBe(TODAY);
    await expect(scheduleBankEmission(near.id, ACTOR, { confirmedNoBoleto: true })).rejects.toThrow("já está na emissão automática");
    expect(callsFor(far.id) + callsFor(near.id)).toBe(0);
    // Vencida não volta (o banco não registra boleto vencido); sem banco conectado, nada muda.
    const overdue = await billing({ chargeStatus: "aguardando_emissao_manual" }, -1);
    await expect(scheduleBankEmission(overdue.id, ACTOR, { confirmedNoBoleto: true })).rejects.toThrow("O vencimento é hoje ou já passou");
    const offline = await billing({ chargeStatus: "aguardando_emissao_manual" }, 30);
    fake.connected = false;
    try {
      await expect(scheduleBankEmission(offline.id, ACTOR, { confirmedNoBoleto: true })).rejects.toThrow("Nenhum banco conectado");
    } finally {
      fake.connected = true;
    }
    expect(await load(offline.id)).toMatchObject({ chargeStatus: "aguardando_emissao_manual" });
  });

  it("reserva velha (tentativa que morreu no meio) vira dúvida sem chamar o banco — também na cobrança cancelada", async () => {
    const stale = new Date(Date.now() - 10 * 60_000).toISOString();
    const open = await billing({ emissionClaimedAt: stale });
    const cancelled = await billing({ emissionClaimedAt: stale, status: "cancelada", chargeStatus: "cancelado" });
    await runBankEmissions(new Date());
    expect(await load(open.id)).toMatchObject({ emissionUncertain: true, chargeStatus: "desconhecido" });
    expect((await load(open.id)).emissionClaimedAt).toBeUndefined();
    expect((await load(open.id)).emissionError).toMatch(/parou no meio.*Confira no Net Empresa \(Mensalidade \d+ do contrato CT-/);
    expect(await load(cancelled.id)).toMatchObject({ emissionUncertain: true, chargeStatus: "cancelado", status: "cancelada" });
    expect(callsFor(open.id) + callsFor(cancelled.id)).toBe(0);

    // O botão também transforma a reserva velha em dúvida (sem ir ao banco).
    const other = await billing({ emissionClaimedAt: stale });
    expect(await emitBillingAtBank(other.id, ACTOR, { mode: "manual" })).toMatchObject({ kind: "duvida" });
    expect(callsFor(other.id)).toBe(0);
  });

  it("janela: fora dela fica agendada; prazo maior a alcança; vencida sem boleto volta para emissão manual", async () => {
    const later = await billing({}, 30); // emissão em hoje + 10 (20 dias antes)
    const overdue = await billing({ status: "vencida" }, -1);
    await runBankEmissions(new Date());
    expect(callsFor(later.id)).toBe(0);
    expect((await load(later.id)).chargeStatus).toBe("emissao_agendada");
    expect(callsFor(overdue.id)).toBe(0);
    expect((await load(overdue.id)).chargeStatus).toBe("aguardando_emissao_manual");

    fake.leadDays = 35;
    await runBankEmissions(new Date());
    expect(callsFor(later.id)).toBe(1);
    expect((await load(later.id)).chargeStatus).toBe("pendente");
  });

  it("cancelada durante a emissão: grava o boleto (existe no banco) e pede a baixa; cancelar com emissão em andamento é recusado", async () => {
    const b = await billing();
    fake.impl = async (current) => {
      await update<Billing>(COLLECTIONS.billing, current.id, billingCancellationPatch(current, ACTOR, "cancelada no meio"));
      return issued("66666666666");
    };
    const out = await emitBillingAtBank(b.id, ACTOR, { mode: "manual" });
    expect(out.kind).toBe("a_conferir");
    const after = await load(b.id);
    expect(after).toMatchObject({ status: "cancelada", chargeStatus: "cancelado", externalId: "66666666666" });
    expect(after.emissionProblems?.[0]).toMatch(/foi cancelada enquanto o boleto era registrado no banco: peça a baixa do boleto \(nosso número 66666666666\)/);

    const busy = await billing({ emissionClaimedAt: new Date().toISOString() });
    await expect(cancelBilling(busy.id, "duplicada", ACTOR)).rejects.toThrow(EMISSION_IN_PROGRESS);
    await expect(registerBoleto({ billingId: busy.id, nossoNumero: "1" }, ACTOR)).rejects.toThrow(EMISSION_IN_PROGRESS);
  });

  it("conferência do INTEROS achou diferenças: boleto registrado, a conferir, sem os dados do boleto", async () => {
    const b = await billing();
    fake.impl = async () => ({ provider: "fake", externalId: "77777777777", status: "desconhecido", problems: ["O valor do boleto difere da cobrança"], instructions: "Confira no Net Empresa." });
    const out = await emitBillingAtBank(b.id, ACTOR, { mode: "automatica" });
    expect(out).toMatchObject({ kind: "a_conferir", problems: ["O valor do boleto difere da cobrança"] });
    const after = await load(b.id);
    expect(after).toMatchObject({ externalId: "77777777777", chargeStatus: "desconhecido", emissionProblems: ["O valor do boleto difere da cobrança"] });
    expect(after.boleto).toBeUndefined();
  });

  it("antiga «aguardando emissão manual»: fora da varredura; o botão só emite com o Net Empresa conferido", async () => {
    const b = await billing({ chargeStatus: "aguardando_emissao_manual" });
    await runBankEmissions(new Date());
    expect(callsFor(b.id)).toBe(0);
    expect(await emitBillingAtBank(b.id, ACTOR, { mode: "manual" })).toMatchObject({ kind: "bloqueado", message: EMISSION_NEEDS_CHECK });
    expect(callsFor(b.id)).toBe(0);
    expect((await load(b.id)).emissionClaimedAt).toBeUndefined();
    expect(await emitBillingAtBank(b.id, ACTOR, { mode: "manual", confirmedNoBoleto: true })).toMatchObject({ kind: "emitido" });
    expect(callsFor(b.id)).toBe(1);
    expect((await load(b.id)).chargeStatus).toBe("pendente");
  });

  it("sem provedor conectado: varredura ignorada e botão recusa, sem ir ao banco", async () => {
    const b = await billing();
    fake.connected = false;
    expect(await runBankEmissions(new Date())).toMatchObject({ skipped: true, reason: "provedor de cobrança não conectado" });
    expect(await emitBillingAtBank(b.id, ACTOR, { mode: "manual" })).toMatchObject({ kind: "bloqueado" });
    expect(callsFor(b.id)).toBe(0);
  });
});

describe("muitos avisos na mesma rodada viram um só", () => {
  const OWNER = `${RUN}_dono`;
  const CONTRACT = `${RUN}_ct2`;
  const several = async (n: number, dueInDays?: number) => {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) ids.push((await billing({ contractId: CONTRACT }, dueInDays)).id);
    return ids;
  };
  const notices = async () => ((await docdb.sql()`select data from interos.notifications where data->>'userId' = ${OWNER}`) as unknown as { data: { title: string; body: string; href: string } }[]).map((r) => ({ ...r.data, body: r.data.body.replace(/\s/g, " ") }));
  const notesOf = async (ids: string[]) => Number(((await docdb.sql()`select count(*)::int n from interos.events where data->>'entityId' = any(${ids}) and data->>'type' = 'note.added'`) as unknown as { n: number }[])[0].n);

  beforeAll(async () => {
    await create<Contract>(
      COLLECTIONS.contracts,
      { clientId: CLIENT_ID, number: `CT2-${RUN}`, version: 1, status: "liberado", items: [], setupTotal: 0, monthlyTotal: 290, hardwareTotal: 0, billingDay: 10, recurrence: "mensal", termMonths: 12, signers: [], financialStatus: "aprovado", documentIds: [], ownerId: OWNER, createdBy: ACTOR.id } as never,
      CONTRACT,
    );
  });

  beforeEach(async () => {
    // Só as cobranças de cada teste vão ao banco.
    await docdb.sql()`update interos.billing set data = jsonb_set(data, '{status}', '"cancelada"') where data->>'clientId' = ${CLIENT_ID}`;
    await docdb.sql()`delete from interos.notifications where data->>'userId' = ${OWNER}`;
  });

  it("recusas: até 5, um aviso por cobrança; acima disso, um só com a quantidade, o total e os motivos", async () => {
    fake.impl = async () => Promise.reject(new Error("CEP do pagador inválido"));
    const few = await several(5);
    expect(await runBankEmissions(new Date())).toMatchObject({ refused: 5 });
    expect(await notices()).toHaveLength(5);
    for (const n of await notices()) expect(n).toMatchObject({ title: expect.stringMatching(/^Banco recusou o boleto: Mensalidade \d+ · CT2-/), body: "CEP do pagador inválido" });
    expect(await notesOf(few)).toBe(5);

    await docdb.sql()`delete from interos.notifications where data->>'userId' = ${OWNER}`;
    const many = await several(7);
    fake.impl = async (b) => Promise.reject(new Error(b.id === many[0] ? "CNPJ do pagador inválido" : "CEP do pagador inválido"));
    expect(await runBankEmissions(new Date())).toMatchObject({ refused: 7 });
    expect(await notices()).toEqual([
      expect.objectContaining({
        title: "7 boletos recusados pelo banco",
        body: "Total de R$ 2.030,00. CEP do pagador inválido (6) · CNPJ do pagador inválido (1). A emissão automática tenta de novo amanhã; corrigido o motivo, «Emitir no banco» tenta na hora. A lista está em Cobranças.",
        href: "/financeiro/cobrancas?boleto=recusado",
      }),
    ]);
    // O histórico de cada cobrança continua, uma nota por recusa.
    expect(await notesOf(many)).toBe(7);
  });

  it("vencidas sem boleto: até 5, um aviso por cobrança; acima disso, um só", async () => {
    await several(5, -1);
    expect(await runBankEmissions(new Date())).toMatchObject({ expired: 5 });
    expect((await notices()).map((n) => n.title.replace(/\d+ ·.*/, "N"))).toEqual(Array(5).fill("Venceu sem boleto: Mensalidade N"));

    await docdb.sql()`delete from interos.notifications where data->>'userId' = ${OWNER}`;
    const many = await several(8, -2);
    expect(await runBankEmissions(new Date())).toMatchObject({ expired: 8, errors: [] });
    const [notice, ...others] = await notices();
    expect(others).toEqual([]);
    expect(notice).toMatchObject({ title: "8 cobranças venceram sem boleto", href: "/financeiro/cobrancas?status=vencida&boleto=sem_boleto" });
    expect(notice.body).toContain("Total de R$ 2.320,00, sem o boleto registrado no banco.");
    expect(await notesOf(many)).toBe(8);
    for (const id of many) expect((await load(id)).chargeStatus).toBe("aguardando_emissao_manual");
    // Prazo vencido: nada é marcado, e a rodada seguinte faz.
    const [late] = await several(1, -1);
    expect(await runBankEmissions(new Date(), { deadline: Date.now() })).toMatchObject({ expired: 0 });
    expect((await load(late)).chargeStatus).toBe("emissao_agendada");
  });
});
