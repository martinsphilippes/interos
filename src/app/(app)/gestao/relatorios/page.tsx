import type { Metadata } from "next";
import { Lock } from "lucide-react";
import { can, canSeeHref, currentUserFor, requireScreen } from "@/server/auth/session";
import { buildReport, canAccessReport, getReportFilterOptions, listReportsForUser, reportAllowedUserIds, reportExportKey } from "@/server/reports/build";
import { isReportKey, readReportFilters, type ReportKey } from "@/server/reports/definitions";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ReportCatalog } from "@/components/reports/report-catalog";
import { ReportFiltersForm } from "@/components/reports/report-filters";
import { ExportButtons, ReportPreview } from "@/components/reports/report-preview";
import { ScheduleButton, ScheduleList, type SchedulePerson } from "@/components/reports/report-schedules";
import { canScheduleReport, listReportSchedules, periodKindOf } from "@/server/reports/schedules";
import { isConnected } from "@/server/integrations/status";
import { currentMonthKey, listRecentMonths, monthPeriod } from "@/server/kpis/period";
import { list } from "@/server/db";
import { COLLECTIONS, type User } from "@/domain/types";

export const metadata: Metadata = { title: "Relatórios" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Central de Relatórios: catálogo (departamentais da planilha + operacionais), filtros, prévia com totais e
 * exportação CSV/XLSX/PDF. Tela gestao.relatorios (aberta a todos enquanto o módulo Gestão estiver ativo); cada
 * relatório é uma seção (gestao.relatorios.<tipo>.ver — padrão: gestores, diretoria e admin veem todos;
 * colaboradores, os do seu departamento). O conteúdo e os colaboradores oferecidos no filtro seguem o escopo da tela
 * (buildReport/allowedUserIds); os botões de exportação só aparecem com gestao.relatorios.exportar e a chave de
 * exportação do tipo (a API revalida e devolve 401/403).
 */
export default async function ReportsPage({ searchParams }: { searchParams: SearchParams }) {
  const [user, query] = await Promise.all([requireScreen("gestao.relatorios"), searchParams]);
  const reports = listReportsForUser(user);
  if (reports.length === 0) {
    return (
      <PageContainer size="narrow">
        <PageHeader title="Relatórios" breadcrumbs={[{ label: "Gestão" }, { label: "Relatórios" }]} />
        <EmptyState icon={<Lock />} title="Sem relatórios disponíveis" description="Seu perfil não tem relatórios liberados." />
      </PageContainer>
    );
  }

  const requested = one(query.tipo);
  const fallback: ReportKey = user.isDirector && reports.some((r) => r.key === "diretoria") ? "diretoria" : (reports.find((r) => r.department === user.departmentId)?.key ?? reports[0].key);
  const selected: ReportKey = isReportKey(requested) && canAccessReport(user, requested) ? requested : fallback;
  const [data, options] = await Promise.all([buildReport(selected, readReportFilters(query), user), reportAllowedUserIds(user).then((ids) => getReportFilterOptions(ids))]);
  const def = data.definition;

  // Filtros travados pelo escopo (Tarefas: o próprio departamento; Comissões: as próprias), calculados em buildReport.
  const locked = data.locked;
  const canExport = can(user, "gestao.relatorios.exportar") && can(user, reportExportKey(selected));
  const users = def.group === "departamental" && def.department ? options.users.filter((u) => u.departmentId === def.department) : options.users;

  // Envio agendado: quem pode agendar vê o botão e os próprios envios; os destinatários oferecidos são só quem vê o tipo.
  const canSchedule = canScheduleReport(user, selected);
  const [schedules, people] = await Promise.all([
    can(user, "gestao.relatorios.agendar") ? listReportSchedules(user) : Promise.resolve([]),
    canSchedule ? schedulePeople(selected) : Promise.resolve([] as SchedulePerson[]),
  ]);
  const fixedFilters = Object.fromEntries(Object.entries(data.effective).filter(([k, v]) => k !== "de" && k !== "ate" && v)) as Record<string, string>;
  // Competências do filtro mensal (seletor em português no lugar do campo de mês nativo): 5 anos para trás e 12 meses à
  // frente (contas a pagar parceladas e recorrentes já nascem com competência futura), mais as que vierem na URL fora
  // disso, para o valor escolhido nunca sumir do seletor.
  const [nowYear, nowMonth] = currentMonthKey().split("-").map(Number);
  const lastMonthKey = new Date(Date.UTC(nowYear, nowMonth - 1 + 12, 1)).toISOString().slice(0, 7);
  const monthKeys = new Set(listRecentMonths(72, lastMonthKey).map((p) => p.key));
  for (const value of [data.effective.de, data.effective.ate]) {
    const key = value?.slice(0, 7);
    if (key && /^\d{4}-(0[1-9]|1[0-2])$/.test(key)) monthKeys.add(key);
  }
  const monthOptions = [...monthKeys]
    .sort()
    .reverse()
    .map((key) => ({ value: key, label: monthPeriod(key).label }));

  return (
    <PageContainer size="full" className="max-w-[1600px]">
      <PageHeader title="Relatórios" description="Os mesmos números dos dashboards, prontos para exportar." breadcrumbs={[{ label: "Gestão", href: canSeeHref(user, "/gestao") ? "/gestao" : undefined }, { label: "Relatórios" }]} />

      {/* Catálogo em coluna lateral só em telas largas: até lá ele fica acima e a prévia usa a largura toda. */}
      <div className="grid grid-cols-1 gap-5 2xl:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="min-w-0">
          <ReportCatalog reports={reports} selected={selected} />
        </aside>

        <div className="flex min-w-0 flex-col gap-5">
          <Card>
            {/* Os botões ficam ao lado da descrição só quando cabem numa linha; senão descem para baixo dela. */}
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-[1_1_22rem]">
                <CardTitle>Relatório de {def.title}</CardTitle>
                <CardDescription className="mt-1">
                  {def.description} {data.filters.map((f) => `${f.label}: ${f.value}`).join(" · ")}
                </CardDescription>
              </div>
              {canExport || canSchedule ? (
                <div className="flex flex-wrap gap-2">
                  {canExport ? <ExportButtons data={data} /> : null}
                  {canSchedule ? <ScheduleButton reportKey={selected} title={def.title} periodKind={periodKindOf(selected)} filters={fixedFilters} people={people} emailReady={isConnected("email")} /> : null}
                </div>
              ) : null}
            </CardHeader>
            <CardContent className="border-t border-border pt-4">
              <ReportFiltersForm
                key={`${selected}-${JSON.stringify(data.effective)}`}
                reportKey={selected}
                filters={def.filters}
                values={data.effective}
                locked={locked}
                options={{ users, clients: options.clients, products: options.products, departments: options.departments, status: def.statusOptions ?? [], entities: options.entities, events: options.events }}
                months={monthOptions}
                collaboratorLabel={def.collaboratorLabel}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                Prévia <span className="rounded-full bg-surface-hover px-2 py-0.5 text-xs font-medium tabular-nums text-muted">{data.rows.length}</span>
              </CardTitle>
              <CardDescription>{data.periodLabel}</CardDescription>
            </CardHeader>
            <CardContent className="pt-0">
              <ReportPreview data={data} />
            </CardContent>
          </Card>

          {schedules.length ? (
            <Card>
              <CardHeader>
                <CardTitle>Envios agendados</CardTitle>
                <CardDescription>{user.isAdmin ? "Todos os envios agendados da empresa." : "Os relatórios que você agendou."}</CardDescription>
              </CardHeader>
              <CardContent className="pt-0">
                <ScheduleList rows={schedules} />
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </PageContainer>
  );
}

/** Pessoas ativas que podem ver o relatório (destinatários possíveis do envio agendado). */
async function schedulePeople(key: ReportKey): Promise<SchedulePerson[]> {
  const all = (await list<User>(COLLECTIONS.users)).filter((u) => u.active !== false);
  const out: SchedulePerson[] = [];
  for (const u of all) if (canAccessReport(await currentUserFor(u), key)) out.push({ id: u.id, name: u.name, email: Boolean(u.email) });
  return out.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}
