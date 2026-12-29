import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, BadgeCheck, Briefcase, CalendarClock, CircleDollarSign, HeartPulse, MessageSquareOff, RefreshCw, ShieldAlert, TrendingUp } from "lucide-react";
import { requireScreen } from "@/server/auth/session";
import { csCapabilities, csLinks } from "@/server/cs/access";
import { getPortfolio } from "@/server/cs/queries";
import { formatCurrency, formatNumber, formatPercent } from "@/lib/format";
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
  const scopeLabel = scope.ownerId ? `Carteira de ${data.owners.find((o) => o.id === scope.ownerId)?.name ?? "responsável"}` : scope.restricted ? "Toda a sua carteira" : "Carteira de toda a equipe";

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
      <KpiStrip columns={5} className="mb-3 md:mb-4">
        <StatCard label="Clientes na carteira" value={formatNumber(stats.clients)} icon={<Briefcase />} tone="info" href={q({})} hint={stats.activationPending > 0 ? `${stats.activationPending} aguardando ativação` : undefined} compact />
        <StatCard label="MRR da carteira" value={formatCurrency(stats.mrr)} icon={<CircleDollarSign />} tone="success" hint={`ARR ${formatCurrency(stats.mrr * 12, true)}`} compact />
        <StatCard label="Saudáveis" value={`${stats.byLevel.saudavel} · ${pct(stats.byLevel.saudavel)}`} icon={<HeartPulse />} tone="success" href={q({ saude: "saudavel" })} compact />
        <StatCard label="Atenção" value={`${stats.byLevel.atencao} · ${pct(stats.byLevel.atencao)}`} icon={<HeartPulse />} tone="warning" href={q({ saude: "atencao" })} compact />
        <StatCard label="Risco" value={`${stats.byLevel.risco} · ${pct(stats.byLevel.risco)}`} icon={<AlertTriangle />} tone="danger" href={q({ saude: "risco" })} hint={stats.unscored > 0 ? `${stats.unscored} sem cálculo` : undefined} compact />
      </KpiStrip>
      <KpiStrip columns={4} className="mb-6">
        <StatCard label="Sem interação há 30+ dias" value={formatNumber(stats.noInteraction30)} icon={<MessageSquareOff />} tone={stats.noInteraction30 > 0 ? "warning" : "success"} href={q({ sem_interacao: "1" })} compact />
        <StatCard label="Checkpoints vencidos" value={formatNumber(stats.overdueNext)} icon={<CalendarClock />} tone={stats.overdueNext > 0 ? "danger" : "success"} href={links.checkpoints ? `/cs/checkpoints?responsavel=${scope.param}` : undefined} hint="próxima interação já passou" compact />
        <StatCard label="Renovações em 60 dias" value={formatNumber(stats.renewals60)} icon={<RefreshCw />} tone={stats.renewals60 > 0 ? "warning" : "neutral"} href={links.renewals ? "/cs/renovacoes" : undefined} compact />
        <StatCard label="Upsell em aberto" value={formatNumber(stats.openUpsell)} icon={<TrendingUp />} tone="info" href={links.upsell ? `/cs/upsell?responsavel=${scope.param}` : undefined} compact />
      </KpiStrip>

      <div className="mb-4">
        <PortfolioFilters data={data} />
      </div>
      {/* Contagem e aviso de ativação na mesma linha (o aviso quebra para baixo em vez de empurrar os filtros). */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted">
        <p>
          {formatNumber(data.total)} de {formatNumber(stats.clients)} cliente(s)
        </p>
        {stats.activationPending > 0 ? (
          <p className="inline-flex items-center gap-1.5">
            <BadgeCheck className="size-3.5 shrink-0 text-secondary" aria-hidden /> {stats.activationPending} cliente(s) na etapa de ativação
          </p>
        ) : null}
      </div>
      <PortfolioTable rows={data.rows} capabilities={caps} links={links} />
      <UrlPagination page={data.page} pageSize={data.pageSize} total={data.total} />
    </PageContainer>
  );
}
