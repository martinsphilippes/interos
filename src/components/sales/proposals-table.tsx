"use client";

import * as React from "react";
import { FileText, Plus } from "lucide-react";
import type { Opportunity, Proposal } from "@/domain/types";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCurrency, formatDate } from "@/lib/format";
import type { ProductOption, ProposalRow } from "@/server/sales/queries";
import { PROPOSAL_STATUS_LABELS } from "./model";
import { ProposalStatusBadge } from "./opportunity-bits";
import { ProposalEditorDialog } from "./proposal-editor-dialog";
import { useSalesAccess } from "./sales-access";
import { useSalesUrl } from "./use-sales-url";

const STATUSES: Proposal["status"][] = ["rascunho", "enviada", "visualizada", "negociacao", "aceita", "recusada", "vencida"];
/**
 * Filtro "Aguardando o cliente" (?status=aguardando): enviadas, visualizadas ou em negociação e ainda na validade. É a
 * lista que soma o card "Propostas enviadas" da Central de Vendas.
 */
const AWAITING = "aguardando";
const AWAITING_STATUSES = new Set<Proposal["status"]>(["enviada", "visualizada", "negociacao"]);

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

export interface NewProposalButtonProps {
  opportunityOptions: { id: string; title: string; clientName: string; products: Opportunity["products"] }[];
  products: ProductOption[];
}

/**
 * "Nova proposta" (só com vendas.propostas.criar), no cabeçalho da página como as outras telas de Vendas: na barra de
 * filtros ele espremia a busca, o "Mostrar versões anteriores" e o contador no iPad deitado.
 */
export function NewProposalButton({ opportunityOptions, products }: NewProposalButtonProps) {
  const { navigate } = useSalesUrl();
  const caps = useSalesAccess();
  const [creating, setCreating] = React.useState(false);
  if (!caps.proposals.create) return null;
  return (
    <>
      <Button onClick={() => setCreating(true)} disabled={opportunityOptions.length === 0} title={opportunityOptions.length === 0 ? "Nenhuma oportunidade aberta para propor" : undefined} className="min-h-[44px] md:min-h-0">
        <Plus /> Nova proposta
      </Button>
      {creating ? <ProposalEditorDialog open onOpenChange={setCreating} opportunityOptions={opportunityOptions} products={products} onSaved={(id) => navigate({ proposta: id })} /> : null}
    </>
  );
}

/** Lista de propostas com filtro por status (efetivo, inclui vencida) e busca; vira cards no celular. */
export function ProposalsTable({ rows }: { rows: ProposalRow[] }) {
  const { searchParams, setLocal, navigate } = useSalesUrl();
  const q = searchParams.get("q") ?? "";
  const status = searchParams.get("status") ?? "";
  const allVersions = searchParams.get("versoes") === "1";
  const term = normalize(q.trim());
  const filtered = rows.filter(
    (r) =>
      (allVersions || r.isLatest) &&
      (!status || (status === AWAITING ? AWAITING_STATUSES.has(r.effectiveStatus) : r.effectiveStatus === status)) &&
      (!term || normalize(`${r.number} ${r.clientName} ${r.opportunityTitle} ${r.ownerName}`).includes(term)),
  );
  const open = (id: string) => navigate({ proposta: id });

  return (
    <div>
      {/* Faixa que quebra linha em vez de espremer: nada aqui encolhe abaixo do próprio texto. */}
      <div className="mb-4 flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:gap-x-3">
        <SearchInput value={q} onChange={(v) => setLocal({ q: v })} debounceMs={200} placeholder="Buscar número, cliente ou vendedor…" size="sm" className="md:w-80 md:shrink-0" />
        <Select size="sm" aria-label="Status" value={status} onChange={(e) => setLocal({ status: e.target.value })} className="md:w-48 md:shrink-0">
          <option value="">Todos os status</option>
          <option value={AWAITING}>Aguardando o cliente</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {PROPOSAL_STATUS_LABELS[s]}
            </option>
          ))}
        </Select>
        <Switch size="sm" checked={allVersions} onCheckedChange={(v) => setLocal({ versoes: v ? "1" : null })} label="Mostrar versões anteriores" className="shrink-0 whitespace-nowrap" />
        <span className="whitespace-nowrap text-xs text-muted tabular-nums md:ml-auto">
          {filtered.length} de {rows.length}
        </span>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface">
          <EmptyState icon={<FileText />} title="Nenhuma proposta encontrada" description={rows.length === 0 ? "Crie a primeira proposta a partir de uma oportunidade aberta." : "Ajuste os filtros."} />
        </div>
      ) : (
        <>
          {/*
           * Colunas por tamanho: número, cliente, status, mensal e validade sempre; adesão a partir de lg (antes disso
           * fica embaixo do mensal) e vendedor a partir de xl (antes disso, numa linha própria na célula do cliente). A
           * validade fica por último por estar sempre visível: o recuo da borda (last:pr-4) nunca cai numa coluna escondida.
           */}
          <div className="hidden overflow-hidden rounded-lg border border-border bg-surface md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Número</TableHead>
                  <TableHead>Cliente / oportunidade</TableHead>
                  <TableHead className="hidden xl:table-cell">Vendedor</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Mensal</TableHead>
                  <TableHead className="hidden text-right lg:table-cell">Adesão</TableHead>
                  <TableHead>Validade</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((r) => (
                  <TableRow key={r.id} clickable onClick={() => open(r.id)}>
                    <TableCell className="whitespace-nowrap font-medium tabular-nums">
                      {r.number} <span className="text-muted">v{r.version}</span>
                    </TableCell>
                    {/* line-clamp-1 (e não truncate): corta com reticências mas deixa a coluna encolher quando falta espaço. */}
                    <TableCell className="min-w-[180px] max-w-[300px]">
                      <p className="line-clamp-1 font-medium" title={r.clientName}>
                        {r.clientName}
                      </p>
                      <p className="line-clamp-1 text-xs text-muted" title={r.opportunityTitle}>
                        {r.opportunityTitle}
                      </p>
                      <p className="line-clamp-1 text-xs text-muted xl:hidden" title={r.ownerName}>
                        Vendedor: {r.ownerName}
                      </p>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-sm xl:table-cell">{r.ownerName}</TableCell>
                    <TableCell>
                      <ProposalStatusBadge status={r.effectiveStatus} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      {formatCurrency(r.monthlyTotal)}
                      {r.setupTotal > 0 ? <span className="block text-xs text-muted lg:hidden">+ {formatCurrency(r.setupTotal)} adesão</span> : null}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums lg:table-cell">{formatCurrency(r.setupTotal)}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm">{formatDate(r.validUntil)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="flex flex-col gap-2 md:hidden">
            {filtered.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => open(r.id)} className="w-full rounded-lg border border-border bg-surface p-3 text-left shadow-card active:bg-surface-hover">
                  <div className="flex items-center justify-between gap-2">
                    <span className="whitespace-nowrap font-medium tabular-nums">
                      {r.number} v{r.version}
                    </span>
                    <ProposalStatusBadge status={r.effectiveStatus} />
                  </div>
                  <p className="mt-0.5 truncate text-sm">{r.clientName}</p>
                  <p className="mt-1 text-xs text-muted tabular-nums">
                    {formatCurrency(r.monthlyTotal)}/mês · {formatCurrency(r.setupTotal)} adesão · até {formatDate(r.validUntil)}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
