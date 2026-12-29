import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ClipboardList, Settings, Timer, TrendingUp, Users } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { listPontoCompanies } from "@/server/ponto/source";
import { formatNumber } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { UrlSearch } from "@/components/ui/url-nav";
import { CompaniesTable, SimulationNotice } from "@/components/ponto/ponto-views";

export const metadata: Metadata = { title: "Ponto eletrônico" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Ponto eletrônico (tela cs.ponto): tudo que a integração com o sistema de ponto traz, por empresa. Enquanto o
 * conector não existe, os dados são simulados (src/server/ponto/source.ts) e a tela avisa.
 */
export default async function PontoPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("cs.ponto");
  const sp = await searchParams;
  const q = (Array.isArray(sp.q) ? sp.q[0] : sp.q)?.trim() ?? "";
  const { rows, overview, status } = await listPontoCompanies();
  const needle = q.toLowerCase();
  const digits = q.replace(/\D/g, "");
  const filtered = q ? rows.filter((r) => r.name.toLowerCase().includes(needle) || (digits.length > 0 && r.cnpj.includes(digits))) : rows;

  return (
    <PageContainer>
      <PageHeader
        title="Ponto eletrônico"
        description={`Tudo que chega do sistema de ponto, por empresa · ${status.lastSyncLabel}`}
        breadcrumbs={[{ label: "Customer Success" }, { label: "Ponto eletrônico" }]}
        actions={
          can(user, "cs.ponto.configuracao.ver") ? (
            <Button asChild variant="outline" size="sm">
              <Link href="/cs/ponto/configuracao">
                <Settings /> Configuração da integração
              </Link>
            </Button>
          ) : undefined
        }
      />
      {status.mode === "simulacao" ? <SimulationNotice /> : null}

      <KpiStrip columns={5} className="mb-6">
        <StatCard label="Empresas com ponto" value={formatNumber(overview.companies)} icon={<Timer />} tone="info" hint={overview.withoutClient ? `${overview.withoutClient} sem cliente no INTEROS` : undefined} compact />
        <StatCard label="Colaboradores ativos" value={formatNumber(overview.activeEmployees)} icon={<Users />} tone="neutral" hint="soma de todas as empresas" compact />
        <StatCard label="No limite do plano" value={formatNumber(overview.nearLimit)} icon={<TrendingUp />} tone={overview.nearLimit ? "warning" : "neutral"} hint="oportunidade de plano maior" compact />
        <StatCard label="Com pouco uso (7 dias)" value={formatNumber(overview.lowUsage)} icon={<AlertTriangle />} tone={overview.lowUsage ? "danger" : "success"} hint="risco de cancelamento" compact />
        <StatCard label="Solicitações pendentes" value={formatNumber(overview.pendingRequests)} icon={<ClipboardList />} tone={overview.pendingRequests ? "warning" : "neutral"} hint="ajustes e abonos sem resposta" compact />
      </KpiStrip>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <UrlSearch value={q} label="Buscar empresa ou CNPJ" className="w-full sm:w-80" />
        <p className="text-xs text-muted">{`${filtered.length} de ${rows.length} empresas`}</p>
      </div>
      <CompaniesTable rows={filtered} />
    </PageContainer>
  );
}
