import Link from "next/link";
import { ChevronRight, FileSignature } from "lucide-react";
import type { ContractRow } from "@/server/finance/queries";
import { formatCurrency, formatDate, formatRelative } from "@/lib/format";
import { money, RESTRICTED_LABEL } from "./values";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { SlaBadge } from "@/components/ui/sla-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CONTRACT_STATUS_LABELS, CONTRACT_STATUS_VARIANT } from "@/components/clients/labels";
import { FINANCIAL_STATUS_LABELS, FINANCIAL_STATUS_VARIANT } from "@/server/finance/schemas";
import { cn } from "@/lib/utils";

const href = (id: string) => `/financeiro/contratos/${id}`;

function Signatures({ row }: { row: ContractRow }) {
  if (row.signersTotal === 0) return <span className="text-xs text-danger-fg">Sem signatários</span>;
  const done = row.signersSigned === row.signersTotal;
  return (
    <span className={cn("text-sm tabular-nums", done ? "text-success-fg" : "text-muted")}>
      {row.signersSigned}/{row.signersTotal} {done ? "assinado" : "assinaturas"}
    </span>
  );
}

function Sla({ row }: { row: ContractRow }) {
  if (!row.sla) return <span className="text-sm text-muted-light">—</span>;
  return <SlaBadge state={row.sla.state} remainingMs={row.sla.remainingMs} />;
}

/**
 * Fila de contratos: tabela a partir do iPad, cards no celular. Cada linha abre a página do contrato. `hideValues` (sem
 * "Visualizar valores", A13): as colunas de valor mostram "Restrito" (os números chegam zerados do servidor).
 */
