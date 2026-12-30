/**
 * Cartões de /estoque: cada um abre a lista que soma o seu número (?situacao=). "Abaixo do mínimo" compara o
 * disponível (em mãos − reservado), e "Valor em estoque" soma também os itens desativados com unidades em mãos.
 */
import { describe, expect, it } from "vitest";
import { RESERVATION_STATE_LABELS, isBelowMinimum, reservationState, type ReservationState } from "@/domain/stock";

const RESERVATION_STATES = Object.keys(RESERVATION_STATE_LABELS) as ReservationState[];
import { inItemSituation, inReservationSituation, isItemSituation, isReservationSituation } from "@/components/stock/model";

describe("recortes de itens", () => {
  it("abaixo do mínimo usa o disponível (sem os reservados), não o que há em mãos", () => {
    const balance = { onHand: 10, reserved: 8 };
    expect(isBelowMinimum(balance, 3)).toBe(true);
    expect(inItemSituation({ belowMinimum: isBelowMinimum(balance, 3), onHand: 10 }, "abaixo-do-minimo")).toBe(true);
    expect(inItemSituation({ belowMinimum: false, onHand: 10 }, "abaixo-do-minimo")).toBe(false);
  });

  it("em estoque: qualquer item com unidade em mãos (a base do valor, inclusive desativados)", () => {
    expect(inItemSituation({ belowMinimum: false, onHand: 1 }, "em-estoque")).toBe(true);
    expect(inItemSituation({ belowMinimum: true, onHand: 0 }, "em-estoque")).toBe(false);
  });

  it("valores da URL", () => {
    expect(isItemSituation("abaixo-do-minimo")).toBe(true);
    expect(isItemSituation("em-estoque")).toBe(true);
    expect(isItemSituation("disponivel")).toBe(false);
    expect(isReservationSituation("faltando")).toBe(true);
    expect(isReservationSituation("devolucao")).toBe(true);
    expect(isReservationSituation(undefined)).toBe(false);
  });
});

describe("recortes de reservas", () => {
  it("faltando = aguardando estoque ou separada em parte (as que o cartão conta); devolução = contrato cancelado com equipamento no cliente", () => {
    const faltando = RESERVATION_STATES.filter((s) => inReservationSituation(s, "faltando"));
    expect(faltando).toEqual(["aguardando", "parcial"]);
    expect(RESERVATION_STATES.filter((s) => inReservationSituation(s, "devolucao"))).toEqual(["devolucao_pendente"]);
    // Reserva ativa com falta (o cartão conta) está sempre em um dos dois estados.
    expect(inReservationSituation(reservationState({ status: "ativa", quantity: 3, reserved: 0, delivered: 0, returned: 0 }), "faltando")).toBe(true);
    expect(inReservationSituation(reservationState({ status: "ativa", quantity: 3, reserved: 1, delivered: 0, returned: 0 }), "faltando")).toBe(true);
    expect(inReservationSituation(reservationState({ status: "ativa", quantity: 3, reserved: 3, delivered: 0, returned: 0 }), "faltando")).toBe(false);
    expect(inReservationSituation(reservationState({ status: "cancelada", quantity: 2, reserved: 0, delivered: 2, returned: 1 }), "devolucao")).toBe(true);
  });
});
