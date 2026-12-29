/**
 * O que a barra de «Emitir no banco» oferece na tela Cobranças: quem pode ser marcado, quem o botão rápido marca e o que
 * ficou travado. Regras puras, sem React nem servidor (testáveis).
 */
import { bankEmissionState, BULK_LIMIT, bulkEmissionCandidate, bulkScheduleCandidate, type BankEmissionView, type ChargeCheck, type EmissionView } from "@/domain/billing-emission";
import { formatNumber } from "@/lib/format";

export type EmissionRow = EmissionView & BankEmissionView & { id: string; clientId: string; daysToDue: number; bankCheck?: ChargeCheck };

export interface EmissionPick {
  /** Podem ser marcadas: esperam boleto e nada impede o banco de registrar (na ordem da lista). */
  selectable: string[];
  /**
   * Destas, as que vencem na janela de emissão e o banco ainda não recusou: as do botão rápido. As que já estão na
   * emissão automática vão por último: a rotina cuida delas, e a rodada seguinte não volta às mesmas.
   */
  ready: string[];
  /** Das prontas, as que já estão na emissão automática. */
  automatic: string[];
  /** Podem «Voltar para a emissão automática». */
  schedulable: string[];
  /** Recusadas pelo banco: fora do botão rápido enquanto houver prontas, senão cada rodada voltaria a elas. */
  refused: string[];
  /** Clientes com cadastro incompleto entre as cobranças que esperam boleto. */
  incompleteClients: number;
}

export function pickForEmission(rows: readonly EmissionRow[], leadDays: number): EmissionPick {
  const selectable: string[] = [];
  const waiting: string[] = [];
  const automatic: string[] = [];
  const schedulable: string[] = [];
  const refused: string[] = [];
  const incomplete = new Set<string>();
  for (const b of rows) {
    const wasRefused = bankEmissionState(b) === "recusada";
    if (wasRefused) refused.push(b.id);
    if (!bulkEmissionCandidate(b, b.daysToDue)) continue;
    if (b.bankCheck) {
      if (b.bankCheck.clientMissing.length > 0) incomplete.add(b.clientId);
      continue;
    }
    selectable.push(b.id);
    if (bulkScheduleCandidate(b, b.daysToDue)) schedulable.push(b.id);
    if (!wasRefused && b.daysToDue > 0 && b.daysToDue <= leadDays) (b.chargeStatus === "emissao_agendada" ? automatic : waiting).push(b.id);
  }
  return { selectable, ready: [...waiting, ...automatic], automatic, schedulable, refused, incompleteClients: incomplete.size };
}

/** Separa quem segue na rodada de quem a pessoa desmarcou nas anteriores (na ordem da lista). */
export function splitLeftOut(ids: readonly string[], leftOut: (id: string) => boolean): { ids: string[]; out: string[] } {
  return { ids: ids.filter((id) => !leftOut(id)), out: ids.filter(leftOut) };
}

/** «Marcar 100 prontas (de 497)»: quantas o toque marca e, quando não cabem numa rodada, de quantas. */
export function quickPickLabel(verb: string, noun: string, total: number): string {
  const n = Math.min(total, BULK_LIMIT);
  return `${verb} ${n} ${noun}${n === 1 ? "" : "s"}${total > n ? ` (de ${formatNumber(total)})` : ""}`;
}
