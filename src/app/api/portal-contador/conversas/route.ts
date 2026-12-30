import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { sendChatNews } from "@/server/accountant-portal/chat-http";

/** A lista de uma aba e, com `?conversa=`, a conversa aberta. Com o `?pulso=` da última leitura, só responde o que mudou. */
export async function GET(request: Request) {
  const ctx = await requirePortalApiPermission("contador.conversas.ver");
  return ctx instanceof Response ? ctx : sendChatNews(ctx, request);
}
