"use client";

import * as React from "react";
import { Target } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination, paginate } from "@/components/ui/pagination";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCurrency } from "@/lib/format";
import type { OpportunityRow, PipelineStage, ProductOption, UserLite } from "@/server/sales/queries";
import { NextActionLabel, ProposalIcon, StageBadge, TemperatureDot } from "./opportunity-bits";
import { OpportunityFilterBar, applyFilters, readFilters } from "./opportunity-filters";
import { useSalesUrl } from "./use-sales-url";
import { RelativeTime } from "@/components/ui/relative-time";

export interface OpportunitiesTableProps {
  rows: OpportunityRow[];
  stages: PipelineStage[];
  sellers: UserLite[];
  products: ProductOption[];
  currentUserId: string;
  competence: string;
}

const PAGE_SIZE = 25;

/** `ownerName` chega assim do servidor quando o vendedor não existe mais (src/server/sales/queries.ts). */
const NO_SELLER = "Sem vendedor";

/** Primeiro nome do vendedor; sem vendedor de verdade, o texto inteiro ("Sem vendedor", e não "Sem"). */
function sellerFirstName(name: string): string {
  return name === NO_SELLER ? name : name.split(" ")[0];
}

/** Tabela completa com filtros/ordenação na URL; vira cards no celular. Clique abre o drawer. */
export function OpportunitiesTable({ rows, stages, sellers, products, currentUserId, competence }: OpportunitiesTableProps) {
  const { searchParams, navigate } = useSalesUrl();
  const filters = React.useMemo(() => readFilters((k) => searchParams.get(k)), [searchParams]);
  const filtered = React.useMemo(() => applyFilters(rows, filters, { userId: currentUserId, competence }), [rows, filters, currentUserId, competence]);
  const [page, setPage] = React.useState(1);
  const [prevFiltered, setPrevFiltered] = React.useState(filtered);
  if (filtered !== prevFiltered) {
    setPrevFiltered(filtered);
    setPage(1);
  }
  const visible = paginate(filtered, page, PAGE_SIZE);
  const stageLabel = (key: string) => stages.find((s) => s.key === key)?.label;
  const open = (id: string) => navigate({ oportunidade: id });
  const totals = filtered.reduce((acc, r) => ({ monthly: acc.monthly + r.monthlyTotal, setup: acc.setup + r.setupTotal }), { monthly: 0, setup: 0 });

  return (
    <div>
      <OpportunityFilterBar filters={filters} sellers={sellers} products={products} variant="tabela" stages={stages} count={filtered.length} total={rows.length} />
      {filtered.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface">
          <EmptyState icon={<Target />} title="Nenhuma oportunidade encontrada" description="Ajuste os filtros ou limpe-os para ver todas." />
        </div>
      ) : (
        <>
          {/*
           * Colunas por tamanho: cliente, etapa, mensal e próxima ação sempre (a adesão desce para baixo do mensal, o
           * vendedor para uma linha própria embaixo do título e a última atividade para baixo da etapa até caberem como
           * colunas); vendedor com nome a partir de lg (iPad deitado); adesão e última atividade a partir de xl. A próxima
           * ação fica por último por estar sempre visível: o recuo da borda (last:pr-4) nunca cai numa coluna escondida.
           */}
          <div className="hidden overflow-hidden rounded-lg border border-border bg-surface md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cliente / oportunidade</TableHead>
                  <TableHead>Etapa</TableHead>
                  <TableHead className="text-right">Mensal</TableHead>
                  <TableHead className="hidden text-right xl:table-cell">Adesão</TableHead>
                  <TableHead className="hidden lg:table-cell">Vendedor</TableHead>
                  <TableHead className="hidden xl:table-cell">Atividade</TableHead>
                  <TableHead>Próxima ação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((r) => (
                  <TableRow key={r.id} clickable onClick={() => open(r.id)}>
                    {/* line-clamp-1 (e não truncate): corta com reticências mas deixa a coluna encolher quando falta espaço. */}
                    <TableCell className="min-w-[200px] max-w-[320px]">
                      <div className="flex items-center gap-2">
                        <TemperatureDot temperature={r.temperature} withLabel={false} />
                        <span className="line-clamp-1 min-w-0 font-medium" title={r.clientName}>
                          {r.clientName}
                        </span>
                        <ProposalIcon status={r.proposalStatus} />
                      </div>
                      <p className="line-clamp-1 text-xs text-muted" title={r.title}>
                        {r.title}
                      </p>
                      <p className="line-clamp-1 text-xs text-muted lg:hidden" title={r.ownerName}>
                        {r.ownerName === NO_SELLER ? NO_SELLER : `Vendedor: ${sellerFirstName(r.ownerName)}`}
                      </p>
                    </TableCell>
                    <TableCell>
                      <StageBadge stage={r.stage} label={stageLabel(r.stage)} />
                      {r.stalled ? <span className="ml-1.5 text-xs font-medium text-warning-fg">parada</span> : null}
                      <span className="mt-0.5 block whitespace-nowrap text-xs text-muted xl:hidden">
                        Atividade <RelativeTime value={r.lastActivityAt} />
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      {formatCurrency(r.monthlyTotal)}
                      {r.setupTotal > 0 ? <span className="block text-xs text-muted xl:hidden">+ {formatCurrency(r.setupTotal)} adesão</span> : null}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums xl:table-cell">{formatCurrency(r.setupTotal)}</TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <span className="inline-flex items-center gap-2 whitespace-nowrap" title={r.ownerName}>
                        <Avatar name={r.ownerName} src={r.ownerAvatarUrl} size="xs" />
                        <span className="text-sm">{sellerFirstName(r.ownerName)}</span>
                      </span>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-xs text-muted xl:table-cell">
                      <RelativeTime value={r.lastActivityAt} />
                    </TableCell>
                    <TableCell className="min-w-[150px] max-w-[240px]">
                      <NextActionLabel opp={r} stacked />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="flex flex-col gap-2 md:hidden">
            {visible.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => open(r.id)} className="w-full rounded-lg border border-border bg-surface p-3 text-left shadow-card active:bg-surface-hover">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <TemperatureDot temperature={r.temperature} withLabel={false} />
                      <span className="truncate font-medium">{r.clientName}</span>
                    </span>
                    <StageBadge stage={r.stage} label={stageLabel(r.stage)} />
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted">{r.title}</p>
                  <p className="mt-1.5 text-sm font-medium tabular-nums">
                    {formatCurrency(r.monthlyTotal)}/mês <span className="font-normal text-muted">+ {formatCurrency(r.setupTotal)} adesão</span>
                  </p>
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <NextActionLabel opp={r} compact />
                    <Avatar name={r.ownerName} src={r.ownerAvatarUrl} size="xs" />
                  </div>
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted tabular-nums">
              Soma do filtro: {formatCurrency(totals.monthly)}/mês · {formatCurrency(totals.setup)} adesão
            </p>
            <Pagination page={page} pageSize={PAGE_SIZE} total={filtered.length} onPageChange={setPage} />
          </div>
        </>
      )}
    </div>
  );
}
