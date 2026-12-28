import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MessageCircleQuestion } from "lucide-react";
import { appPath } from "@/domain/partners/client-app";
import { formatBytes } from "@/domain/stored-files";
import { requireAppPage } from "@/server/auth/app-session";
import { getDocument } from "@/server/client-app/data";
import { FileActions, PayBox, SeeDocument } from "@/components/client-app/documents";
import { PageTitle, appButton, dots } from "@/components/client-app/ui";
import { DocumentViewer } from "@/components/client-app/viewer";

export const metadata: Metadata = { title: "Documento" };

export default async function AppDocumentPage({ params }: { params: Promise<{ office: string; id: string }> }) {
  const { office, id } = await params;
  const ctx = await requireAppPage(office);
  const doc = await getDocument(ctx, id);
  if (!doc) notFound();
  const src = appPath(office, `/arquivos/${encodeURIComponent(doc.id)}`);
  const readOnly = Boolean(ctx.preview);
  return (
    <>
      <PageTitle
        back={{ href: appPath(office, "/documentos"), label: "Documentos" }}
        title={<span className="break-words">{doc.title}</span>}
        description={dots(doc.company, doc.folder, doc.period, doc.sentBy ? `${doc.sentBy === "Você" ? "você enviou" : `${doc.sentBy} enviou`} (${doc.dayText.toLowerCase()})` : `chegou ${/^\d/.test(doc.dayText) ? `em ${doc.dayText}` : doc.dayText.toLowerCase()}`)}
      />
      {doc.pay ? <PayBox slug={office} id={doc.id} pay={doc.pay} readOnly={readOnly} /> : null}
      <DocumentViewer src={src} mimeType={doc.mimeType} title={doc.title} />
      <FileActions src={src} name={doc.fileName} mimeType={doc.mimeType} />
      <p className="text-center text-sm text-muted">
        {doc.fileName} · {formatBytes(doc.size)}
        {doc.fromAsk ? <span className="block">Em resposta a: {doc.fromAsk}</span> : null}
      </p>
      {doc.sentBy ? null : (
        <Link href={appPath(office, `/solicitacoes/nova?tipo=${doc.pay ? "guia" : "duvida"}&sobre=${encodeURIComponent(doc.id)}`)} className={appButton("ghost")}>
          <MessageCircleQuestion /> Tirar dúvida sobre este documento
        </Link>
      )}
      {doc.isNew && !readOnly ? <SeeDocument slug={office} id={doc.id} /> : null}
    </>
  );
}
