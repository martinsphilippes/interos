import "server-only";
import { NextResponse } from "next/server";
import { cronAuthorized } from "../auth/cron-secret";
import { runSweeps } from "./scheduler";

/** Resposta das rotas do Vercel Cron: confere o segredo, roda as varreduras e devolve o relatório. */
export async function runCron(request: Request, options: { force?: boolean; only?: string[]; budgetMs?: number }): Promise<NextResponse> {
  if (!cronAuthorized(request.headers)) return NextResponse.json({ ok: false, error: "Não autorizado" }, { status: 401 });
  try {
    const report = await runSweeps(options);
    const errors = report.items.filter((i) => i.status === "erro").length;
    return NextResponse.json({ ok: errors === 0, report }, { status: errors === 0 ? 200 : 207 });
  } catch (error) {
    console.error("[cron] falha nas varreduras", error);
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Falha nas varreduras" }, { status: 500 });
  }
}
