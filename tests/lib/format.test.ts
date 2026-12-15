/**
 * Datas de outro sistema (ERP): o instante mais recente é escolhido pelo tempo, não pela ordem do texto, que erra entre
 * "Z" com e sem milissegundos e o fuso de Brasília ("…-03:00").
 */
import { describe, expect, it } from "vitest";
import { latestInstant } from "@/lib/format";

describe("latestInstant", () => {
  it("escolhe pelo tempo e devolve o texto original", () => {
    // 21:00 em Brasília = 00:00 UTC do dia seguinte: é o mais recente, embora o texto "…-12-14" venha antes
    expect(latestInstant(["2026-12-14T23:30:00.000Z", "2026-12-14T21:00:00-03:00"])).toBe("2026-12-14T21:00:00-03:00");
    expect(latestInstant(["2026-12-10T12:00:00.500Z", "2026-12-10T12:00:00Z"])).toBe("2026-12-10T12:00:00.500Z");
  });

  it("ignora vazias e inválidas; sem nenhuma válida, nada", () => {
    expect(latestInstant([null, undefined, "", "ontem", "2026-12-01T10:00:00.000Z"])).toBe("2026-12-01T10:00:00.000Z");
    expect(latestInstant([null, "ontem"])).toBeNull();
    expect(latestInstant([])).toBeNull();
  });
});
