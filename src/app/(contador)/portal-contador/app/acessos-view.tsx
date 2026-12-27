import Link from "next/link";
import { CheckCircle2, Search, Users } from "lucide-react";
import { canPortal } from "@/server/auth/partner-session";
import { ACCESS_PAGE_SIZE, ACCESS_VIEWS, ACCESS_VIEW_LABELS, listAccess, type AccessView } from "@/server/accountant-portal/client-app";
import { editAccessAction, grantAccessAction, inviteClientsAction, previewAppAction, reinviteAction, setAccessActiveAction } from "@/server/accountant-portal/client-app-actions";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { AccessList } from "@/components/portal-contador/app-access";
import { appHref } from "@/components/portal-contador/app-path";
import { FilterChips } from "@/components/portal-contador/filter-chips";
import { UrlPagination, UrlSearch } from "@/components/portal-contador/url-nav";
import { one, oneOf, pageOf, type ViewProps } from "./view";

const NOTHING: Record<AccessView, string> = { sem: "Todos os clientes já têm alguém no app", convidado: "Ninguém com convite esperando", usa: "Nenhum cliente entrou no app ainda", encerrado: "Nenhum acesso encerrado" };

/** Quem de cada cliente entra no app, e quem falta convidar. */
export async function AcessosView({ ctx, scope, home, sp }: ViewProps) {
  const active = home.clients.filter((c) => !c.inactive);
  const q = (one(sp.q) ?? "").slice(0, 100);
  // Enquanto falta alguém, é por aí que se começa.
  const view = oneOf(sp.situacao, ACCESS_VIEWS) ?? (active.some((c) => c.access === "sem") ? "sem" : "usa");
  const access = await listAccess(scope, home, { view, q, page: pageOf(sp) });
  if (!active.length)
    return (
      <Card>
        <EmptyState
          icon={<Users />}
          title="Cadastre os clientes do escritório"
          description="Um a um ou por planilha. Com o celular ou o e-mail do contato, o convite sai em um toque."
          action={
            <Link href="/portal-contador/meus-clientes" className={buttonVariants()}>
              Meus clientes
            </Link>
          }
        />
      </Card>
    );
  return (
    <>
      <FilterChips label="Situação dos acessos" chips={ACCESS_VIEWS.filter((v) => v !== "encerrado" || access.counts.encerrado).map((v) => ({ key: v, label: ACCESS_VIEW_LABELS[v], count: access.counts[v], active: !q && view === v, href: appHref("acessos", { situacao: v }) }))} />
      <div className="mb-4 sm:max-w-80">
        <UrlSearch value={q} label="Buscar cliente ou pessoa" />
      </div>
      {access.rows.length ? (
        <>
          <AccessList
            key={JSON.stringify([view, q, access.page])}
            officeId={ctx.office.id}
            today={home.today}
            rows={access.rows}
            clients={home.clients}
            folders={home.folders}
            actions={canPortal(ctx, "contador.app.convidar") ? { grant: grantAccessAction, inviteMany: inviteClientsAction, edit: editAccessAction, reinvite: reinviteAction, setActive: setAccessActiveAction } : undefined}
            preview={canPortal(ctx, "contador.app.ver-como") ? previewAppAction : undefined}
          />
          <UrlPagination page={access.page} pageSize={ACCESS_PAGE_SIZE} total={access.total} />
        </>
      ) : (
        <Card>
          <EmptyState icon={q ? <Search /> : view === "sem" ? <CheckCircle2 /> : <Users />} title={q ? `Nada encontrado para “${q}”` : NOTHING[view]} />
        </Card>
      )}
    </>
  );
}
