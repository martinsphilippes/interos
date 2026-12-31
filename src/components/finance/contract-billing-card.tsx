"use client";

import * as React from "react";
import { CalendarPlus, Receipt, Star } from "lucide-react";
import type { Billing } from "@/domain/types";
import { generateBillingsAction, generateNextBillingsAction } from "@/server/finance/actions";
import { paymentMethodLabel } from "@/server/finance/schemas";
import { formatCompetence, formatCurrency, formatDate } from "@/lib/format";
import { BILLING_STATUS_LABELS, BILLING_STATUS_VARIANT } from "@/components/clients/labels";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { BillingActions, billingLabel, BoletoBadge, InvoiceBadge } from "./billing-actions";
import { CarneBadge, CarneStrip, GenerateCarneButton } from "./carne";
import { useFinanceAction } from "./use-finance-action";
import { hasBillingActions } from "./access-model";
import { useFinanceAccess } from "./finance-access";
import { money } from "./values";

export interface ContractBillingCardProps {
  contractId: string;
  clientName: string;
  billings: Billing[];
  /** Cobrança que o gate exige paga (destacada). */
  requiredBillingId?: string;
  /** Todos assinaram (ou a cobrança foi liberada antes) e ainda não há cobranças: mostra "Gerar cobranças". */
  canGenerate: boolean;
  /** Valores ocultos (A13): quantias chegam zeradas; mostra "Restrito". */
  hideValues?: boolean;
  waitingSignature: boolean;
  /** Mensalidades que "Gerar próximas cobranças" criaria agora (0 = sem botão). */
  pendingRecurring?: number;
}

