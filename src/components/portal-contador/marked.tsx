"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

/** Caixas de uma lista: só vale o que ainda está na tela. */
export function useMarked<T extends { id: string }>(rows: readonly T[]) {
  const [marked, setMarked] = React.useState<ReadonlySet<string>>(new Set());
  const selected = rows.filter((r) => marked.has(r.id));
  return {
    selected,
    has: (id: string) => marked.has(id),
    clear: () => setMarked(new Set()),
    all: (on: boolean) => setMarked(on ? new Set(rows.map((r) => r.id)) : new Set()),
    toggle: (id: string, on: boolean) =>
      setMarked((m) => {
        const next = new Set(m);
        next[on ? "add" : "delete"](id);
        return next;
      }),
  };
}
export type Marked = Omit<ReturnType<typeof useMarked>, "selected"> & { selected: readonly { id: string }[] };

export function MarkAll({ marked, total, label = `Marcar os ${total} desta página` }: { marked: Marked; total: number; label?: string }) {
  if (total < 2) return null;
  const n = marked.selected.length;
  return (
    <div className="mb-2 px-3">
      <Checkbox checked={n === 0 ? false : n === total ? true : "indeterminate"} onCheckedChange={(on) => marked.all(on === true)} label={label} />
    </div>
  );
}

/** O que fazer com os marcados, sempre à vista enquanto a lista rola. */
export function BulkBar({ label, count, onClear, children }: { label: string; count: number; onClear: () => void; children: React.ReactNode }) {
  if (!count) return null;
  return (
    <div role="region" aria-label={label} className="sticky bottom-3 z-20 mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border-strong bg-card-elevated p-3 shadow-drawer">
      <span className="mr-auto text-sm font-medium text-foreground">{count === 1 ? "1 marcado" : `${count} marcados`}</span>
      {children}
      <Button size="sm" variant="ghost" onClick={onClear}>
        Limpar
      </Button>
    </div>
  );
}
