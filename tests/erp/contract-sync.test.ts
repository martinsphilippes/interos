/**
 * Ajuste do contrato quando o ERP aplica uma alteração de módulos (etapas 2b e 2c da seção 22.1 de
 * docs/central-de-produtos.md): quando vira aditivo, quando não há o que cobrar, quando fica com o Financeiro, o que sai
 * do contrato ao desligar e quando a Implantação é avisada.
 */
import { describe, expect, it } from "vitest";
import { decideErpContractSync, ERP_NOTHING_TO_CHARGE, type ErpContractSyncInput } from "@/domain/erp/contract-sync";
import type { ErpUnitPrice } from "@/domain/erp/pricing";
import type { ContractErpRef, ProposalItem } from "@/domain/types";

const fmt = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;
const PACKAGE: ContractErpRef = { kind: "pacote", packageId: "pk1", packageName: "Varejo", packageVersion: 1, units: ["01.03"], unitNames: ["PDV"] };
const NAMES: Record<string, string> = { "05.06": "Cotações", "05.08": "Etiquetas", "05.19": "Notas de entrada", "01.03": "PDV" };
const PRICES: Record<string, ErpUnitPrice> = {
  "05.06": { kind: "cobrado", monthly: 49.9, setup: 120, description: "R$ 49,90/mês · implantação R$ 120,00", priceVersion: 2 },
  "05.19": { kind: "cobrado", monthly: 30, setup: 0, description: "R$ 30,00/mês", priceVersion: 1 },
  "01.03": { kind: "incluido", packageName: "Varejo" },
};

function item(over: Partial<ProposalItem> = {}): ProposalItem {
  return { productId: "erp", productName: "ERP Intercert", quantity: 1, setupValue: 0, monthlyValue: 300, hardwareValue: 0, discountPct: 0, ...over };
}

function input(over: Partial<ErpContractSyncInput> = {}): ErpContractSyncInput {
  return {
    plan: [],
    prices: PRICES,
    nameOf: (code) => NAMES[code] ?? code,
    contract: { number: "CT-0042", items: [item({ erp: PACKAGE })] },
    pendingContractNumber: null,
    erpProductIds: new Set(["erp"]),
    today: "2026-12-12",
    dateOf: (iso) => iso.slice(0, 10),
    fmt,
    ...over,
  };
}

/** Os textos da aba Módulos ERP não mostram valores nem o número do contrato. */
function expectNoValues(message: string) {
  expect(message).not.toMatch(/R\$|CT-0042|CT-0099/);
}

describe("módulo cobrado vira aditivo", () => {
  it("ligar agora: um item por módulo, preço de tabela, vigência hoje e o pacote dá o produto", () => {
    const d = decideErpContractSync(input({ plan: [{ code: "05.06", from: "inactive", to: "active" }, { code: "05.19", from: null, to: "active" }] }));
    expect(d.status).toBe("aditivo");
    expect(d.effectiveFrom).toBe("2026-12-12");
    expect(d.base?.erp).toEqual(PACKAGE);
    expect(d.lines).toEqual([
      { code: "05.06", name: "Cotações", monthly: 49.9, setup: 120, priceVersion: 2 },
      { code: "05.19", name: "Notas de entrada", monthly: 30, setup: 0, priceVersion: 1 },
    ]);
    expect([d.monthly, d.setup]).toEqual([79.9, 120]);
    expect(d.message).toBe("2 módulos cobrados entraram no contrato por aditivo.");
    expectNoValues(d.message);
  });

  it("fim do teste efetivado (em teste → ligado) passa a cobrar", () => {
    const d = decideErpContractSync(input({ plan: [{ code: "05.19", from: "trial", to: "active" }] }));
    expect(d.status).toBe("aditivo");
    expect(d.lines.map((l) => l.code)).toEqual(["05.19"]);
  });

  it("ligar na data: a vigência é a data agendada", () => {
    const d = decideErpContractSync(input({ plan: [{ code: "05.06", from: null, to: "activation_scheduled", effectiveAt: "2027-01-15T12:00:00.000Z" }] }));
    expect(d.status).toBe("aditivo");
    expect(d.effectiveFrom).toBe("2027-01-15");
  });

  it("sem o pacote, o item de um produto do ERP dá o produto", () => {
    const plain = item({ productId: "erp2" });
    const d = decideErpContractSync(input({ contract: { number: "CT-0042", items: [item({ productId: "tef" }), plain] }, erpProductIds: new Set(["erp2"]), plan: [{ code: "05.06", from: null, to: "active" }] }));
    expect(d.status).toBe("aditivo");
    expect(d.base).toBe(plain);
  });
});

describe("nada a cobrar", () => {
  it("já no contrato, sem preço (cortesia) e em teste: sem aditivo", () => {
    const d = decideErpContractSync(
      input({
        plan: [
          { code: "01.03", from: "inactive", to: "active" },
          { code: "05.08", from: null, to: "active" },
          { code: "05.19", from: null, to: "trial" },
        ],
      }),
    );
    expect(d.status).toBe("sem_cobranca");
    expect(d.message).toBe("Nada a cobrar: 1 já no contrato, 1 sem preço (cortesia), 1 em teste, sem cobrança durante o teste.");
    expect([d.monthly, d.setup, d.lines.length]).toEqual([0, 0, 0]);
  });

  it("o que já era pago (desligamento agendado desfeito) não cobra de novo", () => {
    const d = decideErpContractSync(input({ plan: [{ code: "05.06", from: "suspension_scheduled", to: "active" }] }));
    expect(d.status).toBe("sem_cobranca");
    expect(d.message).toBe("Nada a cobrar nesta alteração.");
  });
});

