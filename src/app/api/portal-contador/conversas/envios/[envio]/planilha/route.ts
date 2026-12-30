import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { chatError, sendBatchSheet } from "@/server/accountant-portal/chat-http";

export const maxDuration = 60;

/** A planilha do envio: quem recebeu, quem leu e o que não foi. */
export async function GET(request: Request, { params }: { params: Promise<{ envio: string }> }) {
  const ctx = await requirePortalApiPermission("contador.conversas.ver");
  if (ctx instanceof Response) return chatError(request, ctx.status, ctx.status === 401 ? "Sua sessão expirou. Entre e baixe de novo." : "Você não tem acesso às conversas deste escritório.");
  return sendBatchSheet(ctx, request, (await params).envio);
}
