import { notFound } from "next/navigation";
import { requirePartner } from "@/server/auth/partner-session";

/**
 * Endereço inexistente dentro do Portal do Contador: 404 do próprio portal (not-found.tsx ao lado), depois de exigir a
 * sessão do parceiro. Sem esta página, a URL cairia no catch-all interno de `(app)`, que monta o shell interno.
 */
export default async function PortalContadorNotFoundRoute() {
  await requirePartner();
  notFound();
}
