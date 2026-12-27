import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, Ban, CalendarClock, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, ListChecks, ListTodo, Repeat, Search, UserRound, X } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { scopeOf } from "@/server/accountant-portal/scope";
import { TASKS_PAGE_SIZE, getTaskBoard } from "@/server/accountant-portal/tasks";
import { changeTasksAction, createTaskAction, setClientOwnersAction } from "@/server/accountant-portal/task-actions";
import { changeFilesAction, createShareAction } from "@/server/accountant-portal/drive-actions";
import { addMonths, isDayKey, isMonthKey, monthOf } from "@/domain/partners/bank-calendar";
import { OFFICE_DEPARTMENTS, OFFICE_DEPARTMENT_LABELS } from "@/domain/partners/office-clients";
import { NO_ONE, TASK_SITUATIONS, TASK_SITUATION_LABELS, brDate, monthLabel, onTimePct, type TaskSituation } from "@/domain/partners/office-tasks";
import { dateKey, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard } from "@/components/ui/stat-card";
import { UrlSelect } from "@/components/ui/url-select";
import type { Tone } from "@/components/ui/tone";
import { NewTaskButton } from "@/components/portal-contador/task-dialogs";
import { TaskList, TaskSearch } from "@/components/portal-contador/task-list";
import { TaskCalendar, TeamBoard } from "@/components/portal-contador/task-views";

