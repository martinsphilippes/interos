import { AlarmClock, CalendarX2, CircleDollarSign, Gauge, PauseCircle, Percent, Receipt, Trophy } from "lucide-react";
import type { CurrentUser } from "@/domain/types";
import Link from "next/link";
import { can, canSeeHref } from "@/server/auth/session";
import { getSalesOverview } from "@/server/sales/queries";
import { monthName } from "@/server/kpis/period-text";
import { formatCompetence, formatCurrency, formatDateTime, formatNumber, formatPercent, plural } from "@/lib/format";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { Progress } from "@/components/ui/progress";
import { StatCard } from "@/components/ui/stat-card";
import { CommissionSimulator } from "@/components/sales/commission-simulator";
import { ContactNowList } from "@/components/sales/contact-now-list";
import { REVENUE_TYPE_LABELS, REVENUE_TYPES } from "@/components/sales/model";
import { FunnelChart, WonHistoryChart } from "@/components/sales/sales-charts";
import { AgentSuggestions } from "@/components/automations/agent-suggestions";

function progressTone(att: number | null): "success" | "warning" | "danger" | "secondary" {
  if (att === null) return "secondary";
  if (att >= 1) return "success";
  if (att >= 0.85) return "warning";
  return "danger";
}

export interface PanelSections {
  /** Meta, comissão do mês e simulador (vendas.central.comissao.ver). */
  commission: boolean;
  /** Sugestões do assistente comercial (vendas.central.sugestoes.ver). */
  suggestions: boolean;
}

/**
 * Visão "Painel" da Central de Vendas (?view=painel): metas, comissão, simulador, funil e histórico de
 * ganhos e varredura. Todo número vem do banco; os cards levam à lista de oportunidades já filtrada (quando o
 * usuário vê a tela Oportunidades). Seções negadas não são lidas nem renderizadas.
 */
