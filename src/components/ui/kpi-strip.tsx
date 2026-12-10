import * as React from "react";
import { cn } from "@/lib/utils";

/*
 * Colunas por quantidade de cards, sem buraco na última linha:
 * - com 2 colunas e quantidade ímpar, o último card ocupa a linha toda;
 * - 5 cards: 2 colunas no celular, 3 + 2 (os dois últimos mais largos) no iPad em pé e em telas médias, 5 numa linha
 *   a partir de 1150px = 71.875rem (iPad deitado e computador), largura em que o valor cabe inteiro.
 * As classes ficam escritas por extenso para o Tailwind encontrá-las. O breakpoint arbitrário fica em rem: o Tailwind
 * ordena as variantes min-* pela unidade, e um min-[1150px] sairia ANTES de md: no CSS e perderia para md:grid-cols-6.
 */
const layouts = {
  2: { 1: "grid-cols-1 sm:grid-cols-2", 2: "grid-cols-2" },
  3: { 1: "grid-cols-1 sm:grid-cols-3", 2: "grid-cols-2 max-sm:[&>*:last-child:nth-child(odd)]:col-span-2 sm:grid-cols-3" },
  4: {
    1: "grid-cols-1 sm:grid-cols-2 md:grid-cols-4",
    2: "grid-cols-2 max-md:[&>*:last-child:nth-child(odd)]:col-span-2 md:grid-cols-4",
  },
  5: {
    1: "grid-cols-1 sm:grid-cols-2 sm:max-md:[&>*:last-child:nth-child(odd)]:col-span-2 md:grid-cols-6 md:[&>*]:col-span-2 md:[&>*:nth-last-child(-n+2)]:col-span-3 min-[71.875rem]:grid-cols-5 min-[71.875rem]:[&>*]:col-span-1 min-[71.875rem]:[&>*:nth-last-child(-n+2)]:col-span-1",
    2: "grid-cols-2 max-md:[&>*:last-child:nth-child(odd)]:col-span-2 md:grid-cols-6 md:[&>*]:col-span-2 md:[&>*:nth-last-child(-n+2)]:col-span-3 min-[71.875rem]:grid-cols-5 min-[71.875rem]:[&>*]:col-span-1 min-[71.875rem]:[&>*:nth-last-child(-n+2)]:col-span-1",
  },
  6: { 1: "grid-cols-1 sm:grid-cols-2 md:grid-cols-3 2xl:grid-cols-6", 2: "grid-cols-2 md:grid-cols-3 2xl:grid-cols-6" },
} as const;

export interface KpiStripProps {
  children: React.ReactNode;
  /** Quantidade de cards da linha (2 a 6). Com 8 cards, use 4 (duas linhas de 4). */
  columns?: keyof typeof layouts;
  /** Colunas no celular (padrão 2, com StatCard compact; 1 só para cards grandes). */
  mobileColumns?: 1 | 2;
  className?: string;
}

/** Linha responsiva de StatCards no topo das páginas de painel. */
export function KpiStrip({ children, columns = 4, mobileColumns = 2, className }: KpiStripProps) {
  return <div className={cn("mb-5 grid gap-3 md:gap-4", layouts[columns][mobileColumns], className)}>{children}</div>;
}
