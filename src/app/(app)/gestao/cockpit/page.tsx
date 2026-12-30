import type { Metadata } from "next";
import Link from "next/link";
import { Building2, CircleDollarSign, Goal, LayoutDashboard, Search, ShoppingCart, Users, Wallet, BarChart3 } from "lucide-react";
import { can, canSeeHref, requireScreen } from "@/server/auth/session";
import { getCockpit } from "@/server/management/queries";
import { currentMonthKey, listFormulas, parsePeriod, periodOptions, type KpiResult } from "@/server/kpis/queries";
import { getOperationHealthConfig } from "@/server/kpis/operation-health";
import { comparedToLabel, periodPhrase, stockComparedToLabel } from "@/server/kpis/period-text";
import { formatKpiDelta, formatKpiValue } from "@/server/kpis/schemas";
import { formatNumber, formatPercent, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardLink, CardTitle } from "@/components/ui/card";
import { FilterField } from "@/components/ui/filter-bar";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { SectionTitle } from "@/components/ui/section-title";
import { StatCard } from "@/components/ui/stat-card";
import { PeriodSelect } from "@/components/kpis/period-select";
import { UrlSelect } from "@/components/ui/url-select";
import { OperationHealthCard } from "@/components/kpis/operation-health-card";
import { InsightList } from "@/components/insights/insight-list";
import { AgentSuggestions } from "@/components/automations/agent-suggestions";
import { CockpitChain, CockpitFunnel } from "@/components/management/cockpit-chain";
import { DepartmentPerformanceTable, OperationSummary, SalesFunnel, StrategicAlerts } from "@/components/management/cockpit-panels";
import { RevenueChart } from "@/components/management/revenue-chart";

