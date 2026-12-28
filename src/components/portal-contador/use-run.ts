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