export function ContractsTable({ rows, emptyDescription, hideValues }: { rows: ContractRow[]; emptyDescription?: string; hideValues?: boolean }) {
  if (rows.length === 0) {
    return <EmptyState icon={<FileSignature />} title="Nenhum contrato encontrado" description={emptyDescription ?? "Ajuste os filtros ou aguarde novas vendas ganhas."} />;
  }
  return (
    <>
      <ul className="flex flex-col divide-y divide-border md:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={href(r.id)} className="flex min-h-[44px] items-start gap-3 px-4 py-3 active:bg-surface-hover">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium">{r.clientName}</span>
                </div>
                <p className="text-xs text-muted">
                  {r.number} v{r.version} · {hideValues ? `valores: ${RESTRICTED_LABEL.toLowerCase()}` : `${formatCurrency(r.monthlyTotal)}/mês${r.setupTotal > 0 ? ` · adesão ${formatCurrency(r.setupTotal)}` : ""}`}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Badge variant={CONTRACT_STATUS_VARIANT[r.status]} size="sm">
                    {CONTRACT_STATUS_LABELS[r.status]}
                  </Badge>
                  {r.expired ? <Badge variant="danger" size="sm">Vencido</Badge> : null}
                  <Signatures row={r} />
                  {r.sla ? <Sla row={r} /> : null}
                </div>
                {r.pendingReason ? <p className="mt-1 text-xs text-danger-fg">{r.pendingReason}</p> : null}
              </div>
              <ChevronRight className="mt-1 size-4 shrink-0 text-muted-light" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      <div className="hidden md:block">
        {/*
          Colunas pela largura do cartão (container query no invólucro da tabela), não pela da tela: no painel o cartão
          ocupa 2/3 da largura a partir do iPad deitado e fica mais estreito (≈560px) que no iPad em pé (≈700px).
          Sempre à vista: contrato (com o cliente embaixo enquanto a coluna Cliente não cabe), status e SLA da etapa;
          depois, pela largura medida das colunas: mensalidade (42rem), assinatura (56rem), situação financeira (64rem),
          cliente e responsável (72rem); adesão, hardware e datas só num cartão bem largo (90rem). O que sai de coluna
          aparece numa linha menor (cliente, responsável e mensalidade no contrato; assinatura e financeiro no status;
          adesão e hardware na mensalidade; última atualização no SLA).
        */}
        <Table wrapperClassName="@container" className="min-w-[520px]">
          <TableHeader>
            <TableRow>
              <TableHead>Contrato</TableHead>
              <TableHead className="hidden @6xl:table-cell">Cliente</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden text-right @min-[90rem]:table-cell">Adesão</TableHead>
              <TableHead className="hidden text-right @2xl:table-cell">Mensal</TableHead>
              <TableHead className="hidden text-right @min-[90rem]:table-cell">Hardware</TableHead>
              <TableHead className="hidden @4xl:table-cell">Assinatura</TableHead>
              <TableHead className="hidden @5xl:table-cell">Financeiro</TableHead>
              <TableHead className="hidden @6xl:table-cell">Responsável</TableHead>
              <TableHead className="hidden @min-[90rem]:table-cell">Criado / atualizado</TableHead>
              <TableHead>SLA da etapa</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} className="relative">
                <TableCell className="max-w-[220px] font-medium">
                  <span className="whitespace-nowrap">
                    <Link href={href(r.id)} className="after:absolute after:inset-0 hover:text-brand focus-visible:outline-brand">
                      {r.number}
                    </Link>{" "}
                    <span className="text-xs text-muted">v{r.version}</span>
                  </span>
                  <span className="block truncate text-sm font-normal @6xl:hidden">{r.clientName}</span>
                  {/* Responsável e mensalidade quando as colunas próprias não cabem no cartão. */}
                  {r.ownerName ? <span className="block truncate text-xs font-normal text-muted @6xl:hidden">Resp.: {r.ownerName}</span> : null}
                  <span className="block whitespace-nowrap text-xs font-normal tabular-nums text-muted @2xl:hidden">Mensal {money(r.monthlyTotal, hideValues)}</span>
                </TableCell>
                <TableCell className="hidden max-w-[220px] truncate @6xl:table-cell">{r.clientName}</TableCell>
                <TableCell>
                  <span className="flex flex-wrap items-center gap-1">
                    <Badge variant={CONTRACT_STATUS_VARIANT[r.status]} size="sm">
                      {CONTRACT_STATUS_LABELS[r.status]}
                    </Badge>
                    {r.expired ? (
                      <Badge variant="danger" size="sm" title={r.endDate ? `Vigência terminou em ${formatDate(r.endDate)}` : undefined}>
                        Vencido
                      </Badge>
                    ) : null}
                  </span>
                  {r.pendingReason ? (
                    <p className="mt-1 line-clamp-2 max-w-[240px] text-xs text-danger-fg" title={r.pendingReason}>
                      {r.pendingReason}
                    </p>
                  ) : null}
                  {/* Assinatura e situação financeira quando as colunas próprias não cabem no cartão. */}
                  <div className="mt-1 flex flex-wrap items-center gap-1 text-xs @5xl:hidden">
                    <span className="whitespace-nowrap @4xl:hidden">
                      <Signatures row={r} />
                    </span>
                    <Badge variant={FINANCIAL_STATUS_VARIANT[r.financialStatus]} size="sm">
                      {FINANCIAL_STATUS_LABELS[r.financialStatus]}
                    </Badge>
                  </div>
                </TableCell>
                <TableCell className="hidden whitespace-nowrap text-right tabular-nums @min-[90rem]:table-cell">{money(r.setupTotal, hideValues)}</TableCell>
                <TableCell className="hidden whitespace-nowrap text-right tabular-nums @2xl:table-cell">
                  {money(r.monthlyTotal, hideValues)}
                  {!hideValues && r.setupTotal > 0 ? <span className="block text-xs text-muted @min-[90rem]:hidden">adesão {formatCurrency(r.setupTotal)}</span> : null}
                  {!hideValues && r.hardwareTotal > 0 ? <span className="block text-xs text-muted @min-[90rem]:hidden">hardware {formatCurrency(r.hardwareTotal)}</span> : null}
                </TableCell>
                <TableCell className="hidden whitespace-nowrap text-right tabular-nums @min-[90rem]:table-cell">{money(r.hardwareTotal, hideValues)}</TableCell>
                <TableCell className="hidden whitespace-nowrap @4xl:table-cell">
                  <Signatures row={r} />
                </TableCell>
                <TableCell className="hidden @5xl:table-cell">
                  <Badge variant={FINANCIAL_STATUS_VARIANT[r.financialStatus]} size="sm">
                    {FINANCIAL_STATUS_LABELS[r.financialStatus]}
                  </Badge>
                </TableCell>
                <TableCell className="hidden whitespace-nowrap text-sm @6xl:table-cell">{r.ownerName ?? <span className="text-muted-light">—</span>}</TableCell>
                <TableCell className="hidden whitespace-nowrap text-xs text-muted @min-[90rem]:table-cell">
                  {formatDate(r.createdAt)}
                  <br />
                  {formatRelative(r.updatedAt)}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <Sla row={r} />
                  <span className="block text-xs text-muted @min-[90rem]:hidden">atualizado {formatRelative(r.updatedAt)}</span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
