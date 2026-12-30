import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock, CircleDollarSign, Handshake, RefreshCw, TrendingDown } from "lucide-react";
import { requireScreen } from "@/server/auth/session";
import { csCapabilities, csLinks } from "@/server/cs/access";
import { listRenewals, type RenewalRow } from "@/server/cs/queries";
import { runDueSweeps } from "@/server/automations/lazy";
import { listReadjustmentIndexOptions } from "@/server/finance-registry/indices";
import { RENEWAL_STATUS_LABELS, RENEWAL_STATUS_VARIANT } from "@/server/cs/schemas";
import { formatCurrency, formatDate, formatNumber, formatRelative, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { SectionTitle } from "@/components/ui/section-title";
import { StatCard } from "@/components/ui/stat-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DaysLeftBadge, HealthIndicator, OwnerCell } from "@/components/cs/cs-bits";
import { CreateRenewalButton, RenewalActions } from "@/components/cs/renewal-actions";

export const metadata: Metadata = { title: "Renovações" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Recortes das listas abertos pelos cartões (?filtro= nas abertas, ?encerradas= nas encerradas). */
const OPEN_FILTERS = { "60d": "vencendo em até 60 dias (inclui as vencidas)", negociacao: "em negociação" } as const;
const CLOSED_FILTERS = { renovado: "renovadas", perdido: "perdidas" } as const;
type OpenFilter = keyof typeof OPEN_FILTERS;
type ClosedFilter = keyof typeof CLOSED_FILTERS;

/** Nome do cliente com link para a aba CS da ficha 360º (quando o usuário a vê). */
function ClientLink({ clientId, tradeName, show, className }: { clientId: string; tradeName: string; show: boolean; className: string }) {
  if (!show) return <span className="text-sm font-medium">{tradeName}</span>;
  return (
    <Link href={`/clientes/${clientId}?aba=cs`} className={className}>
      {tradeName}
    </Link>
  );
}

function StatusBadge({ status }: { status: RenewalRow["status"] }) {
  return (
    <Badge variant={RENEWAL_STATUS_VARIANT[status]} size="sm">
      {RENEWAL_STATUS_LABELS[status]}
    </Badge>
  );
}

/** Coluna Negociação: as notas da renovação ou, sem notas, a situação da janela de negociação. */
function negotiationText(r: RenewalRow): string {
  return r.notes ?? (r.windowOpen ? "Janela de negociação aberta" : "Janela ainda não aberta");
}

/**
 * Renovações: abertas (com ações), contratos vencendo sem renovação e encerradas nos últimos 90 dias. Tela
 * cs.renovacoes; as listas respeitam o escopo efetivo e cada ação (negociar, renovar, perder, criar) segue a
 * capacidade do usuário.
 */
export default async function RenewalsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("cs.renovacoes");
  const sp = await searchParams;
  const caps = csCapabilities(user);
  const links = csLinks(user);
  // Cria renovações da janela de 90 dias e emite renewal.due pela varredura central (padrão: 1x por dia).
  await runDueSweeps(["renovacoes"]);
  // ?responsavel= vem da Carteira (mesmo responsável dos cartões de lá); dentro do escopo da tela.
  const ownerParam = one(sp.responsavel);
  const [data, indices] = await Promise.all([listRenewals(user, { ownerId: ownerParam }), caps.renew ? listReadjustmentIndexOptions().then((all) => all.filter((i) => !i.archived)) : Promise.resolve([])]);
  const actionCaps = { negotiate: caps.negotiate, renew: caps.renew, lose: caps.loseRenewal, registerChurn: caps.churn && links.churn };
  const hasActions = actionCaps.negotiate || actionCaps.renew || actionCaps.lose;
  const { totals } = data;
  const filterParam = one(sp.filtro);
  const openFilter: OpenFilter | null = filterParam === "60d" || filterParam === "negociacao" ? filterParam : null;
  const closedParam = one(sp.encerradas);
  const closedFilter: ClosedFilter | null = closedParam === "renovado" || closedParam === "perdido" ? closedParam : null;
  const open = data.open.filter((r) => (openFilter === "60d" ? r.dueIn60 : openFilter === "negociacao" ? r.status === "em_negociacao" : true));
  const closed = closedFilter ? data.closed.filter((r) => r.status === closedFilter) : data.closed;
  // Links dos cartões: a lista exata, mantendo o responsável.
  const ownerQs = data.owner ? `responsavel=${encodeURIComponent(data.owner.id)}` : "";
  const hrefWith = (param?: string, anchor = "") => {
    const qs = [ownerQs, param].filter(Boolean).join("&");
    return `/cs/renovacoes${qs ? `?${qs}` : ""}${anchor}`;
  };
  const perMonth = (value: number) => `${formatCurrency(value)}/mês`;

  return (
    <PageContainer>
      <PageHeader
        title="Renovações"
        description="Contratos liberados vencendo nos próximos meses. A renovação é criada automaticamente 90 dias antes do vencimento."
        breadcrumbs={[{ label: "Customer Success", href: links.portfolio ? "/cs" : undefined }, { label: "Renovações" }]}
      />

      {data.owner ? (
        <p className="-mt-1 mb-3 text-sm text-muted">
          Renovações de {data.owner.name}.{" "}
          <Link href="/cs/renovacoes" className="font-medium text-foreground hover:text-brand hover:underline">
            Ver de todos os responsáveis
          </Link>
        </p>
      ) : null}
      {/* Rótulos curtos (o período vai na dica) para caberem nos cards estreitos de 5 por linha. Valores: mensalidade do contrato. */}
      <KpiStrip columns={5} className="mb-6">
        <StatCard label="Renovações abertas" value={formatNumber(totals.openCount)} icon={<RefreshCw />} tone="info" hint={`Aguardando ou em negociação · ${perMonth(totals.openMrr)}`} href={hrefWith(undefined, "#abertas")} compact />
        <StatCard
          label="Vencendo em 60 dias"
          value={formatNumber(totals.in60)}
          icon={<CalendarClock />}
          tone={totals.in60 > 0 ? "warning" : "success"}
          hint={totals.in60 > 0 ? `Inclui as vencidas · ${perMonth(totals.in60Mrr)}` : "Nenhuma vence nos próximos 60 dias"}
          href={hrefWith("filtro=60d", "#abertas")}
          compact
        />
        <StatCard
          label="Em negociação"
          value={formatNumber(totals.negotiating)}
          icon={<Handshake />}
          tone="info"
          hint={totals.negotiating > 0 ? `Negociação aberta com o cliente · ${perMonth(totals.negotiatingMrr)}` : "Nenhuma em negociação agora"}
          href={hrefWith("filtro=negociacao", "#abertas")}
          compact
        />
        <StatCard
          label="Receita mensal renovada"
          value={formatCurrency(totals.renewedMrr90)}
          count={plural(totals.renewedCount90, "renovação", "renovações")}
          icon={<CircleDollarSign />}
          tone="success"
          hint="Contratos renovados nos últimos 90 dias"
          href={hrefWith("encerradas=renovado", "#encerradas")}
          compact
        />
        <StatCard
          label="Receita mensal perdida"
          value={formatCurrency(totals.lostMrr90)}
          count={plural(totals.lostCount90, "renovação perdida", "renovações perdidas")}
          icon={<TrendingDown />}
          tone={totals.lostMrr90 > 0 ? "danger" : "success"}
          hint={totals.lostCount90 > 0 ? "Renovações perdidas nos últimos 90 dias" : "Nenhuma renovação perdida em 90 dias"}
          href={hrefWith("encerradas=perdido", "#encerradas")}
          compact
        />
      </KpiStrip>

      <section id="abertas" className="mb-8 scroll-mt-20">
        <SectionTitle
          title="Renovações abertas"
          count={open.length}
          description={
            openFilter ? (
              <>
                Só as {OPEN_FILTERS[openFilter]}.{" "}
                <Link href={hrefWith(undefined, "#abertas")} className="font-medium text-foreground hover:text-brand hover:underline">
                  Ver todas
                </Link>
              </>
            ) : undefined
          }
        />
        {open.length === 0 ? (
          <Card>
            <EmptyState icon={<RefreshCw />} title={openFilter ? `Nenhuma renovação ${OPEN_FILTERS[openFilter]}` : "Nenhuma renovação aberta"} description="Contratos entram aqui 90 dias antes do vencimento." />
          </Card>
        ) : (
          <>
            <Card className="hidden overflow-hidden md:block">
              {/*
               * Contrato na segunda linha do cliente e "restam" embaixo do vencimento; ações fixas à direita ("Renovar"
               * + menu). iPad em pé: cliente, MRR, vencimento, status e ações; iPad deitado: + risco; computador: +
               * responsável e negociação (antes disso, as notas da negociação aparecem embaixo do status).
               */}
              <Table stickyEnd={hasActions}>
                <TableHeader>
                  <TableRow>
                    <TableHead>Cliente</TableHead>
                    <TableHead className="text-right">MRR</TableHead>
                    <TableHead>Vencimento</TableHead>
                    <TableHead className="hidden lg:table-cell">Risco</TableHead>
                    <TableHead className="hidden xl:table-cell">Responsável</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden xl:table-cell">Negociação</TableHead>
                    {hasActions ? (
                      <TableHead sticky="end" className="text-right">
                        Ações
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {open.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="min-w-[9rem]">
                        <ClientLink clientId={r.clientId} tradeName={r.tradeName} show={links.client} className="font-medium hover:text-brand hover:underline" />
                        <div className="mt-0.5 whitespace-nowrap text-xs">
                          {links.contracts ? (
                            <Link href={`/financeiro/contratos?contrato=${r.contractId}`} className="text-muted hover:underline">
                              {r.contractNumber}
                            </Link>
                          ) : (
                            <span className="text-muted">{r.contractNumber}</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{formatCurrency(r.mrr)}</TableCell>
                      <TableCell>
                        <span className="block whitespace-nowrap">{formatDate(r.dueDate)}</span>
                        <span className="mt-1 block">
                          <DaysLeftBadge days={r.daysLeft} />
                        </span>
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        <HealthIndicator score={r.healthScore} level={r.healthLevel} showLabel className="whitespace-nowrap" />
                      </TableCell>
                      <TableCell className="hidden xl:table-cell">
                        <OwnerCell owner={r.owner} />
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={r.status} />
                        <p className="mt-1 max-w-[240px] text-xs text-muted xl:hidden">{negotiationText(r)}</p>
                      </TableCell>
                      <TableCell className="hidden min-w-[10rem] max-w-[240px] text-sm text-muted xl:table-cell">{negotiationText(r)}</TableCell>
                      {hasActions ? (
                        <TableCell sticky="end">
                          <RenewalActions compact renewalId={r.id} status={r.status} tradeName={r.tradeName} contractNumber={r.contractNumber} dueDate={r.dueDate} mrr={r.mrr} indices={indices} capabilities={actionCaps} />
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
            <ul className="flex flex-col gap-3 md:hidden">
              {open.map((r) => (
                <li key={r.id}>
                  <Card className="flex flex-col gap-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <ClientLink clientId={r.clientId} tradeName={r.tradeName} show={links.client} className="font-medium hover:underline" />
                      <StatusBadge status={r.status} />
                    </div>
                    <p className="text-sm text-muted">
                      <span className="whitespace-nowrap">{r.contractNumber}</span> · {formatCurrency(r.mrr)}/mês · vence {formatDate(r.dueDate)}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <DaysLeftBadge days={r.daysLeft} />
                      <HealthIndicator score={r.healthScore} level={r.healthLevel} showLabel />
                    </div>
                    {r.notes ? <p className="text-sm">{r.notes}</p> : null}
                    {hasActions ? <RenewalActions renewalId={r.id} status={r.status} tradeName={r.tradeName} contractNumber={r.contractNumber} dueDate={r.dueDate} mrr={r.mrr} indices={indices} capabilities={actionCaps} /> : null}
                  </Card>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <section>
          <SectionTitle title="Vencendo sem renovação" count={data.unscheduled.length} description="Contratos liberados que vencem nos próximos 120 dias e ainda não têm renovação." />
          <Card className="overflow-hidden">
            {data.unscheduled.length === 0 ? (
              <EmptyState size="sm" icon={<CalendarClock />} title="Nenhum contrato pendente" />
            ) : (
              <ul className="divide-y divide-border">
                {data.unscheduled.map((c) => (
                  <li key={c.contractId} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <ClientLink clientId={c.clientId} tradeName={c.tradeName} show={links.client} className="text-sm font-medium hover:underline" />
                      <p className="text-xs text-muted">
                        <span className="whitespace-nowrap">{c.contractNumber}</span> · {formatCurrency(c.mrr)}/mês · vence {formatDate(c.endDate)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <DaysLeftBadge days={c.daysLeft} />
                      {caps.createRenewal ? <CreateRenewalButton contractId={c.contractId} /> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
        <section id="encerradas" className="scroll-mt-20">
          <SectionTitle
            title="Encerradas nos últimos 90 dias"
            count={closed.length}
            description={
              closedFilter ? (
                <>
                  Só as {CLOSED_FILTERS[closedFilter]}.{" "}
                  <Link href={hrefWith(undefined, "#encerradas")} className="font-medium text-foreground hover:text-brand hover:underline">
                    Ver todas
                  </Link>
                </>
              ) : undefined
            }
          />
          <Card className="overflow-hidden">
            {closed.length === 0 ? (
              <EmptyState size="sm" icon={<RefreshCw />} title={closedFilter === "renovado" ? "Nenhum contrato renovado em 90 dias" : closedFilter === "perdido" ? "Nenhuma renovação perdida em 90 dias" : "Nenhuma renovação encerrada no período"} />
            ) : (
              <ul className="divide-y divide-border">
                {closed.map((r) => (
                  <li key={r.id} className="px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <ClientLink clientId={r.clientId} tradeName={r.tradeName} show={links.client} className="text-sm font-medium hover:underline" />
                      <StatusBadge status={r.status} />
                    </div>
                    <p className="text-xs text-muted">
                      <span className="whitespace-nowrap">{r.contractNumber}</span> · {formatCurrency(r.mrr)}/mês · {formatRelative(r.updatedAt)}
                    </p>
                    {r.result ? <p className="mt-0.5 text-sm">{r.result}</p> : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
      </div>
    </PageContainer>
  );
}
