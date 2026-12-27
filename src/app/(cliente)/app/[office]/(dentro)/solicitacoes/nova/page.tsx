import type { Metadata } from "next";
import { appPath } from "@/domain/partners/client-app";
import { TICKET_KINDS, type TicketKind } from "@/domain/partners/client-app-tickets";
import { requireAppPage } from "@/server/auth/app-session";
import { getDocument } from "@/server/client-app/data";
import { NewTicket } from "@/components/client-app/tickets";
import { Note, PageTitle } from "@/components/client-app/ui";

export const metadata: Metadata = { title: "Nova solicitação" };

/** `?tipo=` escolhe o assunto e `?sobre=` liga a um documento ("pedir guia atualizada"). */
export default async function AppNewTicketPage({ params, searchParams }: { params: Promise<{ office: string }>; searchParams: Promise<{ tipo?: string | string[]; sobre?: string | string[] }> }) {
  const [{ office }, { tipo, sobre }] = await Promise.all([params, searchParams]);
  const ctx = await requireAppPage(office);
  const kind = TICKET_KINDS.find((k): k is TicketKind => k === tipo);
  const doc = typeof sobre === "string" ? await getDocument(ctx, sobre) : null;
  const late = doc?.pay?.state === "vencida";
  return (
    <>
      <PageTitle back={{ href: doc ? appPath(office, `/documentos/${doc.id}`) : appPath(office, "/solicitacoes"), label: doc ? "Documento" : "Solicitações" }} title={late ? "Pedir guia atualizada" : "Nova solicitação"} description={kind ? undefined : "Sobre o que é?"} />
      {ctx.preview ? (
        <Note>Aqui o cliente escolhe o assunto, escreve o que precisa e manda para quem cuida disso no escritório.</Note>
      ) : (
        <NewTicket
          slug={office}
          clients={ctx.clients.map((c) => ({ id: c.id, name: c.tradeName }))}
          kind={kind}
          about={doc ? { id: doc.id, name: doc.title, clientId: doc.clientId } : undefined}
          text={late && doc ? `Preciso de uma nova via de ${doc.title}, que venceu em ${doc.pay!.dueDate.slice(8, 10)}/${doc.pay!.dueDate.slice(5, 7)}. Quero pagar em: ` : undefined}
        />
      )}
    </>
  );
}
