"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ScrollRow } from "@/components/ui/scroll-row";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

export interface LinkTab {
  key: string;
  label: string;
  href: string;
}

export interface LinkTabsProps {
  tabs: LinkTab[];
  /** Aba atual (lida da URL no servidor). */
  active: string;
  /** Rótulo acessível da navegação (ex.: "Seções"). */
  label: string;
  /** Muitas abas: quebram em mais de uma linha a partir do iPad em vez de rolar de lado. */
  wrap?: boolean;
  /** Conteúdo da aba atual, montado no servidor. Fica esmaecido enquanto a próxima aba carrega. */
  children: React.ReactNode;
}

/**
 * Abas que são links (?aba=), com cada seção montada no servidor. O toque marca a aba na hora e mostra "Carregando…"
 * sobre o conteúdo antigo (esmaecido) até a nova seção chegar; antes, a aba antiga continuava destacada e nada
 * indicava que o toque tinha funcionado. A faixa rola de lado com as bordas esmaecidas e mantém a aba marcada à vista.
 * Ctrl/⌘-clique e o botão do meio continuam abrindo a aba em outra janela.
 */
export function LinkTabs({ tabs, active, label, wrap = false, children }: LinkTabsProps) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  // Aba marcada na hora do toque; volta a seguir a URL quando a navegação termina (ou é cancelada).
  const [current, setCurrent] = React.useOptimistic(active);

  const go = (event: React.MouseEvent<HTMLAnchorElement>, tab: LinkTab) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (tab.key === current) return;
    startTransition(() => {
      setCurrent(tab.key);
      router.push(tab.href, { scroll: false });
    });
  };

  return (
    <>
      <nav aria-label={label} className="mb-5">
        <ScrollRow className={cn("gap-1 border-b border-border", wrap && "md:flex-wrap md:overflow-visible")}>
          {tabs.map((t) => {
            const selected = t.key === current;
            return (
              <Link
                key={t.key}
                href={t.href}
                scroll={false}
                onClick={(e) => go(e, t)}
                aria-current={selected ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors",
                  selected ? "border-brand text-brand-fg" : "border-transparent text-muted hover:text-foreground",
                  selected && pending && "animate-pulse",
                )}
              >
                {t.label}
              </Link>
            );
          })}
        </ScrollRow>
      </nav>
      <div className="relative" aria-busy={pending || undefined}>
        {pending ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center">
            <Spinner size="sm" label="Carregando…" className="rounded-full border border-border bg-surface px-3 py-1.5 text-foreground shadow-pop" />
          </div>
        ) : null}
        <div className={cn("transition-opacity", pending && "pointer-events-none opacity-50")}>{children}</div>
      </div>
    </>
  );
}
