import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, CircleDollarSign, HeartPulse, Plus, Receipt, Route, UserMinus } from "lucide-react";
import { requireScreen } from "@/server/auth/session";
import { csCapabilities, csLinks } from "@/server/cs/access";
import { listRisks, type RiskRow } from "@/server/cs/queries";
import type { CsCapabilities, CsLinks } from "@/components/cs/access-model";
import { formatCurrency, formatNumber, formatRelative, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { UrlPagination, UrlSearch } from "@/components/ui/url-nav";
import { CheckpointDialog } from "@/components/cs/checkpoint-dialog";
import { HealthIndicator, LevelBadge, OwnerCell, decimalComma } from "@/components/cs/cs-bits";
import { EscalateDialog } from "@/components/cs/escalate-dialog";
import { ScopeSelect } from "@/components/cs/scope-select";

export const metadata: Metadata = { title: "Riscos" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function RiskCard({ r, caps, links }: { r: RiskRow; caps: CsCapabilities; links: CsLinks }) {
  return (
    <Card className={cn("flex flex-col gap-3 p-4", r.healthLevel === "risco" && "border-danger/40")}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {links.client ? (
              <Link href={`/clientes/${r.clientId}?aba=cs`} className="font-semibold hover:text-brand hover:underline">
                {r.tradeName}
              </Link>
            ) : (
              <span className="font-semibold">{r.tradeName}</span>
            )}
            <LevelBadge level={r.healthLevel} />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            {links.health ? (
              <Link href={`/cs/saude?cliente=${r.clientId}`} className="hover:underline">
                <HealthIndicator score={r.healthScore} level={r.healthLevel} />
              </Link>
            ) : (
              <HealthIndicator score={r.healthScore} level={r.healthLevel} />
            )}
            <span className="tabular-nums">{formatCurrency(r.mrr)}/mês</span>
            <OwnerCell owner={r.owner} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1 sm:justify-end">
          {!r.activePlanId && caps.createPlan && links.plans ? (
            <Button asChild size="sm" variant="outline" className="min-h-[44px] md:min-h-0">
              <Link href={`/cs/planos?novo=1&cliente=${r.clientId}`}>
                <Plus /> Criar plano
              </Link>
            </Button>
          ) : null}
          {caps.checkpoint ? <CheckpointDialog clientId={r.clientId} clientName={r.tradeName} adoptionPct={r.adoptionPct} /> : null}
          {caps.escalate ? <EscalateDialog clientId={r.clientId} clientName={r.tradeName} reasons={r.riskReasons} /> : null}
        </div>
      </div>
      {r.riskReasons.length > 0 ? (
        <ul className="flex flex-col gap-1 text-sm">
          {r.riskReasons.map((reason) => (
            <li key={reason} className="flex items-start gap-2">
              <AlertTriangle className={cn("mt-0.5 size-3.5 shrink-0", r.healthLevel === "risco" ? "text-danger" : "text-warning")} aria-hidden />
              <span className="min-w-0 break-words">{decimalComma(reason)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Sem motivos registrados na conta de CS. Recalcule a saúde ou registre um checkpoint.</p>
      )}
      <dl className="grid grid-cols-2 gap-3 border-t border-border pt-3 text-sm md:grid-cols-4">
        <div>
          <dt className="label-caps">Chamados abertos</dt>
          <dd className={cn("tabular-nums", r.openTickets > 0 && "font-medium")}>{r.openTickets}</dd>
        </div>
        <div>
          <dt className="label-caps">Financeiro vencido</dt>
          <dd className={cn("tabular-nums", r.overdueAmount > 0 ? "font-medium text-danger-fg" : "text-success-fg")}>{r.overdueAmount > 0 ? formatCurrency(r.overdueAmount) : "Em dia"}</dd>
        </div>
        <div>
          <dt className="label-caps">Plano ativo</dt>
          <dd>
            {r.activePlanId && links.plans ? (
              <Link href={`/cs/planos?plano=${r.activePlanId}`} className="text-secondary hover:underline" title={r.activePlanObjective}>
                Sim · ver plano
              </Link>
            ) : r.activePlanId ? (
              <span title={r.activePlanObjective}>Sim</span>
            ) : (
              <span className="text-danger-fg">Não</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="label-caps">Última interação</dt>
          <dd>{r.lastInteractionAt ? formatRelative(r.lastInteractionAt) : "—"}</dd>
        </div>
      </dl>
    </Card>
  );
}

/**
 * Riscos: clientes em risco/atenção com motivos, MRR em risco e ações de retenção. Tela cs.riscos; a lista
 * respeita o escopo efetivo e as ações (plano, checkpoint, escalação) seguem as capacidades do usuário.
 */
export default async function RisksPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("cs.riscos");
  const caps = csCapabilities(user);
  const links = csLinks(user);
  const data = await listRisks(user, await searchParams);
  const { totals, filters } = data;
  // Links dos cartões: a lista exata, mantendo o responsável (Carteira filtrada pela saúde; esta lista pelos recortes).
  const owner = encodeURIComponent(data.scope.param);
  const portfolioHref = (level: "risco" | "atencao") => (links.portfolio ? `/cs?responsavel=${owner}&saude=${level}` : undefined);
  const cut = filters.withoutPlan ? "sem plano de sucesso ativo" : filters.overdue ? "com cobrança vencida" : null;

  return (
    <PageContainer>
      <PageHeader
        title="Riscos"
        description="Clientes em risco ou atenção pelo health score, com os motivos e as ações de retenção."
        breadcrumbs={[{ label: "Customer Success", href: links.portfolio ? "/cs" : undefined }, { label: "Riscos" }]}
        actions={
          <>
            <ScopeSelect owners={data.owners} value={data.scope.param} restricted={data.scope.restricted} />
            {links.churn ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/cs/churn">
                  <UserMinus /> Churn
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <p className="-mt-1 mb-3 text-xs text-muted">Números dos clientes em risco ou atenção da carteira selecionada, agora. A busca muda só a lista.</p>
      <KpiStrip columns={4} className="mb-6">
        {/* Regra dos produtos (Client.mrr), a mesma da Carteira e do churn. */}
        <StatCard
          label="Receita mensal em risco"
          value={formatCurrency(totals.mrrRisk)}
          count={plural(totals.risk, "cliente em risco", "clientes em risco")}
          icon={<CircleDollarSign />}
          tone={totals.risk > 0 ? "danger" : "success"}
          hint={totals.risk > 0 ? "Produtos ativos dos clientes com saúde em risco" : "Nenhum cliente com saúde em risco"}
          href={portfolioHref("risco")}
          compact
        />
        <StatCard
          label="Receita mensal em atenção"
          value={formatCurrency(totals.mrrAttention)}
          count={plural(totals.attention, "cliente em atenção", "clientes em atenção")}
          icon={<HeartPulse />}
          tone={totals.attention > 0 ? "warning" : "success"}
          hint={totals.attention > 0 ? "Produtos ativos dos clientes com saúde em atenção" : "Nenhum cliente com saúde em atenção"}
          href={portfolioHref("atencao")}
          compact
        />
        <StatCard
          label="Sem plano ativo"
          value={formatNumber(totals.withoutPlan)}
          icon={<Route />}
          tone={totals.withoutPlan > 0 ? "warning" : "success"}
          hint={totals.withoutPlan > 0 ? "Em risco ou atenção, sem plano de sucesso" : "Todos com plano de sucesso ativo"}
          href={`/cs/riscos?responsavel=${owner}&sem_plano=1`}
          compact
        />
        <StatCard
          label="Financeiro vencido"
          value={formatCurrency(totals.overdueAmount)}
          count={plural(totals.overdueClients, "cliente")}
          icon={<Receipt />}
          tone={totals.overdueAmount > 0 ? "danger" : "success"}
          hint={totals.overdueAmount > 0 ? "Cobranças vencidas dos clientes em risco ou atenção" : "Nenhuma cobrança vencida nesses clientes"}
          href={`/cs/riscos?responsavel=${owner}&vencido=1`}
          compact
        />
      </KpiStrip>

      {cut ? (
        <p className="mb-3 text-sm text-muted">
          Mostrando só os clientes {cut}.{" "}
          <Link href={`/cs/riscos?responsavel=${owner}`} className="font-medium text-foreground hover:text-brand hover:underline">
            Ver todos
          </Link>
        </p>
      ) : null}
      {totals.risk + totals.attention > 0 ? <UrlSearch value={filters.q ?? ""} label="Buscar cliente" className="mb-4 md:w-72" /> : null}
      {data.rows.length === 0 ? (
        <Card>
          {filters.q || cut ? (
            <EmptyState icon={<HeartPulse />} title="Nenhum cliente encontrado" description={cut ? `Nenhum cliente em risco ou atenção ${cut}${filters.q ? " com esse nome" : ""}.` : "Confira o nome: a busca procura só entre os clientes em risco ou atenção."} />
          ) : (
            <EmptyState icon={<HeartPulse />} title="Nenhum cliente em risco ou atenção" description="A carteira selecionada está saudável." />
          )}
        </Card>
      ) : (
        <div className="flex flex-col gap-8">
          {[
            { title: "Em risco", total: data.found.risk, rows: data.rows.filter((r) => r.healthLevel === "risco") },
            { title: "Em atenção", total: data.found.attention, rows: data.rows.filter((r) => r.healthLevel === "atencao") },
          ]
            .filter((g) => g.rows.length > 0)
            .map((g) => (
              <section key={g.title}>
                <h2 className="mb-3 flex items-center gap-2 text-base font-semibold">
                  {g.title}
                  <span className="rounded-full bg-surface-hover px-2 py-0.5 text-xs font-medium tabular-nums text-muted">{formatNumber(g.total)}</span>
                </h2>
                <ul className="grid gap-3 xl:grid-cols-2">
                  {g.rows.map((r) => (
                    <li key={r.clientId}>
                      <RiskCard r={r} caps={caps} links={links} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
        </div>
      )}
      <UrlPagination page={data.page} pageSize={data.pageSize} total={data.total} />
    </PageContainer>
  );
}
