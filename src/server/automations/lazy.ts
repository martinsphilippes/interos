import "server-only";
import type { SweepKey } from "./schemas";

/** Varreduras do banco: a baixa dos boletos pagos, as cobranças que venceram sem pagamento e a emissão dos agendados. */
export const BANK_SWEEPS: SweepKey[] = ["conciliacao_bancaria", "cobrancas_vencidas", "emissao_boletos"];
/**
 * Prazo delas na rota /api/cron/banco e nas telas Cobranças e Contas a receber, que têm 300 s: 240 s para começar
 * trabalho; o resto é da emissão que já começou (cortada no meio, ela viraria dúvida). O mesmo nos dois lugares: a
 * rodada da tela conta como a da hora, então precisa render o mesmo que a do cron.
 */
export const BANK_BUDGET_MS = 240_000;

/**
 * Disparo preguiçoso das varreduras centrais (runSweeps) a partir das telas dos módulos: roda só as
 * varreduras pedidas que estão vencidas pela frequência configurada em /admin/automacoes (as marcas
 * antigas dos módulos — followupLastRunAt, csHealthLastRunAt, csRenewalsLastRunAt — continuam valendo).
 * Complementa o cron diário (/api/cron/sweep) e cobre a rodada que a Vercel deixou de disparar (ela não repete).
 * `budgetMs`: ver `runSweeps`.
 *
 * Nunca lança: uma falha de varredura não pode derrubar a tela que a disparou.
 */
export async function runDueSweeps(keys: SweepKey[], options: { budgetMs?: number } = {}): Promise<void> {
  try {
    const { runSweeps } = await import("./scheduler");
    await runSweeps({ only: keys, ...options });
  } catch (error) {
    console.error(`[automacoes] varredura preguiçosa (${keys.join(", ")}) falhou`, error);
  }
}
