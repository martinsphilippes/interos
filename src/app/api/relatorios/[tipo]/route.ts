import { NextResponse } from "next/server";
import { ACCESS_DENIED_MESSAGE, can, requireApiPermission } from "@/server/auth/session";
import { ReportAccessError, buildReport, canAccessReport, reportExportKey, reportFileName } from "@/server/reports/build";
import { EXPORT_FORMATS, isReportKey, readReportFilters, type ExportFormat } from "@/server/reports/definitions";
import { reportToCsv } from "@/server/reports/export-csv";
import { reportToXlsx } from "@/server/reports/export-xlsx";
import { reportToPdf } from "@/server/reports/export-pdf";
import { fileDenied, fileProblem } from "@/server/files/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CONTENT_TYPES: Record<ExportFormat, string> = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};

/**
 * Exportação de relatório: GET /api/relatorios/<tipo>?formato=csv|xlsx|pdf&de=&ate=&departamento=&colaborador=&cliente=&produto=&status=
 * Mesmos dados da prévia em /gestao/relatorios. Acesso (A14): sem sessão → 401 JSON; exige, nesta ordem,
 * gestao.relatorios.exportar, a prévia do tipo (gestao.relatorios.<tipo>.ver) e gestao.relatorios.<tipo>.exportar →
 * 403 JSON. O conteúdo segue o escopo do usuário (buildReport).
 */
export async function GET(request: Request, { params }: { params: Promise<{ tipo: string }> }) {
  const [user, { tipo }] = await Promise.all([requireApiPermission("gestao.relatorios.exportar"), params]);
  if (user instanceof Response) return fileDenied(request, user);
  if (!isReportKey(tipo)) return fileProblem(request, 404, "Relatório inexistente.");
  if (!canAccessReport(user, tipo) || !can(user, reportExportKey(tipo))) return fileProblem(request, 403, ACCESS_DENIED_MESSAGE);

  const url = new URL(request.url);
  const format = (url.searchParams.get("formato") ?? "csv").toLowerCase();
  if (!(EXPORT_FORMATS as readonly string[]).includes(format)) return fileProblem(request, 400, "Formato inválido: use csv, xlsx ou pdf.");

  try {
    const data = await buildReport(tipo, readReportFilters(url.searchParams), user);
    const fmt = format as ExportFormat;
    const body = fmt === "csv" ? reportToCsv(data) : fmt === "xlsx" ? await reportToXlsx(data) : await reportToPdf(data);
    return new NextResponse(new Uint8Array(body), {
      status: 200,
      headers: {
        "Content-Type": CONTENT_TYPES[fmt],
        "Content-Disposition": `attachment; filename="${reportFileName(data, fmt)}"`,
        "Content-Length": String(body.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof ReportAccessError) return fileProblem(request, 403, error.message);
    console.error(`[relatorios] falha ao exportar ${tipo} em ${format}`, error);
    return fileProblem(request, 500, "Não foi possível gerar o relatório.");
  }
}
