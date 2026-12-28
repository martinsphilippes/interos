import { Badge } from "@/components/ui/badge";
import type { AppAskRow, AppDue, AppTicketRow } from "@/server/client-app/data";

const SIZE = "h-7 px-2.5 text-[13px]";

export function PayBadge({ pay }: { pay: Pick<AppDue, "state" | "dueText"> }) {
  const tone = { paga: "success", vencida: "danger", hoje: "warning", a_vencer: "default", conferindo: "muted" } as const;
  return (
    <Badge variant={tone[pay.state]} className={SIZE}>
      {pay.dueText}
    </Badge>
  );
}

export function AskBadge({ ask }: { ask: AppAskRow }) {
  const tone = { devolvido: "warning", atrasado: "danger", hoje: "warning", aberto: "default", recebido: "success", dispensado: "muted" } as const;
  return (
    <Badge variant={tone[ask.state]} className={SIZE}>
      {ask.state === "aberto" || ask.state === "hoje" || ask.state === "atrasado" ? ask.dueText : ask.stateLabel}
    </Badge>
  );
}

export function TicketBadge({ ticket }: { ticket: AppTicketRow }) {
  const tone = { escritorio: "muted", cliente: "warning", concluida: "success" } as const;
  return (
    <Badge variant={ticket.unread ? "brand" : tone[ticket.state]} className={SIZE}>
      {ticket.unread ? "Nova resposta" : ticket.stateLabel}
    </Badge>
  );
}
