import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/server/auth/cron-secret";
import { runCentralSweep } from "@/server/conversations/scheduler";

/**
 * Agendador da Central de Atendimento (ver src/server/conversations/scheduler.ts). Chamado a cada 5 minutos pelo
 * pg_cron do Supabase (supabase/agendador-central.sql), instalado quando o plano da Vercel só agendava uma vez por dia.
 *
 * Autenticação: header "authorization: Bearer <CRON_SECRET>" (o mesmo segredo do /api/cron/sweep), conferido por
 * cronAuthorized (src/server/auth/cron-secret.ts). Sem CRON_SECRET, só aceita chamadas locais fora de produção.
 */
export const dynamic = "force-dynamic";
/** Um arquivo grande do WhatsApp pode levar mais de 1 minuto para baixar e guardar. */
export const maxDuration = 300;

async function handle(request: NextRequest) {
  if (!cronAuthorized(request.headers)) return NextResponse.json({ ok: false, error: "Não autorizado" }, { status: 401 });
  try {
    const report = await runCentralSweep();
    const failed = report.steps.filter((s) => !s.ok).length;
    return NextResponse.json({ ok: failed === 0, report }, { status: failed === 0 ? 200 : 207 });
  } catch (error) {
    console.error("[cron:central] falha", error);
    return NextResponse.json({ ok: false, error: "Falha no agendador da Central" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
