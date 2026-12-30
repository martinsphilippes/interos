/**
 * Administração › Indicadores: os cartões e a lista contam do mesmo jeito. "Fórmulas ainda sem indicador" conta como a
 * seção da lista (antes o cartão contava só pela fórmula e a seção também pela chave, e os dois números divergiam).
 */
import { describe, expect, it } from "vitest";
import { hasKpiTarget, inKpiAdminSituation, isKpiAdminSituation, unregisteredFormulas } from "@/server/kpis/schemas";

const def = (patch: Partial<{ active: boolean; target: number; targetMin: number; targetMax: number }> = {}) => ({ active: true, ...patch });

describe("meta e recortes", () => {
  it("tem meta: meta única ou faixa completa", () => {
    expect(hasKpiTarget({ target: 0 })).toBe(true);
    expect(hasKpiTarget({ targetMin: 1, targetMax: 2 })).toBe(true);
    expect(hasKpiTarget({ targetMin: 1 })).toBe(false);
    expect(hasKpiTarget({})).toBe(false);
  });

  it("ativos, ativos sem meta e meta atingida no mês (inativo nunca entra)", () => {
    const rows = [
      { definition: def({ target: 10 }), current: { status: "atingida" as const } },
      { definition: def({ target: 10 }), current: { status: "critico" as const } },
      { definition: def(), current: null },
      { definition: def({ active: false }), current: { status: "atingida" as const } },
    ];
    expect(rows.filter((r) => inKpiAdminSituation(r, "ativos"))).toHaveLength(3);
    expect(rows.filter((r) => inKpiAdminSituation(r, "sem-meta"))).toHaveLength(1);
    expect(rows.filter((r) => inKpiAdminSituation(r, "atingidos"))).toHaveLength(1);
    expect(isKpiAdminSituation("sem-meta")).toBe(true);
    expect(isKpiAdminSituation("todos")).toBe(false);
    expect(isKpiAdminSituation(null)).toBe(false);
  });
});

describe("fórmulas ainda sem indicador", () => {
  it("fora as usadas por algum indicador e as que já são a chave de um indicador", () => {
    const formulas = [{ key: "mrr" }, { key: "churn" }, { key: "nps" }, { key: "csat" }];
    const definitions = [
      { formula: "mrr", key: "receita_recorrente" },
      // Indicador com a chave de uma fórmula, mas calculado por outra: a fórmula "nps" não aparece como livre.
      { formula: "csat", key: "nps" },
    ];
    expect(unregisteredFormulas(definitions, formulas).map((f) => f.key)).toEqual(["churn"]);
    expect(unregisteredFormulas([], formulas)).toHaveLength(4);
  });
});
