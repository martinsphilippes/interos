import type { Metadata } from "next";
import Link from "next/link";
import { CircleDollarSign, Megaphone, TrendingUp, UserCheck, Users } from "lucide-react";
import { can, canSeeHref, requireScreen } from "@/server/auth/session";
import { MARKETING_SCREENS, leadAccess, marketingCapabilities } from "@/server/marketing/access";
import { getMarketingOptions, getMarketingOverview } from "@/server/marketing/queries";
import { getMarketingWorkspace } from "@/server/marketing/workspace";
import { formatCurrency, formatDateKey, formatNumber, formatPercent, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard, type StatCardProps } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { PeriodSelect } from "@/components/marketing/period-select";
import { getCommunicationChannelStatus } from "@/server/integrations/status";
import { EvolutionChart, LeadsByCampaignChart } from "@/components/marketing/overview-charts";
import { DEFAULT_OVERVIEW_PERIOD, parsePeriod, rangePhrase } from "@/components/marketing/marketing-model";
import { NewLeadDialog } from "@/components/marketing/new-lead-dialog";
import { ImportLeadsDialog } from "@/components/marketing/import-leads-dialog";
import { LeadCapture } from "@/components/marketing/lead-capture";
import { CaptureAutomations, ChannelPerformance, ProspectHighlightCard } from "@/components/marketing/capture-panels";
import type { WorkspaceMetric } from "@/components/marketing/workspace-model";
import { MarketingAccessProvider } from "@/components/marketing/marketing-access";