export const metadata: Metadata = { title: "Cockpit da Diretoria" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Indicador de estado (valor numa data, como receita mensal e clientes ativos), e não de fluxo no período. */
function isStock(r: KpiResult | null): boolean {
  return r?.kpi.formulaMeta?.kind === "estado";
}

/**
 * Complemento da variação a partir do período que o motor usou de fato (`trend.period`): fluxos e taxas
 * "vs. nov/2026" ou, com o período em andamento, "vs. 1 a 15/nov"; estados, a data da foto anterior ("vs. 30/nov").
 */
function comparedTo(r: KpiResult): string {
  const period = r.trend!.period;
  return isStock(r) ? stockComparedToLabel(period) : comparedToLabel(period);
}

/** Variação do indicador vs. período de comparação no formato do StatCard (verde = melhorou, pelo sentido do indicador). */
function deltaOf(r: KpiResult | null, relative = true): { value: string; direction: "up" | "down" | "flat"; tone?: "success" | "danger" | "neutral"; label: string } | undefined {
  const t = r?.trend;
  if (!r || !t || t.delta === null || !t.direction) return undefined;
  const value = relative && t.deltaPct !== null ? formatPercent(Math.abs(t.deltaPct)) : formatKpiDelta(Math.abs(t.delta), r.kpi.unit, r.kpi.formulaMeta?.suffix).replace(/^[+−]/, "");
  return { value, direction: t.direction, tone: t.favorable === null ? "neutral" : t.favorable ? "success" : "danger", label: comparedTo(r) };
}

/**
 * Cockpit da Diretoria: "onde está o problema da empresa?". Faixa de indicadores da empresa com variação,
 * evolução da receita, Saúde da operação explicável, desempenho por departamento, funil comercial, operação,
 * alertas estratégicos e, abaixo, a cadeia da operação Marketing → Suporte para achar o gargalo. Tela
 * gestao.cockpit (padrão: diretoria/admin); configurar a Saúde da operação e as sugestões do assistente executivo
 * pelas suas chaves; links para outras telas só para quem as vê.
 */
export default async function CockpitPage({ searchParams }: { searchParams: SearchParams }) {
  const [user, query] = await Promise.all([requireScreen("gestao.cockpit"), searchParams]);
  const period = parsePeriod(query);
  const [cockpit, healthConfig] = await Promise.all([getCockpit(period), can(user, "gestao.cockpit.configurar") ? getOperationHealthConfig() : Promise.resolve(null)]);
  const visible = (href: string | undefined) => (href && canSeeHref(user, href) ? href : undefined);
  const { strip } = cockpit;
  const goal = strip.globalGoal;
  // Metas do mês em andamento ainda estão a caminho: comparar com o mês anterior fechado não é comparável. A variação
  // da meta global só aparece com o período encerrado.
  const goalDelta = !cockpit.current && goal.attainment !== null && goal.previous !== null ? goal.attainment - goal.previous : null;
  const phrase = periodPhrase(period);
  // Estado de agora (período em andamento) ou do fim do período (fechado).
  const at = cockpit.current ? "agora" : "no fim do período";
  // Cabeçalho tirado das próprias variações: fluxos contra o período usado pelo motor; estados contra a foto anterior.
  const flowTrend = [strip.soldRevenue, strip.received, strip.newSales].find((r) => r?.trend)?.trend;
  const stockTrend = [strip.mrr, strip.activeClients].find((r) => r?.trend)?.trend;
  const comparedText = [
    flowTrend ? `variações ${comparedToLabel(flowTrend.period)}` : null,
    stockTrend ? `receita mensal e clientes ativos ${stockComparedToLabel(stockTrend.period)}` : null,
  ]
    .filter(Boolean)
    .join("; ");
  const kpiOptions = listFormulas()
    .map((f) => ({ key: f.key, name: f.label }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  return (
    <PageContainer size="full">
      <PageHeader
        title="Cockpit da Diretoria"
        description={`Visão estratégica e consolidada da operação da Intercert · ${period.label}${comparedText ? ` · ${comparedText}` : ""}`}
        breadcrumbs={[{ label: "Gestão", href: "/gestao" }, { label: "Cockpit da Diretoria" }]}
        badge={cockpit.current ? <Badge variant="info">Ao vivo</Badge> : <Badge variant="muted">Período fechado</Badge>}
        actions={
          <div className="flex w-full flex-wrap items-end gap-2 md:w-auto">
            <FilterField label="Empresa" className="w-full sm:w-60">
              <UrlSelect param="empresa" label="Empresa" value="intercert" options={[{ value: "intercert", label: "Intercert — Consolidado" }]} icon={<Building2 />} disabled />
            </FilterField>
            <FilterField label="Período" className="w-full sm:w-56">
              <PeriodSelect options={periodOptions()} value={period.key} className="w-full min-w-0" />
            </FilterField>
            {canSeeHref(user, "/gestao") ? (
              <Button asChild variant="outline" className="h-11 md:h-9">
                <Link href="/gestao">
                  <LayoutDashboard /> Gestor
                </Link>
              </Button>
            ) : null}
            {canSeeHref(user, "/gestao/relatorios") && can(user, "gestao.relatorios.diretoria.ver") ? (
              <Button asChild variant="outline" className="h-11 md:h-9">
                <Link href="/gestao/relatorios?tipo=diretoria">
                  <BarChart3 /> Relatório
                </Link>
              </Button>
            ) : null}
          </div>
        }
      />

      <KpiStrip columns={5} mobileColumns={2}>
        <StatCard
          label="Receita mensal (MRR)"
          value={formatKpiValue(strip.mrr?.value ?? null, "moeda")}
          count={strip.counts.mrrContracts !== null ? plural(strip.counts.mrrContracts, "contrato", "contratos") : undefined}
          icon={<CircleDollarSign />}
          tone="brand"
          delta={deltaOf(strip.mrr)}
          hint={`Mensalidades dos contratos liberados em vigor, ${at}`}
          href={visible(strip.mrr?.href)}
          compact
        />
        {/* Valor e quantidade juntos: o valor vendido no cartão, a quantidade de vendas logo abaixo. */}
        <StatCard
          label={`Vendas ${phrase}`}
          value={formatKpiValue(strip.soldRevenue?.value ?? null, "moeda")}
          count={strip.newSales?.value !== null && strip.newSales?.value !== undefined ? plural(strip.newSales.value, "venda ganha", "vendas ganhas") : undefined}
          icon={<ShoppingCart />}
          tone="info"
          delta={deltaOf(strip.soldRevenue)}
          hint="Adesão + 1ª mensalidade + equipamentos das ganhas"
          href={visible(strip.soldRevenue?.href ?? strip.newSales?.href)}
          compact
        />
        <StatCard
          label="Clientes ativos"
          value={formatNumber(strip.activeClients?.value ?? null)}
          icon={<Users />}
          tone="secondary"
          delta={deltaOf(strip.activeClients, false)}
          hint={`Ativados e sem cancelamento total, ${at}`}
          href={visible(strip.activeClients?.href)}
          compact
        />
        <StatCard
          label={`Receita recebida ${phrase}`}
          value={formatKpiValue(strip.received?.value ?? null, "moeda")}
          count={strip.counts.payments !== null ? plural(strip.counts.payments, "pagamento") : undefined}
          icon={<Wallet />}
          tone="purple"
          delta={deltaOf(strip.received)}
          hint="Cobranças pagas no período, pela data do pagamento"
          href={visible(strip.received?.href)}
          compact
        />
        <StatCard
          label={`Metas da empresa ${phrase}`}
          value={formatPercent(goal.attainment)}
          icon={<Goal />}
          tone="brand"
          valueTone
          progress={goal.attainment === null ? undefined : Math.min(100, goal.attainment * 100)}
          delta={goalDelta === null ? undefined : { value: `${formatNumber(Math.round(Math.abs(goalDelta) * 1000) / 10)} p.p.`, direction: goalDelta > 0 ? "up" : goalDelta < 0 ? "down" : "flat", label: comparedToLabel(cockpit.previous) }}
          hint={goal.count === 0 ? "Sem metas da empresa no período" : `Média ponderada do atingimento de ${plural(goal.count, "meta", "metas")}`}
          href={visible(goal.href)}
          compact
        />
      </KpiStrip>

      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)_minmax(0,1.2fr)]">
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-3">
            <CardTitle>Evolução da receita</CardTitle>
            {strip.mrr && visible(strip.mrr.href) ? <CardLink href={strip.mrr.href} /> : null}
          </CardHeader>
          <CardContent className="pt-0">
            <RevenueChart mrr={cockpit.mrrHistory} revenue={cockpit.revenueHistory} />
          </CardContent>
        </Card>
        <Card className="p-5">
          <OperationHealthCard health={cockpit.health} config={healthConfig ? { value: healthConfig, kpis: kpiOptions } : undefined} />
        </Card>
        <Card className="lg:col-span-2 2xl:col-span-1">
          <CardHeader className="flex-row items-center justify-between gap-3">
            <CardTitle>Desempenho por departamento</CardTitle>
            {canSeeHref(user, "/gestao") ? <CardLink href={`/gestao?periodo=${encodeURIComponent(period.key)}`} /> : null}
          </CardHeader>
          <CardContent className="pt-0">
            <DepartmentPerformanceTable rows={cockpit.departments} />
          </CardContent>
        </Card>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)_minmax(0,1.1fr)]">
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-3">
            <CardTitle>Funil comercial</CardTitle>
            {canSeeHref(user, "/vendas/pipeline") ? <CardLink href="/vendas/pipeline" /> : null}
          </CardHeader>
          <CardContent className="pt-0">
            <SalesFunnel funnel={cockpit.salesFunnel} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-3">
            <CardTitle>Operação</CardTitle>
            {canSeeHref(user, "/sla") ? <CardLink href={`/sla?periodo=${encodeURIComponent(period.key)}`}>Ver SLA</CardLink> : null}
          </CardHeader>
          <CardContent className="pt-0">
            <OperationSummary operation={cockpit.operation} />
          </CardContent>
        </Card>
        <Card className="lg:col-span-2 2xl:col-span-1">
          <CardHeader className="flex-row items-center justify-between gap-3">
            <CardTitle>Alertas estratégicos</CardTitle>
            <CardLink href="#gargalos">Ver todos</CardLink>
          </CardHeader>
          <CardContent className="pt-0">
            <StrategicAlerts insights={cockpit.bottlenecks} />
          </CardContent>
        </Card>
      </div>

      <section className="mb-6" aria-label="Cadeia da operação">
        <SectionTitle
          title="Cadeia da operação"
          description="Marketing → Vendas → Financeiro → Implantação → CS → Suporte: saúde de cada estágio pelos status dos seus indicadores; entre eles, a taxa de passagem e o volume parado no handoff (etapas com SLA violado)."
        />
        <CockpitChain stages={cockpit.stages} handoffs={cockpit.handoffs} />
      </section>

      <div className="mb-6 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card id="gargalos" className="scroll-mt-20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Search className="size-4 text-muted" aria-hidden /> Onde está o gargalo
            </CardTitle>
            <CardDescription>Regras determinísticas sobre os indicadores do período versus o anterior, com evidências e ação sugerida.</CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <InsightList insights={cockpit.bottlenecks} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Funil da jornada</CardTitle>
            <CardDescription>Volume em cada passagem da jornada no período; à direita, a fração da etapa anterior.</CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <CockpitFunnel steps={cockpit.funnel} />
          </CardContent>
        </Card>
      </div>

      {can(user, "gestao.cockpit.sugestoes.ver") ? <AgentSuggestions kind="executivo" subjectId={/^\d{4}-\d{2}$/.test(period.key) ? period.key : currentMonthKey()} title="Sugestões do assistente executivo" className="mb-6" /> : null}
    </PageContainer>
  );
}
