import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDownCircle, ArrowUpCircle, CalendarDays, ChartColumn, Percent, Scale } from "lucide-react";
import { requirePortalScreen } from "@/server/auth/partner-session";
import { scopeOf } from "@/server/accountant-portal/scope";
import { getFinanceResult } from "@/server/accountant-portal/finance";
import { monthOf } from "@/domain/partners/bank-calendar";
import { RESULT_BASES, RESULT_BASIS_LABELS, categoryLabel, resultPeriods, type ResultBasis, type ResultLine } from "@/domain/partners/office-finance";
import { monthLabel } from "@/domain/partners/office-tasks";
import { dateKey, formatCurrency, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { ProgressList } from "@/components/ui/progress-list";
import { StatCard } from "@/components/ui/stat-card";
import { UrlSelect } from "@/components/ui/url-select";
import { ResultChart } from "@/components/portal-contador/finance-result";
import { FINANCE_PATH, FinanceNav } from "@/components/portal-contador/finance-views";
import { ViewNav } from "@/components/portal-contador/page-nav";

export const metadata: Metadata = { title: "Resultado" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const BASIS_HINTS: Record<ResultBasis, string> = { caixa: "Pela data em que foi pago (regime de caixa).", vencimento: "Pela data do vencimento, pago ou não. Os meses à frente incluem o que se repete." };
/** O que fica fora de receitas, despesas e lucro (mexe no caixa, mas não é resultado do escritório). */
const OUTSIDE_NOTE = "Aportes, empréstimos, distribuição de lucros e pagamento de empréstimos ficam fora.";

/** O período como se fala no rótulo dos cartões: "nos últimos 12 meses", "nos próximos 12 meses", "em 2026". */
const periodWords = (key: string): string => (key === "ultimos" ? "nos últimos 12 meses" : key === "proximos" ? "nos próximos 12 meses" : `em ${key}`);

/** Receitas, despesas e lucro do escritório em doze meses, por mês e por categoria (seção 8.6). */
export default async function PortalContadorResultado({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePortalScreen("contador.financeiro");
  const sp = await searchParams;
  const today = dateKey(new Date());
  const periods = resultPeriods(today);
  const period = periods.find((p) => p.key === sp.periodo) ?? periods[0];
  // À frente ainda não entrou nem saiu nada: só o vencimento diz alguma coisa.
  const basis = period.forecast ? "vencimento" : (RESULT_BASES.find((b) => b === sp.base) ?? "caixa");
  const { months, summary } = await getFinanceResult(scopeOf(ctx), period, basis);
  const href = (base: ResultBasis) => {
    const next = new URLSearchParams();
    if (period.key !== periods[0].key) next.set("periodo", period.key);
    if (base !== "caixa") next.set("base", base);
    return next.size ? `${FINANCE_PATH}/resultado?${next}` : `${FINANCE_PATH}/resultado`;
  };
  const thisMonth = monthOf(today);
  const when = periodWords(period.key);
  const used = months.filter((m) => m.income || m.expense);
  // Só do primeiro ao último mês com movimento: quem começou agora não vê uma fileira de meses vazios.
  const shown = months.slice(months.indexOf(used[0]), months.indexOf(used[used.length - 1]) + 1);
  return (
    <PageContainer>
      <PageHeader title="Resultado" description="Quanto o escritório ganhou, quanto gastou e o que sobrou." />
      <FinanceNav page="resultado" />
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <UrlSelect param="periodo" className="w-auto" label="Período" icon={<CalendarDays />} value={period.key} resetValue={periods[0].key} options={periods.map((p) => ({ value: p.key, label: p.label }))} />
        {period.forecast ? null : <ViewNav label="O que contar" views={RESULT_BASES.map((b) => ({ key: b, label: RESULT_BASIS_LABELS[b], active: b === basis, href: href(b) }))} />}
      </div>
      <p className="mb-4 text-sm text-muted">
        {BASIS_HINTS[basis]} {OUTSIDE_NOTE}
      </p>
      {!used.length ? (
        <Card>
          <EmptyState icon={<ChartColumn />} title={basis === "caixa" ? "Nenhuma baixa neste período" : "Nada lançado neste período"} description={basis === "caixa" ? "Aqui entra o que já foi recebido e pago. Dê baixa no Movimento e o resultado aparece." : undefined} />
        </Card>
      ) : (
        <>
          {/* Cartões (padrão dos painéis): o período no rótulo e o que cada um soma; prejuízo com o número positivo. */}
          <KpiStrip columns={4}>
            <StatCard compact label={`Receitas ${when}`} value={formatCurrency(summary.income)} icon={<ArrowDownCircle />} tone="info" hint={basis === "caixa" ? "O que entrou no caixa no período" : "O que venceu ou vai vencer, pago ou não"} />
            <StatCard compact label={`Despesas ${when}`} value={formatCurrency(summary.expense)} icon={<ArrowUpCircle />} tone="brand" hint={basis === "caixa" ? "O que saiu do caixa no período" : "O que venceu ou vai vencer, pago ou não"} />
            <StatCard
              compact
              label={`${summary.profit < 0 ? "Prejuízo" : "Lucro"} ${when}`}
              value={formatCurrency(Math.abs(summary.profit))}
              icon={<Scale />}
              tone={summary.profit < 0 ? "danger" : "success"}
              valueTone={summary.profit < 0}
              hint={summary.profit < 0 ? "Despesas maiores que as receitas" : "Receitas menos despesas"}
            />
            <StatCard compact label={`Margem ${when}`} value={summary.margin === null ? "—" : formatPercent(summary.margin)} icon={<Percent />} tone="neutral" hint={summary.margin === null ? "Sem receita no período" : "Lucro sobre as receitas"} />
          </KpiStrip>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="flex flex-col">
              <CardHeader>
                <CardTitle>Mês a mês</CardTitle>
                <CardDescription>Em reais.</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col">
                <ResultChart months={shown} thisMonth={thisMonth} />
              </CardContent>
            </Card>
            <Card>
              <CardContent className="px-3 sm:px-5">
                <table className="w-full text-[13px] tabular-nums sm:text-sm">
                  <caption className="sr-only">Receitas, despesas e lucro de cada mês, em reais</caption>
                  <thead>
                    <tr className="text-right text-xs text-muted">
                      <th scope="col" className="py-1.5 text-left font-medium">
                        Mês
                      </th>
                      {["Receitas", "Despesas", "Lucro"].map((h) => (
                        <th key={h} scope="col" className="py-1.5 pl-2 font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((m) => (
                      <tr key={m.month} className="border-t border-border text-right">
                        <th scope="row" className="py-1.5 text-left font-normal">
                          <Link href={`${FINANCE_PATH}?mes=${m.month}`} className="text-brand-fg hover:underline" aria-label={`Ver o movimento de ${monthLabel(m.month)}`}>
                            {monthLabel(m.month).slice(0, 3)}/{m.month.slice(2, 4)}
                          </Link>
                          {m.month > thisMonth ? <span className="ml-1.5 text-xs text-muted max-sm:hidden">previsto</span> : null}
                        </th>
                        <Money value={m.income} />
                        <Money value={m.expense} />
                        <Money value={m.profit} signed />
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-border-strong text-right font-semibold">
                      <th scope="row" className="py-2 text-left font-semibold">
                        Total
                      </th>
                      <Money value={summary.income} />
                      <Money value={summary.expense} />
                      <Money value={summary.profit} signed />
                    </tr>
                  </tfoot>
                </table>
              </CardContent>
            </Card>
            <Categories title="De onde vem" lines={summary.lines.receber} tone="info" empty="Nenhuma receita no período." />
            <Categories title="Para onde vai" lines={summary.lines.pagar} tone="brand" empty="Nenhuma despesa no período." />
          </div>
        </>
      )}
    </PageContainer>
  );
}

/** Sem o "R$", que o título já diz: cabe no celular. */
function Money({ value, signed }: { value: number; signed?: boolean }) {
  return <td className={cn("py-1.5 pl-2", signed && value < 0 ? "text-danger-fg" : value ? "text-foreground" : "text-muted")}>{value ? formatCurrency(value).replace(/R\$\s?/, "") : "—"}</td>;
}

function Categories({ title, lines, tone, empty }: { title: string; lines: readonly ResultLine[]; tone: "info" | "brand"; empty: string }) {
  const most = lines[0]?.total ?? 1;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <ProgressList
          layout="stacked"
          emptyText={empty}
          items={lines.map((l) => ({ key: l.category, label: categoryLabel(l.category), value: (100 * l.total) / most, tone, display: formatCurrency(l.total), hint: l.share === null ? undefined : `${formatPercent(l.share)} das receitas` }))}
        />
      </CardContent>
    </Card>
  );
}
