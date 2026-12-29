/**
 * Regras puras da baixa automática dos boletos pagos (Bradesco 2b-2c-2): o valor da baixa (decisão do titular em
 * 10/12/2026, D-a: boleto pago com valor fora da faixa que ele aceita baixa pelo valor da cobrança, com aviso), a faixa
 * com multa e juros, a janela da lista de pagos e quais boletos a conferência rápida (a cada 5 minutos) consulta.
 */
import { describe, expect, it } from "vitest";
import { decidePaidAmount, expectedPaidMax, isNearDue, PAYMENT_WATCH, PAYMENTS_LOOKBACK_DAYS, PAYMENTS_RECENT_DAYS, paymentsWindowStart, pickPaymentChecks } from "@/domain/bank-payment";

const CHARGES = { finePct: 2, interestMonthPct: 1 };

describe("maior valor que o boleto aceita", () => {
  it("pago até o vencimento: o próprio valor", () => {
    expect(expectedPaidMax({ amount: 290, dueDate: "2026-12-10", paidAt: "2026-12-10", charges: CHARGES })).toBe(290);
    expect(expectedPaidMax({ amount: 290, dueDate: "2026-12-10", paidAt: "2026-12-01", charges: CHARGES })).toBe(290);
  });

  it("pago com atraso: valor + multa + juros de cada dia desde o vencimento (valor × % ao mês ÷ 30)", () => {
    // 290 + 2% (5,80) + 1% ao mês por 10 dias (290 × 0,01 ÷ 30 × 10 = 0,97)
    expect(expectedPaidMax({ amount: 290, dueDate: "2026-12-10", paidAt: "2026-12-20", charges: CHARGES })).toBe(296.77);
    expect(expectedPaidMax({ amount: 290, dueDate: "2026-12-10T12:00:00.000Z", paidAt: "2026-12-20", charges: { finePct: 0, interestMonthPct: 0 } })).toBe(290);
  });
});

describe("valor da baixa (D-a)", () => {
  const base = { billingAmount: 290, dueDate: "2026-12-10", paidAt: "2026-12-10", charges: CHARGES, tolerance: 1 };

  it("sem o valor pago (ou zero): o valor da cobrança, sem aviso", () => {
    expect(decidePaidAmount({ ...base })).toEqual({ amount: 290 });
    expect(decidePaidAmount({ ...base, reported: 0 })).toEqual({ amount: 290 });
  });

  it("dentro da faixa: o valor pago (inclusive centavos a menos dentro da tolerância e multa e juros do atraso)", () => {
    expect(decidePaidAmount({ ...base, reported: 290 })).toEqual({ amount: 290 });
    expect(decidePaidAmount({ ...base, reported: 289.5 })).toEqual({ amount: 289.5 });
    expect(decidePaidAmount({ ...base, paidAt: "2026-12-20", reported: 296.77 })).toEqual({ amount: 296.77 });
  });

  it("o achado do simulador: boleto de R$ 150,00 com R$ 1,50 pagos — baixa pelo valor da cobrança e aviso com os dois valores", () => {
    expect(decidePaidAmount({ billingAmount: 150, dueDate: "2024-07-08", paidAt: "2024-07-08", reported: 1.5, charges: CHARGES, tolerance: 1 })).toEqual({
      amount: 150,
      divergence: { reported: 1.5, min: 149, max: 151 },
    });
  });

  it("abaixo da tolerância: o boleto não aceita pagamento parcial, então é leitura a conferir (nunca pendência parcial)", () => {
    expect(decidePaidAmount({ ...base, reported: 288 })).toEqual({ amount: 290, divergence: { reported: 288, min: 289, max: 291 } });
  });

  it("acima do que multa e juros permitem (ex.: 100 vezes o valor): valor da cobrança e aviso", () => {
    expect(decidePaidAmount({ ...base, reported: 29_000 })).toEqual({ amount: 290, divergence: { reported: 29_000, min: 289, max: 291 } });
    expect(decidePaidAmount({ ...base, paidAt: "2026-12-20", reported: 300 })).toEqual({ amount: 290, divergence: { reported: 300, min: 289, max: 297.77 } });
  });

  it("sem a multa e os juros do provedor, não há limite de cima (só o de baixo)", () => {
    expect(decidePaidAmount({ billingAmount: 290, dueDate: "2026-12-10", paidAt: "2026-12-10", reported: 500, tolerance: 1 })).toEqual({ amount: 500 });
    expect(decidePaidAmount({ billingAmount: 290, dueDate: "2026-12-10", paidAt: "2026-12-10", reported: 2.9, tolerance: 1 })).toEqual({ amount: 290, divergence: { reported: 2.9, min: 289 } });
  });
});

