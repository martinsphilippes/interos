"use client";

import * as React from "react";

type FocusHandler = (event: Event) => void;

/**
 * Ao fechar a janela ou a gaveta, o foco volta a quem o tinha quando ela abriu. O Radix só faz isso com o botão dentro do
 * `Trigger`: aberta por estado, o foco cairia no começo da página, e quem usa teclado ou leitor de tela perderia o lugar.
 */
export function useReturnFocus(onCloseAutoFocus?: FocusHandler): { openerRef: React.RefObject<Element | null>; returnFocus: FocusHandler } {
  const openerRef = React.useRef<Element | null>(null);
  const returnFocus: FocusHandler = (event) => {
    onCloseAutoFocus?.(event);
    const opener = openerRef.current;
    // No Safari, clicar num botão não dá foco a ele: sem ninguém para voltar, fica com o Radix.
    if (event.defaultPrevented || !(opener instanceof HTMLElement) || opener === document.body || !opener.isConnected) return;
    event.preventDefault();
    opener.focus({ preventScroll: true });
  };
  return { openerRef, returnFocus };
}

/** Aberta por um item de menu, quem fica para receber o foco é o botão do menu: o item some junto com ele. */
function openerOf(focused: Element | null): Element | null {
  const button = document.getElementById(focused?.closest("[role=menu]")?.getAttribute("aria-labelledby") ?? "");
  return button ? openerOf(button) : focused;
}

/** Vai dentro da janela e nasce com ela: anota quem tinha o foco. */
export function KeepOpener({ openerRef }: { openerRef: React.RefObject<Element | null> }) {
  // Antes dos outros efeitos: um campo com `autoFocus` toma o foco junto com eles, e aí o Radix nem avisa que abriu.
  React.useInsertionEffect(() => {
    openerRef.current = openerOf(document.activeElement);
  }, [openerRef]);
  return null;
}
