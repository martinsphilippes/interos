"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronRight, Receipt } from "lucide-react";
import type { BillingRow } from "@/server/finance/queries";
import { paymentMethodLabel } from "@/server/finance/schemas";
import { bankEmissionState, billingHasBoleto, DEFAULT_EMISSION_LEAD_DAYS, emissionDateKey } from "@/domain/billing-emission";
import { billingValue, SOON_DAYS, type BillingTab } from "@/domain/billing-panorama";
import { dateKey, displayClientName, formatCompetence, formatCurrency, formatDate, formatDateKey, plural } from "@/lib/format";
import { ScreenLink, useCanSeeFn } from "@/components/auth/access-provider";
import { hasBillingActions } from "./access-model";
import { useFinanceAccess } from "./finance-access";
import { money } from "./values";
import { BILLING_STATUS_LABELS, BILLING_STATUS_VARIANT, BILLING_TYPE_LABELS } from "@/components/clients/labels";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination, paginate } from "@/components/ui/pagination";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { BulkCheckbox, BulkEmissionBar, useBulkSelection } from "./bulk-actions";
import { pickForEmission } from "./bulk-pick";
import { useLeftOut } from "./left-out";
import { billingOrigin, isStandaloneBilling, standaloneLabel } from "@/domain/standalone-billing";
import { BillingActions, billingLabel, BoletoBadge, InvoiceBadge } from "./billing-actions";

type GroupBy = "due" | "paid";
const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

const PAGE_SIZE = 25;

function DueInfo({ row }: { row: BillingRow }) {
  if (row.status === "vencida") return <span className="text-xs text-danger-fg">{plural(-row.daysToDue, "dia")} de atraso</span>;
  if (row.status === "aberta") {
    const d = row.daysToDue;
    return <span className="text-xs text-muted">{d === 0 ? "vence hoje" : d === 1 ? "vence amanhã" : d < 0 ? `venceu há ${plural(-d, "dia")}` : `em ${plural(d, "dia")}`}</span>;
  }
  // Paga: a data e a forma do pagamento já estão na etiqueta da situação.
  return null;
}

/** "Mensalidade jan/2027" (a competência diz qual mensalidade); nos outros tipos, a parcela. */
function billingTitle(b: BillingRow): string {
  if (isStandaloneBilling(b)) return `${standaloneLabel(b) ?? BILLING_TYPE_LABELS[b.type]} · sem contrato`;
  if (b.type === "mensalidade") return `Mensalidade ${formatCompetence(b.competence)}`;
  return `${BILLING_TYPE_LABELS[b.type]}${b.installment ? ` · parcela ${b.installment}` : ""}`;
}

/**
 * Uma etiqueta só com a situação da cobrança (novo padrão): paga, cancelada, problema no banco, vencida, boleto no
 * banco, programada (com a data em que vai ao banco) ou sem boleto. Sem a seção Boleto / PIX, só a situação do
 * pagamento.
 */
