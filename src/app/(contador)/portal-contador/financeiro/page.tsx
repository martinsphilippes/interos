import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDownCircle, ArrowUpCircle, CheckCircle2, Download, Landmark, Scale, Search, Wallet, X } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { scopeOf } from "@/server/accountant-portal/scope";
import { FINANCE_PAGE_SIZE, financeQuery, getFinanceBoard } from "@/server/accountant-portal/finance";
import { changeEntriesAction, changeFollowingAction, chargeClientAction, createEntryAction } from "@/server/accountant-portal/finance-actions";
import { monthOf } from "@/domain/partners/bank-calendar";
import { ENTRY_KINDS, ENTRY_KIND_LABELS, ENTRY_SITUATION_LABELS, FINANCE_CATEGORIES, categoriesOf, resultPeriods, sumAmounts, sumsText, type EntrySituation, type KindTotal } from "@/domain/partners/office-finance";
import { brDate, monthLabel, monthName } from "@/domain/partners/office-tasks";
import { dateKey, formatCurrency, formatNumber } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard } from "@/components/ui/stat-card";
import { UrlSelect } from "@/components/ui/url-select";
import { UrlClientSelect } from "@/components/portal-contador/client-select";
import { FilterChips } from "@/components/portal-contador/filter-chips";
import { NewEntryButton } from "@/components/portal-contador/finance-form";
import { FinanceList } from "@/components/portal-contador/finance-list";
import { FINANCE_PATH, FinanceCalendar, FinanceNav } from "@/components/portal-contador/finance-views";
import { MonthNav, ViewNav } from "@/components/portal-contador/page-nav";
import { UrlPagination, UrlSearch } from "@/components/ui/url-nav";

