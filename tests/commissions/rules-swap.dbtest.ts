/**
 * Troca de regra de comissão no banco (npm run test:db): trocar, reaplicar ou desfazer uma regra nunca paga duas vezes a
 * mesma parcela nem deixa a pendente perdida pelo caminho. Vale para o vendedor e para o escritório parceiro.
 *
 * Isolamento: vendedor, escritório, cliente, produto, contrato, cobranças, regras, versões, comissões e títulos têm
 * prefixo próprio e são apagados; as regras que já estavam ativas no banco ficam desligadas durante o teste.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docdb } from "@/server/docdb";
import { create, list, update } from "@/server/db";
import { COLLECTIONS, type Billing, type Client, type Commission, type Contract, type Payable, type Product, type User } from "@/domain/types";
import type { PartnerOffice } from "@/domain/partners/types";
import { ruleInputSchema } from "@/server/commissions/schemas";
import { reconcileCommissions } from "@/server/commissions/engine";
import { reverseCommission, saveCommissionRule, setCommissionRuleActive } from "@/server/commissions/service";

const RUN = `csw${Date.now().toString(36)}`;
const ACTOR = { id: `${RUN}_adm`, name: "Troca de regra" };
const SELLER = `${RUN}_seller`;
const OFFICE = `${RUN}_office`;
const CLIENT = `${RUN}_cli`;
const PRODUCT = `${RUN}_prod`;
const CONTRACT = `${RUN}_ct`;
const iso = (d: string) => `${d}T12:00:00.000Z`;
const RETRO = { applyToPending: true };
let paused: string[] = [];
const ruleIds: string[] = [];

const input = (over: Record<string, unknown>) =>
  ruleInputSchema.parse({
    name: `Regra ${RUN}`,
    scope: "vendedor",
    userId: SELLER,
    revenueType: "recorrencia",
    productId: PRODUCT,
    mode: "percentual",
    value: 25,
    trigger: "pagamento",
    baseSource: "contratado",
    minTenureDays: 0,
    recurringCompetences: 3,
    releaseInstallment: 1,
    overridesDefault: true,
    active: true,
    reason: "teste de troca de regra",
    ...over,
  });

async function save(over: Record<string, unknown>, options = RETRO): Promise<string> {
  const { rule } = await saveCommissionRule(input(over), ACTOR, options);
  if (!ruleIds.includes(rule.id)) ruleIds.push(rule.id);
  await reconcileCommissions({ contractIds: [CONTRACT], actor: ACTOR });
  return rule.id;
}

/** Comissões vivas: "parcela:valor:regra", na ordem das parcelas. */
async function live(revenueType: string, office = false): Promise<string[]> {
  const all = await list<Commission>(COLLECTIONS.commissions, { where: [["contractId", "==", CONTRACT]] });
  return all
    .filter((c) => c.revenueType === revenueType && Boolean(c.officeId) === office && c.status !== "cancelada" && c.status !== "estornada")
    .map((c) => `${c.slot}:${c.amount}:${c.ruleSnapshot?.name}`)
    .sort();
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  const sql = docdb.sql();
  paused = ((await sql`select id from interos.commission_rules where (data->>'active')::boolean`) as unknown as { id: string }[]).map((r) => r.id);
  if (paused.length) await sql`update interos.commission_rules set data = jsonb_set(data, '{active}', 'false') where id = any(${paused})`;
  await create<User>(COLLECTIONS.users, { name: `Vendedor ${RUN}`, email: `${RUN}@teste.local`, role: "vendas", departmentId: "vendas", active: true } as never, SELLER);
  await create<PartnerOffice>(COLLECTIONS.partnerOffices, { name: `Escritório ${RUN}`, cnpj: "11222333000181", status: "ativo" } as never, OFFICE);
  await create<Client>(COLLECTIONS.clients, { legalName: `Cliente ${RUN}`, tradeName: `Cliente ${RUN}`, document: "35176948000187", status: "ativo", mrr: 0, tags: [] } as never, CLIENT);
  await create<Product>(COLLECTIONS.products, { name: `ERP ${RUN}`, category: "erp", setupPrice: 600, monthlyPrice: 400, hardwarePrice: 0, billingType: "ambos", commission: { setupPct: 0, recurringPct: 0, hardwarePct: 0, recurringReleaseInstallment: 1 }, active: true, order: 99 } as never, PRODUCT);
  await create<Contract>(
    COLLECTIONS.contracts,
    {
      clientId: CLIENT,
      number: CONTRACT.toUpperCase(),
      version: 1,
      status: "liberado",
      items: [{ productId: PRODUCT, productName: `ERP ${RUN}`, quantity: 1, setupValue: 600, monthlyValue: 400, hardwareValue: 0, discountPct: 0 }],
      setupTotal: 600,
      setupInstallments: 3,
      monthlyTotal: 400,
      hardwareTotal: 0,
      billingDay: 10,
      firstDueDate: iso("2026-02-10"),
      recurrence: "mensal",
      termMonths: 12,
      startDate: iso("2026-01-20"),
      signedAt: iso("2026-01-20"),
      releasedAt: iso("2026-01-20"),
      signers: [],
      financialStatus: "aprovado",
      documentIds: [],
      sellerId: SELLER,
      partnerOfficeId: OFFICE,
      createdAt: iso("2026-01-20"),
      updatedAt: iso("2026-01-20"),
    } as never,
    CONTRACT,
  );
  // Pagas: as três parcelas da adesão e as duas primeiras mensalidades.
  const paid = async (type: "setup" | "mensalidade", n: number, amount: number) => {
    const due = iso(`2026-0${n + 1}-10`);
    await create<Billing>(COLLECTIONS.billing, { clientId: CLIENT, contractId: CONTRACT, type, competence: due.slice(0, 7), installment: n, amount, dueDate: due, status: "paga", paidAt: due, paidAmount: amount } as never, `${CONTRACT}_${type}${n}`);
  };
  for (const n of [1, 2, 3]) await paid("setup", n, 200);
  for (const n of [1, 2]) await paid("mensalidade", n, 400);
});

afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.payables where data->'sourceIds'->>'contractId' = ${CONTRACT}`;
  await sql`delete from interos.commissions where data->>'contractId' = ${CONTRACT}`;
  await sql`delete from interos.billing where data->>'contractId' = ${CONTRACT}`;
  await sql`delete from interos.contracts where id = ${CONTRACT}`;
  await sql`delete from interos.commission_rule_versions where data->>'ruleId' = any(${ruleIds})`;
  await sql`delete from interos.commission_rules where id = any(${ruleIds})`;
  if (paused.length) await sql`update interos.commission_rules set data = jsonb_set(data, '{active}', 'true') where id = any(${paused})`;
  await sql`delete from interos.suppliers where data->>'name' like ${`%${RUN}%`}`;
  await sql`delete from interos.products where id = ${PRODUCT}`;
  await sql`delete from interos.clients where id = ${CLIENT}`;
  await sql`delete from interos.partner_offices where id = ${OFFICE}`;
  await sql`delete from interos.users where id = ${SELLER}`;
});

describe("troca de regra", () => {
  let a = "";
  let b = "";

  it("a regra nova não paga de novo a mensalidade já comissionada; só a pendente passa para ela", async () => {
    a = await save({ name: "Regra A" });
    expect(await live("recorrencia")).toEqual(["m1:100:Regra A", "m2:100:Regra A", "m3:100:Regra A"]);
    b = await save({ name: "Regra B", value: 10, priority: 1 });
    expect(await live("recorrencia")).toEqual(["m1:100:Regra A", "m2:100:Regra A", "m3:40:Regra B"]);
    await setCommissionRuleActive(a, false, "trocada pela B", ACTOR, RETRO);
    expect(await live("recorrencia")).toEqual(["m1:100:Regra A", "m2:100:Regra A", "m3:40:Regra B"]);
  });

  it("desfeita a troca, a pendente volta para a regra anterior em vez de ficar cancelada", async () => {
    await setCommissionRuleActive(a, true, "troca desfeita", ACTOR, RETRO);
    await setCommissionRuleActive(b, false, "troca desfeita", ACTOR, RETRO);
    expect(await live("recorrencia")).toEqual(["m1:100:Regra A", "m2:100:Regra A", "m3:100:Regra A"]);
    const m3 = (await list<Commission>(COLLECTIONS.commissions, { where: [["contractId", "==", CONTRACT]] })).find((c) => c.slot === "m3" && c.ruleId === a)!;
    expect(m3.status).toBe("prevista");
    expect(m3.cancelReason).toBeUndefined();
    expect(m3.history?.at(-1)?.note).toContain("Retomada");
  });

  it("a cancelada por uma pessoa não volta sozinha", async () => {
    const m3 = (await list<Commission>(COLLECTIONS.commissions, { where: [["contractId", "==", CONTRACT]] })).find((c) => c.slot === "m3" && c.ruleId === a)!;
    await reverseCommission(m3.id, "combinado com o vendedor", ACTOR);
    await reconcileCommissions({ contractIds: [CONTRACT], actor: ACTOR });
    expect(await live("recorrencia")).toEqual(["m1:100:Regra A", "m2:100:Regra A"]);
  });

  it("a adesão comissionada inteira não volta parcela a parcela, nem na mesma regra", async () => {
    const setup = { name: "Adesão", revenueType: "setup", value: 10, recurringCompetences: null };
    const id = await save(setup);
    expect(await live("setup")).toEqual(["s1:60:Adesão"]);
    await save({ ...setup, id, baseSource: "recebido" });
    expect(await live("setup")).toEqual(["s1:60:Adesão"]);
    await save({ ...setup, name: "Adesão nova", baseSource: "recebido", priority: 1 });
    expect(await live("setup")).toEqual(["s1:60:Adesão"]);
  });

  it("regra cumulativa continua somando", async () => {
    await save({ name: "Extra", value: 5, overridesDefault: false, priority: 0 });
    expect(await live("recorrencia")).toEqual(["m1:100:Regra A", "m1:20:Extra", "m2:100:Regra A", "m2:20:Extra", "m3:20:Extra"]);
  });
});

describe("troca de regra do escritório parceiro", () => {
  it("vale à parte da comissão do vendedor, e a troca também não paga em dobro", async () => {
    const seller = await live("recorrencia");
    await save({ name: "Escritórios", scope: "parceiro", userId: undefined, value: 10 });
    expect(await live("recorrencia", true)).toEqual(["m1:40:Escritórios", "m2:40:Escritórios", "m3:40:Escritórios"]);
    await save({ name: "Exceção", scope: "escritorio", officeId: OFFICE, userId: undefined, value: 20 });
    expect(await live("recorrencia", true)).toEqual(["m1:40:Escritórios", "m2:40:Escritórios", "m3:80:Exceção"]);
    expect(await live("recorrencia")).toEqual(seller);
  });

  it("estorno de comissão já paga: o valor a recuperar fica em nome do escritório, não de um colaborador", async () => {
    const m1 = (await list<Commission>(COLLECTIONS.commissions, { where: [["contractId", "==", CONTRACT]] })).find((c) => c.officeId && c.slot === "m1")!;
    const paid = (await list<Payable>(COLLECTIONS.payables)).find((p) => p.id === m1.payableId)!;
    await update<Payable>(COLLECTIONS.payables, paid.id, { status: "pago" });
    await update<Commission>(COLLECTIONS.commissions, m1.id, { status: "paga" });
    const { reversalPayableId } = await reverseCommission(m1.id, "cliente desistiu", ACTOR);
    const back = (await list<Payable>(COLLECTIONS.payables)).find((p) => p.id === reversalPayableId)!;
    expect(back).toMatchObject({ creditorType: "fornecedor", creditorId: paid.creditorId, creditorName: paid.creditorName, amount: -40 });
  });
});
