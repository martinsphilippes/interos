import type { Metadata } from "next";
import { requirePartner } from "@/server/auth/partner-session";
import { derivePortalNavigation } from "@/domain/partners/navigation";
import { PARTNER_ROLE_LABELS } from "@/domain/partners/types";
import { PortalShell } from "@/components/portal-contador/portal-shell";

export const metadata: Metadata = {
  title: { default: "Portal do Contador", template: "%s · Portal do Contador" },
  robots: { index: false, follow: false },
};

/**
 * Layout do Portal do Contador: exige a sessão do PARCEIRO (cookie próprio; a sessão interna não entra aqui) e monta o
 * shell enxuto com o menu derivado das permissões da pessoa no escritório ativo. Cada página exige a própria tela
 * (`requirePortalScreen`): o layout não revalida a cada navegação.
 */
export default async function PortalContadorLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requirePartner();
  const sections = derivePortalNavigation((key) => ctx.permissions.has(key));
  return (
    <PortalShell officeName={ctx.office.name} userName={ctx.user.name} userEmail={ctx.user.email} roleLabel={PARTNER_ROLE_LABELS[ctx.role]} sections={sections}>
      {children}
    </PortalShell>
  );
}
