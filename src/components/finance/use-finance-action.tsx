"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/domain/types";
import { toast } from "@/components/ui/toast";

/** Tom do aviso de uma action que deu certo: nem todo desfecho é "sucesso" (ex.: o banco ainda não mostra o pagamento). */
export type ActionTone = "success" | "info" | "warning";

/**
 * Executa uma Server Action do Financeiro com useTransition: toast de erro/sucesso e router.refresh()
 * no sucesso. `run` devolve true quando a action deu certo (útil para fechar diálogos). `tone` escolhe o tom do aviso
 * pelo resultado (padrão: sucesso).
 */
export function useFinanceAction() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  const run = React.useCallback(
    <T,>(action: () => Promise<ActionResult<T>>, success: string | ((data: T) => string), after?: (data: T) => void, tone?: (data: T) => ActionTone): Promise<boolean> =>
      new Promise((resolve) => {
        startTransition(async () => {
          const result = await action();
          if (!result.ok) {
            toast.error(result.error);
            resolve(false);
            return;
          }
          toast[tone?.(result.data) ?? "success"](typeof success === "function" ? success(result.data) : success);
          after?.(result.data);
          router.refresh();
          resolve(true);
        });
      }),
    [router],
  );

  return { pending, run };
}
