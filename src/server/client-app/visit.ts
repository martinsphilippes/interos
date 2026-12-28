import "server-only";
import { after } from "next/server";
import type { AppContext } from "../auth/app-session";
import { registerVisit } from "../partners/client-app";

/** Anota que a pessoa abriu o app: é a data que o escritório vê em Acessos. A prévia do escritório não conta. */
export function noteVisit({ preview, person }: AppContext): void {
  if (!preview) after(() => registerVisit(person).catch((error) => console.error("[appinter] o acesso não foi anotado", error)));
}
