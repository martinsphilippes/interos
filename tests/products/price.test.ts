/** Produto "sem preço" (src/domain/products/price.ts) e a validação dos preços digitados no aviso da tela de Produtos. */
import { describe, expect, it } from "vitest";
import { isMissingPrice, paidTodayByProduct, paidTodayText, productOptionLabel } from "@/domain/products/price";
import { setProductPricesSchema } from "@/server/admin/schemas";

const product = (over: Partial<Parameters<typeof isMissingPrice>[0]> = {}) => ({ active: true, billingType: "recorrente" as const, monthlyPrice: 0, ...over });
const link = (productId: string, clientId: string, monthlyValue: number, over: { quantity?: number; status?: string } = {}) => ({ productId, clientId, monthlyValue, quantity: 1, status: "ativo", ...over });
/** formatCurrency separa "R$" do valor com espaço rígido. */
const plain = (text: string) => text.replace(/\u00a0/g, " ");

describe("sem preço", () => {
  it("à venda, com mensalidade no tipo de cobrança, e mensalidade zerada", () => {
    expect(isMissingPrice(product())).toBe(true);
    expect(isMissingPrice(product({ billingType: "ambos" }))).toBe(true);
  });

  it("não avisa: com preço, fora de venda ou cobrança única (pode ser gratuita de propósito)", () => {
    expect(isMissingPrice(product({ monthlyPrice: 50 }))).toBe(false);
    expect(isMissingPrice(product({ active: false }))).toBe(false);
    expect(isMissingPrice(product({ billingType: "unico" }))).toBe(false);
  });

  it("campo ainda vazio na gaveta conta como sem preço", () => {
    expect(isMissingPrice(product({ monthlyPrice: Number.NaN }))).toBe(true);
  });

  it("a lista de escolha avisa antes de escolher", () => {
    expect(productOptionLabel({ name: "PIN PDV", missingPrice: true })).toBe("PIN PDV (sem preço)");
    expect(productOptionLabel({ name: "ZPos", missingPrice: false })).toBe("ZPos");
  });
});

describe("o que os clientes pagam hoje", () => {
  const paid = paidTodayByProduct([
    link("um", "a", 50),
    link("dois", "a", 65),
    link("dois", "b", 160, { quantity: 2 }),
    link("dois", "c", 10, { status: "cancelado" }),
    link("mesmo", "a", 20),
    link("mesmo", "a", 30, { status: "suspenso" }),
    link("zero", "a", 0),
  ]);

  it("resume por unidade, sem os cancelados, e conta cada cliente uma vez", () => {
    expect(paid.get("um")).toEqual({ clients: 1, min: 50, max: 50 });
    expect(paid.get("dois")).toEqual({ clients: 2, min: 65, max: 80 });
    expect(paid.get("mesmo")).toEqual({ clients: 1, min: 20, max: 30 });
    expect(paid.get("outro")).toBeUndefined();
  });

  it("texto ao lado do campo", () => {
    expect(plain(paidTodayText(paid.get("um")))).toBe("1 cliente paga R$ 50,00");
    expect(plain(paidTodayText(paid.get("dois")))).toBe("2 clientes pagam de R$ 65,00 a R$ 80,00");
    expect(paidTodayText(paid.get("zero"))).toBe("1 cliente sem cobrança");
    expect(paidTodayText(undefined)).toBe("nenhum cliente usa este produto");
  });
});

describe("preços digitados no aviso", () => {
  const messageOf = (items: unknown) => {
    const result = setProductPricesSchema.safeParse({ items });
    return result.success ? null : result.error.issues[0].message;
  };

  it("aceita um ou mais produtos, com adesão zerada", () => {
    expect(messageOf([{ id: "p1", setupPrice: 0, monthlyPrice: 50 }, { id: "p2", setupPrice: 100, monthlyPrice: 79.9 }])).toBeNull();
  });

  it("recusa mensalidade zerada, valor negativo, lista vazia e produto repetido", () => {
    expect(messageOf([{ id: "p1", setupPrice: 0, monthlyPrice: 0 }])).toBe("Digite a mensalidade");
    expect(messageOf([{ id: "p1", setupPrice: -1, monthlyPrice: 50 }])).toBe("Valor de adesão não pode ser negativo");
    expect(messageOf([])).toBe("Digite pelo menos um preço");
    expect(messageOf([{ id: "p1", setupPrice: 0, monthlyPrice: 50 }, { id: "p1", setupPrice: 0, monthlyPrice: 60 }])).toBe("Produto repetido na lista");
  });
});
