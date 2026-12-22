"use client";

import * as React from "react";
import Link from "next/link";
import { Receipt } from "lucide-react";
import type { BillingRow } from "@/server/finance/queries";
import { paymentMethodLabel } from "@/server/finance/schemas";
import { bankEmissionState, bulkEmissionCandidate, BULK_LIMIT, DEFAULT_EMISSION_LEAD_DAYS } from "@/domain/billing-emission";
import { formatCompetence, formatCurrency, formatDate } from "@/lib/format";
import { ScreenLink, useCanSeeFn } from "@/components/auth/access-provider";
import { hasBillingActions } from "./access-model";
import { useFinanceAccess } from "./finance-access";
import { money } from "./values";
import { BILLING_STATUS_LABELS, BILLING_STATUS_VARIANT } from "@/components/clients/labels";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination, paginate } from "@/components/ui/pagination";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { BulkCheckbox, BulkEmissionBar, useBulkSelection } from "./bulk-actions";
import { BillingActions, billingLabel, BoletoBadge, InvoiceBadge } from "./billing-actions";

const PAGE_SIZE = 25;

function DueInfo({ row }: { row: BillingRow }) {
  if (row.status === "vencida") return <span className="text-xs text-danger-fg">{-row.daysToDue} dia(s) de atraso</span>;
  if (row.status === "aberta") return <span className="text-xs text-muted">{row.daysToDue === 0 ? "vence hoje" : `em ${row.daysToDue} dia(s)`}</span>;
  if (row.status === "paga") return <span className="text-xs text-muted">pago {formatDate(row.paidAt)} · {paymentMethodLabel(row.method)}</span>;
  return null;
}

