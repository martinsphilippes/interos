import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth/session";
import { getCurrentPartner } from "@/server/auth/partner-session";
import { PORTAL_HOME } from "@/domain/partners/redirects";

/** Raiz: cada público cai na sua área (interno → Meu Dia; parceiro → Portal do Contador). */
export default async function Home() {
  const user = await getCurrentUser();
  if (user) redirect("/meu-dia");
  const partner = await getCurrentPartner();
  redirect(partner ? PORTAL_HOME : "/login");
}
