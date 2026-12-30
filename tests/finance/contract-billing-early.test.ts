import { describe, expect, it } from "vitest";
import { earlyBillingLimits, isBillingBeforeSignature, isContractSigned, isSignatureLate, keepsRecurringBillings } from "@/domain/contract-billing-early";
import type { Contract } from "@/domain/types";
import { planContractBillings } from "@/server/finance/service";

const signer = (status: "pendente" | "assinado") => ({ name: "Ana Cliente", email: "ana@cliente.com.br", role: "Sócia", status });
const early = { reason: "Cliente já usa o sistema", signBy: "2026-12-30", authorizedBy: "u1", authorizedByName: "Fin", authorizedAt: "2026-12-15T12:00:00.000Z" };
const contract = (over: Partial<Contract> = {}): Contract =>
  ({ id: "c1", status: "aguardando_contrato", signers: [signer("pendente")], items: [], setupTotal: 0, monthlyTotal: 100, hardwareTotal: 0, recurrence: "mensal", termMonths: 2, billingDay: 10, ...over }) as Contract;

describe("cobrança antes da assinatura", () => {
  it("só vale enquanto a assinatura está pendente e o contrato não foi cancelado", () => {
    expect(isBillingBeforeSignature(contract())).toBe(false);
    expect(isBillingBeforeSignature(contract({ billingBeforeSignature: early }))).toBe(true);
    expect(isBillingBeforeSignature(contract({ billingBeforeSignature: early, status: "cancelado" }))).toBe(false);
    const signed = contract({ billingBeforeSignature: early, signatureEnvelopeId: "e1", signers: [signer("assinado")] });
    expect(isContractSigned(signed)).toBe(true);
    expect(isBillingBeforeSignature(signed)).toBe(false);
  });

  it("o dia do prazo ainda está dentro do prazo", () => {
    const c = contract({ billingBeforeSignature: early });
    expect(isSignatureLate(c, "2026-12-30")).toBe(false);
    expect(isSignatureLate(c, "2026-12-31")).toBe(true);
    expect(earlyBillingLimits("2026-12-30")).toEqual({ suggested: "2027-01-14", max: "2027-06-28" });
  });

  it("as próximas mensalidades seguem depois do primeiro pagamento; em pendência, não", () => {
    const c = contract({ billingBeforeSignature: early });
    expect(keepsRecurringBillings(c, false)).toBe(false);
    expect(keepsRecurringBillings(c, true)).toBe(true);
    expect(keepsRecurringBillings({ ...c, status: "pendencia" }, true)).toBe(false);
    expect(keepsRecurringBillings(contract({ status: "aguardando_assinatura" }), true)).toBe(false);
    expect(keepsRecurringBillings(contract({ status: "liberado" }), false)).toBe(true);
  });

  it("«Gerar cobranças» exige a assinatura ou a liberação", () => {
    expect(planContractBillings(contract(), [])).toMatchObject({ ok: false });
    expect(planContractBillings(contract({ billingBeforeSignature: early }), [])).toMatchObject({ ok: true });
    expect(planContractBillings(contract({ billingBeforeSignature: early, status: "cancelado" }), [])).toMatchObject({ ok: false });
  });
});
