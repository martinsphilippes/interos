import type { Metadata } from "next";
import Link from "next/link";
import { FileText, FolderOpen } from "lucide-react";
import { appPath } from "@/domain/partners/client-app";
import { requireAppPage } from "@/server/auth/app-session";
import { listDocuments } from "@/server/client-app/data";
import { PayBadge } from "@/components/client-app/badges";
import { DocsFilter } from "@/components/client-app/documents";
import { Nothing, PageTitle, RowLink, RowList, appButton, dots } from "@/components/client-app/ui";
import { Badge } from "@/components/ui/badge";

export const metadata: Metadata = { title: "Documentos" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.slice(0, 100) || undefined;

/** Tudo o que o escritório mandou e o que a empresa mandou, com busca. */
export default async function AppDocumentsPage({ params, searchParams }: { params: Promise<{ office: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ office }, query] = await Promise.all([params, searchParams]);
  const ctx = await requireAppPage(office);
  const value = { empresa: one(query.empresa), pasta: one(query.pasta), q: one(query.q) };
  const pages = Math.max(1, Number(one(query.paginas)) || 1);
  const { rows, more, folders } = await listDocuments(ctx, { clientId: value.empresa, folder: value.pasta, q: value.q, pages });
  const filtered = Boolean(value.empresa || value.pasta || value.q);
  const next = new URLSearchParams(Object.entries({ ...value, paginas: String(pages + 1) }).filter((e): e is [string, string] => Boolean(e[1])));
  return (
    <>
      <PageTitle title="Documentos" />
      {filtered || rows.length ? <DocsFilter clients={ctx.clients.map((c) => ({ id: c.id, name: c.tradeName }))} folders={folders} value={value} /> : null}
      {rows.length ? (
        <RowList>
          {rows.map((d) => (
            <RowLink
              key={d.id}
              href={appPath(office, `/documentos/${d.id}`)}
              icon={<FileText />}
              title={d.title}
              meta={dots(d.sentBy ? (d.sentBy === "Você" ? "Você enviou" : `${d.sentBy} enviou`) : d.folder, d.period, d.dayText, d.company)}
              badge={d.pay ? <PayBadge pay={d.pay} /> : d.isNew ? <Badge variant="brand">Novo</Badge> : null}
              strong={d.isNew}
            />
          ))}
        </RowList>
      ) : filtered ? (
        <Nothing icon={<FolderOpen />} title="Nada encontrado" description="Tente outra palavra ou escolha outro assunto." />
      ) : (
        <Nothing icon={<FolderOpen />} title="Nenhum documento ainda" description="As guias, folhas e documentos que o escritório mandar aparecem aqui." />
      )}
      {more ? (
        <Link href={`?${next}`} scroll={false} className={appButton("outline")}>
          Mostrar mais
        </Link>
      ) : null}
    </>
  );
}
