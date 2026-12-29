import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { connectNumber, searchNumbers } from "@/server/accountant-portal/chat-http";

/** São várias conversas seguidas com a Meta: conta, avisos, registro e contatos. */
export const maxDuration = 120;

/** Os números da conta que o escritório acabou de autorizar na janela da Meta. */
export async function POST(request: Request) {
  const ctx = await requirePortalApiPermission("contador.conversas.configurar");
  return ctx instanceof Response ? ctx : searchNumbers(ctx, request);
}

/** Liga um deles. */
export async function PUT(request: Request) {
  const ctx = await requirePortalApiPermission("contador.conversas.configurar");
  return ctx instanceof Response ? ctx : connectNumber(ctx, request);
}
