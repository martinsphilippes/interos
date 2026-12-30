import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import { AlertTriangle, Ban, BadgeCheck, CalendarClock, CircleDollarSign, Clock, FileText, Lock, Settings2 } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { runDueSweeps } from "@/server/automations/lazy";
import { getCommissionsWorkspace, parseCommissionFilters } from "@/server/commissions/queries";
import { COMMISSION_STATUS_LABELS, COMMISSION_STATUSES, COMMISSION_VOID_FILTER, type CommissionStatusFilter } from "@/domain/commissions";
import { formatCompetence, formatCurrency, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { SidePanelShell } from "@/components/ui/side-panel-shell";
import { StatCard } from "@/components/ui/stat-card";
import { FinanceFilters } from "@/components/finance/finance-filters";
import { AccessNotice } from "@/components/commissions/commission-ui";
import { CommissionPanel } from "@/components/commissions/commission-panel";
import { CommissionsTable } from "@/components/commissions/commissions-table";

export const metadata: Metadata = { title: "Comissões" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

/**
 * Financeiro › Comissões (D14): KPIs por situação, lista filtrável e painel com memória de cálculo e origem rastreável.
 * Acesso (catálogo financeiro.comissoes, aberta pelos módulos Financeiro ou Vendas): seções "Minhas comissões" e
 * "Todas as comissões" (de terceiros, no escopo da tela — padrão: financeiro/admin/diretoria veem todas; gestor, as da
 * equipe; vendedor, só as próprias), resolvidas no servidor. Sem as duas seções, nada é lido.
 */
export default async function CommissionsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("financeiro.comissoes");
  const sp = await searchParams;
  const denied = first(sp.erro) === "sem-permissao";
  if (!can(user, "financeiro.comissoes.minhas.ver") && !can(user, "financeiro.comissoes.todas.ver")) {
    return (
      <PageContainer size="full" className="max-w-[1680px]">
        {denied ? <AccessNotice>Seu perfil não tem acesso a essa área do Financeiro.</AccessNotice> : null}
        <PageHeader title="Comissões" breadcrumbs={[{ label: "Financeiro", href: "/financeiro" }, { label: "Comissões" }]} />
        <EmptyState title="Sem acesso às comissões" description="Seu perfil não inclui as suas comissões nem as de outras pessoas. Fale com o administrador se precisar desse acesso." />
      </PageContainer>
    );
  }
  const filters = parseCommissionFilters(sp);
  const requested = first(sp.comissao);
  // Carência vencida/cobranças vencidas: a varredura roda depois da resposta quando está atrasada.
  after(() => runDueSweeps(["comissoes"]));
  const ws = await getCommissionsWorkspace(user, filters, requested);
  const { kpis } = ws;
  const own = ws.scope === "own" || ws.scope === "none";
  const statusHref = (status: CommissionStatusFilter) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v && k !== "status") q.set(k, String(v));
    q.set("status", status);
    return `/financeiro/comissoes?${q.toString()}`;
  };
  // Cartões (padrão dos painéis): valor e quantidade, o que cada situação soma e de quando. Seguem os filtros de vendedor,
  // competência, cliente e contrato (não o de situação: cada cartão é uma situação, e o escolhido fica marcado).
  const since = filters.competencia ? `competência ${formatCompetence(filters.competencia)}` : "desde o início";
  const filtered = Boolean(filters.vendedor || filters.cliente || filters.contrato);
  const hint = (what: string) => `${what} · ${since}${filtered ? " · no filtro" : ""}`;
  const card = (k: keyof typeof kpis, status: CommissionStatusFilter) => ({
    value: formatCurrency(kpis[k].amount),
    count: plural(kpis[k].count, "comissão", "comissões"),
    href: statusHref(status),
    className: filters.status === status ? "border-brand" : undefined,
    compact: true,
  });

  return (
    <PageContainer size="full" className="max-w-[1680px]">
      {denied ? <AccessNotice>Seu perfil não tem acesso a essa área do Financeiro (Contas a Pagar e Regras de comissão). Aqui você acompanha as suas comissões.</AccessNotice> : null}
      <PageHeader
        title={own ? "Minhas comissões" : "Comissões"}
        description={
          own
            ? "Suas comissões item a item: situação, data provável e memória de cálculo"
            : ws.scope === "team"
              ? "Comissões da sua equipe: previstas, em carência, elegíveis, com título gerado e pagas"
              : "Comissões de todos os vendedores: previstas, em carência, elegíveis, com título gerado e pagas"
        }
        breadcrumbs={[{ label: "Financeiro", href: "/financeiro" }, { label: "Comissões" }]}
        actions={
          ws.can.viewRules || ws.can.viewPayables ? (
            <div className="flex flex-wrap gap-2">
              {ws.can.viewRules ? (
                <Button asChild variant="outline" className="h-11 md:h-9">
                  <Link href="/financeiro/comissoes/regras">
                    <Settings2 /> Regras
                  </Link>
                </Button>
              ) : null}
              {ws.can.viewPayables ? (
                <Button asChild variant="outline" className="h-11 md:h-9">
                  <Link href="/financeiro/contas-a-pagar?categoria=comissao_comercial">
                    <FileText /> Contas a Pagar
                  </Link>
                </Button>
              ) : null}
            </div>
          ) : undefined
        }
      />

      <KpiStrip columns={4} mobileColumns={2}>
        <StatCard label="Previstas" icon={<Clock />} tone="neutral" hint={hint("Aguardam o gatilho da regra")} {...card("prevista", "prevista")} />
        <StatCard label="Em carência" icon={<CalendarClock />} tone="info" hint={hint("No prazo de permanência do cliente")} {...card("em_carencia", "em_carencia")} />
        <StatCard label="Aguardando recebimento" icon={<AlertTriangle />} tone="warning" hint={hint("Esperam o cliente pagar a cobrança")} {...card("aguardando_recebimento", "aguardando_recebimento")} />
        <StatCard label="Elegíveis" icon={<BadgeCheck />} tone="brand" hint={hint("Prontas para virar título a pagar")} {...card("liberada", "liberada")} />
        <StatCard label="Com título gerado" icon={<FileText />} tone="secondary" hint={hint("Já em Contas a Pagar, falta pagar")} {...card("titulo_gerado", "titulo_gerado")} />
        <StatCard label="Pagas" icon={<CircleDollarSign />} tone="success" hint={hint("Título pago ao vendedor ou escritório")} {...card("paga", "paga")} />
        <StatCard
          label="Bloqueadas"
          icon={<Lock />}
          tone={kpis.bloqueada.count > 0 ? "danger" : "success"}
          valueTone={kpis.bloqueada.count > 0}
          hint={hint(kpis.bloqueada.count > 0 ? "Travadas até alguém desbloquear" : "Nenhuma bloqueada")}
          {...card("bloqueada", "bloqueada")}
        />
        <StatCard label="Canceladas e estornadas" icon={<Ban />} tone="neutral" hint={hint("Não contam em nenhum total")} {...card("void", COMMISSION_VOID_FILTER)} />
      </KpiStrip>

      <FinanceFilters
        className="mb-4"
        fields={[
          ...(own ? [] : [{ param: "vendedor", label: "Vendedor", allLabel: "Todos os vendedores", options: ws.facets.sellers }]),
          { param: "status", label: "Situação", allLabel: "Todas as situações", options: [...COMMISSION_STATUSES.map((s) => ({ value: s, label: COMMISSION_STATUS_LABELS[s] })), { value: COMMISSION_VOID_FILTER, label: "Canceladas e estornadas" }] },
          { param: "competencia", label: "Competência", allLabel: "Todas as competências", options: ws.facets.competences },
          { param: "cliente", label: "Cliente", allLabel: "Todos os clientes", options: ws.facets.clients },
          { param: "contrato", label: "Contrato", allLabel: "Todos os contratos", options: ws.facets.contracts },
        ]}
      />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="flex-row items-center justify-between gap-3">
            <CardTitle>{own ? "Minhas comissões" : "Comissões"}</CardTitle>
            <span className="text-sm text-muted">
              {ws.rows.length} de {ws.total}
            </span>
          </CardHeader>
          <CommissionsTable key={JSON.stringify(filters)} rows={ws.rows} selectedId={ws.selected?.id} showSeller={!own} />
        </Card>
        {ws.selected ? (
          <SidePanelShell explicit={Boolean(requested)} param="comissao" ariaLabel="Comissão selecionada" title={`${ws.selected.code} · ${ws.selected.clientName}`}>
            <CommissionPanel key={ws.selected.id} c={ws.selected} can={ws.can} />
          </SidePanelShell>
        ) : (
          <aside className="hidden xl:block">
            <Card className="p-5 text-sm text-muted">Selecione uma comissão para ver a memória de cálculo, a origem (venda → contrato → recebimento → regra → título) e o histórico.</Card>
          </aside>
        )}
      </div>
    </PageContainer>
  );
}
