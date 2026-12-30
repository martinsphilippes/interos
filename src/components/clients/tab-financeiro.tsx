import type * as React from "react";
import { ArrowRight, CalendarClock, CalendarDays, CheckCircle2, FileSignature, Receipt } from "lucide-react";
import type { Client360 } from "@/server/clients/queries";
import { billingPanorama, type BillingTab } from "@/domain/billing-panorama";
import { isPriorContract, termLabel, validityLabel } from "@/domain/contract-term";
import { dateKey, formatCompetence, formatCurrency, formatDate, formatDateKey, formatRelative, plural } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { SectionTitle } from "@/components/ui/section-title";
import { StatCard } from "@/components/ui/stat-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { shortMonth } from "@/components/finance/billings-overview";
import { ContractSummaryCard } from "@/components/finance/contract-summary-card";
import { money } from "@/components/finance/values";
import { ScreenLink } from "@/components/auth/access-provider";
import { cn } from "@/lib/utils";
import { UserCell } from "./client-badges";
import { BILLING_STATUS_LABELS, BILLING_STATUS_VARIANT, BILLING_TYPE_LABELS, CONTRACT_STATUS_LABELS, CONTRACT_STATUS_VARIANT } from "./labels";
import { contractSummaryOf, currentContract } from "./overview-model";

const RECENT_BILLS = 12;

/**
 * Aba Financeiro: as cobranças do cliente com as palavras e as contas do topo da Cobranças (Vence até dd/mm ·
 * Programado · Recebido no mês, de `billingPanorama`), Resumo do contratado do contrato vigente, contratos e
 * cobranças. "Receita mensal" e "Vencido" ficam no cabeçalho da ficha, logo acima, e não se repetem aqui. Cada cartão
 * abre a aba da Cobranças filtrada pelo cliente, que soma o mesmo número — só para quem abre a tela
 * (`canOpenBillings`, calculado no servidor). Sem "Visualizar valores" (financeiro.valores.ver, A13) o resumo e as
 * cobranças chegam do servidor sem números (valuesHidden) e todos os valores aparecem como "Restrito"; as quantidades
 * continuam. Links para o contrato só para quem abre a tela Contratos.
 */
export function TabFinanceiro({
  data,
  portal,
  canOpenBillings = false,
}: {
  data: Client360;
  /** Card "Portal do cliente" (D31), montado pela página quando a seção é visível. */
  portal?: React.ReactNode;
  /** O usuário abre a tela Cobranças (os cartões levam às abas dela, filtradas pelo cliente). */
  canOpenBillings?: boolean;
}) {
  const { client, contracts, billing, financial, users } = data;
  const hidden = Boolean(financial.valuesHidden);
  const recent = billing.slice(0, RECENT_BILLS);
  const current = currentContract(data);
  const summary = current ? contractSummaryOf(data, current) : null;
  const last = financial.lastPayment;
  // Sem o prazo do banco: a situação do boleto não entra nos cartões da ficha, só o prazo e o pagamento.
  const p = billingPanorama(billing, { today: dateKey(new Date()), leadDays: null });
  const until = formatDateKey(p.until, "dd/MM");
  const scheduledRange = p.scheduled.firstMonth && p.scheduled.lastMonth ? (p.scheduled.firstMonth === p.scheduled.lastMonth ? shortMonth(p.scheduled.firstMonth) : `${shortMonth(p.scheduled.firstMonth)} a ${shortMonth(p.scheduled.lastMonth)}`) : null;
  const billingsHref = (tab: BillingTab, extra = "") => (canOpenBillings ? `/financeiro/cobrancas?cliente=${encodeURIComponent(client.id)}&aba=${tab}${extra}` : undefined);

  return (
    <div className="flex flex-col gap-5">
      <KpiStrip columns={3} className="mb-0">
        <StatCard label={`Vence até ${until}`} value={money(p.dueSoon.amount, hidden)} count={plural(p.dueSoon.count, "cobrança")} icon={<CalendarDays />} tone="info" hint="Em aberto, nos próximos 30 dias" href={billingsHref("vence")} compact />
        <StatCard
          label="Programado"
          value={money(p.scheduled.amount, hidden)}
          count={plural(p.scheduled.count, "cobrança")}
          icon={<CalendarClock />}
          tone="info"
          hint={scheduledRange ? `Vence de ${scheduledRange}` : `Vence após ${until}`}
          href={billingsHref("programadas")}
          compact
        />
        <StatCard
          label={`Recebido em ${formatDateKey(p.today, "MMMM")}`}
          value={money(p.received.amount, hidden)}
          count={plural(p.received.count, "pagamento")}
          icon={<CheckCircle2 />}
          tone="success"
          hint={last ? `Pela data do pagamento · último em ${formatDate(last.paidAt)}` : "Pela data do pagamento · nenhum ainda"}
          href={billingsHref("pagas", "&pago=mes")}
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
                        {isPriorContract(c) ? "Anterior ao INTEROS" : c.signedAt ? `Assinado em ${formatDate(c.signedAt)}` : `Assinatura: ${plural(c.signers.filter((s) => s.status === "pendente").length, "pendente")}`}
                      </p>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{money(c.monthlyTotal, hidden)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums xl:table-cell">{money(c.setupTotal, hidden)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums xl:table-cell">{money(c.hardwareTotal, hidden)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-muted lg:table-cell">
                      {isPriorContract(c) ? "Anterior ao INTEROS" : c.signedAt ? formatDate(c.signedAt) : <span className="text-warning-fg">{plural(c.signers.filter((s) => s.status === "pendente").length, "pendente")}</span>}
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
            <EmptyState size="sm" icon={<Receipt />} title="Nenhuma cobrança" description="Elas saem do contrato ou de «Nova cobrança», em Financeiro → Cobranças." />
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
                        {b.description ? <span>{b.description}</span> : <span className="whitespace-nowrap">{BILLING_TYPE_LABELS[b.type]}</span>}
                        {b.contractId ? null : <span className="block whitespace-nowrap text-xs text-muted">{b.reference} · sem contrato</span>}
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
