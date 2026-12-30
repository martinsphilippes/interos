import type { Metadata } from "next";
import { AlertCircle, CalendarRange, CircleDollarSign, FileSignature, PenLine, Wallet } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { resolveDataScope } from "@/server/auth/scope";
import { parseContractFilters } from "@/server/finance/queries";
import { PERIOD_OPTIONS } from "@/server/finance/schemas";
import { financeCapabilities } from "@/server/finance/access";
import { getContractsWorkspace, type KpiValue } from "@/server/finance/workspace";
import { getEmissionLeadDays } from "@/server/finance/bank-emission";
import { billingProviderConnected } from "@/server/integrations/billing-provider";
import { formatDateKey, formatNumber, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import type { Tone } from "@/components/ui/tone";
import { CONTRACT_STATUS_LABELS } from "@/components/clients/labels";
import { SidePanelShell } from "@/components/ui/side-panel-shell";
import { ContractSidePanel } from "@/components/finance/contract-side-panel";
import { ContractMilestonesCard, FinanceFlowCard } from "@/components/finance/contract-workspace-cards";
import { ContractsWorkspaceTable } from "@/components/finance/contracts-workspace-table";
import { FinanceFilters } from "@/components/finance/finance-filters";
import { NewContractButton } from "@/components/finance/new-contract-dialog";
import { FinanceAccessProvider } from "@/components/finance/finance-access";
import { money, RESTRICTED_HINT } from "@/components/finance/values";

export const metadata: Metadata = { title: "Contratos" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const STATUS_OPTIONS = [
  { value: "abertos", label: "Em aberto (todos)" },
  { value: "contrato", label: "Aguardando contrato" },
  { value: "assinatura", label: "Aguardando assinatura" },
  { value: "cobrando_sem_assinatura", label: "Cobrando sem assinatura" },
  { value: "pagamento", label: "Aguardando pagamento" },
  { value: "pendencia", label: "Com pendência" },
  { value: "liberados_mes", label: "Liberados no mês" },
  { value: "vigentes", label: "Liberados e em vigência" },
  ...(["assinado", "aguardando_pagamento", "pago", "liberado", "cancelado"] as const).map((s) => ({ value: s, label: CONTRACT_STATUS_LABELS[s] })),
];

/**
 * Variação vs. o fim do mês anterior ("vs. 30/11"): % para valores, diferença absoluta para contagens. Só nos cartões
 * em que a comparação faz sentido (estoque no fim do mês contra agora); "Vence até" e "Programado" não comparam.
 */
function delta(kpi: KpiValue, kind: "money" | "count", label: string, upTone?: Tone, downTone?: Tone, hidden?: boolean) {
  if (kpi.previous === null || (kind === "money" && hidden)) return undefined;
  const diff = kpi.value - kpi.previous;
  const direction = diff > 0 ? "up" : diff < 0 ? "down" : "flat";
  const tone = direction === "up" ? upTone : direction === "down" ? downTone : "neutral";
  if (kind === "count") return { value: `${diff > 0 ? "+" : ""}${formatNumber(diff)}`, direction, tone, label } as const;
  if (kpi.previous === 0) return kpi.value === 0 ? ({ value: "0%", direction: "flat", tone: "neutral", label } as const) : undefined;
  const pct = (diff / kpi.previous) * 100;
  return { value: `${Math.abs(pct).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`, direction, tone, label } as const;
}

/**
 * Financeiro e Contratos (padrão 02): KPIs com variação, gestão de contratos com seleção, painel lateral do
 * contrato (?contrato=<id>), fluxo financeiro e linha do tempo. A página completa /financeiro/contratos/[id]
 * continua sendo a edição completa (itens, condições, cobranças, liberação).
 * Acesso (catálogo): tela financeiro.contratos; escopo da tela (vendedor/responsável do contrato — contrato fora do
 * escopo não entra na lista nem abre no painel); valores sob financeiro.valores.ver ∧ financeiro.contratos.valores.ver;
 * seções Assinatura e Histórico do painel; botões pelas capacidades (financeCapabilities).
 */
export default async function ContractsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("financeiro.contratos");
  const caps = financeCapabilities(user);
  const hidden = !caps.contractValues;
  const sp = await searchParams;
  const requested = (Array.isArray(sp.contrato) ? sp.contrato[0] : sp.contrato)?.trim() || undefined;
  const filters = parseContractFilters(sp);
  const scope = await resolveDataScope(user, "financeiro.contratos");
  const [ws, leadDays] = await Promise.all([
    getContractsWorkspace(filters, requested, {
      scope,
      hideValues: hidden,
      sections: { signature: caps.contracts.signatureView, history: caps.contracts.historyView },
    }),
    // Prazo do boleto só com o banco conectado: sem ele nada vai ao banco sozinho (emissão manual).
    billingProviderConnected() ? getEmissionLeadDays() : Promise.resolve(null),
  ]);
  const { kpis, selected } = ws;
  const programadoUntil = formatDateKey(kpis.receivableSoon.until, "dd/MM");
  const vsLabel = `vs. ${formatDateKey(kpis.previousDate, "dd/MM")}`;
  // Drill-down dos KPIs só para as telas que o usuário abre.
  const link = (key: Parameters<typeof can>[1], href: string) => (can(user, key) ? href : undefined);

  return (
    <FinanceAccessProvider value={caps}>
      <PageContainer size="full" className="max-w-[1680px]">
        <PageHeader
          title="Contratos"
          description="Gerencie contratos, assinaturas, cobranças e contatos em um só lugar"
          breadcrumbs={[{ label: "Financeiro", href: "/financeiro" }, { label: "Contratos" }]}
          actions={caps.contracts.create ? <NewContractButton opportunities={ws.newContract.opportunities} clients={ws.newContract.clients} /> : undefined}
        />

        <KpiStrip columns={6}>
          {/* Novo padrão dos painéis: "Vence até" (em aberto, vencendo em até 30 dias, sem as vencidas, que têm cartão
              próprio) e "Programado" (depois de 30 dias: as mensalidades que a cobrança recorrente já gerou, ainda sem
              boleto), com a quantidade e sem variação (são estoques que mudam com a geração dos meses). Os demais
              comparam com o fim do mês anterior ("vs. 30/11"). O par fica nas duas primeiras posições para ficar lado a
              lado com 2, 3 e 6 colunas. */}
          <StatCard
            label={`Vence até ${programadoUntil}`}
            value={money(kpis.receivableSoon.value, hidden)}
            count={plural(kpis.receivableSoon.count, "cobrança")}
            icon={<Wallet />}
            tone="info"
            hint="Em aberto, nos próximos 30 dias"
            href={link("financeiro.cobrancas.ver", "/financeiro/cobrancas")}
            compact
          />
          <StatCard
            label="Programado"
            value={money(kpis.receivableLater.value, hidden)}
            count={plural(kpis.receivableLater.count, "cobrança")}
            icon={<CalendarRange />}
            tone="info"
            hint={leadDays === null ? `Vence após ${programadoUntil}` : `Vence após ${programadoUntil} · boleto ${plural(leadDays, "dia")} antes`}
            href={link("financeiro.cobrancas.ver", "/financeiro/cobrancas?aba=programadas")}
            compact
          />
          <StatCard
            label="Receita mensal"
            value={money(kpis.mrr.value, hidden)}
            icon={<CircleDollarSign />}
            tone="brand"
            delta={delta(kpis.mrr, "money", vsLabel, "success", "danger", hidden)}
            hint={hidden ? RESTRICTED_HINT : "Mensalidades dos contratos liberados (MRR)"}
            href={link("financeiro.recorrencia.ver", "/financeiro/recorrencia")}
            compact
          />
          <StatCard label="Contratos ativos" value={formatNumber(kpis.activeContracts.value)} icon={<FileSignature />} tone="info" delta={delta(kpis.activeContracts, "count", vsLabel, "success", "danger")} hint="Liberados, com a vigência em curso" href="/financeiro/contratos?status=vigentes" compact />
          <StatCard
            label="Vencido"
            value={money(kpis.overdue.value, hidden)}
            count={kpis.overdue.count > 0 ? plural(kpis.overdue.count, "cobrança") : "nenhuma cobrança"}
            icon={<AlertCircle />}
            tone={kpis.overdue.count > 0 ? "danger" : "success"}
            delta={delta(kpis.overdue, "money", vsLabel, "danger", "success", hidden)}
            hint={kpis.overdue.count > 0 ? "Passou do vencimento e não foi pago" : "Tudo em dia"}
            href={link("financeiro.cobrancas.ver", "/financeiro/cobrancas?aba=vencidas")}
            compact
          />
          <StatCard
            label="Aguardando assinatura"
            value={formatNumber(kpis.awaitingSignature.value)}
            icon={<PenLine />}
            tone="warning"
            delta={delta(kpis.awaitingSignature, "count", vsLabel, "warning", "success")}
            hint="Documento gerado, assinatura pendente"
            href="/financeiro/contratos?status=assinatura"
            compact
          />
        </KpiStrip>

        <FinanceFilters
          className="mb-4"
          searchParam="q"
          searchPlaceholder="Buscar por número ou cliente"
          fields={[
            { param: "status", label: "Status", allLabel: "Todos os status", options: STATUS_OPTIONS },
            { param: "cliente", label: "Cliente", allLabel: "Todos os clientes", options: ws.facets.clients },
            { param: "responsavel", label: "Responsável", allLabel: "Todos os responsáveis", options: ws.facets.owners },
            { param: "periodo", label: "Período", allLabel: "Qualquer período", options: PERIOD_OPTIONS.map((p) => ({ value: p.value, label: p.label })) },
          ]}
        />

        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="flex min-w-0 flex-col gap-4">
            <Card className="overflow-hidden">
              <CardHeader className="flex-row items-center justify-between gap-3">
                <CardTitle>Gestão de contratos</CardTitle>
                <span className="text-sm text-muted">
                  {ws.rows.length} de {ws.total} contrato(s)
                </span>
              </CardHeader>
              <ContractsWorkspaceTable key={JSON.stringify(filters)} rows={ws.rows} selectedId={selected?.id} />
            </Card>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <FinanceFlowCard flow={ws.flow} hideValues={hidden} />
              {caps.contracts.historyView ? <ContractMilestonesCard number={selected?.number} milestones={selected?.milestones ?? []} /> : null}
            </div>
          </div>

          {selected ? (
            <SidePanelShell explicit={Boolean(requested)} param="contrato" ariaLabel="Contrato selecionado" title={`${selected.clientName} · ${selected.number}`}>
              <ContractSidePanel key={selected.id} panel={selected} integrations={ws.integrations} />
            </SidePanelShell>
          ) : null}
        </div>
      </PageContainer>
    </FinanceAccessProvider>
  );
}
