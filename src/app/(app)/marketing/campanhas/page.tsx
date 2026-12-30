import type { Metadata } from "next";
import { Suspense } from "react";
import { CircleDollarSign, Flag, Target, UserPlus } from "lucide-react";
import { canSeeHref, requireScreen } from "@/server/auth/session";
import { MARKETING_SCREENS, marketingCapabilities, screenScope } from "@/server/marketing/access";
import { getMarketingOptions, listCampaigns } from "@/server/marketing/queries";
import { formatCurrency, formatNumber, formatPercent, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { CampaignsView, NewCampaignButton } from "@/components/marketing/campaigns-view";
import { ACTIVE_CAMPAIGNS, leadsHref } from "@/components/marketing/marketing-model";
import { MarketingAccessProvider } from "@/components/marketing/marketing-access";

export const metadata: Metadata = { title: "Campanhas" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Campanhas: investimento x resultado (leads, MQLs, CPL, conversão). ?campanha=<id>|nova abre o drawer.
 * Tela marketing.campanhas (A14); lista no escopo da tela; criar e editar pelas chaves próprias (antes o mesmo
 * predicado "gestor ou Marketing" copiado em três lugares); sem as chaves a tela é só leitura.
 */
export default async function CampanhasPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("marketing.campanhas");
  const sp = await searchParams;
  const param = Array.isArray(sp.campanha) ? sp.campanha[0] : sp.campanha;
  const scope = await screenScope(user, MARKETING_SCREENS.campaigns);
  const [campaigns, options] = await Promise.all([listCampaigns(scope), getMarketingOptions()]);
  const caps = marketingCapabilities(user);
  const canCreate = caps.campaigns.create;
  const canEdit = caps.campaigns.edit;
  const editing = !param ? null : param === "nova" ? (canCreate ? "nova" : null) : canEdit ? (campaigns.find((c) => c.id === param) ?? null) : null;
  // O clique abre a lista exata: os leads das campanhas ativas (e os qualificados delas), de qualquer data.
  const activeLeadsHref = leadsHref({ campaignId: ACTIVE_CAMPAIGNS, sort: "data" });
  const activeQualifiedHref = leadsHref({ campaignId: ACTIVE_CAMPAIGNS, status: ["qualificado", "convertido"], sort: "data" });
  const linkIf = (href: string) => (canSeeHref(user, href) ? href : undefined);

  // Números das ativas desde o início de cada campanha (a vida toda dela, não um período).
  const active = campaigns.filter((c) => c.status === "ativa");
  const spent = active.reduce((s, c) => s + c.spent, 0);
  const budget = active.reduce((s, c) => s + c.budget, 0);
  const leads = active.reduce((s, c) => s + c.leads, 0);
  const mqls = active.reduce((s, c) => s + c.mqls, 0);

  return (
    <MarketingAccessProvider value={caps}>
      <PageContainer>
        <PageHeader
          title="Campanhas"
          description="Investimento e resultado de cada ação de marketing. Os números vêm dos leads vinculados."
          breadcrumbs={[{ label: "Marketing", href: "/marketing" }, { label: "Campanhas" }]}
          actions={
            canCreate ? (
              <Suspense fallback={null}>
                <NewCampaignButton />
              </Suspense>
            ) : undefined
          }
        />
        <KpiStrip columns={4}>
          <StatCard label="Campanhas ativas" value={formatNumber(active.length)} icon={<Flag />} tone="info" hint={`De ${plural(campaigns.length, "campanha cadastrada", "campanhas cadastradas")}`} compact />
          <StatCard
            label="Investido nas ativas"
            value={formatCurrency(spent)}
            count={plural(active.length, "campanha", "campanhas")}
            icon={<CircleDollarSign />}
            tone="neutral"
            hint={`Desde o início de cada uma · orçamento ${formatCurrency(budget)}`}
            compact
          />
          <StatCard
            label="Leads das ativas"
            value={formatNumber(leads)}
            icon={<UserPlus />}
            tone="info"
            href={linkIf(activeLeadsHref)}
            hint={leads > 0 ? `Desde o início · custo por lead ${formatCurrency(spent / leads)}` : "Nenhum lead das campanhas ativas ainda"}
            compact
          />
          <StatCard
            label="Leads qualificados das ativas"
            value={formatNumber(mqls)}
            icon={<Target />}
            tone="success"
            href={linkIf(activeQualifiedHref)}
            hint={leads > 0 ? `${formatPercent(mqls / leads)} dos leads delas, desde o início` : "Nenhum lead das campanhas ativas ainda"}
            compact
          />
        </KpiStrip>
        <Suspense fallback={null}>
          <CampaignsView campaigns={campaigns} editing={editing} users={options.users} canEdit={canEdit} canCreate={canCreate} />
        </Suspense>
      </PageContainer>
    </MarketingAccessProvider>
  );
}
