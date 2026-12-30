import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { changeBatch, sendBatch } from "@/server/accountant-portal/chat-http";

/** Depois da resposta, o envio continua a sair. */
export const maxDuration = 300;

type Params = { params: Promise<{ envio: string }> };

/** O andamento e uma página das mensagens. */
export async function GET(request: Request, { params }: Params) {
  const ctx = await requirePortalApiPermission("contador.conversas.ver");
  return ctx instanceof Response ? ctx : sendBatch(ctx, request, (await params).envio);
}

/** Continua o que parou, manda agora o que estava marcado ou manda de novo o que não foi. */
export async function POST(request: Request, { params }: Params) {
  const ctx = await requirePortalApiPermission("contador.conversas.enviar-lote");
  return ctx instanceof Response ? ctx : changeBatch(ctx, request, (await params).envio);
}
