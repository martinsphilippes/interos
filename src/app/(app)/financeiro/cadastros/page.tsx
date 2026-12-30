import type { Metadata } from "next";
import Link from "next/link";
import { History, Landmark, Tags, Target, TrendingUp, TriangleAlert } from "lucide-react";
import { requireScreen } from "@/server/auth/session";
import { getRegistryWorkspace } from "@/server/finance-registry/queries";
import { plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { Timeline } from "@/components/timeline/timeline";
import { AccountsPanel } from "@/components/finance-registry/accounts-panel";
import { CentersPanel } from "@/components/finance-registry/centers-panel";
import { CategoriesPanel } from "@/components/finance-registry/categories-panel";
import { IndicesPanel } from "@/components/finance-registry/indices-panel";
import { ImportButton } from "@/components/finance-registry/import-button";
import { RegistryTabs } from "@/components/finance-registry/registry-tabs";

export const metadata: Metadata = { title: "Cadastros financeiros" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

/**
 * Financeiro › Cadastros financeiros (etapa CP/CR 1): contas financeiras, centros de custo e categorias de
 * receita/despesa com subcategoria (?aba=contas|centros|categorias; ?item=<id> filtra o histórico). Tela
 * financeiro.cadastros; cada aba é uma seção; cada botão pela sua chave (calculada no servidor; as actions revalidam).
 * Saldo sob "Visualizar valores". Histórico = eventos de auditoria ("de → para" e motivo).
 */
export default async function FinanceRegistryPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("financeiro.cadastros");
  const sp = await searchParams;
  const item = first(sp.item);
  const ws = await getRegistryWorkspace(user, { tab: first(sp.aba), item });
  const importButton = ws.importPlan && ws.can.import ? <ImportButton plan={ws.importPlan} /> : null;
  // ?filtro=sem-centro: a aba Categorias abre só com as que estão sem centro de custo (a lista do cartão).
  const onlyWithoutCenter = ws.tab === "categorias" && first(sp.filtro) === "sem-centro";
  const withoutCenter = ws.counts.withoutCenter;

  return (
    <PageContainer size="full" className="max-w-[1680px]">
      <PageHeader
        title="Cadastros financeiros"
        description="Contas financeiras, centros de custo, categorias (com subcategorias) e os índices de reajuste dos contratos"
        breadcrumbs={[{ label: "Financeiro", href: "/financeiro" }, { label: "Cadastros financeiros" }]}
        actions={(ws.tab === "centros" || ws.tab === "categorias") && importButton ? importButton : undefined}
      />

      {/* Quantidade real de cards (cada um depende de uma aba visível): o KpiStrip escolhe as colunas por ela. */}
      <KpiStrip
        columns={
          Math.max(
            2,
            Number(ws.visibleTabs.includes("contas")) + Number(ws.visibleTabs.includes("centros")) + 2 * Number(ws.visibleTabs.includes("categorias")) + Number(ws.visibleTabs.includes("indices")),
          ) as 2 | 3 | 4 | 5
        }
        mobileColumns={2}
      >
        {ws.visibleTabs.includes("contas") ? <StatCard label="Contas ativas" value={ws.counts.accounts} icon={<Landmark />} tone="info" hint="Contas financeiras não arquivadas" href="/financeiro/cadastros?aba=contas" compact /> : null}
        {ws.visibleTabs.includes("centros") ? <StatCard label="Centros ativos" value={ws.counts.centers} icon={<Target />} tone="secondary" hint="Centros de custo não arquivados" href="/financeiro/cadastros?aba=centros" compact /> : null}
        {ws.visibleTabs.includes("categorias") ? <StatCard label="Categorias ativas" value={ws.counts.categories} hint={`Só o nível 1 · mais ${plural(ws.counts.subcategories, "subcategoria")}`} icon={<Tags />} tone="brand" href="/financeiro/cadastros?aba=categorias" compact /> : null}
        {ws.visibleTabs.includes("categorias") ? (
          <StatCard
            label="Sem centro de custo"
            value={withoutCenter}
            icon={<TriangleAlert />}
            tone={withoutCenter ? "warning" : "success"}
            valueTone={withoutCenter > 0}
            hint={withoutCenter ? "Categorias ativas sem centro: aplique um" : "Todas as categorias têm centro"}
            href={withoutCenter ? "/financeiro/cadastros?aba=categorias&filtro=sem-centro" : "/financeiro/cadastros?aba=categorias"}
            className={onlyWithoutCenter ? "border-brand" : undefined}
            compact
          />
        ) : null}
        {ws.visibleTabs.includes("indices") ? <StatCard label="Índices de reajuste" value={ws.counts.indices} icon={<TrendingUp />} tone="info" hint="Índices ativos para reajustar contratos" href="/financeiro/cadastros?aba=indices" compact /> : null}
      </KpiStrip>

      <RegistryTabs current={ws.tab} visible={ws.visibleTabs} />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 2xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0">
          {ws.tab === "contas" ? <AccountsPanel rows={ws.accounts} can={{ values: ws.can.values, ...ws.can.accounts }} /> : null}
          {ws.tab === "centros" ? <CentersPanel rows={ws.centers} can={ws.can.centers} canImport={Boolean(importButton)} /> : null}
          {ws.tab === "categorias" ? <CategoriesPanel key={onlyWithoutCenter ? "sem-centro" : "todas"} rows={ws.categories} centers={ws.centers} withoutCenter={withoutCenter} onlyWithoutCenter={onlyWithoutCenter} can={ws.can.categories} canImport={Boolean(importButton)} /> : null}
          {ws.tab === "indices" ? <IndicesPanel rows={ws.indices} can={ws.can.indices} selected={item} /> : null}
        </div>
        <Card className="min-w-0 self-start" data-testid="registry-history">
          <CardHeader className="flex-row items-center justify-between gap-3">
            <CardTitle className="flex items-center gap-2">
              <History className="size-4" /> Histórico
            </CardTitle>
            {item ? (
              <Link href={`/financeiro/cadastros?aba=${ws.tab}`} className="text-sm text-brand-fg hover:underline">
                Ver tudo
              </Link>
            ) : null}
          </CardHeader>
          <CardContent className="pt-0">
            <Timeline events={ws.history} showFilters={false} pageSize={10} emptyTitle="Sem alterações registradas" emptyDescription="Cadastros, alterações, arquivamentos e mesclagens aparecem aqui com o valor anterior e o novo." />
          </CardContent>
        </Card>
      </div>
    </PageContainer>
  );
}
