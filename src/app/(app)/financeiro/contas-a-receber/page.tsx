import type { Metadata } from "next";
import { after } from "next/server";
import { AlertTriangle, CalendarClock, CalendarDays, CheckCircle2, UserX, Wallet } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { resolveDataScope } from "@/server/auth/scope";
import { BANK_BUDGET_MS, BANK_SWEEPS, runDueSweeps } from "@/server/automations/lazy";
import { getReceivablesAging } from "@/server/finance/queries";
import { financeCapabilities } from "@/server/finance/access";
import { stripBoleto } from "@/server/finance/redact";
import { formatDateKey, plural } from "@/lib/format";
import { getEmissionLeadDays } from "@/server/finance/bank-emission";
import { billingProviderConnected } from "@/server/integrations/billing-provider";
import { shortMonth } from "@/components/finance/billings-overview";
import { PageContainer } from "@/components/layout/page-container";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { BillingActions, BoletoBadge } from "@/components/finance/billing-actions";
import { ReceivedBilledChart } from "@/components/finance/finance-charts";
import { ReceivablesByClient } from "@/components/finance/receivables-by-client";
import { toReceivableClientRows } from "@/components/finance/receivables-model";
import { FinanceAccessProvider } from "@/components/finance/finance-access";
import { money, RESTRICTED_HINT } from "@/components/finance/values";
import { hasBillingActions } from "@/components/finance/access-model";
import { ScreenLink } from "@/components/auth/access-provider";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Contas a Receber" };

/** As varreduras do banco rodam depois da resposta (after), dentro deste prazo (ver `BANK_BUDGET_MS`). */
export const maxDuration = 300;

/**
 * Contas a receber: aging por faixa, por cliente (com busca, em ReceivablesByClient), inadimplentes e faturado x recebido.
 * Acesso (catálogo): tela financeiro.contas-a-receber; seções Aging e totais / Faturado × recebido / Inadimplentes /
 * Por cliente (seção negada não é renderizada nem enviada); escopo pelos donos do contrato; valores sob
 * financeiro.valores.ver ("Restrito"); ações de cobrança pelas chaves financeiro.cobrancas.*.
 */
