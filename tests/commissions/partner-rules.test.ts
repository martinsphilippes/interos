/**
 * Comissão de escritório parceiro (Portal do Contador, D4 e D-C4; docs/portal-contador/03-especificacao.md, seção 7.4):
 * regras puras do motor (src/server/commissions/rules.ts) e a visibilidade (access.ts).
 * - as famílias de regra nunca se misturam (vendedor × escritório) e o padrão do produto só vale para vendedor;
 * - exceção do escritório > todos os escritórios, com "soma" como nas regras internas;
 * - gatilho "licença aplicada pelo ERP" (D-C4);
 * - teto por contrato;
 * - vendedor e gestor nunca veem a comissão do escritório; a visão "todas" (Financeiro), sim.
 */
import { describe, expect, it } from "vitest";
import type { Billing, CommissionRule, Contract, Product } from "@/domain/types";
import { commissionOwnerId } from "@/domain/commissions";
import { capAmounts, describeSnapshot, evaluateSlot, planSlots, resolveRules, snapshotRule, type RuleContext } from "@/server/commissions/rules";
import { buildCommissionVisibility, commissionAllowed } from "@/server/commissions/access";

const STAMP = "2026-06-01T12:00:00.000Z";

function rule(over: Partial<CommissionRule> & { id: string }): CommissionRule {
  return {
    organizationId: "intercert",
    createdAt: STAMP,
    updatedAt: STAMP,
    name: over.id,
    revenueType: "recorrencia",
    mode: "percentual",
    value: 10,
    releaseCondition: "parcela",
    active: true,
    trigger: "pagamento",
    baseSource: "contratado",
    recurringCompetences: 12,
    releaseInstallment: 1,
    overridesDefault: true,
    ...over,
  } as CommissionRule;
}

const ctx = (over: Partial<RuleContext> = {}): RuleContext => ({ contractId: "k1", sellerId: "u_vendedor", productId: "p_gestao", revenueType: "recorrencia", saleDate: "2026-06-01", ...over });
const ids = (snaps: { id: string }[]) => snaps.map((s) => s.id);

const product = { id: "p_gestao", name: "Gestão", category: "software", commission: { setupPct: 5, recurringPct: 20, hardwarePct: 0, recurringReleaseInstallment: 1 } } as unknown as Product;

describe("famílias de regra", () => {
  const rules = [rule({ id: "vend_padrao", scope: "padrao" }), rule({ id: "esc_todos", scope: "parceiro" }), rule({ id: "vend_ana", scope: "vendedor", userId: "u_vendedor" })];

  it("regra de escritório nunca vale para vendedor, e a de vendedor nunca vale para escritório", () => {
    expect(ids(resolveRules(rules, ctx({ beneficiary: "vendedor" }), product))).toEqual(["vend_ana"]);
    expect(ids(resolveRules(rules, ctx({ beneficiary: "escritorio", officeId: "of_alfa" }), product))).toEqual(["esc_todos"]);
  });

  it("o padrão do cadastro do produto só vale para vendedor: escritório sem regra própria não recebe", () => {
    expect(ids(resolveRules([], ctx(), product))).toEqual(["produto:p_gestao"]);
    expect(resolveRules([], ctx({ beneficiary: "escritorio", officeId: "of_alfa" }), product)).toEqual([]);
    expect(resolveRules([rule({ id: "vend_padrao", scope: "padrao" })], ctx({ beneficiary: "escritorio", officeId: "of_alfa" }), product)).toEqual([]);
  });

  it("exceção do escritório substitui a de todos os escritórios só para aquele escritório", () => {
    const partner = [rule({ id: "esc_todos", scope: "parceiro", value: 10 }), rule({ id: "esc_alfa", scope: "escritorio", officeId: "of_alfa", value: 15 })];
    expect(ids(resolveRules(partner, ctx({ beneficiary: "escritorio", officeId: "of_alfa" }), product))).toEqual(["esc_alfa"]);
    expect(ids(resolveRules(partner, ctx({ beneficiary: "escritorio", officeId: "of_beta" }), product))).toEqual(["esc_todos"]);
  });

  it("exceção que soma (overridesDefault false) compõe com a de todos os escritórios", () => {
    const partner = [rule({ id: "esc_todos", scope: "parceiro" }), rule({ id: "esc_alfa_extra", scope: "escritorio", officeId: "of_alfa", value: 2, overridesDefault: false })];
    expect(ids(resolveRules(partner, ctx({ beneficiary: "escritorio", officeId: "of_alfa" }), product))).toEqual(["esc_alfa_extra", "esc_todos"]);
  });

  it("produto da regra de escritório: a específica vence a geral", () => {
    const partner = [rule({ id: "esc_todos", scope: "parceiro" }), rule({ id: "esc_todos_gestao", scope: "parceiro", productId: "p_gestao", value: 12 })];
    expect(ids(resolveRules(partner, ctx({ beneficiary: "escritorio", officeId: "of_alfa" }), product))).toEqual(["esc_todos_gestao"]);
    expect(ids(resolveRules(partner, ctx({ beneficiary: "escritorio", officeId: "of_alfa", productId: "p_outro" }), product))).toEqual(["esc_todos"]);
  });

  it("regra inativa ou fora da vigência não vale", () => {
    const partner = [rule({ id: "esc_inativa", scope: "parceiro", active: false }), rule({ id: "esc_futura", scope: "parceiro", validFrom: "2027-01-01" })];
    expect(resolveRules(partner, ctx({ beneficiary: "escritorio", officeId: "of_alfa" }), product)).toEqual([]);
  });
});

