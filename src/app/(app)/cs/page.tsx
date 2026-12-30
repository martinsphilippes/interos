import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, BadgeCheck, Briefcase, CalendarClock, CircleDollarSign, HeartPulse, MessageSquareOff, RefreshCw, ShieldAlert, TrendingUp } from "lucide-react";
import { requireScreen } from "@/server/auth/session";
import { csCapabilities, csLinks } from "@/server/cs/access";
import { getPortfolio } from "@/server/cs/queries";
import { formatCurrency, formatNumber, formatPercent, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { UrlPagination } from "@/components/ui/url-nav";
import { PortfolioFilters, PortfolioTable } from "@/components/cs/portfolio-view";

export const metadata: Metadata = { title: "Carteira de CS" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Carteira de Customer Success: indicadores com drill-down, filtros e a tabela de clientes com ações. Tela
 * cs.carteira; a lista respeita o escopo efetivo (resolveCsView) e botões/links seguem as capacidades do usuário.
 */
export default async function CsPortfolioPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("cs.carteira");
  const caps = csCapabilities(user);
  const links = csLinks(user);
  const data = await getPortfolio(user, await searchParams);
  const { stats, scope } = data;
  const q = (extra: Record<string, string>) => `/cs?${new URLSearchParams({ responsavel: scope.param, ...extra }).toString()}`;
  const pct = (n: number) => (stats.clients > 0 ? formatPercent(n / stats.clients) : "—");
  const ownerName = scope.ownerId ? (data.owners.find((o) => o.id === scope.ownerId)?.name ?? "responsável") : null;
  const scopeLabel = ownerName ? `Carteira de ${ownerName}` : scope.restricted ? "Toda a sua carteira" : "Carteira de toda a equipe";
  // Os cartões contam a carteira inteira do responsável: os outros filtros e a busca mudam só a tabela.
  const scopeText = ownerName ? `toda a carteira de ${ownerName.split(" ")[0]}` : scope.restricted ? "toda a sua carteira" : "toda a carteira da equipe";
  const perMonth = (value: number) => `${formatCurrency(value)}/mês`;
  const levelHint = (level: "saudavel" | "atencao" | "risco") => `${pct(stats.byLevel[level])} da carteira · ${perMonth(stats.mrrByLevel[level])}`;
  // Renovações e vendas adicionais abrem a lista com o mesmo recorte do cartão, na mesma carteira. As renovações do
  // cartão são as dos clientes da carteira (pelo responsável da conta de CS, a regra de "Carteira de <pessoa>"); a tela
  // Renovações filtra pelo responsável da renovação (gravado quando ela nasce), que pode ser outro.
  const listHref = (path: string, extra: Record<string, string>, anchor: string) => `${path}?${new URLSearchParams({ responsavel: scope.param, ...extra }).toString()}${anchor}`;

  return (
    <PageContainer>
      <PageHeader
        title="Carteira"
        description={`${scopeLabel} · clientes ativos e recém-implantados acompanhados pelo Customer Success`}
        breadcrumbs={[{ label: "Customer Success" }, { label: "Carteira" }]}
        actions={
          links.risks || links.churn ? (
            <>
              {links.risks ? (
                <Button asChild variant="outline" size="sm">
                  <Link href="/cs/riscos">
                    <ShieldAlert /> Riscos
                  </Link>
                </Button>
              ) : null}
              {links.churn ? (
                <Button asChild variant="outline" size="sm">
                  <Link href="/cs/churn">Churn</Link>
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />

      {/* Duas linhas de indicadores: saúde da carteira (5) e agenda/oportunidades (4). */}
      <p className="-mt-1 mb-3 text-xs text-muted">Números de {scopeText}, agora. Os filtros e a busca abaixo mudam só a tabela.</p>
      <KpiStrip columns={5} className="mb-3 md:mb-4">
        <StatCard
          label="Clientes na carteira"
          value={formatNumber(stats.clients)}
          icon={<Briefcase />}
          tone="info"
          href={q({})}
          hint={stats.activationPending > 0 ? `${formatNumber(stats.activationPending)} aguardando ativação · sem filtros` : "Ativos e recém-implantados, sem filtros"}
          compact
        />
        {/* Regra dos produtos (Client.mrr), a mesma do churn: por isso não se chama "Receita mensal (MRR)". */}
        <StatCard
          label="Receita mensal (produtos)"
          value={formatCurrency(stats.mrr)}
          count={plural(stats.clients, "cliente")}
          icon={<CircleDollarSign />}
          tone="success"
          href={q({})}
          hint={`Produtos ativos · ${formatCurrency(stats.mrr * 12, true)} por ano`}
          compact
        />
        <StatCard label="Saudáveis" value={formatNumber(stats.byLevel.saudavel)} icon={<HeartPulse />} tone="success" href={q({ saude: "saudavel" })} hint={levelHint("saudavel")} compact />
        <StatCard
          label="Em atenção"
          value={formatNumber(stats.byLevel.atencao)}
          icon={<HeartPulse />}
          tone={stats.byLevel.atencao > 0 ? "warning" : "success"}
          href={q({ saude: "atencao" })}
          hint={stats.byLevel.atencao > 0 ? levelHint("atencao") : "Nenhum cliente em atenção"}
          compact
        />
        <StatCard
          label="Em risco"
          value={formatNumber(stats.byLevel.risco)}
          icon={<AlertTriangle />}
          tone={stats.byLevel.risco > 0 ? "danger" : "success"}
          href={q({ saude: "risco" })}
          hint={`${stats.byLevel.risco > 0 ? levelHint("risco") : "Nenhum cliente em risco"}${stats.unscored > 0 ? ` · ${formatNumber(stats.unscored)} sem nota` : ""}`}
          compact
        />
      </KpiStrip>
      <KpiStrip columns={4} className="mb-6">
        <StatCard
          label="Sem interação há 30+ dias"
          value={formatNumber(stats.noInteraction30)}
          icon={<MessageSquareOff />}
          tone={stats.noInteraction30 > 0 ? "warning" : "success"}
          href={q({ sem_interacao: "1" })}
          hint={stats.noInteraction30 > 0 ? "Última conversa há mais de 30 dias" : "Todos com conversa nos últimos 30 dias"}
          compact
        />
        <StatCard
          label="Acompanhamentos atrasados"
          value={formatNumber(stats.overdueNext)}
          icon={<CalendarClock />}
          tone={stats.overdueNext > 0 ? "danger" : "success"}
          href={q({ vencidas: "1" })}
          hint={stats.overdueNext > 0 ? "A data do próximo acompanhamento já passou" : "Nenhum acompanhamento atrasado"}
          compact
        />
        <StatCard
          label="Renovações em 60 dias"
          value={formatNumber(stats.renewals60)}
          icon={<RefreshCw />}
          tone={stats.renewals60 > 0 ? "warning" : "success"}
          href={links.renewals ? listHref("/cs/renovacoes", { filtro: "60d" }, "#abertas") : undefined}
          hint={stats.renewals60 > 0 ? `Abertas, inclui as vencidas${scope.ownerId ? ", do responsável pela conta" : ""}${stats.renewals60Mrr !== null ? ` · ${perMonth(stats.renewals60Mrr)}` : ""}` : "Nenhuma renovação nos próximos 60 dias"}
          compact
        />
        <StatCard
          label="Vendas adicionais do CS em aberto"
          value={formatNumber(stats.openUpsell)}
          icon={<TrendingUp />}
          tone="info"
          href={links.upsell ? listHref("/cs/upsell", { situacao: "abertas" }, "#oportunidades") : undefined}
          hint={stats.openUpsell > 0 ? `Geradas pelo CS, ainda em negociação · ${perMonth(stats.openUpsellMrr)}` : "Nenhuma venda adicional do CS em negociação"}
          compact
        />
      </KpiStrip>

      <div className="mb-4">
        <PortfolioFilters data={data} />
      </div>
      {/* Contagem e aviso de ativação na mesma linha (o aviso quebra para baixo em vez de empurrar os filtros). */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted">
        <p>
          {formatNumber(data.total)} de {plural(stats.clients, "cliente")}
        </p>
        {stats.activationPending > 0 ? (
          <p className="inline-flex items-center gap-1.5">
            <BadgeCheck className="size-3.5 shrink-0 text-secondary" aria-hidden /> {plural(stats.activationPending, "cliente")} na etapa de ativação
          </p>
        ) : null}
      </div>
      <PortfolioTable rows={data.rows} capabilities={caps} links={links} />
      <UrlPagination page={data.page} pageSize={data.pageSize} total={data.total} />
    </PageContainer>
  );
}
