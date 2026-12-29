import { runCron } from "@/server/automations/cron";
import { BANK_BUDGET_MS, BANK_SWEEPS } from "@/server/automations/lazy";

/**
 * Banco de hora em hora, das 5h30 às 18h30 de Brasília (8h30 às 21h30 UTC em vercel.json): a baixa dos boletos pagos (o
 * banco mostra os pagamentos de ontem ao longo do dia), depois as cobranças que venceram sem pagamento e, por fim, a
 * emissão dos boletos agendados. O que não couber numa rodada continua na seguinte, e repetir não faz mal: a baixa é
 * reconhecida pelo id do pagamento, a cobrança vence uma vez só e cada emissão reserva a cobrança. A mesma autenticação
 * de /api/cron/sweep.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = (request: Request) => runCron(request, { only: BANK_SWEEPS, budgetMs: BANK_BUDGET_MS });