describe("gatilho licença aplicada pelo ERP (D-C4)", () => {
  const contract = {
    id: "k1",
    organizationId: "intercert",
    createdAt: "2026-06-01T12:00:00.000Z",
    updatedAt: STAMP,
    clientId: "c1",
    number: "CT-1",
    status: "liberado",
    items: [{ productId: "p_gestao", productName: "Gestão", quantity: 1, setupValue: 0, monthlyValue: 300, hardwareValue: 0, discountPct: 0 }],
    setupTotal: 0,
    monthlyTotal: 300,
    hardwareTotal: 0,
    billingDay: 10,
    firstDueDate: "2026-07-10T12:00:00.000Z",
    recurrence: "mensal",
    termMonths: 12,
    endDate: "2027-06-10T12:00:00.000Z",
  } as unknown as Contract;
  const paidM1 = { id: "b1", contractId: "k1", clientId: "c1", type: "mensalidade", installment: 1, competence: "2026-07", amount: 300, dueDate: "2026-07-10T12:00:00.000Z", status: "paga", paidAt: "2026-07-09T12:00:00.000Z" } as Billing;
  const partnerRule = snapshotRule(rule({ id: "esc_todos", scope: "parceiro", trigger: "licenca_aplicada", recurringCompetences: 3 }));
  const item = { productId: "p_gestao", productName: "Gestão", quantity: 1, setupValue: 0, monthlyValue: 300, hardwareValue: 0, grossSetupValue: 0, grossMonthlyValue: 300, grossHardwareValue: 0, discountPct: 0 };
  const specs = planSlots(partnerRule, item, contract, { setupTotal: 0, monthlyTotal: 300, hardwareTotal: 0 }, [paidM1]);
  const now = new Date("2026-07-20T12:00:00.000Z");

  it("sem a licença aplicada, a mensalidade paga não basta: fica prevista, aguardando o ERP", () => {
    expect(specs.map((s) => s.slot)).toEqual(["m1", "m2", "m3"]);
    const ev = evaluateSlot({ rule: partnerRule, spec: specs[0], item, contract, billings: [paidM1], saleDate: contract.createdAt, now });
    expect(ev.status).toBe("prevista");
    expect(ev.waiting).toContain("licença aplicada pelo ERP");
    expect(ev.amount).toBe(30);
  });

  it("com a licença aplicada e a mensalidade paga: elegível na data mais tardia das duas", () => {
    const ev = evaluateSlot({ rule: partnerRule, spec: specs[0], item, contract, billings: [paidM1], saleDate: contract.createdAt, now, licenseAppliedAt: "2026-07-15T12:00:00.000Z" });
    expect(ev.status).toBe("liberada");
    expect(ev.eligibleAt).toBe("2026-07-15T12:00:00.000Z");
  });

  it("licença aplicada, mas a mensalidade ainda não paga: continua esperando o recebimento", () => {
    const ev = evaluateSlot({ rule: partnerRule, spec: specs[1], item, contract, billings: [paidM1], saleDate: contract.createdAt, now, licenseAppliedAt: "2026-07-15T12:00:00.000Z" });
    expect(ev.status).toBe("prevista");
    expect(ev.waiting).toContain("2ª mensalidade");
  });
});

describe("teto por contrato", () => {
  it("as adquiridas consomem primeiro; a que cruza o teto fica com a sobra; as seguintes, zero", () => {
    expect(capAmounts(100, 0, [40, 40, 40])).toEqual([40, 40, 20]);
    expect(capAmounts(100, 90, [40, 40])).toEqual([10, 0]);
    expect(capAmounts(100, 120, [40])).toEqual([0]);
    expect(capAmounts(100, 0, [33.33, 33.33, 33.33, 33.33])).toEqual([33.33, 33.33, 33.33, 0.01]);
  });

  it("a regra guarda o teto e a descrição o mostra; sem teto, null", () => {
    const capped = snapshotRule(rule({ id: "esc", scope: "parceiro", maxAmount: 100 }));
    expect(capped.maxAmount).toBe(100);
    expect(describeSnapshot(capped)).toMatch(/teto de R\$\s?100,00 por contrato/);
    expect(snapshotRule(rule({ id: "esc2", scope: "parceiro" })).maxAmount).toBeNull();
  });
});

describe("visibilidade", () => {
  const partnerCommission = { userId: "", officeId: "of_alfa" };
  const sellerCommission = { userId: "u_vendedor" };

  it("o dono da comissão do escritório é o escritório", () => {
    expect(commissionOwnerId(partnerCommission)).toBe("escritorio:of_alfa");
    expect(commissionOwnerId(sellerCommission)).toBe("u_vendedor");
  });

  it("vendedor (próprias) e gestor (equipe) nunca veem a do escritório; a visão de todas (Financeiro), sim", () => {
    const own = buildCommissionVisibility("u_vendedor", { own: true, all: false }, null);
    expect(commissionAllowed(own, commissionOwnerId(sellerCommission))).toBe(true);
    expect(commissionAllowed(own, commissionOwnerId(partnerCommission))).toBe(false);
    const team = buildCommissionVisibility("u_gestor", { own: true, all: true }, { kind: "equipe", userIds: new Set(["u_vendedor"]) } as never);
    expect(commissionAllowed(team, commissionOwnerId(sellerCommission))).toBe(true);
    expect(commissionAllowed(team, commissionOwnerId(partnerCommission))).toBe(false);
    const all = buildCommissionVisibility("u_financeiro", { own: true, all: true }, { kind: "empresa" } as never);
    expect(all.kind).toBe("all");
    expect(commissionAllowed(all, commissionOwnerId(partnerCommission))).toBe(true);
  });
});
