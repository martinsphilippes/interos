import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Route } from "lucide-react";
import { requireScreen } from "@/server/auth/session";
import { csCapabilities, csLinks } from "@/server/cs/access";
import { getSuccessPlan, listSuccessPlans } from "@/server/cs/queries";
import { SUCCESS_PLAN_ORIGIN_LABELS, SUCCESS_PLAN_STATUS_LABELS, SUCCESS_PLAN_STATUS_VARIANT } from "@/server/cs/schemas";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Progress } from "@/components/ui/progress";
import { ScrollRow } from "@/components/ui/scroll-row";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { OwnerCell } from "@/components/cs/cs-bits";
import { PlanDrawer } from "@/components/cs/plan-drawer";
import { ScopeSelect } from "@/components/cs/scope-select";

export const metadata: Metadata = { title: "Planos de sucesso" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const STATUS_TABS = [
  { value: "ativo", label: "Ativos" },
  { value: "concluido", label: "Concluídos" },
  { value: "cancelado", label: "Cancelados" },
  { value: "todos", label: "Todos" },
] as const;

/**
 * Planos de sucesso: lista por status e drawer de detalhe/edição (ações sincronizadas com tarefas). Tela cs.planos;
 * lista e plano aberto (?plano=) respeitam o escopo efetivo; sem permissão de edição o drawer fica somente leitura.
 */
export default async function PlansPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("cs.planos");
  const caps = csCapabilities(user);
  const links = csLinks(user);
  const params = await searchParams;
  const planId = typeof params.plano === "string" ? params.plano : undefined;
  const creating = params.novo === "1" && caps.createPlan;
  const initialClientId = typeof params.cliente === "string" ? params.cliente : undefined;
  const [data, plan] = await Promise.all([listSuccessPlans(user, params), planId ? getSuccessPlan(planId, user) : Promise.resolve(null)]);
  const clientName = plan ? data.clients.find((c) => c.id === plan.clientId)?.tradeName ?? data.rows.find((r) => r.plan.id === plan.id)?.tradeName : undefined;
  const link = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams({ responsavel: data.scope.param, status: data.status });
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    return `/cs/planos?${next.toString()}`;
  };
  const now = new Date().toISOString();

  return (
    <PageContainer>
      <PageHeader
        title="Planos de sucesso"
        description="Objetivos com ações que viram tarefas reais. Planos automáticos nascem quando a saúde entra em risco."
        breadcrumbs={[{ label: "Customer Success", href: links.portfolio ? "/cs" : undefined }, { label: "Planos de sucesso" }]}
        actions={
          <>
            <ScopeSelect owners={data.owners} value={data.scope.param} restricted={data.scope.restricted} />
            {caps.createPlan ? (
              <Button asChild size="sm">
                <Link href={link({ novo: "1", plano: null })} scroll={false}>
                  <Plus /> Novo plano
                </Link>
              </Button>
            ) : null}
          </>
        }
      >
        <nav aria-label="Status">
          <ScrollRow className="gap-1 border-b border-border">
            {STATUS_TABS.map((t) => (
              <Link
                key={t.value}
                href={link({ status: t.value })}
                aria-current={data.status === t.value ? "page" : undefined}
                className={cn("-mb-px inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-sm font-medium", data.status === t.value ? "border-brand text-foreground" : "border-transparent text-muted hover:text-foreground")}
              >
                {t.label}
                {t.value !== "todos" ? <span className="rounded-full bg-surface-hover px-1.5 text-xs tabular-nums">{data.counts[t.value]}</span> : null}
              </Link>
            ))}
          </ScrollRow>
        </nav>
      </PageHeader>

      {data.rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Route />}
            title="Nenhum plano neste filtro"
            description={caps.createPlan ? "Crie um plano para organizar as ações de sucesso de um cliente." : "Nenhum plano de sucesso na carteira que você acompanha."}
            action={
              caps.createPlan ? (
                <Button asChild>
                  <Link href={link({ novo: "1" })} scroll={false}>
                    <Plus /> Novo plano
                  </Link>
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          <Card className="hidden overflow-hidden md:block">
            {/*
             * O objetivo é o que identifica o plano: tem largura mínima (nunca fica espremido em ~100px). iPad em pé:
             * cliente, objetivo, ações, checkpoint e status; iPad deitado: + responsável; computador: + origem.
             */}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Objetivo</TableHead>
                  <TableHead className="hidden lg:table-cell">Responsável</TableHead>
                  <TableHead>Ações</TableHead>
                  <TableHead>Checkpoint</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden xl:table-cell">Origem</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rows.map((r) => (
                  <TableRow key={r.plan.id}>
                    <TableCell className="min-w-[8rem] font-medium">{r.tradeName}</TableCell>
                    <TableCell className="min-w-[13rem] max-w-[360px]">
                      <Link href={link({ plano: r.plan.id })} scroll={false} className="line-clamp-3 hover:text-brand hover:underline" title={r.plan.objective}>
                        {r.plan.objective}
                      </Link>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <OwnerCell owner={r.owner} />
                    </TableCell>
                    <TableCell className="w-32 min-w-[7rem]">
                      <Progress value={r.total ? (r.done / r.total) * 100 : 0} size="sm" tone="success" />
                      <p className="mt-0.5 text-xs tabular-nums text-muted">
                        {r.done}/{r.total}
                        {r.overdueActions > 0 && r.plan.status === "ativo" ? <span className="text-danger-fg"> · {r.overdueActions} atrasada(s)</span> : null}
                      </p>
                    </TableCell>
                    <TableCell className={cn("whitespace-nowrap text-sm", r.plan.status === "ativo" && r.plan.checkpointAt && r.plan.checkpointAt < now ? "text-danger-fg" : "text-muted")}>{formatDate(r.plan.checkpointAt)}</TableCell>
                    <TableCell>
                      <Badge variant={SUCCESS_PLAN_STATUS_VARIANT[r.plan.status]} size="sm">
                        {SUCCESS_PLAN_STATUS_LABELS[r.plan.status]}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden text-sm text-muted xl:table-cell">{SUCCESS_PLAN_ORIGIN_LABELS[r.plan.origin]}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          <ul className="flex flex-col gap-3 md:hidden">
            {data.rows.map((r) => (
              <li key={r.plan.id}>
                <Link href={link({ plano: r.plan.id })} scroll={false} className="block rounded-lg border border-border bg-surface p-4 shadow-card">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-medium">{r.tradeName}</p>
                    <Badge variant={SUCCESS_PLAN_STATUS_VARIANT[r.plan.status]} size="sm">
                      {SUCCESS_PLAN_STATUS_LABELS[r.plan.status]}
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm">{r.plan.objective}</p>
                  <Progress value={r.total ? (r.done / r.total) * 100 : 0} size="sm" tone="success" className="mt-2" />
                  <p className="mt-1 text-xs text-muted">
                    {r.done}/{r.total} ações · {r.owner?.name ?? "—"} · {SUCCESS_PLAN_ORIGIN_LABELS[r.plan.origin]}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      <PlanDrawer plan={plan} clientName={clientName} creating={creating} initialClientId={initialClientId} users={data.users} clients={data.clients} currentUserId={user.id} capabilities={caps} links={links} />
    </PageContainer>
  );
}
