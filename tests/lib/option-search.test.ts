import { describe, expect, it } from "vitest";
import { matchesOption } from "@/lib/option-search";

describe("matchesOption", () => {
  const mei = "50.251.389 CAMILA DA SILVA";
  it("acha por qualquer parte do nome, em qualquer ordem", () => {
    expect(matchesOption(mei, "camila")).toBe(true);
    expect(matchesOption(mei, "silva  cam")).toBe(true);
    expect(matchesOption(mei, "camila souza")).toBe(false);
  });
  it("ignora acento e pontuação", () => {
    expect(matchesOption("JOÃO COMÉRCIO", "joao comercio")).toBe(true);
    expect(matchesOption(mei, "50251389")).toBe(true);
    expect(matchesOption(mei, "50.251")).toBe(true);
  });
  it("sem nada digitado, mostra tudo", () => {
    expect(matchesOption(mei, "")).toBe(true);
    expect(matchesOption(mei, "  ")).toBe(true);
  });
});
