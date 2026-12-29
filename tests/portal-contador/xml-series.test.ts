/** Numeração das notas: faixas e números que faltam (src/domain/partners/xml-series.ts). Puro. */
import { describe, expect, it } from "vitest";
import { addNumbers, countNumbers, formatRanges, isSharedSerie, joinRanges, parseRanges, seriesReport, seriesStatus, setNumbers, withoutRanges, type NumberRange, type XmlExcuse } from "../../src/domain/partners/xml-series";

const report = (months: Record<string, string>, extra: { model?: string; voided?: string; excused?: [number, number][] } = {}) =>
  seriesReport({ model: extra.model ?? "55", months, voided: extra.voided ?? "", excused: (extra.excused ?? []).map(([from, to]): XmlExcuse => ({ numbers: `${from}-${to}`, reason: "", at: "", byName: "" })) });

describe("faixas", () => {
  it("lê, junta e escreve", () => {
    expect(parseRanges("1-50,52")).toEqual([[1, 50], [52, 52]]);
    expect(parseRanges("")).toEqual([]);
    expect(formatRanges(joinRanges([[52, 52], [1, 10], [11, 20], [5, 8], [51, 51]]))).toBe("1-20,51-52");
    expect(countNumbers(parseRanges("1-50,52"))).toBe(51);
  });

  it("tira uma faixa de outra", () => {
    const minus = (a: string, b: string) => formatRanges(withoutRanges(parseRanges(a), parseRanges(b)));
    expect(minus("1-10", "3-4,8")).toBe("1-2,5-7,9-10");
    expect(minus("1-10", "1-10")).toBe("");
    expect(minus("5-10,20-30", "1-6,9-22,30-40")).toBe("7-8,23-29");
    expect(minus("5", "6")).toBe("5");
  });

  it("dá o mesmo que tirar número por número", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const some = (): NumberRange[] => joinRanges(Array.from({ length: random(6) }, () => random(40)).map((from): NumberRange => [from, from + random(8)]));
    for (let i = 0; i < 500; i++) {
      const [a, b] = [some(), some()];
      const numbers = (r: readonly NumberRange[]) => r.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, k) => from + k));
      const removed = new Set(numbers(b));
      expect(numbers(withoutRanges(a, b))).toEqual(numbers(a).filter((n) => !removed.has(n)));
    }
  });

  it("acrescenta números ao mês e o refaz depois de excluir", () => {
    const months = addNumbers(addNumbers({}, "2026-11", [3, 1, 2, 7]), "2026-11", [6, 3]);
    expect(months).toEqual({ "2026-11": "1-3,6-7" });
    expect(setNumbers(months, "2026-11", [1, 7])).toEqual({ "2026-11": "1,7" });
    expect(setNumbers({ ...months, "2026-10": "1" }, "2026-11", [])).toEqual({ "2026-10": "1" });
  });

  it("numeração espalhada guarda só o primeiro e o último, sem voltar atrás", () => {
    const odd = Array.from({ length: 600 }, (_, i) => i * 2 + 1);
    const months = addNumbers({}, "2026-11", odd);
    expect(months["2026-11"]).toBe("~1-1199");
    expect(addNumbers(months, "2026-11", [2000, 5])["2026-11"]).toBe("~1-2000");
    expect(report(months).scattered).toEqual(["2026-11"]);
  });
});

