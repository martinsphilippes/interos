import { AlertTriangle, BadgeCheck, CircleDollarSign, FilePlus2, FileWarning, Hourglass, PenLine, Percent } from "lucide-react";
import type { FinanceOverview } from "@/server/finance/queries";
import { formatCompetence, formatCurrency, formatNumber, formatPercent } from "@/lib/format";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard } from "@/components/ui/stat-card";
import { money, RESTRICTED_HINT } from "./values";

/** Inadimplência: meta da empresa ≤ 4% (atenção até 6%), conforme a planilha de relatórios do Financeiro. */
function delinquencyTone(value: number | null): "success" | "warning" | "danger" | "neutral" {
  if (value === null) return "neutral";
  if (value <= 0.04) return "success";
  if (value <= 0.06) return "warning";
  return "danger";
}

/**
 * Cards da fila do Financeiro (8: duas linhas de 4 a partir do iPad, 2 colunas no celular). Cada card leva à lista já
 * filtrada (drill-down). Sem "Visualizar valores", "Restrito".
 */
export function FinanceStats({ overview, canOpen = {}, className }: { overview: FinanceOverview; canOpen?: { contracts?: boolean; recurrence?: boolean; billings?: boolean; receivables?: boolean }; className?: string }) {
  const { counts } = overview;
  const hidden = overview.valuesHidden;
  // Drill-down só para as telas que o usuário abre (calculado no servidor; ausente = abre).
  const open = (key: keyof typeof canOpen, href: string) => (canOpen[key] === false ? undefined : href);
  const q = (params: string) => open("contracts", `/financeiro/contratos?${params}`);
  return (
    <KpiStrip columns={4} className={className}>
      <StatCard label="Aguardando contrato" value={formatNumber(counts.contrato)} icon={<FilePlus2 />} tone={counts.contrato > 0 ? "info" : "neutral"} href={q("status=contrato")} compact />
      <StatCard label="Aguardando assinatura" value={formatNumber(counts.assinatura)} icon={<PenLine />} tone={counts.assinatura > 0 ? "info" : "neutral"} href={q("status=assinatura")} compact />
      <StatCard label="Aguardando pagamento" value={formatNumber(counts.pagamento)} icon={<Hourglass />} tone={counts.pagamento > 0 ? "warning" : "neutral"} hint="Assinados, à espera de cobrança/pagamento" href={q("status=pagamento")} compact />
      <StatCard label="Com pendência" value={formatNumber(counts.pendencia)} icon={<FileWarning />} tone={counts.pendencia > 0 ? "danger" : "success"} href={q("status=pendencia")} compact />
      <StatCard label="Liberados no mês" value={formatNumber(counts.liberadosMes)} icon={<BadgeCheck />} tone="success" hint={formatCompetence(overview.month)} href={q("status=liberados_mes")} compact />
      <StatCard label="MRR ativo" value={money(overview.mrrActive, hidden)} icon={<CircleDollarSign />} tone="success" hint={`${overview.activeContracts} contrato(s) liberado(s)`} href={open("recurrence", "/financeiro/recorrencia")} compact />
      <StatCard
        label="Vencidos"
        value={money(overview.overdue.amount, hidden)}
        icon={<AlertTriangle />}
        tone={overview.overdue.count > 0 ? "danger" : "success"}
        hint={`${overview.overdue.count} cobrança(s) vencida(s)`}
        href={open("billings", "/financeiro/cobrancas?status=vencida")}
        compact
      />
      <StatCard
        label="Inadimplência"
        value={hidden ? "Restrito" : overview.delinquency === null ? "—" : formatPercent(overview.delinquency)}
        icon={<Percent />}
        tone={delinquencyTone(overview.delinquency)}
        hint={hidden ? RESTRICTED_HINT : `Vencido ÷ faturado no mês (${formatCurrency(overview.billedMonth, true)})`}
        href={open("receivables", "/financeiro/contas-a-receber")}
        compact
      />
    </KpiStrip>
  );
}
