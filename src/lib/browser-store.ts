"use client";

import * as React from "react";

/**
 * Texto guardado no navegador e lido como store externa (sem setState em effect): todas as partes da página que usam o
 * mesmo store mudam juntas. "session" vale para a aba; "local", para o navegador, inclusive outras abas. Sem
 * armazenamento (navegação privada), o valor dura até recarregar a página.
 */
export interface BrowserStore {
  subscribe: (listener: () => void) => () => void;
  read: () => string;
  write: (value: string) => void;
}

export function createBrowserStore(key: string, area: "session" | "local"): BrowserStore {
  const listeners = new Set<() => void>();
  const storage = () => (area === "session" ? window.sessionStorage : window.localStorage);
  let memory: string | null = null;
  const onStorage = (e: StorageEvent) => {
    if (e.key !== key || area !== "local") return;
    memory = null;
    listeners.forEach((listener) => listener());
  };
  return {
    subscribe: (listener) => {
      if (listeners.size === 0) window.addEventListener("storage", onStorage);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) window.removeEventListener("storage", onStorage);
      };
    },
    read: () => {
      if (memory === null) {
        try {
          memory = storage().getItem(key) ?? "";
        } catch {
          memory = "";
        }
      }
      return memory;
    },
    write: (value) => {
      memory = value;
      try {
        storage().setItem(key, value);
      } catch {
        /* sem armazenamento: fica só na memória da página */
      }
      listeners.forEach((listener) => listener());
    },
  };
}

const EMPTY = () => "";

export function useBrowserStore(store: BrowserStore): string {
  return React.useSyncExternalStore(store.subscribe, store.read, EMPTY);
}