describe("números que faltam", () => {
  it("no mesmo mês, falta nele", () => {
    expect(report({ "2026-11": "1-50,52-60,62" }).gaps).toEqual([
      { from: 51, to: 51, month: "2026-11" },
      { from: 61, to: 61, month: "2026-11" },
    ]);
  });

  it("entre dois meses, conta no segundo e diz que pode ser do primeiro", () => {
    expect(report({ "2026-10": "1-50", "2026-11": "54-80" }).gaps).toEqual([{ from: 51, to: 53, month: "2026-11", or: "2026-10" }]);
  });

  it("não cobra o que vem antes da primeira nota nem depois da última", () => {
    expect(report({ "2026-11": "900-950" })).toEqual({ gaps: [], jumps: [], scattered: [] });
    expect(report({})).toEqual({ gaps: [], jumps: [], scattered: [] });
  });

  it("um mês inteiro sem nota, com números pulados, prova que houve movimento nele", () => {
    expect(report({ "2026-09": "1-50", "2026-11": "81-120" }).gaps).toEqual([{ from: 51, to: 80, month: "2026-10" }]);
    expect(report({ "2024-01": "1-50", "2026-11": "81-120" }).gaps).toEqual([]);
  });

  it("com vários meses no meio, a falta é do último sem nenhuma nota; se todos têm, conta no segundo", () => {
    expect(report({ "2026-08": "1-50", "2026-10": "200-210", "2026-11": "81-120" }, { excused: [[121, 199]] }).gaps).toEqual([{ from: 51, to: 80, month: "2026-09" }]);
    expect(report({ "2026-09": "1-50", "2026-10": "200-210", "2026-11": "81-120" }, { excused: [[121, 199]] }).gaps).toEqual([{ from: 51, to: 80, month: "2026-11", or: "2026-09" }]);
  });

  it("a ordem em que os meses chegaram não muda o resultado", () => {
    // O mesmo número nos dois meses: a nota foi emitida de novo, com outra chave.
    const months = { "2026-09": "3", "2026-10": "3", "2026-11": "6" };
    const inverted = Object.fromEntries(Object.entries(months).reverse());
    expect(report(months)).toEqual(report(inverted));
  });

  it("mês espalhado não faz parecer que há notas demais", () => {
    // 90 mil números de distância, mas só se sabe que são mais de 500 notas.
    expect(report({ "2026-10": "~1-90000", "2026-11": "100000-100010" }, { model: "nfse" })).toEqual({ gaps: [], jumps: [{ from: 90001, to: 99999, month: "2026-11", or: "2026-10" }], scattered: ["2026-10"] });
  });

  it("inutilizado e dispensado não faltam", () => {
    expect(report({ "2026-11": "1-50,60-70" }, { voided: "51-55", excused: [[57, 59]] }).gaps).toEqual([{ from: 56, to: 56, month: "2026-11" }]);
  });

  it("grava quanto falta em cada mês e marca a série que pede um olhar", () => {
    const status = (months: Record<string, string>, voided = "") => seriesStatus({ model: "55", months, voided, excused: [] });
    expect(status({ "2026-11": "1-50,60-70", "2026-12": "71,74" }, "51-55")).toEqual({ gaps: { "2026-11": 4, "2026-12": 2 }, gapMonths: ["2026-11", "2026-12"], odd: undefined });
    expect(status({ "2026-11": "1-20,1001-1010" })).toEqual({ gaps: {}, gapMonths: [], odd: true });
    expect(status({ "2026-11": "~1-90000" }).odd).toBe(true);
  });

  it("número de um mês no meio dos números de outro não vira falta", () => {
    expect(report({ "2026-10": "1-9,11", "2026-11": "10,12-20" })).toEqual({ gaps: [], jumps: [], scattered: [] });
  });

  it("salto grande é mudança de numeração; perto das notas do mês, é falta", () => {
    expect(report({ "2026-11": "1-20,1001-1010" })).toEqual({ gaps: [], jumps: [{ from: 21, to: 1000, month: "2026-11" }], scattered: [] });
    expect(report({ "2026-10": "1-10", "2026-11": "1001-2000" }).gaps).toEqual([{ from: 11, to: 1000, month: "2026-11", or: "2026-10" }]);
    expect(report({ "2026-11": "1-5,56" }).gaps).toHaveLength(1);
    expect(report({ "2026-11": "1-5,57" }).jumps).toHaveLength(1);
  });

  it("na nota de serviço, cobra só o que é pouco perto do que existe", () => {
    expect(report({ "2026-11": "1-4,7" }, { model: "nfse" }).gaps).toEqual([{ from: 5, to: 6, month: "2026-11" }]);
    // A numeração é da prefeitura: nada a cobrar, nem salto por salto.
    expect(report({ "2026-11": "100,350,800,1400,2600,2900" }, { model: "nfse" })).toEqual({ gaps: [], jumps: [], scattered: ["2026-11"] });
    expect(report({ "2026-11": "10,14,18,22,26" }, { model: "nfse" }).scattered).toEqual(["2026-11"]);
  });

  it("não controla a série das notas avulsas", () => {
    expect([isSharedSerie("55", "890"), isSharedSerie("55", "919"), isSharedSerie("55", "920"), isSharedSerie("55", "1"), isSharedSerie("65", "900")]).toEqual([true, true, false, false, false]);
  });

  it("confere 24 meses de numeração espalhada num instante", () => {
    const months = Object.fromEntries(Array.from({ length: 24 }, (_, m) => [`20${25 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`, Array.from({ length: 500 }, (_, i) => m * 10_000 + i * 3).join(",")]));
    const start = performance.now();
    expect(report(months, { model: "nfse" }).gaps).toEqual([]);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
