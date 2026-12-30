import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Award, Building2, ClipboardX, Gauge, History, ListChecks, Target, Timer, Workflow } from "lucide-react";
import { ACCESS_DENIED_REDIRECT, can, canSeeHref, getCurrentUser, requireScreen } from "@/server/auth/session";
import { getMemberName, getTeamMemberView, memberAccess } from "@/server/management/queries";
import { parseFocus, type FocusKey } from "@/server/management/schemas";
import { parsePeriod, periodOptions } from "@/server/kpis/queries";
import { periodPhrase } from "@/server/kpis/period-text";
import { STALLED_STEP_DAYS } from "@/server/management/schemas";
import { formatPercent, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Avatar } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard } from "@/components/ui/stat-card";
import { PeriodSelect } from "@/components/kpis/period-select";
import { RedistributeButton } from "@/components/management/redistribute-dialog";
import { BonusSummary, ClientList, EventList, ScorecardGrid, SlaList, StepList, TaskList } from "@/components/management/member-sections";

type Params = Promise<{ userId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Título da aba (A30): o nome só é lido depois de checar a seção e o escopo do colaborador. */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const [{ userId }, user] = await Promise.all([params, getCurrentUser()]);
  if (!user || !can(user, "gestao.dashboard.colaborador.ver")) return { title: "Colaborador" };
  if ((await memberAccess(user, userId)) !== "ok") return { title: "Colaborador" };
  const name = await getMemberName(userId);
  return { title: name ? `${name} · Equipe` : "Colaborador" };
}

function FocusCard({ active, id, title, description, icon, children, className }: { active: boolean; id: string; title: string; description?: string; icon: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <Card id={id} className={cn("scroll-mt-20", active && "border-brand ring-2 ring-brand/20", className)}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 [&_svg]:size-4 [&_svg]:text-muted">
          {icon} {title}
        </CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className="pt-0">{children}</CardContent>
    </Card>
  );
}

/**
 * Visão do colaborador para o gestor (seção gestao.dashboard.colaborador.ver): tarefas, SLAs, etapas, clientes,
 * scorecard, bônus e histórico. Colaborador fora do escopo do dashboard = acesso negado (A29); redistribuir exige
 * gestao.dashboard.atribuir.
 */
