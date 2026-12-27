import Link from "next/link";
import { ArrowLeft, CheckCircle2, FileQuestion, Repeat, Search, UserPlus } from "lucide-react";
import { canPortal } from "@/server/auth/partner-session";
import { ASKS_PAGE_SIZE, getAskRow, getAskRules, listAsks } from "@/server/accountant-portal/client-app-asks";
import { addStarterAsksAction, changeAsksAction, removeAskRuleAction, removeAsksAction, saveAskRuleAction, setAskRuleActiveAction } from "@/server/accountant-portal/client-app-actions";
import { isMonthKey, monthOf } from "@/domain/partners/bank-calendar";
import { ASK_GROUPS, ASK_GROUP_LABELS, isReachable } from "@/domain/partners/client-app-office";
import { monthLabel } from "@/domain/partners/office-tasks";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { UrlSelect } from "@/components/ui/url-select";
import { AskList } from "@/components/portal-contador/app-asks";
import { AskRules } from "@/components/portal-contador/app-ask-rules";
import { appHref } from "@/components/portal-contador/app-path";
import { UrlClientSelect } from "@/components/portal-contador/client-select";
import { FilterChips } from "@/components/portal-contador/filter-chips";
import { MonthNav } from "@/components/portal-contador/page-nav";
import { UrlPagination } from "@/components/portal-contador/url-nav";
import { clientOf, one, oneOf, pageOf, type ViewProps } from "./view";

/** O que os clientes têm de mandar: o que falta e o que já chegou, no mês do prazo. */
export async function PedidosView({ ctx, scope, home, sp }: ViewProps) {
  const officeId = ctx.office.id;
  const { today } = home;
  const canConfigure = canPortal(ctx, "contador.app.configurar");
  const repeating = canConfigure && one(sp.visao) === "repetem";
  if (repeating)
    return (
      <>
        <Link href={appHref("pedidos")} className={buttonVariants({ variant: "outline", size: "sm", className: "mb-4" })}>
          <ArrowLeft /> Pedidos do mês
        </Link>
        <AskRules officeId={officeId} today={today} data={await getAskRules(scope, home)} folders={home.folders} actions={{ save: saveAskRuleAction, setActive: setAskRuleActiveAction, remove: removeAskRuleAction, addStarters: addStarterAsksAction }} />
      </>
    );

  const thisMonth = monthOf(today);
  const month = isMonthKey(one(sp.mes) ?? "") ? one(sp.mes)! : thisMonth;
  const clientId = clientOf({ home, sp });
  const title = one(sp.titulo)?.slice(0, 200) || undefined;
  const group = oneOf(sp.situacao, ASK_GROUPS);
  const openedId = one(sp.pedido)?.slice(0, 300);
  const canAct = canPortal(ctx, "contador.app.atender");
  const [asks, opened] = await Promise.all([listAsks(scope, home, { month, clientId, title, group, page: pageOf(sp), chase: canAct }), openedId ? getAskRow(scope, home, openedId, canAct) : null]);
  const state = { mes: month === thisMonth ? undefined : month, cliente: clientId, titulo: title, situacao: group };
  const href = (patch: Partial<Record<keyof typeof state, string | undefined>>) => appHref("pedidos", { ...state, ...patch });
  const filtered = Boolean(clientId || title || group);
  const nobody = !home.clients.some((c) => isReachable(c.access));

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <MonthNav month={month} hrefOf={(mes) => href({ mes: mes === thisMonth ? undefined : mes })} />
        {canConfigure ? (
          <Link href={appHref("pedidos", { visao: "repetem" })} className={buttonVariants({ variant: "outline", size: "sm", className: "max-sm:[&_svg]:hidden" })}>
            <Repeat /> Que se repetem
          </Link>
        ) : null}
      </div>
      {asks.any ? (
        <>
          <FilterChips label="Situação dos pedidos" chips={ASK_GROUPS.map((g) => ({ key: g, label: ASK_GROUP_LABELS[g], count: asks.counts[g], active: group === g, alert: g === "atrasado", href: href({ situacao: group === g ? undefined : g }) }))} />
          <div role="group" aria-label="Filtros" className="mb-4 grid grid-cols-2 gap-2 lg:max-w-2xl">
            <UrlClientSelect param="cliente" clear={["pagina"]} clients={home.clients} extra={[{ id: "", name: "Todos os clientes" }]} value={clientId ?? ""} label="Cliente" placeholder="Todos os clientes" />
            <UrlSelect param="titulo" className="sm:w-auto" label="Pedido" allLabel="Todos os pedidos" value={title ?? ""} clear={["pagina"]} options={asks.titles.map((t) => ({ value: t, label: t }))} />
          </div>
        </>
      ) : null}
      {/* Mesmo sem pedidos na tela, o link de um aviso abre o dele. */}
      {asks.rows.length || opened ? (
        <AskList key={JSON.stringify([state, asks.page, opened?.id])} officeId={officeId} today={today} rows={asks.rows} opened={opened ?? undefined} actions={canAct ? { change: changeAsksAction, remove: removeAsksAction } : undefined} />
      ) : null}
      {asks.rows.length ? (
        <UrlPagination page={asks.page} pageSize={ASKS_PAGE_SIZE} total={asks.total} />
      ) : (
        <Card>
          {filtered && asks.any ? (
            <EmptyState
              icon={group === "atrasado" ? <CheckCircle2 /> : <Search />}
              title={group === "atrasado" ? "Nenhum pedido atrasado" : "Nenhum pedido com esses filtros"}
              action={
                <Link href={href({ cliente: undefined, titulo: undefined, situacao: undefined })} className={buttonVariants({ variant: "outline" })}>
                  Ver todos do mês
                </Link>
              }
            />
          ) : nobody ? (
            <EmptyState
              icon={<UserPlus />}
              title="Primeiro, dê acesso aos clientes"
              description="O pedido aparece no app do cliente, com o prazo, e o sistema lembra sozinho quem não mandou."
              action={
                canPortal(ctx, "contador.app.acessos.ver") ? (
                  <Link href={appHref("acessos")} className={buttonVariants()}>
                    Dar acesso
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <EmptyState
              icon={<FileQuestion />}
              title={`Nenhum pedido em ${monthLabel(month)}`}
              description={canConfigure ? "Extrato, notas e folha se pedem sozinhos todo mês. Escolha quais uma vez só." : "Use “Pedir documento” para pedir algo a um ou a vários clientes."}
              action={
                canConfigure ? (
                  <Link href={appHref("pedidos", { visao: "repetem" })} className={buttonVariants()}>
                    Escolher o que pedir todo mês
                  </Link>
                ) : undefined
              }
            />
          )}
        </Card>
      )}
    </>
  );
}
