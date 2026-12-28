import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addMonths } from "@/domain/partners/bank-calendar";
import { monthLabel } from "@/domain/partners/office-tasks";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button-variants";
import { ScrollRow } from "@/components/ui/scroll-row";

export interface ViewLink {
  key: string;
  label: string;
  href: string;
  active: boolean;
  /** O que pede atenção nela; zero não aparece. */
  count?: number;
}

/** Visões de uma tela, na URL. No celular a faixa rola até a que está aberta. */
export function ViewNav({ views, label = "Visão", className }: { views: readonly ViewLink[]; label?: string; className?: string }) {
  return (
    <nav aria-label={label} className={cn("max-w-full", className)}>
      <ScrollRow className="w-fit max-w-full items-center gap-0.5 rounded-lg border border-border bg-surface-muted p-0.5">
        {views.map((v) => (
          <Link
            key={v.key}
            href={v.href}
            aria-current={v.active ? "page" : undefined}
            className={cn("flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-2.5 text-[13px] font-medium transition-colors md:py-1.5", v.active ? "bg-brand text-white" : "text-muted hover:bg-surface-hover hover:text-foreground")}
          >
            {v.label}
            {v.count ? <span className={cn("rounded-full px-1.5 text-xs font-semibold tabular-nums", v.active ? "bg-white/25" : "bg-danger-soft text-danger-fg")}>{formatNumber(v.count)}</span> : null}
          </Link>
        ))}
      </ScrollRow>
    </nav>
  );
}

export function MonthNav({ month, hrefOf }: { month: string; hrefOf: (month: string) => string }) {
  const [before, after] = [addMonths(month, -1), addMonths(month, 1)];
  return (
    <nav aria-label="Mês" className="flex items-center gap-1">
      <Link href={hrefOf(before)} className={buttonVariants({ variant: "outline", size: "icon" })} aria-label={`Mês anterior: ${monthLabel(before)}`}>
        <ChevronLeft />
      </Link>
      <span className="min-w-32 text-center text-sm font-semibold text-foreground first-letter:uppercase">{monthLabel(month)}</span>
      <Link href={hrefOf(after)} className={buttonVariants({ variant: "outline", size: "icon" })} aria-label={`Próximo mês: ${monthLabel(after)}`}>
        <ChevronRight />
      </Link>
    </nav>
  );
}
