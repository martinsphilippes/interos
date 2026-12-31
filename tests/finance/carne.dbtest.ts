/**
 * Carnê no banco de dados (npm run test:db), com um provedor de cobrança de mentira (nada sai para a rede): o preparo
 * cria só os meses que faltam e marca as folhas, a rotina de cobranças não duplica depois, a folha recusada fica para
 * depois, cancelar avisa para recolher o papel e desfazer devolve os boletos ao envio.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Billing, Client, Contract, Notification } from "@/domain/types";

vi.mock("@/server/integrations/billing-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/integrations/billing-provider")>();
  let n = 0;
  const provider = {
    name: "bradesco",
    createCharge: async () => {
      const nossoNumero = String(71_000_000_000 + ++n);
      return { provider: "bradesco", externalId: nossoNumero, status: "pendente" as const, boleto: { linhaDigitavel: `23793 ${nossoNumero}`, nossoNumero, codigoBarras: `2379${nossoNumero}`, banco: "Bradesco", emitidoEm: new Date().toISOString() } };
    },
    chargeProblems: async (items: unknown[]) => items.map(() => ({ billing: [], clientMissing: [] })),
    getChargeStatus: async () => "pendente" as const,
    cancelCharge: async () => ({ ok: true }),
    handleWebhook: async () => ({ handled: false, billingIds: [], message: "" }),
  };
  return { ...actual, billingProviderConnected: () => true, getBillingProvider: () => provider };
});

const { create, getById, list } = await import("@/server/db");
const { docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { carnesOf } = await import("@/domain/carne");
const { addDaysKey } = await import("@/domain/readjustment");
const { carnePdf, prepareCarne, previewCarne, undoCarne } = await import("@/server/finance/carne");
const { emitBillingAtBank } = await import("@/server/finance/bank-emission");
const { cancelBilling, generateNextBillings } = await import("@/server/finance/service");
const { dueIso, todayKey } = await import("@/server/finance/billing");

const RUN = `cr${Date.now().toString(36)}`;
const ACTOR = { id: `${RUN}_fin`, name: "Financeiro Teste" };
const [CLIENT, CONTRACT] = [`${RUN}_cli`, `${RUN}_ct`];
const all = async () => (await list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", CONTRACT]] })).sort((a, b) => a.installment! - b.installment!);

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  await create<Client>(COLLECTIONS.clients, { legalName: `Carnê ${RUN} LTDA`, tradeName: `Carnê ${RUN}`, status: "ativo", mrr: 0, tags: [] } as never, CLIENT);
  await create<Contract>(COLLECTIONS.contracts, { clientId: CLIENT, number: `CT-${RUN}`, version: 1, status: "liberado", items: [], setupTotal: 0, monthlyTotal: 150, hardwareTotal: 0, billingDay: 5, recurrence: "mensal", termMonths: 0, signers: [], financialStatus: "aprovado", documentIds: [], createdBy: ACTOR.id, ownerId: ACTOR.id } as never, CONTRACT);
  const due = addDaysKey(todayKey(), 10);
  await create<Billing>(COLLECTIONS.billing, { clientId: CLIENT, contractId: CONTRACT, type: "mensalidade", competence: due.slice(0, 7), installment: 1, amount: 150, dueDate: dueIso(due), status: "aberta", chargeStatus: "emissao_agendada" } as never, `${RUN}_b1`);
});

afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.notifications where data->>'userId' like ${`${RUN}%`} or data->>'entityId' in (select id from interos.billing where data->>'clientId' = ${CLIENT})`;
  for (const table of ["events", "timeline_events", "billing", "contracts"]) await sql`delete from interos.${sql(table)} where data->>'clientId' = ${CLIENT}`;
  await sql`delete from interos.clients where id = ${CLIENT}`;
});

describe("carnê do contrato", () => {
  let carneId = "";
  it("a prévia não grava; o preparo cria os meses que faltam, uma vez só, e marca as folhas em ordem", async () => {
    expect((await previewCarne({ contractId: CONTRACT, months: 6 })).toCreate).toBe(5);
    expect(await all()).toHaveLength(1);
    const r = await prepareCarne({ contractId: CONTRACT, months: 6 }, ACTOR);
    carneId = r.carneId;
    const billings = await all();
    expect(billings.map((b) => [b.installment, b.carne?.sheet, b.carne?.total, b.amount])).toEqual([1, 2, 3, 4, 5, 6].map((n) => [n, n, 6, 150]));
    expect(new Set(billings.map((b) => b.competence)).size).toBe(6);
    expect((await generateNextBillings(CONTRACT, ACTOR, { horizonMonths: 3 })).created).toEqual([]);
  });

  it("só imprime com todos os boletos; o que falta aparece no contrato", async () => {
    const [first, ...rest] = await all();
    expect((await emitBillingAtBank(first.id, ACTOR, { mode: "manual" })).kind).toBe("emitido");
    await expect(carnePdf(CONTRACT, carneId)).rejects.toThrow("faltam 5 boletos");
    expect(carnesOf(await all())[0].missing).toEqual(rest.map((b) => b.id));
    for (const b of rest) await emitBillingAtBank(b.id, ACTOR, { mode: "manual" });
    expect(carnesOf(await all())[0].missing).toEqual([]);
  });

  it("carnê maior depois aproveita os boletos e cria só os novos", async () => {
    const p = await previewCarne({ contractId: CONTRACT, months: 8 });
    expect([p.toCreate, p.sheets.filter((s) => s.ready).length]).toEqual([2, 6]);
    expect(p.warnings.join()).toContain("outro carnê");
  });

  it("cancelar uma folha avisa para recolher o papel", async () => {
    const last = (await all())[5];
    await cancelBilling(last.id, "teste do carnê", ACTOR);
    const notices = await list<Notification>(COLLECTIONS.notifications, { where: [["userId", "==", ACTOR.id]] });
    expect(notices.map((n) => n.title)).toContain(`Recolher o carnê do cliente · CT-${RUN}`);
    expect(carnesOf(await all())[0]).toMatchObject({ cancelled: 1, open: { length: 5 } });
  });

  it("desfazer tira a marca e mantém os boletos", async () => {
    await undoCarne(CONTRACT, carneId, ACTOR);
    const first = (await getById<Billing>(COLLECTIONS.billing, `${RUN}_b1`))!;
    expect(first.carne).toBeUndefined();
    expect(first.boleto?.nossoNumero).toBeTruthy();
    await expect(undoCarne(CONTRACT, carneId, ACTOR)).rejects.toThrow("Carnê não encontrado");
  });
});
