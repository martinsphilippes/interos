import Link from "next/link";
import { FolderKanban } from "lucide-react";
import type { ProjectRow } from "@/server/implementation/queries";
import { formatDate } from "@/lib/format";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Progress } from "@/components/ui/progress";
import { SlaBadge } from "@/components/ui/sla-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { IMPLEMENTATION_PHASE_LABELS, IMPLEMENTATION_STATUS_LABELS, IMPLEMENTATION_STATUS_VARIANT } from "@/components/clients/labels";
import { cn } from "@/lib/utils";

export function progressTone(row: Pick<ProjectRow, "status" | "overdue">): "danger" | "warning" | "success" | "brand" {
  if (row.status === "bloqueada" || row.overdue) return "danger";
  if (row.status === "aguardando_cliente") return "warning";
  if (row.status === "concluida" || row.status === "pronta_para_go_live") return "success";
  return "brand";
}

export function ProductChips({ products, max = 3 }: { products: ProjectRow["products"]; max?: number }) {
  return (
    <div className="flex flex-wrap gap-1">
      {products.slice(0, max).map((p) => (
        <span key={p.id} className="rounded-sm bg-secondary-soft px-1.5 py-0.5 text-[11px] text-secondary-fg">
          {p.name}
        </span>
      ))}
      {products.length > max ? <span className="text-[11px] text-muted">+{products.length - max}</span> : null}
    </div>
  );
}

function Delay({ row }: { row: ProjectRow }) {
  if (row.internalDelayDays === 0 && row.externalDelayDays === 0) return <span className="text-muted">—</span>;
  return (
    <span className="text-xs tabular-nums leading-tight">
      <span className={cn(row.internalDelayDays > 0 && "text-danger-fg")}>Int. {row.internalDelayDays.toLocaleString("pt-BR")}d</span>
      <span className="text-muted"> · </span>
      <span className={cn(row.externalDelayDays > 0 && "text-warning-fg")}>Ext. {row.externalDelayDays.toLocaleString("pt-BR")}d</span>
    </span>
  );
}

function DueCell({ row }: { row: ProjectRow }) {
  return (
    <span className={cn("whitespace-nowrap tabular-nums", row.overdue && "font-medium text-danger-fg")}>
      {formatDate(row.dueDate)}
      {row.status === "concluida" && row.onTime !== undefined ? (
        <span className={cn("block text-xs font-normal", row.onTime ? "text-success-fg" : "text-warning-fg")}>{row.onTime ? "No prazo" : `${row.daysLate}d após o prazo`}</span>
      ) : row.overdue ? (
        <span className="block text-xs font-normal">{row.daysLate}d de atraso</span>
      ) : null}
    </span>
  );
}

/**
 * Lista de projetos: tabela a partir do iPad, cards no celular. Linha/card leva ao projeto. A tabela mostra em cada
 * tamanho o que cabe sem rolar: cliente, progresso, prazo e status sempre; SLA a partir do iPad deitado; fase no
 * computador; responsável e atraso em telas largas; produtos e início nas bem largas. O que sai de coluna aparece em
 * linhas menores dentro da célula do cliente (fase · responsável, produtos, SLA, atraso e início).
 */
