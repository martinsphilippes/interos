/**
 * Preço de ligar um item do ERP (etapa 2a da seção 22.1 de docs/central-de-produtos.md): preço avulso vigente da
 * Gestão de Produtos, o que já vem no pacote do contrato, cortesia para item sem preço, contrato que recebe o que liga e
 * a soma do que foi preparado (com as obrigatórias que entram junto).
 */
import { describe, expect, it } from "vitest";
import { withValidity, type CommercialModule, type PriceVersion } from "@/domain/products/commercial";
import {
  currentErpContract,
  erpPrices,
  erpPriceSummary,
  erpPriceSummaryText,
  erpPriceText,
  erpUnitPrice,
  includedErpUnits,
  priceOf,
  type ErpPriceContext,
} from "@/domain/erp/pricing";
import type { ErpLicenseItem } from "@/domain/erp/license";
import type { Contract, ProposalItem } from "@/domain/types";
import { draftPriceChanges } from "@/components/erp/erp-offer";

const actor = { id: "u1", name: "Ana" };
const fmt = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;
const TODAY = "2026-12-12";

function price(over: Partial<PriceVersion> = {}): Omit<PriceVersion, "version" | "validTo"> {
  return { model: "fixo", monthly: 49.9, unitPrice: 0, includedQuantity: 0, unitLabel: null, tiers: [], setup: 0, validFrom: "2026-12-01", reason: "Tabela 2026", createdAt: "2026-12-01T12:00:00Z", createdBy: actor, ...over };
}

function moduleOf(code: string, prices: Omit<PriceVersion, "version" | "validTo">[], over: Partial<CommercialModule> = {}): CommercialModule {
  const versions = withValidity(prices.map((p, i) => ({ ...p, version: i + 1, validTo: null }) as PriceVersion));
  return { id: code, code, name: `Módulo ${code}`, summary: null, status: "a_venda", segments: [], requiresCommercial: [], notes: null, prices: versions, createdAt: "", updatedAt: "", updatedBy: actor, ...over };
}

function ctx(modules: CommercialModule[], included: Record<string, string> = {}): ErpPriceContext {
  return { modules: new Map(modules.map((m) => [m.id, m])), included: new Map(Object.entries(included)), date: TODAY, fmt };
}

function item(over: Partial<ProposalItem> = {}): ProposalItem {
  return { productId: "p1", productName: "Serviço", quantity: 1, setupValue: 0, monthlyValue: 100, hardwareValue: 0, discountPct: 0, ...over };
}

function erpItem(packageName: string, units: string[]): ProposalItem {
  return item({ productName: "ERP", erp: { kind: "pacote", packageId: `pk-${packageName}`, packageName, packageVersion: 1, units, unitNames: units } });
}

type ContractPick = Pick<Contract, "status" | "recurrence" | "saleMode" | "items" | "startDate" | "createdAt"> & { id: string };

function contract(id: string, over: Partial<ContractPick> = {}): ContractPick {
  return { id, status: "liberado", recurrence: "mensal", saleMode: undefined, items: [item()], startDate: "2026-01-01", createdAt: "2026-01-01T00:00:00Z", ...over };
}