export const metadata: Metadata = { title: "Financeiro" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * O Resultado que mostra o mês pelo vencimento (a mesma conta do cartão do lucro): o período de 12 meses que o contém.
 * Mês fora de todos os períodos do Resultado: sem link (o padrão, "Últimos 12 meses", não tem o mês do cartão).
 */
function resultHref(month: string, today: string): string | undefined {
  const [last, next, ...years] = resultPeriods(today);
  const q = new URLSearchParams();
  if (!last.months.includes(month)) {
    const period = next.months.includes(month) ? next : years.find((p) => p.months.includes(month));
    if (!period) return undefined;
    q.set("periodo", period.key);
  }
  q.set("base", "vencimento");
  return `${FINANCE_PATH}/resultado?${q}`;
}

/** Financeiro do escritório: o que entra e sai no mês (seção 8.6). Tudo o que filtra fica na URL. */
export default async function PortalContadorFinanceiro({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePortalScreen("contador.financeiro");
  const sp = await searchParams;
  const param = (name: string) => (Array.isArray(sp[name]) ? sp[name][0] : sp[name]);
  const thisMonth = monthOf(dateKey(new Date()));
  const query = financeQuery(param, dateKey(new Date()));
  const { month, kind, category, situation, clientId, day, q } = query;
  const calendar = param("visao") === "calendario";
  const canPost = canPortal(ctx, "contador.financeiro.lancar");
  const board = await getFinanceBoard(scopeOf(ctx), { ...query, page: Number(param("pagina")) || 1 });

  const state = { mes: month === thisMonth ? undefined : month, visao: calendar ? "calendario" : undefined, q, tipo: kind, categoria: category, cliente: clientId, situacao: situation, dia: day };
  const search = (patch: Partial<Record<keyof typeof state, string | undefined>>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...state, ...patch })) if (v) next.set(k, v);
    return next.size ? `?${next}` : "";
  };
  const href = (patch: Parameters<typeof search>[0]) => `${FINANCE_PATH}${search(patch)}`;

  const { totals, counts, balance, expected } = board;
  const past = month < thisMonth;
  // Cartões (padrão dos painéis): o mês no rótulo e o que cada um soma. Receitas, despesas e lucro são do mês inteiro pelo
  // vencimento (sem os filtros da lista); o saldo é o de hoje. Receitas e despesas sem a quantidade: a lista que o clique
  // abre traz também as outras categorias e as vencidas de meses anteriores, então o número não bateria com ela.
  const name = monthName(month, board.today);
  const kindHint = (t: KindTotal, done: string) => {
    if (t.count === 0) return past ? "Nada venceu no mês" : "Nada vence no mês";
    if (t.open === 0) return `Do que ${past ? "venceu" : "vence"} no mês: tudo ${done}`;
    return `Do que ${past ? "venceu" : "vence"} no mês: ${done} ${formatCurrency(t.paid)}, ${past ? "em atraso" : "falta"} ${formatCurrency(t.open)}`;
  };
  const realized = sumAmounts([totals.receber.paid, -totals.pagar.paid]);
  const loss = totals.profit < 0;
  const profitLabel = `${loss ? "Prejuízo" : "Lucro"}${past ? " de" : " previsto em"} ${name}`;
  const profitHint =
    totals.receber.count + totals.pagar.count === 0
      ? past
        ? "Nada venceu no mês"
        : "Nada vence no mês"
      : totals.receber.open === 0 && totals.pagar.open === 0
        ? "Pelo vencimento, com tudo já recebido e pago"
        : `Com o que ${past ? "ficou" : "está"} em aberto · realizado ${formatCurrency(realized)}`;
  const situations: EntrySituation[] = month === thisMonth ? ["vencido", "hoje", "semana", "avisado", "aberto", "pago", "cancelado"] : ["aberto", "pago", "cancelado"];
  const optional: readonly EntrySituation[] = ["avisado", "cancelado"];
  const chips = [clientId ? { label: board.clients.find((c) => c.id === clientId)?.name ?? "Cliente", off: { cliente: undefined } } : null, day ? { label: `Dia ${brDate(day)}`, off: { dia: undefined } } : null].filter((c) => c !== null);
  const filtered = Boolean(q || kind || category || clientId || situation || day);
  const newEntry = { officeId: ctx.office.id, today: board.today, clients: board.clients, create: createEntryAction };

  return (
    <PageContainer>
      <PageHeader title="Financeiro" description={`O dinheiro do escritório ${ctx.office.name}: o que entra, o que sai e o que falta.`} actions={canPost && board.any ? <NewEntryButton {...newEntry} kind={kind} clientId={clientId} /> : null} />
      <FinanceNav page="" />
      {!board.any ? (
        <Card>
          <EmptyState
            icon={<Wallet />}
            title="Comece pelos honorários"
            description="Defina quanto cada cliente paga e a conta de cada mês aparece sozinha. Depois lance o que o escritório paga todo mês, como aluguel e sistemas, e informe o saldo do banco em Ajustes."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button asChild>
                  <Link href={`${FINANCE_PATH}/honorarios`}>Definir honorários</Link>
                </Button>
                {canPost ? <NewEntryButton {...newEntry} label="Lançar uma conta" variant="outline" /> : null}
              </div>
            }
          />
        </Card>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <MonthNav month={month} hrefOf={(mes) => href({ mes: mes === thisMonth ? undefined : mes, dia: undefined, situacao: undefined })} />
              {month !== thisMonth ? (
                <Link href={href({ mes: undefined, dia: undefined })} className="text-sm text-brand-fg hover:underline">
                  Voltar ao mês atual
                </Link>
              ) : null}
            </div>
            <ViewNav
              views={[
                { key: "lista", label: "Lista", active: !calendar, href: href({ visao: undefined, dia: undefined }) },
                { key: "calendario", label: "Calendário", active: calendar, href: href({ visao: "calendario", dia: undefined }) },
              ]}
            />
          </div>

          <KpiStrip columns={4}>
            <StatCard
              compact
              label={`Receitas de ${name}`}
              value={formatCurrency(totals.receber.total)}
              icon={<ArrowDownCircle />}
              tone="success"
              hint={kindHint(totals.receber, "recebido")}
              href={href({ tipo: kind === "receber" ? undefined : "receber", categoria: undefined })}
              className={kind === "receber" ? "border-brand" : undefined}
            />
            <StatCard
              compact
              label={`Despesas de ${name}`}
              value={formatCurrency(totals.pagar.total)}
              icon={<ArrowUpCircle />}
              tone="secondary"
              hint={kindHint(totals.pagar, "pago")}
              href={href({ tipo: kind === "pagar" ? undefined : "pagar", categoria: undefined })}
              className={kind === "pagar" ? "border-brand" : undefined}
            />
            <StatCard
              compact
              label={profitLabel}
              value={formatCurrency(Math.abs(totals.profit))}
              icon={<Scale />}
              tone={loss ? "danger" : "brand"}
              valueTone={loss}
              hint={profitHint}
              href={resultHref(month, board.today)}
            />
            <StatCard
              compact
              label="Saldo em caixa hoje"
              value={formatCurrency(balance)}
              icon={<Landmark />}
              tone={balance < 0 ? "danger" : "info"}
              valueTone={balance < 0}
              hint={
                !board.balanceInformed
                  ? "Falta informar o saldo do banco em Ajustes"
                  : expected === undefined
                    ? "Saldo informado mais o que entrou e saiu desde então"
                    : `Se o que está em aberto for quitado, em ${brDate(board.calendar[board.calendar.length - 1].day).slice(0, 5)}: ${formatCurrency(expected)}`
              }
              href={`${FINANCE_PATH}/ajustes`}
            />
          </KpiStrip>
          <p className="-mt-2 mb-4 text-xs text-muted" data-testid="finance-cards-note">
            Receitas, despesas e lucro não contam aportes, empréstimos, distribuição de lucros nem pagamento de empréstimos.
            {filtered ? " Os cartões mostram o mês inteiro: não seguem os filtros da lista." : null}
          </p>

          <FilterChips
            label="Situação dos lançamentos"
            chips={situations
              .filter((s) => counts[s] || situation === s || !optional.includes(s))
              .map((s) => ({ key: s, label: ENTRY_SITUATION_LABELS[s], count: counts[s], active: situation === s, alert: s === "vencido" || s === "avisado", href: href({ situacao: situation === s ? undefined : s }) }))}
          />

          <div role="group" aria-label="Filtros" className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <div className="col-span-2">
              <UrlSearch value={q ?? ""} label="Buscar descrição, cliente ou valor" className="sm:w-72" />
            </div>
            <UrlSelect param="tipo" className="sm:w-auto" label="Tipo" allLabel="Todos os tipos" value={kind ?? ""} clear={["pagina", "categoria"]} options={ENTRY_KINDS.map((k) => ({ value: k, label: `Só ${ENTRY_KIND_LABELS[k].toLowerCase()}s` }))} />
            <UrlSelect param="categoria" className="sm:w-auto" label="Categoria" allLabel="Todas as categorias" value={category ?? ""} clear={["pagina"]} options={(kind ? categoriesOf(kind) : FINANCE_CATEGORIES).map((c) => ({ value: c.key, label: c.label }))} />
            <div className="col-span-2 sm:w-56">
              <UrlClientSelect param="cliente" clear={["pagina"]} clients={board.clients} extra={[{ id: "", name: "Todos os clientes" }]} value={clientId ?? ""} label="Cliente" placeholder="Todos os clientes" />
            </div>
            {chips.map((c) => (
              <Link key={c.label} href={href(c.off)} className="inline-flex items-center gap-1 justify-self-start rounded-full border border-brand/40 bg-brand-soft px-3 py-1 text-sm text-brand-fg hover:border-brand" aria-label={`Tirar o filtro ${c.label}`}>
                {c.label} <X className="size-3.5" aria-hidden />
              </Link>
            ))}
          </div>

          {calendar ? <FinanceCalendar days={board.calendar} today={board.today} selected={day} hrefOf={(d) => href({ dia: d })} /> : null}
          {board.rows.length ? (
            <>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm text-muted">
                <span>
                  {board.total === 1 ? "1 lançamento" : `${formatNumber(board.total)} lançamentos`} · {sumsText(board.sums)}
                </span>
                {canPortal(ctx, "contador.financeiro.exportar") ? (
                  <a href={`/api/portal-contador/financeiro${search({ visao: undefined })}`} className={buttonVariants({ size: "sm", variant: "ghost" })}>
                    <Download /> Baixar planilha
                  </a>
                ) : null}
              </div>
              <FinanceList
                key={JSON.stringify([state, board.page])}
                officeId={ctx.office.id}
                today={board.today}
                rows={board.rows}
                clients={board.clients}
                actions={canPost ? { change: changeEntriesAction, changeFollowing: changeFollowingAction, charge: chargeClientAction } : undefined}
              />
              <UrlPagination page={board.page} pageSize={FINANCE_PAGE_SIZE} total={board.total} />
            </>
          ) : (
            <Card>
              <EmptyState
                icon={filtered ? <Search /> : <CheckCircle2 />}
                title={filtered ? "Nenhum lançamento com esses filtros" : `Nada lançado em ${monthLabel(month)}`}
                action={
                  filtered ? (
                    <Button asChild variant="outline">
                      <Link href={href({ q: undefined, tipo: undefined, categoria: undefined, cliente: undefined, situacao: undefined, dia: undefined })}>Limpar os filtros</Link>
                    </Button>
                  ) : undefined
                }
              />
            </Card>
          )}
        </>
      )}
    </PageContainer>
  );
}
