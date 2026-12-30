import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { postMessage, readChat, sendChat } from "@/server/accountant-portal/chat-http";

/** O arquivo da mensagem sobe para a Meta antes de ela sair. */
export const maxDuration = 300;

type Params = { params: Promise<{ conversa: string }> };

/** As mensagens da conversa (`?antes=` traz as mais antigas). */
export async function GET(request: Request, { params }: Params) {
  const ctx = await requirePortalApiPermission("contador.conversas.ver");
  return ctx instanceof Response ? ctx : sendChat(ctx, request, (await params).conversa);
}

/** Manda uma mensagem ao cliente. */
export async function POST(request: Request, { params }: Params) {
  const ctx = await requirePortalApiPermission("contador.conversas.atender");
  return ctx instanceof Response ? ctx : postMessage(ctx, request, (await params).conversa);
}

/** Marca como lida. */
export async function PATCH(request: Request, { params }: Params) {
  const ctx = await requirePortalApiPermission("contador.conversas.atender");
  return ctx instanceof Response ? ctx : readChat(ctx, request, (await params).conversa);
}
