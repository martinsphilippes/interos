/**
 * Preço de ligar na aba Módulos ERP (servidor): só quem tem «Visualizar valores» recebe preços; o número do contrato
 * só vai para quem vê o contrato no Financeiro; a mensalidade do contrato exige também «Valores do contrato».
 * Banco e Gestão de Produtos em memória.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asCurrentUser, SEED_USERS } from "../permissions/fixtures";

const store = vi.hoisted(() => ({ contracts: [] as Record<string, unknown>[], modules: [] as unknown[] }));

vi.mock("@/server/db", () => {
  type Row = Record<string, unknown>;
  const list = async (name: string, options: { where?: [string, string, unknown][] } = {}) => {
    const rows: Row[] = name === "contracts" ? store.contracts : [];
    return rows.filter((r) => (options.where ?? []).every(([field, , value]) => r[field] === value));
  };
  return { ORG_ID: "intercert", nowIso: () => "2026-12-12T12:00:00.000Z", list, getById: async () => null, getManyByIds: async () => new Map() };
});
vi.mock("@/server/products/service", () => ({ listCommercialModules: async () => store.modules }));

const { getErpCommercialView } = await import("@/server/erp/commercial");

const byId = (id: string) => SEED_USERS.find((u) => u.id === id)!;
const anapaula = byId("user_anapaula");
const rafael = byId("user_rafael");
const actor = { id: "u1", name: "Ana" };
const NOW = new Date("2026-12-12T15:00:00Z");

beforeEach(() => {
  store.modules = [
    {
      id: "22.05",
      code: "22.05",
      name: "Livros fiscais",
      summary: null,
      status: "a_venda",
      segments: [],
      requiresCommercial: [],
      notes: null,
      prices: [{ version: 1, model: "fixo", monthly: 49.9, unitPrice: 0, includedQuantity: 0, unitLabel: null, tiers: [], setup: 0, validFrom: "2026-12-01", validTo: null, reason: "Tabela", createdAt: "", createdBy: actor }],
      createdAt: "",
      updatedAt: "",
      updatedBy: actor,
    },
  ];
  store.contracts = [
    {
      id: "ct1",
      clientId: "cli1",
      number: "CT-2026-0051",
      status: "liberado",
      recurrence: "mensal",
      monthlyTotal: 150,
      startDate: "2026-12-01",
      createdAt: "2026-12-01T00:00:00Z",
      sellerId: "user_vinicius",
      items: [{ productId: "p", productName: "ERP", quantity: 1, setupValue: 0, monthlyValue: 150, hardwareValue: 0, discountPct: 0, erp: { kind: "pacote", packageId: "pk", packageName: "Varejo essencial", packageVersion: 1, units: ["01.02"], unitNames: ["01.02"] } }],
    },
  ];
});

describe("preço de ligar no servidor", () => {
  it("Financeiro: preços, número e mensalidade do contrato", async () => {
    const view = await getErpCommercialView(asCurrentUser(anapaula), "cli1", NOW);
    expect(view?.contract).toEqual({ id: "ct1", number: "CT-2026-0051", monthlyTotal: 150, packages: ["Varejo essencial"] });
    expect(view?.prices["22.05"]).toMatchObject({ kind: "cobrado", monthly: 49.9 });
    expect(view?.prices["01.02"]).toEqual({ kind: "incluido", packageName: "Varejo essencial" });
  });

  it("sem «Visualizar valores»: nada de preço (nem leitura)", async () => {
    store.contracts = [];
    const view = await getErpCommercialView(asCurrentUser(anapaula, { userOverride: { grants: { "financeiro.valores.ver": false } } }), "cli1", NOW);
    expect(view).toBeNull();
  });

  it("sem «Valores do contrato»: vê o número, não a mensalidade", async () => {
    const view = await getErpCommercialView(asCurrentUser(anapaula, { userOverride: { grants: { "financeiro.contratos.valores.ver": false } } }), "cli1", NOW);
    expect(view?.contract).toMatchObject({ number: "CT-2026-0051", monthlyTotal: null });
  });

  it("quem não vê contratos (suporte): preços sim; número e mensalidade do contrato não", async () => {
    const user = asCurrentUser(rafael);
    expect(user.permissions.has("financeiro.contratos.ver")).toBe(false);
    const view = await getErpCommercialView(user, "cli1", NOW);
    expect(view?.contract).toEqual({ id: null, number: null, monthlyTotal: null, packages: ["Varejo essencial"] });
    expect(view?.prices["22.05"]?.kind).toBe("cobrado");
  });

  it("cliente sem contrato: contrato null (liga sem cobrança)", async () => {
    const view = await getErpCommercialView(asCurrentUser(anapaula), "cli2", NOW);
    expect(view?.contract).toBeNull();
    expect(view?.prices["22.05"]?.kind).toBe("cobrado");
  });
});
