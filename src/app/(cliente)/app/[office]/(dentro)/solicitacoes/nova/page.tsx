import type { Metadata } from "next";
import { appPath } from "@/domain/partners/client-app";
import { TICKET_KINDS, receiptText, renewalText, type TicketKind } from "@/domain/partners/client-app-tickets";
import { dateKey } from "@/lib/format";
import { requireAppPage } from "@/server/auth/app-session";
import { getBill, getDocument } from "@/server/client-app/data";
import { NewTicket } from "@/components/client-app/tickets";
import { Note, PageTitle, dots } from "@/components/client-app/ui";

export const metadata: Metadata = { title: "Nova solicitação" };

type Query = Record<"tipo" | "sobre" | "conta", string | string[] | undefined>;

/** `?tipo=` escolhe o assunto, `?sobre=` liga a um documento ("pedir guia atualizada") e `?conta=` traz o comprovante de uma conta. */
export default async function AppNewTicketPage({ params, searchParams }: { params: Promise<{ office: string }>; searchParams: Promise<Query> }) {
  const [{ office }, { tipo, sobre, conta }] = await Promise.all([params, searchParams]);
  const ctx = await requireAppPage(office);
  const [doc, bill] = await Promise.all([typeof sobre === "string" ? getDocument(ctx, sobre) : null, typeof conta === "string" ? getBill(ctx, conta) : null]);
  const kind = bill ? "pagamento" : TICKET_KINDS.find((k): k is TicketKind => k === tipo);
  const late = doc?.pay?.state === "vencida";
  const back = doc ? { href: `/documentos/${doc.id}`, label: "Documento" } : bill ? { href: `/pagamentos/${bill.id}`, label: "Pagamento" } : { href: "/solicitacoes", label: "Solicitações" };
  const draft = late ? { text: renewalText(doc!.title, doc!.pay!.dueDate, dateKey(new Date())), hint: "Já está pronto para enviar. Mude a data se for pagar em outro dia." } : undefined;
  const receipt = bill ? { billId: bill.id, clientId: bill.clientId, text: receiptText(bill.title, bill.amount) } : undefined;
  return (
    <>
      <PageTitle back={{ href: appPath(office, back.href), label: back.label }} title={late ? "Pedir guia atualizada" : bill ? "Mandar o comprovante" : "Nova solicitação"} description={bill ? dots(bill.title, bill.company) : kind ? undefined : "Sobre o que é?"} />
      {ctx.preview ? (
        <Note>Aqui o cliente escolhe o assunto, escreve o que precisa e manda para quem cuida disso no escritório.</Note>
      ) : (
        <NewTicket slug={office} clients={ctx.clients.map((c) => ({ id: c.id, name: c.tradeName }))} kind={kind} about={doc ? { id: doc.id, name: doc.title, clientId: doc.clientId } : undefined} draft={draft} receipt={receipt} />
      )}
    </>
  );
}
