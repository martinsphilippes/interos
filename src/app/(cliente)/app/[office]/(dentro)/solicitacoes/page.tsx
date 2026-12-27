import type { Metadata } from "next";
import Link from "next/link";
import { MessageCirclePlus, MessagesSquare } from "lucide-react";
import { appPath } from "@/domain/partners/client-app";
import { requireAppPage } from "@/server/auth/app-session";
import { listTickets } from "@/server/client-app/data";
import { TicketBadge } from "@/components/client-app/badges";
import { KindIcon } from "@/components/client-app/tickets";
import { Nothing, PageTitle, RowLink, RowList, Section, appButton, dots } from "@/components/client-app/ui";

export const metadata: Metadata = { title: "Solicitações" };

/** As conversas com o escritório, cada uma com assunto e situação. */
export default async function AppTicketsPage({ params }: { params: Promise<{ office: string }> }) {
  const { office } = await params;
  const ctx = await requireAppPage(office);
  const tickets = await listTickets(ctx);
  const open = tickets.filter((t) => t.state !== "concluida");
  const closed = tickets.filter((t) => t.state === "concluida");
  const rows = (list: typeof tickets) => (
    <RowList>
      {list.map((t) => (
        <RowLink key={t.id} href={appPath(office, `/solicitacoes/${t.id}`)} icon={<KindIcon kind={t.kind} />} title={t.subject} meta={dots(t.dayText, t.company)} badge={<TicketBadge ticket={t} />} strong={t.unread} />
      ))}
    </RowList>
  );
  return (
    <>
      <PageTitle title="Solicitações" description="Guia vencida, certidão, admissão, nota: peça por aqui e acompanhe a resposta." />
      <Link href={appPath(office, "/solicitacoes/nova")} className={appButton("primary", "min-h-14 text-lg")}>
        <MessageCirclePlus /> Nova solicitação
      </Link>
      {open.length ? rows(open) : closed.length ? null : <Nothing icon={<MessagesSquare />} title="Nenhuma solicitação" description="O que você pedir ao escritório fica aqui, com a resposta." />}
      {closed.length ? <Section title="Concluídas">{rows(closed)}</Section> : null}
    </>
  );
}
