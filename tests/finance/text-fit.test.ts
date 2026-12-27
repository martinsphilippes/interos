/** Texto dentro de uma caixa de tamanho fixo (campos do PDF do boleto): onde quebra, quando diminui e quando corta. */
import { describe, expect, it } from "vitest";
import { breakLines, fitText, lineHeight, type MeasureText } from "@/domain/text-fit";

/** Régua de teste: cada letra ocupa metade do tamanho da fonte. */
const measure: MeasureText = (text, size) => (text.length * size) / 2;
const upTo = (chars: number) => (line: string) => line.length <= chars;

describe("Quebra de linhas", () => {
  const address = "AVENIDA EXEMPLO, 4900, LAGOA SECA, JUAZEIRO DO NORTE/CE, CEP 63040-602";

  it("quebra nas vírgulas (que ficam no fim da linha) e no ponto do meio (que some), não no meio do nome", () => {
    expect(breakLines(address, upTo(48))).toEqual(["AVENIDA EXEMPLO, 4900, LAGOA SECA,", "JUAZEIRO DO NORTE/CE, CEP 63040-602"]);
    expect(breakLines("Rua das Flores, 10 · Centro · Crato/CE", upTo(28))).toEqual(["Rua das Flores, 10 · Centro", "Crato/CE"]);
    expect(breakLines(address, upTo(200))).toEqual([address]);
  });

  it("o pedaço comprido demais quebra entre palavras; a palavra comprida demais, entre letras", () => {
    expect(breakLines("Conjunto Habitacional Nova Esperança, 12", upTo(22))).toEqual(["Conjunto Habitacional", "Nova Esperança, 12"]);
    expect(breakLines("ABCDEFGHIJ, 1", upTo(4))).toEqual(["ABCD", "EFGH", "IJ,", "1"]);
  });

  it("não perde nem repete nada, e texto vazio não tem linha", () => {
    expect(breakLines(address, upTo(20)).join(" ")).toBe(address);
    expect(breakLines("ABCDEFGHIJ", upTo(3), "letra").join("")).toBe("ABCDEFGHIJ");
    expect(breakLines("", upTo(10))).toEqual([]);
  });
});

describe("Texto na caixa", () => {
  const box = { width: 100, height: lineHeight(10) * 2, size: 10, minSize: 6 };

  it("cabe no tamanho normal: nada muda, e cada parágrafo começa uma linha", () => {
    expect(fitText("Curto", box, measure)).toEqual({ size: 10, lines: ["Curto"] });
    expect(fitText("Nome\nEndereço", box, measure)).toEqual({ size: 10, lines: ["Nome", "Endereço"] });
  });

  it("não cabe: diminui a letra até caber, sem cortar", () => {
    const text = "Rua das Flores, 1234, Centro, Juazeiro do Norte";
    const { size, lines } = fitText(text, box, measure);
    expect(size).toBeLessThan(10);
    expect(size).toBeGreaterThanOrEqual(6);
    expect(lines.join(" ")).toBe(text);
    expect(lines.length * lineHeight(size)).toBeLessThanOrEqual(box.height + 0.01);
    expect(Math.max(...lines.map((l) => measure(l, size)))).toBeLessThanOrEqual(box.width + 0.01);
  });

  it("nem na menor letra: corta com reticências, dentro da caixa", () => {
    const { size, lines } = fitText("palavra ".repeat(60).trim(), box, measure);
    expect(size).toBe(6);
    expect(lines.length * lineHeight(size)).toBeLessThanOrEqual(box.height + 0.01);
    expect(lines.at(-1)!.endsWith("…")).toBe(true);
    expect(Math.max(...lines.map((l) => measure(l, size)))).toBeLessThanOrEqual(box.width + 0.01);
  });
});
