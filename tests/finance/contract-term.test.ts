/**
 * Contrato sem prazo final (`termMonths` 0) e contrato assinado antes do INTEROS (`origin` "anterior"): textos de prazo,
 * vigência e renovação, valor do 1º ano, condições do aditivo e resumo do contratado.
 */
import { describe, expect, it, vi } from "vitest";
import { describeSnapshotValue } from "@/domain/contract-snapshot";
import { contractFieldValues, contractFirstYear, contractTotal } from "@/domain/contract-templates";
import { firstYearMonths, hasNoFixedTerm, isPriorContract, legacyNumbersLabel, termLabel, validityLabel } from "@/domain/contract-term";
import { buildContractSummary } from "@/components/finance/contract-summary";
import type { Contract } from "@/domain/types";

// O cartão de condições importa as server actions; aqui só interessa a entrada que ele monta.
vi.mock("@/server/finance/actions", () => ({ updateContractConditionsAction: vi.fn() }));
const { conditionsFormFromContract, conditionsPayload } = await import("@/components/finance/contract-conditions-card");

const START = "2020-09-11T12:00:00.000Z";
const FIXED: Contract = {
  id: "c1",
  organizationId: "org",
  createdAt: "2026-10-01T12:00:00.000Z",
  updatedAt: "2026-10-01T12:00:00.000Z",
  clientId: "cli1",
  number: "CT-2026-0001",
  version: 1,
  status: "liberado",
  items: [{ productId: "p1", productName: "Sistema", quantity: 1, setupValue: 0, monthlyValue: 100, hardwareValue: 0, discountPct: 0 }],
  setupTotal: 50,
  monthlyTotal: 100,
  hardwareTotal: 0,
  billingDay: 5,
  recurrence: "mensal",
  termMonths: 24,
  startDate: START,
  endDate: "2022-09-10T12:00:00.000Z",
  signers: [],
  financialStatus: "aprovado",
  documentIds: [],
  paymentMethod: "boleto",
};
const PRIOR: Contract = { ...FIXED, termMonths: 0, endDate: undefined, origin: "anterior", legacyContractIds: ["44"] };

describe("prazo e vigência em texto", () => {
  it("com prazo: meses e as duas datas; sem prazo final: diz isso e só o início", () => {
    expect([1, 12, 24].map(termLabel)).toEqual(["1 mês", "12 meses", "24 meses"]);
    expect([0, -1, Number.NaN].map(termLabel)).toEqual(Array(3).fill("Sem prazo final"));
    expect(validityLabel(START, FIXED.endDate)).toBe("11/09/2020 a 10/09/2022");
    expect(validityLabel(START)).toBe("desde 11/09/2020");
    expect([hasNoFixedTerm(FIXED), hasNoFixedTerm(PRIOR)]).toEqual([false, true]);
  });

  it("histórico de alterações: sem prazo final em vez de «0 meses»", () => {
    expect(describeSnapshotValue("termMonths", 0)).toBe("sem prazo final");
    expect(describeSnapshotValue("termMonths", 12)).toBe("12 meses");
  });

  it("número no sistema antigo, um ou mais", () => {
    expect(legacyNumbersLabel(["44"])).toBe("nº 44");
    expect(legacyNumbersLabel(["44", "45", "46"])).toBe("nº 44, 45 e 46");
    expect([legacyNumbersLabel([]), legacyNumbersLabel(undefined)]).toEqual([undefined, undefined]);
    expect([isPriorContract(PRIOR), isPriorContract(FIXED)]).toEqual([true, false]);
  });
});

describe("valores sem prazo final", () => {
  it("1º ano conta 12 meses (nunca zero mensalidades); o total acompanha", () => {
    expect([0, 6, 12, 24].map(firstYearMonths)).toEqual([12, 6, 12, 12]);
    expect(contractFirstYear(PRIOR)).toBe(1250);
    expect(contractTotal(PRIOR)).toBe(1250);
    expect(contractFirstYear(FIXED)).toBe(1250);
    expect(contractTotal(FIXED)).toBe(2450);
  });

  it("variável do modelo: «tempo indeterminado»", () => {
    const values = (contract: Contract) =>
      contractFieldValues({
        contract,
        client: { legalName: "Cliente Ltda", tradeName: "Cliente" },
        billingData: { address: { street: "Rua A", number: "10", district: "Centro", city: "Crato", state: "CE", zip: "63100-000" } },
        companyName: "Intercert",
        companyAddress: "Juazeiro do Norte/CE",
        issuedAt: "2026-12-29T15:00:00.000Z",
        labels: { recurrence: "Mensal" },
      });
    expect(values(PRIOR)["contrato.prazo_meses"]).toBe("tempo indeterminado");
    expect(values(FIXED)["contrato.prazo_meses"]).toBe("24 (vinte e quatro) meses");
  });
});

describe("condições do aditivo", () => {
  it("sem prazo final: prazo e renovação não vão (o contrato continua sem fim); o resto vai", () => {
    const form = { ...conditionsFormFromContract(PRIOR), billingDay: "10" };
    const payload = conditionsPayload(form, PRIOR);
    expect(payload).toMatchObject({ billingDay: 10, recurrence: "mensal", paymentMethod: "boleto" });
    for (const field of ["termMonths", "autoRenew", "renewalTermMonths", "noticeDays", "readjustment"]) expect(payload, field).not.toHaveProperty(field);
  });

  it("sem prazo final: a regra de reajuste entra sozinha, sem ligar a renovação", () => {
    const payload = conditionsPayload({ ...conditionsFormFromContract(PRIOR), readjustmentType: "percentual", readjustmentPercent: "4,5" }, PRIOR);
    expect(payload.readjustment).toEqual({ type: "percentual", percent: 4.5 });
    expect(payload).not.toHaveProperty("autoRenew");
  });

  it("com prazo: continua mandando prazo e renovação como antes", () => {
    expect(conditionsPayload(conditionsFormFromContract(FIXED), FIXED)).toMatchObject({ termMonths: 24 });
    expect(conditionsPayload({ ...conditionsFormFromContract(FIXED), autoRenew: true }, FIXED)).toMatchObject({ termMonths: 24, autoRenew: true, renewalTermMonths: 24, noticeDays: 30 });
  });
});

it("resumo do contratado: marca o contrato anterior ao INTEROS (as telas não mostram o documento do modelo)", () => {
  expect(buildContractSummary(PRIOR, { billings: [] }).prior).toBe(true);
  expect(buildContractSummary(FIXED, { billings: [] }).prior).toBeFalsy();
});
