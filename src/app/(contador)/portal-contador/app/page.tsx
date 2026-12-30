import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Smartphone } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { isReachable } from "@/domain/partners/client-app-office";
import { scopeOf } from "@/server/accountant-portal/scope";
import { getAppHome } from "@/server/accountant-portal/client-app";
import { createAsksAction, openClientTicketAction, previewAppAction, publishFilesAction, unpublishFilesAction } from "@/server/accountant-portal/client-app-actions";
import { createShareAction } from "@/server/accountant-portal/drive-actions";
import { PageContainer } from "@/components/layout/page-container";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { NewAskButton } from "@/components/portal-contador/app-ask-form";
import { APP_TABS, appHref, type AppTab } from "@/components/portal-contador/app-path";
import { PreviewButton } from "@/components/portal-contador/app-preview";
import { NewClientTicketButton } from "@/components/portal-contador/app-tickets";
import { DriveUploadButton } from "@/components/portal-contador/drive-upload";
import { ViewNav } from "@/components/portal-contador/page-nav";
import { AcessosView } from "./acessos-view";
import { AjustesView } from "./ajustes-view";
import { DocumentosView } from "./documentos-view";
import { PedidosView } from "./pedidos-view";
import { SolicitacoesView } from "./solicitacoes-view";
import { clientOf, one, oneOf, type ViewProps } from "./view";

export const metadata: Metadata = { title: "App dos clientes" };

const TAB_LABELS: Record<AppTab, string> = { pedidos: "Pedidos", documentos: "Documentos", solicitacoes: "Solicitações", acessos: "Acessos", ajustes: "Ajustes" };
const VIEWS: Record<AppTab, (props: ViewProps) => React.ReactNode> = { pedidos: PedidosView, documentos: DocumentosView, solicitacoes: SolicitacoesView, acessos: AcessosView, ajustes: AjustesView };

/**
 * AppInter: o app do escritório visto de dentro (seção 8.5). O que falta receber, o que foi mandado, quem está
 * esperando resposta e quem de cada cliente tem acesso. Tudo o que filtra fica na URL.
 */
export default async function PortalContadorApp({ searchParams }: { searchParams: Promise<ViewProps["sp"]> }) {
  const ctx = await requirePortalScreen("contador.app");
  const sp = await searchParams;
  const scope = scopeOf(ctx);
  const home = await getAppHome(scope, ctx.office);
  const canConfigure = canPortal(ctx, "contador.app.ajustes.ver");
  const props: ViewProps = { ctx, scope, home, sp };

  if (!home.app)
    return (
      <PageContainer>
        <PageHeader title="App dos clientes" description="Um aplicativo com a marca do escritório: o cliente recebe as guias, manda os documentos e fala com vocês, sem senha e sem perder nada no WhatsApp." />
        {canConfigure ? (
          <AjustesView {...props} />
        ) : (
          <Card>
            <EmptyState icon={<Smartphone />} title="O app ainda não foi criado" description="Quem cria é o responsável pelo escritório, em um minuto. Depois disso, você convida os clientes por aqui." />
          </Card>
        )}
      </PageContainer>
    );

  const tabs = APP_TABS.filter((t) => (t !== "acessos" || canPortal(ctx, "contador.app.acessos.ver")) && (t !== "ajustes" || canConfigure));
  const asked = oneOf(sp.aba, tabs);
  // Sem ninguém no app, começa por Acessos, com a aba no endereço: ao convidar os primeiros a tela se atualiza, e trocar de
  // aba ali fecharia a janela com os links dos convites, que só aparecem uma vez.
  if (!asked && tabs.includes("acessos") && !home.clients.some((c) => isReachable(c.access))) redirect(appHref("acessos"));
  const tab = asked ?? "pedidos";
  const alerts: Partial<Record<AppTab, number>> = { pedidos: home.attention.late, solicitacoes: home.attention.tickets };
  const View = VIEWS[tab];
  const base = { officeId: ctx.office.id, today: home.today, clients: home.clients };
  const clientId = clientOf(props);
  const canAct = canPortal(ctx, "contador.app.atender");
  const canOrganize = canPortal(ctx, "contador.documentos.organizar");

  return (
    <PageContainer>
      <PageHeader
        title="App dos clientes"
        description={`O aplicativo ${home.app.name}, por onde os clientes recebem, mandam e perguntam.`}
        actions={
          <>
            {canPortal(ctx, "contador.app.ver-como") ? <PreviewButton officeId={ctx.office.id} clients={home.clients} clientId={clientId} preview={previewAppAction} /> : null}
            {tab === "pedidos" && canAct && one(sp.visao) !== "repetem" ? <NewAskButton {...base} folders={home.folders} clientId={clientId} create={createAsksAction} /> : null}
            {tab === "solicitacoes" && canAct ? <NewClientTicketButton {...base} clientId={clientId} open={openClientTicketAction} attach={canOrganize} /> : null}
            {tab === "documentos" && canOrganize && canPortal(ctx, "contador.app.publicar") ? (
              <DriveUploadButton
                {...base}
                folders={home.folders}
                own={home.own}
                preset={{ client: clientId }}
                share={canPortal(ctx, "contador.documentos.compartilhar") ? createShareAction : undefined}
                app={{ publish: publishFilesAction, unpublish: unpublishFilesAction, on: true }}
                whatsapp={canPortal(ctx, "contador.conversas.enviar-lote") ? "oferecer" : undefined}
              />
            ) : null}
          </>
        }
      />
      <ViewNav className="mb-4" label="App dos clientes" views={tabs.map((t) => ({ key: t, label: TAB_LABELS[t], active: tab === t, count: alerts[t], href: appHref(t, { cliente: t === "acessos" || t === "ajustes" ? undefined : clientId }) }))} />
      <View {...props} />
    </PageContainer>
  );
}
