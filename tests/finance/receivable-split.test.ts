/**
 * "A receber" separado pelo prazo na tela de Contratos (30/12/2026, pedido do titular): o que já venceu ou vence em até
 * 30 dias e o que vence depois (as mensalidades que a cobrança recorrente já gerou para os próximos meses), com as mesmas
 * faixas da Contas a Receber — os números das duas telas batem.
 */
import { describe, expect, it } from "vitest";
import { agingBucket, RECEIVABLE_SOON_DAYS, splitReceivable } from "@/server/finance/billing";

const today = "2026-12-30";
const due = (key: string) => `${key}T12:00:00.000Z`;

describe("a receber em 30 dias e depois", () => {
  it("vencida e a vencer em até 30 dias contam no curto prazo; do 31º dia em diante, depois", () => {
    const r = splitReceivable(
      [
        { dueDate: due("2026-12-01"), amount: 100 }, // vencida há 29 dias
        { dueDate: due("2026-12-30"), amount: 10 }, // vence hoje
        { dueDate: due("2027-01-05"), amount: 175.5 },
        { dueDate: due("2027-01-29"), amount: 1 }, // 30º dia: ainda no curto prazo
        { dueDate: due("2027-01-30"), amount: 2 }, // 31º dia: depois
        { dueDate: due("2027-03-05"), amount: 200 },
      ],
      today,
    );
    expect(r).toEqual({ soon: 286.5, later: 202, soonCount: 4, laterCount: 2 });
  });

  it("a mesma fronteira das faixas da Contas a Receber", () => {
    expect(RECEIVABLE_SOON_DAYS).toBe(30);
    expect(agingBucket({ dueDate: due("2027-01-29") }, today)).toBe("a_vencer_8_30");
    expect(agingBucket({ dueDate: due("2027-01-30") }, today)).toBe("a_vencer_31");
  });

  it("soma em centavos, sem sobra de ponto flutuante; lista vazia dá zero", () => {
    const tenths = Array.from({ length: 10 }, () => ({ dueDate: due("2027-01-05"), amount: 0.1 }));
    expect(splitReceivable(tenths, today)).toEqual({ soon: 1, later: 0, soonCount: 10, laterCount: 0 });
    expect(splitReceivable([], today)).toEqual({ soon: 0, later: 0, soonCount: 0, laterCount: 0 });
  });

  it("a carga de 29/12: janeiro no curto prazo, fevereiro e março depois", () => {
    const month = (key: string, n: number, amount: number) => Array.from({ length: n }, () => ({ dueDate: due(key), amount }));
    const r = splitReceivable([...month("2027-01-05", 3, 150), ...month("2027-02-05", 3, 150), ...month("2027-03-05", 3, 150)], today);
    expect(r).toEqual({ soon: 450, later: 900, soonCount: 3, laterCount: 6 });
  });
});
