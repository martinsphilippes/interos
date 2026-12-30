import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { MessageSquareReply, PhoneCall, Target, TrendingUp, UserPlus, Users } from "lucide-react";
import { ACCESS_DENIED_REDIRECT, getCurrentUser, requireScreen } from "@/server/auth/session";
import { MARKETING_SCREENS, canSeeProspectListId, marketingCapabilities, prospectListExists, screenScope } from "@/server/marketing/access";
import { getMarketingOptions, getProspectListDetail } from "@/server/marketing/queries";
import type { Prospect } from "@/domain/types";
import { formatNumber, formatPercent, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { Card } from "@/components/ui/card";
import { SectionTitle } from "@/components/ui/section-title";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ProspectListDetailView } from "@/components/marketing/prospect-list-detail";
import { ProspectPlanningCard } from "@/components/marketing/prospect-planning";
import { MarketingAccessProvider } from "@/components/marketing/marketing-access";
import { PROSPECT_STATUS_LABELS, prospectSegmentLabel } from "@/components/marketing/marketing-model";

type Params = Promise<{ listId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** A30: permissão e escopo ANTES de ler a lista; sem acesso → título genérico. */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { listId } = await params;
  const user = await getCurrentUser();
  if (!user || !(await canSeeProspectListId(user, listId))) return { title: "Prospecção" };
  const detail = await getProspectListDetail(listId, await screenScope(user, MARKETING_SCREENS.prospect));
  return { title: detail ? `${detail.list.name} — Prospecção` : "Lista não encontrada" };
}

/**
 * Lista de prospecção: dashboard calculado, desempenho por responsável e contatos. Tela marketing.prospeccao (A14);
 * lista fora do escopo = aviso de acesso negado (redirect padrão); números só dos contatos visíveis; ações conforme
 * as chaves (sem edição = somente leitura).
 */
export default async function ProspectListPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const user = await requireScreen("marketing.prospeccao");
  const { listId } = await params;
  const sp = await searchParams;
  const caps = marketingCapabilities(user);
  const scope = await screenScope(user, MARKETING_SCREENS.prospect);
  const [detail, options] = await Promise.all([getProspectListDetail(listId, scope), getMarketingOptions()]);
  if (!detail) {
    if (await prospectListExists(listId)) redirect(ACCESS_DENIED_REDIRECT);
    notFound();
  }
  const { list, dashboard, byOwner } = detail;
  // ?status= abre a tabela de contatos já filtrada (drill-down dos cartões).
  const statusParam = Array.isArray(sp.status) ? sp.status[0] : sp.status;
  const initialStatus: Prospect["status"] | "" = statusParam && Object.hasOwn(PROSPECT_STATUS_LABELS, statusParam) ? (statusParam as Prospect["status"]) : "";
  const base = `/marketing/prospeccao/${encodeURIComponent(list.id)}`;

  return (
    <MarketingAccessProvider value={caps}>
      <PageContainer>
        <PageHeader
          title={list.name}
          description={[list.description, list.segment && `Segmento: ${prospectSegmentLabel(list.segment)}`, list.ownerName && `Responsável: ${list.ownerName}`, list.campaignName && `Campanha: ${list.campaignName}`].filter(Boolean).join(" · ") || undefined}
          breadcrumbs={[{ label: "Marketing", href: "/marketing" }, { label: "Prospecção Ativa", href: "/marketing/prospeccao" }, { label: list.name }]}
        />

        {/* Números da lista desde a criação dela; os contatos que você não vê ficam de fora. */}
        <KpiStrip columns={6}>
          <StatCard label="Contatos da lista" value={formatNumber(dashboard.contacts)} icon={<Users />} hint={`${formatNumber(list.computed.pending)} ainda sem resposta`} href={`${base}#contatos`} compact />
          <StatCard label="Tentativas" value={formatNumber(dashboard.attempts)} icon={<PhoneCall />} hint={`Ligações e mensagens em ${plural(dashboard.reached, "contato")}`} compact />
          <StatCard
            label="Respostas"
            value={formatNumber(dashboard.responses)}
            icon={<MessageSquareReply />}
            tone="info"
            hint={dashboard.reached > 0 ? `${formatPercent(dashboard.responseRate)} dos ${formatNumber(dashboard.reached)} já tentados` : "Nenhum contato tentado ainda"}
            compact
          />
          <StatCard label="Leads gerados" value={formatNumber(dashboard.leads)} icon={<UserPlus />} tone="info" hint="Contatos passados ao Marketing como lead" compact />
          <StatCard label="Oportunidades" value={formatNumber(dashboard.opportunities)} icon={<Target />} tone="success" hint="Contatos que viraram oportunidade em Vendas" compact />
          <StatCard
            label="Conversão"
            value={formatPercent(dashboard.conversion)}
            icon={<TrendingUp />}
            tone="success"
            hint={dashboard.contacts > 0 ? `Leads + oportunidades ÷ ${plural(dashboard.contacts, "contato")}` : "Nenhum contato na lista ainda"}
            href={`${base}?status=convertido#contatos`}
            compact
          />
        </KpiStrip>

        <ProspectPlanningCard list={list} />

        {byOwner.length > 0 ? (
          <section className="mb-6">
            <SectionTitle title="Desempenho por responsável" />
            <Card className="overflow-hidden">
              <Table className="min-w-[560px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Responsável</TableHead>
                    <TableHead className="text-right">Contatos</TableHead>
                    <TableHead className="text-right">Tentativas</TableHead>
                    <TableHead className="text-right">Respostas</TableHead>
                    <TableHead className="text-right">Convertidos</TableHead>
                    <TableHead className="text-right">Conversão</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {byOwner.map((o) => (
                    <TableRow key={o.ownerId || "none"}>
                      <TableCell className="font-medium">{o.ownerName}</TableCell>
                      <TableCell className="text-right tabular-nums">{o.contacts}</TableCell>
                      <TableCell className="text-right tabular-nums">{o.attempts}</TableCell>
                      <TableCell className="text-right tabular-nums">{o.responses}</TableCell>
                      <TableCell className="text-right tabular-nums">{o.conversions}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatPercent(o.conversion)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </section>
        ) : null}

        <div id="contatos" className="scroll-mt-20">
          <SectionTitle title="Contatos" count={detail.prospects.length} />
        </div>
        <ProspectListDetailView key={`${list.id}:${initialStatus}`} detail={detail} options={options} autoImport={caps.prospect.import && sp.importar === "1"} initialStatus={initialStatus} />
      </PageContainer>
    </MarketingAccessProvider>
  );
}
