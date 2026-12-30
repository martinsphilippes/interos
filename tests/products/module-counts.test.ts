/**
 * Cartões da aba Módulos (src/components/products/model.ts): contados sobre as unidades do catálogo em uso, as mesmas
 * linhas da lista. Antes contavam todas as fichas comerciais, inclusive as de código que saiu do catálogo, e "À venda"
 * não batia com o filtro "À venda" da lista.
 */
import { describe, expect, it } from "vitest";
import { moduleCounts } from "@/components/products/model";
import { withValidity, type CommercialModule, type PriceVersion } from "@/domain/products/commercial";

const actor = { id: "u1", name: "Ana" };
const today = "2026-12-30";

function prices(...validFrom: string[]): PriceVersion[] {
  return withValidity(
    validFrom.map(
      (from, i) =>
        ({ version: i + 1, validFrom: from, validTo: null, model: "fixo", monthly: 100, unitPrice: 0, includedQuantity: 0, unitLabel: null, tiers: [], setup: 0, reason: "Tabela", createdAt: "", createdBy: actor }) as PriceVersion,
    ),
  );
}

function record(code: string, status: CommercialModule["status"], list: PriceVersion[] = []): Pick<CommercialModule, "code" | "status" | "prices"> {
  return { code, status, prices: list };
}

describe("moduleCounts", () => {
  const units = [
    { code: "0101", sellable: true },
    { code: "0102", sellable: true },
    { code: "0103", sellable: false },
    { code: "0104", sellable: true },
    { code: "0105", sellable: false },
  ];

  it("conta só as fichas de unidades do catálogo e separa à venda com e sem preço vigente", () => {
    const counts = moduleCounts(
      units,
      [
        record("0101", "a_venda", prices("2026-01-01")),
        record("0102", "a_venda"),
        // Preço só a partir de amanhã: ainda sem preço vigente.
        record("0103", "a_venda", prices("2026-12-31")),
        record("0104", "descontinuado", prices("2026-06-01")),
        // Código que saiu do catálogo: fica de fora de todos os cartões (o aviso das fichas órfãs trata dela).
        record("9999", "a_venda", prices("2026-01-01")),
      ],
      today,
    );
    expect(counts).toEqual({ units: 5, sellable: 3, withRecord: 4, onSale: 3, withPrice: 2, onSaleWithoutPrice: 2 });
  });

  it("sem fichas: tudo zero, menos o catálogo", () => {
    expect(moduleCounts(units, [], today)).toEqual({ units: 5, sellable: 3, withRecord: 0, onSale: 0, withPrice: 0, onSaleWithoutPrice: 0 });
  });
});
