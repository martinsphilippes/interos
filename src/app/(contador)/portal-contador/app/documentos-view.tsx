import { Inbox, Smartphone } from "lucide-react";
import { canPortal } from "@/server/auth/partner-session";
import { DOCS_MONTHS, DOCS_PAGE_SIZE, listAppDocs } from "@/server/accountant-portal/client-app-docs";
import { publishFilesAction, unpublishFilesAction } from "@/server/accountant-portal/client-app-actions";
import { changeFilesAction, createShareAction } from "@/server/accountant-portal/drive-actions";
import { DOC_VIEWS, DOC_VIEW_LABELS, type DocView } from "@/domain/partners/client-app-office";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { appHref } from "@/components/portal-contador/app-path";
import { UrlClientSelect } from "@/components/portal-contador/client-select";
import { DriveFileList } from "@/components/portal-contador/drive-files";
import { FilterChips } from "@/components/portal-contador/filter-chips";
import { UrlPagination } from "@/components/portal-contador/url-nav";
import { clientOf, oneOf, pageOf, type ViewProps } from "./view";

const NOTHING: Record<DocView, { title: string; description?: string }> = {
  recebidos: { title: "Nenhum cliente mandou documento ainda", description: "O que eles mandarem pelo app chega aqui, já guardado na pasta e no mês certos." },
  "nao-vistos": { title: "Tudo o que foi mandado já foi visto" },
  "a-pagar": { title: "Nenhuma guia esperando pagamento" },
  enviados: { title: "Nada foi para o app ainda", description: "Use “Enviar arquivos”, ou “Pôr no app” em Documentos e nas tarefas. O cliente é avisado na hora." },
};

/** O que passou pelo app: o que os clientes mandaram, e o que foi para eles, com a prova de que viram e pagaram. */
export async function DocumentosView({ ctx, scope, home, sp }: ViewProps) {
  const view = oneOf(sp.mostrar, DOC_VIEWS) ?? "recebidos";
  const clientId = clientOf({ home, sp });
  const canPublish = canPortal(ctx, "contador.app.publicar");
  const docs = await listAppDocs(scope, home, { view, clientId, page: pageOf(sp), tell: canPublish });
  return (
    <>
      <FilterChips label="Documentos do app" chips={DOC_VIEWS.map((v) => ({ key: v, label: DOC_VIEW_LABELS[v], count: docs.counts[v], active: view === v, href: appHref("documentos", { mostrar: v, cliente: clientId }) }))} />
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="w-full sm:w-80">
          <UrlClientSelect param="cliente" clear={["pagina"]} clients={home.clients} extra={[{ id: "", name: "Todos os clientes" }]} value={clientId ?? ""} label="Cliente" placeholder="Todos os clientes" />
        </div>
        {clientId ? null : <p className="text-sm text-muted">Dos últimos {DOCS_MONTHS} meses. Para os outros, escolha o cliente.</p>}
      </div>
      {docs.rows.length ? (
        <>
          <DriveFileList
            key={JSON.stringify([view, clientId, docs.page])}
            officeId={ctx.office.id}
            today={home.today}
            rows={docs.rows}
            clients={home.clients}
            folders={home.folders}
            change={canPortal(ctx, "contador.documentos.organizar") ? changeFilesAction : undefined}
            share={canPortal(ctx, "contador.documentos.compartilhar") ? createShareAction : undefined}
            app={canPublish ? { publish: publishFilesAction, unpublish: unpublishFilesAction } : {}}
          />
          <UrlPagination page={docs.page} pageSize={DOCS_PAGE_SIZE} total={docs.total} />
        </>
      ) : (
        <Card>
          <EmptyState icon={view === "recebidos" ? <Inbox /> : <Smartphone />} title={clientId ? "Nada deste cliente aqui" : NOTHING[view].title} description={clientId ? undefined : NOTHING[view].description} />
        </Card>
      )}
    </>
  );
}
