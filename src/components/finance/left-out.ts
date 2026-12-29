"use client";

import * as React from "react";

/**
 * Cobranças que a pessoa tirou das rodadas de «Emitir no banco»: desmarcou depois do botão rápido, e as próximas rodadas
 * não as marcam de novo. É só da aba (sessionStorage): sobrevive ao recarregar, não muda a cobrança e ninguém mais vê.
 */
export interface LeftOut {
  has: (id: string) => boolean;
  add: (id: string) => void;
  remove: (ids: readonly string[]) => void;
}

const KEY = "interos.cobrancas.fora-das-rodadas";
const listeners = new Set<() => void>();
/** Vale mesmo sem armazenamento (navegação privada): aí a lista dura até recarregar. */
let memory: string | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function read(): string {
  if (memory === null) {
    try {
      memory = window.sessionStorage.getItem(KEY) ?? "";
    } catch {
      memory = "";
    }
  }
  return memory;
}

function write(ids: ReadonlySet<string>) {
  memory = Array.from(ids).join(",");
  try {
    window.sessionStorage.setItem(KEY, memory);
  } catch {
    /* sem armazenamento: fica só na memória da página */
  }
  listeners.forEach((listener) => listener());
}

const parse = (value: string): Set<string> => new Set(value ? value.split(",") : []);

export function useLeftOut(): LeftOut {
  const value = React.useSyncExternalStore(subscribe, read, () => "");
  const ids = React.useMemo(() => parse(value), [value]);
  return {
    has: (id) => ids.has(id),
    add: (id) => write(parse(read()).add(id)),
    remove: (gone) => {
      const next = parse(read());
      if (gone.filter((id) => next.delete(id)).length > 0) write(next);
    },
  };
}
