import type { Metadata } from "next";
import { CheckCheck, FileText } from "lucide-react";
import { appPath } from "@/domain/partners/client-app";
import { requireAppPage } from "@/server/auth/app-session";
import { lastSent, openAsks } from "@/server/client-app/data";
import { LooseSend } from "@/components/client-app/asks";
import { AskBadge } from "@/components/client-app/badges";
import { Note, PageTitle, RowLink, RowList, Section, dots } from "@/components/client-app/ui";

export const metadata: Metadata = { title: "Enviar" };

/** O que o escritório pediu e, embaixo, mandar qualquer outra coisa. */
export default async function AppSendPage({ params }: { params: Promise<{ office: string }> }) {
  const { office } = await params;
  const ctx = await requireAppPage(office);
  const [asks, sent] = await Promise.all([openAsks(ctx), lastSent(ctx, 8)]);
  return (
    <>
      <PageTitle title="Enviar ao escritório" />
      {asks.length ? (
        <Section title="O escritório pediu" count={asks.length}>
          <RowList>
            {asks.map((a) => (
              <RowLink key={a.id} href={appPath(office, `/enviar/${encodeURIComponent(a.id)}`)} title={a.name} meta={dots(a.returned ? `Faltou: ${a.returned}` : null, a.company) || a.note} badge={<AskBadge ask={a} />} strong />
            ))}
          </RowList>
        </Section>
      ) : (
        <Note tone="success" icon={<CheckCheck aria-hidden />}>
          Você já mandou tudo o que o escritório pediu.
        </Note>
      )}
      <Section title={asks.length ? "Outro documento" : "Mandar um documento"}>{ctx.preview ? <Note>Aqui o cliente tira foto ou escolhe arquivos para mandar por conta própria.</Note> : <LooseSend slug={office} clients={ctx.clients.map((c) => ({ id: c.id, name: c.tradeName }))} />}</Section>
      {sent.length ? (
        <Section title="Últimos enviados">
          <RowList>
            {sent.map((d) => (
              <RowLink key={d.id} href={appPath(office, `/documentos/${d.id}`)} icon={<FileText />} title={d.title} meta={dots(d.dayText, d.sentBy === "Você" ? null : d.sentBy, d.company)} />
            ))}
          </RowList>
        </Section>
      ) : null}
    </>
  );
}
