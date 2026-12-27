"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/** Item "ativo" dentro de uma faixa: aba do Radix, link da rota atual, opção marcada (inclusive o SegmentedControl, com
 * role=radio + aria-checked) ou etiqueta com data-active. */
const ACTIVE_SELECTOR =
  '[data-state="active"], [aria-current="page"], [aria-current="true"], [aria-selected="true"], [aria-pressed="true"], [aria-checked="true"], [data-active="true"]';
const ACTIVE_ATTRIBUTES = ["data-state", "aria-current", "aria-selected", "aria-pressed", "aria-checked", "data-active"];

/**
 * Faixa que rola de lado (abas, etiquetas de filtro, tabelas):
 * - marca `data-fade-start` / `data-fade-end` quando há conteúdo escondido no começo/fim; o CSS global esmaece
 *   aquela borda, então quem usa vê que dá para rolar mesmo no iPad, onde a barra de rolagem fica escondida;
 * - com `revealActive`, rola até o item ativo ao montar e sempre que ele muda (a aba atual nunca fica fora da vista).
 * Os atributos são escritos direto no elemento (sem estado do React): rolar não re-renderiza a faixa.
 */
export function useScrollEdges<T extends HTMLElement>(ref: React.RefObject<T | null>, { revealActive = false }: { revealActive?: boolean } = {}) {
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const max = el.scrollWidth - el.clientWidth;
        el.toggleAttribute("data-fade-start", max > 1 && el.scrollLeft > 1);
        el.toggleAttribute("data-fade-end", max > 1 && el.scrollLeft < max - 1);
      });
    };
    const reveal = (smooth: boolean) => {
      const active = el.querySelector<HTMLElement>(ACTIVE_SELECTOR);
      if (!active || el.scrollWidth <= el.clientWidth) return;
      const box = el.getBoundingClientRect();
      const item = active.getBoundingClientRect();
      // A largura da borda esmaecida (2.5rem, em globals.css): com menos, o item ativo ficaria meio apagado.
      const margin = 40;
      let delta = 0;
      if (item.left < box.left + margin) delta = item.left - box.left - margin;
      else if (item.right > box.right - margin) delta = item.right - box.right + margin;
      if (delta === 0) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollTo({ left: el.scrollLeft + delta, behavior: smooth && !reduce ? "smooth" : "auto" });
    };

    if (revealActive) reveal(false);
    update();
    el.addEventListener("scroll", update, { passive: true });
    const resize = new ResizeObserver(update);
    resize.observe(el);
    for (const child of Array.from(el.children)) resize.observe(child);
    // Conteúdo que muda depois (abas que aparecem, linhas da tabela) e troca do item ativo.
    const mutations = new MutationObserver((records) => {
      update();
      if (revealActive && records.some((r) => r.type === "attributes")) reveal(true);
    });
    mutations.observe(el, { childList: true, subtree: true, attributes: revealActive, attributeFilter: revealActive ? ACTIVE_ATTRIBUTES : undefined });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", update);
      resize.disconnect();
      mutations.disconnect();
    };
  }, [ref, revealActive]);
}

function assignRef<T>(ref: React.Ref<T> | undefined, node: T | null) {
  if (typeof ref === "function") ref(node);
  else if (ref) (ref as React.RefObject<T | null>).current = node;
}

/** Junta a ref interna com a ref encaminhada pelo componente pai. */
export function useMergedRef<T>(a: React.Ref<T> | undefined, b: React.Ref<T> | undefined): React.RefCallback<T> {
  return React.useCallback(
    (node: T | null) => {
      assignRef(a, node);
      assignRef(b, node);
    },
    [a, b],
  );
}

/** Contêiner rolável de lado com as bordas esmaecidas (usado pela Table). */
export const ScrollArea = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>((props, forwarded) => {
  const inner = React.useRef<HTMLDivElement>(null);
  const ref = useMergedRef(inner, forwarded);
  useScrollEdges(inner);
  return <div ref={ref} {...props} />;
});
ScrollArea.displayName = "ScrollArea";

export interface ScrollRowProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Rola até o item ativo ao abrir e quando ele muda (padrão: sim). */
  revealActive?: boolean;
  /** Barra de rolagem: escondida (padrão; a borda esmaecida avisa) ou fina, para quem usa mouse sem trackpad. */
  scrollbar?: "none" | "thin";
}

/**
 * Faixa horizontal de etiquetas/atalhos que rola de lado com bordas esmaecidas quando há mais itens.
 * Use no lugar de `<div className="flex overflow-x-auto scrollbar-none">`.
 */
export const ScrollRow = React.forwardRef<HTMLDivElement, ScrollRowProps>(({ className, revealActive = true, scrollbar = "none", ...props }, forwarded) => {
  const inner = React.useRef<HTMLDivElement>(null);
  const ref = useMergedRef(inner, forwarded);
  useScrollEdges(inner, { revealActive });
  return <div ref={ref} className={cn("flex overflow-x-auto overscroll-x-contain", scrollbar === "thin" ? "scrollbar-thin" : "scrollbar-none", className)} {...props} />;
});
ScrollRow.displayName = "ScrollRow";
