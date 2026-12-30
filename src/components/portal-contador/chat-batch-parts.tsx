import { BATCH_STATUS_LABELS, type BatchStatus } from "@/domain/partners/office-chat-batch";
import type { BatchView } from "@/server/accountant-portal/chat-batches";
import { formatNumber, formatWhen } from "@/lib/format";
import { Badge } from "@/components/ui/badge";

const TONES = { agendado: "info", enviando: "brand", parado: "danger", pronto: "success", cancelado: "muted" } as const satisfies Record<BatchStatus, string>;

export const BatchStatusBadge = ({ batch }: { batch: Pick<BatchView, "status" | "failed" | "unsure"> }) => (
  <Badge variant={batch.status === "pronto" && (batch.failed || batch.unsure) ? "warning" : TONES[batch.status]} className="shrink-0">
    {BATCH_STATUS_LABELS[batch.status]}
  </Badge>
);

const some = (n: number, one: string, many: string) => (n ? `${formatNumber(n)} ${n === 1 ? one : many}` : null);

/** Como está um envio, numa linha: "87 mensagens · 84 entregues · 61 lidas · 3 não foram". */
export function batchLine(b: BatchView): string {
  const total = some(b.total, "mensagem", "mensagens") ?? "Nenhuma mensagem";
  if (b.status === "agendado" && b.nextAt && !b.sent) return `${total} · sai ${formatWhen(b.nextAt)}`;
  const going = b.status === "enviando" || b.status === "parado" || b.status === "agendado";
  return [total, going ? some(b.sent, "enviada", "enviadas") : null, some(b.delivered, "entregue", "entregues"), some(b.read, "lida", "lidas"), some(b.failed, "não foi", "não foram"), some(b.unsure, "sem confirmação", "sem confirmação")].filter(Boolean).join(" · ");
}
