import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requirePartner } from "@/server/auth/partner-session";
import { PORTAL_HOME } from "@/domain/partners/redirects";

export const metadata: Metadata = { title: "Sua senha de acesso" };

/**
 * Destino das páginas do portal enquanto a senha provisória não foi trocada (requirePortalScreen manda para cá). O
 * layout do portal mostra a tela "Sua senha de acesso" no lugar do conteúdo; esta página não lê dado nenhum. Sem troca
 * pendente, volta ao início.
 */
export default async function CriarSenhaPage() {
  const ctx = await requirePartner();
  if (ctx.user.mustChangePassword !== true) redirect(PORTAL_HOME);
  return null;
}
