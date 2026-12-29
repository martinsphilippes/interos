import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { sendDriveChoice } from "@/server/accountant-portal/chat-http";

/** Arquivos do DriveInter para mandar nesta conversa. */
export async function GET(request: Request, { params }: { params: Promise<{ conversa: string }> }) {
  const ctx = await requirePortalApiPermission("contador.conversas.atender");
  return ctx instanceof Response ? ctx : sendDriveChoice(ctx, request, (await params).conversa);
}
