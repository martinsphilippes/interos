/**
 * Produto "sem preço": à venda, com mensalidade no tipo de cobrança, e mensalidade zerada. Vendido assim, entraria a
 * R$ 0,00 na oportunidade, na proposta e no contrato. Nada é gravado: o aviso some sozinho quando o preço é digitado.
 *
 * Cobrança "Único" fica de fora: pode ser gratuita de propósito, e é o tipo certo para o produto que não tem mensalidade.
 */
import type { Product } from "@/domain/types";
import { formatCurrency } from "@/lib/format";

export function isMissingPrice(product: Pick<Product, "active" | "billingType" | "monthlyPrice">): boolean {
  return product.active && product.billingType !== "unico" && !(product.monthlyPrice > 0);
}

/** Aviso na linha do item (oportunidade, proposta, contrato) enquanto o valor não é digitado. */
export const MISSING_PRICE_HINT = "Produto sem preço no cadastro: digite o valor mensal.";

/** Nome do produto numa lista de escolha: avisa antes de escolher. */
export function productOptionLabel(option: { name: string; missingPrice?: boolean }): string {
  return option.missingPrice ? `${option.name} (sem preço)` : option.name;
}

/** O que os clientes pagam hoje por um produto (mensalidade por unidade), para ajudar a decidir o preço de tabela. */
export interface PaidToday {
  clients: number;
  min: number;
  max: number;
}

/** Resume os vínculos em vigor por produto. Cancelado não conta; o mesmo cliente com duas linhas conta uma vez. */
export function paidTodayByProduct(links: readonly { productId: string; clientId: string; quantity: number; monthlyValue: number; status: string }[]): Map<string, PaidToday> {
  const clients = new Map<string, Set<string>>();
  const result = new Map<string, PaidToday>();
  for (const link of links) {
    if (link.status === "cancelado") continue;
    const unit = Math.round((link.monthlyValue / Math.max(1, link.quantity)) * 100) / 100;
    const seen = clients.get(link.productId) ?? new Set<string>();
    clients.set(link.productId, seen.add(link.clientId));
    const current = result.get(link.productId);
    result.set(link.productId, { clients: seen.size, min: Math.min(current?.min ?? unit, unit), max: Math.max(current?.max ?? unit, unit) });
  }
  return result;
}

/** "2 clientes pagam de R$ 65,00 a R$ 80,00" (texto de apoio ao lado do campo de preço). */
export function paidTodayText(paid: PaidToday | undefined): string {
  if (!paid) return "nenhum cliente usa este produto";
  const one = paid.clients === 1;
  const who = one ? "1 cliente" : `${paid.clients} clientes`;
  if (paid.max === 0) return `${who} sem cobrança`;
  const values = paid.min === paid.max ? formatCurrency(paid.max) : `de ${formatCurrency(paid.min)} a ${formatCurrency(paid.max)}`;
  return `${who} ${one ? "paga" : "pagam"} ${values}`;
}
