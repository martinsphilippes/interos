/**
 * Regras puras da baixa automática dos boletos pagos (Bradesco 2b-2c-2): o valor da baixa (decisão do titular em
 * 10/12/2026, D-a: boleto pago com valor fora da faixa que ele aceita baixa pelo valor da cobrança, com aviso), a faixa
 * com multa e juros, o dia em que o vencido é dado como não pago, a janela da lista de pagos e a leitura dela em fatias,
 * com a marca do que já foi lido, e quais boletos a conferência rápida (a cada 5 minutos) consulta.
 */
import { describe, expect, it } from "vitest";
import {
  decidePaidAmount,
  expectedPaidMax,
  extendCoverage,
  isNearDue,
  PAYMENT_WATCH,
  PAYMENTS_LOOKBACK_DAYS,
  PAYMENTS_RECENT_DAYS,
  PAYMENTS_SLICE_DAYS,
  paymentsSlices,
  paymentsWindowStart,
  pickPaymentChecks,
  splitSlice,
  unpaidSince,
  usableCoverage,
  type PaymentsCoverage,
  type PaymentsSlice,
} from "@/domain/bank-payment";
import { addDaysKey, daysBetween } from "@/domain/readjustment";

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

describe("dia em que o boleto vencido é dado como não pago", () => {
  it("espera o dia útil em que o banco mostra os pagamentos do vencimento", () => {
    expect(unpaidSince("2027-01-05")).toBe("2027-01-07"); // terça: o banco mostra na quarta
    expect(unpaidSince("2027-01-08")).toBe("2027-01-12"); // sexta: mostra na segunda
    expect(unpaidSince("2027-02-05")).toBe("2027-02-11"); // sexta antes do Carnaval: mostra na quarta de cinzas
  });

  it("vencimento em dia sem banco: ainda se paga no dia útil seguinte", () => {
    expect(unpaidSince("2027-01-10")).toBe("2027-01-13"); // domingo: paga na segunda, mostra na terça
    expect(unpaidSince("2027-01-01")).toBe("2027-01-06"); // feriado na sexta: paga na segunda, mostra na terça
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

describe("leitura da lista de pagos em fatias, com a marca do que já foi lido", () => {
  const today = "2027-01-08";

  it("sem marca: os últimos 7 dias, até ontem (o banco mostra o pagamento no dia útil seguinte)", () => {
    expect(paymentsSlices({ today })).toEqual([{ from: "2027-01-01", to: "2027-01-07" }]);
    expect(paymentsSlices({ today, oldestOpenEmission: "2027-01-06" })).toEqual([{ from: "2027-01-01", to: "2027-01-07" }]);
  });

  it("com a marca em dia: relê só os últimos 7 dias dela, por mais antigo que seja o boleto em aberto dentro da marca", () => {
    const coverage = { since: "2026-12-01", until: "2027-01-07" };
    expect(paymentsSlices({ today, coverage, oldestOpenEmission: "2026-12-10" })).toEqual([{ from: "2027-01-01", to: "2027-01-07" }]);
    // Primeira rodada do dia: a marca foi até anteontem.
    expect(paymentsSlices({ today, coverage: { ...coverage, until: "2027-01-06" } })).toEqual([{ from: "2026-12-31", to: "2027-01-07" }]);
  });

  it("rotina parada por dias: retoma de onde parou (7 dias antes do fim da marca), em fatias de até 10 dias, da mais antiga para a mais nova", () => {
    expect(PAYMENTS_SLICE_DAYS).toBe(10);
    expect(paymentsSlices({ today, coverage: { since: "2026-11-20", until: "2026-12-20" } })).toEqual([
      { from: "2026-12-14", to: "2026-12-23" },
      { from: "2026-12-24", to: "2027-01-02" },
      { from: "2027-01-03", to: "2027-01-07" },
    ]);
  });

  it("boleto em aberto mais antigo que a marca (ou sem marca): anda para trás até a emissão dele, da mais nova para a mais antiga, no máximo 60 dias", () => {
    expect(paymentsSlices({ today, oldestOpenEmission: "2026-12-15" })).toEqual([
      { from: "2027-01-01", to: "2027-01-07" },
      { from: "2026-12-22", to: "2026-12-31", backwards: true },
      { from: "2026-12-15", to: "2026-12-21", backwards: true },
    ]);
    expect(paymentsSlices({ today, coverage: { since: "2026-12-30", until: "2027-01-07" }, oldestOpenEmission: "2026-12-28" })).toEqual([
      { from: "2027-01-01", to: "2027-01-07" },
      { from: "2026-12-28", to: "2026-12-29", backwards: true },
    ]);
    const all = paymentsSlices({ today, oldestOpenEmission: "2026-06-01" });
    expect(all.at(-1)).toMatchObject({ from: addDaysKey(today, -PAYMENTS_LOOKBACK_DAYS) });
    expect(all.every((s) => daysBetween(s.from, s.to) < PAYMENTS_SLICE_DAYS)).toBe(true);
  });

  it("marca que terminou antes do que o banco alcança não serve mais: recomeça sem ela", () => {
    const old: PaymentsCoverage = { since: "2026-09-01", until: "2026-10-01" };
    expect(usableCoverage(old, today)).toBeNull();
    expect(paymentsSlices({ today, coverage: old })).toEqual([{ from: "2027-01-01", to: "2027-01-07" }]);
    // No limite: a leitura começa no primeiro dia que o banco alcança, que encosta na marca.
    const edge: PaymentsCoverage = { since: "2026-10-01", until: "2026-11-08" };
    expect(usableCoverage(edge, today)).toBe(edge);
    expect(paymentsSlices({ today, coverage: edge })[0].from).toBe("2026-11-09");
    expect(usableCoverage({ since: "2027-01-07", until: "2027-01-01" }, today)).toBeNull();
    expect(usableCoverage(null, today)).toBeNull();
  });

  it("fatia que o banco não entregou inteira: metades na ordem em que a marca avança; um dia só não se divide", () => {
    expect(splitSlice({ from: "2027-01-01", to: "2027-01-07" })).toEqual([
      { from: "2027-01-01", to: "2027-01-04" },
      { from: "2027-01-05", to: "2027-01-07" },
    ]);
    expect(splitSlice({ from: "2026-12-28", to: "2026-12-29", backwards: true })).toEqual([
      { from: "2026-12-29", to: "2026-12-29", backwards: true },
      { from: "2026-12-28", to: "2026-12-28", backwards: true },
    ]);
    expect(splitSlice({ from: "2027-01-05", to: "2027-01-05" })).toBeNull();
  });

  it("a marca só cresce com fatia que encosta nela: nenhum dia não lido entra no período", () => {
    expect(extendCoverage(null, { from: "2027-01-01", to: "2027-01-07" })).toEqual({ since: "2027-01-01", until: "2027-01-07" });
    const coverage = { since: "2026-12-10", until: "2026-12-31" };
    expect(extendCoverage(coverage, { from: "2027-01-01", to: "2027-01-07" })).toEqual({ since: "2026-12-10", until: "2027-01-07" });
    expect(extendCoverage(coverage, { from: "2026-12-25", to: "2027-01-03" })).toEqual({ since: "2026-12-10", until: "2027-01-03" });
    expect(extendCoverage(coverage, { from: "2026-12-01", to: "2026-12-09" })).toEqual({ since: "2026-12-01", until: "2026-12-31" });
    expect(extendCoverage(coverage, { from: "2027-01-05", to: "2027-01-07" })).toEqual({ since: "2027-01-05", until: "2027-01-07" });
    expect(extendCoverage(coverage, { from: "2026-11-01", to: "2026-11-05" })).toEqual(coverage);
  });

  it("qualquer marca e qualquer emissão: lendo as fatias na ordem (inteiras ou pela metade), a marca nunca tem buraco e chega até ontem", () => {
    for (const untilBack of [1, 2, 5, 12, 40, 59, 60, 61, 90]) {
      for (const emissionBack of [0, 3, 8, 25, 60, 120]) {
        const coverage: PaymentsCoverage | null = untilBack === 90 ? null : { since: addDaysKey(today, -untilBack - 4), until: addDaysKey(today, -untilBack) };
        let current = usableCoverage(coverage, today);
        const read = new Set<string>();
        const queue: PaymentsSlice[] = paymentsSlices({ today, coverage, oldestOpenEmission: addDaysKey(today, -emissionBack) });
        let halved = false;
        while (queue.length > 0) {
          const slice = queue.shift()!;
          expect(slice.from >= addDaysKey(today, -PAYMENTS_LOOKBACK_DAYS)).toBe(true);
          expect(slice.to < today).toBe(true);
          const halves = halved ? null : splitSlice(slice);
          halved = !halved;
          if (halves) {
            queue.unshift(...halves);
            continue;
          }
          for (let d = slice.from; d <= slice.to; d = addDaysKey(d, 1)) read.add(d);
          current = extendCoverage(current, slice);
          // Todo dia da marca foi lido agora ou já estava na marca anterior.
          for (let d = current.since; d <= current.until; d = addDaysKey(d, 1)) expect(read.has(d) || (coverage !== null && d >= coverage.since && d <= coverage.until)).toBe(true);
        }
        expect(current?.until).toBe(addDaysKey(today, -1));
        expect(current!.since <= paymentsWindowStart(today, addDaysKey(today, -emissionBack))).toBe(true);
      }
    }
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
