import { runCron } from "@/server/automations/cron";

/**
 * Resumo do dia aos clientes dos escritórios (AppInter): às 9h de Brasília (12h UTC em vercel.json), porque a rodada
 * geral roda às 6h, cedo demais para mandar mensagem a alguém. A mesma autenticação de /api/cron/sweep.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = (request: Request) => runCron(request, { only: ["avisos_app"] });
