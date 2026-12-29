"use client";

import * as React from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import type { ActionResult } from "@/domain/types";
import { isNewVersionError } from "@/lib/version";
import { CONNECTION_LOST } from "@/components/files/stored-file-transfer";
import { toast } from "@/components/ui/toast";

export type PortalAction<T = null> = (input: Record<string, unknown>) => Promise<ActionResult<T>>;

/**
 * Chama a ação do servidor. Se o pedido não chegou (a internet caiu no meio), devolve o aviso de conexão, em vez de a
 * tela inteira virar a de erro. Seguem o caminho deles: os desvios do próprio Next (redirecionamento para o login com a
 * sessão expirada) e a troca de versão com a tela aberta (a tela de erro avisa e recarrega sozinha, ver
 * src/lib/version.ts). Só a chamada fica aqui dentro: o que roda depois do sucesso não vira aviso.
 */
export async function callAction<T>(call: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await call();
  } catch (error) {
    unstable_rethrow(error);
    if (isNewVersionError(error)) throw error;
    return { ok: false, error: CONNECTION_LOST };
  }
}

/** Entrega à tela de erro, ou ao Next, o que `callAction` relança: eles só veem o que falha dentro de uma transição. */
export function useRaise(): (thrown: unknown) => void {
  const [, start] = React.useTransition();
  return (thrown) =>
    start(() => {
      throw thrown;
    });
}

/**
 * Executa uma ação do portal: sucesso avisa (sem texto, não), chama `done` (ou o `then` daquela execução) e recarrega os
 * dados da página. O erro fica em `error`, para um formulário mostrar; numa lista, onde ele poderia ficar fora da vista,
 * passe `fail` (`toast.error`). Uma tela que busca os próprios dados passa `reload`, no lugar de recarregar a página.
 */
export function useRun<T>(action: PortalAction<T> | undefined, done: (data: T) => void, fail?: (message: string) => void, reload?: () => Promise<void>) {
  const router = useRouter();
  const raise = useRaise();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [refreshing, start] = React.useTransition();
  const run = (payload: Record<string, unknown>, success: string | null | ((data: T) => string | null), then: (data: T) => void = done): void => {
    if (!action) return;
    const settle = (result: ActionResult<T>) => {
      if (!result.ok) return fail ? fail(result.error) : setError(result.error);
      const message = typeof success === "function" ? success(result.data) : success;
      if (message) toast.success(message);
      then(result.data);
      start(() => reload?.() ?? router.refresh());
    };
    setError(null);
    // Fora da transição: esperar a ação dentro dela seguraria também a troca de página.
    setBusy(true);
    callAction(() => action(payload))
      .then(settle)
      .catch(raise)
      .finally(() => setBusy(false));
  };
  return { error, setError, pending: busy || refreshing, run };
}

/** Ação que vai em partes: repete até o servidor terminar e soma as notas. O resto é o que a primeira parte respondeu. */
export const inTurns =
  <T extends { done: boolean; notes: number }>(action: PortalAction<T>): PortalAction<T> =>
  async (input) => {
    const first = await action(input);
    if (!first.ok) return first;
    const data = { ...first.data };
    while (!data.done) {
      const next = await action(input);
      if (!next.ok) return next;
      data.done = next.data.done;
      data.notes += next.data.notes;
    }
    return { ok: true, data };
  };
