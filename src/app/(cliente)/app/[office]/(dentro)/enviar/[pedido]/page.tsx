import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AlertTriangle, FileText } from "lucide-react";
import { appPath } from "@/domain/partners/client-app";
import { requireAppPage } from "@/server/auth/app-session";
import { getAsk, openAsks } from "@/server/client-app/data";
import { AskReply } from "@/components/client-app/asks";
import { AskBadge } from "@/components/client-app/badges";
import { Note, PageTitle, Panel, RowLink, RowList, Section, dots } from "@/components/client-app/ui";

export const metadata: Metadata = { title: "Enviar" };

/** Um pedido do escritório: o que é, até quando e como responder. */
export default async function AppAskPage({ params }: { params: Promise<{ office: string; pedido: string }> }) {
  const { office, pedido } = await params;
  const ctx = await requireAppPage(office);
  const [ask, open] = await Promise.all([getAsk(ctx, pedido), openAsks(ctx)]);
  if (!ask) notFound();
  const next = open.find((a) => a.id !== ask.id);
  return (
    <>
      <div className="flex flex-col gap-3">
        <PageTitle back={{ href: appPath(office, "/enviar"), label: "Enviar" }} title={ask.name} description={ask.company} />
        <div>
          <AskBadge ask={ask} />
        </div>
        {ask.note ? <p className="whitespace-pre-line text-base text-foreground">{ask.note}</p> : null}
        {ask.returned ? (
          <Note tone="warning" icon={<AlertTriangle aria-hidden />}>
            <strong>O escritório devolveu:</strong> {ask.returned}
          </Note>
        ) : null}
        {ask.closedText ? <Note>{ask.closedText}</Note> : null}
      </div>
      {ask.answer ? (
        <Section title="Resposta por escrito">
          <Panel className="whitespace-pre-line p-4 text-base">{ask.answer}</Panel>
        </Section>
      ) : null}
      {ask.files.length ? (
        <Section title="Já enviado" count={ask.files.length}>
          <RowList>
            {ask.files.map((f) => (
              <RowLink key={f.id} href={appPath(office, `/documentos/${f.id}`)} icon={<FileText />} title={f.title} meta={dots(f.sentBy, f.dayText)} />
            ))}
          </RowList>
        </Section>
      ) : null}
      {ctx.preview ? <Note>Aqui o cliente tira foto, escolhe arquivos, responde por escrito ou diz que não tem.</Note> : <AskReply key={ask.id} slug={office} id={ask.id} fileName={ask.fileName} open={ask.open} next={next ? { id: encodeURIComponent(next.id), name: next.name } : undefined} />}
    </>
  );
}
