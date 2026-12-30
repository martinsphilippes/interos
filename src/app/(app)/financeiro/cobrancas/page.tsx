import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import { AlertTriangle, CalendarClock, CalendarDays, CheckCircle2, MessageCircle } from "lucide-react";
import { requireScreen } from "@/server/auth/session";
import { resolveDataScope } from "@/server/auth/scope";
import { BANK_BUDGET_MS, BANK_SWEEPS, runDueSweeps } from "@/server/automations/lazy";
import { listBillings, parseBillingFilters } from "@/server/finance/queries";
import { BILLING_TYPES, BOLETO_EMISSION_FILTERS, BOLETO_FILTER_LABELS, BOLETO_FILTERS } from "@/server/finance/schemas";
import { getEmissionLeadDays } from "@/server/finance/bank-emission";
import { billingProviderConnected } from "@/server/integrations/billing-provider";
import { DEFAULT_BILLING_TAB, hideBoletoInfo, type BillingTab } from "@/domain/billing-panorama";
import { financeCapabilities } from "@/server/finance/access";
import { stripBoleto } from "@/server/finance/redact";
import { listStandaloneClients } from "@/server/finance/standalone";
import { dateKey, formatDateKey, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card } from "@/components/ui/card";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { BILLING_TYPE_LABELS } from "@/components/clients/labels";
import { BillingsTable } from "@/components/finance/billings-table";
import { AttentionBanner, BillingListSummary, BillingTabsNav, CashTimeline, shortMonth } from "@/components/finance/billings-overview";
import { NewBillingButton } from "@/components/finance/new-billing-dialog";
import { FinanceFilters } from "@/components/finance/finance-filters";
import { FinanceAccessProvider } from "@/components/finance/finance-access";
import { money } from "@/components/finance/values";

export const metadata: Metadata = { title: "Cobranças" };

/** As varreduras do banco rodam depois da resposta (after), dentro deste prazo (ver `BANK_BUDGET_MS`). */
export const maxDuration = 300;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const MONTH_NAMES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/**
 * Cobranças no novo padrão dos painéis (30/12/2026): faixa "Precisa de atenção", quatro cartões que respondem uma
 * pergunta cada (Vencido · Vence até dd/mm · Programado · Recebido no mês — a empresa toda no escopo de quem lê, sem
 * os filtros da lista), a linha do tempo "Quando o dinheiro entra", abas com a contagem no lugar do antigo filtro de
 * status (padrão: "Vence até") e a lista agrupada pelo dia, com subtotal.
 * Acesso (catálogo): tela financeiro.cobrancas; escopo pelos donos do contrato da cobrança; valores sob
 * financeiro.valores.ver ("Restrito"); boleto/PIX sob a seção financeiro.cobrancas.boleto.ver; ações pelas chaves
 * financeiro.cobrancas.* (financeCapabilities).
 */
