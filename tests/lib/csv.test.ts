/** CSV: escrita para o Excel em português e leitura (src/lib/csv.ts). */
import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "@/lib/csv";

describe("escrita", () => {
  it("abre no Excel em português: BOM, ponto e vírgula e quebra de linha do Windows", () => {
    expect(toCsv([["Nome", "Valor"], ["Padaria São José", "10,50"]])).toBe("\uFEFFNome;Valor\r\nPadaria São José;10,50\r\n");
  });
  it("volta igual pela leitura, com aspas, separador e quebra de linha no texto", () => {
    const rows = [["a;b", 'diz "oi"', "duas\nlinhas"], ["", "x", "y"]];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
  it("texto que o Excel executaria como fórmula fica como texto; número negativo não muda", () => {
    expect(toCsv([["=1+1", "+55 11", "@soma", "-10,50", "-2", "-cmd", "\t=1"]])).toBe("\uFEFF'=1+1;'+55 11;'@soma;-10,50;-2;'-cmd;'\t=1\r\n");
  });
});