export default async function TeamMemberPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const [{ userId }, query, user] = await Promise.all([params, searchParams, requireScreen("gestao.dashboard.colaborador.ver")]);
  const period = parsePeriod(query);
  const focus = parseFocus(query.foco);
  const access = await memberAccess(user, userId);
  if (access === "denied") redirect(ACCESS_DENIED_REDIRECT);
  if (access === "not-found") notFound();
  const view = await getTeamMemberView(user, userId, period);
  if (!view) notFound();
  const { member, tasks } = view;
  const card = view.scorecard;
  const openTasks = [...tasks.overdue, ...tasks.open, ...tasks.waiting].map((t) => ({ id: t.id, title: t.title, dueLabel: t.dueLabel, overdue: t.overdue, clientName: t.clientName, priority: t.priority }));
  const slaRisk = view.slas.filter((s) => s.view.state === "em_risco" || s.view.state === "violado").length;
  const slaViolated = view.slas.filter((s) => s.view.state === "violado").length;
  const openCount = tasks.overdue.length + tasks.open.length + tasks.waiting.length;
  const stalled = view.steps.filter((s) => s.stalled).length;
  const critical = view.clients.filter((c) => c.critical.length > 0).length;
  const back = (f?: FocusKey) => `/gestao/equipe/${member.id}${f ? `?foco=${f}` : ""}`;

  return (
    <PageContainer>
      <PageHeader
        title={member.name}
        description={`${member.jobTitle ?? member.roleLabel} · ${member.departmentLabel}${member.managerName ? ` · gestor: ${member.managerName}` : ""} · ${period.label}`}
        breadcrumbs={[{ label: "Gestão", href: "/gestao" }, { label: "Equipe", href: focus ? `/gestao?foco=${focus}` : "/gestao" }, { label: member.name }]}
        badge={<Avatar name={member.name} src={member.avatarUrl} size="sm" className="order-first" />}
        actions={
          <>
            <PeriodSelect options={periodOptions()} value={period.key} />
            {view.canRedistribute ? <RedistributeButton size="md" from={{ id: member.id, name: member.name }} tasks={openTasks} targets={view.reassignTargets} /> : null}
            {/* Link estilizado como botão (sem Slot/asChild): com o payload grande desta página, o filho do Slot
                chegava como referência lazy do stream RSC e o Radix lançava "Slot failed to slot onto its children". */}
            {canSeeHref(user, "/performance") ? (
              <Link href={`/performance?usuario=${member.id}`} className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-9")}>
                <Gauge /> Desempenho
              </Link>
            ) : null}
          </>
        }
      />

      {/* Os cinco primeiros são o estado de agora; só as metas seguem o Período. */}
      <KpiStrip columns={6}>
        <StatCard
          compact
          label="Tarefas atrasadas"
          value={tasks.overdue.length}
          icon={<ClipboardX />}
          tone={tasks.overdue.length > 0 ? "danger" : "success"}
          hint={tasks.overdue.length > 0 ? "Abertas com o prazo vencido, agora" : "Nenhuma tarefa atrasada"}
          href={`${back("atrasadas")}#tarefas`}
        />
        <StatCard
          compact
          label="Tarefas abertas"
          value={openCount}
          icon={<ListChecks />}
          tone="info"
          hint={openCount > 0 ? `Agora · inclui ${plural(tasks.overdue.length, "atrasada", "atrasadas")} e ${plural(tasks.waiting.length, "aguardando", "aguardando")}` : "Nenhuma tarefa aberta"}
          href={`${back()}#tarefas`}
        />
        <StatCard
          compact
          label="SLAs em risco ou violados"
          value={slaRisk}
          icon={<Timer />}
          tone={slaRisk > 0 ? "danger" : "success"}
          hint={slaRisk > 0 ? `Agora · ${plural(slaViolated, "já violado", "já violados")}` : "Nenhum SLA em risco"}
          href={`${back("sla")}#slas`}
        />
        <StatCard
          compact
          label="Etapas paradas"
          value={stalled}
          icon={<Workflow />}
          tone={stalled > 0 ? "warning" : "success"}
          hint={stalled > 0 ? `Agora · ${STALLED_STEP_DAYS}+ dias sem andar, aprovação ou SLA violado` : "Nenhuma etapa parada"}
          href={`${back("etapas")}#etapas`}
        />
        <StatCard
          compact
          label="Clientes críticos"
          value={critical}
          icon={<Building2 />}
          tone={critical > 0 ? "danger" : "success"}
          hint={critical > 0 ? "Agora · saúde em risco, chamado crítico ou cobrança vencida" : "Nenhum cliente crítico"}
          href={`${back("clientes")}#clientes`}
        />
        <StatCard
          compact
          label={`Metas ${periodPhrase(period)}`}
          value={formatPercent(card?.overallAttainment)}
          icon={<Target />}
          tone={card?.overallAttainment === null || card?.overallAttainment === undefined ? "neutral" : card.overallAttainment >= 1 ? "success" : "warning"}
          href={`${back("metas")}#metas`}
          hint={card && card.withTarget > 0 ? `Atingimento médio · ${card.achieved} de ${card.withTarget} atingidas` : "Sem metas no período"}
        />
      </KpiStrip>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <FocusCard id="tarefas" active={focus === "atrasadas"} title="Tarefas" icon={<ListChecks />} description="Cada tarefa abre no drawer; cliente e processo levam à origem.">
            <div className="flex flex-col gap-4">
              <div>
                <p className="label-caps text-danger-fg">Atrasadas ({tasks.overdue.length})</p>
                <TaskList tasks={tasks.overdue} empty="Nenhuma tarefa atrasada." />
              </div>
              <div>
                <p className="label-caps">Em aberto ({tasks.open.length})</p>
                <TaskList tasks={tasks.open} empty="Nenhuma tarefa em aberto no prazo." />
              </div>
              <div>
                <p className="label-caps">Aguardando ({tasks.waiting.length})</p>
                <TaskList tasks={tasks.waiting} empty="Nenhuma tarefa aguardando." />
              </div>
              <details>
                <summary className="flex min-h-[44px] cursor-pointer items-center text-sm text-muted hover:text-foreground">Concluídas em {period.label.toLowerCase()} ({tasks.completed.length})</summary>
                <TaskList tasks={tasks.completed} empty="Nenhuma tarefa concluída no período." />
              </details>
            </div>
          </FocusCard>

          <FocusCard id="metas" active={focus === "metas"} title="Scorecard" icon={<Target />} description={card ? `Atingimento médio ${formatPercent(card.overallAttainment)} · ${card.achieved} de ${card.withTarget} metas atingidas` : undefined}>
            <ScorecardGrid scorecard={card} />
          </FocusCard>

          <FocusCard id="etapas" active={focus === "etapas"} title="Etapas de workflow" icon={<Workflow />} description="Etapas abertas sob responsabilidade do colaborador; paradas primeiro.">
            <StepList steps={view.steps} />
          </FocusCard>

          <FocusCard id="clientes" active={focus === "clientes"} title="Clientes" icon={<Building2 />} description="Carteira, chamados e etapas abertas; críticos primeiro.">
            <ClientList clients={view.clients} />
          </FocusCard>
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <FocusCard id="slas" active={focus === "sla"} title="SLAs ativos" icon={<Timer />} description="Mais urgentes primeiro.">
            <SlaList slas={view.slas} />
          </FocusCard>

          {view.bonus ? (
            <FocusCard id="bonus" active={false} title="Bônus projetado" icon={<Award />} description={period.label}>
              <BonusSummary bonus={view.bonus} />
              {canSeeHref(user, "/performance/bonus") ? (
                <Link href="/performance/bonus" className={cn(buttonVariants({ variant: "link" }), "mt-3")}>
                  Ver detalhamento
                </Link>
              ) : null}
            </FocusCard>
          ) : null}

          <FocusCard id="historico" active={false} title="Histórico recente" icon={<History />}>
            <EventList events={view.events} />
          </FocusCard>
        </div>
      </div>
    </PageContainer>
  );
}
