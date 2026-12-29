"use client";

import * as React from "react";
import { createBrowserStore, useBrowserStore } from "@/lib/browser-store";

/**
 * Cobranças que a pessoa desmarcou para ficarem de fora de um trabalho em lote: as próximas rodadas não as incluem de
 * novo. É só da aba (sessionStorage): sobrevive ao recarregar, não muda a cobrança e ninguém mais vê.
 */
export interface LeftOut {
  has: (id: string) => boolean;
  add: (ids: readonly string[]) => void;
  remove: (ids: readonly string[]) => void;
}

const STORES = {
  /** «Emitir no banco»: desmarcadas depois do botão rápido. */
  emissao: createBrowserStore("interos.cobrancas.fora-das-rodadas", "session"),
  /** «Enviar boletos»: desmarcadas da lista. */
  envio: createBrowserStore("interos.cobrancas.fora-do-envio", "session"),
};

const parse = (value: string): Set<string> => new Set(value ? value.split(",") : []);

export function useLeftOut(work: keyof typeof STORES): LeftOut {
  const store = STORES[work];
  const value = useBrowserStore(store);
  return React.useMemo(() => {
    const ids = parse(value);
    /** Relê antes de gravar: dois toques seguidos não se atropelam. */
    const change = (list: readonly string[], apply: (set: Set<string>, id: string) => void) => {
      const next = parse(store.read());
      list.forEach((id) => apply(next, id));
      store.write([...next].join(","));
    };
    return {
      has: (id) => ids.has(id),
      add: (list) => change(list, (set, id) => set.add(id)),
      remove: (list) => change(list, (set, id) => set.delete(id)),
    };
  }, [store, value]);
}
