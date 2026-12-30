/**
 * Datas de outro sistema (ERP): o instante mais recente é escolhido pelo tempo, não pela ordem do texto, que erra entre
 * "Z" com e sem milissegundos e o fuso de Brasília ("…-03:00").
 */
import { describe, expect, it } from "vitest";
import { displayClientName, latestInstant, plural } from "@/lib/format";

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

describe("plural", () => {
  it("singular, plural, zero e milhar, sem o \"(s)\"", () => {
    expect(plural(1, "cobrança")).toBe("1 cobrança");
    expect(plural(0, "cobrança")).toBe("0 cobranças");
    expect(plural(1068, "cobrança")).toBe("1.068 cobranças");
    expect(plural(2, "mês", "meses")).toBe("2 meses");
  });
});

describe("displayClientName", () => {
  it("tira o CNPJ da frente do nome do MEI e mantém nomes que só começam com número", () => {
    expect(displayClientName("14.744.075 ALANA CRISTINA SOUZA")).toBe("ALANA CRISTINA SOUZA");
    expect(displayClientName("22034670 ANA MIKAELY SILVA")).toBe("ANA MIKAELY SILVA");
    expect(displayClientName("10/10/10 CONVENIENCIA LTDA")).toBe("10/10/10 CONVENIENCIA LTDA");
    expect(displayClientName("Padaria Pão de Mel")).toBe("Padaria Pão de Mel");
    expect(displayClientName("14.744.075")).toBe("14.744.075");
  });
});
