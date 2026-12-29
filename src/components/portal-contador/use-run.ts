"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/domain/types";
import { toast } from "@/components/ui/toast";

export type PortalAction<T = null> = (input: Record<string, unknown>) => Promise<ActionResult<T>>;

/**
 * Executa uma ação do portal: sucesso avisa (sem texto, não), chama `done` (ou o `then` daquela execução) e recarrega os
 * dados da página. O erro fica em `error`, para um formulário mostrar; numa lista, onde ele poderia ficar fora da vista,
 * passe `fail` (`toast.error`).
 */
export function useRun<T>(action: PortalAction<T> | undefined, done: (data: T) => void, fail?: (message: string) => void) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const run = (payload: Record<string, unknown>, success: string | null | ((data: T) => string | null), then: (data: T) => void = done) => {
    if (!action) return;
    setError(null);
    start(async () => {
      const result = await action(payload);
      if (!result.ok) return fail ? fail(result.error) : setError(result.error);
      const message = typeof success === "function" ? success(result.data) : success;
      if (message) toast.success(message);
      then(result.data);
      router.refresh();
    });
  };
  return { error, setError, pending, run };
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
