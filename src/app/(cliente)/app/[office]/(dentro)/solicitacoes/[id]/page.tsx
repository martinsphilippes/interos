import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText, Wallet } from "lucide-react";
import { appPath } from "@/domain/partners/client-app";
import { TICKET_KIND_DEFS } from "@/domain/partners/client-app-tickets";
import { requireAppPage } from "@/server/auth/app-session";
import { getTicket } from "@/server/client-app/data";
import { TicketBadge } from "@/components/client-app/badges";
import { Messages, TicketReply } from "@/components/client-app/tickets";
import { PageTitle, dots } from "@/components/client-app/ui";

export const metadata: Metadata = { title: "Solicitação" };

export default async function AppTicketPage({ params }: { params: Promise<{ office: string; id: string }> }) {
  const { office, id } = await params;
  const ctx = await requireAppPage(office);
  const ticket = await getTicket(ctx, id);
  if (!ticket) notFound();
  return (
    <>
      <div className="flex flex-col gap-2">
        <PageTitle back={{ href: appPath(office, "/solicitacoes"), label: "Solicitações" }} title={ticket.subject} description={dots(TICKET_KIND_DEFS[ticket.kind].label, ticket.company)} />
        <div>
          <TicketBadge ticket={{ ...ticket, unread: false }} />
        </div>
        {ticket.about ? (
          <Link href={appPath(office, `/documentos/${ticket.about.id}`)} className="inline-flex min-h-11 items-center gap-2 self-start text-base font-medium text-brand-fg">
            <FileText className="size-5" aria-hidden /> {ticket.about.name}
          </Link>
        ) : null}
        {ticket.bill ? (
          <Link href={appPath(office, `/pagamentos/${ticket.bill.id}`)} className="inline-flex min-h-11 items-center gap-2 self-start text-base font-medium text-brand-fg">
            <Wallet className="size-5" aria-hidden /> {ticket.bill.title}
          </Link>
        ) : null}
      </div>
      <Messages slug={office} messages={ticket.messages} />
      <TicketReply slug={office} id={ticket.id} unread={ticket.unread} closed={ticket.state === "concluida"} readOnly={Boolean(ctx.preview)} />
    </>
  );
}
