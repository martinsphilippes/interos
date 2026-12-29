import type * as React from "react";
import { AlertTriangle, ArrowRight, CalendarClock, CircleDollarSign, FileSignature, Receipt, Wallet } from "lucide-react";
import type { Client360 } from "@/server/clients/queries";
import { isPriorContract, termLabel, validityLabel } from "@/domain/contract-term";
import { formatCompetence, formatCurrency, formatDate, formatRelative } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { SectionTitle } from "@/components/ui/section-title";
import { StatCard } from "@/components/ui/stat-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ContractSummaryCard } from "@/components/finance/contract-summary-card";
import { money, RESTRICTED_HINT } from "@/components/finance/values";
import { ScreenLink } from "@/components/auth/access-provider";
import { cn } from "@/lib/utils";
import { UserCell } from "./client-badges";
import { BILLING_STATUS_LABELS, BILLING_STATUS_VARIANT, BILLING_TYPE_LABELS, CONTRACT_STATUS_LABELS, CONTRACT_STATUS_VARIANT } from "./labels";
import { contractSummaryOf, currentContract } from "./overview-model";

const RECENT_BILLS = 12;

/**
 * Aba Financeiro: resumo (MRR, em aberto, vencido, próximo vencimento, último pagamento), Resumo do contratado do
 * contrato vigente, contratos e cobranças. Sem "Visualizar valores" (financeiro.valores.ver, A13) o resumo chega do
 * servidor sem números (getClientFinancialSummary → valuesHidden) e todos os valores aparecem como "Restrito".
 * Links para o contrato só para quem abre a tela Contratos.
 */
