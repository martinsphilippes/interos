import type { Metadata } from "next";
import Link from "next/link";
import { AlertCircle, CalendarClock, CalendarRange, CircleDollarSign, Tags, Truck } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { getPayablesWorkspace, parsePayableFilters, type PayableFilters } from "@/server/commissions/queries";
import { runDueSweeps } from "@/server/automations/lazy";
import { PAYABLE_ORIGIN_LABELS, PAYABLE_STATUSES, PAYABLE_STATUS_LABELS, payableStatusBreakdown } from "@/domain/commissions";
import { formatCurrency, formatDateKey, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { SidePanelShell } from "@/components/ui/side-panel-shell";
import { StatCard } from "@/components/ui/stat-card";
import { FinanceFilters } from "@/components/finance/finance-filters";
import { CashFlowCard } from "@/components/commissions/cash-flow-card";
import { ManualPayableButton, PayablePanel } from "@/components/commissions/payable-panel";
import { PayablesTable } from "@/components/commissions/payables-table";

export const metadata: Metadata = { title: "Contas a Pagar" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const VENCIMENTO_OPTIONS = [
  { value: "vencidos", label: "Vencidos" },
  { value: "30d", label: "Vence em até 30 dias" },
  { value: "depois", label: "Programado (depois de 30 dias)" },
  { value: "7dias", label: "Próximos 7 dias" },
  { value: "mes", label: "Este mês" },
  { value: "proximo_mes", label: "Próximo mês" },
];

/** O próprio filtro de cada cartão (prazo ou pagamento); os outros filtros da tela valem para os cartões e ficam no link. */
const CARD_PARAMS = ["vencimento", "pago"] as const satisfies readonly (keyof PayableFilters)[];

/**
 * Financeiro › Contas a Pagar (D13 + D28): títulos de comissão (gerados pelo motor quando a comissão fica elegível),
 * bônus, lançamentos manuais (fornecedor, categoria/centro de custo, parcelados, recorrentes, com anexo) e o fluxo de
 * caixa simplificado (a receber × a pagar por mês). Fluxo previsto → aprovado → a pagar → pago, com origem rastreável
 * e histórico. Acesso pela tela financeiro.contas-a-pagar (sem ela, volta para Comissões com aviso); títulos no
 * escopo da tela (padrão: equipe financeira vê todos; gestor fora do Financeiro, só os da equipe, em modo leitura);
 * cada botão pela sua chave; fluxo de caixa e Fornecedores são seções próprias.
 */
export default async function PayablesPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("financeiro.contas-a-pagar");
  // Séries recorrentes e avisos de vencidos: preguiçoso ao abrir a tela (1x/dia), além do cron.
  await runDueSweeps(["contas_recorrentes", "contas_a_pagar_vencidas"]);
  const sp = await searchParams;
  const filters = parsePayableFilters(sp);
  const requested = (Array.isArray(sp.titulo) ? sp.titulo[0] : sp.titulo)?.trim() || undefined;
  const ws = await getPayablesWorkspace(user, filters, requested);
  const { kpis } = ws;
  // Cadastros financeiros (etapa CP/CR 1): contas, centros de custo e categorias — tela própria com acesso próprio.
  const registry = can(user, "financeiro.cadastros.ver");
  // Cartões (padrão dos painéis): vencido · vence até dd/mm (30 dias) · programado (depois) · pago no mês, com valor e
  // quantidade. Seguem os filtros da lista, menos o prazo e o pagamento; o clique mantém os filtros e soma o mesmo número.
  const until = formatDateKey(kpis.until, "dd/MM");
  const monthName = formatDateKey(`${kpis.month}-01`, "MMMM");
  const filtered = (Object.keys(filters) as (keyof PayableFilters)[]).some((k) => filters[k] && !(CARD_PARAMS as readonly string[]).includes(k));
  const inFilter = (text: string) => (filtered ? `${text} · no filtro` : text);
  const cardHref = (patch: Partial<Pick<PayableFilters, (typeof CARD_PARAMS)[number]>>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v && !(CARD_PARAMS as readonly string[]).includes(k)) q.set(k, String(v));
    for (const [k, v] of Object.entries(patch)) if (v) q.set(k, v);
    return `/financeiro/contas-a-pagar?${q.toString()}`;
  };
  const active = (patch: Partial<Pick<PayableFilters, (typeof CARD_PARAMS)[number]>>) => (CARD_PARAMS.every((k) => filters[k] === patch[k]) ? "border-brand" : undefined);
  const late = kpis.vencidos;
  const soon = kpis["30d"];
  const later = kpis.depois;
  const paid = kpis.pagosMes;

  return (
    <PageContainer size="full" className="max-w-[1680px]">
      <PageHeader
        title="Contas a Pagar"
        description={ws.can.readOnly ? "Títulos da sua equipe (somente leitura)" : "Comissões elegíveis, bônus, fornecedores e lançamentos: aprovação, programação e pagamento"}
        breadcrumbs={[{ label: "Financeiro", href: "/financeiro" }, { label: "Contas a Pagar" }]}
        actions={
          (ws.can.suppliers && ws.can.operate) || ws.can.create || registry ? (
            <>
              {registry ? (
                <Link href="/financeiro/cadastros" className={buttonVariants({ variant: "outline", className: "h-11 md:h-9" })}>
                  <Tags /> Cadastros
                </Link>
              ) : null}
              {ws.can.suppliers && ws.can.operate ? (
                <Link href="/financeiro/contas-a-pagar/fornecedores" className={buttonVariants({ variant: "outline", className: "h-11 md:h-9" })}>
                  <Truck /> Fornecedores
                </Link>
              ) : null}
              {ws.can.create ? <ManualPayableButton users={ws.users} suppliers={ws.suppliers} categories={ws.settings.categorias} costCenters={ws.settings.centrosDeCusto} /> : null}
            </>
          ) : undefined
        }
      />

      <KpiStrip columns={4} mobileColumns={2}>
        <StatCard
          label="Vencido"
          value={formatCurrency(late.amount)}
          count={plural(late.count, "título")}
          icon={<AlertCircle />}
          tone={late.count > 0 ? "danger" : "success"}
          valueTone={late.count > 0}
          hint={inFilter(late.count > 0 ? payableStatusBreakdown(late.byStatus) : "Nenhum título vencido")}
          href={cardHref({ vencimento: "vencidos" })}
          className={active({ vencimento: "vencidos" })}
          compact
        />
        <StatCard
          label={`Vence até ${until}`}
          value={formatCurrency(soon.amount)}
          count={plural(soon.count, "título")}
          icon={<CalendarClock />}
          tone={soon.count > 0 ? "warning" : "success"}
          hint={inFilter(soon.count > 0 ? `Próximos 30 dias · ${payableStatusBreakdown(soon.byStatus)}` : "Nada vence nos próximos 30 dias")}
          href={cardHref({ vencimento: "30d" })}
          className={active({ vencimento: "30d" })}
          compact
        />
        <StatCard
          label="Programado"
          value={formatCurrency(later.amount)}
          count={plural(later.count, "título")}
          icon={<CalendarRange />}
          tone={later.count > 0 ? "info" : "neutral"}
          hint={inFilter(later.count > 0 ? `Vence depois de ${until} · ${payableStatusBreakdown(later.byStatus)}` : `Nada vence depois de ${until}`)}
          href={cardHref({ vencimento: "depois" })}
          className={active({ vencimento: "depois" })}
          compact
        />
        <StatCard
          label={`Pago em ${monthName}`}
          value={formatCurrency(paid.amount)}
          count={plural(paid.count, "título")}
          icon={<CircleDollarSign />}
          tone="success"
          hint={inFilter("Baixa no mês, de qualquer vencimento")}
          href={cardHref({ pago: "mes" })}
          className={active({ pago: "mes" })}
          compact
        />
      </KpiStrip>

      {ws.can.cashFlow ? <CashFlowCard cashFlow={ws.cashFlow} className="mb-4" /> : null}

      <FinanceFilters
        className="mb-4"
        fields={[
          { param: "status", label: "Situação", allLabel: "Todas as situações", options: PAYABLE_STATUSES.map((s) => ({ value: s, label: PAYABLE_STATUS_LABELS[s] })) },
          { param: "categoria", label: "Categoria", allLabel: "Todas as categorias", options: ws.facets.categories },
          { param: "credor", label: "Credor", allLabel: "Todos os credores", options: ws.facets.creditors },
          { param: "centro", label: "Centro de custo", allLabel: "Todos os centros", options: ws.facets.costCenters },
          { param: "origem", label: "Origem", allLabel: "Todas as origens", options: (Object.keys(PAYABLE_ORIGIN_LABELS) as (keyof typeof PAYABLE_ORIGIN_LABELS)[]).map((o) => ({ value: o, label: PAYABLE_ORIGIN_LABELS[o] })) },
          { param: "competencia", label: "Competência", allLabel: "Todas as competências", options: ws.facets.competences },
          { param: "vencimento", label: "Vencimento", allLabel: "Qualquer vencimento", options: VENCIMENTO_OPTIONS },
          { param: "pago", label: "Pagamento", allLabel: "Qualquer pagamento", options: [{ value: "mes", label: `Pago em ${monthName}` }] },
        ]}
      />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="flex-row items-center justify-between gap-3">
            <CardTitle>Títulos</CardTitle>
            <span className="text-sm text-muted">
              {ws.rows.length} de {ws.total}
            </span>
          </CardHeader>
          <PayablesTable key={JSON.stringify(filters)} rows={ws.rows} selectedId={ws.selected?.id} />
        </Card>
        {ws.selected ? (
          <SidePanelShell explicit={Boolean(requested)} param="titulo" ariaLabel="Título selecionado" title={`${ws.selected.code} · ${ws.selected.creditorName}`}>
            <PayablePanel key={ws.selected.id} p={ws.selected} can={ws.can} costCenters={ws.settings.centrosDeCusto} />
          </SidePanelShell>
        ) : (
          <aside className="hidden xl:block">
            <Card className="p-5 text-sm text-muted">Selecione um título para ver a origem (venda → contrato → recebimento → regra → comissão → título; ou fornecedor / série), os anexos, a memória de cálculo e o histórico.</Card>
          </aside>
        )}
      </div>
    </PageContainer>
  );
}