function SituationBadge({ row, leadDays, connected, boletoView }: { row: BillingRow; leadDays: number; connected: boolean; boletoView: boolean }) {
  if (row.status === "paga") {
    return (
      <Badge variant="success" size="sm">
        Pago {formatDate(row.paidAt, "dd/MM")}
        {row.method ? ` · ${paymentMethodLabel(row.method)}` : ""}
      </Badge>
    );
  }
  if (row.status === "cancelada") {
    return (
      <span className="flex flex-wrap gap-1">
        <Badge variant="muted" size="sm">
          Cancelada
        </Badge>
        {boletoView && bankEmissionState(row) === "a_baixar" ? <BoletoBadge billing={row} /> : null}
      </span>
    );
  }
  const bank = boletoView ? bankEmissionState(row) : null;
  // Problemas da emissão (recusa, dúvida, a conferir, baixado) e "emitindo": o badge do boleto diz qual e explica.
  if (bank && bank !== "agendada") return <BoletoBadge billing={row} />;
  if (row.status === "vencida") {
    return (
      <Badge variant="danger" size="sm">
        Vencida há {plural(Math.max(1, -row.daysToDue), "dia")}
      </Badge>
    );
  }
  if (!boletoView) {
    return (
      <Badge variant={BILLING_STATUS_VARIANT[row.status]} size="sm">
        {BILLING_STATUS_LABELS[row.status]}
      </Badge>
    );
  }
  if (billingHasBoleto(row)) {
    const line = row.boleto?.linhaDigitavel;
    return (
      <Badge variant="info" size="sm" title={line && line !== "restrito" ? `Linha digitável ${line}` : undefined}>
        Boleto no banco
      </Badge>
    );
  }
  if (bank === "agendada") {
    const goes = emissionDateKey(dateKey(row.dueDate), leadDays);
    const soon = row.daysToDue - leadDays <= 0;
    return (
      <Badge variant="outline" size="sm" className="border-dashed border-info/50 text-info-fg" title={`O INTEROS registra o boleto no banco ${plural(leadDays, "dia")} antes do vencimento`}>
        {soon ? "Indo ao banco" : `Agendado · vai ao banco em ${formatDateKey(goes, "dd/MM")}`}
      </Badge>
    );
  }
  if (row.daysToDue <= SOON_DAYS) {
    return (
      <Badge variant="warning" size="sm" title={connected ? "Emita no banco (marque e use «Emitir no banco») ou volte para a emissão automática" : "Emita o boleto no banco e registre-o na cobrança («Registrar boleto»)"}>
        Sem boleto
      </Badge>
    );
  }
  return (
    <Badge variant="muted" size="sm" title="Emissão manual: emita o boleto no banco e registre-o na cobrança perto do vencimento">
      A emitir · emissão manual
    </Badge>
  );
}

function groupKeyOf(b: BillingRow, groupBy: GroupBy): string {
  return dateKey(groupBy === "paid" ? (b.paidAt ?? b.dueDate) : b.dueDate);
}

/** "terça, 05/01 · em 6 dias" (vencimento) ou "pagas na quarta, 30/12" (pagamento). */
function groupTitle(key: string, groupBy: GroupBy, sample: BillingRow): string {
  const [y, m, d] = key.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay()];
  const day = `${weekday}, ${formatDateKey(key, "dd/MM")}`;
  if (groupBy === "paid") return `Pagas na ${day}`.replace("Pagas na domingo", "Pagas no domingo").replace("Pagas na sábado", "Pagas no sábado");
  const n = sample.daysToDue;
  if (sample.status === "aberta") return `${day} · ${n === 0 ? "vence hoje" : n === 1 ? "amanhã" : n < 0 ? `há ${plural(-n, "dia")}` : `em ${plural(n, "dia")}`}`;
  if (sample.status === "vencida") return `${day} · venceu há ${plural(Math.max(1, -n), "dia")}`;
  return day;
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

/**
 * Lista de cobranças com paginação em memória e ações (pagamento, WhatsApp, ligação, cancelamento). Com `groupBy`, as
 * linhas vêm agrupadas pelo dia do vencimento (ou do pagamento), com o subtotal do dia inteiro (não só da página).
 */
