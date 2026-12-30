import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, Ban, CalendarClock, CalendarDays, CheckCircle2, ListChecks, ListTodo, Repeat, Search, UserRound, X } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { scopeOf } from "@/server/accountant-portal/scope";
import { TASKS_PAGE_SIZE, getTaskBoard } from "@/server/accountant-portal/tasks";
import { changeTasksAction, createTaskAction, setClientOwnersAction } from "@/server/accountant-portal/task-actions";
import { publishFilesAction } from "@/server/accountant-portal/client-app-actions";
import { hasApp } from "@/server/accountant-portal/client-app";
import { changeFilesAction, createShareAction } from "@/server/accountant-portal/drive-actions";
import { addDays, isDayKey, isMonthKey, monthOf } from "@/domain/partners/bank-calendar";
import { OFFICE_DEPARTMENTS, OFFICE_DEPARTMENT_LABELS } from "@/domain/partners/office-clients";
import { NO_ONE, TASK_SITUATIONS, TASK_SITUATION_LABELS, brDate, monthName, onTimePct, type TaskSituation } from "@/domain/partners/office-tasks";
import { dateKey, formatNumber } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard } from "@/components/ui/stat-card";
import { UrlSelect } from "@/components/ui/url-select";
import type { Tone } from "@/components/ui/tone";
import { FilterChips } from "@/components/portal-contador/filter-chips";
import { MonthNav, ViewNav } from "@/components/portal-contador/page-nav";
import { NewTaskButton } from "@/components/portal-contador/task-dialogs";
import { TaskList } from "@/components/portal-contador/task-list";
import { TaskCalendar, TeamBoard } from "@/components/portal-contador/task-views";
import { UrlSearch } from "@/components/ui/url-nav";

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

  const scope = scopeOf(ctx);
  const [board, publish] = await Promise.all([
    getTaskBoard(scope, { month, q, department, who: who === EVERYONE ? undefined : who, routineId, clientId, situation, day, page: Number(one(sp.pagina)) || 1 }),
    canPortal(ctx, "contador.app.publicar") ? hasApp(scope) : false,
  ]);

  const state = { mes: month === thisMonth ? undefined : month, q: q || undefined, depto: department, quem: who === defaultWho ? undefined : who, rotina: routineId, cliente: clientId, situacao: situation, dia: day, visao: view === "lista" ? undefined : view };
  const href = (patch: Partial<Record<keyof typeof state, string | undefined>>) => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...state, ...patch })) if (v) query.set(k, v);
    return query.size ? `${PATH}?${query}` : PATH;
  };
  // Cartões (padrão dos painéis). No mês corrente, "Em aberto" inclui os três ao lado (e o cartão diz isso). Num mês que já
  // passou, toda aberta está atrasada: o cartão "Em aberto" repetiria "Atrasadas" e sai; num mês à frente, nada atrasou.
  const current = month === thisMonth;
  const cards: TaskSituation[] = current ? ["atrasada", "hoje", "semana", "aberta", "concluida"] : month < thisMonth ? ["atrasada", "concluida", "dispensada"] : ["aberta", "concluida", "dispensada"];
  const pct = onTimePct(board.stats);
  const name = monthName(month, board.today);
  const shortDay = (key: string) => brDate(key).slice(0, 5);
  const cardLabels: Record<TaskSituation, string> = {
    atrasada: current ? "Atrasadas" : `Atrasadas de ${name}`,
    hoje: "Vencem hoje",
    semana: `Vencem até ${shortDay(addDays(board.today, 7))}`,
    aberta: current ? "Em aberto" : `Em aberto em ${name}`,
    concluida: `Concluídas de ${name}`,
    dispensada: `Dispensadas de ${name}`,
  };
  const n = board.stats;
  const cardHints: Record<TaskSituation, string> = {
    atrasada: n.atrasada === 0 ? "Nenhuma atrasada" : current ? "Prazo vencido, de qualquer mês" : `Prazo em ${name}, ainda abertas`,
    hoje: n.hoje === 0 ? "Nada vence hoje" : `Prazo em ${shortDay(board.today)}, ainda abertas`,
    semana: "Próximos 7 dias, sem as de hoje",
    aberta: current ? "Prazo no mês, atrasadas e próximos 7 dias" : `Prazo em ${name}, ainda abertas`,
    concluida: pct === null ? `Prazo em ${name}` : `Pontualidade ${pct}%: no prazo sobre concluídas e atrasadas`,
    dispensada: `Prazo em ${name}, sem precisar fazer`,
  };
  // Os cartões seguem os filtros de responsável, busca, departamento, rotina e cliente: quem executa abre nas próprias
  // tarefas, e o cartão diz isso (antes os números mudavam sem aviso).
  const whoNote = who === EVERYONE ? "" : who === ctx.user.id ? "só as suas" : who === NO_ONE ? "sem responsável" : `de ${board.people.find((p) => p.id === who)?.name.split(" ")[0] ?? "outra pessoa"}`;
  const cardNote = [whoNote, q || department || routineId || clientId ? "no filtro" : ""].filter(Boolean).join(", ");
  const cardHint = (s: TaskSituation) => (cardNote ? `${cardHints[s]} · ${cardNote}` : cardHints[s]);
  const cardTone = (s: TaskSituation): Tone => (s === "atrasada" ? (n.atrasada > 0 ? "danger" : "success") : s === "hoje" ? (n.hoje > 0 ? "warning" : "success") : CARDS[s].tone);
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
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <MonthNav month={month} hrefOf={(mes) => href({ mes: mes === thisMonth ? undefined : mes, dia: undefined })} />
              {month !== thisMonth ? (
                <Link href={href({ mes: undefined, dia: undefined })} className="text-sm text-brand-fg hover:underline">
                  Voltar ao mês atual
                </Link>
              ) : null}
            </div>
            <ViewNav views={views.map((v) => ({ key: v, label: VIEW_LABELS[v], active: view === v, href: href({ visao: v === "lista" ? undefined : v, dia: undefined }) }))} />
          </div>

          {view !== "equipe" ? (
            // No celular, uma faixa que rola de lado: a lista aparece sem passar por uma tela de cartões.
            <FilterChips
              className="sm:hidden"
              label="Situação das tarefas"
              chips={cards.map((s) => ({ key: s, label: TASK_SITUATION_LABELS[s], count: board.stats[s], active: situation === s, alert: s === "atrasada", href: href({ situacao: situation === s ? undefined : s }) }))}
            />
          ) : null}
          {view !== "equipe" ? (
            <KpiStrip columns={cards.length as 3 | 5} className="max-sm:hidden">
              {cards.map((s) => (
                <StatCard
                  key={s}
                  compact
                  label={cardLabels[s]}
                  value={formatNumber(board.stats[s])}
                  icon={CARDS[s].icon}
                  tone={cardTone(s)}
                  valueTone={(s === "atrasada" || s === "hoje") && board.stats[s] > 0}
                  hint={cardHint(s)}
                  href={href({ situacao: situation === s ? undefined : s })}
                  className={situation === s ? "border-brand" : undefined}
                />
              ))}
            </KpiStrip>
          ) : null}

          <div role="group" aria-label="Filtros" className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <div className="col-span-2">
              <UrlSearch value={q} label="Buscar tarefa ou cliente" className="sm:w-64" />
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
                  ? { change: canPortal(ctx, "contador.documentos.organizar") ? changeFilesAction : undefined, share: canPortal(ctx, "contador.documentos.compartilhar") ? createShareAction : undefined, publish: publish ? publishFilesAction : undefined }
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
