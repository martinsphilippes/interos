import type { Metadata } from "next";
import { requirePortalScreen } from "@/server/auth/partner-session";
import { PARTNER_ROLE_DESCRIPTIONS, PARTNER_ROLE_LABELS } from "@/domain/partners/types";
import { formatDateTime } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { LogoutButton } from "@/components/auth/logout-button";
import { ChangePasswordButton } from "@/components/portal-contador/change-password";

export const metadata: Metadata = { title: "Perfil e segurança" };

/** Perfil e segurança: dados da pessoa, escritório e função ativos, troca de senha e saída. */
export default async function PortalContadorPerfil() {
  const ctx = await requirePortalScreen("contador.perfil");
  return (
    <PageContainer size="narrow">
      <PageHeader title="Perfil e segurança" description="Seus dados de acesso ao Portal do Contador." />
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Seus dados</CardTitle>
            <CardDescription>Para mudar nome ou e-mail, fale com o responsável do seu escritório ou com a Intercert.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted">Nome</dt>
                <dd className="font-medium text-foreground">{ctx.user.name}</dd>
              </div>
              <div>
                <dt className="text-muted">E-mail de acesso</dt>
                <dd className="break-all font-medium text-foreground">{ctx.user.email}</dd>
              </div>
              <div>
                <dt className="text-muted">Escritório</dt>
                <dd className="font-medium text-foreground">{ctx.office.name}</dd>
              </div>
              <div>
                <dt className="text-muted">Função</dt>
                <dd className="font-medium text-foreground">{PARTNER_ROLE_LABELS[ctx.role]}</dd>
                <dd className="text-xs text-muted">{PARTNER_ROLE_DESCRIPTIONS[ctx.role]}</dd>
              </div>
              {ctx.user.lastLoginAt ? (
                <div>
                  <dt className="text-muted">Último acesso</dt>
                  <dd className="font-medium text-foreground">{formatDateTime(ctx.user.lastLoginAt)}</dd>
                </div>
              ) : null}
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Segurança</CardTitle>
            <CardDescription>A troca de senha é feita pelo link enviado ao seu e-mail. Ao entrar pelo link, as outras sessões abertas são encerradas.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            <ChangePasswordButton email={ctx.user.email} />
            <LogoutButton variant="outline">Sair do portal</LogoutButton>
          </CardContent>
        </Card>
      </div>
    </PageContainer>
  );
}
