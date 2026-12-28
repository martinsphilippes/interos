/** Financeiro do escritório — partes sem estado: as telas do módulo e o calendário do mês. */
import Link from "next/link";
import { isBusinessDay, weekdayOf } from "@/domain/partners/bank-calendar";
import type { EntryDay } from "@/domain/partners/office-finance";
import { brDate } from "@/domain/partners/office-tasks";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ViewNav } from "./page-nav";

export const FINANCE_PATH = "/portal-contador/financeiro";
const PAGES = [
  { key: "", label: "Movimento" },
  { key: "honorarios", label: "Honorários" },
  { key: "resultado", label: "Resultado" },
  { key: "ajustes", label: "Ajustes" },
] as const;

/** As quatro telas do módulo. */
export function FinanceNav({ page }: { page: (typeof PAGES)[number]["key"] }) {
  return <ViewNav label="Telas do financeiro" className="mb-4" views={PAGES.map((p) => ({ key: p.key, label: p.label, active: p.key === page, href: p.key ? `${FINANCE_PATH}/${p.key}` : FINANCE_PATH }))} />;
}

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
/** "1,2 mil" ou "598": cabe no dia. */
const short = (v: number) => (v < 1000 ? String(Math.max(1, Math.round(v))) : formatCurrency(v, true).replace(/^R\$\s?/, ""));

/** Mês em grade: cada dia mostra o que entra e o que sai pelo vencimento, e filtra a lista. */
export function FinanceCalendar({ days, today, selected, hrefOf }: { days: readonly EntryDay[]; today: string; selected?: string; hrefOf: (day: string | undefined) => string }) {
  return (
    <div className="mb-5 rounded-xl border border-border bg-surface p-2 shadow-card sm:p-3">
      <ol className="grid grid-cols-7 gap-1" aria-label="Calendário de vencimentos">
        {WEEKDAYS.map((w) => (
          <li key={w} aria-hidden className="py-1 text-center text-xs text-muted">
            {w}
          </li>
        ))}
        {Array.from({ length: days.length ? weekdayOf(days[0].day) : 0 }, (_, i) => (
          <li key={`v${i}`} aria-hidden />
        ))}
        {days.map((d) => {
          const parts = [d.income ? `${formatCurrency(d.income)} a receber` : "", d.expense ? `${formatCurrency(d.expense)} a pagar` : "", d.late ? (d.late === 1 ? "1 em atraso" : `${d.late} em atraso`) : ""].filter(Boolean);
          return (
            <li key={d.day}>
              <Link
                href={hrefOf(selected === d.day ? undefined : d.day)}
                scroll={false}
                aria-current={selected === d.day ? "date" : undefined}
                aria-label={`${brDate(d.day)}: ${parts.join(", ") || "nada vence"}`}
                className={cn(
                  "flex min-h-14 flex-col items-center gap-0.5 rounded-lg border px-0.5 py-1.5 transition-colors hover:border-brand/60 sm:min-h-20 sm:items-start sm:px-2",
                  selected === d.day ? "border-brand bg-brand-soft" : d.late ? "border-danger/50" : "border-border",
                  !isBusinessDay(d.day) && selected !== d.day && "bg-surface-muted",
                )}
              >
                <span className={cn("text-xs tabular-nums sm:text-sm", d.day === today ? "rounded-full bg-brand px-1.5 font-semibold text-white" : d.count ? "font-medium text-foreground" : "text-muted")}>{Number(d.day.slice(8))}</span>
                {/* No celular não cabe o valor: um sinal de entrada e um de saída. */}
                <span className="flex gap-1 text-sm font-bold leading-none sm:hidden" aria-hidden>
                  {d.income ? <span className="text-success-fg">+</span> : null}
                  {d.expense ? <span className="text-foreground">−</span> : null}
                </span>
                <span className="hidden flex-col text-xs font-semibold tabular-nums sm:flex" aria-hidden>
                  {d.income ? <span className="text-success-fg">+{short(d.income)}</span> : null}
                  {d.expense ? <span className="text-foreground">−{short(d.expense)}</span> : null}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 px-1 text-xs text-muted">
        <span>
          <b className="text-success-fg">+</b> receitas
        </span>
        <span>
          <b className="text-foreground">−</b> despesas
        </span>
        <span>Borda vermelha: há conta em atraso</span>
        <span>Fundo apagado: sem expediente bancário</span>
      </p>
    </div>
  );
}
