import type { Metadata } from "next";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { getOfficeTeam } from "@/server/accountant-portal/team";
import { scopeOf } from "@/server/accountant-portal/scope";
import { changePortalMemberRoleAction, endPortalMembershipAction, invitePortalMemberAction, resendPortalInviteAction, setPortalMemberExtraAction } from "@/server/accountant-portal/team-actions";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { TeamManager } from "@/components/portal-contador/team-manager";

export const metadata: Metadata = { title: "Equipe" };

/**
 * Equipe do escritório ativo. Todos veem quem tem acesso; só o responsável convida, muda a função, libera o financeiro a
 * um operador, reenvia o convite e desliga (decisão D-A1). A própria linha não tem ações (ninguém muda a própria função
 * nem se desliga).
 */
export default async function PortalContadorEquipe() {
  const ctx = await requirePortalScreen("contador.equipe");
  const members = await getOfficeTeam(scopeOf(ctx));
  const can = {
    invite: canPortal(ctx, "contador.equipe.convidar"),
    edit: canPortal(ctx, "contador.equipe.editar"),
    end: canPortal(ctx, "contador.equipe.desligar"),
  };
  return (
    <PageContainer size="narrow">
      <PageHeader
        title="Equipe"
        description={can.invite ? `Quem tem acesso ao portal do escritório ${ctx.office.name}. Convide as pessoas do escritório e escolha a função de cada uma.` : `Quem tem acesso ao portal do escritório ${ctx.office.name}. Só o responsável convida e muda funções.`}
      />
      <TeamManager
        officeId={ctx.office.id}
        members={members}
        selfId={ctx.user.id}
        can={can}
        extras={ctx.submodules.has("financeiro-escritorio") ? ["financeiro"] : []}
        audience="parceiro"
        actions={{ invite: invitePortalMemberAction, resend: resendPortalInviteAction, changeRole: changePortalMemberRoleAction, setExtra: setPortalMemberExtraAction, end: endPortalMembershipAction }}
      />
    </PageContainer>
  );
}
