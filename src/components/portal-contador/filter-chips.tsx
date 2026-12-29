import Link from "next/link";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ScrollRow } from "@/components/ui/scroll-row";

export interface FilterChip {
  key: string;
  label: string;
  count: number;
  href: string;
  active: boolean;
  /** Número em vermelho quando há algum: é o que não pode esperar. */
  alert?: boolean;
}

/** Situações com a contagem de cada uma; tocar filtra. No celular, uma faixa que rola de lado; em tela larga, todas à vista. */
export function FilterChips({ label, chips, className }: { label: string; chips: readonly FilterChip[]; className?: string }) {
  return (
    <nav aria-label={label} className={cn("mb-3", className)}>
      <ScrollRow className="gap-2 pb-1 md:flex-wrap">
        {chips.map((c) => (
          <Link
            key={c.key}
            href={c.href}
            aria-current={c.active ? "true" : undefined}
            className={cn(
              "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm transition-colors md:min-h-9 md:px-3",
              c.active ? "border-brand bg-brand-soft text-brand-fg" : "border-border bg-surface text-muted hover:border-border-strong hover:text-foreground",
            )}
          >
            <b className={cn("tabular-nums", c.alert && c.count ? "text-danger-fg" : "text-foreground")}>{formatNumber(c.count)}</b>
            {c.label}
          </Link>
        ))}
      </ScrollRow>
    </nav>
  );
}
