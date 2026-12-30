import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { boletoPayerMissingFields } from "@/domain/bradesco-cobranca";
import { ACCESS_DENIED_REDIRECT, can, canSeeHref, getCurrentUser, requireScreen } from "@/server/auth/session";
import { canSeeClient, canSeeClientId, clientCapabilities, clientSectionAccess } from "@/server/clients/access";
import { clientDocumentRows, documentViewer } from "@/server/clients/documents";
import { getClient, getClient360, getClientFormOptions } from "@/server/clients/queries";
import { getCommunicationChannelStatus } from "@/server/integrations/status";
import { getWhatsappSending } from "@/server/integrations/whatsapp-credentials";
import { getClientConversations } from "@/server/conversations/client-view";
import { listActiveQueues } from "@/server/conversations/queues";
import { usableTemplates } from "@/server/conversations/templates";
import { NewConversationDialog } from "@/components/conversations/new-conversation-dialog";
import { PageContainer } from "@/components/layout/page-container";
import { ClientHeader, ClientKpis } from "@/components/clients/client-header";
import { CLIENT_TABS, ClientTabs, parseClientTab, type ClientTab } from "@/components/clients/client-tabs";
import { EmptyState } from "@/components/ui/empty-state";
import { TabVisao } from "@/components/clients/tab-visao";
import { TabTimeline } from "@/components/clients/tab-timeline";
import { TabComercial } from "@/components/clients/tab-comercial";
import { TabProdutos } from "@/components/clients/tab-produtos";
import { TabFinanceiro } from "@/components/clients/tab-financeiro";
import { TabImplantacao } from "@/components/clients/tab-implantacao";
import { TabCs } from "@/components/clients/tab-cs";
import { TabSuporte } from "@/components/clients/tab-suporte";
import { TabDocumentos } from "@/components/clients/tab-documentos";
import { TabTarefas } from "@/components/clients/tab-tarefas";
import { TabErp } from "@/components/erp/tab-erp";
import { SessionLockNotice } from "@/components/auth/session-lock-notice";
import { getClientCs } from "@/server/cs/queries";
import { csCapabilities, csLinks } from "@/server/cs/access";
import { getSupportOptions } from "@/server/support/queries";
import { ClientCsPanel } from "@/components/cs/client-cs-panel";
import { NewTicketDialog } from "@/components/support/new-ticket-dialog";
import { AgentSuggestions } from "@/components/automations/agent-suggestions";
import { PortalLinksCard } from "@/components/portal/portal-links-card";
import { listPortalLinks } from "@/server/portal/service";

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

/** A30: permissão e escopo ANTES de ler o cliente; sem acesso, título genérico (não revela o nome). */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user || !(await canSeeClientId(user, id))) return { title: "Cliente 360º" };
  const client = await getClient(id);
  return { title: client ? client.tradeName : "Cliente não encontrado" };
}

const OPEN_TASKS = new Set(["aberta", "em_andamento", "aguardando"]);
const OPEN_TICKETS = new Set(["aberto", "em_atendimento", "aguardando_cliente", "reaberto"]);

/**
 * Ficha 360º do cliente (padrão 12): cabeçalho, indicadores, Visão geral e abas por área. Cada aba é uma seção do
 * catálogo (operacao.clientes.<aba>.ver): aba negada não aparece e os dados dela não são carregados; cliente fora do
 * escopo do usuário = acesso negado.
 */
