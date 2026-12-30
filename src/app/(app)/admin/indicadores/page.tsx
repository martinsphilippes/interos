import type { Metadata } from "next";
import { Suspense } from "react";
import { Activity, CheckCircle2, Sigma, Target } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { currentMonthKey, getKpiAdminData, listRecentMonths, monthPeriod } from "@/server/kpis/queries";
import { shortPeriodLabel } from "@/server/kpis/period";
import { hasKpiTarget, inKpiAdminSituation, unregisteredFormulas } from "@/server/kpis/schemas";
import { formatNumber, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { GoalsShortcuts } from "@/components/kpis/goals-shortcuts";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard } from "@/components/ui/stat-card";
import { KpiAdminWorkspace } from "@/components/kpis/kpi-admin-workspace";

export const metadata: Metadata = { title: "Indicadores" };

/** Administração das definições de KPI: fórmula do registro, meta, faixa, atenção, peso e ativação. */
export default async function AdminIndicadoresPage() {
  const user = await requireScreen("admin.indicadores");
  const period = monthPeriod(currentMonthKey());
  const data = await getKpiAdminData(period);

  const active = data.rows.filter((r) => inKpiAdminSituation(r, "ativos"));
  const withTarget = active.filter((r) => hasKpiTarget(r.definition));
  const withoutTarget = data.rows.filter((r) => inKpiAdminSituation(r, "sem-meta")).length;
  const achieved = data.rows.filter((r) => inKpiAdminSituation(r, "atingidos")).length;
  // Mesma conta da seção "Fórmulas ainda sem indicador" (antes o cartão contava diferente da lista).
  const available = unregisteredFormulas(
    data.rows.map((r) => r.definition),
    data.formulas,
  ).length;
  const month = shortPeriodLabel(period);
  const snapshotMonths = listRecentMonths(3)
    .reverse()
    .map((p) => ({ value: p.key, label: p.label }));

  return (
    <PageContainer size="full">
      <PageHeader
        title="Indicadores"
        description="Indicadores que o sistema calcula: cada um usa uma fórmula pronta e tem meta, sentido, faixa de atenção e peso."
        breadcrumbs={[{ label: "Administração", href: "/admin" }, { label: "Indicadores" }]}
      />
      <GoalsShortcuts current="/admin/indicadores" />

      <KpiStrip columns={4} className="mb-2">
        <StatCard
          label="Indicadores ativos"
          value={formatNumber(active.length)}
          icon={<Activity />}
          tone="info"
          hint={`Ligados agora · de ${plural(data.rows.length, "cadastrado")}`}
          href="/admin/indicadores?situacao=ativos"
          compact
        />
        <StatCard
          label="Ativos sem meta"
          value={formatNumber(withoutTarget)}
          icon={<Target />}
          tone={withoutTarget > 0 ? "warning" : "success"}
          hint={withoutTarget > 0 ? "Sem meta, o indicador fica sem status no mês" : "Nenhum ativo sem meta"}
          href="/admin/indicadores?situacao=sem-meta"
          compact
        />
        <StatCard
          label={`Metas atingidas em ${month}`}
          value={formatNumber(achieved)}
          icon={<CheckCircle2 />}
          tone={achieved > 0 ? "success" : "neutral"}
          hint={`De ${plural(withTarget.length, "ativo com meta", "ativos com meta")}`}
          href="/admin/indicadores?situacao=atingidos"
          compact
        />
        <StatCard
          label="Fórmulas ainda sem indicador"
          value={formatNumber(available)}
          icon={<Sigma />}
          tone="neutral"
          hint={available > 0 ? `Prontas para cadastrar · de ${plural(data.formulas.length, "fórmula")} do sistema` : "Todas as fórmulas do sistema já têm indicador"}
          href={available > 0 ? "#formulas-sem-indicador" : undefined}
          compact
        />
      </KpiStrip>
      <p className="mb-5 text-xs text-muted">Estes números são de todos os indicadores: não mudam com a busca nem com os filtros da lista.</p>

      <Suspense fallback={null}>
        <KpiAdminWorkspace rows={data.rows} formulas={data.formulas} owners={data.owners} periodLabel={period.label} snapshotMonths={snapshotMonths}
          canEdit={can(user, "admin.indicadores.editar")}
          canToggle={can(user, "admin.indicadores.ativar")}
          canSnapshot={can(user, "admin.indicadores.registrar-snapshot")}
        />
      </Suspense>
    </PageContainer>
  );
}
