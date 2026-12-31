import "server-only";
/**
 * Aviso de recolher o carnê: folhas impressas cuja cobrança foi cancelada (cancelamento, aditivo, reajuste) continuam na
 * mão do cliente. O boleto é baixado no banco, mas o papel não some sozinho.
 */
import type { Billing, Contract } from "@/domain/types";
import { formatDate, plural } from "@/lib/format";
import { notifyFinance } from "./bank-emission";

/** Avisa o Financeiro, uma vez por carnê e motivo. Nunca impede o cancelamento. */
export async function noticeCarneCancelled(cancelled: readonly Billing[], contract: Contract | null, why: string): Promise<void> {
  const byCarne = new Map<string, Billing[]>();
  for (const b of cancelled) if (b.carne) byCarne.set(b.carne.id, [...(byCarne.get(b.carne.id) ?? []), b]);
  for (const [id, sheets] of byCarne) {
    const dues = sheets.map((b) => b.dueDate).sort();
    const range = dues.length > 1 ? `${formatDate(dues[0])} a ${formatDate(dues[dues.length - 1])}` : formatDate(dues[0]);
    try {
      await notifyFinance(sheets[0], contract, {
        title: `Recolher o carnê do cliente${contract ? ` · ${contract.number}` : ""}`,
        body: `${why}: ${plural(sheets.length, "folha")} do carnê impresso (${range}) ${sheets.length === 1 ? "não vale" : "não valem"} mais. Recolha o carnê e, se o cliente continuar, gere outro na página do contrato.`,
        key: `carne_recolher_${id}_${dues[0].slice(0, 10)}_${sheets.length}`,
      });
    } catch (error) {
      console.error(`[financeiro] falha ao avisar do carnê ${id}`, error);
    }
  }
}
