import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { receiveXmls } from "@/server/accountant-portal/xml-http";

/** Um lote de até 200 notas, que pode esperar a vez de outra pessoa que também importa. */
export const maxDuration = 60;

/** Recebe um lote de XML (corpo binário). */
export async function POST(request: Request) {
  const ctx = await requirePortalApiPermission("contador.xml.importar");
  return ctx instanceof Response ? ctx : receiveXmls(ctx, request);
}
