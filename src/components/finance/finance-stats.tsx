import { AlertTriangle, BadgeCheck, CircleDollarSign, FilePlus2, FileWarning, Hourglass, PenLine, Percent } from "lucide-react";
import type { FinanceOverview } from "@/server/finance/queries";
import { formatCompetence, formatCurrency, formatNumber, formatPercent, plural } from "@/lib/format";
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

const MONTH_NAMES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/**
 * Cards da fila do Financeiro (8: duas linhas de 4 a partir do iPad, 2 colunas no celular), no padrão dos painéis:
 * cada um responde uma pergunta, diz o que conta e leva à lista que soma o mesmo número. Sem "Visualizar valores",
 * "Restrito".
 */
export function FinanceStats({ overview, canOpen = {}, className }: { overview: FinanceOverview; canOpen?: { contracts?: boolean; recurrence?: boolean; billings?: boolean; receivables?: boolean }; className?: string }) {
  const { counts } = overview;
  const hidden = overview.valuesHidden;
  // Drill-down só para as telas que o usuário abre (calculado no servidor; ausente = abre).
  const open = (key: keyof typeof canOpen, href: string) => (canOpen[key] === false ? undefined : href);
  const q = (params: string) => open("contracts", `/financeiro/contratos?${params}`);
  const month = MONTH_NAMES[Number(overview.month.slice(5, 7)) - 1] ?? formatCompetence(overview.month);
  return (
    <KpiStrip columns={4} className={className}>
      <StatCard label="Aguardando contrato" value={formatNumber(counts.contrato)} icon={<FilePlus2 />} tone={counts.contrato > 0 ? "info" : "neutral"} hint="Vendidos, falta gerar o documento" href={q("status=contrato")} compact />
      <StatCard label="Aguardando assinatura" value={formatNumber(counts.assinatura)} icon={<PenLine />} tone={counts.assinatura > 0 ? "info" : "neutral"} hint="Documento enviado, falta assinar" href={q("status=assinatura")} compact />
      <StatCard label="Aguardando pagamento" value={formatNumber(counts.pagamento)} icon={<Hourglass />} tone={counts.pagamento > 0 ? "warning" : "neutral"} hint="Assinados, à espera do pagamento para liberar" href={q("status=pagamento")} compact />
      <StatCard label="Com pendência" value={formatNumber(counts.pendencia)} icon={<FileWarning />} tone={counts.pendencia > 0 ? "danger" : "success"} hint={counts.pendencia > 0 ? "Precisam de correção para seguir" : "Nenhum contrato com pendência"} href={q("status=pendencia")} compact />
      <StatCard label={`Liberados em ${month}`} value={formatNumber(counts.liberadosMes)} icon={<BadgeCheck />} tone="success" hint="Contratos liberados para implantação" href={q("status=liberados_mes")} compact />
      <StatCard
        label="Receita mensal"
        value={money(overview.mrrActive, hidden)}
        count={plural(overview.activeContracts, "contrato ativo", "contratos ativos")}
        icon={<CircleDollarSign />}
        tone="success"
        hint={hidden ? RESTRICTED_HINT : "Mensalidades dos contratos liberados (MRR)"}
        href={open("recurrence", "/financeiro/recorrencia")}
        compact
      />
      <StatCard
        label="Vencido"
        value={money(overview.overdue.amount, hidden)}
        count={overview.overdue.count > 0 ? plural(overview.overdue.count, "cobrança") : "nenhuma cobrança"}
        icon={<AlertTriangle />}
        tone={overview.overdue.count > 0 ? "danger" : "success"}
        hint={overview.overdue.count > 0 ? "Passou do vencimento e não foi pago" : "Tudo em dia"}
        href={open("billings", "/financeiro/cobrancas?aba=vencidas")}
        compact
      />
      <StatCard
        label={`Inadimplência em ${month}`}
        value={hidden ? "Restrito" : overview.delinquency === null ? "—" : formatPercent(overview.delinquency)}
        icon={<Percent />}
        tone={delinquencyTone(overview.delinquency)}
        hint={hidden ? RESTRICTED_HINT : `Vencido ÷ faturado no mês (${formatCurrency(overview.billedMonth, true)}) · meta até 4%`}
        href={open("receivables", "/financeiro/contas-a-receber")}
        compact
      />
    </KpiStrip>
  );
}
