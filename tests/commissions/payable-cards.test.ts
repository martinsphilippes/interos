/**
 * Cartões de Contas a Pagar (padrão dos painéis): as três faixas do prazo dos títulos em aberto (vencido, vence em até 30
 * dias, programado) não se sobrepõem, o pago no mês é só o com baixa no mês corrente, e o filtro de situação das comissões
 * junta canceladas e estornadas (a lista do cartão "Canceladas e estornadas").
 */
import { describe, expect, it } from "vitest";
import {
  COMMISSION_VOID_FILTER,
  inCommissionStatusFilter,
  paidInMonth,
  payableCardTotals,
  payableDueWindow,
  payableSoonUntil,
  payableStatusBreakdown,
  type PayableCardRow,
} from "@/domain/commissions";

const TODAY = "2026-12-30";

describe("faixas do prazo dos títulos em aberto", () => {
  it("vence até hoje + 30 dias, inclusive (atravessa o ano)", () => {
    expect(payableSoonUntil(TODAY)).toBe("2027-01-29");
    expect(payableSoonUntil("2026-02-01")).toBe("2026-03-03");
  });

  it("vencido antes de hoje; hoje e até o 30º dia vencem logo; depois, programado", () => {
    expect(payableDueWindow("aprovado", "2026-12-29", TODAY)).toBe("vencidos");
    expect(payableDueWindow("previsto", TODAY, TODAY)).toBe("30d");
    expect(payableDueWindow("a_pagar", "2027-01-29", TODAY)).toBe("30d");
    expect(payableDueWindow("a_pagar", "2027-01-30", TODAY)).toBe("depois");
  });

  it("pago e cancelado não estão em nenhuma faixa", () => {
    expect(payableDueWindow("pago", "2026-12-01", TODAY)).toBeNull();
    expect(payableDueWindow("cancelado", "2027-03-01", TODAY)).toBeNull();
  });

  it("pago no mês: só o com baixa no mês, de qualquer vencimento", () => {
    expect(paidInMonth("pago", "2026-12-02", "2026-12")).toBe(true);
    expect(paidInMonth("pago", "2026-11-30", "2026-12")).toBe(false);
    expect(paidInMonth("pago", undefined, "2026-12")).toBe(false);
    expect(paidInMonth("a_pagar", "2026-12-02", "2026-12")).toBe(false);
  });
});

describe("totais dos cartões", () => {
  const row = (status: PayableCardRow["status"], due: string, amount: number, paidOn?: string): PayableCardRow => ({ status, due, amount, paidOn });
  const rows = [
    row("previsto", "2026-12-10", 100.1),
    row("aprovado", "2026-12-29", 200.2),
    row("a_pagar", "2026-12-29", 50),
    row("previsto", TODAY, 10),
    row("a_pagar", "2027-01-29", 0.3),
    row("previsto", "2027-02-15", 1000),
    row("aprovado", "2027-05-01", 500),
    // Pago em dezembro com vencimento em novembro conta no "Pago em dezembro"; pago em novembro, não.
    row("pago", "2026-11-20", 300, "2026-12-05"),
    row("pago", "2026-11-20", 999, "2026-11-25"),
    row("cancelado", "2026-12-01", 777),
  ];
  const totals = payableCardTotals(rows, TODAY);

  it("cada título em aberto em uma só faixa, com valor, quantidade e as situações", () => {
    expect(totals.vencidos).toEqual({ count: 3, amount: 350.3, byStatus: { previsto: 1, aprovado: 1, a_pagar: 1 } });
    expect(totals["30d"]).toEqual({ count: 2, amount: 10.3, byStatus: { previsto: 1, aprovado: 0, a_pagar: 1 } });
    expect(totals.depois).toEqual({ count: 2, amount: 1500, byStatus: { previsto: 1, aprovado: 1, a_pagar: 0 } });
    const open = rows.filter((r) => r.status !== "pago" && r.status !== "cancelado");
    expect(totals.vencidos.count + totals["30d"].count + totals.depois.count).toBe(open.length);
  });

  it("pago no mês corrente, com o fim da faixa de 30 dias e o mês", () => {
    expect(totals.pagosMes).toEqual({ count: 1, amount: 300 });
    expect([totals.until, totals.month]).toEqual(["2027-01-29", "2026-12"]);
  });

  it("explicação do cartão pelas situações, sem o \"(s)\"", () => {
    expect(payableStatusBreakdown(totals.vencidos.byStatus)).toBe("1 previsto · 1 aprovado · 1 a pagar");
    expect(payableStatusBreakdown({ previsto: 12, aprovado: 0, a_pagar: 3 })).toBe("12 previstos · 3 a pagar");
    expect(payableStatusBreakdown({ previsto: 0, aprovado: 0, a_pagar: 0 })).toBe("");
  });
});

describe("filtro de situação das comissões", () => {
  it("sem filtro, canceladas e estornadas ficam fora da lista", () => {
    expect([inCommissionStatusFilter("paga", undefined), inCommissionStatusFilter("cancelada", undefined), inCommissionStatusFilter("estornada", undefined)]).toEqual([true, false, false]);
  });

  it("o filtro do cartão traz canceladas e estornadas juntas", () => {
    expect([inCommissionStatusFilter("cancelada", COMMISSION_VOID_FILTER), inCommissionStatusFilter("estornada", COMMISSION_VOID_FILTER), inCommissionStatusFilter("paga", COMMISSION_VOID_FILTER)]).toEqual([true, true, false]);
  });

  it("uma situação traz só ela", () => {
    expect([inCommissionStatusFilter("cancelada", "cancelada"), inCommissionStatusFilter("estornada", "cancelada")]).toEqual([true, false]);
  });
});
