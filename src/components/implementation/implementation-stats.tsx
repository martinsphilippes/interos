import { AlertTriangle, Ban, CalendarCheck, CheckCircle2, Clock, Hourglass, PauseCircle, Rocket, Timer, Zap } from "lucide-react";
import type { ImplementationOverview } from "@/server/implementation/queries";
import { dateKey, formatDateKey, formatNumber, formatPercent, plural } from "@/lib/format";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard, type StatTone } from "@/components/ui/stat-card";

/** Meta de referência: 90% no prazo e 80% ativados em 7 dias (deck "Excelência em Implantação"). */
function pctTone(value: number | null, target: number): StatTone {
  if (value === null) return "neutral";
  if (value >= target) return "success";
  if (value >= target - 0.1) return "warning";
  return "danger";
}

/**
 * Indicadores da implantação no padrão dos painéis, no escopo escolhido. Duas linhas de 5, cada uma numa KpiStrip
 * (2 por linha no celular, 3 + 2 no iPad em pé e 5 por linha nas telas largas): a situação dos projetos agora e as
 * entregas, cada cartão com o período escrito. O clique abre a lista de projetos que soma o mesmo número (mesmo
 * escopo); o tempo médio fica sem link, porque a lista não recorta os últimos 90 dias.
 */
export function ImplementationStats({ overview, scopeParam }: { overview: ImplementationOverview; scopeParam: string }) {
  const { counts } = overview;
  const q = (params: string) => `/implantacao?${params}${scopeParam ? `&escopo=${scopeParam}` : ""}#projetos`;
  // Mês corrente no fuso da operação, o mesmo de "concluídas no mês" no servidor.
  const month = formatDateKey(dateKey(new Date()), "MMMM");
  return (
    <div className="flex flex-col gap-3 md:gap-4">
      <KpiStrip columns={5} className="mb-0">
        <StatCard
          label="Aguardando início"
          value={formatNumber(counts.aguardandoInicio)}
          icon={<Hourglass />}
          tone={counts.aguardandoInicio > 0 ? "info" : "neutral"}
          hint={counts.aguardandoInicio > 0 ? "Vendidos, à espera do início agora" : "Nenhum projeto à espera do início"}
          href={q("status=aguardando_inicio")}
          compact
        />
        <StatCard
          label="Em implantação"
          value={formatNumber(counts.emImplantacao)}
          icon={<Rocket />}
          tone="info"
          hint={counts.emImplantacao > 0 ? "Em andamento agora" : "Nenhuma implantação em andamento"}
          href={q("status=em_implantacao")}
          compact
        />
        <StatCard
          label="Atrasadas"
          value={formatNumber(counts.atrasadas)}
          icon={<AlertTriangle />}
          tone={counts.atrasadas > 0 ? "danger" : "success"}
          hint={counts.atrasadas > 0 ? "Abertas com o prazo vencido, em qualquer situação" : "Nenhuma implantação atrasada"}
          href={q("atrasadas=1")}
          compact
        />
        <StatCard
          label="Bloqueadas"
          value={formatNumber(counts.bloqueadas)}
          icon={<Ban />}
          tone={counts.bloqueadas > 0 ? "danger" : "success"}
          hint={counts.bloqueadas > 0 ? "Paradas agora por um bloqueio interno" : "Nenhuma implantação bloqueada"}
          href={q("status=bloqueada")}
          compact
        />
        <StatCard
          label="Aguardando cliente"
          value={formatNumber(counts.aguardandoCliente)}
          icon={<PauseCircle />}
          tone={counts.aguardandoCliente > 0 ? "warning" : "neutral"}
          hint={counts.aguardandoCliente > 0 ? "Esperando o cliente, com o prazo pausado" : "Nenhuma esperando o cliente"}
          href={q("status=aguardando_cliente")}
          compact
        />
      </KpiStrip>
      <KpiStrip columns={5} className="mb-0">
        {/* A lista com o mesmo escopo (a tela Go-live usa o escopo dela e mostra também as quase prontas). */}
        <StatCard
          label="Prontas para go-live"
          value={formatNumber(counts.prontas)}
          icon={<CalendarCheck />}
          tone={counts.prontas > 0 ? "success" : "neutral"}
          hint={counts.prontas > 0 ? "Tarefas obrigatórias feitas, falta aprovar" : "Nenhuma pronta para o go-live agora"}
          href={q("status=pronta_para_go_live")}
          compact
        />
        <StatCard
          label={`Concluídas em ${month}`}
          value={formatNumber(counts.concluidasMes)}
          icon={<CheckCircle2 />}
          tone={counts.concluidasMes > 0 ? "success" : "neutral"}
          hint={counts.concluidasMes > 0 ? "Go-live feito neste mês" : "Nenhum go-live neste mês"}
          href={q("kpi=concluidas_mes")}
          compact
        />
        <StatCard
          label="Tempo médio de implantação"
          value={overview.avgDays === null ? "—" : plural(overview.avgDays, "dia")}
          count={overview.avgDaysBase > 0 ? plural(overview.avgDaysBase, "concluída") : undefined}
          icon={<Clock />}
          tone="neutral"
          hint={overview.avgDays === null ? "Nenhuma concluída nos últimos 90 dias" : "Do início ao go-live, nos últimos 90 dias"}
          compact
        />
        <StatCard
          label="Go-live no prazo"
          value={overview.onTimePct === null ? "—" : formatPercent(overview.onTimePct)}
          count={overview.onTimeBase > 0 ? `${formatNumber(overview.onTimeCount)} de ${plural(overview.onTimeBase, "concluída")}` : undefined}
          icon={<Timer />}
          tone={pctTone(overview.onTimePct, 0.9)}
          hint={overview.onTimeBase > 0 ? "Até o prazo, desde o início · meta 90%" : "Nenhuma concluída ainda · meta 90%"}
          href={q("kpi=no_prazo")}
          compact
        />
        <StatCard
          label="Ativadas em até 7 dias"
          value={overview.activation7Pct === null ? "—" : formatPercent(overview.activation7Pct)}
          count={overview.activationBase > 0 ? `${formatNumber(overview.activation7Count)} de ${plural(overview.activationBase, "concluída")}` : undefined}
          icon={<Zap />}
          tone={pctTone(overview.activation7Pct, 0.8)}
          hint={overview.activationBase > 0 ? "Da liberação ao go-live, desde o início · meta 80%" : "Nenhuma concluída com liberação · meta 80%"}
          href={q("kpi=ativacao_7d")}
          compact
        />
      </KpiStrip>
    </div>
  );
}
