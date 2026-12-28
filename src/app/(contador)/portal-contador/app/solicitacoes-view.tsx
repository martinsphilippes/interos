import { CheckCircle2, MessagesSquare } from "lucide-react";
import { canPortal } from "@/server/auth/partner-session";
import { TICKETS_PAGE_SIZE, getOfficeTicket, listOfficeTickets } from "@/server/accountant-portal/client-app-tickets";
import { changeClientTicketAction, createTicketTaskAction, replyClientTicketAction } from "@/server/accountant-portal/client-app-actions";
import { TICKET_VIEWS, TICKET_VIEW_LABELS, type TicketView } from "@/domain/partners/client-app-office";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { UrlSelect } from "@/components/ui/url-select";
import { appHref } from "@/components/portal-contador/app-path";
import { TicketList } from "@/components/portal-contador/app-tickets";
import { UrlClientSelect } from "@/components/portal-contador/client-select";
import { FilterChips } from "@/components/portal-contador/filter-chips";
import { UrlPagination } from "@/components/portal-contador/url-nav";
import { clientOf, one, oneOf, pageOf, type ViewProps } from "./view";

const NOTHING: Record<TicketView, { title: string; description?: string }> = {
  responder: { title: "Ninguém esperando resposta", description: "Quando um cliente pedir algo pelo app, aparece aqui e no sino de quem cuida do assunto." },
  aguardando: { title: "Nenhuma resposta de cliente pendente" },
  concluidas: { title: "Nenhuma solicitação concluída ainda" },
};

/** O que os clientes pediram e o que o escritório perguntou a eles, com quem está a vez. */
export async function SolicitacoesView({ ctx, scope, home, sp }: ViewProps) {
  const view = oneOf(sp.situacao, TICKET_VIEWS) ?? "responder";
  const clientId = clientOf({ home, sp });
  const holderId = one(sp.quem)?.slice(0, 200) || undefined;
  const id = one(sp.id)?.slice(0, 300);
  const [tickets, ticket] = await Promise.all([listOfficeTickets(scope, home, { view, clientId, holderId, page: pageOf(sp) }), id ? getOfficeTicket(scope, home, id, canPortal(ctx, "contador.financeiro.ver")) : undefined]);
  const canAct = canPortal(ctx, "contador.app.atender");
  const mine = tickets.people.filter((p) => p.id === ctx.user.id);
  return (
    <>
      <FilterChips label="Situação das solicitações" chips={TICKET_VIEWS.map((v) => ({ key: v, label: TICKET_VIEW_LABELS[v], count: tickets.counts[v], active: view === v, alert: v === "responder", href: appHref("solicitacoes", { situacao: v, cliente: clientId, quem: holderId }) }))} />
      <div role="group" aria-label="Filtros" className="mb-4 grid grid-cols-2 gap-2 lg:max-w-2xl">
        <UrlClientSelect param="cliente" clear={["pagina", "id"]} clients={home.clients} extra={[{ id: "", name: "Todos os clientes" }]} value={clientId ?? ""} label="Cliente" placeholder="Todos os clientes" />
        <UrlSelect
          param="quem"
          className="sm:w-auto"
          label="Responsável"
          allLabel="De todos"
          value={holderId ?? ""}
          clear={["pagina", "id"]}
          options={[...mine.map((p) => ({ value: p.id, label: "Comigo" })), ...tickets.people.filter((p) => p.id !== ctx.user.id).map((p) => ({ value: p.id, label: p.name }))]}
        />
      </div>
      <TicketList
        officeId={ctx.office.id}
        today={home.today}
        rows={tickets.rows}
        people={tickets.people}
        ticket={ticket}
        actions={canAct ? { reply: replyClientTicketAction, change: changeClientTicketAction, createTask: canPortal(ctx, "contador.tarefas.executar") ? createTicketTaskAction : undefined, attach: canPortal(ctx, "contador.documentos.organizar") } : undefined}
      />
      {tickets.rows.length ? (
        <UrlPagination page={tickets.page} pageSize={TICKETS_PAGE_SIZE} total={tickets.total} />
      ) : (
        <Card>
          <EmptyState icon={view === "responder" ? <CheckCircle2 /> : <MessagesSquare />} title={clientId || holderId ? "Nenhuma solicitação com esses filtros" : NOTHING[view].title} description={clientId || holderId ? undefined : NOTHING[view].description} />
        </Card>
      )}
    </>
  );
}
