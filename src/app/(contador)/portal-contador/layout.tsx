import type { Metadata } from "next";
import { requirePartner } from "@/server/auth/partner-session";
import { listSwitchableOffices } from "@/server/accountant-portal/offices";
import { switchOfficeAction } from "@/server/accountant-portal/session-actions";
import { getMyNotices } from "@/server/accountant-portal/notices";
import { markPortalNoticesReadAction } from "@/server/accountant-portal/notice-actions";
import { scopeOf } from "@/server/accountant-portal/scope";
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
  const offices = await listSwitchableOffices(ctx);
  // Sino dos avisos (D-A5): os mais recentes e o total de não lidos (atualiza a cada carga completa da página).
  const notices = ctx.permissions.has("contador.avisos.ver") ? await getMyNotices(scopeOf(ctx), 6) : null;
  return (
    <PortalShell
      officeId={ctx.office.id}
      officeName={ctx.office.name}
      userName={ctx.user.name}
      userEmail={ctx.user.email}
      roleLabel={PARTNER_ROLE_LABELS[ctx.role]}
      sections={sections}
      offices={offices}
      switchOffice={switchOfficeAction}
      notices={notices ? { ...notices, markRead: markPortalNoticesReadAction } : undefined}
    >
      {children}
    </PortalShell>
  );
}
