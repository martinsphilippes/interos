import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AlertTriangle, Building2, Plus, Rocket, UserPlus, Wallet } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { clientScope } from "@/server/clients/access";
import { listClients, parseClientFilters } from "@/server/clients/queries";
import { formatCurrency, formatNumber, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { Button } from "@/components/ui/button";
import { UrlPagination } from "@/components/ui/url-nav";
import { ClientsFilters } from "@/components/clients/clients-filters";
import { ClientsTable } from "@/components/clients/clients-table";

export const metadata: Metadata = { title: "Clientes 360º" };

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

export default async function ClientesPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("operacao.clientes");
  const filters = parseClientFilters(await searchParams);
  // Escopo da tela (padrão: empresa para todos); o CEO/CTO pode restringir a meus/equipe/departamento.
  const scope = await clientScope(user);
  const { rows, total, page, pageSize, stats, facets } = await listClients(filters, scope);
  const canCreate = can(user, "operacao.clientes.criar");
  const filtered = Boolean(filters.q || filters.status || filters.stage || filters.ownerSalesId || filters.ownerCsId || filters.health || filters.segment || filters.city);
  // Os cartões contam a base inteira do escopo: os filtros da tabela não mudam os números de cima.
  const base = scope.kind === "empresa" ? "toda a base" : "toda a sua carteira";

  return (
    <PageContainer size="full">
      <PageHeader
        title="Clientes 360º"
        description={scope.kind === "empresa" ? "A base inteira da Intercert: jornada, saúde, receita e relacionamento de cada cliente em um só lugar." : "Os clientes da sua carteira: jornada, saúde, receita e relacionamento de cada cliente em um só lugar."}
        actions={
          canCreate ? (
            <Button asChild>
              <Link href="/clientes/novo">
                <Plus /> Novo cliente
              </Link>
            </Button>
          ) : undefined
        }
      />

      <KpiStrip columns={5} mobileColumns={2}>
        <StatCard label="Clientes ativos" value={formatNumber(stats.active)} icon={<Building2 />} tone="success" href="/clientes?status=ativo" hint={`De ${formatNumber(stats.total)} cadastrados · ${base}, sem filtros`} compact />
        <StatCard label="Em implantação" value={formatNumber(stats.implementing)} icon={<Rocket />} tone="info" href="/clientes?status=em_implantacao" hint={`Vendidos, implantação em curso · ${base}`} compact />
        <StatCard label="Prospects e leads" value={formatNumber(stats.pipeline)} icon={<UserPlus />} tone="neutral" href="/clientes?status=prospect,lead" hint={`Ainda não são clientes · ${base}`} compact />
        {/* Regra dos produtos (Client.mrr), não a do Financeiro (contratos): por isso não se chama "Receita mensal (MRR)". */}
        <StatCard
          label="Receita mensal (produtos)"
          value={formatCurrency(stats.mrr)}
          count={plural(stats.active, "cliente ativo", "clientes ativos")}
          icon={<Wallet />}
          tone="success"
          href="/clientes?status=ativo&ordenar=mrr"
          hint={`Mensalidades dos produtos ativos · ${base}`}
          compact
        />
        <StatCard
          label="Clientes em risco"
          value={formatNumber(stats.atRisk)}
          icon={<AlertTriangle />}
          tone={stats.atRisk > 0 ? "danger" : "success"}
          href="/clientes?saude=risco&status=ativo"
          hint={stats.atRisk > 0 ? `Ativos com saúde em risco · ${formatCurrency(stats.mrrAtRisk)}/mês` : "Nenhum cliente ativo com saúde em risco"}
          compact
        />
      </KpiStrip>

      <div className="flex flex-col gap-4">
        <Suspense fallback={null}>
          <ClientsFilters filters={filters} facets={facets} total={total} />
        </Suspense>
        <ClientsTable items={rows} filtered={filtered} />
        <UrlPagination page={page} pageSize={pageSize} total={total} className="" />
      </div>
    </PageContainer>
  );
}
