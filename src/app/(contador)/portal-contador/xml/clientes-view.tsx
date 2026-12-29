import Link from "next/link";
import { AlertTriangle, FileUp, Search, Users } from "lucide-react";
import { canPortal } from "@/server/auth/partner-session";
import { XML_PAGE_SIZE, getXmlMonth } from "@/server/accountant-portal/xml";
import { markXmlAskedAction, setXmlNoMovementAction, startXmlExportAction } from "@/server/accountant-portal/xml-actions";
import { isMonthKey } from "@/domain/partners/bank-calendar";
import { monthLabel } from "@/domain/partners/office-tasks";
import { MONTH_SITUATIONS, type MonthSituation } from "@/domain/partners/office-xml";
import { MONTH_SITUATION_LABELS } from "@/domain/partners/xml-texts";
import { formatNumber } from "@/lib/format";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Progress } from "@/components/ui/progress";
import { FilterChips } from "@/components/portal-contador/filter-chips";
import { MonthNav } from "@/components/portal-contador/page-nav";
import { UrlPagination, UrlSearch } from "@/components/portal-contador/url-nav";
import { XmlExportButton } from "@/components/portal-contador/xml-export";
import { XmlMonthList } from "@/components/portal-contador/xml-month";
import { xmlHref } from "@/components/portal-contador/xml-path";
import { monthOptions, one, oneOf, pageOf, type ViewProps } from "./view";

/** O que não pode esperar aparece em vermelho nas situações. */
const ALERTS: ReadonlySet<MonthSituation> = new Set(["mudou", "pendente"]);
/** Meses citados no aviso do topo. */
const MAX_CHANGED = 6;

/** Um mês de todos os clientes: quem mandou as notas, quem não mandou e o que já foi exportado. */
export async function ClientesView({ ctx, scope, home, sp }: ViewProps) {
  const officeId = ctx.office.id;
  const { closed } = home;
  const month = isMonthKey(one(sp.mes) ?? "") ? one(sp.mes)! : closed;
  const situation = oneOf(sp.situacao, MONTH_SITUATIONS);
  const q = (one(sp.q) ?? "").trim().slice(0, 100);
  const view = await getXmlMonth(scope, home, { officeName: ctx.office.name, month, situation, q, page: pageOf(sp) });
  const state = { mes: month === closed ? undefined : month, situacao: situation, q: q || undefined };
  const href = (patch: Partial<Record<keyof typeof state, string | undefined>>) => xmlHref("clientes", { ...state, ...patch });
  const canCheck = canPortal(ctx, "contador.xml.conferir");
  const start = canPortal(ctx, "contador.xml.exportar") ? startXmlExportAction : undefined;
  const months = monthOptions(home, month);
  const changed = home.changed.filter((c) => c.month !== month);
  const filtered = Boolean(q || situation);

  if (!home.clients.length)
    return (
      <Card>
        <EmptyState
          icon={<Users />}
          title="Comece pelos clientes"
          description="O sistema separa as notas pelo CNPJ de cada cliente. Cadastre ou importe os clientes do escritório; ou importe os XML primeiro e cadastre quem aparecer neles."
          action={
            canPortal(ctx, "contador.meus-clientes.ver") ? (
              <Link href="/portal-contador/meus-clientes" className={buttonVariants()}>
                Meus clientes
              </Link>
            ) : undefined
          }
        />
      </Card>
    );

  return (
    <>
      {changed.length ? (
        <p className="mb-4 flex gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            Chegaram notas de meses já exportados:{" "}
            {changed.slice(0, MAX_CHANGED).map((c, i) => (
              <span key={c.month}>
                {i ? ", " : ""}
                <Link href={xmlHref("clientes", { mes: c.month, situacao: "mudou" })} className="font-medium underline">
                  {monthLabel(c.month)}
                </Link>{" "}
                ({c.n === 1 ? "1 cliente" : `${formatNumber(c.n)} clientes`})
              </span>
            ))}
            {changed.length > MAX_CHANGED ? ` e mais ${changed.length - MAX_CHANGED} meses` : ""}.
          </span>
        </p>
      ) : null}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <MonthNav month={month} hrefOf={(mes) => xmlHref("clientes", { ...state, mes: mes === closed ? undefined : mes })} />
        <div className="min-w-0 flex-1 basis-60 sm:max-w-sm">
          <UrlSearch value={q} label="Buscar cliente ou CNPJ" />
        </div>
        {start && view.exportable.length ? (
          <XmlExportButton
            officeId={officeId}
            months={months}
            start={start}
            target={{
              clientIds: filtered ? view.exportable : null,
              who: filtered ? (view.exportable.length === 1 ? "1 cliente, com os filtros da tela" : `${formatNumber(view.exportable.length)} clientes, com os filtros da tela`) : "Todos os clientes com notas",
              month,
              onlyNew: situation === "mudou",
            }}
          >
            {filtered ? `Exportar ${view.exportable.length === 1 ? "1 cliente" : `${formatNumber(view.exportable.length)} clientes`}` : "Exportar todos"}
          </XmlExportButton>
        ) : null}
      </div>
      {view.clients ? (
        <Card className="mb-4 flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:gap-4">
          <p className="text-sm text-muted sm:w-80">
            <b className="text-foreground">
              {formatNumber(view.settled)} de {formatNumber(view.clients)}
            </b>{" "}
            {view.clients === 1 ? "cliente" : "clientes"} com notas ou sem movimento
          </p>
          <Progress className="flex-1" value={(100 * view.settled) / view.clients} tone={view.settled === view.clients ? "success" : "brand"} showValue aria-label="Clientes com notas ou sem movimento" />
        </Card>
      ) : null}
      <FilterChips label="Situação no mês" chips={MONTH_SITUATIONS.map((s) => ({ key: s, label: MONTH_SITUATION_LABELS[s], count: view.counts[s], active: situation === s, alert: ALERTS.has(s), href: href({ situacao: situation === s ? undefined : s }) }))} />
      {!home.usage.notes && canPortal(ctx, "contador.xml.importar") ? (
        <Card className="mb-3 flex items-start gap-3 p-4 text-sm text-muted">
          <FileUp className="mt-0.5 size-5 shrink-0 text-brand-fg" aria-hidden />
          <p>
            Solte aqui os XML, os .zip ou as pastas que os clientes mandaram. O sistema separa por cliente e mês, aponta o que falta e guarda tudo. Se algo der errado, a importação se desfaz inteira.
          </p>
        </Card>
      ) : null}
      {view.rows.length ? (
        <>
          <XmlMonthList
            key={JSON.stringify([state, view.page])}
            officeId={officeId}
            month={month}
            months={months}
            rows={view.rows}
            start={start}
            markAsked={canCheck ? markXmlAskedAction : undefined}
            setNoMovement={canCheck ? setXmlNoMovementAction : undefined}
          />
          <UrlPagination page={view.page} pageSize={XML_PAGE_SIZE} total={view.total} />
        </>
      ) : (
        <Card>
          <EmptyState
            icon={<Search />}
            title={situation === "sem-notas" && !q ? "Todos já têm as notas do mês" : "Nenhum cliente com esses filtros"}
            action={
              <Link href={href({ situacao: undefined, q: undefined })} className={buttonVariants({ variant: "outline" })}>
                Ver todos do mês
              </Link>
            }
          />
        </Card>
      )}
    </>
  );
}
