import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/server/auth/cron-secret";
import { runChatSweep } from "@/server/partners/chat/sweep";

/**
 * Rotina do ConnectInter (seção 8.9; ver src/server/partners/chat/sweep.ts). Cron da Vercel a cada 5 minutos.
 *
 * Autenticação: header "authorization: Bearer <CRON_SECRET>", conferido por cronAuthorized. Sem CRON_SECRET, só aceita
 * chamadas locais fora de produção.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;
/** Nada novo começa depois disto: um arquivo grande ainda pode levar quase dois minutos para subir. */
const WORK_MS = 180_000;

async function handle(request: NextRequest) {
  if (!cronAuthorized(request.headers)) return NextResponse.json({ ok: false, error: "Não autorizado" }, { status: 401 });
  try {
    const report = await runChatSweep(Date.now() + WORK_MS);
    const ok = report.steps.every((s) => s.ok);
    return NextResponse.json({ ok, report }, { status: ok ? 200 : 207 });
  } catch (error) {
    console.error("[cron:conversas] falha", error);
    return NextResponse.json({ ok: false, error: "Falha na rotina do ConnectInter" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
