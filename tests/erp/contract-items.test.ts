/**
 * Itens do ERP no contrato (etapa 2b da seção 22.1 de docs/central-de-produtos.md): o pacote e os módulos avulsos usam
 * o mesmo produto, então a origem do ERP é o que identifica o item entre versões (aditivo, edição e comissões).
 */
import { describe, expect, it } from "vitest";
import { contractErpUnits, contractItemKey, erpBaseItem, erpModuleItem, erpRefKey, erpRefLabel, reattachErpRefs, withoutErpModules } from "@/domain/erp/contract-items";
import type { ContractErpRef, ProposalItem } from "@/domain/types";

const PACKAGE: ContractErpRef = { kind: "pacote", packageId: "pk1", packageName: "Varejo", packageVersion: 2, units: ["01.03", "01.04"], unitNames: ["PDV", "Produtos"] };
const MODULE: ContractErpRef = { kind: "modulo", unit: "05.06", unitName: "Cotações", priceVersion: 1, changeId: "chg1" };

function item(over: Partial<ProposalItem> = {}): ProposalItem {
  return { productId: "erp", productName: "ERP", quantity: 1, setupValue: 0, monthlyValue: 300, hardwareValue: 0, discountPct: 0, ...over };
}

describe("identidade do item", () => {
  it("chave da origem: pacote pelo id, módulo pelo código; sem ERP, null", () => {
    expect(erpRefKey(PACKAGE)).toBe("pacote:pk1");
    expect(erpRefKey(MODULE)).toBe("modulo:05.06");
    expect(erpRefKey(undefined)).toBeNull();
  });

  it("o pacote e o módulo do mesmo produto são itens diferentes", () => {
    expect(contractItemKey(item({ erp: PACKAGE }))).toBe("erp|pacote:pk1");
    expect(contractItemKey(item({ erp: MODULE }))).toBe("erp|modulo:05.06");
    expect(contractItemKey(item())).toBe("erp");
  });

  it("texto da origem no Financeiro", () => {
    expect(erpRefLabel(PACKAGE)).toBe("Pacote Varejo (versão 2) · PDV, Produtos");
    expect(erpRefLabel(MODULE)).toBe("Módulo avulso do ERP: Cotações (05.06)");
  });
});

describe("devolver a origem do ERP aos itens da tela", () => {
  const previous = [item({ erp: PACKAGE }), item({ erp: MODULE, monthlyValue: 49.9 }), item({ productId: "tef" })];

  it("pela chave: cada linha recebe a sua origem, mesmo fora de ordem", () => {
    const refs = reattachErpRefs(
      [
        { productId: "erp", erpKey: "modulo:05.06" },
        { productId: "erp", erpKey: "pacote:pk1" },
        { productId: "tef", erpKey: null },
      ],
      previous,
    );
    expect(refs.map(erpRefKey)).toEqual(["modulo:05.06", "pacote:pk1", null]);
    // cópia: mexer no resultado não muda o contrato
    expect(refs[1]).not.toBe(PACKAGE);
  });

  it("chave que não existe no contrato (ou de outro produto) não inventa origem; null = item sem ERP", () => {
    const refs = reattachErpRefs(
      [
        { productId: "erp", erpKey: "modulo:99.99" },
        { productId: "tef", erpKey: "pacote:pk1" },
        { productId: "erp", erpKey: null },
      ],
      previous,
    );
    expect(refs).toEqual([undefined, undefined, undefined]);
  });

  it("tela antiga (sem o campo): na ordem dos itens do mesmo produto", () => {
    const refs = reattachErpRefs([{ productId: "erp" }, { productId: "erp" }, { productId: "erp" }], previous);
    expect(refs.map(erpRefKey)).toEqual(["pacote:pk1", "modulo:05.06", null]);
  });

  it("origem oferecida pelo servidor (módulo novo) entra pela chave", () => {
    const novo: ContractErpRef = { ...MODULE, unit: "05.19", unitName: "Notas de entrada" };
    const refs = reattachErpRefs([{ productId: "erp", erpKey: "pacote:pk1" }, { productId: "erp", erpKey: "modulo:05.19" }], [...previous, { productId: "erp", erp: novo }]);
    expect(refs.map(erpRefKey)).toEqual(["pacote:pk1", "modulo:05.19"]);
  });
});

describe("unidades pagas e item que recebe os módulos", () => {
  it("o pacote dá o nome; o módulo avulso fica sem pacote", () => {
    const units = contractErpUnits([item({ erp: PACKAGE }), item({ erp: MODULE }), item({ productId: "tef" })]);
    expect([...units.entries()]).toEqual([
      ["01.03", "Varejo"],
      ["01.04", "Varejo"],
      ["05.06", null],
    ]);
  });

  it("item do pacote primeiro; sem pacote, o primeiro de um produto do ERP; sem nenhum, null", () => {
    const tef = item({ productId: "tef" });
    const erpPlain = item({ productId: "erp2" });
    const withPackage = item({ erp: PACKAGE });
    expect(erpBaseItem([tef, erpPlain, withPackage], new Set(["erp2"]))).toBe(withPackage);
    expect(erpBaseItem([tef, erpPlain], new Set(["erp2"]))).toBe(erpPlain);
    expect(erpBaseItem([tef], new Set(["erp2"]))).toBeNull();
  });

  it("item do módulo: produto do ERP, 1 unidade, preço de tabela, nome dentro do limite", () => {
    const made = erpModuleItem({ id: "erp", name: "ERP Intercert" }, { code: "05.06", name: "Cotações", monthly: 49.9, setup: 120, priceVersion: 3 }, "chg9");
    expect(made).toEqual({ productId: "erp", productName: "ERP Intercert — módulo Cotações", quantity: 1, setupValue: 120, monthlyValue: 49.9, hardwareValue: 0, discountPct: 0, erp: { kind: "modulo", unit: "05.06", unitName: "Cotações", priceVersion: 3, changeId: "chg9" } });
    const long = erpModuleItem({ id: "erp", name: "E".repeat(100) }, { code: "05.06", name: "M".repeat(60), monthly: 1, setup: 0, priceVersion: null }, "chg9");
    expect(long.productName).toHaveLength(120);
  });
});

describe("aditivo de retirada (etapa 2c)", () => {
  it("tira só o módulo avulso das unidades desligadas: o pacote e os outros itens ficam", () => {
    const pkg = item({ erp: PACKAGE });
    const cotacoes = item({ erp: MODULE, monthlyValue: 49.9 });
    const notas = item({ erp: { kind: "modulo", unit: "05.19", unitName: "Notas de entrada", priceVersion: 1, changeId: "chg2" }, monthlyValue: 30 });
    const tef = item({ productId: "tef" });
    const r = withoutErpModules([pkg, cotacoes, notas, tef], ["05.06", "01.03"]);
    expect(r.kept).toEqual([pkg, notas, tef]);
    expect(r.removed).toEqual([cotacoes]);
  });

  it("unidade que não é módulo avulso do contrato: nada sai", () => {
    const pkg = item({ erp: PACKAGE });
    expect(withoutErpModules([pkg], ["05.06"])).toEqual({ kept: [pkg], removed: [] });
  });
});
