import type { ReservationState } from "@/domain/stock";

/** Abas de /estoque (?aba=). Só "configuracao" é uma seção do catálogo; as outras são a própria tela. */
export const STOCK_TABS = ["itens", "reservas", "movimentacoes", "series", "configuracao"] as const;
export type StockTab = (typeof STOCK_TABS)[number];

/** O que quem está vendo pode fazer na tela (cada action revalida no servidor). */
export interface StockCan {
  costs: boolean;
  editItems: boolean;
  entry: boolean;
  exit: boolean;
  reservations: boolean;
  adjust: boolean;
  configEdit: boolean;
}

/**
 * Recortes das listas abertos pelos cartões de /estoque (?situacao=): cada um soma o número do seu cartão.
 * Itens: "abaixo-do-minimo" (o disponível, sem os reservados, abaixo do mínimo) e "em-estoque" (itens com unidades em
 * mãos, inclusive desativados: a base do "Valor em estoque"). Reservas: "faltando" (aguardando estoque ou separadas em
 * parte) e "devolucao" (contrato cancelado com equipamento ainda no cliente).
 */
export const ITEM_SITUATIONS = ["abaixo-do-minimo", "em-estoque"] as const;
export type ItemSituation = (typeof ITEM_SITUATIONS)[number];
export const RESERVATION_SITUATIONS = ["faltando", "devolucao"] as const;
export type ReservationSituation = (typeof RESERVATION_SITUATIONS)[number];

export const ITEM_SITUATION_LABELS: Record<ItemSituation, string> = {
  "abaixo-do-minimo": "itens abaixo do mínimo",
  "em-estoque": "itens com unidades em estoque (inclusive desativados)",
};
export const RESERVATION_SITUATION_LABELS: Record<ReservationSituation, string> = {
  faltando: "reservas aguardando estoque",
  devolucao: "devoluções pendentes",
};

export function isItemSituation(value: string | undefined): value is ItemSituation {
  return (ITEM_SITUATIONS as readonly string[]).includes(value ?? "");
}

export function isReservationSituation(value: string | undefined): value is ReservationSituation {
  return (RESERVATION_SITUATIONS as readonly string[]).includes(value ?? "");
}

export function inItemSituation(row: { belowMinimum: boolean; onHand: number }, situacao: ItemSituation): boolean {
  return situacao === "abaixo-do-minimo" ? row.belowMinimum : row.onHand > 0;
}

export function inReservationSituation(state: ReservationState, situacao: ReservationSituation): boolean {
  return situacao === "faltando" ? state === "aguardando" || state === "parcial" : state === "devolucao_pendente";
}
