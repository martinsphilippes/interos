import Link from "next/link";
import { CalendarDays, FileSpreadsheet, FileText, Search } from "lucide-react";
import { canPortal } from "@/server/auth/partner-session";
import { ALL_MONTHS, XML_PAGE_SIZE, getXmlNotes, xmlListQuery } from "@/server/accountant-portal/xml";
import { readXmlNoteAction, removeXmlNotesAction } from "@/server/accountant-portal/xml-actions";
import { XML_KINDS } from "@/domain/partners/fiscal-keys";
import { XML_SIDES, XML_STATES } from "@/domain/partners/office-xml";
import { XML_KIND_LABELS, XML_SIDE_LABELS, XML_STATE_LABELS } from "@/domain/partners/xml-texts";
import { formatCurrency, formatNumber } from "@/lib/format";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { UrlSelect } from "@/components/ui/url-select";
import { UrlClientSelect } from "@/components/portal-contador/client-select";
import { UrlPagination, UrlSearch } from "@/components/portal-contador/url-nav";
import { XmlNoteList } from "@/components/portal-contador/xml-notes";
import { xmlHref, xmlSheetHref } from "@/components/portal-contador/xml-path";
import { monthOptions, one, pageOf, type ViewProps } from "./view";

/** Todas as notas guardadas, com busca e filtros. Sem escolher o mês, mostra o que fechou; quem busca procura em todos. */
export async function NotasView({ ctx, scope, home, sp }: ViewProps) {
  const query = xmlListQuery((name) => one(sp[name]), home);
  const { q, clientId, side, month, kind, state } = query;
  const view = await getXmlNotes(scope, home, query, pageOf(sp));
  // Com a busca, "todos os meses" é o padrão; sem ela, é o mês que fechou.
  const params = { q: q || undefined, cliente: clientId, lado: side, mes: month ?? (q ? undefined : ALL_MONTHS), tipo: kind, estado: state };
  const clear = ["pagina"];
  const months = [{ value: ALL_MONTHS, label: "Todos os meses" }, ...monthOptions(home, month)];
  return (
    <>
      <div role="group" aria-label="Filtros" className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <div className="col-span-2">
          <UrlSearch value={q} label="Buscar número, nome, CNPJ, valor ou chave" />
        </div>
        <div className="col-span-2">
          <UrlClientSelect param="cliente" clear={clear} clients={home.clients} extra={[{ id: "", name: "Todos os clientes" }]} value={clientId ?? ""} label="Cliente" placeholder="Todos os clientes" />
        </div>
        <UrlSelect param="mes" className="sm:min-w-0" label="Mês" icon={<CalendarDays />} value={month ?? ALL_MONTHS} clear={clear} options={months} />
        <UrlSelect param="lado" className="sm:min-w-0" label="Entradas ou saídas" allLabel="Entradas e saídas" value={side ?? ""} clear={clear} options={XML_SIDES.map((value) => ({ value, label: XML_SIDE_LABELS[value] }))} />
        <UrlSelect param="tipo" className="sm:min-w-0" label="Tipo" allLabel="Todos os tipos" value={kind ?? ""} clear={clear} options={XML_KINDS.map((value) => ({ value, label: XML_KIND_LABELS[value] }))} />
        <UrlSelect
          param="estado"
          className="sm:min-w-0"
          label="Situação"
          allLabel="Todas as situações"
          value={state ?? ""}
          clear={clear}
          options={[{ value: "pendente", label: "Com pendência" }, ...XML_STATES.map((value) => ({ value, label: XML_STATE_LABELS[value] }))]}
        />
      </div>
      {view.rows.length ? (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <p className="text-sm text-muted">
              <b className="text-foreground">
                {view.capped && q ? "Mais de " : ""}
                {view.total === 1 ? "1 nota" : `${formatNumber(view.total)} notas`}
              </b>
              {side && !(view.capped && q) ? `, somando ${formatCurrency(view.value / 100)} sem as canceladas` : ""}
              {view.total > view.listed || view.capped ? `. A lista mostra as ${formatNumber(view.listed)} mais recentes: use os filtros para as outras.` : ""}
            </p>
            {canPortal(ctx, "contador.xml.exportar") ? (
              <a href={xmlSheetHref(params)} className={buttonVariants({ variant: "outline", size: "sm" })}>
                <FileSpreadsheet /> Planilha
              </a>
            ) : null}
          </div>
          <XmlNoteList key={JSON.stringify([params, view.page])} officeId={ctx.office.id} rows={view.rows} clientId={clientId} read={readXmlNoteAction} remove={canPortal(ctx, "contador.xml.excluir") ? removeXmlNotesAction : undefined} />
          <UrlPagination page={view.page} pageSize={XML_PAGE_SIZE} total={view.listed} />
        </>
      ) : (
        <Card>
          {home.usage.notes ? (
            <EmptyState
              icon={<Search />}
              title="Nenhuma nota com esses filtros"
              action={
                <Link href={xmlHref("notas", { ...(month ? params : {}), mes: ALL_MONTHS })} className={buttonVariants({ variant: "outline" })}>
                  {month ? "Procurar em todos os meses" : "Limpar os filtros"}
                </Link>
              }
            />
          ) : (
            <EmptyState icon={<FileText />} title="Nenhuma nota guardada" description={canPortal(ctx, "contador.xml.importar") ? "Solte aqui os XML, os .zip ou as pastas que os clientes mandaram." : "Quando a equipe importar os XML, as notas aparecem aqui."} />
          )}
        </Card>
      )}
    </>
  );
}
