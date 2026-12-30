import { describe, expect, it } from "vitest";
import { billingNumber, billingOrigin, billingScopeKey, monthlyDueDates, standaloneLabel } from "@/domain/standalone-billing";
import { boletoSeuNumero } from "@/domain/bradesco-cobranca";
import { boletoSendBlock } from "@/domain/boleto-send";
import { standaloneBillingSchema } from "@/server/finance/schemas";

describe("cobrança sem contrato", () => {
  it("vencimentos mês a mês: dia 31 cai no último dia dos meses curtos e volta ao 31; vira o ano", () => {
    expect(monthlyDueDates("2027-10-31", 5)).toEqual(["2027-10-31", "2027-11-30", "2027-12-31", "2028-01-31", "2028-02-29"]);
    expect(monthlyDueDates("2027-03-10", 1)).toEqual(["2027-03-10"]);
  });

  it("identificação: número próprio sem contrato, do contrato com ele", () => {
    const avulsa = { clientId: "c1", reference: "AV-2027-0001" };
    expect(billingOrigin(avulsa, null)).toBe("cobrança avulsa AV-2027-0001");
    expect(billingOrigin({ contractId: "k" }, { number: "CT-1" })).toBe("contrato CT-1");
    expect(billingNumber({ contractId: "k", reference: "AV-9" }, null)).toBe("—");
    expect(billingScopeKey(avulsa)).toBe("cliente:c1");
    expect(billingScopeKey({ clientId: "c1", contractId: "k" })).toBe("k");
    expect(standaloneLabel({ description: "Consultoria", installment: 2 })).toBe("Consultoria (2)");
    expect(standaloneLabel({ installment: 2 })).toBeUndefined();
  });

  it("«seu número» do boleto cabe em 25 letras e é único por mês", () => {
    const refs = Array.from({ length: 24 }, (_, i) => boletoSeuNumero("AV-2027-0001", { type: "servico", installment: i + 1 }));
    expect(new Set(refs).size).toBe(24);
    expect(refs[23]).toBe("AV-2027-0001-S24");
  });

  it("envio do boleto: a falta de contrato só impede quando a cobrança é de contrato", () => {
    const base = { billing: { status: "aberta" as const, dueDate: "2027-02-01" }, boletoRef: "1", contract: null, client: { status: "ativo" as const }, mobile: "5588999999999", today: "2027-01-10" };
    expect(boletoSendBlock({ ...base, standalone: true })).toBeNull();
    expect(boletoSendBlock(base)?.text).toContain("não encontrado");
  });

  it("validação do pedido", () => {
    const ok = { clientId: "c1", description: "Consultoria", type: "servico", amount: 100, dueDate: "2027-02-01", months: 1 };
    expect(standaloneBillingSchema.safeParse(ok).success).toBe(true);
    for (const bad of [{ amount: 0 }, { amount: -5 }, { months: 0 }, { months: 25 }, { description: "  a " }, { dueDate: "01/02/2027" }, { clientId: "" }]) expect(standaloneBillingSchema.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
});