describe("preço de ligar uma unidade", () => {
  it("cobrado: preço avulso vigente (mensalidade de 1 unidade e implantação)", () => {
    const c = ctx([moduleOf("04.05", [price()]), moduleOf("04.06", [price({ monthly: 30, setup: 120 })]), moduleOf("04.07", [price({ model: "por_quantidade", monthly: 20, unitPrice: 5, includedQuantity: 0, unitLabel: "filial" })])]);
    expect(erpUnitPrice("04.05", c)).toEqual({ kind: "cobrado", monthly: 49.9, setup: 0, description: "R$ 49,90/mês", priceVersion: 1 });
    expect(erpUnitPrice("04.06", c)).toEqual({ kind: "cobrado", monthly: 30, setup: 120, description: "R$ 30,00/mês · implantação R$ 120,00", priceVersion: 1 });
    // por quantidade: a base mais 1 unidade (a primeira filial)
    expect(erpUnitPrice("04.07", c)).toMatchObject({ kind: "cobrado", monthly: 25 });
  });

  it("o que já vem no pacote do contrato não é cobrado de novo (mesmo com preço avulso)", () => {
    const c = ctx([moduleOf("04.05", [price()])], { "04.05": "Pacote Intercert 1" });
    expect(erpUnitPrice("04.05", c)).toEqual({ kind: "incluido", packageName: "Pacote Intercert 1" });
    expect(erpPriceText(erpUnitPrice("04.05", c))).toBe("Incluído no pacote Pacote Intercert 1");
  });

  it("sem preço para vender hoje: cortesia, com o motivo", () => {
    const c = ctx([
      moduleOf("04.01", [price({ validFrom: "2027-01-01" })]),
      moduleOf("04.02", [price()], { status: "sob_consulta" }),
      moduleOf("04.03", [], { status: "rascunho" }),
      moduleOf("04.04", [price()], { status: "descontinuado" }),
    ]);
    expect(erpUnitPrice("04.01", c)).toEqual({ kind: "sem_preco", reason: "Sem preço vigente hoje" });
    expect(erpUnitPrice("04.02", c)).toEqual({ kind: "sem_preco", reason: "Preço sob consulta" });
    expect(erpUnitPrice("04.03", c)).toEqual({ kind: "sem_preco", reason: "Preço em definição" });
    expect(erpUnitPrice("04.04", c).kind).toBe("sem_preco");
    expect(erpUnitPrice("09.99", c)).toEqual({ kind: "sem_preco", reason: "Sem preço cadastrado" });
    expect(erpPriceText(erpUnitPrice("04.02", c))).toBe("Preço sob consulta: liga como cortesia");
  });

  it("a visão leva só quem tem ficha ou está no pacote; o resto responde «Sem preço cadastrado»", () => {
    const prices = erpPrices(ctx([moduleOf("04.05", [price()])], { "02.01": "Pacote Intercert 1" }));
    expect(Object.keys(prices).sort()).toEqual(["02.01", "04.05"]);
    expect(priceOf(prices, "02.01").kind).toBe("incluido");
    expect(priceOf(prices, "07.01")).toEqual({ kind: "sem_preco", reason: "Sem preço cadastrado" });
  });
});

describe("contrato que recebe o que liga", () => {
  it("só contrato valendo, recorrente e que não seja venda simples", () => {
    expect(currentErpContract([])).toBeNull();
    expect(
      currentErpContract([
        contract("rascunho", { status: "aguardando_assinatura" }),
        contract("cancelado", { status: "cancelado" }),
        contract("unico", { recurrence: "unico" }),
        contract("simples", { saleMode: "venda_simples" }),
      ]),
    ).toBeNull();
    for (const status of ["assinado", "aguardando_pagamento", "pago", "liberado", "pendencia"] as const) {
      expect(currentErpContract([contract("c1", { status })])?.id).toBe("c1");
    }
  });

  it("prefere o que já tem pacote do ERP; depois, o mais novo", () => {
    const old = contract("antigo-erp", { startDate: "2025-01-01", items: [erpItem("Pacote Intercert 1", ["02.01"])] });
    const newer = contract("novo", { startDate: "2026-06-01" });
    expect(currentErpContract([newer, old])?.id).toBe("antigo-erp");
    expect(currentErpContract([contract("a", { startDate: "2026-01-01" }), contract("b", { startDate: "2026-03-01" })])?.id).toBe("b");
  });

  it("unidades do pacote do contrato → nome do pacote (o primeiro pacote vale)", () => {
    const included = includedErpUnits([item(), erpItem("Pacote 1", ["02.01", "05.02"]), erpItem("Pacote 2", ["05.02", "06.01"])]);
    expect([...included]).toEqual([
      ["02.01", "Pacote 1"],
      ["05.02", "Pacote 1"],
      ["06.01", "Pacote 2"],
    ]);
  });
});