export default async function ReceivablesPage() {
  const user = await requireScreen("financeiro.contas-a-receber");
  const caps = financeCapabilities(user);
  const hidden = !caps.values;
  const show = {
    aging: can(user, "financeiro.contas-a-receber.aging.ver"),
    flow: can(user, "financeiro.contas-a-receber.faturado-recebido.ver"),
    delinquents: can(user, "financeiro.contas-a-receber.inadimplentes.ver"),
    byClient: can(user, "financeiro.contas-a-receber.por-cliente.ver"),
  };
  // Varreduras preguiçosas do Financeiro, só as vencidas pela frequência e depois da resposta: a tela não espera o banco.
  after(() => runDueSweeps([...BANK_SWEEPS, "regua_cobranca"], { budgetMs: BANK_BUDGET_MS }));
  const leadDays = billingProviderConnected() ? await getEmissionLeadDays() : null;
  const aging = await getReceivablesAging({ scope: await resolveDataScope(user, "financeiro.contas-a-receber"), hideValues: hidden, leadDays });
  const p = aging.panorama;
  const until = formatDateKey(p.until, "dd/MM");
  const billingsLink = (query: string) => (caps.billings.view ? `/financeiro/cobrancas${query}` : undefined);
  const range = p.scheduled.firstMonth && p.scheduled.lastMonth ? (p.scheduled.firstMonth === p.scheduled.lastMonth ? shortMonth(p.scheduled.firstMonth) : `${shortMonth(p.scheduled.firstMonth)} a ${shortMonth(p.scheduled.lastMonth)}`) : null;
  const canOperate = hasBillingActions(caps);
  const oldest = (c: (typeof aging.delinquents)[number]) => (c.oldestOverdue && !caps.billings.boletoView ? stripBoleto(c.oldestOverdue) : c.oldestOverdue);
  const max = Math.max(1, ...aging.buckets.map((b) => b.amount));

  return (
    <FinanceAccessProvider value={caps}>
      <PageContainer>
        <PageHeader title="Contas a Receber" description="Cobranças em aberto e vencidas, por faixa de vencimento e por cliente." breadcrumbs={[{ label: "Financeiro", href: "/financeiro" }, { label: "Contas a Receber" }]} />

        {show.aging ? (
          <KpiStrip columns={4} className="mb-6">
            {/* Novo padrão dos painéis: os mesmos números do topo da Cobranças (Vencido · Vence até · Programado), da
                empresa toda no escopo de quem lê, cada um com a quantidade; o clique abre a aba que soma o mesmo valor. */}
            <StatCard
              label="Vencido"
              value={money(p.overdue.amount, hidden)}
              count={p.overdue.count > 0 ? plural(p.overdue.count, "cobrança") : "nenhuma cobrança"}
              icon={p.overdue.count > 0 ? <AlertTriangle /> : <CheckCircle2 />}
              tone={hidden ? "neutral" : p.overdue.count > 0 ? "danger" : "success"}
              hint={hidden ? RESTRICTED_HINT : p.overdue.count > 0 ? "Passou do vencimento e não foi pago" : "Tudo em dia"}
              href={billingsLink("?aba=vencidas")}
              compact
            />
            <StatCard label={`Vence até ${until}`} value={money(p.dueSoon.amount, hidden)} count={plural(p.dueSoon.count, "cobrança")} icon={<CalendarDays />} tone="info" hint="Em aberto, nos próximos 30 dias" href={billingsLink("")} compact />
            <StatCard
              label="Programado"
              value={money(p.scheduled.amount, hidden)}
              count={plural(p.scheduled.count, "cobrança")}
              icon={<CalendarClock />}
              tone="info"
              hint={[range ? `Vence de ${range}` : `Vence após ${until}`, leadDays !== null ? `boleto ${plural(leadDays, "dia")} antes` : null].filter(Boolean).join(" · ")}
              href={billingsLink("?aba=programadas")}
              compact
            />
            <StatCard
              label="Inadimplentes"
              value={plural(aging.delinquents.length, "cliente")}
              icon={<UserX />}
              tone={aging.delinquents.length > 0 ? "danger" : "success"}
              hint={aging.delinquents.length > 0 ? "Com alguma cobrança vencida" : "Nenhum cliente com cobrança vencida"}
              href={show.delinquents && aging.delinquents.length > 0 ? "#inadimplentes" : undefined}
              compact
            />
          </KpiStrip>
        ) : null}

        <div className="mb-6 grid gap-4 lg:grid-cols-2">
          {show.aging ? (
            <Card>
              <CardHeader>
                <CardTitle>Aging</CardTitle>
                <CardDescription>Valor em aberto por faixa de dias até (ou desde) o vencimento.</CardDescription>
              </CardHeader>
              <CardContent className="pt-0">
                <ul className="flex flex-col gap-3">
                  {aging.buckets.map((b) => (
                    <li key={b.key}>
                      <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                        <span className={b.overdue ? "text-danger-fg" : undefined}>{b.label}</span>
                        <span className="tabular-nums text-muted">
                          <span className="font-semibold text-foreground">{money(b.amount, hidden)}</span> · {b.count}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-surface-hover" aria-hidden>
                        <div className={cn("h-full rounded-full", b.overdue ? "bg-danger" : "bg-secondary")} style={{ width: `${(b.amount / max) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
          {show.flow ? (
            <Card>
              <CardHeader>
                <CardTitle>Faturado x recebido</CardTitle>
                <CardDescription>Últimos 6 meses: faturado pela competência, recebido pela data do pagamento.</CardDescription>
              </CardHeader>
              <CardContent className="pt-0">
                {hidden ? <EmptyState size="sm" icon={<Wallet />} title="Valores restritos" description={RESTRICTED_HINT} /> : <ReceivedBilledChart data={aging.monthly} />}
              </CardContent>
            </Card>
          ) : null}
        </div>

        {show.delinquents ? (
          <Card id="inadimplentes" className="mb-6 scroll-mt-20 overflow-hidden">
            <CardHeader>
              <CardTitle>Inadimplentes</CardTitle>
              <CardDescription>Clientes com alguma cobrança vencida, do maior valor vencido para o menor.</CardDescription>
            </CardHeader>
            <CardContent className="px-0 pb-0 pt-0">
              {aging.delinquents.length === 0 ? (
                <EmptyState size="sm" icon={<UserX />} title="Nenhum cliente inadimplente" description="Nenhuma cobrança vencida no momento." />
              ) : (
                <ul className="flex flex-col divide-y divide-border">
                  {aging.delinquents.map((c) => (
                    <li key={c.clientId} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <ScreenLink href={`/clientes/${c.clientId}?aba=financeiro`} className="font-medium hover:text-brand" fallback={<span className="font-medium">{c.clientName}</span>}>
                          {c.clientName}
                        </ScreenLink>
                        <p className="text-xs text-muted">
                          <span className="font-medium text-danger-fg">{money(c.overdue, hidden)}</span> vencido em {c.overdueCount} cobrança(s) · atraso de até {c.oldestOverdueDays} dia(s)
                          {!hidden && c.open > 0 ? ` · ${money(c.open, hidden)} a vencer` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {c.oldestOverdue ? <BoletoBadge billing={oldest(c)!} /> : null}
                        <ScreenLink href={`/financeiro/cobrancas?cliente=${c.clientId}&status=vencida`} className={buttonVariants({ variant: "outline", size: "sm", className: "h-10 sm:h-8" })}>
                          Ver cobranças
                        </ScreenLink>
                        {canOperate && c.oldestOverdue ? <BillingActions billing={{ ...oldest(c)!, clientName: c.clientName }} compact /> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        ) : null}

        {show.byClient ? <ReceivablesByClient rows={toReceivableClientRows(aging.byClient, caps.billings.boletoView)} hidden={hidden} boletoView={caps.billings.boletoView} /> : null}
      </PageContainer>
    </FinanceAccessProvider>
  );
}
