/**
 * Período da Visão Geral de Marketing no fuso de São Paulo. Com "Mês atual" como padrão, todo dia 1 a tela abria
 * com 01/MM a 01/MM: sem leads, gráficos vazios e "-100%" contra um único dia — o padrão passou a ser a janela móvel
 * de 30 dias, que nunca encolhe a um dia na virada do mês.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_OVERVIEW_PERIOD, parsePeriod, periodRange, previousPeriodRange, previousRangeLabel, rangePhrase } from "@/components/marketing/marketing-model";

describe("marketing: período padrão da Visão Geral", () => {
  it("sem ?periodo= (ou inválido) a Visão Geral usa os últimos 30 dias; valores explícitos são respeitados", () => {
    expect(DEFAULT_OVERVIEW_PERIOD).toBe("30d");
    expect(parsePeriod(undefined, DEFAULT_OVERVIEW_PERIOD)).toBe("30d");
    expect(parsePeriod("xyz", DEFAULT_OVERVIEW_PERIOD)).toBe("30d");
    expect(parsePeriod("mes", DEFAULT_OVERVIEW_PERIOD)).toBe("mes");
    expect(parsePeriod("90d", DEFAULT_OVERVIEW_PERIOD)).toBe("90d");
  });

  it("chamadores antigos (filtro de leads) continuam com 'mes' como fallback", () => {
    expect(parsePeriod(undefined)).toBe("mes");
    expect(parsePeriod("ano")).toBe("ano");
  });

  it("dia 1 às 00h25 em Brasília: 'mes' encolhe a um dia; o padrão cobre os 30 dias anteriores", () => {
    const now = new Date("2026-10-01T03:25:00Z");
    expect(periodRange("mes", now)).toMatchObject({ startKey: "2026-10-01", endKey: "2026-10-01" });
    expect(periodRange(DEFAULT_OVERVIEW_PERIOD, now)).toMatchObject({ startKey: "2026-09-02", endKey: "2026-10-01", bucket: "dia" });
  });

  it("30/09 às 23h em Brasília (02h UTC de 01/10) ainda é setembro", () => {
    const now = new Date("2026-10-01T02:00:00Z");
    expect(periodRange("mes", now)).toMatchObject({ startKey: "2026-09-01", endKey: "2026-09-30" });
    expect(periodRange("30d", now)).toMatchObject({ startKey: "2026-09-01", endKey: "2026-09-30" });
  });

  it("a janela de 30 dias atravessa a virada do ano", () => {
    expect(periodRange("30d", new Date("2027-01-01T12:00:00Z"))).toMatchObject({ startKey: "2026-12-03", endKey: "2027-01-01" });
  });
});

describe("marketing: comparação com o período anterior (comparar só o comparável)", () => {
  it("mês atual: o mesmo trecho do mês anterior (1 a 15/dez contra 1 a 15/nov), não os 15 dias antes", () => {
    const range = periodRange("mes", new Date("2026-12-15T15:00:00Z"));
    const prev = previousPeriodRange(range);
    expect(prev).toEqual({ startKey: "2026-11-01", endKey: "2026-11-15" });
    expect(previousRangeLabel(range, prev)).toBe("1 a 15/nov");
  });

  it("mês atual no fim do mês: limita ao último dia do mês anterior; janeiro compara com dezembro", () => {
    expect(previousPeriodRange(periodRange("mes", new Date("2027-03-31T15:00:00Z")))).toEqual({ startKey: "2027-02-01", endKey: "2027-02-28" });
    expect(previousPeriodRange(periodRange("mes", new Date("2027-01-10T15:00:00Z")))).toEqual({ startKey: "2026-12-01", endKey: "2026-12-10" });
    expect(previousPeriodRange(periodRange("mes", new Date("2026-10-01T12:00:00Z")))).toEqual({ startKey: "2026-09-01", endKey: "2026-09-01" });
  });

  it("ano atual: 1/jan até o mesmo dia do ano anterior", () => {
    const range = periodRange("ano", new Date("2026-12-15T15:00:00Z"));
    const prev = previousPeriodRange(range);
    expect(prev).toEqual({ startKey: "2025-01-01", endKey: "2025-12-15" });
    expect(previousRangeLabel(range, prev)).toBe("2025 até 15/12");
  });

  it("janelas móveis: os mesmos N dias imediatamente antes", () => {
    const range = periodRange("30d", new Date("2026-12-15T15:00:00Z"));
    expect(range).toMatchObject({ startKey: "2026-11-16", endKey: "2026-12-15" });
    const prev = previousPeriodRange(range);
    expect(prev).toEqual({ startKey: "2026-10-17", endKey: "2026-11-15" });
    expect(previousRangeLabel(range, prev)).toBe("17/10 a 15/11");
  });

  it("a janela vai escrita no cartão", () => {
    const now = new Date("2026-12-15T15:00:00Z");
    expect(rangePhrase(periodRange("mes", now), now)).toBe("em dezembro");
    expect(rangePhrase(periodRange("30d", now), now)).toBe("nos últimos 30 dias");
    expect(rangePhrase(periodRange("90d", now), now)).toBe("nos últimos 90 dias");
    expect(rangePhrase(periodRange("ano", now), now)).toBe("em 2026");
  });
});
