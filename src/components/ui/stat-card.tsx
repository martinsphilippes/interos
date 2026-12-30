import * as React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { IconTile } from "./icon-tile";
import { MetricDelta } from "./metric-delta";
import { toneSolid, toneText, type Tone } from "./tone";

/** Tons aceitos pelo StatCard (inclui brand/purple/secondary do design system escuro). */
export type StatTone = Tone;

export interface StatCardProps {
  label: string;
  /** Valor já formatado (use formatCurrency/formatNumber). */
  value: React.ReactNode;
  /**
   * Quantidade que forma o valor, logo abaixo dele ("1.068 cobranças"; regra "valor e quantidade juntos"). Use
   * `plural()` de @/lib/format, nunca "(s)".
   */
  count?: React.ReactNode;
  /** Variação vs. período anterior; direção define a seta e `tone` a cor (padrão: up verde, down vermelho). */
  delta?: { value: string; direction: "up" | "down" | "flat"; tone?: StatTone; label?: string };
  icon?: React.ReactNode;
  /** Cor semântica do quadrado do ícone (nunca decorativa). */
  tone?: StatTone;
  /** Pinta o valor com a cor do tom (ex.: "Violados 4" em vermelho). */
  valueTone?: boolean;
  /** Drill-down: torna o card clicável. A lista aberta deve somar o mesmo valor do card (regra "o clique abre a lista exata"). */
  href?: string;
  /** Explicação do número (o que soma, de quando, o que fazer). Sempre visível, também quando há variação. */
  hint?: string;
  /** Barra de progresso 0–100 sob o valor (ex.: "Meta global 91%"). */
  progress?: number;
  compact?: boolean;
  className?: string;
}

/**
 * Card de indicador (padrão dos painéis): ícone em quadrado tingido, rótulo com a pergunta e o período, valor grande,
 * quantidade logo abaixo, variação "↑ 12,4% vs. 1 a 15/nov" e a explicação — variação e explicação em linhas próprias,
 * para a explicação nunca sumir. O valor nunca é cortado com reticências: no compacto a fonte acompanha a largura do
 * card e, no limite, o valor quebra no espaço ("R$" / "131.965,00"). Rótulo, variação e dica usam até 2 linhas.
 */
export function StatCard({ label, value: rawValue, count, delta, icon, tone = "neutral", valueTone, href, hint, progress, compact, className }: StatCardProps) {
  // formatCurrency (Intl pt-BR) separa "R$" do número com espaço não separável: sem trocá-lo, um valor que não cabe
  // quebraria no meio do número em vez de depois do "R$".
  const value = typeof rawValue === "string" ? rawValue.replace(/R\$\u00A0/g, "R$ ") : rawValue;
  const countLine = count !== undefined && count !== null && count !== "" ? (
    <p data-slot="stat-count" className="mt-0.5 text-[13px] font-medium leading-snug text-foreground/85 tabular-nums">
      {count}
    </p>
  ) : null;
  // Variação e explicação em linhas separadas: antes a explicação sumia sempre que a variação tinha rótulo.
  const deltaLine = delta ? (
    <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
      <MetricDelta value={delta.value} direction={delta.direction} tone={delta.tone} label={delta.label} />
    </div>
  ) : null;
  const hintLine = hint ? (
    <p data-slot="stat-hint" className={cn("line-clamp-2 min-w-0 text-xs text-muted", delta ? "mt-1" : "mt-1.5")}>
      {hint}
    </p>
  ) : null;
  const progressBar =
    progress !== undefined ? (
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-track">
        <div className={cn("h-full rounded-full", toneSolid[tone === "neutral" ? "brand" : tone])} style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} />
      </div>
    ) : null;
  // Compacto (grades de 2 colunas no celular, 5 por linha no iPad): rótulo e ícone em cima, valor na largura toda
  // abaixo. A fonte do valor acompanha a largura do card (container query): 16px nos cards estreitos, até 20px.
  const compactContent = (
    <div className="@container min-w-0">
      <div className="flex items-start justify-between gap-2">
        {/* Cards bem estreitos (5 por linha entre 1150 e 1280px): rótulo em 12px, para "Colaboradores" caber sem hífen. */}
        <p data-slot="stat-label" className="line-clamp-2 min-w-0 hyphens-auto break-words text-[13px] font-medium leading-snug text-muted @max-[8.5rem]:text-xs">
          {label}
        </p>
        {icon ? <IconTile icon={icon} tone={tone} size="sm" className="-mt-0.5" /> : null}
      </div>
      <p
        className={cn(
          "mt-1 break-words text-base font-semibold leading-7 tabular-nums tracking-tight @min-[10rem]:text-lg @min-[12.5rem]:text-xl",
          valueTone ? toneText[tone] : "text-foreground",
        )}
      >
        {value}
      </p>
      {countLine}
      {progressBar}
      {deltaLine}
      {hintLine}
    </div>
  );
  const content = compact ? compactContent : (
    <div className="flex items-start gap-3.5">
      {icon ? <IconTile icon={icon} tone={tone} size="md" className="mt-0.5" /> : null}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p data-slot="stat-label" className="line-clamp-2 text-[13px] font-medium leading-snug text-muted">
              {label}
            </p>
            <p
              className={cn(
                "mt-1 break-words font-semibold tabular-nums tracking-tight",
                "text-[26px] leading-8 md:text-[28px] md:leading-9",
                valueTone ? toneText[tone] : "text-foreground",
              )}
            >
              {value}
            </p>
            {countLine}
          </div>
          {href ? <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-light" aria-hidden /> : null}
        </div>
        {progressBar}
        {deltaLine}
        {hintLine}
      </div>
    </div>
  );
  const base = cn("block rounded-xl border border-border bg-surface shadow-card", compact ? "p-3.5" : "p-4 md:p-5", className);
  if (href) {
    return (
      <Link href={href} className={cn(base, "transition-colors hover:border-border-strong hover:bg-surface-hover/60")}>
        {content}
      </Link>
    );
  }
  return <div className={base}>{content}</div>;
}