export default async function BillingsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("financeiro.cobrancas");
  const caps = financeCapabilities(user);
  const hidden = !caps.values;
  // Varreduras preguiçosas do Financeiro, só as vencidas pela frequência e depois da resposta: a tela não espera o banco.
  after(() => runDueSweeps([...BANK_SWEEPS, "regua_cobranca"], { budgetMs: BANK_BUDGET_MS }));
  const params = await searchParams;
  const boletoView = caps.billings.boletoView;
  const parsed = parseBillingFilters(params);
  // Sem a seção Boleto / PIX, a aba "Precisa de atenção" não existe: ela diz quais cobranças estão sem boleto.
  const filters = !boletoView && parsed.tab === "atencao" ? { ...parsed, tab: DEFAULT_BILLING_TAB } : parsed;
  const tab = filters.tab ?? DEFAULT_BILLING_TAB;
  // O que falta para o banco aceitar cada boleto: só com o banco conectado e para quem emite.
  const bankChecks = caps.billings.bankEmit && boletoView;
  const connected = billingProviderConnected();
  const leadDays = connected ? await getEmissionLeadDays() : null;
  const scope = await resolveDataScope(user, "financeiro.cobrancas");
  const standaloneClients = caps.billings.generate ? await listStandaloneClients(scope) : [];
  const result = await listBillings(filters, { scope, hideValues: hidden, bankChecks, leadDays });
  const { totals, facets } = result;
  // A situação do boleto (atenção, divisão por boleto, partes da linha do tempo) só sai do servidor com a seção.
  const p = boletoView ? result.panorama : hideBoletoInfo(result.panorama);
  const tabCounts = boletoView ? result.tabCounts : { ...result.tabCounts, atencao: 0 };
  const rows = boletoView ? result.rows : result.rows.map(stripBoleto);

  // Abas: mantêm os filtros da lista (tipo, boleto, competência, cliente, contrato e o antigo ?status=cancelada) e
  // trocam a aba — a contagem de cada aba já vem com esses filtros. Cartões e faixa de atenção mostram a empresa toda,
  // então os links deles vão para a aba sem os filtros (a lista aberta soma o mesmo número do cartão).
  const keep = new URLSearchParams();
  for (const key of ["tipo", "boleto", "competencia", "cliente", "contrato", "status"]) {
    const v = params[key];
    const value = Array.isArray(v) ? v[0] : v;
    if (value) keep.set(key, value);
  }
  const link = (base: URLSearchParams, t: BillingTab, extra?: Record<string, string>) => {
    const q = new URLSearchParams(base);
    // Sem filtros, a aba padrão dispensa o parâmetro; com filtros, ela vai escrita (sem ?aba=, um link filtrado abre
    // "Todas").
    if (t !== DEFAULT_BILLING_TAB || q.size > 0) q.set("aba", t);
    for (const [k, v] of Object.entries(extra ?? {})) q.set(k, v);
    const qs = q.toString();
    return `/financeiro/cobrancas${qs ? `?${qs}` : ""}`;
  };
  const hrefFor = (t: BillingTab) => link(keep, t);
  const cardHref = (t: BillingTab, extra?: Record<string, string>) => link(new URLSearchParams(), t, extra);
  const filtered = keep.size > 0;
  const until = formatDateKey(p.until, "dd/MM");
  const month = MONTH_NAMES[Number(p.received.month.slice(5, 7)) - 1];
  const scheduledRange = p.scheduled.firstMonth && p.scheduled.lastMonth ? (p.scheduled.firstMonth === p.scheduled.lastMonth ? shortMonth(p.scheduled.firstMonth) : `${shortMonth(p.scheduled.firstMonth)} a ${shortMonth(p.scheduled.lastMonth)}`) : null;
  const soonHint = [
    p.dueSoon.withBoleto > 0 ? `${p.dueSoon.withBoleto.toLocaleString("pt-BR")} com boleto no banco` : null,
    p.dueSoon.scheduled > 0 ? `${p.dueSoon.scheduled.toLocaleString("pt-BR")} agendados` : null,
    p.dueSoon.withoutBoleto > 0 ? `${p.dueSoon.withoutBoleto.toLocaleString("pt-BR")} sem boleto` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <FinanceAccessProvider value={caps}>
      <PageContainer>
        <PageHeader
          title="Cobranças"
          description={filters.contractId ? "As cobranças deste contrato, do vencido ao programado" : "O que os clientes devem pagar, do vencido ao programado"}
          breadcrumbs={[{ label: "Financeiro", href: "/financeiro" }, { label: "Cobranças" }]}
          actions={
            caps.billings.boletoSendBulk || caps.billings.generate ? (
              <>
                {caps.billings.boletoSendBulk ? (
                  <Link href="/financeiro/cobrancas/enviar" className={buttonVariants({ variant: "outline", className: "h-11 md:h-9 pointer-coarse:h-11" })}>
                    <MessageCircle /> Enviar boletos
                  </Link>
                ) : null}
                {caps.billings.generate ? <NewBillingButton clients={standaloneClients} canEmit={connected && caps.billings.bankEmit} leadDays={leadDays} today={dateKey(new Date())} /> : null}
              </>
            ) : undefined
          }
        />

        {boletoView ? <AttentionBanner attention={p.attention} until={p.until} hidden={hidden} href={tab === "atencao" && !filtered ? undefined : cardHref("atencao")} /> : null}

        <KpiStrip columns={4}>
          <StatCard
            label="Vencido"
            value={money(p.overdue.amount, hidden)}
            count={p.overdue.count > 0 ? plural(p.overdue.count, "cobrança") : "nenhuma cobrança"}
            icon={p.overdue.count > 0 ? <AlertTriangle /> : <CheckCircle2 />}
            tone={p.overdue.count > 0 ? "danger" : "success"}
            hint={p.overdue.count > 0 ? "Passou do vencimento e não foi pago" : "Tudo em dia"}
            href={cardHref("vencidas")}
            compact
          />
          <StatCard label={`Vence até ${until}`} value={money(p.dueSoon.amount, hidden)} count={plural(p.dueSoon.count, "cobrança")} icon={<CalendarDays />} tone="info" hint={soonHint || "Em aberto, nos próximos 30 dias"} href={cardHref("vence")} compact />
          <StatCard
            label="Programado"
            value={money(p.scheduled.amount, hidden)}
            count={plural(p.scheduled.count, "cobrança")}
            icon={<CalendarClock />}
            tone="info"
            hint={[scheduledRange ? `Vence de ${scheduledRange}` : `Vence após ${until}`, leadDays !== null ? `boleto ${plural(leadDays, "dia")} antes` : null].filter(Boolean).join(" · ")}
            href={cardHref("programadas")}
            compact
          />
          <StatCard
            label={`Recebido em ${month}`}
            value={money(p.received.amount, hidden)}
            count={plural(p.received.count, "pagamento")}
            icon={<CheckCircle2 />}
            tone="success"
            hint={connected ? "Pela data do pagamento · baixa automática" : "Pela data do pagamento"}
            href={cardHref("pagas", { pago: "mes" })}
            compact
          />
        </KpiStrip>

        <CashTimeline rows={p.timeline} hidden={hidden} connected={connected} leadDays={leadDays} />

        <BillingTabsNav active={tab} counts={tabCounts} until={p.until} hrefFor={hrefFor} />

        <FinanceFilters
          className="mb-4"
          fields={[
            { param: "tipo", label: "Tipo", allLabel: "Todos os tipos", options: BILLING_TYPES.map((t) => ({ value: t, label: BILLING_TYPE_LABELS[t] })) },
            ...(caps.billings.boletoView ? [{ param: "boleto", label: "Boleto", allLabel: "Boleto: todos", options: [...BOLETO_FILTERS, ...(bankChecks ? BOLETO_EMISSION_FILTERS : [])].map((b) => ({ value: b, label: BOLETO_FILTER_LABELS[b] })) }] : []),
            { param: "competencia", label: "Competência", allLabel: "Todas as competências", options: facets.competences },
            { param: "cliente", label: "Cliente", allLabel: "Todos os clientes", options: facets.clients },
          ]}
        />

        <Card className="overflow-hidden">
          <BillingListSummary
            count={totals.count}
            amount={totals.amount}
            hidden={hidden}
            filtered={filtered}
            paid={tab === "pagas" ? (filters.paidMonth ? `recebidos em ${MONTH_NAMES[Number(filters.paidMonth.slice(5, 7)) - 1]}` : "recebidos") : undefined}
            note={filters.status === "cancelada" ? { text: "Só as canceladas", clearHref: link(new URLSearchParams([...keep].filter(([k]) => k !== "status")), "todas") } : filters.paidMonth && tab === "pagas" ? { text: "Pagas no mês", clearHref: hrefFor("pagas") } : undefined}
          />
          <BillingsTable rows={rows} leadDays={leadDays ?? undefined} connected={connected} groupBy={tab === "todas" ? undefined : tab === "pagas" ? "paid" : "due"} emptyTab={tab} />
        </Card>
      </PageContainer>
    </FinanceAccessProvider>
  );
}