export async function SalesPanelView({ user, escopo, sections }: { user: CurrentUser; escopo?: string; sections: PanelSections }) {
  const data = await getSalesOverview(user, escopo, { commission: sections.commission });
  const { stats, commission } = data;
  const team = data.scope.kind === "equipe";
  const canDrill = can(user, "vendas.oportunidades.ver");
  // Atalhos da gestão comercial para a tela única de regras (Financeiro › Comissões › Regras) e a remuneração variável.
  const shortcuts = [
    { href: "/financeiro/comissoes/regras", label: "Regras de comissão" },
    { href: "/financeiro/remuneracao-variavel", label: "Remuneração variável" },
  ].filter((l) => canSeeHref(user, l.href));

  const drill = (params: Record<string, string>) => {
    if (!canDrill) return undefined;
    const qs = new URLSearchParams(params);
    if (data.sellerParam) qs.set("vendedor", data.sellerParam);
    return `/vendas/oportunidades?${qs.toString()}`;
  };
  const month = monthName(data.competence);
  const perMonth = (value: number) => `${formatCurrency(value)}/mês`;
  // Lista das ganhas do mês: soma o card "Vendas ganhas" e é a base da conversão e do valor médio.
  const wonList = drill({ situacao: "ganhas", filtro: "ganhas_mes" });

  return (
    <>
      <p className="-mt-2 mb-4 text-sm text-muted">
        {data.scope.label} · {formatCompetence(data.competence)}
      </p>
      {/* Duas linhas: o funil agora (4) e o resultado do mês (3); 2 colunas no celular. */}
      <KpiStrip columns={4} className="mb-3 md:mb-4">
        <StatCard
          label="Oportunidades abertas"
          value={`${formatCurrency(stats.pipelineMonthly, true)}/mês`}
          count={plural(stats.openCount, "oportunidade")}
          hint={`Todas as etapas, agora · + ${formatCurrency(stats.pipelineSetup)} de adesão`}
          icon={<CircleDollarSign />}
          tone="info"
          href={drill({})}
          compact
        />
        <StatCard
          label="Retornos atrasados"
          value={formatNumber(stats.overdueCount)}
          icon={<AlarmClock />}
          tone={stats.overdueCount > 0 ? "danger" : "success"}
          hint={stats.overdueCount > 0 ? `Próxima ação já venceu · ${perMonth(stats.overdueMonthly)}` : "Nenhum retorno atrasado"}
          href={drill({ filtro: "atrasadas" })}
          compact
        />
        <StatCard
          label="Sem próxima ação"
          value={formatNumber(stats.noNextActionCount)}
          icon={<CalendarX2 />}
          tone={stats.noNextActionCount > 0 ? "danger" : "success"}
          hint={stats.noNextActionCount > 0 ? `Abertas sem retorno marcado · ${perMonth(stats.noNextActionMonthly)}` : "Nenhuma aberta sem próxima ação"}
          href={drill({ filtro: "sem_proxima" })}
          compact
        />
        <StatCard
          label="Paradas"
          value={formatNumber(stats.stalledCount)}
          icon={<PauseCircle />}
          tone={stats.stalledCount > 0 ? "warning" : "success"}
          hint={stats.stalledCount > 0 ? `Sem atividade há ${data.settings.diasSemMovimentoParaParada}+ dias · ${perMonth(stats.stalledMonthly)}` : `Nenhuma sem atividade há ${data.settings.diasSemMovimentoParaParada}+ dias`}
          href={drill({ filtro: "paradas" })}
          compact
        />
      </KpiStrip>
      <KpiStrip columns={3} className="mb-6">
        <StatCard
          label={`Vendas ganhas em ${month}`}
          value={formatNumber(stats.wonMonthCount)}
          icon={<Trophy />}
          tone="success"
          hint={`${perMonth(stats.wonMonthMonthly)} + ${formatCurrency(stats.wonMonthSetup)} de adesão`}
          href={wonList}
          compact
        />
        <StatCard
          label={`Conversão em ${month}`}
          value={stats.conversion === null ? "—" : formatPercent(stats.conversion)}
          icon={<Percent />}
          hint={stats.createdMonthCount > 0 ? `Ganhas ÷ criadas no mês: ${stats.wonMonthCount} ÷ ${stats.createdMonthCount}` : "Nenhuma oportunidade criada no mês"}
          href={wonList}
          compact
        />
        <StatCard
          label="Valor médio por venda"
          value={stats.avgTicket === null ? "—" : `${formatCurrency(stats.avgTicket)}/mês`}
          count={stats.wonMonthCount > 0 ? plural(stats.wonMonthCount, "venda ganha", "vendas ganhas") : undefined}
          icon={<Receipt />}
          hint={`Mensalidade média das ganhas em ${month}`}
          href={wonList}
          compact
        />
      </KpiStrip>

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <Card className={sections.commission ? "lg:col-span-2" : "lg:col-span-3"}>
          <CardHeader>
            <CardTitle>Contatar agora</CardTitle>
            <CardDescription>Follow-up vencido, sem próxima ação, paradas e quentes de valor alto — nesta ordem.</CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <ContactNowList items={data.contactNow} showOwner={team} />
          </CardContent>
        </Card>

        {sections.commission ? (
          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Gauge className="size-4 text-muted" /> Meta do mês
                </CardTitle>
                <CardDescription>Vendido por tipo de receita {team ? "(soma da equipe)" : ""}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4 pt-0">
                {REVENUE_TYPES.map((t) => {
                  const att = commission.attainment[t];
                  return (
                    <div key={t}>
                      <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                        <span>{REVENUE_TYPE_LABELS[t]}</span>
                        <span className="tabular-nums text-muted">
                          <span className="font-semibold text-foreground">{formatCurrency(commission.sold[t])}</span>
                          {commission.goals[t] > 0 ? ` / ${formatCurrency(commission.goals[t])}` : " · sem meta"}
                        </span>
                      </div>
                      <Progress value={att === null ? 0 : att * 100} tone={progressTone(att)} showValue={att !== null} aria-label={`Atingimento ${REVENUE_TYPE_LABELS[t]}`} />
                    </div>
                  );
                })}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Comissão do mês</CardTitle>
                <CardDescription>Calculada nas vendas ganhas em {formatCompetence(data.competence)}</CardDescription>
              </CardHeader>
              <CardContent className="pt-0">
                <dl className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg bg-surface-hover p-2">
                    <dt className="text-xs text-muted">Prevista</dt>
                    <dd className="font-semibold tabular-nums">{formatCurrency(commission.commission.prevista)}</dd>
                  </div>
                  <div className="rounded-lg bg-success-soft p-2">
                    <dt className="text-xs text-success-fg">Liberada</dt>
                    <dd className="font-semibold tabular-nums">{formatCurrency(commission.commission.liberada)}</dd>
                  </div>
                  <div className="rounded-lg bg-info-soft p-2">
                    <dt className="text-xs text-info-fg">Futura</dt>
                    <dd className="font-semibold tabular-nums">{formatCurrency(commission.commission.futura)}</dd>
                  </div>
                </dl>
                <p className="mt-2 text-xs text-muted">Prevista: adesão/hardware aguardando pagamento. Futura: recorrência liberada na parcela definida na regra.</p>
                {shortcuts.length ? (
                  <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {shortcuts.map((l) => (
                      <Link key={l.href} href={l.href} className="font-medium text-brand-fg hover:underline">
                        {l.label} →
                      </Link>
                    ))}
                  </p>
                ) : null}
              </CardContent>
            </Card>
          </div>
        ) : null}
      </div>

      {!team && sections.suggestions ? <AgentSuggestions kind="comercial" subjectId={user.id} title="Sugestões do assistente comercial" className="mb-6" /> : null}

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Funil por etapa</CardTitle>
            <CardDescription>Oportunidades abertas (quantidade; valores no detalhe)</CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <FunnelChart data={data.funnel} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Vendas ganhas — últimos 6 meses</CardTitle>
            <CardDescription>Mensalidade vendida por mês</CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <WonHistoryChart data={data.wonHistory} />
          </CardContent>
        </Card>
      </div>

      {sections.commission ? (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>Simulador de comissão</CardTitle>
            <CardDescription>Quanto rende um negócio com as regras vigentes.</CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <CommissionSimulator rules={data.rules} />
          </CardContent>
        </Card>
      ) : null}

      <p className="text-xs text-muted">
        Varredura de follow-up: {data.lastSweep.ranAt ? `última execução ${formatDateTime(data.lastSweep.ranAt)}` : "ainda não executada"}
        {data.lastSweep.result ? ` · ${data.lastSweep.result.followupTasksCreated} tarefas criadas, ${data.lastSweep.result.stalledFlagged} paradas sinalizadas` : ""}. Roda automaticamente no máximo 1× por hora ao abrir a Central.
      </p>
    </>
  );
}
