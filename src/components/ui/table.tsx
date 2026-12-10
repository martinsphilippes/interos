import * as React from "react";
import { cn } from "@/lib/utils";
import { ScrollArea } from "./scroll-row";

export interface TableProps extends React.TableHTMLAttributes<HTMLTableElement> {
  wrapperClassName?: string;
  /**
   * A última coluna (ações) fica fixa à direita enquanto o resto rola. Marque as células dela com `sticky="end"`
   * (TableHead e TableCell); a sombra na borda da coluna fixa avisa que há colunas escondidas por baixo.
   */
  stickyEnd?: boolean;
}

/**
 * Em telas estreitas o wrapper rola de lado e a borda com colunas escondidas fica esmaecida (o iPad esconde a barra
 * de rolagem, então sem isso a tabela parece completa). Esconda colunas secundárias com `hidden lg:table-cell` etc.
 */
export const Table = React.forwardRef<HTMLTableElement, TableProps>(({ className, wrapperClassName, stickyEnd, ...props }, ref) => (
  <ScrollArea data-sticky-end={stickyEnd || undefined} className={cn("group/scroll relative w-full overflow-x-auto overscroll-x-contain scrollbar-thin", wrapperClassName)}>
    <table ref={ref} className={cn("w-full min-w-[640px] caption-bottom border-separate border-spacing-0 text-sm", className)} {...props} />
  </ScrollArea>
));
Table.displayName = "Table";

/** Célula da coluna fixa à direita: fundo opaco (cobre o que rola por baixo) e sombra quando há colunas escondidas. */
const stickyEndClass =
  "sticky right-0 z-[1] group-data-[fade-end]/scroll:shadow-[-12px_0_12px_-10px_rgb(0_0_0/0.65)] group-data-[fade-end]/scroll:border-l group-data-[fade-end]/scroll:border-l-border";

export type TableCellSticky = "end";

/** Cabeçalho discreto: fundo um tom abaixo da superfície, texto muted. */
export const TableHeader = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(({ className, ...props }, ref) => (
  <thead ref={ref} className={cn("bg-surface-muted [&_th]:border-b [&_th]:border-border", className)} {...props} />
));
TableHeader.displayName = "TableHeader";

export const TableBody = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(({ className, ...props }, ref) => (
  <tbody ref={ref} className={cn("[&_tr:last-child>td]:border-b-0", className)} {...props} />
));
TableBody.displayName = "TableBody";

export const TableFooter = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(({ className, ...props }, ref) => (
  <tfoot ref={ref} className={cn("bg-surface-muted font-medium [&_td]:border-t [&_td]:border-border", className)} {...props} />
));
TableFooter.displayName = "TableFooter";

export interface TableRowProps extends React.HTMLAttributes<HTMLTableRowElement> {
  clickable?: boolean;
  /** Linha selecionada: fundo laranja translúcido e contorno laranja (padrão das referências). */
  selected?: boolean;
}

export const TableRow = React.forwardRef<HTMLTableRowElement, TableRowProps>(({ className, clickable, selected, ...props }, ref) => (
  <tr
    ref={ref}
    data-state={selected ? "selected" : undefined}
    className={cn(
      "group/row transition-colors [&>td]:border-b [&>td]:border-border",
      "data-[state=selected]:bg-brand-soft data-[state=selected]:[&>td]:border-y data-[state=selected]:[&>td]:border-brand/70",
      "data-[state=selected]:[&>td:first-child]:border-l data-[state=selected]:[&>td:last-child]:border-r",
      "data-[state=selected]:[&>td:first-child]:rounded-l-lg data-[state=selected]:[&>td:last-child]:rounded-r-lg",
      clickable ? "cursor-pointer hover:bg-surface-hover" : "hover:bg-surface-hover/60",
      // Célula fixa (opaca) acompanha o hover da linha clicável e a seleção.
      clickable && "hover:[&>[data-sticky]]:bg-surface-hover",
      "data-[state=selected]:[&>[data-sticky]]:bg-[color-mix(in_srgb,var(--color-brand)_14%,var(--color-surface))]",
      className,
    )}
    {...props}
  />
));
TableRow.displayName = "TableRow";

export interface TableHeadProps extends React.ThHTMLAttributes<HTMLTableCellElement> {
  /** Coluna fixa à direita (use junto com `<Table stickyEnd>`). */
  sticky?: TableCellSticky;
}

export const TableHead = React.forwardRef<HTMLTableCellElement, TableHeadProps>(({ className, sticky, ...props }, ref) => (
  <th
    ref={ref}
    data-sticky={sticky}
    className={cn(
      "h-10 whitespace-nowrap px-3 text-left align-middle text-xs font-medium text-muted first:pl-4 last:pr-4 [&:has([role=checkbox])]:pr-0",
      sticky === "end" && cn(stickyEndClass, "bg-surface-muted"),
      className,
    )}
    {...props}
  />
));
TableHead.displayName = "TableHead";

export interface TableCellProps extends React.TdHTMLAttributes<HTMLTableCellElement> {
  /** Coluna fixa à direita (use junto com `<Table stickyEnd>`). */
  sticky?: TableCellSticky;
}

export const TableCell = React.forwardRef<HTMLTableCellElement, TableCellProps>(({ className, sticky, ...props }, ref) => (
  <td
    ref={ref}
    data-sticky={sticky}
    className={cn(
      "px-3 py-2.5 align-middle first:pl-4 last:pr-4 [&:has([role=checkbox])]:pr-0",
      // Fundo opaco igual ao do card; o hover suave da linha é refeito aqui (a linha clicável e a selecionada, no TableRow).
      sticky === "end" && cn(stickyEndClass, "bg-surface group-hover/row:bg-[color-mix(in_srgb,var(--color-surface-hover)_60%,var(--color-surface))]"),
      className,
    )}
    {...props}
  />
));
TableCell.displayName = "TableCell";

export const TableCaption = React.forwardRef<HTMLTableCaptionElement, React.HTMLAttributes<HTMLTableCaptionElement>>(({ className, ...props }, ref) => (
  <caption ref={ref} className={cn("mt-3 text-xs text-muted", className)} {...props} />
));
TableCaption.displayName = "TableCaption";