describe("sem contrato e ajustes do Financeiro", () => {
  const plan: ErpContractSyncInput["plan"] = [{ code: "05.06", from: null, to: "active" }];

  it("cliente sem contrato: liga sem cobrança", () => {
    const d = decideErpContractSync(input({ contract: null, plan }));
    expect(d.status).toBe("sem_contrato");
    expect(d.financeDetail).toBeNull();
  });

  it("contrato ainda não assinado: o Financeiro inclui o módulo antes da assinatura", () => {
    const d = decideErpContractSync(input({ contract: null, pendingContractNumber: "CT-0099", plan }));
    expect(d.status).toBe("manual");
    expectNoValues(d.message);
    expect(d.financeDetail).toContain("CT-0099");
    expect(d.financeDetail).toContain("R$ 49,90 por mês e implantação de R$ 120,00");
  });

  it("contrato sem item do ERP: o Financeiro escolhe o produto", () => {
    const d = decideErpContractSync(input({ contract: { number: "CT-0042", items: [item({ productId: "tef" })] }, plan }));
    expect(d.status).toBe("manual");
    expectNoValues(d.message);
    expect(d.financeDetail).toContain("CT-0042");
  });

  it("módulos cobrados em datas diferentes: um aditivo por data, pelo Financeiro", () => {
    const d = decideErpContractSync(input({ plan: [...plan, { code: "05.19", from: null, to: "activation_scheduled", effectiveAt: "2027-02-01T12:00:00.000Z" }] }));
    expect(d.status).toBe("manual");
    expectNoValues(d.message);
    expect(d.financeDetail).toContain("12/12/2026, 01/02/2027");
  });
});

describe("módulo cobrado à parte desligado no ERP (etapa 2c)", () => {
  const moduleItem = item({ erp: { kind: "modulo", unit: "05.06", unitName: "Cotações", priceVersion: 2, changeId: "chg1" }, monthlyValue: 49.9 });
  const contract = { number: "CT-0042", items: [item({ erp: PACKAGE }), moduleItem] };

  it("desligar agora: sai do contrato (aditivo de retirada); unidade do pacote não muda nada", () => {
    const d = decideErpContractSync(input({ contract, plan: [{ code: "05.06", from: "active", to: "inactive" }, { code: "01.03", from: "active", to: "suspended" }] }));
    expect(d.status).toBe("sem_cobranca");
    expect(d.message).toBe(ERP_NOTHING_TO_CHARGE);
    expect(d.turnedOff).toEqual(["05.06"]);
    expect(d.scheduledOff).toEqual([]);
  });

  it("desligamento agendado: sai na data (data vencida vale como hoje)", () => {
    const later = decideErpContractSync(input({ contract, plan: [{ code: "05.06", from: "active", to: "suspension_scheduled", effectiveAt: "2027-01-20T12:00:00.000Z" }] }));
    expect(later.turnedOff).toEqual([]);
    expect(later.scheduledOff).toEqual([{ code: "05.06", date: "2027-01-20" }]);
    const past = decideErpContractSync(input({ contract, plan: [{ code: "05.06", from: "active", to: "suspension_scheduled", effectiveAt: "2026-12-01T12:00:00.000Z" }] }));
    expect(past.scheduledOff).toEqual([{ code: "05.06", date: "2026-12-12" }]);
  });

  it("ativação agendada desfeita (de volta a desligado): sai do contrato agora", () => {
    const d = decideErpContractSync(input({ contract, plan: [{ code: "05.06", from: "activation_scheduled", to: "inactive" }] }));
    expect(d.turnedOff).toEqual(["05.06"]);
  });

  it("o que não está no contrato como módulo avulso não sai de nada", () => {
    const d = decideErpContractSync(input({ plan: [{ code: "05.19", from: "active", to: "inactive" }] }));
    expect([d.turnedOff, d.scheduledOff]).toEqual([[], []]);
  });
});

describe("implantação (etapa 2c)", () => {
  it("módulo cobrado com implantação avisa a Implantação; sem implantação, não", () => {
    const d = decideErpContractSync(input({ plan: [{ code: "05.06", from: null, to: "active" }, { code: "05.19", from: null, to: "active" }] }));
    expect(d.implementation).toEqual([{ code: "05.06", name: "Cotações" }]);
  });

  it("também quando fica com o Financeiro ou o cliente não tem contrato; em teste ou já no contrato, não", () => {
    const plan: ErpContractSyncInput["plan"] = [{ code: "05.06", from: null, to: "active" }];
    expect(decideErpContractSync(input({ contract: null, pendingContractNumber: "CT-0099", plan })).implementation.map((m) => m.code)).toEqual(["05.06"]);
    expect(decideErpContractSync(input({ contract: null, plan })).implementation.map((m) => m.code)).toEqual(["05.06"]);
    expect(decideErpContractSync(input({ plan: [{ code: "05.06", from: null, to: "trial" }] })).implementation).toEqual([]);
    expect(decideErpContractSync(input({ plan: [{ code: "01.03", from: "inactive", to: "active" }] })).implementation).toEqual([]);
  });
});