/** Lista de cobranças com paginação em memória e ações (pagamento, WhatsApp, ligação, cancelamento). */
export function BillingsTable({ rows, leadDays = DEFAULT_EMISSION_LEAD_DAYS }: { rows: BillingRow[]; /** Dias antes do vencimento em que o boleto vai ao banco. */ leadDays?: number }) {
  // Capacidades do servidor: menu de ações (uma chave por ação) e valores ("Restrito" sem Visualizar valores).
  const access = useFinanceAccess();
  const canOperate = hasBillingActions(access);
  const hidden = !access.values;
  const canSee = useCanSeeFn();
  const [page, setPage] = React.useState(1);
  const [prevRows, setPrevRows] = React.useState(rows);
  if (rows !== prevRows) {
    setPrevRows(rows);
    setPage(1);
  }
  const visible = paginate(rows, page, PAGE_SIZE);
  // «Emitir no banco» em lote: só com o banco conectado (capacidade do servidor) e nas cobranças que esperam boleto.
  const canBulk = access.billings.bankEmit && access.billings.boletoView && !hidden;
  const candidates = React.useMemo(() => (canBulk ? rows.filter((b) => bulkEmissionCandidate(b, b.daysToDue)) : []), [canBulk, rows]);
  const selection = useBulkSelection(candidates.map((b) => b.id));
  const inWindow = candidates.filter((b) => b.daysToDue > 0 && b.daysToDue <= leadDays);
  const mark = (b: BillingRow) => <BulkCheckbox selection={selection} id={b.id} label={`Marcar ${billingLabel(b)} de ${b.clientName}, contrato ${b.contractNumber}`} />;

  // Sempre montada, no mesmo lugar: a janela com o resultado do lote continua aberta mesmo quando a lista esvazia.
  const bulkBar = (
    <BulkEmissionBar
      visible={candidates.length > 0}
      selection={selection}
      quickIds={inWindow.map((b) => b.id)}
      quickLabel={`Marcar as que vencem em até ${leadDays} dias (${Math.min(inWindow.length, BULK_LIMIT)})`}
    />
  );

  if (rows.length === 0) {
    return (
      <div>
        {bulkBar}
        <EmptyState icon={<Receipt />} title="Nenhuma cobrança encontrada" description="Ajuste os filtros. Cobranças são geradas na página do contrato após a assinatura." />
      </div>
    );
  }

  return (
    <div>
      {bulkBar}
      <ul className="flex flex-col divide-y divide-border md:hidden">
        {visible.map((b) => (
          <li key={b.id} className={cn("flex items-start gap-3 px-4 py-3", b.status === "vencida" && "bg-danger-soft/40")}>
            {candidates.length > 0 ? mark(b) : null}
            <div className="min-w-0 flex-1">
              {canSee(`/financeiro/contratos/${b.contractId}`) ? (
                <Link href={`/financeiro/contratos/${b.contractId}`} className="block truncate font-medium hover:text-brand">
                  {b.clientName}
                </Link>
              ) : (
                <span className="block truncate font-medium">{b.clientName}</span>
              )}
              <p className="text-xs text-muted">
                {billingLabel(b)} · {money(b.amount, hidden)} · vence {formatDate(b.dueDate)}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <Badge variant={BILLING_STATUS_VARIANT[b.status]} size="sm">
                  {BILLING_STATUS_LABELS[b.status]}
                </Badge>
                <BoletoBadge billing={b} />
                <InvoiceBadge billing={b} />
                <DueInfo row={b} />
              </div>
            </div>
            {canOperate ? <BillingActions billing={b} compact /> : null}
          </li>
        ))}
      </ul>
      <div className="hidden md:block">
        {/*
          Colunas pela largura da lista (container query): sempre à vista cliente, valor, vencimento, status e ações
          (coluna fixa à direita). Contrato, cobrança/competência e boleto entram quando cabem; antes disso vão em
          segunda linha (contrato e cobrança embaixo do cliente; boleto e nota embaixo do status).
        */}
        <Table stickyEnd={canOperate} wrapperClassName="@container" className="min-w-[600px]">
          <TableHeader>
            <TableRow>
              {candidates.length > 0 ? (
                <TableHead className="w-10">
                  <span className="sr-only">Marcar para emitir em lote</span>
                </TableHead>
              ) : null}
              <TableHead>Cliente</TableHead>
              <TableHead className="hidden @5xl:table-cell">Contrato</TableHead>
              <TableHead className="hidden @3xl:table-cell">Cobrança</TableHead>
              <TableHead className="text-right">Valor</TableHead>
              <TableHead>Vencimento</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden @5xl:table-cell">Boleto</TableHead>
              {canOperate ? (
                <TableHead sticky="end" className="text-right">
                  Ações
                </TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((b) => {
              const overdue = b.status === "vencida";
              return (
                <TableRow key={b.id} className={cn(overdue && "bg-danger-soft/40 hover:bg-danger-soft/60")}>
                  {candidates.length > 0 ? <TableCell className="w-10">{mark(b)}</TableCell> : null}
                  <TableCell className="max-w-[240px] font-medium">
                    <span className="block truncate">
                      <ScreenLink href={`/clientes/${b.clientId}?aba=financeiro`} className="hover:text-brand" fallback={b.clientName}>
                        {b.clientName}
                      </ScreenLink>
                    </span>
                    {/* Contrato com o mesmo link da coluna própria, enquanto ela não cabe. */}
                    <span className="block truncate text-xs font-normal text-muted @5xl:hidden">
                      <ScreenLink href={`/financeiro/contratos/${b.contractId}`} className="hover:text-brand" fallback={b.contractNumber}>
                        {b.contractNumber}
                      </ScreenLink>
                    </span>
                    <span className="block truncate text-xs font-normal text-muted @3xl:hidden">
                      {billingLabel(b)} · {formatCompetence(b.competence)}
                    </span>
                  </TableCell>
                  <TableCell className="hidden whitespace-nowrap text-sm @5xl:table-cell">
                    <ScreenLink href={`/financeiro/contratos/${b.contractId}`} className="text-muted hover:text-brand" fallback={<span className="text-muted">{b.contractNumber}</span>}>
                      {b.contractNumber}
                    </ScreenLink>
                  </TableCell>
                  <TableCell className="hidden whitespace-nowrap @3xl:table-cell">
                    {billingLabel(b)}
                    <span className="block text-xs capitalize text-muted">{formatCompetence(b.competence)}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">
                    {money(b.amount, hidden)}
                    {!hidden && b.paidAmount !== undefined && b.paidAmount !== b.amount ? <span className="block text-xs text-muted">pago {formatCurrency(b.paidAmount)}</span> : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <span className={overdue ? "text-danger-fg" : undefined}>{formatDate(b.dueDate)}</span>
                    <span className="block">
                      <DueInfo row={b} />
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-col items-start gap-1">
                      <Badge variant={BILLING_STATUS_VARIANT[b.status]} size="sm">
                        {BILLING_STATUS_LABELS[b.status]}
                      </Badge>
                      <span className="flex flex-wrap gap-1 empty:hidden @5xl:hidden">
                        <BoletoBadge billing={b} />
                        <InvoiceBadge billing={b} />
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="hidden @5xl:table-cell">
                    <span className="flex flex-wrap gap-1">
                      {b.status !== "cancelada" || bankEmissionState(b) === "a_baixar" ? <BoletoBadge billing={b} /> : <span className="text-xs text-muted">—</span>}
                      <InvoiceBadge billing={b} />
                    </span>
                  </TableCell>
                  {canOperate ? (
                    // Coluna fixa: fundo opaco com o mesmo tom da linha vencida.
                    <TableCell sticky="end" className={cn("text-right", overdue && "bg-[color-mix(in_srgb,var(--color-danger)_6%,var(--color-surface))]")}>
                      <BillingActions billing={b} payButtonClassName="hidden @3xl:inline-flex" />
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {rows.length > PAGE_SIZE ? <Pagination className="border-t border-border px-4 py-3" page={page} pageSize={PAGE_SIZE} total={rows.length} onPageChange={setPage} /> : null}
    </div>
  );
}
