/**
 * Carnê: os boletos das próximas mensalidades de um contrato, impressos juntos (3 por folha A4) para quem quer pagar
 * pelo papel. Cada folha é uma cobrança normal com o boleto já registrado no banco; a marca `Billing.carne` diz a qual
 * carnê ela pertence. Regras puras.
 */
import { hasPrintableBoleto } from "./boleto-print";
import type { Billing } from "./types";

export const CARNE_DEFAULT_MONTHS = 6;
export const CARNE_MAX_MONTHS = 24;
/** Atalhos da tela (qualquer número até o máximo também vale). */
export const CARNE_MONTH_CHOICES = [6, 12, 18, 24] as const;
/** Clientes por vez na tela «Carnês». */
export const CARNE_BATCH_LIMIT = 50;

/** Endereço do PDF do carnê. */
export const carnePdfHref = (contractId: string, carneId: string) => `/api/financeiro/contratos/${encodeURIComponent(contractId)}/carne?carne=${encodeURIComponent(carneId)}`;

type CarneBilling = Pick<Billing, "id" | "status" | "dueDate" | "amount" | "carne" | "provider" | "externalId" | "boleto" | "emissionProblems">;

export interface CarneView {
  id: string;
  total: number;
  at: string;
  firstDue: string;
  lastDue: string;
  /** Soma das folhas ainda a pagar. */
  amount: number;
  /** Quando alguém marcou como impresso. */
  printedAt?: string;
  printedByName?: string;
  /** Folhas ainda a pagar, na ordem. */
  open: string[];
  /** Das que estão a pagar, as que ainda não têm boleto conferido (o PDF espera por elas). */
  missing: string[];
  paid: number;
  /** Folhas que o cliente tem na mão e não valem mais (cobrança cancelada ou refeita com outro valor). */
  cancelled: number;
}

/**
 * Carnês do contrato que ainda importam: os que têm folha a pagar e o mais novo, se ele tem folhas canceladas a
 * recolher. Um carnê refeito por outro (sem folha a pagar) sai da tela.
 */
export function carnesOf(billings: readonly CarneBilling[]): CarneView[] {
  const groups = new Map<string, CarneBilling[]>();
  for (const b of billings) if (b.carne) groups.set(b.carne.id, [...(groups.get(b.carne.id) ?? []), b]);
  const views = [...groups].map(([id, own]): CarneView => {
    const sheets = [...own].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const open = sheets.filter((b) => b.status === "aberta" || b.status === "vencida");
    return {
      id,
      total: sheets[0].carne!.total,
      at: sheets[0].carne!.at,
      firstDue: sheets[0].dueDate,
      lastDue: sheets[sheets.length - 1].dueDate,
      amount: open.reduce((sum, b) => sum + b.amount, 0),
      ...(sheets[0].carne!.printedAt ? { printedAt: sheets[0].carne!.printedAt, printedByName: sheets[0].carne!.printedByName } : {}),
      open: open.map((b) => b.id),
      missing: open.filter((b) => !hasPrintableBoleto(b)).map((b) => b.id),
      paid: sheets.filter((b) => b.status === "paga").length,
      cancelled: sheets.filter((b) => b.status === "cancelada").length,
    };
  });
  views.sort((a, b) => b.at.localeCompare(a.at));
  return views.filter((v, i) => v.open.length > 0 || (i === 0 && v.cancelled > 0));
}
