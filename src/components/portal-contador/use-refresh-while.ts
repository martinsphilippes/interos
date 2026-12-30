"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

const EVERY_MS = 20_000;
/** Meia hora com a tela aberta. Quem voltar depois recarrega ao abrir. */
const TIMES = 90;

/** Lê a página de novo de tempos em tempos, enquanto falta chegar algo da Meta e a aba está à vista. */
export function useRefreshWhile(waiting: boolean): void {
  const router = useRouter();
  React.useEffect(() => {
    if (!waiting) return;
    let left = TIMES;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (left-- > 0) router.refresh();
      else clearInterval(timer);
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [waiting, router]);
}