export function BillingsTable({
  rows,
  leadDays = DEFAULT_EMISSION_LEAD_DAYS,
  connected = false,
  groupBy,
  emptyTab,
}: {
  rows: BillingRow[];
  /** Dias antes do vencimento em que o boleto vai ao banco. */
  leadDays?: number;
  /** Provedor de cobrança conectado (boleto vai ao banco sozinho). */
  connected?: boolean;
  groupBy?: GroupBy;
  /** Aba aberta, para a mensagem da lista vazia. */
  emptyTab?: BillingTab;
}) {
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
  const groups = React.useMemo(() => {
    if (!groupBy) return null;
    const totals = new Map<string, { count: number; amount: number }>();
    for (const b of rows) {
      const key = groupKeyOf(b, groupBy);
      const t = totals.get(key) ?? { count: 0, amount: 0 };
      t.count += 1;
      t.amount += billingValue(b);
      totals.set(key, t);
    }
    return totals;
  }, [rows, groupBy]);
  const boletoView = access.billings.boletoView;
  // Cabeçalho do dia antes da primeira linha dele na página (e no topo de cada página).
  const headerFor = (b: BillingRow, i: number): { key: string; title: string; count: number; amount: number } | null => {
    if (!groupBy || !groups) return null;
    const key = groupKeyOf(b, groupBy);
    if (i > 0 && groupKeyOf(visible[i - 1], groupBy) === key) return null;
    const t = groups.get(key)!;
    return { key, title: groupTitle(key, groupBy, b), count: t.count, amount: Math.round(t.amount * 100) / 100 };
  };
  // «Emitir no banco» em lote: só com o banco conectado (capacidade do servidor) e nas cobranças que esperam boleto.
  const canBulk = access.billings.bankEmit && access.billings.boletoView && !hidden;
  const pick = React.useMemo(() => pickForEmission(canBulk ? rows : [], leadDays), [canBulk, rows, leadDays]);
  const leftOut = useLeftOut("emissao");
  const selection = useBulkSelection(pick.selectable, leftOut);
  const canMark = pick.selectable.length > 0;
  const mark = (b: BillingRow) => <BulkCheckbox selection={selection} id={b.id} label={`Marcar ${billingLabel(b)} de ${b.clientName}, ${billingOrigin(b, { number: b.contractNumber })}`} />;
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
          <EmptyState icon={<Receipt />} {...emptyMessage(emptyTab)} />
        )}
      </div>
    );
  }

  return (
    <div>
      {bulkBar}
      <ul className="flex flex-col divide-y divide-border md:hidden">
        {visible.map((b, i) => {
          const header = headerFor(b, i);
          return (
            <React.Fragment key={b.id}>
              {header ? <GroupHeaderItem title={header.title} count={header.count} amount={header.amount} hidden={hidden} /> : null}
              <li className={cn("flex items-start gap-3 px-4 py-3", b.status === "vencida" && "bg-danger-soft/40")}>
                {canMark ? mark(b) : null}
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    {b.contractId && canSee(`/financeiro/contratos/${b.contractId}`) ? (
                      <Link href={`/financeiro/contratos/${b.contractId}`} className="min-w-0 truncate font-medium hover:text-brand">
                        {displayClientName(b.clientName)}
                      </Link>
                    ) : (
                      <span className="min-w-0 truncate font-medium">{displayClientName(b.clientName)}</span>
                    )}
                    <span className="shrink-0 font-semibold tabular-nums">{money(b.amount, hidden)}</span>
                  </div>
                  <p className="text-xs text-muted">
                    {b.contractNumber} · {billingTitle(b)}
                    {groupBy === "due" ? null : <> · vence {formatDate(b.dueDate, "dd/MM")}</>}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <SituationBadge row={b} leadDays={leadDays} connected={connected} boletoView={boletoView} />
                    <InvoiceBadge billing={b} />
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
            </React.Fragment>
          );
        })}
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
              <TableHead className="text-right">Valor</TableHead>
              {groupBy === "due" ? null : <TableHead>Vencimento</TableHead>}
              <TableHead>Situação</TableHead>
              {canOperate ? (
                <TableHead sticky="end" className="text-right">
                  Ações
                </TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((b, i) => {
              const overdue = b.status === "vencida";
              const header = headerFor(b, i);
              const columns = (canMark ? 1 : 0) + 3 + (groupBy === "due" ? 0 : 1) + (canOperate ? 1 : 0);
              return (
                <React.Fragment key={b.id}>
                  {header ? (
                    <TableRow className="bg-surface-muted/70 hover:bg-surface-muted/70">
                      <TableCell colSpan={columns} className="py-2">
                        <span className="flex flex-wrap items-baseline justify-between gap-x-4 text-[13px]">
                          <span className="font-semibold">{header.title}</span>
                          <span className="tabular-nums text-muted">
                            {plural(header.count, "cobrança")}
                            {hidden ? null : <> · {formatCurrency(header.amount)}</>}
                          </span>
                        </span>
                      </TableCell>
                    </TableRow>
                  ) : null}
                  <TableRow className={cn(overdue && "bg-danger-soft/40 hover:bg-danger-soft/60")}>
                    {canMark ? <TableCell className="w-10">{mark(b)}</TableCell> : null}
                    <TableCell className="max-w-[320px] font-medium">
                      <span className="block truncate">
                        <ScreenLink href={`/clientes/${b.clientId}?aba=financeiro`} className="hover:text-brand" fallback={displayClientName(b.clientName)}>
                          {displayClientName(b.clientName)}
                        </ScreenLink>
                      </span>
                      <span className="block truncate text-xs font-normal text-muted">
                        {b.contractId ? (
                          <ScreenLink href={`/financeiro/contratos/${b.contractId}`} className="hover:text-brand" fallback={b.contractNumber}>
                            {b.contractNumber}
                          </ScreenLink>
                        ) : (
                          b.contractNumber
                        )}{" "}
                        · {billingTitle(b)}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      {money(b.amount, hidden)}
                      {!hidden && b.paidAmount !== undefined && b.paidAmount !== b.amount ? <span className="block text-xs text-muted">pago {formatCurrency(b.paidAmount)}</span> : null}
                    </TableCell>
                    {groupBy === "due" ? null : (
                      <TableCell className="whitespace-nowrap">
                        <span className={overdue ? "text-danger-fg" : undefined}>{formatDate(b.dueDate)}</span>
                        <span className="block">
                          <DueInfo row={b} />
                        </span>
                      </TableCell>
                    )}
                    <TableCell>
                      <span className="flex flex-col items-start gap-1">
                        <span className="flex flex-wrap gap-1">
                          <SituationBadge row={b} leadDays={leadDays} connected={connected} boletoView={boletoView} />
                          <InvoiceBadge billing={b} />
                        </span>
                        <BankCheckNote row={b} />
                        {leftOutNote(b)}
                      </span>
                    </TableCell>
                    {canOperate ? (
                      // Coluna fixa: fundo opaco com o mesmo tom da linha vencida. «Registrar pagamento» fica só no menu:
                      // a baixa é automática, e o atalho «Pagar» parecia ação de quem paga.
                      <TableCell sticky="end" className={cn("text-right", overdue && "bg-[color-mix(in_srgb,var(--color-danger)_6%,var(--color-surface))]")}>
                        <BillingActions billing={b} payButtonClassName="hidden" />
                      </TableCell>
                    ) : null}
                  </TableRow>
                </React.Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {rows.length > PAGE_SIZE ? <Pagination className="border-t border-border px-4 py-3" page={page} pageSize={PAGE_SIZE} total={rows.length} onPageChange={setPage} /> : null}
    </div>
  );
}

function GroupHeaderItem({ title, count, amount, hidden }: { title: string; count: number; amount: number; hidden: boolean }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-3 bg-surface-muted/70 px-4 py-2 text-[13px]">
      <span className="font-semibold">{title}</span>
      <span className="tabular-nums text-muted">
        {plural(count, "cobrança")}
        {hidden ? null : <> · {formatCurrency(amount)}</>}
      </span>
    </li>
  );
}

function emptyMessage(tab: BillingTab | undefined): { title: string; description: string } {
  switch (tab) {
    case "atencao":
      return { title: "Nada precisa de atenção", description: "Todas as cobranças dos próximos 30 dias têm boleto e nenhuma tem problema no banco." };
    case "vencidas":
      return { title: "Nenhuma cobrança vencida", description: "Tudo em dia. Quando uma cobrança passa do vencimento sem pagamento, ela aparece aqui." };
    case "vence":
      return { title: "Nada vence nos próximos 30 dias", description: "Ajuste os filtros ou veja as programadas." };
    case "programadas":
      return { title: "Nenhuma cobrança programada", description: "A cobrança recorrente gera as mensalidades dos próximos meses sozinha." };
    case "pagas":
      return { title: "Nenhum pagamento", description: "Os pagamentos aparecem aqui assim que o banco confirma." };
    default:
      return { title: "Nenhuma cobrança encontrada", description: "Ajuste os filtros. Cobranças são geradas na página do contrato após a assinatura." };
  }
}
