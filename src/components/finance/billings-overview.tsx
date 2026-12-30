import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { SITUATION_LABELS, TIMELINE_PARTS, type BillingPanorama, type BillingTab, type TimelinePart, type TimelineRow } from "@/domain/billing-panorama";
import { formatCurrency, formatDateKey, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card } from "@/components/ui/card";
import { ScrollRow } from "@/components/ui/scroll-row";
import { money } from "./values";

/*
 * Peças do topo da Cobranças no novo padrão dos painéis (30/12/2026): a faixa "Precisa de atenção", a linha do tempo
 * "Quando o dinheiro entra" e as abas da lista. Componentes de servidor (sem estado); os números vêm do panorama
 * (src/domain/billing-panorama.ts).
 */

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "jan/27" de "2027-01". */
export function shortMonth(key: string): string {
  return `${MONTHS[Number(key.slice(5, 7)) - 1]}/${key.slice(2, 4)}`;
}

/** "20/01, 28/01 e mais 3" (até três datas). */
function dueDatesText(keys: string[]): string {
  const shown = keys.slice(0, 3).map((k) => formatDateKey(k, "dd/MM"));
  const more = keys.length - shown.length;
  if (more > 0) return `${shown.join(", ")} e mais ${more}`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} e ${shown.at(-1)}` : (shown[0] ?? "");
}

/** Faixa do topo com o que pede ação; some quando não há nada. */
export function AttentionBanner({ attention, until, hidden, href }: { attention: BillingPanorama["attention"]; /** Último dia do "Vence até" (AAAA-MM-DD). */ until: string; hidden: boolean; /** Aba "Precisa de atenção" (ausente quando já está nela). */ href?: string }) {
  if (attention.count === 0) return null;
  const parts = [
    attention.missing > 0 ? `${plural(attention.missing, "cobrança")} sem boleto ${attention.missing === 1 ? "vence" : "vencem"} até ${formatDateKey(until, "dd/MM")}` : null,
    attention.missingOverdue > 0 ? `${plural(attention.missingOverdue, "vencida")} sem boleto` : null,
    attention.bankIssues > 0 ? `${plural(attention.bankIssues, "cobrança")} com problema no banco` : null,
    attention.toWriteOff > 0 ? `${plural(attention.toWriteOff, "boleto")} a baixar no banco` : null,
  ].filter(Boolean);
  const detail = [hidden ? null : formatCurrency(attention.amount), attention.dueDates.length > 0 ? `${attention.dueDates.length === 1 ? "próximo vencimento" : "próximos vencimentos"}: ${dueDatesText(attention.dueDates)}` : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <div role="status" className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-warning/40 bg-warning-soft px-4 py-3">
      <AlertTriangle className="size-5 shrink-0 text-warning-fg" aria-hidden />
      <div className="min-w-0 flex-[1_1_16rem]">
        <p className="font-medium">Precisa de atenção: {parts.join(" · ")}</p>
        {detail ? <p className="text-sm text-muted">{detail}</p> : null}
      </div>
      {href ? (
        <Link href={href} className={buttonVariants({ size: "sm", className: "h-11 md:h-9 pointer-coarse:h-11" })}>
          Ver e resolver
        </Link>
      ) : null}
    </div>
  );
}

const PART_CLASS: Record<TimelinePart, string> = {
  recebido: "bg-success",
  no_banco: "bg-info",
  // Agendado (vai ao banco sozinho): azul listrado, para não depender só da cor ao lado do "Boleto no banco". A emitir
  // (emissão manual, longe do vencimento): cinza listrado.
  agendado: "bg-[repeating-linear-gradient(135deg,var(--color-info)_0_3px,var(--color-info-soft)_3px_7px)]",
  a_emitir: "bg-[repeating-linear-gradient(135deg,var(--color-muted-light)_0_3px,var(--color-track)_3px_7px)]",
  sem_boleto: "bg-warning",
  aberto: "bg-info",
  vencido: "bg-danger",
};

function rowLabel(row: TimelineRow): string {
  if (row.key === "vencidas") return "Vencidas";
  if (row.months.length === 1) return shortMonth(row.months[0]);
  const first = row.months[0];
  const last = row.months.at(-1)!;
  return first.slice(0, 4) === last.slice(0, 4) ? `${MONTHS[Number(first.slice(5, 7)) - 1]} a ${shortMonth(last)}` : `${shortMonth(first)} a ${shortMonth(last)}`;
}

/** Resumo da linha: "1.066 no banco · 10 pagas · 2 sem boleto" ou "1.076 agendadas · vão ao banco a partir de 16/01". */
function rowSummary(row: TimelineRow): string {
  const p = row.parts;
  if (row.key === "vencidas") return `${plural(row.count, "cobrança vencida", "cobranças vencidas")}`;
  const bits = [
    p.no_banco.count > 0 ? `${formatCount(p.no_banco.count)} no banco` : null,
    p.recebido.count > 0 ? `${plural(p.recebido.count, "paga")}` : null,
    p.aberto.count > 0 ? `${formatCount(p.aberto.count)} em aberto` : null,
    p.sem_boleto.count > 0 ? `${formatCount(p.sem_boleto.count)} sem boleto` : null,
    p.agendado.count > 0 ? `${plural(p.agendado.count, "agendada")}${row.bankFrom ? ` · ${p.agendado.count === 1 ? "vai" : "vão"} ao banco a partir de ${formatDateKey(row.bankFrom, "dd/MM")}` : ""}` : null,
    p.a_emitir.count > 0 ? `${formatCount(p.a_emitir.count)} a emitir (manual)` : null,
  ].filter(Boolean);
  return bits.join(" · ");
}

function formatCount(n: number): string {
  return n.toLocaleString("pt-BR");
}

/**
 * "Quando o dinheiro entra": por mês de vencimento, quanto já entrou, quanto tem boleto no banco, quanto está
 * programado e quanto está sem boleto; as vencidas numa linha própria. Barras proporcionais ao maior mês (pelo valor;
 * sem permissão de valores, pela quantidade).
 */
export function CashTimeline({ rows, hidden, connected, leadDays }: { rows: TimelineRow[]; hidden: boolean; connected: boolean; leadDays: number | null }) {
  if (rows.length === 0) return null;
  const size = (r: { total: number; count: number }) => (hidden ? r.count : r.total);
  const partSize = (r: { amount: number; count: number }) => (hidden ? r.count : r.amount);
  const max = Math.max(1, ...rows.map(size));
  const present = TIMELINE_PARTS.filter((p) => rows.some((r) => r.parts[p].count > 0));
  return (
    <Card className="mb-5 p-4 md:p-5">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-[15px] font-semibold">Quando o dinheiro entra</h2>
        <p className="text-xs text-muted">Por mês de vencimento{hidden ? " · pela quantidade de cobranças" : ""}</p>
      </div>
      <ul className="flex flex-col">
        {rows.map((row) => (
          <li key={row.key} className="grid grid-cols-[5.25rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-t border-border py-2.5 first:border-t-0 md:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,17rem)]">
            <span className={cn("text-[13px] font-semibold", row.key === "vencidas" && "text-danger-fg")}>{rowLabel(row)}</span>
            <span className="flex h-3.5 gap-0.5 overflow-hidden rounded-[4px] bg-track" role="img" aria-label={`${rowLabel(row)}: ${TIMELINE_PARTS.filter((p) => row.parts[p].count > 0).map((p) => `${SITUATION_LABELS[p]} ${plural(row.parts[p].count, "cobrança")}${hidden ? "" : ` ${formatCurrency(row.parts[p].amount)}`}`).join(", ")}`}>
              {/* Largura da linha proporcional ao maior mês; cada parte proporcional dentro da linha (mínimo de 4px para não sumir). */}
              <span className="flex h-full gap-0.5" style={{ width: `${(size(row) / max) * 100}%`, minWidth: "4px" }}>
                {TIMELINE_PARTS.filter((p) => row.parts[p].count > 0).map((p) => (
                  <span
                    key={p}
                    title={`${SITUATION_LABELS[p]}: ${plural(row.parts[p].count, "cobrança")}${hidden ? "" : ` · ${formatCurrency(row.parts[p].amount)}`}`}
                    className={cn("h-full min-w-1 rounded-[4px]", PART_CLASS[p])}
                    style={{ flexGrow: Math.max(partSize(row.parts[p]), 0.0001), flexBasis: 0 }}
                  />
                ))}
              </span>
            </span>
            <span className="col-start-2 flex flex-wrap gap-x-2 text-xs text-muted md:col-start-auto md:block md:text-right">
              <span className="font-semibold tabular-nums text-foreground md:block md:text-[13px]">{hidden ? plural(row.count, "cobrança") : formatCurrency(row.total)}</span>
              <span>{rowSummary(row)}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted">
        {present.map((p) => (
          <span key={p} className="inline-flex items-center gap-1.5">
            <span className={cn("size-2.5 rounded-[3px]", PART_CLASS[p])} aria-hidden />
            {SITUATION_LABELS[p]}
          </span>
        ))}
      </div>
      {connected && leadDays !== null ? <p className="mt-2 text-xs text-muted">Cada boleto vai ao banco {plural(leadDays, "dia")} antes do vencimento, sozinho. A cobrança recorrente mantém os próximos meses programados.</p> : null}
      <details className="mt-2 text-sm">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-info-fg md:min-h-8">Ver os números em tabela</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[22rem] text-left text-[13px]">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1.5 pr-3 font-medium">Mês</th>
                <th className="py-1.5 pr-3 font-medium">Situação</th>
                <th className="py-1.5 pr-3 text-right font-medium">Cobranças</th>
                {hidden ? null : <th className="py-1.5 text-right font-medium">Valor</th>}
              </tr>
            </thead>
            <tbody>
              {rows.flatMap((row) =>
                TIMELINE_PARTS.filter((p) => row.parts[p].count > 0).map((p) => (
                  <tr key={`${row.key}-${p}`} className="border-t border-border">
                    <td className="py-1.5 pr-3">{rowLabel(row)}</td>
                    <td className="py-1.5 pr-3">{SITUATION_LABELS[p]}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{formatCount(row.parts[p].count)}</td>
                    {hidden ? null : <td className="py-1.5 text-right tabular-nums">{formatCurrency(row.parts[p].amount)}</td>}
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      </details>
    </Card>
  );
}

const TAB_LABELS: Record<BillingTab, string> = {
  atencao: "Precisa de atenção",
  vence: "Vence até",
  programadas: "Programadas",
  vencidas: "Vencidas",
  pagas: "Pagas",
  todas: "Todas",
};

/** Abas da lista (links com ?aba=, mantendo os outros filtros). */
export function BillingTabsNav({ active, counts, until, hrefFor }: { active: BillingTab; counts: Record<BillingTab, number>; /** Último dia do "Vence até" (AAAA-MM-DD). */ until: string; hrefFor: (tab: BillingTab) => string }) {
  const order: BillingTab[] = ["atencao", "vence", "programadas", "vencidas", "pagas", "todas"];
  return (
    <nav aria-label="Recortes da lista de cobranças" className="mb-3">
      <ScrollRow className="flex gap-2 pb-1">
        {order
          .filter((t) => t !== "atencao" || counts.atencao > 0 || active === "atencao")
          .map((t) => {
            const on = t === active;
            const label = t === "vence" ? `${TAB_LABELS.vence} ${formatDateKey(until, "dd/MM")}` : TAB_LABELS[t];
            return (
              <Link
                key={t}
                href={hrefFor(t)}
                aria-current={on ? "page" : undefined}
                data-active={on || undefined}
                className={cn(
                  "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors md:min-h-9",
                  on ? "border-foreground bg-foreground text-surface" : t === "atencao" ? "border-warning/50 bg-warning-soft text-warning-fg hover:border-warning" : "border-border bg-surface text-muted hover:border-border-strong hover:text-foreground",
                )}
              >
                {label}
                <span className={cn("tabular-nums font-semibold", on ? "text-surface" : t === "atencao" ? "text-warning-fg" : "text-foreground")}>{formatCount(counts[t])}</span>
              </Link>
            );
          })}
      </ScrollRow>
    </nav>
  );
}

/** Cabeçalho da lista: quantas e quanto, dizendo quando há filtro (e o recorte a mais, com o link que o tira). */
export function BillingListSummary({
  count,
  amount,
  hidden,
  filtered,
  paid,
  note,
}: {
  count: number;
  amount: number;
  hidden: boolean;
  filtered: boolean;
  /** Na aba "Pagas": o complemento do valor ("recebidos", "recebidos em dezembro"). */
  paid?: string;
  note?: { text: string; clearHref: string };
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-3">
      <p className="text-[15px] font-semibold tabular-nums">
        {plural(count, "cobrança")}
        {hidden ? null : <> · {money(amount, hidden)}</>}
        {paid && !hidden ? <span className="font-normal text-muted"> {paid}</span> : null}
      </p>
      <p className="flex flex-wrap items-baseline gap-x-3 text-xs text-muted">
        {note ? (
          <span>
            {note.text} ·{" "}
            <Link href={note.clearHref} className="font-medium text-foreground underline underline-offset-2">
              ver todas
            </Link>
          </span>
        ) : null}
        {filtered ? <span>No filtro (os cartões do topo mostram a empresa toda)</span> : null}
      </p>
    </div>
  );
}
