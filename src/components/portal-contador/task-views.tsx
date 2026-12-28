/** TaskInter — partes sem estado da tela de tarefas: selo do prazo, calendário do mês e quadro da equipe. */
import Link from "next/link";
import { NO_ONE, brDate, onTimePct, type CalendarDay, type TaskRow, type TaskStats } from "@/domain/partners/office-tasks";
import { isBusinessDay, weekdayOf } from "@/domain/partners/bank-calendar";
import type { TaskPerson } from "@/server/accountant-portal/tasks";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Cor do prazo: vermelho atrasada, amarelo hoje ou amanhã, verde concluída no prazo. */
export function dueVariant(t: Pick<TaskRow, "open" | "status" | "dueDate" | "closedOn">, today: string): "danger" | "warning" | "success" | "muted" | "outline" {
  if (!t.open) return t.status === "dispensada" ? "muted" : t.closedOn && t.closedOn > t.dueDate ? "warning" : "success";
  if (t.dueDate < today) return "danger";
  return t.dueDate === today ? "warning" : "outline";
}

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

/** Mês em grade: cada dia mostra o que vence nele e filtra a lista. Dia sem expediente bancário fica apagado. */
export function TaskCalendar({ days, today, selected, hrefOf }: { days: readonly CalendarDay[]; today: string; selected?: string; hrefOf: (day: string | undefined) => string }) {
  return (
    <div className="mb-5 rounded-xl border border-border bg-surface p-2 shadow-card sm:p-3">
      <ol className="grid grid-cols-7 gap-1" aria-label="Calendário de vencimentos">
        {WEEKDAYS.map((w) => (
          <li key={w} aria-hidden className="py-1 text-center text-xs text-muted">
            {w}
          </li>
        ))}
        {Array.from({ length: days.length ? weekdayOf(days[0].day) : 0 }, (_, i) => (
          <li key={`v${i}`} aria-hidden />
        ))}
        {days.map((d) => {
          const total = d.open + d.late + d.done;
          const parts = [d.late ? `${d.late} atrasada(s)` : "", d.open ? `${d.open} em aberto` : "", d.done ? `${d.done} concluída(s)` : ""].filter(Boolean);
          return (
            <li key={d.day}>
              <Link
                href={hrefOf(selected === d.day ? undefined : d.day)}
                scroll={false}
                aria-current={selected === d.day ? "date" : undefined}
                aria-label={`${brDate(d.day)}: ${parts.join(", ") || "nada vence"}`}
                className={cn(
                  "flex min-h-14 flex-col items-center gap-1 rounded-lg border px-1 py-1.5 transition-colors hover:border-brand/60 sm:min-h-20 sm:items-start sm:px-2",
                  selected === d.day ? "border-brand bg-brand-soft" : "border-border",
                  !isBusinessDay(d.day) && selected !== d.day && "bg-surface-muted",
                )}
              >
                <span className={cn("text-xs tabular-nums sm:text-sm", d.day === today ? "rounded-full bg-brand px-1.5 font-semibold text-white" : total ? "font-medium text-foreground" : "text-muted")}>{Number(d.day.slice(8))}</span>
                <span className="flex flex-wrap justify-center gap-x-1.5 text-xs font-semibold tabular-nums sm:justify-start">
                  {d.late ? <span className="text-danger-fg">{d.late}</span> : null}
                  {d.open ? <span className="text-foreground">{d.open}</span> : null}
                  {d.done ? <span className="text-success-fg">{d.done}</span> : null}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 px-1 text-xs text-muted">
        <span>
          <b className="text-danger-fg">Vermelho</b>: atrasadas
        </span>
        <span>
          <b className="text-foreground">Branco</b>: em aberto
        </span>
        <span>
          <b className="text-success-fg">Verde</b>: concluídas
        </span>
        <span>Fundo apagado: sem expediente bancário</span>
      </p>
    </div>
  );
}

/** Carga e pontualidade por pessoa. O nome abre as tarefas dela. */
export function TeamBoard({ rows, hrefOf }: { rows: readonly { person: TaskPerson | null; stats: TaskStats }[]; hrefOf: (who: string) => string }) {
  const cell = "px-3 py-2.5 text-right tabular-nums";
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-card">
      <table className="w-full min-w-[40rem] text-sm">
        <thead className="border-b border-border text-xs text-muted">
          <tr>
            <th scope="col" className="px-3 py-2.5 text-left font-medium">
              Pessoa
            </th>
            {["Atrasadas", "Vencem hoje", "Próximos 7 dias", "Em aberto", "Concluídas", "Pontualidade"].map((h) => (
              <th key={h} scope="col" title={h === "Pontualidade" ? "Concluídas no prazo, sobre as concluídas e as atrasadas" : undefined} className="px-3 py-2.5 text-right font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map(({ person, stats }) => {
            const pct = onTimePct(stats);
            return (
              <tr key={person?.id ?? NO_ONE}>
                <th scope="row" className="px-3 py-2.5 text-left font-medium">
                  <Link href={hrefOf(person?.id ?? NO_ONE)} className="text-foreground hover:text-brand-fg hover:underline">
                    {person?.name ?? "Sem responsável"}
                  </Link>
                </th>
                <td className={cn(cell, stats.atrasada ? "font-semibold text-danger-fg" : "text-muted")}>{formatNumber(stats.atrasada)}</td>
                <td className={cn(cell, stats.hoje ? "font-semibold text-warning-fg" : "text-muted")}>{formatNumber(stats.hoje)}</td>
                <td className={cell}>{formatNumber(stats.semana)}</td>
                <td className={cell}>{formatNumber(stats.aberta)}</td>
                <td className={cell}>{formatNumber(stats.concluida)}</td>
                <td className={cell}>{pct === null ? "—" : `${pct}%`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
