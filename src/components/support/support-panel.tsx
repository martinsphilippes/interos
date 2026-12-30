import { AlarmClock, CheckCircle2, Hourglass, Inbox, Layers, MessageSquareWarning, PauseCircle, Repeat, ShieldAlert, Smile } from "lucide-react";
import type { SupportOptions, SupportOverview } from "@/server/support/queries";
import { formatNumber, formatPercent, plural } from "@/lib/format";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard } from "@/components/ui/stat-card";
import { csatTone } from "./format";
import { TicketsTable } from "./tickets-table";
import type { TicketFilterState } from "./filters";

/**
 * Painel de qualidade da Central (?view=painel): indicadores de fila, SLA, satisfação (CSAT) e reincidência com
 * drill-down para a lista de chamados, e a fila em tabela com filtros.
 */
export interface SupportPanelLinks {
  /** /suporte/chamados (drill-down dos indicadores). */
  tickets: boolean;
  /** /sla?tipo=chamado (CSAT e SLA da qualidade). */
  csat: boolean;
}

/**
 * Links calculados no servidor (canSeeHref); sem a tela de destino o indicador não vira link. Cada link abre a lista que
 * soma o número do cartão: no escopo "minha", `atendente=fila` (os meus e os em aberto sem atendente, a mesma conta da
 * fila); a reincidência conta só os atribuídos a quem vê (`atendente=meus`).
 */
export function SupportPanel({ overview, options, currentUserId, filters, links = { tickets: true, csat: true } }: { overview: SupportOverview; options: SupportOptions; currentUserId: string; filters: TicketFilterState; links?: SupportPanelLinks }) {
  const { stats } = overview;
  const team = overview.scope === "equipe";
  const mine = team ? "" : "&atendente=fila";
  const mineAssigned = team ? "" : "&atendente=meus";
  const list = (qs: string) => (links.tickets ? `/suporte/chamados?${qs}` : undefined);
  const csatTarget = stats.csatTarget.toFixed(1).replace(".", ",");
  // Duas linhas de 5 indicadores (fila agora · qualidade): sem buraco na última linha em nenhum tamanho.
  return (
    <>
      <KpiStrip columns={5} className="mb-3 md:mb-4">
        <StatCard
          compact
          label="Novos"
          value={formatNumber(stats.open)}
          icon={<Inbox />}
          tone={stats.open > 0 ? "info" : "success"}
          href={list(`status=aberto,reaberto${mine}`)}
          hint={stats.open > 0 ? "Novos e reabertos aguardando atendimento" : "Nenhum aguardando atendimento"}
        />
        <StatCard
          compact
          label="Em atendimento"
          value={formatNumber(stats.inProgress)}
          icon={<Hourglass />}
          tone="info"
          href={list(`status=em_atendimento${mine}`)}
          hint={stats.inProgress > 0 ? "Sendo atendidos agora" : "Nenhum em atendimento agora"}
        />
        <StatCard
          compact
          label="Aguardando cliente"
          value={formatNumber(stats.waiting)}
          icon={<PauseCircle />}
          tone="neutral"
          href={list(`status=aguardando_cliente${mine}`)}
          hint={stats.waiting > 0 ? "Esperando o cliente, com o SLA pausado" : "Nenhum esperando o cliente"}
        />
        <StatCard
          compact
          label="SLA em risco"
          value={formatNumber(stats.atRisk)}
          icon={<AlarmClock />}
          tone={stats.atRisk > 0 ? "warning" : "success"}
          href={list(`sla=em_risco${mine}`)}
          hint={stats.atRisk > 0 ? "Prazo de solução perto de vencer" : "Nenhum perto de vencer o prazo"}
        />
        <StatCard
          compact
          label="SLA violado"
          value={formatNumber(stats.breached)}
          icon={<ShieldAlert />}
          tone={stats.breached > 0 ? "danger" : "success"}
          href={list(`sla=violado${mine}`)}
          hint={stats.breached > 0 ? "Prazo de solução já vencido" : "Nenhum com o prazo vencido"}
        />
      </KpiStrip>
      <KpiStrip columns={5} className="mb-2">
        <StatCard
          compact
          label="1ª resposta pendente"
          value={formatNumber(stats.responsePending)}
          icon={<MessageSquareWarning />}
          tone={stats.responsePending > 0 ? "warning" : "success"}
          href={list(`resposta=pendente${mine}`)}
          hint={stats.responsePending > 0 ? "Em aberto, ainda sem a primeira resposta" : "Nenhum sem a primeira resposta"}
        />
        <StatCard
          compact
          label="Resolvidos hoje"
          value={formatNumber(stats.resolvedToday)}
          icon={<CheckCircle2 />}
          tone={stats.resolvedToday > 0 ? "success" : "neutral"}
          href={list(`status=resolvido,fechado&periodo=hoje${mine}`)}
          hint={stats.resolvedToday > 0 ? "Resolvidos ou fechados hoje" : "Nenhum resolvido hoje"}
        />
        <StatCard
          compact
          label="Satisfação no mês"
          value={stats.csatAverage !== undefined ? stats.csatAverage.toFixed(1).replace(".", ",") : "—"}
          icon={<Smile />}
          tone={csatTone(stats.csatAverage, stats.csatTarget)}
          href={links.csat ? "/sla?tipo=chamado#csat" : undefined}
          hint={stats.csatCount > 0 ? `Nota média (CSAT) de ${plural(stats.csatCount, "avaliação", "avaliações")} · meta ${csatTarget}` : "Nenhuma avaliação no mês"}
        />
        <StatCard
          compact
          label="Reincidência do mês"
          value={stats.reopenRate !== undefined ? formatPercent(stats.reopenRate) : "—"}
          icon={<Repeat />}
          tone={stats.reopenRate === undefined ? "neutral" : stats.reopenRate <= stats.reopenTarget ? "success" : "danger"}
          href={list(`reaberto=1&periodo=mes${mineAssigned}`)}
          hint={
            stats.resolvedMonth > 0
              ? `${plural(stats.reopenedMonth, "reaberto")} de ${plural(stats.resolvedMonth, "resolvido")} · meta até ${formatPercent(stats.reopenTarget)}`
              : "Nenhum chamado resolvido no mês"
          }
        />
        {/* Era "Backlog": é a soma de três cartões acima, e o cartão diz isso. */}
        <StatCard compact label="Em aberto (total)" value={formatNumber(stats.backlog)} icon={<Layers />} tone="neutral" href={list(`status=abertos${mine}`)} hint="Soma de novos, em atendimento e aguardando cliente" />
      </KpiStrip>
      <p className="mb-6 text-xs text-muted">
        {team ? "Números da equipe" : "Números da sua fila (seus chamados e os ainda sem atendente)"}; os filtros da tabela abaixo não mudam estes números.
      </p>

      <h2 className="mb-3 text-base font-semibold">Fila de atendimento</h2>
      <TicketsTable rows={overview.rows} mode="fila" team={options.team} products={options.products} currentUserId={currentUserId} canAssume={options.capabilities.assume} initialFilters={filters} />
    </>
  );
}
