import type { Metadata } from "next";
import { AlertTriangle, CheckCircle2, Goal, XCircle } from "lucide-react";
import { requireScreen } from "@/server/auth/session";
import { currentMonthKey, getGoalsBoard, listRecentMonths, monthPeriod, parsePeriod } from "@/server/kpis/queries";
import type { KpiStatus } from "@/server/kpis/schemas";
import { monthName } from "@/server/kpis/period-text";
import { formatNumber } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { GoalsShortcuts } from "@/components/kpis/goals-shortcuts";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard } from "@/components/ui/stat-card";
import { GoalsWorkspace } from "@/components/kpis/goals-workspace";
import { PeriodSelect } from "@/components/kpis/period-select";

export const metadata: Metadata = { title: "Metas" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Metas mensais por indicador (empresa, departamento, colaborador) com o valor atual calculado pelo motor. Metas
 * visíveis pelo escopo da tela (performance.metas); criar/editar/remover/copiar pelas chaves de ação, calculadas no
 * servidor (getGoalsBoard) e revalidadas nas actions.
 */
export default async function MetasPage({ searchParams }: { searchParams: SearchParams }) {
  const [user, query] = await Promise.all([requireScreen("performance.metas"), searchParams]);
  const requested = parsePeriod(query);
  // Metas são mensais: outros tipos de período caem no mês corrente.
  const period = requested.kind === "mes" ? requested : monthPeriod(currentMonthKey());
  const board = await getGoalsBoard(user, period);

  const nextMonth = monthPeriod(new Date(Date.UTC(Number(currentMonthKey().slice(0, 4)), Number(currentMonthKey().slice(5, 7)), 1)).toISOString().slice(0, 7));
  const options = [nextMonth, ...listRecentMonths(12).reverse()].map((p) => ({ value: p.key, label: p.label }));

  const achieved = board.rows.filter((r) => r.status === "atingida").length;
  const attention = board.rows.filter((r) => r.status === "atencao").length;
  const critical = board.rows.filter((r) => r.status === "critico").length;
  const noStatus = board.rows.length - achieved - attention - critical;
  // Limite de atenção dos indicadores (padrão 85% da meta); quando eles diferem, a dica fala do limite de cada um.
  const limits = Array.from(new Set(board.rows.map((r) => r.attentionPct)));
  const limit = limits.length === 1 ? `${limits[0]}%` : null;
  // O clique abre a lista exata: o quadro abaixo filtrado pela situação (?situacao=).
  const statusParam = Array.isArray(query.situacao) ? query.situacao[0] : query.situacao;
  const status: KpiStatus | null = statusParam === "atingida" || statusParam === "atencao" || statusParam === "critico" ? statusParam : null;
  const hrefFor = (s?: KpiStatus) => `/performance/metas?periodo=${encodeURIComponent(period.key)}${s ? `&situacao=${s}` : ""}`;
  const monthText = monthName(period.key);

  return (
    <PageContainer>
      <PageHeader
        title="Metas"
        description={`Metas de ${period.label.toLowerCase()} por indicador, com atingimento calculado a partir dos registros do sistema.`}
        breadcrumbs={[{ label: "Performance", href: "/performance" }, { label: "Metas" }]}
        actions={<PeriodSelect options={options} value={period.key} label="Competência" />}
      />
      <GoalsShortcuts current="/performance/metas" />

      <KpiStrip columns={4}>
        <StatCard
          label={`Metas de ${monthText}`}
          value={formatNumber(board.rows.length)}
          icon={<Goal />}
          tone="info"
          hint={noStatus > 0 ? `${formatNumber(noStatus)} ainda sem dados para avaliar` : "Empresa, departamentos e pessoas que você vê"}
          href={hrefFor()}
          compact
        />
        <StatCard label="Atingidas" value={formatNumber(achieved)} icon={<CheckCircle2 />} tone="success" hint="Chegaram a 100% da meta ou mais" href={hrefFor("atingida")} compact />
        <StatCard
          label="Em atenção"
          value={formatNumber(attention)}
          icon={<AlertTriangle />}
          tone={attention > 0 ? "warning" : "success"}
          hint={attention > 0 ? (limit ? `Entre ${limit} e 100% da meta` : "Abaixo da meta, acima do limite de atenção") : "Nenhuma meta em atenção"}
          href={hrefFor("atencao")}
          compact
        />
        <StatCard
          label="Críticas"
          value={formatNumber(critical)}
          icon={<XCircle />}
          tone={critical > 0 ? "danger" : "success"}
          hint={critical > 0 ? (limit ? `Abaixo de ${limit} da meta` : "Abaixo do limite de atenção do indicador") : "Nenhuma meta crítica"}
          href={hrefFor("critico")}
          compact
        />
      </KpiStrip>

      <GoalsWorkspace key={status ?? "todas"} board={board} status={status} clearStatusHref={hrefFor()} />
    </PageContainer>
  );
}
