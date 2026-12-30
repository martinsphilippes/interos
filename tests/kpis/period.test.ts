import { describe, expect, it } from "vitest";
import { comparisonPeriod, monthPeriod, periodFromKey, shortPeriodLabel } from "@/server/kpis/period";

describe("comparisonPeriod (comparar só o comparável)", () => {
  it("mês em andamento: o mesmo trecho do mês anterior", () => {
    const p = comparisonPeriod(monthPeriod("2026-12"), new Date("2026-12-15T15:00:00Z"));
    expect(p.kind).toBe("custom");
    expect(p.start).toBe(monthPeriod("2026-11").start);
    expect(p.end).toBe("2026-11-16T03:00:00.000Z");
    expect(p.label).toBe("1 a 15/nov");
  });

  it("conta o dia pelo fuso da operação (00h30 de 16/12 em São Paulo já é dia 16)", () => {
    expect(comparisonPeriod(monthPeriod("2026-12"), new Date("2026-12-16T03:30:00Z")).label).toBe("1 a 16/nov");
  });

  it("primeiro dia do mês: só o dia 1 do anterior", () => {
    const p = comparisonPeriod(monthPeriod("2027-01"), new Date("2027-01-01T12:00:00Z"));
    expect(p.label).toBe("1/dez");
    expect(p.start).toBe(monthPeriod("2026-12").start);
    expect(p.end).toBe("2026-12-02T03:00:00.000Z");
  });

  it("quando o trecho já cobre o mês anterior, compara com ele inteiro", () => {
    expect(comparisonPeriod(monthPeriod("2026-12"), new Date("2026-12-30T15:00:00Z")).key).toBe("2026-11");
    expect(comparisonPeriod(monthPeriod("2026-12"), new Date("2026-12-31T15:00:00Z")).key).toBe("2026-11");
    expect(comparisonPeriod(monthPeriod("2027-03"), new Date("2027-03-30T15:00:00Z")).key).toBe("2027-02");
  });

  it("período encerrado: o anterior inteiro", () => {
    expect(comparisonPeriod(monthPeriod("2026-11"), new Date("2026-12-15T15:00:00Z")).key).toBe("2026-10");
  });

  it("janela de 30 dias: os 30 dias anteriores inteiros", () => {
    const now = new Date("2026-12-15T15:00:00Z");
    const window = periodFromKey("30d", now)!;
    const p = comparisonPeriod(window, now);
    expect(Date.parse(p.end)).toBe(Date.parse(window.start));
    expect(Date.parse(p.end) - Date.parse(p.start)).toBe(Date.parse(window.end) - Date.parse(window.start));
  });
});

describe("shortPeriodLabel", () => {
  it("mês, trimestre, ano e trechos de dias", () => {
    expect(shortPeriodLabel(monthPeriod("2026-11"))).toBe("nov/2026");
    expect(shortPeriodLabel(periodFromKey("2026-T3")!)).toBe("3º tri/2026");
    expect(shortPeriodLabel(periodFromKey("2026")!)).toBe("2026");
    expect(shortPeriodLabel(periodFromKey("2026-11-01_2026-11-15")!)).toBe("1 a 15/nov");
    expect(shortPeriodLabel(periodFromKey("2026-11-20_2026-12-19")!)).toBe("20/11 a 19/12");
  });

  it("põe o ano quando não é óbvio: anos diferentes ou trechos longos", () => {
    expect(shortPeriodLabel(periodFromKey("2025-12-15_2026-01-10")!)).toBe("15/12/2025 a 10/01/2026");
    expect(shortPeriodLabel(periodFromKey("2025-01-01_2025-12-30")!)).toBe("01/01 a 30/12/2025");
    expect(comparisonPeriod(periodFromKey("2026")!, new Date("2026-12-30T15:00:00Z")).label).toBe("01/01 a 30/12/2025");
  });
});
