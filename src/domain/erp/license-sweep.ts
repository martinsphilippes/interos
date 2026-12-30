/**
 * Rotina diária das licenças do ERP (etapa 2c-2 da seção 22.1 de docs/central-de-produtos.md), parte pura: o que a
 * licença de uma empresa pede hoje. O servidor (src/server/erp/license-sweep.ts) cria as tarefas e faz o aditivo.
 *
 * - Teste grátis que acaba em até 3 dias (decisão 2 de 30/12/2026): tarefa para o vendedor, uma por unidade e data
 *   de fim (prorrogar o teste muda a data e gera outra).
 * - Teste que acabou sem o cliente contratar: o item continua «em teste» com o fim já passado (contratar troca o
 *   estado do item por uma versão nova). Outra tarefa para o vendedor, no dia em que o módulo desliga.
 * - Desligamento agendado que chegou à data: o módulo cobrado à parte sai do contrato (o servidor confere o contrato).
 *
 * As datas são as de São Paulo (`dateOf`). O que passou antes da janela de cada caso fica de fora: a rotina não
 * remexe no passado (licenças antigas, de antes da etapa) e uma rodada perdida ainda é recuperada.
 */
import type { ErpLicenseItem } from "./license";
import { addDaysKey, daysBetween } from "@/domain/readjustment";

/** Quantos dias antes do fim do teste o vendedor recebe a tarefa. */
export const TRIAL_REMINDER_DAYS = 3;
/** Teste que acabou há mais dias que isso não gera tarefa (rotina parada ou teste antigo). */
export const TRIAL_ENDED_LOOKBACK_DAYS = 7;
/** Desligamento agendado com a data há mais dias que isso não tira o módulo sozinho (o Financeiro já foi avisado). */
export const SCHEDULED_OFF_LOOKBACK_DAYS = 31;

export interface LicenseSweepInput {
  items: readonly Pick<ErpLicenseItem, "code" | "state" | "until" | "effectiveAt">[];
  now: Date;
  /** Hoje em São Paulo (AAAA-MM-DD). */
  today: string;
  /** Dia (AAAA-MM-DD) do instante ISO em São Paulo. */
  dateOf: (iso: string) => string;
}

export interface LicenseSweepPlan {
  /** Teste que acaba hoje ou nos próximos dias (`daysLeft` = 0 é hoje). `day` = último dia do teste. */
  trialEnding: { code: string; until: string; day: string; daysLeft: number }[];
  /** Teste que acabou sem contratar (`day` = último dia do teste). */
  trialEnded: { code: string; until: string; day: string }[];
  /** Desligamento agendado que chegou à data (`day` = dia do desligamento). */
  scheduledOff: { code: string; effectiveAt: string; day: string }[];
}

const instant = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : Number.NaN);

/** O que a licença pede hoje. Item sem data (teste sem fim, agendamento sem data) não pede nada. */
export function planLicenseSweep(input: LicenseSweepInput): LicenseSweepPlan {
  const plan: LicenseSweepPlan = { trialEnding: [], trialEnded: [], scheduledOff: [] };
  const nowMs = input.now.getTime();
  for (const item of input.items) {
    if (item.state === "trial" && item.until) {
      const end = instant(item.until);
      if (!Number.isFinite(end)) continue;
      const day = input.dateOf(item.until);
      if (end >= nowMs) {
        const daysLeft = daysBetween(input.today, day);
        if (daysLeft <= TRIAL_REMINDER_DAYS) plan.trialEnding.push({ code: item.code, until: item.until, day, daysLeft: Math.max(0, daysLeft) });
      } else if (day >= addDaysKey(input.today, -TRIAL_ENDED_LOOKBACK_DAYS)) {
        plan.trialEnded.push({ code: item.code, until: item.until, day });
      }
    } else if (item.state === "suspension_scheduled" && item.effectiveAt) {
      const at = instant(item.effectiveAt);
      if (!Number.isFinite(at) || at > nowMs) continue;
      const day = input.dateOf(item.effectiveAt);
      if (day >= addDaysKey(input.today, -SCHEDULED_OFF_LOOKBACK_DAYS)) plan.scheduledOff.push({ code: item.code, effectiveAt: item.effectiveAt, day });
    }
  }
  return plan;
}
