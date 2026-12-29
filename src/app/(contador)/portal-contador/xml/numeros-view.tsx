import Link from "next/link";
import { CalendarDays, CheckCircle2, ListOrdered } from "lucide-react";
import { canPortal } from "@/server/auth/partner-session";
import { XML_PAGE_SIZE, getXmlNumbers } from "@/server/accountant-portal/xml";
import { excuseXmlNumbersAction, markXmlAskedAction, restoreXmlNumbersAction } from "@/server/accountant-portal/xml-actions";
import { isMonthKey } from "@/domain/partners/bank-calendar";
import { monthLabel } from "@/domain/partners/office-tasks";
import { formatNumber } from "@/lib/format";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { UrlSelect } from "@/components/ui/url-select";
import { UrlClientSelect } from "@/components/portal-contador/client-select";
import { UrlPagination } from "@/components/portal-contador/url-nav";
import { XmlNumberList } from "@/components/portal-contador/xml-numbers";
import { xmlHref } from "@/components/portal-contador/xml-path";
import { clientOf, one, pageOf, type ViewProps } from "./view";

/** Os pulos na sequência das notas emitidas: nota que não chegou, número inutilizado ou nunca usado. */
export async function NumerosView({ ctx, scope, home, sp }: ViewProps) {
  const clientId = clientOf({ home, sp });
  const asked = one(sp.mes) ?? "";
  // Os meses do filtro são os que têm falta; o da URL vale mesmo depois de resolvido.
  const month = isMonthKey(asked) ? asked : undefined;
  const months = [...home.gaps, ...(month && !home.gaps.some((g) => g.month === month) ? [{ month, n: 0 }] : [])].sort((a, b) => b.month.localeCompare(a.month));
  const view = await getXmlNumbers(scope, home, { officeName: ctx.office.name, clientId, month, page: pageOf(sp) });
  const actions = canPortal(ctx, "contador.xml.conferir") ? { markAsked: markXmlAskedAction, excuse: excuseXmlNumbersAction, restore: restoreXmlNumbersAction } : undefined;
  const filtered = Boolean(clientId || month);
  return (
    <>
      <p className="mb-4 max-w-3xl text-sm text-muted">
        Cada série de notas segue uma sequência. Um número pulado é nota que não chegou, foi inutilizada ou não foi usada.{actions ? " Peça ao cliente ou, se já sabe o motivo, toque no número para dispensar." : ""}
      </p>
      <div role="group" aria-label="Filtros" className="mb-4 grid gap-2 sm:grid-cols-2 lg:max-w-2xl">
        <UrlClientSelect param="cliente" clear={["pagina"]} clients={home.clients} extra={[{ id: "", name: "Todos os clientes" }]} value={clientId ?? ""} label="Cliente" placeholder="Todos os clientes" />
        <UrlSelect param="mes" className="sm:w-auto" label="Mês" allLabel="Todos os meses" icon={<CalendarDays />} value={month ?? ""} clear={["pagina"]} options={months.map((m) => ({ value: m.month, label: m.n ? `${monthLabel(m.month)} (${formatNumber(m.n)})` : monthLabel(m.month) }))} />
      </div>
      {view.rows.length ? (
        <>
          <p className="mb-2 text-sm text-muted">
            <b className="text-foreground">{view.numbers === 1 ? "1 número faltando" : view.numbers ? `${formatNumber(view.numbers)} números faltando` : "Nenhum número faltando"}</b>
            {filtered ? " com esses filtros" : ""}
          </p>
          <XmlNumberList key={JSON.stringify([clientId, month, view.page])} officeId={ctx.office.id} rows={view.rows} actions={actions} />
          <UrlPagination page={view.page} pageSize={XML_PAGE_SIZE} total={view.total} />
        </>
      ) : (
        <Card>
          {filtered ? (
            <EmptyState
              icon={<CheckCircle2 />}
              title="Nada faltando com esses filtros"
              description={clientId && !month ? "Este cliente ainda não tem notas emitidas por aqui, ou elas não seguem uma sequência." : undefined}
              action={
                <Link href={xmlHref("numeros")} className={buttonVariants({ variant: "outline" })}>
                  Ver todos
                </Link>
              }
            />
          ) : (
            <EmptyState icon={home.usage.notes ? <CheckCircle2 /> : <ListOrdered />} title={home.usage.notes ? "Nenhum número faltando" : "Ainda sem notas para conferir"} description={home.usage.notes ? "A sequência das notas de todos os clientes está completa." : "Importe os XML, e o sistema aponta os números que faltam em cada série."} />
          )}
        </Card>
      )}
    </>
  );
}
