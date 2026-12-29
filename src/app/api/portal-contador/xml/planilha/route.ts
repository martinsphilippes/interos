import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { sendXmlSheet, xmlError } from "@/server/accountant-portal/xml-http";

export const maxDuration = 120;

/** Baixa em planilha as notas da lista, com os mesmos filtros da tela. */
export async function GET(request: Request) {
  const ctx = await requirePortalApiPermission("contador.xml.exportar");
  if (ctx instanceof Response) return ctx.status === 401 ? xmlError(request, 401, "Sua sessão expirou. Entre e baixe de novo.") : xmlError(request, ctx.status, "Você não pode exportar as notas deste escritório.");
  return sendXmlSheet(ctx, request);
}
