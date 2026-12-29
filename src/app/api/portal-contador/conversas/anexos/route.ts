import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { openAttachment } from "@/server/accountant-portal/chat-http";

/** Começa o envio de um anexo. Ele entra na conversa junto com a mensagem. */
export async function POST(request: Request) {
  const ctx = await requirePortalApiPermission("contador.conversas.atender");
  return ctx instanceof Response ? ctx : openAttachment(ctx, request);
}
