"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/domain/types";
import { toast } from "@/components/ui/toast";

export type PortalAction<T = null> = (input: Record<string, unknown>) => Promise<ActionResult<T>>;

/**
 * Executa uma ação do portal: erro fica na tela; sucesso avisa, chama `done` (ou o `then` daquela execução) e recarrega
 * os dados da página.
 */
export function useRun<T>(action: PortalAction<T> | undefined, done: (data: T) => void) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const run = (payload: Record<string, unknown>, success: string | ((data: T) => string), then: (data: T) => void = done) => {
    if (!action) return;
    setError(null);
    start(async () => {
      const result = await action(payload);
      if (!result.ok) return setError(result.error);
      toast.success(typeof success === "string" ? success : success(result.data));
      then(result.data);
      router.refresh();
    });
  };
  return { error, setError, pending, run };
}