export default async function ClientePage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const user = await requireScreen("operacao.clientes");
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const client = await getClient(id);
  if (!client) notFound();
  if (!(await canSeeClient(user, client))) redirect(ACCESS_DENIED_REDIRECT);

  const sections = clientSectionAccess(user);
  const caps = clientCapabilities(user);
  // Trava de sessão (acesso rápido): quem teria a aba Módulos ERP continua vendo a aba, com o aviso no lugar do
  // conteúdo — o TabErp não é montado e nada do ERP é lido (`sections.erp` segue falso, e o TabErp confere de novo).
  const erpLocked = !sections.erp && Boolean(user.sessionLock?.keys.has("operacao.clientes.erp.ver"));
  const tabOpen = (key: ClientTab) => sections[key] || (key === "erp" && erpLocked);
  const visibleTabs = CLIENT_TABS.map((t) => t.key).filter(tabOpen);
  const requested = parseClientTab(query.aba);
  const tab: ClientTab | null = tabOpen(requested) ? requested : (visibleTabs[0] ?? null);

  const [data, options] = await Promise.all([getClient360(id, { sections, withAvailableProducts: caps.createOpportunity, user }), getClientFormOptions()]);
  if (!data) notFound();

  // Dados dos módulos carregados só na aba que os usa. As opções de chamado alimentam a ação
  // principal "Novo atendimento" do cabeçalho, então carregam sempre que o usuário pode abrir chamado.
  const canSupport = can(user, "suporte.chamados.criar");
  const [csData, supportOptions] = await Promise.all([tab === "cs" ? getClientCs(id, user) : Promise.resolve(null), canSupport ? getSupportOptions(user) : Promise.resolve(null)]);
  // Portal do cliente (D31) na aba Financeiro: seção financeiro.contratos.portal.ver; links lidos só nessa aba e só
  // quando o cliente tem contrato (o portal mostra contratos e cobranças).
  // Conversas da Central (aba Atendimentos): só metadados; o texto fica na Central, com o escopo dela.
  const canStartConversation = tab === "suporte" && can(user, "comunicacao.central.iniciar");
  const [conversations, startQueues, startTemplates] = await Promise.all([
    tab === "suporte" ? getClientConversations(data.client, data.contacts) : Promise.resolve(null),
    canStartConversation ? listActiveQueues() : Promise.resolve([]),
    canStartConversation ? usableTemplates("conversa") : Promise.resolve([]),
  ]);
  const showPortal = tab === "financeiro" && can(user, "financeiro.contratos.portal.ver") && data.contracts.length > 0;
  // Cartões de cobrança (cabeçalho e aba Financeiro) abrem a Cobranças filtrada pelo cliente só para quem abre a tela.
  const canOpenBillings = canSeeHref(user, "/financeiro/cobrancas");
  const portal = showPortal ? await listPortalLinks(id) : null;
  const ticketOptions = supportOptions ? { clients: supportOptions.clients, products: supportOptions.products, team: supportOptions.team, categories: supportOptions.categories, slaRules: supportOptions.slaRules } : null;
  // Documentos: ativos e removidos (registro), com o que quem vê pode remover (o servidor confere de novo).
  const documentRows = sections.documentos ? clientDocumentRows(data.documents, documentViewer(user)) : [];
  const originName = data.client.origin ? (options.leadSources.find((s) => s.key === data.client.origin)?.name ?? data.client.origin) : undefined;
  const counts: Partial<Record<ClientTab, number>> = {
    timeline: data.timeline.length,
    comercial: data.opportunities.filter((o) => o.stage !== "ganho" && o.stage !== "perdido").length,
    produtos: data.products.filter((p) => p.status !== "cancelado").length,
    financeiro: data.financial.overdueCount,
    implantacao: data.projects.filter((p) => p.status !== "concluida" && p.status !== "cancelada").length,
    cs: data.successPlans.filter((p) => p.status === "ativo").length,
    suporte: data.tickets.filter((t) => OPEN_TICKETS.has(t.status)).length,
    documentos: documentRows.filter((d) => d.status === "ativo").length,
    tarefas: data.tasks.filter((t) => OPEN_TASKS.has(t.status)).length,
  };

  const content: Record<ClientTab, React.ReactNode> = {
    visao: <TabVisao data={data} originName={originName} ticketOptions={ticketOptions} sections={sections} can={caps} />,
    timeline: <TabTimeline data={data} canRegister={caps.register} />,
    comercial: <TabComercial data={data} options={options} canCreateOpportunity={caps.createOpportunity} />,
    produtos: <TabProdutos data={data} canCreateOpportunity={caps.createOpportunity} />,
    financeiro: (
      <TabFinanceiro
        data={data}
        canOpenBillings={canOpenBillings}
        portal={
          portal ? (
            <PortalLinksCard
              clientId={data.client.id}
              clientName={data.client.tradeName}
              links={portal.active}
              inactiveCount={portal.inactiveCount}
              canCreate={can(user, "financeiro.contratos.portal.gerar") && data.contracts.some((c) => c.status !== "cancelado")}
              canRevoke={can(user, "financeiro.contratos.portal.revogar")}
            />
          ) : null
        }
      />
    ),
    implantacao: <TabImplantacao data={data} />,
    cs: (
      <TabCs
        data={data}
        panel={
          csData ? (
            <div className="flex flex-col gap-4">
              {can(user, "cs.carteira.sugestoes.ver") && data.client.status !== "cancelado" ? <AgentSuggestions kind="cs" subjectId={data.client.id} title="Sugestões do assistente de CS" limit={3} /> : null}
              <ClientCsPanel clientId={data.client.id} clientName={data.client.tradeName} data={csData} capabilities={csCapabilities(user)} links={csLinks(user)} />
            </div>
          ) : null
        }
      />
    ),
    suporte: (
      <TabSuporte
        data={data}
        conversations={conversations}
        links={{ central: canSeeHref(user, "/comunicacao"), history: canSeeHref(user, "/comunicacao/historico") }}
        action={
          <>
            {canStartConversation ? (
              <NewConversationDialog
                label="Iniciar conversa"
                queues={startQueues.map((q) => ({ id: q.id, name: q.name }))}
                whatsapp={await getWhatsappSending()}
                templates={startTemplates.map((t) => ({ id: t.id, name: t.name, body: t.body }))}
                suggestions={[
                  ...data.contacts
                    .filter((c) => c.whatsapp || c.phone || c.email)
                    .map((c) => ({ kind: "contato" as const, id: c.id, clientId: data.client.id, name: c.name, company: data.client.tradeName, whatsapp: c.whatsapp || c.phone, email: c.email })),
                  { kind: "cliente" as const, id: data.client.id, name: data.client.tradeName, whatsapp: data.client.whatsapp || data.client.phone, email: data.client.email },
                ]}
              />
            ) : null}
            {ticketOptions ? <NewTicketDialog options={ticketOptions} fixedClient={{ id: data.client.id, name: data.client.tradeName }} /> : null}
          </>
        }
      />
    ),
    documentos: (
      <TabDocumentos
        clientId={data.client.id}
        clientName={data.client.tradeName}
        rows={documentRows}
        users={data.users}
        canAttach={caps.attachDocument}
        // CPF (11 dígitos) não tem contrato social nem cartão CNPJ; sem documento informado, confere.
        checkCompanyDocuments={(data.client.document ?? "").replace(/\D/g, "").length !== 11}
      />
    ),
    tarefas: <TabTarefas data={data} canCreate={caps.createTask} />,
    // Módulos ERP: lê o ERP só quando a aba está aberta (streaming, sem segurar a ficha).
    erp: erpLocked && user.sessionLock ? <SessionLockNotice reason={user.sessionLock.reason} erp identity={false} /> : <TabErp user={user} client={data.client} initialView={typeof query.vista === "string" ? query.vista : undefined} />,
  };

  return (
    <PageContainer size="full">
      <ClientHeader
        data={data}
        options={options}
        ticketOptions={ticketOptions}
        channels={await getCommunicationChannelStatus()}
        can={caps}
        // Atalho «Falta: …» de Cobranças: abre a edição já nos campos que o banco exige no boleto.
        boletoMissing={query.editar === "boleto" && caps.edit ? boletoPayerMissingFields(data.client) : undefined}
      />
      <ClientKpis data={data} sections={sections} showValues={can(user, "financeiro.valores.ver")} canOpenBillings={canOpenBillings} />
      {tab ? (
        <>
          <ClientTabs clientId={data.client.id} active={tab} counts={counts} visible={visibleTabs} />
          <div className="mt-4 min-w-0">{content[tab]}</div>
        </>
      ) : (
        <EmptyState className="mt-4" title="Nenhuma seção liberada" description="Seu perfil vê o cadastro deste cliente, mas nenhuma seção da ficha. Fale com o administrador se precisar de acesso." />
      )}
    </PageContainer>
  );
}
