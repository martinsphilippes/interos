import type { Metadata } from "next";
import Link from "next/link";
import { AlarmClock, BellRing, Building2, ChevronRight, CircleCheck, CircleX, Clock, Filter, Layers, Network, Target, Timer, TriangleAlert, UserRound } from "lucide-react";
import { can, canSeeHref, requireScreen } from "@/server/auth/session";
import { resolveDataScope } from "@/server/auth/scope";
import { EmptyState } from "@/components/ui/empty-state";
import { getSlaOverview } from "@/server/sla-report/queries";
import { SLA_ENTITY_TYPES, SLA_PRIORITIES, SLA_PRIORITY_LABELS, SLA_TYPE_LABELS, parseSlaFilters, slaHref, type SlaFilters, type SlaSituation } from "@/server/sla-report/schemas";
import { parsePeriod, periodOptions } from "@/server/kpis/queries";
import { shortPeriodLabel, type Period } from "@/server/kpis/period";
import { formatNumber, formatPercent, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { ProgressList } from "@/components/ui/progress-list";
import { StatCard } from "@/components/ui/stat-card";
import { toneForPercent } from "@/components/ui/tone";
import { PeriodSelect } from "@/components/kpis/period-select";
import { UrlSelect } from "@/components/ui/url-select";
import { SlaItemsTable } from "@/components/sla/sla-items-table";
import { SlaSearch } from "@/components/sla/sla-search";
import { SupportSlaSection } from "@/components/sla/support-sla-section";

export const metadata: Metadata = { title: "Gestão de SLA" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Campo de filtro: meia largura no celular; a partir de 640px cresce a partir de ~176px até preencher a linha. */
const FILTER_FIELD = "w-[calc(50%-0.375rem)] min-w-0 sm:w-auto sm:flex-1 sm:basis-44";
/** Valor do seletor com reticências quando não cabe; no celular sem o ícone da esquerda (mais espaço para o valor). */
const SELECT_FIT = "max-sm:[&>select]:pl-3 [&>select]:truncate";
const URL_SELECT_FIT = cn("max-sm:[&>span:not(.sr-only)]:hidden", SELECT_FIT);

/** Parte do total por extenso: "62% de 120 SLAs". */
function shareOf(n: number, total: number): string {
  return `${formatPercent(n / total)} de ${plural(total, "SLA")}`;
}

/**
 * Janela do período para o rótulo dos cartões (regra "o período sempre escrito"): "em dez/2026", "no 4º tri/2026",
 * "em 2026", "em 30 dias" e, no personalizado, "de 1 a 15/dez".
 */
function periodWindow(period: Period): string {
  if (period.kind === "30d") return "em 30 dias";
  if (period.kind === "90d") return "em 90 dias";
  const short = shortPeriodLabel(period);
  if (period.kind === "trimestre") return `no ${short}`;
  if (period.kind === "custom" && short.includes(" a ")) return `de ${short}`;
  return `em ${short}`;
}

/** Título da lista aberta pelos cartões (?situacao=). */
const SITUATION_TITLES: Record<SlaSituation, string> = { dentro: "SLAs dentro do prazo", risco: "SLAs em risco agora", violado: "SLAs violados" };

function minutesText(value: number | null): string {
  if (value === null) return "—";
  if (value < 90) return `${formatNumber(Math.round(value))} min`;
  return `${formatNumber(Math.round((value / 60) * 10) / 10)} h`;
}

function hoursText(value: number | null): string {
  if (value === null) return "—";
  if (value < 48) return `${formatNumber(Math.round(value * 10) / 10)} h`;
  return `${formatNumber(Math.round((value / 24) * 10) / 10)} dias`;
}

/**
 * Gestão de SLA (global): todas as instâncias de SLA da operação (chamados, tarefas, etapas de workflow,
 * implantação, CS e oportunidades) com estado calculado pelo motor, filtros, críticos com prazo restante ao vivo,
 * cumprimento por departamento e alerta dos que vencem na próxima hora. Com ?tipo=chamado inclui a qualidade
 * do suporte (matriz, atendentes, CSAT), antes em /suporte/sla.
 */
export default async function SlaPage({ searchParams }: { searchParams: SearchParams }) {
  const [user, query] = await Promise.all([requireScreen("operacao.sla"), searchParams]);
  const period = parsePeriod(query);
  const requested = parseSlaFilters(query);
  // Seções: painel (indicadores e listas) e qualidade dos chamados (?tipo=chamado; padrão: quem acessa o Suporte).
  const showPanel = can(user, "operacao.sla.painel.ver");
  const showSupportQuality = requested.tipo === "chamado" && can(user, "operacao.sla.qualidade-chamados.ver");
  // Editar a matriz de SLA = quem abre a aba SLA das configurações (padrão: admin).
  const canEditRules = canSeeHref(user, "/admin/configuracoes?aba=sla");
  const supportMonth = period.kind === "mes" ? period.key : undefined;
  if (!showPanel) {
    return (
      <PageContainer>
        <PageHeader title="Gestão de SLA" description={period.label} breadcrumbs={[{ label: "Operação" }, { label: "SLA" }]} />
        {showSupportQuality ? <SupportSlaSection month={supportMonth} canEditRules={canEditRules} viewer={user} /> : <EmptyState title="Painel de SLA indisponível para o seu perfil" description="Fale com o administrador se precisar acompanhar os prazos da operação." />}
      </PageContainer>
    );
  }
  // Escopo da tela (padrão: gestores = empresa, com seletor de departamento; demais = o próprio departamento).
  const scope = await resolveDataScope(user, "operacao.sla");
  const allowedDepartments = scope.kind === "empresa" ? null : (scope.departmentKeys ?? new Set([user.departmentId]));
  const lockedDepartment = allowedDepartments ? (requested.departamento && allowedDepartments.has(requested.departamento) ? requested.departamento : user.departmentId) : undefined;
  const filters: SlaFilters = allowedDepartments ? { ...requested, departamento: lockedDepartment } : requested;
  const data = await getSlaOverview(period, filters);
  const { counts, compliance, targets } = data;
  const base = {
    periodo: typeof query.periodo === "string" ? query.periodo : undefined,
    departamento: filters.departamento,
    responsavel: filters.responsavel,
    cliente: filters.cliente,
    prioridade: filters.prioridade,
    tipo: filters.tipo,
    q: filters.q,
  };
  const complianceTone = compliance.rate === null ? "neutral" : compliance.rate >= targets.compliance ? "success" : compliance.rate >= targets.compliance - 0.1 ? "warning" : "danger";
  const listMode = filters.janela === "1h" ? "1h" : filters.situacao ? "situacao" : filters.lista === "todos" ? "todos" : "criticos";
  const hasFilters = Boolean(filters.departamento || filters.responsavel || filters.cliente || filters.prioridade || filters.tipo || filters.q);
  const when = periodWindow(period);
  const responseTarget = targets.responseMinutes !== null ? ` · meta ${minutesText(targets.responseMinutes)}` : "";
  const resolutionTarget = targets.resolutionHours !== null ? ` · meta ${hoursText(targets.resolutionHours)}` : "";
  const listTitle =
    listMode === "1h"
      ? "SLAs que vencem na próxima hora"
      : listMode === "situacao" && filters.situacao
        ? `${SITUATION_TITLES[filters.situacao]}${filters.situacao === "risco" ? "" : ` ${when}`} (${formatNumber(data.listed.length)})`
        : listMode === "todos"
          ? "Todos os SLAs do período"
          : "SLAs críticos";

  const listTabs = [
    {
      key: "criticos",
      label: `Críticos (${data.critical.length})`,
      href: slaHref({ ...base }),
    },
    {
      key: "1h",
      label: `Vencem em 1h (${data.dueNextHour.length})`,
      href: slaHref({ ...base, janela: "1h" }),
    },
    {
      key: "todos",
      label: `Todos (${counts.total})`,
      href: slaHref({ ...base, lista: "todos" }),
    },
  ];

  return (
    <PageContainer>
      <PageHeader
        title="Gestão de SLA"
        description={`Monitore prazos, riscos e violações em tempo real · ${period.label}${data.current ? "" : " (período fechado)"}`}
        breadcrumbs={[{ label: "Operação" }, { label: "SLA" }]}
        actions={
          canEditRules ? (
            <Button asChild variant="outline" className="h-11 md:h-9">
              <Link href="/admin/configuracoes?aba=sla">
                <Timer /> Regras de SLA
              </Link>
            </Button>
          ) : null
        }
      />

      {/*
        Celular: 2 colunas sem o ícone à esquerda (o rótulo já diz o campo), para o valor caber ("Dezembro de 2026");
        valor longo termina em reticências. A partir de 640px os campos crescem até preencher cada linha (sem sobra
        à direita) e a busca divide a última linha com os demais.
      */}
      <FilterBar
        actions={
          hasFilters ? (
            <Button asChild variant="ghost" className="h-11 md:h-9">
              <Link href={slaHref({ periodo: base.periodo })}>Limpar filtros</Link>
            </Button>
          ) : null
        }
      >
        <FilterField label="Período" className={FILTER_FIELD}>
          <PeriodSelect options={periodOptions(12)} value={period.key} className={cn("w-full min-w-0 sm:min-w-[190px]", "max-sm:[&>svg:first-of-type]:hidden", SELECT_FIT)} />
        </FilterField>
        <FilterField label="Departamento" className={FILTER_FIELD}>
          <UrlSelect
            param="departamento"
            label="Departamento"
            value={filters.departamento ?? ""}
            allLabel="Todos"
            options={data.options.departments}
            icon={<Building2 />}
            clear={["lista", "janela", "situacao"]}
            disabled={Boolean(allowedDepartments)}
            className={URL_SELECT_FIT}
          />
        </FilterField>
        <FilterField label="Responsável" className={FILTER_FIELD}>
          <UrlSelect param="responsavel" label="Responsável" value={filters.responsavel ?? ""} allLabel="Todos" options={data.options.owners} icon={<UserRound />} className={URL_SELECT_FIT} />
        </FilterField>
        <FilterField label="Cliente" className={FILTER_FIELD}>
          <UrlSelect param="cliente" label="Cliente" value={filters.cliente ?? ""} allLabel="Todos" options={data.options.clients} icon={<Network />} className={URL_SELECT_FIT} />
        </FilterField>
        <FilterField label="Prioridade" className={FILTER_FIELD}>
          <UrlSelect
            param="prioridade"
            label="Prioridade"
            value={filters.prioridade ?? ""}
            allLabel="Todas"
            options={SLA_PRIORITIES.map((p) => ({
              value: p,
              label: SLA_PRIORITY_LABELS[p],
            }))}
            icon={<Filter />}
            className={URL_SELECT_FIT}
          />
        </FilterField>
        <FilterField label="Tipo de processo" className={FILTER_FIELD}>
          <UrlSelect
            param="tipo"
            label="Tipo de processo"
            value={filters.tipo ?? ""}
            allLabel="Todos"
            options={SLA_ENTITY_TYPES.map((t) => ({
              value: t,
              label: SLA_TYPE_LABELS[t],
            }))}
            icon={<Layers />}
            className={URL_SELECT_FIT}
          />
        </FilterField>
        <FilterField label="Busca" className="w-full min-w-0 sm:w-auto sm:flex-1 sm:basis-64">
          <SlaSearch value={filters.q ?? ""} />
        </FilterField>
      </FilterBar>

      <KpiStrip columns={6} mobileColumns={2} className="mb-2 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard
          compact
          label={`Dentro do prazo ${when}`}
          value={formatNumber(counts.onTime)}
          icon={<CircleCheck />}
          tone="success"
          valueTone
          hint={counts.total > 0 ? `${shareOf(counts.onTime, counts.total)} · inclui em atenção e pausados` : "Nenhum SLA no período"}
          href={slaHref({ ...base, situacao: "dentro" })}
        />
        <StatCard
          compact
          label="Em risco agora"
          value={formatNumber(counts.atRisk)}
          icon={<TriangleAlert />}
          tone={counts.atRisk > 0 ? "warning" : "success"}
          valueTone={counts.atRisk > 0}
          hint={counts.atRisk > 0 ? `${shareOf(counts.atRisk, counts.total)} · em aberto, perto de vencer` : "Nenhum SLA perto de vencer"}
          href={slaHref({ ...base, situacao: "risco" })}
        />
        <StatCard
          compact
          label={`Violados ${when}`}
          value={formatNumber(counts.violated)}
          icon={<CircleX />}
          tone={counts.violated > 0 ? "danger" : "success"}
          valueTone={counts.violated > 0}
          hint={counts.violated > 0 ? `${shareOf(counts.violated, counts.total)} · abertos vencidos ou concluídos com atraso` : "Nenhum SLA com o prazo vencido"}
          href={slaHref({ ...base, situacao: "violado" })}
        />
        {/* Base diferente da de "Dentro do prazo": só o que já pode ser avaliado (concluído ou com o prazo vencido). */}
        <StatCard
          compact
          label={`Cumprimento ${when}`}
          value={formatPercent(compliance.rate)}
          icon={<Target />}
          tone={complianceTone}
          valueTone
          hint={
            compliance.evaluated > 0
              ? `${formatNumber(compliance.met)} de ${plural(compliance.evaluated, "concluído ou vencido", "concluídos ou vencidos")} no prazo · meta ${formatPercent(targets.compliance)}`
              : `Nenhum SLA concluído ou vencido ainda · meta ${formatPercent(targets.compliance)}`
          }
        />
        <StatCard
          compact
          label={`Tempo de 1ª resposta ${when}`}
          value={minutesText(data.response.avgMinutes)}
          icon={<Clock />}
          tone="purple"
          hint={data.response.count > 0 ? `Média de ${plural(data.response.count, "resposta")}${responseTarget}` : "Nenhuma 1ª resposta no período"}
        />
        <StatCard
          compact
          label={`Tempo de resolução ${when}`}
          value={hoursText(data.resolution.avgHours)}
          icon={<AlarmClock />}
          tone="info"
          hint={data.resolution.count > 0 ? `Média de ${plural(data.resolution.count, "concluído")}, em horas corridas${resolutionTarget}` : "Nenhum SLA concluído no período"}
        />
      </KpiStrip>
      <p className="mb-5 text-xs text-muted">
        {hasFilters
          ? "No filtro: os indicadores contam só os SLAs do período e dos filtros escolhidos acima."
          : "Os indicadores contam todos os SLAs da operação no período escolhido acima."}
      </p>

      <div className="mb-6 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card className="overflow-hidden">
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 pb-3">
              <CardTitle>{listTitle}</CardTitle>
              <nav aria-label="Lista de SLAs" className="flex flex-wrap gap-1">
                {listTabs.map((t) => (
                  <Link
                    key={t.key}
                    href={t.href}
                    aria-current={listMode === t.key ? "page" : undefined}
                    className={cn(
                      "inline-flex min-h-9 items-center rounded-lg px-3 text-[13px] font-medium transition-colors",
                      listMode === t.key ? "bg-brand text-white" : "text-muted hover:bg-surface-hover hover:text-foreground",
                    )}
                  >
                    {t.label}
                  </Link>
                ))}
              </nav>
            </CardHeader>
            <CardContent className="px-0 pb-0 pt-0">
              <SlaItemsTable
                items={listMode === "criticos" ? data.listed.slice(0, 12) : data.listed.slice(0, 200)}
                emptyTitle={
                  listMode === "1h"
                    ? "Nenhum SLA vence na próxima hora"
                    : listMode === "situacao"
                      ? "Nenhum SLA nesta situação com estes filtros"
                      : listMode === "todos"
                        ? "Nenhum SLA no período com estes filtros"
                        : "Nenhum SLA em risco ou violado"
                }
                emptyDescription={listMode === "criticos" ? "Tudo dentro do prazo com os filtros atuais." : undefined}
              />
            </CardContent>
            {listMode === "criticos" && data.critical.length > 12 ? (
              <div className="flex justify-center border-t border-border py-3">
                <Link href={slaHref({ ...base, lista: "todos" })} className="inline-flex min-h-[44px] items-center gap-1 text-sm font-medium text-brand-fg hover:text-brand-hover md:min-h-0">
                  Ver todos <ChevronRight className="size-4" aria-hidden />
                </Link>
              </div>
            ) : listMode === "criticos" ? (
              <div className="flex justify-center border-t border-border py-3">
                <Link href={slaHref({ ...base, lista: "todos" })} className="inline-flex min-h-[44px] items-center gap-1 text-sm font-medium text-brand-fg hover:text-brand-hover md:min-h-0">
                  Ver todos os {formatNumber(counts.total)} SLAs do período <ChevronRight className="size-4" aria-hidden />
                </Link>
              </div>
            ) : null}
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Por responsável</CardTitle>
            </CardHeader>
            <CardContent className="pt-1">
              <ProgressList
                layout="stacked"
                className="[&>ul]:grid [&>ul]:gap-x-8 md:[&>ul]:grid-cols-2"
                emptyText="Nenhum SLA avaliado no período."
                items={data.byOwner.slice(0, 8).map((d) => ({
                  key: d.key,
                  label: d.label,
                  value: d.rate === null ? 0 : d.rate * 100,
                  display: d.rate === null ? "sem avaliação" : formatPercent(d.rate),
                  tone: toneForPercent(d.rate === null ? null : d.rate * 100, targets.compliance * 100, targets.compliance * 100 - 10),
                  hint: `${plural(d.total, "SLA")} · ${plural(d.violated, "violado")} · ${formatNumber(d.atRisk)} em risco`,
                  href: slaHref({ ...base, responsavel: d.key }),
                }))}
              />
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Desempenho por departamento</CardTitle>
            </CardHeader>
            <CardContent className="pt-1">
              <ProgressList
                layout="stacked"
                emptyText="Nenhum SLA avaliado no período."
                items={data.byDepartment.map((d) => ({
                  key: d.key,
                  label: d.label,
                  value: d.rate === null ? 0 : d.rate * 100,
                  display: d.rate === null ? "sem avaliação" : formatPercent(d.rate),
                  tone: toneForPercent(d.rate === null ? null : d.rate * 100, targets.compliance * 100, targets.compliance * 100 - 10),
                  hint: `${formatNumber(d.met)} de ${formatNumber(d.evaluated)} no prazo · ${plural(d.violated, "violado")} · ${formatNumber(d.atRisk)} em risco`,
                  href: slaHref({ ...base, departamento: d.key }),
                }))}
              />
            </CardContent>
          </Card>
          {/* "Cumprimento geral" (anel) saiu: repetia o cartão de cumprimento do topo. */}
          <Link
            href={slaHref({ ...base, janela: "1h" })}
            className={cn(
              "flex flex-col items-center justify-center gap-2 rounded-xl border p-4 text-center shadow-card transition-colors",
              data.dueNextHour.length > 0 ? "border-danger/35 bg-danger-soft hover:bg-danger-soft/80" : "border-border bg-surface hover:bg-surface-hover",
            )}
          >
            <span className={cn("inline-flex size-11 items-center justify-center rounded-full", data.dueNextHour.length > 0 ? "bg-danger/20 text-danger-fg" : "bg-surface-hover text-muted")}>
              <BellRing className="size-5" aria-hidden />
            </span>
            <span className={cn("text-3xl font-semibold tabular-nums", data.dueNextHour.length > 0 ? "text-danger-fg" : "text-foreground")}>{formatNumber(data.dueNextHour.length)}</span>
            <span className="text-sm text-foreground">{data.dueNextHour.length === 1 ? "SLA vence na próxima hora" : "SLAs vencem na próxima hora"}</span>
            <span className="inline-flex items-center gap-0.5 text-[13px] font-medium text-brand-fg">
              Ver a lista <ChevronRight className="size-4" aria-hidden />
            </span>
          </Link>
        </div>
      </div>

      <p className="mb-6 text-xs text-muted">
        Dentro do prazo inclui itens em atenção e pausados (aguardando cliente) e os concluídos no prazo. Violados inclui os vencidos em aberto e os concluídos com atraso. Cumprimento = concluídos
        no prazo ÷ (concluídos no período + em aberto com prazo vencido no período). Tempos médios em horas corridas desde o início do SLA.
      </p>

      {filters.tipo === "chamado" && showSupportQuality ? <SupportSlaSection month={supportMonth} canEditRules={canEditRules} viewer={user} /> : null}
    </PageContainer>
  );
}
