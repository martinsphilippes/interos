import type { Metadata } from "next";
import { Crosshair, PhoneCall, Target, Users } from "lucide-react";
import { requireScreen } from "@/server/auth/session";
import { MARKETING_SCREENS, marketingCapabilities, screenScope } from "@/server/marketing/access";
import { getMarketingOptions, listProspectLists } from "@/server/marketing/queries";
import { formatNumber, formatPercent, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { NewProspectListDialog, ProspectListsView } from "@/components/marketing/prospect-lists-view";
import { MarketingAccessProvider } from "@/components/marketing/marketing-access";

export const metadata: Metadata = { title: "Prospecção Ativa" };

/**
 * Prospecção ativa: listas de contatos com totais reais (calculados dos prospects). Tela marketing.prospeccao (A14);
 * listas e totais no escopo da tela; criar/importar conforme as chaves.
 */
export default async function ProspeccaoPage() {
  const user = await requireScreen("marketing.prospeccao");
  const caps = marketingCapabilities(user);
  const scope = await screenScope(user, MARKETING_SCREENS.prospect);
  const [lists, options] = await Promise.all([listProspectLists(scope), getMarketingOptions()]);
  // Os quatro cartões somam TODAS as listas (ativas, pausadas e encerradas), desde a criação de cada uma.
  const active = lists.filter((l) => l.status === "ativa");
  const sum = (key: "contacts" | "attempts" | "responses" | "opportunities" | "pending") => lists.reduce((s, l) => s + l.computed[key], 0);
  const contacts = sum("contacts");
  const opportunities = sum("opportunities");

  return (
    <MarketingAccessProvider value={caps}>
      <PageContainer>
        <PageHeader
          title="Prospecção Ativa"
          description="Listas de contatos para abordagem ativa: tentativas, respostas e conversão por responsável."
          breadcrumbs={[{ label: "Marketing", href: "/marketing" }, { label: "Prospecção Ativa" }]}
          actions={caps.prospect.create ? <NewProspectListDialog options={options} /> : undefined}
        />
        <KpiStrip columns={4}>
          <StatCard label="Listas de prospecção" value={formatNumber(lists.length)} icon={<Crosshair />} tone="info" hint={`${plural(active.length, "ativa", "ativas")} agora · os cartões somam todas`} compact />
          <StatCard label="Contatos nas listas" value={formatNumber(contacts)} icon={<Users />} tone="neutral" hint={`${formatNumber(sum("pending"))} ainda sem resposta · desde o início`} compact />
          <StatCard label="Tentativas de contato" value={formatNumber(sum("attempts"))} icon={<PhoneCall />} tone="neutral" hint={`${plural(sum("responses"), "contato atendeu", "contatos atenderam")} · desde o início`} compact />
          <StatCard
            label="Oportunidades geradas"
            value={formatNumber(opportunities)}
            icon={<Target />}
            tone="success"
            hint={contacts > 0 ? `${formatPercent(opportunities / contacts)} dos contatos · desde o início` : "Nenhum contato nas listas ainda"}
            compact
          />
        </KpiStrip>
        <ProspectListsView lists={lists} options={options} />
      </PageContainer>
    </MarketingAccessProvider>
  );
}
