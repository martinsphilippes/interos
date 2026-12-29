"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, CalendarCheck, CheckSquare, MessageCircle, Phone, Users } from "lucide-react";
import type { PortfolioResult, PortfolioRow } from "@/server/cs/queries";
import { HEALTH_LEVEL_LABELS } from "@/server/cs/schemas";
import { HEALTH_LEVELS } from "@/domain/constants";
import { formatCurrency, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Progress } from "@/components/ui/progress";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ContactEventDialog } from "@/components/clients/contact-event-dialog";
import { ActivateButton } from "./activate-button";
import { CheckpointDialog } from "./checkpoint-dialog";
import { ChipList, HealthIndicator, OwnerCell, decimalComma, formatScore, relationshipLabel } from "./cs-bits";
import { ScopeSelect } from "./scope-select";
import { useCsUrl, type ParamPatch } from "./use-cs";
import { RelativeTime } from "@/components/ui/relative-time";
import { ALL_CS_CAPABILITIES, ALL_CS_LINKS, type CsCapabilities, type CsLinks } from "./access-model";

// ---------------------------------------------------------------------------
// Filtros
// ---------------------------------------------------------------------------

export function PortfolioFilters({ data }: { data: Pick<PortfolioResult, "scope" | "filters" | "owners" | "products"> }) {
  const { navigate } = useCsUrl();
  const { filters } = data;
  const filter = (patch: ParamPatch, options?: { replace?: boolean }) => navigate({ ...patch, pagina: null }, options);
  const levelOptions = [{ value: "", label: "Todas" }, ...HEALTH_LEVELS.map((l) => ({ value: l, label: HEALTH_LEVEL_LABELS[l] }))];
  return (
    <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
      <SearchInput size="sm" value={filters.q ?? ""} onChange={(q) => filter({ q }, { replace: true })} debounceMs={400} placeholder="Buscar cliente…" className="md:w-56" />
      <ScopeSelect owners={data.owners} value={data.scope.param} restricted={data.scope.restricted} />
      <div className="grid grid-cols-3 gap-2 md:flex">
        <Select aria-label="Saúde" size="sm" className="md:w-36" value={filters.health ?? ""} onChange={(e) => filter({ saude: e.target.value })} options={levelOptions.map((o) => (o.value ? o : { ...o, label: "Saúde: todas" }))} />
        <Select aria-label="Risco da conta" size="sm" className="md:w-36" value={filters.risk ?? ""} onChange={(e) => filter({ risco: e.target.value })} options={levelOptions.map((o) => (o.value ? o : { ...o, label: "Risco: todos" }))} />
        <Select aria-label="Produto" size="sm" className="md:w-44" value={filters.productId ?? ""} onChange={(e) => filter({ produto: e.target.value })} options={[{ value: "", label: "Produto: todos" }, ...data.products.map((p) => ({ value: p.id, label: p.name }))]} />
      </div>
      <Switch size="sm" label="Sem interação há 30+ dias" checked={Boolean(filters.noInteraction)} onCheckedChange={(v) => filter({ sem_interacao: v ? "1" : null })} className="md:ml-1" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ações da linha
// ---------------------------------------------------------------------------

/**
 * Ações da linha: só as que o usuário pode executar (capacidades do servidor; as actions revalidam). Na tabela os
 * ícones ocupam no máximo uma linha de quatro (8,75rem) e "Ativar cliente" desce para a linha de baixo, para a
 * coluna fixa de ações não roubar espaço das demais.
 */
function RowActions({ row, compact, caps, links }: { row: PortfolioRow; compact?: boolean; caps: CsCapabilities; links: CsLinks }) {
  const iconBtn = "size-11 md:size-8";
  const contact = { clientId: row.clientId, clientName: row.tradeName, contacts: row.contacts, clientPhone: row.phone, clientWhatsapp: row.whatsapp };
  return (
    <div className={cn("flex flex-wrap items-center gap-1", !compact && "ml-auto w-[8.75rem] justify-end")}>
      {caps.checkpoint ? (
        <CheckpointDialog
          clientId={row.clientId}
          clientName={row.tradeName}
          adoptionPct={row.adoptionPct}
          trigger={
            <Button variant="ghost" size="icon" className={iconBtn} aria-label={`Registrar checkpoint de ${row.tradeName}`} title="Registrar checkpoint">
              <CalendarCheck />
            </Button>
          }
        />
      ) : null}
      {caps.contact ? (
        <>
          <ContactEventDialog
            {...contact}
            channel="whatsapp"
            trigger={
              <Button variant="ghost" size="icon" className={iconBtn} aria-label={`WhatsApp para ${row.tradeName}`} title="WhatsApp">
                <MessageCircle />
              </Button>
            }
          />
          <ContactEventDialog
            {...contact}
            channel="ligacao"
            trigger={
              <Button variant="ghost" size="icon" className={iconBtn} aria-label={`Ligar para ${row.tradeName}`} title="Ligar">
                <Phone />
              </Button>
            }
          />
        </>
      ) : null}
      {caps.createTask && links.tasks ? (
        <Button asChild variant="ghost" size="icon" className={iconBtn} title="Nova tarefa">
          <Link href={`/tarefas?novo=1&cliente=${row.clientId}`} aria-label={`Nova tarefa para ${row.tradeName}`}>
            <CheckSquare />
          </Link>
        </Button>
      ) : null}
      {row.activationPending && caps.activate ? <ActivateButton clientId={row.clientId} clientName={row.tradeName} variant="outline" /> : null}
    </div>
  );
}

/** Nome do cliente: link para a ficha 360º quando o usuário a vê; senão, só o texto. */
function ClientName({ row, show, className }: { row: PortfolioRow; show: boolean; className: string }) {
  if (!show) return <span className="font-medium">{row.tradeName}</span>;
  return (
    <Link href={`/clientes/${row.clientId}?aba=cs`} className={className}>
      {row.tradeName}
    </Link>
  );
}

/** Indicador de saúde: link para o detalhe do score quando o usuário vê a tela Saúde. */
function HealthLink({ row, show, showLabel, className, title }: { row: PortfolioRow; show: boolean; showLabel?: boolean; className?: string; title?: string }) {
  const indicator = <HealthIndicator score={row.healthScore} level={row.healthLevel} showLabel={showLabel} />;
  if (!show) return indicator;
  return (
    <Link href={`/cs/saude?cliente=${row.clientId}`} className={className} title={title}>
      {indicator}
    </Link>
  );
}

// ---------------------------------------------------------------------------
// Células
// ---------------------------------------------------------------------------

function FinanceCell({ row, className }: { row: PortfolioRow; className?: string }) {
  if (row.overdueCount === 0) return <span className={cn("text-sm text-success-fg", className)}>Em dia</span>;
  // Sem separador: quando falta espaço o valor desce inteiro para a linha de baixo (sem "·" solto no fim da linha).
  return (
    <span className={cn("inline-flex flex-wrap gap-x-1 text-sm text-danger-fg", className)} title={`${row.overdueCount} cobrança(s) vencida(s)`}>
      <span>Vencido</span>
      <span className="whitespace-nowrap tabular-nums">{formatCurrency(row.overdueAmount)}</span>
    </span>
  );
}

function NextCell({ row }: { row: PortfolioRow }) {
  if (!row.nextInteractionAt) return <span className="text-sm text-muted-light">Sem agenda</span>;
  return (
    <span className={cn("text-sm", row.nextOverdue && "font-medium text-danger-fg")} title={formatDate(row.nextInteractionAt)}>
      {row.nextOverdue ? "Vencida " : ""}
      <span className="whitespace-nowrap">
        <RelativeTime value={row.nextInteractionAt} />
      </span>
    </span>
  );
}

function RiskCell({ row, className }: { row: PortfolioRow; className?: string }) {
  if (row.riskReasons.length === 0) return <span className={cn("text-sm text-muted-light", className)}>—</span>;
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap text-sm", row.riskLevel === "risco" ? "text-danger-fg" : "text-warning-fg", className)} title={row.riskReasons.map(decimalComma).join("\n")}>
      <AlertTriangle className="size-3.5 shrink-0" aria-hidden /> {row.riskReasons.length} motivo(s)
    </span>
  );
}

const adoptionTone = (v: number) => (v >= 70 ? "success" : v >= 40 ? "warning" : "danger");
/** Produtos em uma linha: os dois primeiros e "+N", como a coluna Produtos (a lista completa vai no title). */
const productsText = (names: string[]) => (names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", "));
const opportunitiesLabel = (n: number) => (n === 1 ? "1 oportunidade aberta" : `${n} oportunidades abertas`);