export const metadata: Metadata = { title: "Tarefas" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const oneOf = <T extends string>(v: string | string[] | undefined, options: readonly T[]): T | undefined => options.find((o) => o === one(v));

const PATH = "/portal-contador/tarefas";
const EVERYONE = "todos";
const VIEWS = ["lista", "calendario", "equipe"] as const;
const VIEW_LABELS: Record<(typeof VIEWS)[number], string> = { lista: "Lista", calendario: "Calendário", equipe: "Equipe" };

const CARDS: Record<TaskSituation, { icon: React.ReactNode; tone: Tone }> = {
  atrasada: { icon: <AlertTriangle />, tone: "danger" },
  hoje: { icon: <CalendarClock />, tone: "warning" },
  semana: { icon: <CalendarDays />, tone: "info" },
  aberta: { icon: <ListTodo />, tone: "neutral" },
  concluida: { icon: <CheckCircle2 />, tone: "success" },
  dispensada: { icon: <Ban />, tone: "neutral" },
};

/**
 * TaskInter: as tarefas do escritório no mês (seção 8.2). Tudo o que filtra fica na URL. Quem executa abre nas próprias
 * tarefas; quem coordena ou consulta, nas de todos.
 */
export default async function PortalContadorTarefas({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePortalScreen("contador.tarefas");
  const sp = await searchParams;
  const thisMonth = monthOf(dateKey(new Date()));
  const month = isMonthKey(one(sp.mes) ?? "") ? one(sp.mes)! : thisMonth;
  const canWork = canPortal(ctx, "contador.tarefas.executar");
  const canConfigure = canPortal(ctx, "contador.tarefas.configurar");
  const canTeam = canPortal(ctx, "contador.tarefas.equipe.ver");
  const views = VIEWS.filter((v) => v !== "equipe" || canTeam);
  const view = oneOf(sp.visao, views) ?? "lista";
  const defaultWho = ctx.role === "operador" ? ctx.user.id : EVERYONE;
  const who = (one(sp.quem) ?? "").slice(0, 200) || defaultWho;
  const q = (one(sp.q) ?? "").slice(0, 100);
  const department = oneOf(sp.depto, OFFICE_DEPARTMENTS);
  const routineId = one(sp.rotina)?.slice(0, 200) || undefined;
  const clientId = one(sp.cliente)?.slice(0, 300) || undefined;
  const situation = oneOf(sp.situacao, TASK_SITUATIONS);
  const day = view === "calendario" && isDayKey(one(sp.dia) ?? "") && monthOf(one(sp.dia)!) === month ? one(sp.dia) : undefined;

  const board = await getTaskBoard(scopeOf(ctx), { month, q, department, who: who === EVERYONE ? undefined : who, routineId, clientId, situation, day, page: Number(one(sp.pagina)) || 1 });

  const state = { mes: month === thisMonth ? undefined : month, q: q || undefined, depto: department, quem: who === defaultWho ? undefined : who, rotina: routineId, cliente: clientId, situacao: situation, dia: day, visao: view === "lista" ? undefined : view };
  const href = (patch: Partial<Record<keyof typeof state, string | undefined>>) => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...state, ...patch })) if (v) query.set(k, v);
    return query.size ? `${PATH}?${query}` : PATH;
  };
  const cards: TaskSituation[] = month === thisMonth ? ["atrasada", "hoje", "semana", "aberta", "concluida"] : ["atrasada", "aberta", "concluida", "dispensada"];
  const pct = onTimePct(board.stats);
  const clientName = clientId ? (board.clients.find((c) => c.id === clientId)?.name ?? "cliente") : "";
  const chips = [
    clientId ? { label: clientName, off: { cliente: undefined } } : null,
    situation ? { label: TASK_SITUATION_LABELS[situation], off: { situacao: undefined } } : null,
    day ? { label: `Dia ${brDate(day)}`, off: { dia: undefined } } : null,
  ].filter((c) => c !== null);
  const filtered = Boolean(q || department || routineId || clientId || situation || day);

  return (
    <PageContainer>
      <PageHeader
        title="Tarefas"
        description={`O que o escritório ${ctx.office.name} precisa entregar, com prazo e responsável.`}
        actions={
          <>
            {canPortal(ctx, "contador.tarefas.rotinas.ver") ? (
              <Button asChild variant="outline">
                <Link href={`${PATH}/rotinas`}>
                  <Repeat /> Rotinas
                </Link>
              </Button>
            ) : null}
            {canWork ? <NewTaskButton officeId={ctx.office.id} today={board.today} clients={board.clients} people={board.people} models={board.models} clientId={clientId} create={createTaskAction} /> : null}
          </>
        }
      />
      {!board.any && !board.hasRoutines ? (
        <Card>
          <EmptyState
            icon={<ListChecks />}
            title="Monte a agenda do escritório em poucos cliques"
            description={canConfigure ? "Escolha as rotinas prontas (DAS, folha, eSocial, DCTFWeb e outras). As tarefas de cada cliente aparecem sozinhas, com o prazo certo." : "O responsável do escritório ainda não escolheu as rotinas. Quando escolher, as tarefas de cada cliente aparecem aqui sozinhas."}
            action={
              canConfigure ? (
                <Button asChild>
                  <Link href={`${PATH}/rotinas`}>Escolher as rotinas</Link>
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <nav aria-label="Mês" className="flex items-center gap-1">
              <Button asChild variant="outline" size="icon">
                <Link href={href({ mes: addMonths(month, -1), dia: undefined })} aria-label={`Mês anterior: ${monthLabel(addMonths(month, -1))}`}>
                  <ChevronLeft />
                </Link>
              </Button>
              <span className="min-w-40 text-center text-sm font-semibold text-foreground first-letter:uppercase">{monthLabel(month)}</span>
              <Button asChild variant="outline" size="icon">
                <Link href={href({ mes: addMonths(month, 1), dia: undefined })} aria-label={`Próximo mês: ${monthLabel(addMonths(month, 1))}`}>
                  <ChevronRight />
                </Link>
              </Button>
              {month !== thisMonth ? (
                <Link href={href({ mes: undefined, dia: undefined })} className="ml-2 text-sm text-brand-fg hover:underline">
                  Voltar ao mês atual
                </Link>
              ) : null}
            </nav>
            <nav aria-label="Visão" className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-surface-muted p-0.5">
              {views.map((v) => (
                <Link
                  key={v}
                  href={href({ visao: v === "lista" ? undefined : v, dia: undefined })}
                  aria-current={view === v ? "page" : undefined}
                  className={cn("rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors", view === v ? "bg-brand text-white" : "text-muted hover:bg-surface-hover hover:text-foreground")}
                >
                  {VIEW_LABELS[v]}
                </Link>
              ))}
            </nav>
          </div>

          {view !== "equipe" ? (
            // No celular, uma faixa que rola de lado: a lista aparece sem passar por uma tela de cartões.
            <nav aria-label="Situação das tarefas" className="mb-3 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] sm:hidden">
              {cards.map((s) => (
                <Link
                  key={s}
                  href={href({ situacao: situation === s ? undefined : s })}
                  aria-current={situation === s ? "true" : undefined}
                  className={cn("inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm", situation === s ? "border-brand bg-brand-soft text-brand-fg" : "border-border bg-surface text-muted")}
                >
                  <b className={cn("tabular-nums", s === "atrasada" && board.stats[s] ? "text-danger-fg" : "text-foreground")}>{formatNumber(board.stats[s])}</b>
                  {TASK_SITUATION_LABELS[s]}
                </Link>
              ))}
            </nav>
          ) : null}
          {view !== "equipe" ? (
            <KpiStrip columns={cards.length as 4 | 5} className="max-sm:hidden">
              {cards.map((s) => (
                <StatCard
                  key={s}
                  compact
                  label={TASK_SITUATION_LABELS[s]}
                  value={formatNumber(board.stats[s])}
                  icon={CARDS[s].icon}
                  tone={CARDS[s].tone}
                  valueTone={(s === "atrasada" || s === "hoje") && board.stats[s] > 0}
                  hint={s === "concluida" && pct !== null ? `Pontualidade: ${pct}%` : undefined}
                  href={href({ situacao: situation === s ? undefined : s })}
                  className={situation === s ? "border-brand" : undefined}
                />
              ))}
            </KpiStrip>
          ) : null}

          <div role="group" aria-label="Filtros" className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <div className="col-span-2">
              <TaskSearch value={q} />
            </div>
            {view !== "equipe" ? (
              <UrlSelect
                param="quem"
                className="sm:w-auto"
                label="Responsável"
                icon={<UserRound />}
                value={who}
                resetValue={defaultWho}
                clear={["pagina"]}
                options={[
                  { value: EVERYONE, label: "De todos" },
                  { value: ctx.user.id, label: "Minhas tarefas" },
                  { value: NO_ONE, label: "Sem responsável" },
                  ...board.people.filter((p) => p.id !== ctx.user.id).map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            ) : null}
            <UrlSelect param="depto" className="sm:w-auto" label="Departamento" allLabel="Todos os departamentos" value={department ?? ""} clear={["pagina"]} options={OFFICE_DEPARTMENTS.map((d) => ({ value: d, label: OFFICE_DEPARTMENT_LABELS[d] }))} />
            {board.routines.length || routineId ? <UrlSelect param="rotina" className="col-span-2 sm:w-auto sm:max-w-72" label="Rotina" allLabel="Todas as rotinas" value={routineId ?? ""} clear={["pagina"]} options={board.routines.map((r) => ({ value: r.id, label: r.name }))} /> : null}
            {chips.map((c) => (
              <Link key={c.label} href={href(c.off)} className="inline-flex items-center gap-1 justify-self-start rounded-full border border-brand/40 bg-brand-soft px-3 py-1 text-sm text-brand-fg hover:border-brand" aria-label={`Tirar o filtro ${c.label}`}>
                {c.label} <X className="size-3.5" aria-hidden />
              </Link>
            ))}
          </div>

          {view === "calendario" ? <TaskCalendar days={board.calendar} today={board.today} selected={day} hrefOf={(d) => href({ dia: d })} /> : null}
          {view === "equipe" ? (
            <TeamBoard rows={board.team} hrefOf={(id) => href({ visao: undefined, quem: id === defaultWho ? undefined : id })} />
          ) : board.rows.length ? (
            <TaskList
              key={JSON.stringify([state, board.page])}
              officeId={ctx.office.id}
              today={board.today}
              rows={board.rows}
              total={board.total}
              page={board.page}
              pageSize={TASKS_PAGE_SIZE}
              people={board.people}
              change={canWork ? changeTasksAction : undefined}
              setOwners={canConfigure ? setClientOwnersAction : undefined}
              files={
                canPortal(ctx, "contador.documentos.ver")
                  ? { change: canPortal(ctx, "contador.documentos.organizar") ? changeFilesAction : undefined, share: canPortal(ctx, "contador.documentos.compartilhar") ? createShareAction : undefined }
                  : undefined
              }
            />
          ) : (
            <Card>
              <EmptyState
                icon={filtered ? <Search /> : <CheckCircle2 />}
                title={filtered ? "Nenhuma tarefa com esses filtros" : who === ctx.user.id ? "Você não tem tarefas neste mês" : "Nenhuma tarefa neste mês"}
                action={
                  filtered || who !== EVERYONE ? (
                    <Button asChild variant="outline">
                      <Link href={href({ q: undefined, depto: undefined, rotina: undefined, cliente: undefined, situacao: undefined, dia: undefined, quem: defaultWho === EVERYONE ? undefined : EVERYONE })}>Ver as de todos</Link>
                    </Button>
                  ) : undefined
                }
              />
            </Card>
          )}
        </>
      )}
    </PageContainer>
  );
}