export function ProjectsTable({ rows, emptyDescription }: { rows: ProjectRow[]; emptyDescription?: string }) {
  if (rows.length === 0) {
    return <EmptyState icon={<FolderKanban />} title="Nenhum projeto encontrado" description={emptyDescription ?? "Ajuste os filtros. Projetos são criados quando o Financeiro libera o contrato."} />;
  }
  return (
    <>
      <div className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Cliente</TableHead>
              <TableHead className="hidden min-[106.25rem]:table-cell">Produtos</TableHead>
              <TableHead className="hidden 2xl:table-cell">Responsável</TableHead>
              <TableHead className="hidden xl:table-cell">Fase</TableHead>
              <TableHead className="w-[140px]">Progresso</TableHead>
              <TableHead className="hidden min-[106.25rem]:table-cell">Início</TableHead>
              <TableHead>Prazo</TableHead>
              <TableHead className="hidden lg:table-cell">SLA</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden 2xl:table-cell">Atraso</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} className="relative">
                <TableCell className="max-w-[220px]">
                  <Link href={`/implantacao/${r.id}`} className="font-medium after:absolute after:inset-0 hover:underline">
                    {r.clientName}
                  </Link>
                  {r.waitingReason || r.blockedReason ? <p className="truncate text-xs text-muted" title={r.waitingReason ?? r.blockedReason}>{r.waitingReason ?? r.blockedReason}</p> : null}
                  {r.activationDays !== undefined ? <p className="text-xs text-muted">Ativado em {r.activationDays.toLocaleString("pt-BR")}d após a liberação</p> : null}
                  {/* Fase (até o computador) e responsável (até telas largas) quando não têm coluna própria. */}
                  <p className="truncate text-xs text-muted 2xl:hidden">
                    <span className="xl:hidden">{IMPLEMENTATION_PHASE_LABELS[r.currentPhase]} · </span>
                    {r.ownerName}
                  </p>
                  <div className="mt-1 min-[106.25rem]:hidden">
                    <ProductChips products={r.products} max={2} />
                  </div>
                  {/* SLA (até o iPad deitado), atraso (até telas largas) e início (até as bem largas) quando não têm coluna. */}
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs min-[106.25rem]:hidden">
                    {r.sla ? (
                      <span className="lg:hidden">
                        <SlaBadge state={r.sla.state} remainingMs={r.sla.remainingMs} />
                      </span>
                    ) : null}
                    {r.internalDelayDays > 0 || r.externalDelayDays > 0 ? (
                      <span className="2xl:hidden">
                        <Delay row={r} />
                      </span>
                    ) : null}
                    <span className="whitespace-nowrap text-muted">Início {formatDate(r.startDate)}</span>
                  </div>
                  {r.implementationRequired === false ? (
                    <Badge variant="warning" size="sm" className="relative z-10 mt-1" title="A venda não contratou implantação">
                      Sem implantação contratada
                    </Badge>
                  ) : null}
                </TableCell>
                <TableCell className="hidden max-w-[200px] min-[106.25rem]:table-cell">
                  <ProductChips products={r.products} />
                </TableCell>
                <TableCell className="hidden 2xl:table-cell">
                  <span className="inline-flex items-center gap-2 whitespace-nowrap">
                    <Avatar name={r.ownerName} src={r.ownerAvatarUrl} size="xs" />
                    {r.ownerName}
                  </span>
                </TableCell>
                <TableCell className="hidden whitespace-nowrap xl:table-cell">{IMPLEMENTATION_PHASE_LABELS[r.currentPhase]}</TableCell>
                <TableCell>
                  <Progress value={r.progress} showValue size="sm" tone={progressTone(r)} className="min-w-[96px]" />
                </TableCell>
                <TableCell className="hidden whitespace-nowrap text-muted min-[106.25rem]:table-cell">{formatDate(r.startDate)}</TableCell>
                <TableCell>
                  <DueCell row={r} />
                </TableCell>
                <TableCell className="hidden lg:table-cell">{r.sla ? <SlaBadge state={r.sla.state} remainingMs={r.sla.remainingMs} /> : <span className="text-muted">—</span>}</TableCell>
                <TableCell>
                  <Badge variant={IMPLEMENTATION_STATUS_VARIANT[r.status]} size="sm">
                    {IMPLEMENTATION_STATUS_LABELS[r.status]}
                  </Badge>
                </TableCell>
                <TableCell className="hidden 2xl:table-cell">
                  <Delay row={r} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul className="flex flex-col divide-y divide-border md:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`/implantacao/${r.id}`} className="flex min-h-[44px] flex-col gap-2 px-4 py-3 active:bg-surface-hover">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{r.clientName}</p>
                  <p className="text-xs text-muted">
                    {IMPLEMENTATION_PHASE_LABELS[r.currentPhase]} · {r.ownerName}
                  </p>
                </div>
                <Badge variant={IMPLEMENTATION_STATUS_VARIANT[r.status]} size="sm">
                  {IMPLEMENTATION_STATUS_LABELS[r.status]}
                </Badge>
              </div>
              {r.implementationRequired === false ? (
                <Badge variant="warning" size="sm" className="self-start">
                  Sem implantação contratada
                </Badge>
              ) : null}
              <ProductChips products={r.products} />
              <Progress value={r.progress} showValue size="sm" tone={progressTone(r)} />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="text-muted">Prazo</span>
                <DueCell row={r} />
                {r.sla ? <SlaBadge state={r.sla.state} remainingMs={r.sla.remainingMs} /> : null}
                <Delay row={r} />
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