export const metadata: Metadata = { title: "Marketing e Captação" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Variação relativa (%) entre períodos; `lowerIsBetter` inverte a cor (ex.: custo por lead). */
function relativeDelta(m: WorkspaceMetric, lowerIsBetter = false): StatCardProps["delta"] {
  if (m.value === null || m.previous === null || m.previous === 0) return undefined;
  const change = (m.value - m.previous) / m.previous;
  const direction = Math.abs(change) < 0.0005 ? "flat" : change > 0 ? "up" : "down";
  const good = lowerIsBetter ? change < 0 : change > 0;
  return { value: `${change > 0 ? "+" : ""}${(change * 100).toFixed(1).replace(".", ",")}%`, direction, tone: direction === "flat" ? "neutral" : good ? "success" : "danger" };
}

/** Variação em pontos percentuais para taxas (0–1). */
function pointsDelta(m: WorkspaceMetric): StatCardProps["delta"] {
  if (m.value === null || m.previous === null) return undefined;
  const pp = (m.value - m.previous) * 100;
  const direction = Math.abs(pp) < 0.05 ? "flat" : pp > 0 ? "up" : "down";
  return { value: `${pp > 0 ? "+" : ""}${pp.toFixed(1).replace(".", ",")} p.p.`, direction, tone: direction === "flat" ? "neutral" : pp > 0 ? "success" : "danger" };
}

/**
 * Variação + explicação (regra "a explicação nunca some"): o período de comparação vai no complemento da variação
 * ("vs. 1 a 15/nov", em até 2 linhas no StatCard) e a dica continua explicando o número. Sem variação (sem base no
 * período anterior), a dica ganha o aviso de que não há com o que comparar.
 */
function comparison(delta: StatCardProps["delta"], vsLabel: string, hint: string, noBaseHint?: string): Pick<StatCardProps, "delta" | "hint"> {
  return delta ? { delta: { ...delta, label: vsLabel }, hint } : { hint: noBaseHint ?? hint };
}

/**
 * Marketing e Captação (padrão 01): indicadores, origem, caixa de entrada, canais, automações e prospecção.
 * Tela marketing.visao-geral (A14: antes só exigia sessão); números no escopo da tela; a seção de automações só é lida
 * e exibida com marketing.visao-geral.automacoes.ver; botões conforme as chaves de ação.
 */
export default async function MarketingOverviewPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("marketing.visao-geral");
  const sp = await searchParams;
  const period = parsePeriod(Array.isArray(sp.periodo) ? sp.periodo[0] : sp.periodo, DEFAULT_OVERVIEW_PERIOD);
  const caps = marketingCapabilities(user);
  const showAutomations = can(user, "marketing.visao-geral.automacoes.ver");
  const access = await leadAccess(user, MARKETING_SCREENS.overview);
  const [data, overview, options] = await Promise.all([getMarketingWorkspace(user, period, { leads: access, automations: showAutomations }), getMarketingOverview(period, access), getMarketingOptions()]);
  const rangeLabel = `${formatDateKey(data.range.startKey)} a ${formatDateKey(data.range.endKey)}`;
  const vsLabel = `vs. ${data.previousLabel}`;
  const phrase = rangePhrase(data.range);
  const canCreateCampaign = caps.campaigns.create && canSeeHref(user, "/marketing/campanhas?campanha=nova");
  /** Link do card só quando o usuário abre a tela de destino. */
  const linkIf = (href: string) => (canSeeHref(user, href) ? href : undefined);

  const { cplBase, conversionBase } = data;
  const kpis = (compact: boolean) => (
    <>
      <StatCard
        compact={compact}
        label="Leads captados"
        value={formatNumber(data.captured.value)}
        icon={<Users />}
        tone="brand"
        href={linkIf(data.hrefs.captured)}
        {...comparison(relativeDelta(data.captured), vsLabel, `Criados ${phrase}, de qualquer origem, duplicados inclusos`, `Criados ${phrase} · nenhum no período anterior`)}
      />
      {/* Só a quantidade: a taxa (qualificados ÷ captados) é o cartão "Conversão para vendas". */}
      <StatCard
        compact={compact}
        label="Leads qualificados"
        value={formatNumber(data.qualified.value)}
        icon={<UserCheck />}
        tone="success"
        href={linkIf(data.hrefs.qualified)}
        {...comparison(relativeDelta(data.qualified), vsLabel, `Qualificados ${phrase}, de qualquer data de criação`)}
      />
      {/*
       * Regra do indicador cpl do motor (a definição do negócio está em aberto): o investimento divide todos os leads
       * captados, orgânicos inclusos. O clique abre os leads captados, o divisor (a mesma lista de "Leads captados").
       */}
      <StatCard
        compact={compact}
        label="Investimento por lead"
        value={data.cpl.value === null ? "—" : formatCurrency(data.cpl.value)}
        count={cplBase.leads > 0 && cplBase.spend > 0 ? `${formatCurrency(cplBase.spend)} ÷ ${plural(cplBase.leads, "lead")}` : undefined}
        icon={<CircleDollarSign />}
        tone="neutral"
        href={linkIf(data.hrefs.cpl)}
        {...comparison(
          relativeDelta(data.cpl, true),
          vsLabel,
          cplBase.spend <= 0 ? `Sem investimento em campanhas ${phrase}` : cplBase.leads === 0 ? `Nenhum lead captado ${phrase}` : `Investimento em campanhas ÷ todos os leads captados ${phrase}`,
        )}
      />
      <StatCard
        compact={compact}
        label="Conversão para vendas"
        value={data.conversion.value === null ? "—" : formatPercent(data.conversion.value)}
        count={conversionBase.captured > 0 ? `${formatNumber(conversionBase.converted)} de ${plural(conversionBase.captured, "lead")}` : undefined}
        icon={<TrendingUp />}
        tone="info"
        href={linkIf(data.hrefs.conversion)}
        {...comparison(pointsDelta(data.conversion), vsLabel, `Captados ${phrase} já passados para Vendas`)}
      />
    </>
  );

  return (
    <MarketingAccessProvider value={caps}>
      <PageContainer size="full">
        <PageHeader
          title="Marketing e Captação de Leads"
          description={`Capture, qualifique e distribua oportunidades de todos os canais · ${rangeLabel}`}
          breadcrumbs={[{ label: "Marketing" }, { label: "Visão Geral" }]}
          actions={
            <>
              {caps.leads.create ? <NewLeadDialog options={options} currentUserId={user.id} /> : null}
              {caps.leads.import ? <ImportLeadsDialog options={options} /> : null}
              {canCreateCampaign ? (
                <Button asChild variant="outline">
                  <Link href="/marketing/campanhas?campanha=nova">
                    <Megaphone /> Criar campanha
                  </Link>
                </Button>
              ) : null}
            </>
          }
        >
          <PeriodSelect value={period} />
        </PageHeader>

        {/*
         * Cards compactos (2 colunas no celular, 4 no iPad) e completos só a partir de xl: com o ícone ao lado, o card
         * completo em 4 colunas no iPad deixava ~80px para o texto e o valor quebrava em várias linhas ("R$ / 1 / 67…").
         */}
        <KpiStrip columns={4} mobileColumns={2} className="xl:hidden">
          {kpis(true)}
        </KpiStrip>
        <KpiStrip columns={4} className="hidden xl:grid">
          {kpis(false)}
        </KpiStrip>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px] 2xl:grid-cols-[minmax(0,1fr)_420px]">
          <LeadCapture sources={data.sources} leads={data.inbox} sellers={data.sellers} channels={await getCommunicationChannelStatus()} />
          <div className="flex min-w-0 flex-col gap-4">
            <ChannelPerformance sources={data.sources} reportHref={linkIf("/gestao/relatorios")} />
            {showAutomations ? <CaptureAutomations rules={data.automations} canToggle={data.canToggleAutomations} /> : null}
            <ProspectHighlightCard list={data.prospect} otherActiveLists={data.otherActiveLists} />
          </div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <EvolutionChart data={overview.evolution} bucket={overview.range.bucket} />
          <LeadsByCampaignChart data={overview.byCampaign} />
        </div>
      </PageContainer>
    </MarketingAccessProvider>
  );
}
