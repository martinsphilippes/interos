import Link from "next/link";
import { Building2, ChevronRight, Plus } from "lucide-react";
import type { ClientListItem } from "@/server/clients/queries";
import { formatCurrency, formatDocument, formatRelative, initials } from "@/lib/format";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ClientStatusBadge, HealthIndicator, StageBadge } from "./client-badges";
import { accountManager } from "./overview-model";

export interface ClientsTableProps {
  items: ClientListItem[];
  /** Há filtros ativos (muda o texto do estado vazio). */
  filtered?: boolean;
}

function Owners({ client }: { client: ClientListItem }) {
  const owners = [
    client.ownerSales ? { ...client.ownerSales, role: "Comercial" } : null,
    client.ownerCs ? { ...client.ownerCs, role: "CS" } : null,
  ].filter((o): o is NonNullable<typeof o> => o !== null);
  if (owners.length === 0) return <span className="text-muted-light">—</span>;
  return (
    <span className="flex -space-x-1.5">
      {owners.map((o) => (
        <Avatar key={`${o.role}-${o.id}`} name={o.name} src={o.avatarUrl} size="sm" className="ring-2 ring-surface" title={`${o.role}: ${o.name}`} />
      ))}
    </span>
  );
}

/** Gestor da conta pela mesma regra da ficha (comercial → implantação → CS conforme o estágio). */
function Manager({ client }: { client: ClientListItem }) {
  const users = Object.fromEntries([client.ownerSales, client.ownerCs].filter((u): u is NonNullable<typeof u> => Boolean(u)).map((u) => [u.id, u]));
  const manager = accountManager(client, users);
  if (!manager.user) return <Owners client={client} />;
  return (
    <span className="flex min-w-0 items-center gap-2" title={`${manager.area}: ${manager.user.name}`}>
      <Avatar name={manager.user.name} src={manager.user.avatarUrl} size="sm" />
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-sm">{manager.user.name.split(" ")[0]}</span>
        <span className="block truncate text-[11px] text-muted">{manager.area}</span>
      </span>
    </span>
  );
}

function cityLabel(client: ClientListItem): string {
  const city = client.address?.city;
  const state = client.address?.state;
  if (!city && !state) return "—";
  return [city, state].filter(Boolean).join("/");
}

/** Tabela densa (md+) e cards (mobile) da lista de clientes. Linhas inteiras levam à ficha 360º. */
export function ClientsTable({ items, filtered }: ClientsTableProps) {
  if (items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<Building2 />}
          title={filtered ? "Nenhum cliente com esses filtros" : "Nenhum cliente cadastrado"}
          description={filtered ? "Ajuste a busca ou limpe os filtros para ver outros clientes." : "Cadastre o primeiro cliente para iniciar a jornada dele no INTEROS."}
          action={
            !filtered ? (
              <Button asChild>
                <Link href="/clientes/novo">
                  <Plus /> Novo cliente
                </Link>
              </Button>
            ) : undefined
          }
        />
      </Card>
    );
  }

  return (
    <>
      {/*
       * Desktop. Colunas por largura: iPad em pé (~700px) cliente, status, etapa, MRR e saúde; iPad deitado (~850px)
       * + gestor da conta; computador + cidade e última interação (a cidade também está na busca e nos filtros).
       */}
      <Card className="hidden overflow-hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Cliente</TableHead>
              <TableHead className="hidden xl:table-cell">Cidade</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Etapa</TableHead>
              <TableHead className="text-right">MRR</TableHead>
              <TableHead>Saúde</TableHead>
              <TableHead className="hidden lg:table-cell">Gestor da conta</TableHead>
              <TableHead className="hidden xl:table-cell">Última interação</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((client) => (
              <TableRow key={client.id} className="relative">
                <TableCell className="min-w-[13rem] max-w-[340px]">
                  <Link href={`/clientes/${client.id}`} className="flex min-w-0 items-center gap-3 after:absolute after:inset-0 after:content-['']">
                    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-secondary/25 bg-gradient-to-br from-secondary/30 to-info/10 text-xs font-bold text-foreground">
                      {initials(client.tradeName)}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-foreground">{client.tradeName}</span>
                      <span className="block truncate text-xs text-muted">{client.document ? formatDocument(client.document) : client.legalName}</span>
                    </span>
                  </Link>
                </TableCell>
                <TableCell className="hidden whitespace-nowrap xl:table-cell">{cityLabel(client)}</TableCell>
                <TableCell>
                  <ClientStatusBadge status={client.status} />
                </TableCell>
                <TableCell>
                  <StageBadge stage={client.currentStage} />
                </TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{client.mrr > 0 ? formatCurrency(client.mrr) : <span className="text-muted-light">—</span>}</TableCell>
                <TableCell>
                  <HealthIndicator score={client.healthScore} level={client.healthLevel} />
                </TableCell>
                <TableCell className="hidden max-w-[160px] lg:table-cell">
                  <Manager client={client} />
                </TableCell>
                <TableCell className="hidden whitespace-nowrap text-muted xl:table-cell">{client.lastInteractionAt ? formatRelative(client.lastInteractionAt) : "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      {/* Mobile */}
      <ul className="flex flex-col gap-2 md:hidden">
        {items.map((client) => (
          <li key={client.id}>
            <Link href={`/clientes/${client.id}`} className="flex min-h-[44px] items-center gap-3 rounded-lg border border-border bg-surface p-3 shadow-card transition-colors active:bg-surface-hover">
              <div className="min-w-0 flex-1">
                <div className="flex items-start gap-2">
                  <p className="line-clamp-2 min-w-0 flex-1 break-words font-medium">{client.tradeName}</p>
                  <ClientStatusBadge status={client.status} />
                </div>
                {/* Cidade e CNPJ quebram entre si (o CNPJ nunca é cortado nem partido no meio). */}
                <p className="mt-0.5 text-xs text-muted">
                  {cityLabel(client)} · <span className="whitespace-nowrap">{formatDocument(client.document)}</span>
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <StageBadge stage={client.currentStage} />
                  {client.mrr > 0 ? <span className="tabular-nums text-foreground">{formatCurrency(client.mrr)}/mês</span> : null}
                  <HealthIndicator score={client.healthScore} level={client.healthLevel} />
                  <span className="text-muted">{client.lastInteractionAt ? formatRelative(client.lastInteractionAt) : "sem interação"}</span>
                </div>
              </div>
              <Owners client={client} />
              <ChevronRight className="size-4 shrink-0 text-muted-light" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
