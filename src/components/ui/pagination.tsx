"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "./button";
import { Spinner } from "./spinner";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  /** A página pedida ainda está vindo do servidor: os botões esperam. */
  busy?: boolean;
  className?: string;
}

/** Paginação simples: "1–20 de 137" + anterior/próxima (em memória ou, por `UrlPagination`, no servidor). */
export function Pagination({ page, pageSize, total, onPageChange, busy, className }: PaginationProps) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  const from = total === 0 ? 0 : (current - 1) * pageSize + 1;
  const to = Math.min(current * pageSize, total);
  return (
    <div className={cn("flex items-center justify-between gap-3 text-sm text-muted", className)} aria-busy={busy || undefined}>
      <span className="tabular-nums">
        {formatNumber(from)}–{formatNumber(to)} de {formatNumber(total)}
      </span>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon" className="size-11 md:size-8 pointer-coarse:size-11" onClick={() => onPageChange(current - 1)} disabled={busy || current <= 1} aria-label="Página anterior">
          <ChevronLeft />
        </Button>
        <span className="min-w-[72px] text-center tabular-nums">{busy ? <Spinner size="sm" /> : `${current} / ${pages}`}</span>
        <Button variant="outline" size="icon" className="size-11 md:size-8 pointer-coarse:size-11" onClick={() => onPageChange(current + 1)} disabled={busy || current >= pages} aria-label="Próxima página">
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}

/** Fatia um array para a página atual. */
export function paginate<T>(items: T[], page: number, pageSize: number): T[] {
  const start = (Math.max(1, page) - 1) * pageSize;
  return items.slice(start, start + pageSize);
}
