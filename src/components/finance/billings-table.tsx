"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronRight, Receipt } from "lucide-react";
import type { BillingRow } from "@/server/finance/queries";
import { paymentMethodLabel } from "@/server/finance/schemas";
import { bankEmissionState, DEFAULT_EMISSION_LEAD_DAYS } from "@/domain/billing-emission";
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
import { pickForEmission } from "./bulk-pick";
import { useLeftOut } from "./left-out";
import { BillingActions, billingLabel, BoletoBadge, InvoiceBadge } from "./billing-actions";

const PAGE_SIZE = 25;

function DueInfo({ row }: { row: BillingRow }) {
  if (row.status === "vencida") return <span className="text-xs text-danger-fg">{-row.daysToDue} dia(s) de atraso</span>;
  if (row.status === "aberta") return <span className="text-xs text-muted">{row.daysToDue === 0 ? "vence hoje" : `em ${row.daysToDue} dia(s)`}</span>;
  if (row.status === "paga") return <span className="text-xs text-muted">pago {formatDate(row.paidAt)} · {paymentMethodLabel(row.method)}</span>;
  return null;
}

/** O que falta para o banco registrar o boleto: no cadastro do cliente (abre a ficha já nos campos) ou na cobrança. */
function BankCheckNote({ row }: { row: BillingRow }) {
  if (!row.bankCheck) return null;
  const { clientMissing, billing } = row.bankCheck;
  const missing = `Falta: ${clientMissing.join(", ")}`;
  return (
    <span className="flex max-w-60 flex-col items-start gap-1 whitespace-normal text-xs text-warning-fg">
      {clientMissing.length > 0 ? (
        // O toque vai além do texto (44px), sem alargar a linha.
        <ScreenLink href={`/clientes/${row.clientId}?editar=boleto`} className="relative font-medium underline underline-offset-2 after:absolute after:-inset-x-2 after:-inset-y-3" fallback={<span>{missing}</span>}>
          {missing}
          <ChevronRight className="ml-0.5 inline size-3.5" aria-hidden />
          <span className="sr-only"> (completar o cadastro de {row.clientName})</span>
        </ScreenLink>
      ) : null}
      {billing.map((problem) => (
        <span key={problem}>{problem}</span>
      ))}
    </span>
  );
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
  const pick = React.useMemo(() => pickForEmission(canBulk ? rows : [], leadDays), [canBulk, rows, leadDays]);
  const leftOut = useLeftOut("emissao");
  const selection = useBulkSelection(pick.selectable, leftOut);
  const canMark = pick.selectable.length > 0;
  const mark = (b: BillingRow) => <BulkCheckbox selection={selection} id={b.id} label={`Marcar ${billingLabel(b)} de ${b.clientName}, contrato ${b.contractNumber}`} />;
  const onlyIncomplete = useSearchParams().get("boleto") === "falta_dado" && canBulk;

  // Sempre montada, no mesmo lugar: a janela com o resultado do lote continua aberta mesmo quando a lista esvazia.
  const bulkBar = <BulkEmissionBar pick={pick} selection={selection} leftOut={leftOut} leadDays={leadDays} />;
  const leftOutNote = (b: BillingRow) => (selection.allowed(b.id) && leftOut.has(b.id) ? <span className="block text-xs text-muted">Fora das rodadas (você desmarcou)</span> : null);

  if (rows.length === 0) {
    return (
      <div>
        {bulkBar}
        {onlyIncomplete ? (
          <EmptyState icon={<Receipt />} title="Nenhum cadastro incompleto" description="Os clientes com cobrança à espera de boleto estão com os dados que o banco exige." />
        ) : (
          <EmptyState icon={<Receipt />} title="Nenhuma cobrança encontrada" description="Ajuste os filtros. Cobranças são geradas na página do contrato após a assinatura." />
        )}
      </div>
    );
  }

  return (
    <div>
      {bulkBar}
      <ul className="flex flex-col divide-y divide-border md:hidden">
        {visible.map((b) => (
          <li key={b.id} className={cn("flex items-start gap-3 px-4 py-3", b.status === "vencida" && "bg-danger-soft/40")}>
            {canMark ? mark(b) : null}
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
              {leftOutNote(b)}
              {b.bankCheck ? (
                <div className="mt-1.5">
                  <BankCheckNote row={b} />
                </div>
              ) : null}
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
              {canMark ? (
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
                  {canMark ? <TableCell className="w-10">{mark(b)}</TableCell> : null}
                  <TableCell className="max-w-[240px] font-medium @3xl:max-w-[210px] @5xl:max-w-[240px]">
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
                    {leftOutNote(b)}
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-col items-start gap-1">
                      <Badge variant={BILLING_STATUS_VARIANT[b.status]} size="sm">
                        {BILLING_STATUS_LABELS[b.status]}
                      </Badge>
                      <span className="flex flex-wrap gap-1 empty:hidden @5xl:hidden">
                        <BoletoBadge billing={b} />
                        <InvoiceBadge billing={b} />
                        <BankCheckNote row={b} />
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="hidden @5xl:table-cell">
                    <span className="flex flex-wrap gap-1">
                      {b.status !== "cancelada" || bankEmissionState(b) === "a_baixar" ? <BoletoBadge billing={b} /> : <span className="text-xs text-muted">—</span>}
                      <InvoiceBadge billing={b} />
                      <BankCheckNote row={b} />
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
