import Link from "next/link";
import type { AgendaItem } from "@/server/cs/queries";
import { formatDate, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CheckpointDialog } from "./checkpoint-dialog";
import { HealthIndicator } from "./cs-bits";

/**
 * Cartão de um checkpoint agendado (próxima interação da conta de CS). `canCheckpoint`/`clientLink` vêm das
 * capacidades calculadas no servidor (padrão: tudo visível, como antes).
 *
 * O cartão se ajusta à própria largura (container query), não à tela: o nome do cliente usa até 2 linhas (nunca
 * "Far…"), a nota de saúde desce para baixo do nome quando não cabe ao lado e, em colunas estreitas (calendário
 * da semana), o botão vira "Registrar" com o rótulo completo no título e no nome acessível.
 */
export function AgendaItemCard({ item, showDate, canCheckpoint = true, clientLink = true }: { item: AgendaItem; showDate?: boolean; canCheckpoint?: boolean; clientLink?: boolean }) {
  return (
    <div className={cn("@container flex min-w-0 flex-col gap-2 rounded-md border p-2.5", item.overdue ? "border-danger/40 bg-danger-soft/40" : "border-border bg-surface")}>
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-0.5">
        {clientLink ? (
          <Link href={`/clientes/${item.clientId}?aba=cs`} className="line-clamp-2 min-w-0 break-words text-sm font-medium leading-snug hover:underline" title={item.tradeName}>
            {item.tradeName}
          </Link>
        ) : (
          <span className="line-clamp-2 min-w-0 break-words text-sm font-medium leading-snug" title={item.tradeName}>
            {item.tradeName}
          </span>
        )}
        <HealthIndicator score={item.healthScore} level={item.healthLevel} />
      </div>
      <p className={cn("text-xs", item.overdue ? "font-medium text-danger-fg" : "text-muted")}>
        {showDate || item.overdue ? `${formatDate(item.nextInteractionAt)} · ` : ""}
        {item.overdue ? `vencido ${formatRelative(item.nextInteractionAt)}` : formatDate(item.nextInteractionAt, "HH:mm")}
        {item.owner ? ` · ${item.owner.name.split(" ")[0]}` : ""}
      </p>
      {canCheckpoint ? <CheckpointDialog clientId={item.clientId} clientName={item.tradeName} adoptionPct={item.adoptionPct} variant={item.overdue ? "primary" : "outline"} fitLabel /> : null}
    </div>
  );
}