describe("janela da lista de pagos", () => {
  const today = "2026-12-10";

  it("sem boleto em aberto (ou emitido há poucos dias): os últimos 7 dias", () => {
    expect(PAYMENTS_RECENT_DAYS).toBe(7);
    expect(paymentsWindowStart(today)).toBe("2026-12-03");
    expect(paymentsWindowStart(today, "2026-12-08")).toBe("2026-12-03");
  });

  it("desde a emissão do boleto em aberto mais antigo, no máximo 60 dias atrás (o que o banco alcança)", () => {
    expect(paymentsWindowStart(today, "2026-11-10")).toBe("2026-11-10");
    expect(paymentsWindowStart(today, "2026-11-10T15:00:00.000Z")).toBe("2026-11-10");
    expect(PAYMENTS_LOOKBACK_DAYS).toBe(60);
    expect(paymentsWindowStart(today, "2026-08-01")).toBe("2026-10-11");
  });
});

describe("conferência rápida: quais boletos consultar nesta rodada", () => {
  const today = "2026-12-29";
  const now = new Date("2026-12-29T18:00:00.000Z");
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

  it("perto do vencimento: de 10 dias atrás até 7 dias à frente", () => {
    expect(isNearDue("2027-01-05", today)).toBe(true);
    expect(isNearDue("2026-12-19", today)).toBe(true);
    expect(isNearDue("2026-12-18", today)).toBe(false);
    expect(isNearDue("2027-01-06", today)).toBe(false);
  });

  it("perto do vencimento a cada rodada (5 min, com folga de 1 min); longe dele, a cada 15 minutos; nunca consultado entra", () => {
    const items = [
      { id: "longe-recente", dueKey: "2027-01-20" },
      { id: "perto-agora", dueKey: "2027-01-05" },
      { id: "perto-5min", dueKey: "2027-01-05" },
      { id: "nunca", dueKey: "2027-02-10" },
      { id: "longe-16min", dueKey: "2027-01-20" },
    ];
    const last = { "longe-recente": ago(10), "perto-agora": ago(1), "perto-5min": ago(4.5), "longe-16min": ago(16) };
    // Perto do vencimento primeiro; depois os demais (nunca consultado antes de quem está atrasado).
    expect(pickPaymentChecks(items, last, now, today)).toEqual({ ids: ["perto-5min", "nunca", "longe-16min"], due: 3 });
  });

  it("em cada grupo, quem espera há mais tempo além do intervalo passa na frente; empate pelo vencimento mais antigo", () => {
    const items = [
      { id: "b", dueKey: "2027-01-05" },
      { id: "a", dueKey: "2027-01-03" },
      { id: "c", dueKey: "2027-01-04" },
    ];
    const last = { a: ago(10), b: ago(10), c: ago(30) };
    expect(pickPaymentChecks(items, last, now, today).ids).toEqual(["c", "a", "b"]);
    expect(pickPaymentChecks(items, last, now, today, { ...PAYMENT_WATCH, max: 2 })).toEqual({ ids: ["c", "a"], due: 3 });
    expect(pickPaymentChecks(items, {}, now, today, { ...PAYMENT_WATCH, max: 0 })).toEqual({ ids: [], due: 3 });
  });

  it("lote grande de boletos recém-emitidos não tira a vez dos que vencem agora, e o inverso também", () => {
    const fresh = Array.from({ length: 60 }, (_, i) => ({ id: `novo${String(i).padStart(2, "0")}`, dueKey: "2027-01-18" }));
    const near = Array.from({ length: 5 }, (_, i) => ({ id: `perto${i}`, dueKey: "2027-01-02" }));
    const lastNear = Object.fromEntries(near.map((n) => [n.id, ago(6)]));
    const r = pickPaymentChecks([...fresh, ...near], lastNear, now, today);
    expect(r.due).toBe(65);
    expect(r.ids).toHaveLength(25);
    expect(r.ids.slice(0, 5)).toEqual(near.map((n) => n.id));

    // Vencimento cheio: os demais ainda ficam com 20% das vagas.
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `cheio${String(i).padStart(2, "0")}`, dueKey: "2027-01-05" }));
    const far = [{ id: "longe1", dueKey: "2027-01-25" }, { id: "longe2", dueKey: "2027-01-26" }];
    const r2 = pickPaymentChecks([...many, ...far], {}, now, today);
    expect(r2.ids).toHaveLength(25);
    expect(r2.ids.slice(-2)).toEqual(["longe1", "longe2"]);
    expect(r2.ids.slice(0, 23).every((id) => id.startsWith("cheio"))).toBe(true);
  });

  it("data de última consulta ilegível conta como nunca consultado", () => {
    expect(pickPaymentChecks([{ id: "x", dueKey: "2027-01-05" }], { x: "ontem" }, now, today).ids).toEqual(["x"]);
  });
});
