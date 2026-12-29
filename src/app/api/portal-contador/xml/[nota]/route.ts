import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { sendXml, xmlError } from "@/server/accountant-portal/xml-http";

/** Baixa o XML de uma nota ou de um evento dela (`?evento=`). */
export async function GET(request: Request, { params }: { params: Promise<{ nota: string }> }) {
  const ctx = await requirePortalApiPermission("contador.xml.ver");
  if (ctx instanceof Response) return ctx.status === 401 ? xmlError(request, 401, "Sua sessão expirou. Entre e baixe de novo.") : xmlError(request, ctx.status, "Você não tem acesso às notas deste escritório.");
  return sendXml(ctx, request, (await params).nota);
}
