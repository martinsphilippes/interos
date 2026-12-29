import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { chatError, sendChatFile } from "@/server/accountant-portal/chat-http";

/** A função fica viva enquanto o arquivo desce. */
export const maxDuration = 300;

/** Abre ou baixa (`?download=1`) o arquivo de uma mensagem. Áudio e vídeo vêm em trechos, se o navegador pedir. */
export async function GET(request: Request, { params }: { params: Promise<{ mensagem: string }> }) {
  const ctx = await requirePortalApiPermission("contador.conversas.ver");
  if (ctx instanceof Response) return chatError(request, ctx.status, ctx.status === 401 ? "Sua sessão expirou. Entre e abra o arquivo de novo." : "Você não tem acesso às conversas deste escritório.");
  return sendChatFile(ctx, request, (await params).mensagem);
}
