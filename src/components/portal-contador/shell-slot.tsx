"use client";

/**
 * Lugar na casca do portal para o que precisa continuar na tela quando a página muda: a importação do XMLInter não some com
 * o Voltar do navegador. Quem mostra é a página, que já carregou o código; a casca só guarda.
 */
import * as React from "react";
import { createStore } from "@/lib/store";

const slot = createStore<React.ReactNode>(null);

export const showInShell = slot.set;

export const ShellSlot = (): React.ReactNode => React.useSyncExternalStore(slot.subscribe, slot.get, () => null);
