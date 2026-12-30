import type { Metadata } from "next";
import { CircleDollarSign, TrendingDown, TrendingUp, UserMinus, UserPlus } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { resolveDataScope } from "@/server/auth/scope";
import { getRecurrenceMetrics } from "@/server/finance/queries";
import { canSeeFinanceValues } from "@/server/finance/access";
import { formatCompetence, formatCurrency, formatDate, formatDateKey, formatNumber, formatPercent, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MrrHistoryChart } from "@/components/finance/finance-charts";
import { money, RESTRICTED_HINT, RESTRICTED_LABEL } from "@/components/finance/values";
import { ScreenLink } from "@/components/auth/access-provider";

export const metadata: Metadata = { title: "Recorrência" };

const signed = (v: number | null) => (v === null ? "—" : `${v >= 0 ? "+" : ""}${formatPercent(v)}`);

function renewalBadge(daysLeft: number) {
  if (daysLeft < 0) return <Badge variant="danger" size="sm">Vencido há {plural(-daysLeft, "dia")}</Badge>;
  if (daysLeft <= 30) return <Badge variant="danger" size="sm">{plural(daysLeft, "dia")}</Badge>;
  if (daysLeft <= 90) return <Badge variant="warning" size="sm">{plural(daysLeft, "dia")}</Badge>;
  return <Badge variant="muted" size="sm">{plural(daysLeft, "dia")}</Badge>;
}

/** Último dia do mês anterior a `month` (AAAA-MM), "dd/MM": a base do crescimento. */
function previousMonthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return formatDateKey(new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10), "dd/MM");
}

/**
 * Recorrência: receita mensal (MRR) de hoje e por produto, receita nova e perdida no mês, crescimento e contratos a renovar.
 * Acesso (catálogo): tela financeiro.recorrencia; seções Indicadores e histórico de MRR / MRR por produto / Contratos
 * por vencimento (seção negada não é renderizada); escopo pelos donos do contrato; valores sob financeiro.valores.ver.
 */
