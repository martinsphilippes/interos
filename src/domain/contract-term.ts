/**
 * Prazo e vigência do contrato em texto, e o contrato assinado antes do INTEROS.
 *
 * Sem prazo final (`termMonths` 0): vale até alguém cancelar. Não há fim de vigência nem renovação, e as mensalidades
 * seguem o horizonte rolante (`hasRollingBilling`). Puro: usado no servidor, nas telas e nos documentos.
 */
import { formatDate } from "@/lib/format";
import type { Contract } from "./types";

export const NO_FIXED_TERM_LABEL = "Sem prazo final";
export const NO_RENEWAL_LABEL = "Não se aplica (sem prazo final)";

/** Contrato assinado fora do INTEROS e trazido do sistema antigo: sem signatários nem documento gerado aqui. */
export function isPriorContract(c: Pick<Contract, "origin">): boolean {
  return c.origin === "anterior";
}

export function hasNoFixedTerm(c: Pick<Contract, "termMonths">): boolean {
  return !(c.termMonths > 0);
}

/** "12 meses", "1 mês" ou "Sem prazo final". */
export function termLabel(months: number): string {
  if (!(months > 0)) return NO_FIXED_TERM_LABEL;
  return `${months} ${months === 1 ? "mês" : "meses"}`;
}

/** "11/09/2020 a 10/09/2021" ou, sem fim, "desde 11/09/2020". */
export function validityLabel(startDate: string, endDate?: string): string {
  return endDate ? `${formatDate(startDate)} a ${formatDate(endDate)}` : `desde ${formatDate(startDate)}`;
}

/** Meses que contam no valor do 1º ano: até 12; sem prazo final, 12. */
export function firstYearMonths(months: number): number {
  return months > 0 ? Math.min(12, months) : 12;
}

/** "nº 44" ou "nº 44, 45 e 46": como o contrato é conhecido no sistema antigo. */
export function legacyNumbersLabel(numbers: readonly string[] | undefined): string | undefined {
  if (!numbers?.length) return undefined;
  return `nº ${numbers.length === 1 ? numbers[0] : `${numbers.slice(0, -1).join(", ")} e ${numbers[numbers.length - 1]}`}`;
}
