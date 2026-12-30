import { describe, expect, it } from "vitest";
import { comparisonPeriod, monthPeriod, periodFromKey } from "@/server/kpis/period";
import { comparedToLabel, monthName, periodPhrase, stockComparedToLabel } from "@/server/kpis/period-text";

const now = new Date("2026-12-15T15:00:00Z");

describe("periodPhrase (a janela escrita no cartão)", () => {
  it("mês do ano corrente sem o ano; de outro ano, com o ano", () => {
    expect(periodPhrase(monthPeriod("2026-12"), now)).toBe("em dezembro");
    expect(periodPhrase(monthPeriod("2025-11"), now)).toBe("em novembro de 2025");
    expect(monthName("2026-03", now)).toBe("março");
  });

  it("trimestre, ano, janelas móveis e trechos de dias", () => {
    expect(periodPhrase(periodFromKey("2026-T4")!, now)).toBe("no 4º trimestre");
    expect(periodPhrase(periodFromKey("2025-T2")!, now)).toBe("no 2º trimestre de 2025");
    expect(periodPhrase(periodFromKey("2026")!, now)).toBe("em 2026");
    expect(periodPhrase(periodFromKey("30d", now)!, now)).toBe("nos últimos 30 dias");
    expect(periodPhrase(periodFromKey("90d", now)!, now)).toBe("nos últimos 90 dias");
    expect(periodPhrase(periodFromKey("2026-11-01_2026-11-15")!, now)).toBe("de 1 a 15/nov");
    expect(periodPhrase(periodFromKey("2026-11-05_2026-11-05")!, now)).toBe("em 5/nov");
  });
});

describe("rótulos de comparação", () => {
  it("fluxo: o período de comparação curto", () => {
    expect(comparedToLabel(comparisonPeriod(monthPeriod("2026-12"), now))).toBe("vs. 1 a 15/nov");
    expect(comparedToLabel(monthPeriod("2026-11"))).toBe("vs. nov/2026");
  });

  it("estoque: a data da foto anterior (último dia do período de comparação)", () => {
    expect(stockComparedToLabel(comparisonPeriod(monthPeriod("2026-12"), now))).toBe("vs. 15/nov");
    expect(stockComparedToLabel(monthPeriod("2026-11"))).toBe("vs. 30/nov");
    expect(stockComparedToLabel(monthPeriod("2027-02"))).toBe("vs. 28/fev");
  });
});
