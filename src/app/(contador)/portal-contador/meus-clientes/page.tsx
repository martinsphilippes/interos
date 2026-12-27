import type { Metadata } from "next";
import Link from "next/link";
import { ContactRound, Search, Upload } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { listOfficeClients } from "@/server/accountant-portal/office-clients";
import { referOfficeClientAction, saveOfficeClientAction, setOfficeClientStatusAction, tagOfficeClientsAction } from "@/server/accountant-portal/office-client-actions";
import { listOfficePeople, scopeOf } from "@/server/accountant-portal/scope";
import { setClientOwnersAction } from "@/server/accountant-portal/task-actions";
import { NO_REGIME, TAX_REGIMES, TAX_REGIME_LABELS, filterOfficeClients, tagsInUse, type OfficeClientStatus, type TaxRegime } from "@/domain/partners/office-clients";
import { formatNumber } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ClientGroupsButton, NewOfficeClientButton, OfficeClientsList } from "@/components/portal-contador/office-clients";

export const metadata: Metadata = { title: "Meus clientes" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Base própria de clientes do escritório (seção 8.1). Busca e filtros na URL; só os ativos por padrão. */
export default async function MeusClientes({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePortalScreen("contador.meus-clientes");
  const sp = await searchParams;
  const q = (one(sp.q) ?? "").slice(0, 100);
  const situacao = one(sp.situacao);
  const status: OfficeClientStatus | undefined = situacao === "todos" ? undefined : situacao === "inativo" ? "inativo" : "ativo";
  const regime = [...TAX_REGIMES, NO_REGIME].includes(one(sp.regime) ?? "") ? (one(sp.regime) as TaxRegime | typeof NO_REGIME) : undefined;
  const canManage = canPortal(ctx, "contador.meus-clientes.gerir");
  // Definir quem cuida de cada cliente é parte do TaskInter: só o responsável, com o módulo ligado.
  const canAssign = canPortal(ctx, "contador.tarefas.configurar");
  const showTasks = canPortal(ctx, "contador.tarefas.ver");
  const showFiles = canPortal(ctx, "contador.documentos.ver");
  const showApp = canPortal(ctx, "contador.app.acessos.ver");
  const scope = scopeOf(ctx);
  const [all, people] = await Promise.all([listOfficeClients(scope), canAssign ? listOfficePeople(scope, ["ativo"]) : []]);
  const tags = tagsInUse(all);
  const tag = tags.find((t) => t === one(sp.etiqueta));
  const rows = filterOfficeClients(all, { q, status, regime, tag });
  const canImport = canPortal(ctx, "contador.meus-clientes.importar");
  const canRefer = canPortal(ctx, "contador.meus-clientes.indicar");
  const importButton = canImport ? (
    <Button asChild variant="outline">
      <Link href="/portal-contador/meus-clientes/importar">
        <Upload /> Importar planilha
      </Link>
    </Button>
  ) : null;

  return (
    <PageContainer>
      <PageHeader
        title="Meus clientes"
        description={`Clientes do escritório ${ctx.office.name}. Não aparecem para a equipe da Intercert.`}
        actions={
          <>
            {importButton}
            {canManage && all.length ? (
              <ClientGroupsButton officeId={ctx.office.id} clients={all} tags={tags} people={people.map(({ person }) => ({ id: person.id, name: person.name }))} saveTag={tagOfficeClientsAction} saveOwners={canAssign ? setClientOwnersAction : undefined} />
            ) : null}
            {canManage ? <NewOfficeClientButton officeId={ctx.office.id} tags={tags} save={saveOfficeClientAction} /> : null}
          </>
        }
      />
      {all.length === 0 ? (
        <Card>
          <EmptyState icon={<ContactRound />} title="Comece trazendo seus clientes" description="Importe a planilha do seu sistema contábil ou cadastre um a um." action={importButton} />
        </Card>
      ) : (
        <>
          <Card className="mb-4">
            <CardContent>
              <form action="/portal-contador/meus-clientes" method="get" role="search" className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <label className="flex flex-1 flex-col gap-1.5 text-sm">
                  <span className="text-muted">Buscar</span>
                  <Input name="q" defaultValue={q} placeholder="Nome, CPF/CNPJ, código ou cidade" leadingIcon={<Search />} maxLength={100} />
                </label>
                <label className="flex flex-col gap-1.5 text-sm sm:w-44">
                  <span className="text-muted">Regime</span>
                  <Select name="regime" defaultValue={regime ?? ""} options={[{ value: "", label: "Todos" }, ...TAX_REGIMES.map((r) => ({ value: r, label: TAX_REGIME_LABELS[r] })), { value: NO_REGIME, label: "Sem regime" }]} />
                </label>
                {tags.length ? (
                  <label className="flex flex-col gap-1.5 text-sm sm:w-44">
                    <span className="text-muted">Etiqueta</span>
                    <Select name="etiqueta" defaultValue={tag ?? ""} options={[{ value: "", label: "Todas" }, ...tags.map((t) => ({ value: t, label: t }))]} />
                  </label>
                ) : null}
                <label className="flex flex-col gap-1.5 text-sm sm:w-36">
                  <span className="text-muted">Situação</span>
                  <Select name="situacao" defaultValue={status ?? "todos"} options={[{ value: "ativo", label: "Ativos" }, { value: "inativo", label: "Inativos" }, { value: "todos", label: "Todos" }]} />
                </label>
                <Button type="submit">Filtrar</Button>
              </form>
            </CardContent>
          </Card>
          <p className="mb-2 text-sm text-muted">
            {formatNumber(rows.length)} de {formatNumber(all.length)} cliente(s)
          </p>
          {rows.length ? (
            <OfficeClientsList
              key={`${q}|${status}|${regime}|${tag}`}
              officeId={ctx.office.id}
              rows={rows}
              tags={tags}
              showTasks={showTasks}
              showFiles={showFiles}
              showApp={showApp}
              actions={{ save: canManage ? saveOfficeClientAction : undefined, setStatus: canManage ? setOfficeClientStatusAction : undefined, refer: canRefer ? referOfficeClientAction : undefined }}
            />
          ) : (
            <Card>
              <EmptyState icon={<Search />} title="Nenhum cliente com esse filtro" description="Confira a busca ou troque os filtros." />
            </Card>
          )}
        </>
      )}
    </PageContainer>
  );
}
