import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { postBatch } from "@/server/accountant-portal/chat-http";

/** Depois da resposta, o envio já começa a sair. */
export const maxDuration = 300;

/** Faz um envio em lote, com o que a pessoa conferiu na revisão. */
export async function POST(request: Request) {
  const ctx = await requirePortalApiPermission("contador.conversas.enviar-lote");
  return ctx instanceof Response ? ctx : postBatch(ctx, request);
}
