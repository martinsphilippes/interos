/**
 * Cobrança sem contrato de ponta a ponta no banco de dados (npm run test:db), com um provedor de cobrança de mentira:
 * criar, repetir, emitir o boleto, mensagem ao cliente, lista, escopo pelo vendedor do cliente, portal, nota, baixa,
 * estorno e cancelamento. Tudo com prefixo próprio, apagado no fim.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Billing, Client, CurrentUser } from "@/domain/types";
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

const { create, getById, list } = await import("@/server/db");
const { closeDocdb, docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { addDaysKey } = await import("@/domain/readjustment");
const { todayKey } = await import("@/server/finance/billing");
const { createStandaloneBillings } = await import("@/server/finance/standalone");
const { emitBillingAtBank } = await import("@/server/finance/bank-emission");
const { cancelBilling, registerPayment, reversePayment } = await import("@/server/finance/service");
const { defaultBillingMessage, billingEmailSubject, loadBillingMessageContext } = await import("@/server/finance/billing-message");
const { assertBillingAccess, assertClientBillingAccess, assertClientContractsAccess, filterBillingsByContracts, visibleContractIds } = await import("@/server/finance/access");
const { listBillings } = await import("@/server/finance/queries");
const { getInvoiceIssueData } = await import("@/server/finance/invoices");
const { previewBulkEmission } = await import("@/server/finance/bulk");
const { previewBillingReminders } = await import("@/server/finance/regua");
const { createMessagePortalLink, loadPortalForToken } = await import("@/server/portal/service");

const RUN = `sb${process.pid.toString(36)}${process.hrtime.bigint().toString(36).slice(-5)}`;
const ACTOR = { id: `${RUN}_fin`, name: "Financeiro Teste" };
const [CLIENT, GONE, SELLER] = [`${RUN}_cli`, `${RUN}_gone`, `${RUN}_vend`];
const ADMIN = { ...ACTOR, role: "admin", isAdmin: true, isManager: true, departmentId: "financeiro" } as unknown as CurrentUser;
const DUE = addDaysKey(todayKey(), 7);
const input = { clientId: CLIENT, description: "Consultoria fiscal", type: "servico" as const, amount: 350, dueDate: DUE, months: 1 };
const load = async (id: string) => (await getById<Billing>(COLLECTIONS.billing, id))!;

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  process.env.NEXT_PUBLIC_APP_URL ||= "https://interos.test";
  const base = { legalName: `AVULSO ${RUN} LTDA`, tradeName: `Avulso ${RUN}`, document: "35176948000187", mrr: 0, tags: [], whatsapp: "5588999990000", ownerSalesId: SELLER };
  await create<Client>(COLLECTIONS.clients, { ...base, status: "ativo", address: { street: "Rua A", number: "1", district: "Centro", city: "Fortaleza", state: "CE", zip: "60000000" } } as never, CLIENT);
  await create<Client>(COLLECTIONS.clients, { ...base, status: "cancelado" } as never, GONE);
  fake.impl = async (b) => ({ provider: "fake", externalId: `9${b.id.length}`, status: "pendente", boleto: { linhaDigitavel: "23793.38128 1", nossoNumero: "12345678901", codigoBarras: "2379", banco: "Bradesco", emitidoEm: new Date().toISOString() } });
});

afterAll(async () => {
  const sql = docdb.sql();
  const like = `${RUN}%`;
  await sql`delete from interos.notifications where data->>'entityId' in (select id from interos.billing where data->>'clientId' like ${like}) or data->>'userId' like ${like}`;
  await sql`delete from interos.portal_links where data->>'clientId' like ${like}`;
  await sql`delete from interos.events where data->>'clientId' like ${like}`;
  await sql`delete from interos.billing where data->>'clientId' like ${like}`;
  await sql`delete from interos.clients where id like ${like}`;
  await closeDocdb();
});

describe("cobrança sem contrato", () => {
  let b: Billing;

  it("cria só com o cliente, com número próprio; pedido repetido, cliente cancelado e data passada são recusados", async () => {
    [b] = await createStandaloneBillings(input, ACTOR);
    b = await load(b.id);
    expect(b).toMatchObject({ clientId: CLIENT, amount: 350, status: "aberta", chargeStatus: "emissao_agendada", description: "Consultoria fiscal", competence: DUE.slice(0, 7) });
    expect(b.contractId).toBeUndefined();
    expect(b.installment).toBeUndefined();
    expect(b.reference).toMatch(/^AV-\d{4}-\d{4}$/);
    await expect(createStandaloneBillings(input, ACTOR)).rejects.toThrow(`já tem a cobrança ${b.reference}`);
    await expect(createStandaloneBillings({ ...input, clientId: GONE }, ACTOR)).rejects.toThrow("Cliente cancelado");
    await expect(createStandaloneBillings({ ...input, dueDate: addDaysKey(todayKey(), -1) }, ACTOR)).rejects.toThrow("passado");
  });

  it("por meses: uma cobrança por mês com o mesmo número", async () => {
    const many = await createStandaloneBillings({ ...input, description: "Suporte mensal", months: 3 }, ACTOR);
    expect(many.map((x) => x.installment)).toEqual([1, 2, 3]);
    expect(new Set(many.map((x) => x.reference)).size).toBe(1);
    expect(many[0].reference).not.toBe(b.reference);
    expect(new Set(many.map((x) => x.competence)).size).toBe(3);
  });

  it("boleto no banco sem contrato, e a prévia do lote aceita a cobrança", async () => {
    const preview = await previewBulkEmission(ADMIN, [b.id]);
    expect(JSON.stringify(preview)).toContain(b.reference);
    expect(JSON.stringify(preview)).not.toContain("Contrato da cobrança não encontrado");
    expect(await emitBillingAtBank(b.id, ACTOR, { mode: "manual" })).toMatchObject({ kind: "emitido" });
    expect((await load(b.id)).boleto?.nossoNumero).toBe("12345678901");
  });

  it("mensagem ao cliente diz o que é cobrado e não fala em contrato", async () => {
    const ctx = await loadBillingMessageContext(b.id);
    expect(ctx.phone).toContain("99999-0000");
    const text = defaultBillingMessage(ctx, { includeBoleto: true });
    expect(text).toContain("Consultoria fiscal");
    expect(`${text} ${billingEmailSubject(ctx, { includeBoleto: true })}`).not.toMatch(/undefined|null|contrato/i);
  });

  it("aparece na lista; no escopo recortado, só para o vendedor do cliente", async () => {
    const { rows } = await listBillings({ clientId: CLIENT, tab: "todas" } as never, {});
    expect(rows.find((r) => r.id === b.id)).toMatchObject({ contractNumber: b.reference });
    const seller = await visibleContractIds({ userIds: new Set([SELLER]) } as never);
    const other = await visibleContractIds({ userIds: new Set([`${RUN}_outro`]) } as never);
    expect(filterBillingsByContracts([b], seller)).toHaveLength(1);
    expect(filterBillingsByContracts([b], other)).toHaveLength(0);
    await expect(assertBillingAccess(ADMIN, b.id)).resolves.toMatchObject({ id: b.id });
    await expect(assertClientContractsAccess(ADMIN, CLIENT)).resolves.toEqual([]);
    const nobody = { id: `${RUN}_x`, name: "X", role: "viewer", isAdmin: false, isManager: false } as unknown as CurrentUser;
    await expect(assertBillingAccess(nobody, b.id)).rejects.toThrow();
    await expect(assertClientBillingAccess(nobody, CLIENT)).rejects.toThrow();
  });

  it("portal do cliente mostra a cobrança mesmo sem contrato", async () => {
    const link = await createMessagePortalLink({ clientId: CLIENT, contractId: undefined, label: "teste" }, ACTOR);
    const page = await loadPortalForToken(link!.url.split("/").pop()!);
    expect(page?.content.contracts).toEqual([]);
    expect(page?.content.billings.find((x) => x.contractNumber === b.reference)).toMatchObject({ typeLabel: "Consultoria fiscal", standalone: true, amount: 350 });
  });

  it("nota fiscal, régua, baixa e estorno funcionam sem contrato", async () => {
    const issue = await getInvoiceIssueData(b.id);
    expect(issue.contractNumber).toBe(b.reference);
    expect(issue.description).toContain("Consultoria fiscal");
    expect(issue.description).not.toContain("contrato");
    await expect(previewBillingReminders()).resolves.toBeTruthy();
    await registerPayment({ billingId: b.id, amount: 350, method: "pix", paidAt: todayKey() } as never, ACTOR);
    expect((await load(b.id)).status).toBe("paga");
    await reversePayment({ billingId: b.id, reason: "lançado por engano" }, ACTOR);
    expect((await load(b.id)).status).toBe("aberta");
    const events = (await list<{ id: string; description?: string; title: string } & Billing>(COLLECTIONS.events, { where: [["clientId", "==", CLIENT]] })) as unknown as { title: string; description?: string }[];
    expect(events.map((e) => `${e.title} ${e.description ?? ""}`).join("\n")).not.toMatch(/undefined|contrato null/i);
  });

  it("cancela, e a mesma cobrança pode ser criada de novo", async () => {
    await cancelBilling(b.id, "cliente desistiu", ACTOR);
    expect((await load(b.id)).status).toBe("cancelada");
    await expect(createStandaloneBillings(input, ACTOR)).resolves.toHaveLength(1);
  });
});