export function TabFinanceiro({ data, portal }: { data: Client360; /** Card "Portal do cliente" (D31), montado pela página quando a seção é visível. */ portal?: React.ReactNode }) {
  const { client, contracts, billing, financial, users } = data;
  const hidden = Boolean(financial.valuesHidden);
  const recent = billing.slice(0, RECENT_BILLS);
  const today = new Date().toISOString().slice(0, 10);
  const mrr = financial.mrr || client.mrr || 0;
  const current = currentContract(data);
  const summary = current ? contractSummaryOf(data, current) : null;
  const last = financial.lastPayment;

  return (
    <div className="flex flex-col gap-5">
      <KpiStrip columns={5} className="mb-0">
        <StatCard label="MRR" value={money(mrr, hidden)} icon={<Wallet />} tone="success" hint={hidden ? RESTRICTED_HINT : "mensalidades dos contratos liberados"} compact />
        <StatCard label="Em aberto" value={money(financial.openAmount, hidden)} icon={<Receipt />} tone="info" hint={`${financial.openCount} cobrança${financial.openCount === 1 ? "" : "s"} a vencer`} compact />
        <StatCard
          label="Vencido (inadimplência)"
          value={money(financial.overdueAmount, hidden)}
          icon={<AlertTriangle />}
          tone={financial.overdueCount > 0 ? "danger" : "neutral"}
          hint={financial.overdueCount > 0 ? `${financial.overdueCount} cobrança${financial.overdueCount === 1 ? "" : "s"} vencida${financial.overdueCount === 1 ? "" : "s"}` : "nenhuma cobrança vencida"}
          compact
        />
        <StatCard
          label="Próximo vencimento"
          value={financial.nextDue ? formatDate(financial.nextDue.dueDate) : "—"}
          icon={<CalendarClock />}
          tone={financial.nextDue && financial.nextDue.dueDate.slice(0, 10) < today ? "warning" : "neutral"}
          hint={financial.nextDue ? `${money(financial.nextDue.amount, hidden)} · ${BILLING_TYPE_LABELS[financial.nextDue.type]} · ${formatRelative(financial.nextDue.dueDate)}` : "sem cobranças em aberto"}
          compact
        />
        <StatCard
          label="Último pagamento"
          value={last ? formatDate(last.paidAt) : "—"}
          icon={<CircleDollarSign />}
          tone={last ? "brand" : "neutral"}
          hint={last ? `${money(last.amount, hidden)}${last.method ? ` · ${last.method}` : ""} · ${BILLING_TYPE_LABELS[last.type]}${last.installment ? ` ${last.installment}` : ""}` : "nenhum pagamento identificado"}
          compact
        />
      </KpiStrip>

      {current && summary ? (
        <div data-testid="resumo-contratado">
          <ContractSummaryCard
            summary={summary}
            title="Resumo do contratado"
            description={`Contrato vigente ${current.number} v${current.version}${current.saleNumber ? ` · venda ${current.saleNumber}` : ""}${current.status === "liberado" ? "" : ` · ${CONTRACT_STATUS_LABELS[current.status]}`}`}
            footer={
              <ScreenLink href={`/financeiro/contratos/${current.id}`} className="text-sm font-medium text-brand-fg hover:underline">
                Abrir contrato
              </ScreenLink>
            }
          />
        </div>
      ) : null}

      {portal}

      {financial.pendingContract ? (
        <Card className="flex flex-wrap items-center gap-3 border-warning/40 bg-warning-soft/40 p-4">
          <FileSignature className="size-5 shrink-0 text-warning-fg" aria-hidden />
          <p className="min-w-0 flex-1 text-sm">
            Contrato <strong>{financial.pendingContract.number}</strong> em andamento no Financeiro: {CONTRACT_STATUS_LABELS[financial.pendingContract.status]}
            {financial.pendingContract.pendingReason ? ` · ${financial.pendingContract.pendingReason}` : ""}
          </p>
          <ScreenLink href={`/financeiro/contratos/${financial.pendingContract.id}`} className="inline-flex min-h-[40px] items-center gap-1 text-sm font-medium text-secondary hover:underline">
            Abrir contrato <ArrowRight className="size-4" aria-hidden />
          </ScreenLink>
        </Card>
      ) : null}

      <section>
        <SectionTitle title="Contratos" count={contracts.length} description={!hidden && financial.paidLast12Months > 0 ? `Recebido nos últimos 12 meses: ${formatCurrency(financial.paidLast12Months)}` : undefined} />
        <Card className="overflow-hidden">
          {contracts.length === 0 ? (
            <EmptyState size="sm" icon={<FileSignature />} title="Nenhum contrato" description="O contrato é gerado pelo Financeiro quando a venda é ganha." />
          ) : (
            /*
             * iPad em pé: número, status, mensal e vigência; iPad deitado: + assinatura e responsável; computador: + adesão,
             * hardware e liberação. Sem versão de celular: enquanto a coluna Assinatura está escondida, ela aparece
             * embaixo do status (assinaturas pendentes em destaque).
             */
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Número</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Mensal</TableHead>
                  <TableHead className="hidden text-right xl:table-cell">Adesão</TableHead>
                  <TableHead className="hidden text-right xl:table-cell">Hardware</TableHead>
                  <TableHead className="hidden lg:table-cell">Assinatura</TableHead>
                  <TableHead className="hidden xl:table-cell">Liberação</TableHead>
                  <TableHead>Vigência</TableHead>
                  <TableHead className="hidden lg:table-cell">Responsável</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {contracts.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="min-w-[12rem] font-medium">
                      <span className="whitespace-nowrap">
                        <ScreenLink href={`/financeiro/contratos/${c.id}`} className="hover:text-secondary hover:underline" fallback={c.number}>
                          {c.number}
                        </ScreenLink>{" "}
                        <span className="text-xs text-muted">v{c.version}</span>
                      </span>
                      <p className="text-xs font-normal text-muted">
                        {c.items.length} item{c.items.length === 1 ? "" : "s"} · {c.recurrence === "mensal" ? "mensal" : c.recurrence === "anual" ? "anual" : "único"} · {termLabel(c.termMonths).toLowerCase()} · dia {c.billingDay}
                      </p>
                    </TableCell>
                    <TableCell>
                      <Badge variant={CONTRACT_STATUS_VARIANT[c.status]} size="sm">
                        {CONTRACT_STATUS_LABELS[c.status]}
                      </Badge>
                      {c.pendingReason ? <p className="mt-1 max-w-[220px] text-xs text-danger-fg">{c.pendingReason}</p> : null}
                      <p className={cn("mt-1 whitespace-nowrap text-xs lg:hidden", c.signedAt || isPriorContract(c) ? "text-muted" : "text-warning-fg")}>
                        {isPriorContract(c) ? "Anterior ao INTEROS" : c.signedAt ? `Assinado em ${formatDate(c.signedAt)}` : `Assinatura: ${c.signers.filter((s) => s.status === "pendente").length} pendente(s)`}
                      </p>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{money(c.monthlyTotal, hidden)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums xl:table-cell">{money(c.setupTotal, hidden)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums xl:table-cell">{money(c.hardwareTotal, hidden)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-muted lg:table-cell">
                      {isPriorContract(c) ? "Anterior ao INTEROS" : c.signedAt ? formatDate(c.signedAt) : <span className="text-warning-fg">{c.signers.filter((s) => s.status === "pendente").length} pendente(s)</span>}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-muted xl:table-cell">{c.releasedAt ? formatDate(c.releasedAt) : "—"}</TableCell>
                    {/* Início e fim quebram entre si ("01/01/2024 –" / "31/12/2026"), cada data inteira. */}
                    <TableCell className="text-muted">
                      {c.startDate && !c.endDate ? (
                        <span className="whitespace-nowrap">{validityLabel(c.startDate)}</span>
                      ) : c.startDate ? (
                        <>
                          <span className="whitespace-nowrap">{formatDate(c.startDate)} –</span> <span className="whitespace-nowrap">{formatDate(c.endDate)}</span>
                        </>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <UserCell users={users} id={c.ownerId} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      </section>

      <section>
        <SectionTitle title="Cobranças" count={billing.length} description={billing.length > RECENT_BILLS ? `Mostrando as ${RECENT_BILLS} mais recentes.` : undefined} />
        <Card className="overflow-hidden">
          {recent.length === 0 ? (
            <EmptyState size="sm" icon={<Receipt />} title="Nenhuma cobrança" description="As cobranças são geradas a partir do contrato liberado." />
          ) : (
            /* Detalhes (parcela, atraso, forma de pagamento) na segunda linha de cada célula: todas as colunas cabem no iPad. */
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Competência</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead>Vencimento</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Pagamento</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recent.map((b) => {
                  const overdue = b.status === "vencida";
                  return (
                    <TableRow key={b.id} className={cn(overdue && "bg-danger-soft/40 hover:bg-danger-soft/60")}>
                      <TableCell className="whitespace-nowrap font-medium capitalize">{formatCompetence(b.competence)}</TableCell>
                      <TableCell>
                        <span className="whitespace-nowrap">{BILLING_TYPE_LABELS[b.type]}</span>
                        {b.installment ? <span className="block whitespace-nowrap text-xs text-muted">parcela {b.installment}</span> : null}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{money(b.amount, hidden)}</TableCell>
                      <TableCell className={cn(overdue ? "text-danger-fg" : "text-muted")}>
                        <span className="whitespace-nowrap">{formatDate(b.dueDate)}</span>
                        {overdue ? <span className="block whitespace-nowrap text-xs">{formatRelative(b.dueDate)}</span> : null}
                      </TableCell>
                      <TableCell>
                        <Badge variant={BILLING_STATUS_VARIANT[b.status]} size="sm">
                          {BILLING_STATUS_LABELS[b.status]}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-muted">
                        {b.paidAt ? (
                          <>
                            <span className="whitespace-nowrap">{formatDate(b.paidAt)}</span>
                            {b.method || (!hidden && b.paidAmount !== undefined && b.paidAmount !== b.amount) ? (
                              <span className="block text-xs">{[b.method, !hidden && b.paidAmount !== undefined && b.paidAmount !== b.amount ? formatCurrency(b.paidAmount) : null].filter(Boolean).join(" · ")}</span>
                            ) : null}
                          </>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Card>
      </section>
    </div>
  );
}
