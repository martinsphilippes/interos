import Link from "next/link";
import { CheckSquare, MapPin, PhoneOutgoing } from "lucide-react";
import type { AgendaData, AgendaItem } from "@/server/sales/queries";
import { ScrollArea } from "@/components/ui/scroll-row";
import { formatDateKey, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const KIND_ICON: Record<AgendaItem["kind"], React.ReactNode> = {
  visita: <MapPin />,
  tarefa: <CheckSquare />,
  followup: <PhoneOutgoing />,
};
const KIND_TONE: Record<AgendaItem["kind"], string> = {
  visita: "border-l-secondary",
  tarefa: "border-l-info",
  followup: "border-l-brand",
};
export const AGENDA_KIND_LABELS: Record<AgendaItem["kind"], string> = { visita: "Visita", tarefa: "Tarefa", followup: "Follow-up" };

function Item({ item, compact }: { item: AgendaItem; compact?: boolean }) {
  const className = cn(
    // O ícone do tipo fica em todos os tamanhos (também nas 7 colunas da semana): sem ele o tipo seria só a cor da borda.
    "flex min-w-0 items-start gap-1.5 rounded-md border border-border border-l-[3px] bg-surface px-2 py-1.5 text-xs shadow-card transition-colors [&_svg]:mt-0.5 [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted",
    item.href && "hover:bg-surface-hover",
    KIND_TONE[item.kind],
    item.done && "opacity-60",
  );
  const title = `${AGENDA_KIND_LABELS[item.kind]}: ${item.title}${item.subtitle ? ` — ${item.subtitle}` : ""}`;
  // Na semana o título usa até 2 linhas na lista e 3 nas colunas (numa linha só ele virava "17:00 D…"); no mês, 1 linha.
  const content = (
    <>
      {KIND_ICON[item.kind]}
      <span className="min-w-0 flex-1">
        <span className={cn("font-medium", compact ? "block truncate" : "line-clamp-2 [overflow-wrap:anywhere] @min-[64rem]:line-clamp-3", item.done && "line-through", item.overdue && "text-danger-fg")}>
          <span className="tabular-nums">{formatTime(item.at)}</span> {item.title}
        </span>
        {!compact && (item.subtitle || item.ownerName) ? <span className="block truncate text-muted">{[item.subtitle, item.ownerName].filter(Boolean).join(" · ")}</span> : null}
      </span>
    </>
  );
  // Sem acesso à tela de destino (a página limpa o href), o item aparece sem link.
  if (!item.href) {
    return (
      <div className={className} title={title}>
        {content}
      </div>
    );
  }
  return (
    <Link href={item.href} className={className} title={title}>
      {content}
    </Link>
  );
}

/**
 * Agenda semanal ou mensal (grade). Cada item leva ao detalhe.
 * Semana: 7 colunas só quando a área tem largura para elas (container ≥ 64rem, cada coluna com ~140px ou mais; no
 * computador); abaixo disso (celular, iPad) vira uma lista por dia, com o dia à esquerda e os compromissos à direita,
 * e os dias vazios ocupam uma linha só. A decisão é pela largura real da área (container query), não pela tela.
 */
export function AgendaView({ data, today }: { data: AgendaData; today: string }) {
  const byDay = new Map<string, AgendaItem[]>();
  for (const item of data.items) byDay.set(item.day, [...(byDay.get(item.day) ?? []), item]);
  const month = data.anchor.slice(0, 7);

  if (data.view === "semana") {
    return (
      <div className="@container">
        <div className="flex flex-col gap-2 @min-[64rem]:grid @min-[64rem]:grid-cols-7">
          {data.days.map((day) => {
            const items = byDay.get(day) ?? [];
            const isToday = day === today;
            return (
              <section
                key={day}
                className={cn(
                  "flex min-w-0 items-start gap-3 rounded-lg border border-border bg-surface-muted p-2",
                  "@min-[64rem]:min-h-[120px] @min-[64rem]:flex-col @min-[64rem]:items-stretch @min-[64rem]:gap-1.5",
                  isToday && "border-brand ring-1 ring-brand/30",
                )}
              >
                <h3 className={cn("w-28 shrink-0 truncate py-0.5 text-xs font-semibold uppercase tracking-wide @min-[64rem]:w-auto @min-[64rem]:py-0", isToday ? "text-brand-fg" : "text-muted")}>
                  {formatDateKey(day, "EEE dd/MM")}
                </h3>
                {items.length === 0 ? (
                  <p className="py-0.5 text-xs text-muted-light @min-[64rem]:py-2">
                    <span className="@min-[64rem]:sr-only">Sem compromissos</span>
                    <span className="hidden @min-[64rem]:inline" aria-hidden>
                      —
                    </span>
                  </p>
                ) : (
                  // Nas 7 colunas, content-start: sem ele os itens esticavam até a altura do dia mais cheio da semana.
                  <div className="grid min-w-0 flex-1 grid-cols-1 gap-1.5 @min-[40rem]:grid-cols-2 @min-[64rem]:grid-cols-1 @min-[64rem]:content-start">
                    {items.map((i) => (
                      <Item key={i.id} item={i} />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    );
  }

  const weekdays = data.days.slice(0, 7);
  // Mês: a grade rola de lado no celular; a borda esmaecida avisa que há mais dias.
  return (
    <ScrollArea className="overflow-x-auto overscroll-x-contain scrollbar-thin">
      <div className="grid min-w-[760px] grid-cols-7 gap-px overflow-hidden rounded-lg border border-border bg-border">
        {weekdays.map((d) => (
          <div key={d} className="bg-surface-muted px-2 py-1.5 text-center text-xs font-semibold uppercase text-muted">
            {formatDateKey(d, "EEE")}
          </div>
        ))}
        {data.days.map((day) => {
          const items = byDay.get(day) ?? [];
          const outside = day.slice(0, 7) !== month;
          return (
            <div key={day} className={cn("flex min-h-[108px] flex-col gap-1 bg-surface p-1.5", outside && "bg-surface-muted")}>
              <span className={cn("self-end rounded-full px-1.5 text-xs tabular-nums", day === today ? "bg-brand text-white" : outside ? "text-muted-light" : "text-muted")}>{Number(day.slice(8))}</span>
              {items.slice(0, 3).map((i) => (
                <Item key={i.id} item={i} compact />
              ))}
              {items.length > 3 ? (
                <Link href={`?visao=semana&data=${day}`} className="text-[11px] font-medium text-secondary hover:underline">
                  +{items.length - 3} itens
                </Link>
              ) : null}
            </div>
          );
        })}
      </div>
    </ScrollArea>
  );
}
