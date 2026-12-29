import type { NextRequest } from "next/server";
import { runCron } from "@/server/automations/cron";

/**
 * Varreduras agendadas do INTEROS (Vercel Cron: ver vercel.json, 1x por dia, às 6h de Brasília). As do banco (conciliação,
 * cobranças vencidas e emissão de boletos) rodam também de hora em hora em /api/cron/banco.
 *
 * Autenticação: header "authorization: Bearer <CRON_SECRET>" (a Vercel envia automaticamente quando
 * a env CRON_SECRET existe), conferido em tempo constante por cronAuthorized (src/server/auth/cron-secret.ts).
 * Sem CRON_SECRET, só aceita chamadas locais fora de produção.
 * Parâmetros opcionais: ?force=1 (ignora a frequência) e ?only=sla_alerts,renovacoes (chaves de
 * varredura ou IDs de regra agendada).
 */
export const dynamic = "force-dynamic";
/**
 * 300 s (o mesmo da rota de documentos do cliente): as varreduras pesadas param de começar trabalho 45 s depois do
 * início (RUN_DEADLINE_MS, em src/server/automations/scheduler.ts), mas a emissão de boleto no banco que já começou
 * precisa terminar — cortada no meio, vira "em dúvida" e exige conferir no Net Empresa (src/server/finance/bank-emission.ts)
 * — e as varreduras seguintes ainda precisam rodar.
 */
export const maxDuration = 300;

async function handle(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const force = params.get("force") === "1" || params.get("force") === "true";
  const only = params.get("only")?.split(",").map((s) => s.trim()).filter(Boolean);
  return runCron(request, { force, only });
}

export const GET = handle;
export const POST = handle;
