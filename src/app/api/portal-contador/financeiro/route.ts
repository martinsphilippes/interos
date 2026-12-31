import { fileError } from "@/server/accountant-portal/http";
import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { financeQuery, listFinanceEntries } from "@/server/accountant-portal/finance";
import { scopeOf } from "@/server/accountant-portal/scope";
import { entriesTable } from "@/domain/partners/office-finance";
import { toCsv } from "@/lib/csv";
import { dateKey } from "@/lib/format";

/** Os lançamentos da tela em planilha, com os mesmos filtros da URL. */
export async function GET(request: Request) {
  const ctx = await requirePortalApiPermission("contador.financeiro.exportar");
  if (ctx instanceof Response) return fileError(request, ctx.status, ctx.status === 401 ? "Sua sessão expirou. Entre e baixe de novo." : "Você não pode exportar o financeiro deste escritório.", { href: "/portal-contador/financeiro", label: "Voltar ao Financeiro" });
  const { searchParams } = new URL(request.url);
  const query = financeQuery((name) => searchParams.get(name) ?? undefined, dateKey(new Date()));
  const { today, rows } = await listFinanceEntries(scopeOf(ctx), query);
  return new Response(toCsv(entriesTable(rows, today)), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="financeiro-${query.month}.csv"`, "Cache-Control": "private, no-store" },
  });
}
