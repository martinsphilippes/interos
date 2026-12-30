/**
 * Cobrança sem contrato (avulsa): ligada só ao cliente, com número próprio (AV-2026-0001) no lugar do número do
 * contrato. Não entra na receita mensal (MRR), não gera comissão nem libera implantação: isso continua vindo do
 * contrato. Puro: sem servidor.
 */
import type { Billing } from "./types";

/** Meses no máximo de uma vez: acima disso, o caminho é um contrato. */
export const STANDALONE_MAX_MONTHS = 24;
export const STANDALONE_DESCRIPTION_MAX = 80;

export const isStandaloneBilling = (b: Pick<Billing, "contractId">): boolean => !b.contractId;

/** Número que identifica a cobrança (tela, banco, boleto): o do contrato ou, sem contrato, o dela. */
export function billingNumber(b: Pick<Billing, "contractId" | "reference">, contract: { number: string } | null | undefined): string {
  return contract?.number ?? (isStandaloneBilling(b) ? b.reference : undefined) ?? "—";
}

/** "contrato CT-2026-0001" ou "cobrança avulsa AV-2026-0001". */
export function billingOrigin(b: Pick<Billing, "contractId" | "reference">, contract: { number: string } | null | undefined): string {
  return `${isStandaloneBilling(b) ? "cobrança avulsa" : "contrato"} ${billingNumber(b, contract)}`;
}

/** Descrição da cobrança avulsa com a parcela: "Consultoria" ou "Consultoria (2)". undefined = cobrança de contrato. */
export function standaloneLabel(b: Partial<Pick<Billing, "description" | "installment">>): string | undefined {
  return b.description ? `${b.description}${b.installment ? ` (${b.installment})` : ""}` : undefined;
}

/** Chave do recorte de escopo: o contrato ou, sem contrato, o cliente (vale o vendedor dele). */
export const clientScopeKey = (clientId: string) => `cliente:${clientId}`;
export const billingScopeKey = (b: { contractId?: string; clientId: string }) => b.contractId || clientScopeKey(b.clientId);

/** Vencimentos mês a mês a partir do primeiro, no mesmo dia (dia 31 cai no último dia dos meses curtos). */
export function monthlyDueDates(first: string, months: number): string[] {
  const [y, m, d] = first.split("-").map(Number);
  return Array.from({ length: months }, (_, i) => {
    const last = new Date(Date.UTC(y, m + i, 0)).getUTCDate();
    return new Date(Date.UTC(y, m - 1 + i, Math.min(d, last))).toISOString().slice(0, 10);
  });
}