// ---------------------------------------------------------------------------
// Tabela (desktop) e cards (celular)
// ---------------------------------------------------------------------------

export function PortfolioTable({ rows, capabilities = ALL_CS_CAPABILITIES, links = ALL_CS_LINKS }: { rows: PortfolioRow[]; capabilities?: CsCapabilities; links?: CsLinks }) {
  if (rows.length === 0) {
    return (
      <Card>
        <EmptyState icon={<Users />} title="Nenhum cliente na carteira" description="Ajuste os filtros ou escolha outra carteira. Clientes entram na carteira de CS após o go-live." />
      </Card>
    );
  }
  /*
   * Colunas por largura (a coluna de ações fica fixa à direita). Enquanto uma coluna está escondida, a informação
   * dela aparece numa linha menor dentro de uma célula sempre visível:
   * - iPad em pé (md, ~700px): cliente (com responsável, tempo de casa e produtos), MRR (com financeiro e
   *   oportunidades), saúde (com motivos de risco, adoção, CSAT e chamados), próxima interação (com a última) e ações;
   * - iPad deitado (lg, ~850px): + financeiro e risco;
   * - computador (xl, ~1110px): + adoção e chamados;
   * - telas largas (2xl): + produtos, CSAT e oportunidades.
   * No iPad deitado a soma das larguras mínimas fica a poucos pixels dos ~850px: as linhas menores usam textos curtos
   * ("CSAT 8,5", "2 chamados", "1 oport.") para não alargar a coluna e criar rolagem lateral.
   */
  const lg = "hidden lg:table-cell";
  const xl = "hidden xl:table-cell";
  const xxl = "hidden 2xl:table-cell";
  return (
    <>
      <Card className="hidden overflow-hidden md:block">
        <Table stickyEnd>
          <TableHeader>
            <TableRow>
              <TableHead>Cliente</TableHead>
              <TableHead className={xxl}>Produtos</TableHead>
              <TableHead className="text-right">MRR</TableHead>
              <TableHead>Saúde</TableHead>
              <TableHead className={xl}>Adoção</TableHead>
              <TableHead className={cn(xxl, "text-right")}>CSAT 90d</TableHead>
              <TableHead className={cn(xl, "text-right")}>Chamados</TableHead>
              <TableHead className={lg}>Financeiro</TableHead>
              <TableHead>Próxima</TableHead>
              <TableHead className={lg}>Risco</TableHead>
              <TableHead className={cn(xxl, "text-right")}>Oport.</TableHead>
              <TableHead sticky="end" className="text-right">
                Ações
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.clientId}>
                <TableCell className="min-w-[11rem]">
                  <ClientName row={r} show={links.client} className="font-medium hover:text-brand hover:underline" />
                  <div className="mt-0.5">
                    <OwnerCell owner={r.owner} />
                  </div>
                  {r.activatedAt ? <p className="mt-0.5 text-xs text-muted">cliente há {relationshipLabel(r.activatedAt)}</p> : null}
                  {/* Sem a coluna Produtos (abaixo de 2xl), os produtos aparecem embaixo do cliente. */}
                  {r.products.length > 0 ? (
                    <p className="mt-0.5 text-xs text-muted 2xl:hidden" title={r.products.length > 2 ? r.products.map((p) => p.name).join(", ") : undefined}>
                      {productsText(r.products.map((p) => p.name))}
                    </p>
                  ) : null}
                </TableCell>
                <TableCell className={cn(xxl, "max-w-[220px]")}>
                  <ChipList items={r.products.map((p) => p.name)} max={2} />
                </TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">
                  {formatCurrency(r.mrr)}
                  {/* Sem as colunas Financeiro (abaixo de lg) e Oport. (abaixo de 2xl), os dois aparecem embaixo do MRR. */}
                  <FinanceCell row={r} className="mt-0.5 flex justify-end text-xs lg:hidden" />
                  {r.openOpportunities > 0 ? (
                    <p className="mt-0.5 text-xs text-muted 2xl:hidden" title={opportunitiesLabel(r.openOpportunities)}>
                      {r.openOpportunities} oport.
                    </p>
                  ) : null}
                </TableCell>
                <TableCell>
                  <HealthLink row={r} show={links.health} className="hover:underline" title="Ver fatores do score" />
                  {/* Sem as colunas Risco (abaixo de lg), Adoção e Chamados (abaixo de xl) e CSAT (abaixo de 2xl), eles aparecem embaixo da saúde. */}
                  {r.riskReasons.length > 0 ? <RiskCell row={r} className="mt-0.5 flex text-xs lg:hidden" /> : null}
                  {r.adoptionPct !== undefined ? <p className="mt-0.5 whitespace-nowrap text-xs text-muted xl:hidden">adoção {r.adoptionPct}%</p> : null}
                  {r.csatAvg !== undefined ? (
                    <p className="mt-0.5 whitespace-nowrap text-xs text-muted 2xl:hidden" title="CSAT médio dos últimos 90 dias">
                      CSAT {formatScore(r.csatAvg)}
                    </p>
                  ) : null}
                  {r.openTickets > 0 ? <p className="mt-0.5 text-xs text-muted xl:hidden">{r.openTickets === 1 ? "1 chamado" : `${r.openTickets} chamados`}</p> : null}
                </TableCell>
                <TableCell className={xl}>{r.adoptionPct !== undefined ? <Progress value={r.adoptionPct} size="sm" showValue tone={adoptionTone(r.adoptionPct)} className="min-w-[6.5rem]" /> : <span className="text-muted-light">—</span>}</TableCell>
                <TableCell className={cn(xxl, "text-right tabular-nums")}>{r.csatAvg !== undefined ? formatScore(r.csatAvg) : <span className="text-muted-light">—</span>}</TableCell>
                <TableCell className={cn(xl, "text-right tabular-nums", r.openTickets > 0 && "font-medium")}>{r.openTickets}</TableCell>
                <TableCell className={lg}>
                  <FinanceCell row={r} />
                </TableCell>
                <TableCell>
                  <NextCell row={r} />
                  <p className="mt-0.5 whitespace-nowrap text-xs text-muted">{r.lastInteractionAt ? <>última <RelativeTime value={r.lastInteractionAt} /></> : "sem interação"}</p>
                </TableCell>
                <TableCell className={lg}>
                  <RiskCell row={r} />
                </TableCell>
                <TableCell className={cn(xxl, "text-right tabular-nums")}>{r.openOpportunities}</TableCell>
                <TableCell sticky="end">
                  <RowActions row={r} caps={capabilities} links={links} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <ul className="flex flex-col gap-3 md:hidden">
        {rows.map((r) => (
          <li key={r.clientId}>
            <Card className="flex flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <ClientName row={r} show={links.client} className="font-medium hover:underline" />
                  <p className="text-xs text-muted">
                    {formatCurrency(r.mrr)}/mês · cliente há {relationshipLabel(r.activatedAt)}
                    {r.openOpportunities > 0 ? ` · ${opportunitiesLabel(r.openOpportunities)}` : null}
                  </p>
                </div>
                <HealthLink row={r} show={links.health} showLabel />
              </div>
              <ChipList items={r.products.map((p) => p.name)} max={3} />
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                <div>
                  <dt className="label-caps">Adoção</dt>
                  <dd>{r.adoptionPct !== undefined ? `${r.adoptionPct}%` : "—"}</dd>
                </div>
                <div>
                  <dt className="label-caps">CSAT 90d</dt>
                  <dd>{r.csatAvg !== undefined ? formatScore(r.csatAvg) : "—"}</dd>
                </div>
                <div>
                  <dt className="label-caps">Chamados abertos</dt>
                  <dd>{r.openTickets}</dd>
                </div>
                <div>
                  <dt className="label-caps">Financeiro</dt>
                  <dd>
                    <FinanceCell row={r} />
                  </dd>
                </div>
                <div>
                  <dt className="label-caps">Última interação</dt>
                  <dd>{r.lastInteractionAt ? <RelativeTime value={r.lastInteractionAt} /> : "—"}</dd>
                </div>
                <div>
                  <dt className="label-caps">Próxima</dt>
                  <dd>
                    <NextCell row={r} />
                  </dd>
                </div>
              </dl>
              {/* Motivos de risco são frases: lista que quebra linha (em etiquetas eram cortados em ~180px). */}
              {r.riskReasons.length > 0 ? (
                <ul className={cn("flex flex-col gap-1 text-xs", r.riskLevel === "risco" ? "text-danger-fg" : "text-warning-fg")}>
                  {r.riskReasons.slice(0, 2).map((reason) => (
                    <li key={reason} className="flex items-start gap-1.5">
                      <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
                      <span className="min-w-0 break-words">{decimalComma(reason)}</span>
                    </li>
                  ))}
                  {r.riskReasons.length > 2 ? <li className="pl-[1.125rem] text-muted">+{r.riskReasons.length - 2} motivo(s)</li> : null}
                </ul>
              ) : null}
              <RowActions row={r} compact caps={capabilities} links={links} />
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
