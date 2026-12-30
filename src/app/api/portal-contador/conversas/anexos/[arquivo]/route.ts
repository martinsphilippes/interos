import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { cancelAttachment, receiveAttachmentPart } from "@/server/accountant-portal/chat-http";

export const maxDuration = 60;

type Params = { params: Promise<{ arquivo: string }> };

/** Uma parte do anexo (`?parte=N`, corpo binário). Só quem começou o envio. */
export async function PUT(request: Request, { params }: Params) {
  const ctx = await requirePortalApiPermission("contador.conversas.atender");
  return ctx instanceof Response ? ctx : receiveAttachmentPart(ctx, request, (await params).arquivo);
}

/** Desiste do anexo e devolve o espaço. */
export async function DELETE(_request: Request, { params }: Params) {
  const ctx = await requirePortalApiPermission("contador.conversas.atender");
  return ctx instanceof Response ? ctx : cancelAttachment(ctx, (await params).arquivo);
}