export default async function RecurrencePage() {
  const user = await requireScreen("financeiro.recorrencia");
  const hidden = !canSeeFinanceValues(user);
  const show = {
    mrr: can(user, "financeiro.recorrencia.mrr.ver"),
    byProduct: can(user, "financeiro.recorrencia.por-produto.ver"),
    renewals: can(user, "financeiro.recorrencia.vencimentos.ver"),
  };
  const m = await getRecurrenceMetrics({ scope: await resolveDataScope(user, "financeiro.recorrencia"), hideValues: hidden });
  const maxProduct = Math.max(1, ...m.byProduct.map((p) => p.mrr));
  const month = m.history[m.history.length - 1]?.month;
  const growthTone = hidden || m.growthMonth === null ? "neutral" : m.targetGrowth !== null && m.growthMonth >= m.targetGrowth ? "success" : m.growthMonth >= 0 ? "warning" : "danger";
  // Cartões (padrão dos painéis): receita mensal em português, o mês no rótulo, valor e quantidade, e o clique abre a lista
  // que soma o número (quando há uma e o perfil abre a tela). A receita mensal abre os contratos liberados em vigência
  // (?status=vigentes, sem os de vigência terminada); a perdida não tem link: o Churn do CS é de todo o período e de
  // outro escopo, não soma o número do cartão.
  const monthName = month ? formatDateKey(`${month}-01`, "MMMM") : "o mês";
  const base = month ? previousMonthEnd(month) : "o fim do mês anterior";
  const contractsLink = can(user, "financeiro.contratos.ver");
  const goal = m.targetGrowth !== null ? ` · meta +${formatPercent(m.targetGrowth)} ao mês` : "";

  return (
    <PageContainer>
      <PageHeader title="Recorrência" description={`Receita mensal (MRR) dos contratos ativos${month ? ` · ${formatCompetence(month)}` : ""}`} breadcrumbs={[{ label: "Financeiro", href: "/financeiro" }, { label: "Recorrência" }]} />

      {show.mrr ? (
        <KpiStrip columns={5} className="mb-6">
          <StatCard
            label="Receita mensal"
            value={money(m.mrr, hidden)}
            count={plural(m.activeContracts, "contrato ativo", "contratos ativos")}
            icon={<CircleDollarSign />}
            tone="success"
            hint={hidden ? "MRR: mensalidades dos contratos ativos hoje" : `MRR dos ativos hoje · receita anual ${formatCurrency(m.mrr * 12, true)}`}
            href={contractsLink ? "/financeiro/contratos?status=vigentes" : undefined}
            compact
          />
          <StatCard
            label={`Receita nova em ${monthName}`}
            value={money(m.newMrrMonth, hidden)}
            count={plural(m.newContractsMonth, "contrato")}
            icon={<UserPlus />}
            tone="info"
            hint={m.newCancelledMonth > 0 ? `Liberados no mês; ${plural(m.newCancelledMonth, "já cancelado", "já cancelados")} fora da lista` : "Mensalidades dos contratos liberados no mês"}
            href={contractsLink ? "/financeiro/contratos?status=liberados_mes" : undefined}
            compact
          />
          <StatCard
            label={`Receita perdida em ${monthName}`}
            value={money(m.lostMrrMonth, hidden)}
            count={plural(m.churnCountMonth, "cancelamento")}
            icon={<UserMinus />}
            tone={m.churnCountMonth > 0 ? "danger" : "success"}
            hint={m.churnCountMonth > 0 ? "Mensalidades dos cancelamentos registrados no mês" : "Nenhum cancelamento no mês"}
            compact
          />
          <StatCard
            label={`Saldo de ${monthName} (novas − perdidas)`}
            value={money(m.netNewMrr, hidden)}
            icon={m.netNewMrr >= 0 ? <TrendingUp /> : <TrendingDown />}
            tone={hidden ? "neutral" : m.netNewMrr >= 0 ? "success" : "danger"}
            hint="Receita nova menos a perdida no mês"
            compact
          />
          <StatCard
            label={`Crescimento em ${monthName}`}
            value={hidden ? RESTRICTED_LABEL : signed(m.growthMonth)}
            icon={<TrendingUp />}
            tone={growthTone}
            hint={!hidden && m.growthMonth === null ? `Sem base: não havia receita mensal em ${base}` : `Receita mensal de hoje vs. ${base}${goal}`}
            compact
          />
        </KpiStrip>
      ) : null}

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        {show.mrr ? (
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Receita mensal (MRR) — últimos 8 meses</CardTitle>
              <CardDescription>Contratos liberados até o fim de cada mês, sem os cancelados e os de vigência terminada. O mês atual é a receita de hoje, a do cartão.</CardDescription>
            </CardHeader>
            <CardContent className="pt-0">
              {hidden ? <EmptyState size="sm" icon={<CircleDollarSign />} title="Valores restritos" description={RESTRICTED_HINT} /> : <MrrHistoryChart data={m.history} />}
            </CardContent>
          </Card>
        ) : null}
        {show.byProduct ? (
          <Card>
            <CardHeader>
              <CardTitle>Receita mensal por produto</CardTitle>
              <CardDescription>Contratos liberados, com desconto aplicado.</CardDescription>
            </CardHeader>
            <CardContent className="pt-0">
              {m.byProduct.length === 0 ? (
                <EmptyState size="sm" title="Sem MRR" description="Nenhum contrato liberado com mensalidade." />
              ) : (
                <ul className="flex flex-col gap-3">
                  {m.byProduct.map((p) => (
                    <li key={p.productId}>
                      <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                        <span className="truncate">{p.name}</span>
                        <span className="shrink-0 tabular-nums text-muted">
                          <span className="font-semibold text-foreground">{money(p.mrr, hidden)}</span> · {p.contracts}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-surface-hover" aria-hidden>
                        <div className="h-full rounded-full bg-secondary" style={{ width: `${(p.mrr / maxProduct) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>

      {show.renewals ? (
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle>Contratos por vencimento</CardTitle>
            <CardDescription>Fim da vigência dos contratos liberados, para planejar a renovação ({formatNumber(m.renewals.filter((r) => r.daysLeft <= 90).length)} nos próximos 90 dias ou vencidos).</CardDescription>
          </CardHeader>
          <CardContent className="px-0 pb-0 pt-0">
            {m.renewals.length === 0 ? (
              <EmptyState size="sm" title="Nenhum contrato com vigência definida" />
            ) : (
              // Colunas pela largura do cartão (container query): cliente e prazo sempre; mensalidade, contrato e fim da
              // vigência ganham coluna quando cabem (antes disso, embaixo do cliente e do prazo). O cliente ocupa o
              // espaço que sobra (w-full + max-w-0), então a tabela cabe no celular sem rolar.
              <Table wrapperClassName="@container" className="min-w-[320px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Cliente</TableHead>
                    <TableHead className="hidden @xl:table-cell">Contrato</TableHead>
                    <TableHead className="hidden text-right @md:table-cell">Mensal</TableHead>
                    <TableHead className="hidden @lg:table-cell">Fim da vigência</TableHead>
                    <TableHead>Prazo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {m.renewals.map((r) => (
                    <TableRow key={r.contractId}>
                      <TableCell className="w-full max-w-0 font-medium">
                        <span className="line-clamp-2 break-words">
                          <ScreenLink href={`/clientes/${r.clientId}?aba=cs`} className="hover:text-brand" fallback={r.clientName}>
                            {r.clientName}
                          </ScreenLink>
                        </span>
                        <span className="block truncate text-xs font-normal text-muted @xl:hidden">
                          <ScreenLink href={`/financeiro/contratos/${r.contractId}`} className="text-muted hover:text-brand" fallback={<span className="text-muted">{r.number}</span>}>
                            {r.number}
                          </ScreenLink>
                        </span>
                        {!hidden ? <span className="block truncate text-xs font-normal tabular-nums text-muted @md:hidden">{money(r.monthlyTotal, hidden)}/mês</span> : null}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap @xl:table-cell">
                        <ScreenLink href={`/financeiro/contratos/${r.contractId}`} className="text-muted hover:text-brand" fallback={<span className="text-muted">{r.number}</span>}>
                          {r.number}
                        </ScreenLink>
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-right tabular-nums @md:table-cell">{money(r.monthlyTotal, hidden)}</TableCell>
                      <TableCell className="hidden whitespace-nowrap text-muted @lg:table-cell">{formatDate(r.endDate)}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {renewalBadge(r.daysLeft)}
                        <span className="block pt-1 text-xs text-muted @lg:hidden">{formatDate(r.endDate)}</span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : null}
    </PageContainer>
  );
}
