import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { sendXmlExport, xmlError } from "@/server/accountant-portal/xml-http";

/** A função fica viva enquanto o arquivo desce: são até 20 mil notas. */
export const maxDuration = 300;

/** Baixa o arquivo de uma exportação. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePortalApiPermission("contador.xml.exportar");
  if (ctx instanceof Response) return ctx.status === 401 ? xmlError(request, 401, "Sua sessão expirou. Entre e baixe de novo.") : xmlError(request, ctx.status, "Você não pode exportar as notas deste escritório.");
  return sendXmlExport(ctx, request, (await params).id);
}