describe("soma do que vai ligar", () => {
  const prices = erpPrices(ctx([moduleOf("04.05", [price({ monthly: 0.1 })]), moduleOf("04.06", [price({ monthly: 0.2, setup: 100 })]), moduleOf("04.07", [price()])], { "02.01": "Pacote 1" }));

  it("cobra o que liga (agora, na data ou ao efetivar o teste); pacote, cortesia e teste sem cobrança; desligar e o que já estava ligado não entram", () => {
    const summary = erpPriceSummary(
      [
        { code: "04.05", from: null, to: "active" },
        { code: "04.06", from: "inactive", to: "activation_scheduled" },
        { code: "02.01", from: "inactive", to: "active" },
        { code: "09.01", from: null, to: "active" },
        { code: "04.07", from: null, to: "trial" },
        { code: "03.01", from: "active", to: "inactive" },
        { code: "03.02", from: "suspension_scheduled", to: "active" },
      ],
      prices,
    );
    expect(summary).toEqual({ monthly: 0.3, setup: 100, charged: ["04.05", "04.06"], included: ["02.01"], courtesy: ["09.01"], trial: ["04.07"] });
    // teste efetivado: passa a cobrar
    expect(erpPriceSummary([{ code: "04.07", from: "trial", to: "active" }], prices)).toMatchObject({ charged: ["04.07"], monthly: 49.9 });
    expect(erpPriceSummaryText(summary, true, fmt)).toBe("+R$ 0,30 por mês e implantação de R$ 100,00 · 1 já no contrato · 1 sem preço (cortesia) · 1 em teste, sem cobrança");
    expect(erpPriceSummaryText(summary, false, fmt)).toBe("Cliente sem contrato: liga sem cobrança · 1 já no contrato · 1 sem preço (cortesia) · 1 em teste, sem cobrança");
    expect(erpPriceSummaryText(erpPriceSummary([{ code: "03.01", from: "active", to: "inactive" }], prices), true, fmt)).toBe("");
  });

  it("a barra soma também as obrigatórias que entram junto (como o plano da revisão)", () => {
    // 04.05 exige 04.06 (vendável, desligada); 04.07 exige 02.01 (já ligada)
    const units: Record<string, { sellable: boolean; requires: string[] }> = {
      "04.05": { sellable: true, requires: ["04.06"] },
      "04.06": { sellable: true, requires: [] },
      "04.07": { sellable: true, requires: ["02.01"] },
      "02.01": { sellable: true, requires: [] },
      "03.01": { sellable: true, requires: [] },
    };
    const lookup = (code: string) => (units[code] ? { code, sellable: units[code].sellable, requires: units[code].requires, requiresAny: [] } : undefined);
    const contracted = new Map<string, ErpLicenseItem>([
      ["02.01", { code: "02.01", state: "active" } as ErpLicenseItem],
      ["03.01", { code: "03.01", state: "active" } as ErpLicenseItem],
    ]);
    const draft = [
      { code: "04.05", state: "active" as const },
      { code: "04.07", state: "active" as const },
      { code: "03.01", state: "inactive" as const },
    ];
    const draftMap = new Map(draft.map((d) => [d.code, d]));
    const isDesired = (code: string) => {
      const state = draftMap.get(code)?.state ?? contracted.get(code)?.state ?? null;
      return state === "active" || state === "trial" || state === "suspension_scheduled" || state === "activation_scheduled";
    };
    const changes = draftPriceChanges(draft, contracted, lookup, isDesired);
    expect(changes).toEqual([
      { code: "04.05", to: "active", from: null },
      { code: "04.07", to: "active", from: null },
      { code: "03.01", to: "inactive", from: "active" },
      { code: "04.06", to: "active", from: null },
    ]);
    const summary = erpPriceSummary(changes, prices);
    expect(summary.charged).toEqual(["04.05", "04.07", "04.06"]);
    expect(summary.monthly).toBe(50.2);
  });
});
