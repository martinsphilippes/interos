import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ClipboardList, Settings, Timer, TrendingUp, Users } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { listPontoCompanies } from "@/server/ponto/source";
import { LOW_USAGE_THRESHOLD, NEAR_LIMIT_THRESHOLD } from "@/domain/ponto/types";
import { formatNumber, formatPercent, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { UrlSearch } from "@/components/ui/url-nav";
import { CompaniesTable, SimulationNotice } from "@/components/ponto/ponto-views";

export const metadata: Metadata = { title: "Ponto eletrônico" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Recortes da tabela abertos pelos cartões (?filtro=): o clique abre a lista exata. */
const FILTERS = {
  limite: "no limite do plano",
  pouco_uso: "com pouco uso nos últimos 7 dias",
  pendentes: "com solicitações pendentes",
} as const;
type Filter = keyof typeof FILTERS;

/**
 * Ponto eletrônico (tela cs.ponto): tudo que a integração com o sistema de ponto traz, por empresa. Enquanto o
 * conector não existe, os dados são simulados (src/server/ponto/source.ts) e a tela avisa.
 */
export default async function PontoPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("cs.ponto");
  const sp = await searchParams;
  const q = (Array.isArray(sp.q) ? sp.q[0] : sp.q)?.trim() ?? "";
  const filterParam = Array.isArray(sp.filtro) ? sp.filtro[0] : sp.filtro;
  // Object.hasOwn: "toString" ou "constructor" na URL não passam como filtro (o `in` olha o protótipo).
  const filter: Filter | null = filterParam && Object.hasOwn(FILTERS, filterParam) ? (filterParam as Filter) : null;
  const { rows, overview, status } = await listPontoCompanies();
  const needle = q.toLowerCase();
  const digits = q.replace(/\D/g, "");
  const searched = q ? rows.filter((r) => r.name.toLowerCase().includes(needle) || (digits.length > 0 && r.cnpj.includes(digits))) : rows;
  const filtered = searched.filter((r) => {
    if (filter === "limite") return r.nearLimit;
    if (filter === "pouco_uso") return r.lowUsage;
    if (filter === "pendentes") return r.pendingRequests > 0;
    return true;
  });
  const withPending = rows.filter((r) => r.pendingRequests > 0).length;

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

      {/* Estado de agora, de todas as empresas (a busca muda só a tabela); cada cartão abre a tabela no recorte dele. */}
      <KpiStrip columns={5} className="mb-6">
        <StatCard
          label="Empresas com ponto"
          value={formatNumber(overview.companies)}
          icon={<Timer />}
          tone="info"
          hint={overview.withoutClient ? `${formatNumber(overview.withoutClient)} sem cliente no INTEROS` : "Todas ligadas a um cliente pelo CNPJ"}
          href="/cs/ponto"
          compact
        />
        <StatCard label="Colaboradores ativos" value={formatNumber(overview.activeEmployees)} icon={<Users />} tone="neutral" hint="Soma de todas as empresas, sem os desligados" compact />
        <StatCard
          label="No limite do plano"
          value={formatNumber(overview.nearLimit)}
          icon={<TrendingUp />}
          tone={overview.nearLimit ? "warning" : "success"}
          hint={overview.nearLimit ? `${formatPercent(NEAR_LIMIT_THRESHOLD)} ou mais do limite em uso: plano maior` : "Nenhuma empresa perto do limite"}
          href="/cs/ponto?filtro=limite"
          compact
        />
        <StatCard
          label="Com pouco uso (7 dias)"
          value={formatNumber(overview.lowUsage)}
          icon={<AlertTriangle />}
          tone={overview.lowUsage ? "danger" : "success"}
          hint={overview.lowUsage ? `Menos de ${formatPercent(LOW_USAGE_THRESHOLD)} bateu ponto: risco de cancelar` : "Todas com uso normal na semana"}
          href="/cs/ponto?filtro=pouco_uso"
          compact
        />
        <StatCard
          label="Solicitações pendentes"
          value={formatNumber(overview.pendingRequests)}
          icon={<ClipboardList />}
          tone={overview.pendingRequests ? "warning" : "success"}
          hint={overview.pendingRequests ? `Ajustes e abonos sem resposta, em ${plural(withPending, "empresa")}` : "Nenhum ajuste ou abono esperando"}
          href="/cs/ponto?filtro=pendentes"
          compact
        />
      </KpiStrip>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <UrlSearch value={q} label="Buscar empresa ou CNPJ" className="w-full sm:w-80" />
        <p className="text-xs text-muted">
          {filter ? (
            <>
              {`Só as empresas ${FILTERS[filter]} · `}
              <Link href={q ? `/cs/ponto?q=${encodeURIComponent(q)}` : "/cs/ponto"} className="font-medium text-foreground hover:text-brand hover:underline">
                ver todas
              </Link>
              {` · ${filtered.length} de ${rows.length} empresas`}
            </>
          ) : (
            `${filtered.length} de ${rows.length} empresas`
          )}
        </p>
      </div>
      <CompaniesTable rows={filtered} />
    </PageContainer>
  );
}
