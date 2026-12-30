/**
 * Administração › Produtos: filtros que os cartões "Ativos recorrentes" e "Ativos sem modelo de implantação" abrem
 * (?cobranca= e ?modelo=), somando o mesmo número do cartão.
 */
import { describe, expect, it } from "vitest";
import { matchesProductBilling, matchesProductTemplate } from "@/components/admin/admin-model";

describe("cobrança", () => {
  it("recorrente = recorrente ou setup + recorrente; único = só cobrança única; vazio = todos", () => {
    expect(matchesProductBilling("recorrente", "recorrente")).toBe(true);
    expect(matchesProductBilling("ambos", "recorrente")).toBe(true);
    expect(matchesProductBilling("unico", "recorrente")).toBe(false);
    expect(matchesProductBilling("unico", "unico")).toBe(true);
    expect(matchesProductBilling("ambos", "unico")).toBe(false);
    expect(matchesProductBilling("unico", "")).toBe(true);
  });
});

describe("modelo de implantação", () => {
  it("com, sem ou todos", () => {
    expect(matchesProductTemplate("tpl-1", "com")).toBe(true);
    expect(matchesProductTemplate(undefined, "com")).toBe(false);
    expect(matchesProductTemplate(undefined, "sem")).toBe(true);
    expect(matchesProductTemplate("tpl-1", "sem")).toBe(false);
    expect(matchesProductTemplate(undefined, "")).toBe(true);
  });
});