/** Cobranças do contrato: geração (adesão, hardware e mensalidades do prazo) e registro de pagamento. */
export function ContractBillingCard({ contractId, clientName, billings, requiredBillingId, canGenerate, waitingSignature, pendingRecurring = 0, hideValues }: ContractBillingCardProps) {
  const { pending, run } = useFinanceAction();
  // Capacidades do servidor: gerar cobranças e o menu de ações por cobrança (uma chave por ação).
  const access = useFinanceAccess();
  const canOperate = hasBillingActions(access);
  const canGen = access.billings.generate;
  const active = billings.filter((b) => b.status !== "cancelada");
  // O carnê parte de mensalidades que já existem; o servidor confere o resto (recorrência, liberação, cadastro).
  const carneReady = canGen && access.billings.bankEmit && access.billings.boletoView && !hideValues && active.some((b) => b.type === "mensalidade");
  const paid = active.filter((b) => b.status === "paga").reduce((s, b) => s + (b.paidAmount ?? b.amount), 0);
  const total = active.reduce((s, b) => s + b.amount, 0);

  const generate = () => run(() => generateBillingsAction({ contractId }), (d) => `${d.count} cobrança(s) gerada(s)`);
  const extend = () => run(() => generateNextBillingsAction({ contractId }), (d) => (d.count > 0 ? `${d.count} mensalidade(s) gerada(s)` : "Nenhuma mensalidade nova: o plano já cobre o horizonte"));

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div>
          <CardTitle>Cobrança</CardTitle>
          <CardDescription>{active.length > 0 ? (hideValues ? `${active.length} cobrança(s) · valores: restrito` : `${active.length} cobrança(s) · ${formatCurrency(paid)} recebido de ${formatCurrency(total)}`) : canGenerate ? "Pronto para gerar as cobranças." : "Cobranças são geradas após a assinatura."}</CardDescription>
        </div>
        <div className="flex flex-wrap justify-end gap-2 empty:hidden">
          {canGen && canGenerate ? (
            <Button onClick={generate} loading={pending} className="h-10 md:h-9">
              <Receipt /> Gerar cobranças
            </Button>
          ) : null}
          {canGen && !canGenerate && pendingRecurring > 0 ? (
            <Button variant="outline" onClick={extend} loading={pending} className="h-10 md:h-9" title="Mensalidades que faltam para cobrir o prazo ou o horizonte da cobrança recorrente">
              <CalendarPlus /> Gerar próximas cobranças ({pendingRecurring})
            </Button>
          ) : null}
          {carneReady ? <GenerateCarneButton contractId={contractId} clientName={clientName} /> : null}
        </div>
      </CardHeader>
      <CardContent className="px-0 pt-0">
        <CarneStrip contractId={contractId} billings={billings} />
        {billings.length === 0 ? (
          <EmptyState
            size="sm"
            icon={<Receipt />}
            title="Nenhuma cobrança"
            description={waitingSignature ? canGen ? "Aguardando a assinatura de todos os signatários. Para cobrar antes, use «Situação da assinatura»." : "Aguardando a assinatura de todos os signatários." : canGenerate ? "Gere a adesão, o hardware e as mensalidades do prazo do contrato." : "Sem cobranças para este contrato."}
          />
        ) : (
          <>
            <ul className="flex flex-col divide-y divide-border md:hidden">
              {billings.map((b) => (
                <li key={b.id} className={cn("flex items-start gap-3 px-4 py-3", b.status === "vencida" && "bg-danger-soft/40")}>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-sm font-medium">
                      {b.id === requiredBillingId ? <Star className="size-3.5 text-brand" aria-label="Exigida para liberar" /> : null}
                      {billingLabel(b)} · {money(b.amount, hideValues)}
                    </p>
                    <p className="text-xs text-muted">
                      Vence {formatDate(b.dueDate)}
                      {b.paidAt ? ` · pago ${formatDate(b.paidAt)} (${paymentMethodLabel(b.method)})` : ""}
                      {b.status === "cancelada" && b.cancelledAt ? ` · cancelada ${formatDate(b.cancelledAt)}${b.cancelReason ? `: ${b.cancelReason}` : ""}` : ""}
                    </p>
                    <span className="mt-1.5 inline-flex flex-wrap gap-1.5">
                      <Badge variant={BILLING_STATUS_VARIANT[b.status]} size="sm">
                        {BILLING_STATUS_LABELS[b.status]}
                      </Badge>
                      <BoletoBadge billing={b} />
                      <CarneBadge billing={b} />
                      <InvoiceBadge billing={b} />
                    </span>
                  </div>
                  {canOperate ? <BillingActions billing={{ ...b, clientName }} compact hideValues={hideValues} /> : null}
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              {/*
                Colunas pela largura do cartão (container query): na coluna do contrato o cartão tem ≈510px no iPad
                deitado. O pagamento desce para baixo do vencimento e o atalho "Pagar" sai (fica no menu) até caber;
                a coluna de ações fica fixa à direita.
              */}
              <Table stickyEnd={canOperate} wrapperClassName="@container" className="min-w-[480px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Cobrança</TableHead>
                    <TableHead className="text-right">Valor</TableHead>
                    <TableHead>Vencimento</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden @3xl:table-cell">Pagamento</TableHead>
                    {canOperate ? (
                      <TableHead sticky="end" className="text-right">
                        Ações
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {billings.map((b) => {
                    const overdue = b.status === "vencida";
                    const payment = b.paidAt ? (
                      `${formatDate(b.paidAt)} · ${paymentMethodLabel(b.method)}${!hideValues && b.paidAmount !== undefined && b.paidAmount !== b.amount ? ` · ${formatCurrency(b.paidAmount)}` : ""}`
                    ) : b.status === "cancelada" && b.cancelledAt ? (
                      <span title={b.cancelReason}>cancelada {formatDate(b.cancelledAt)}</span>
                    ) : null;
                    return (
                      <TableRow key={b.id} className={cn(overdue && "bg-danger-soft/40 hover:bg-danger-soft/60")}>
                        <TableCell className="whitespace-nowrap font-medium">
                          <span className="inline-flex items-center gap-1.5">
                            {b.id === requiredBillingId ? <Star className="size-3.5 text-brand" aria-label="Exigida para liberar" /> : null}
                            {billingLabel(b)}
                          </span>
                          <span className="block text-xs font-normal capitalize text-muted">{formatCompetence(b.competence)}</span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">{money(b.amount, hideValues)}</TableCell>
                        <TableCell className={cn("whitespace-nowrap", overdue ? "text-danger-fg" : "text-muted")}>
                          {formatDate(b.dueDate)}
                          {payment ? <span className="block text-xs text-muted @3xl:hidden">{b.paidAt ? "pago " : null}{payment}</span> : null}
                        </TableCell>
                        <TableCell>
                          <span className="inline-flex flex-wrap gap-1.5">
                            <Badge variant={BILLING_STATUS_VARIANT[b.status]} size="sm">
                              {BILLING_STATUS_LABELS[b.status]}
                            </Badge>
                            <BoletoBadge billing={b} />
                            <CarneBadge billing={b} />
                            <InvoiceBadge billing={b} />
                          </span>
                        </TableCell>
                        <TableCell className="hidden whitespace-nowrap text-sm text-muted @3xl:table-cell">{payment ?? "—"}</TableCell>
                        {canOperate ? (
                          <TableCell sticky="end" className={cn("text-right", overdue && "bg-[color-mix(in_srgb,var(--color-danger)_6%,var(--color-surface))]")}>
                            <BillingActions billing={{ ...b, clientName }} hideValues={hideValues} payButtonClassName="hidden @xl:inline-flex" />
                          </TableCell>
                        ) : null}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            {requiredBillingId ? (
              <p className="mt-3 flex items-center gap-1.5 px-5 text-xs text-muted">
                <Star className="size-3.5 text-brand" aria-hidden /> Cobrança cujo pagamento o gate financeiro exige para liberar.
              </p>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
