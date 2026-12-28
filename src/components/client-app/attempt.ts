import * as React from "react";
import type { ActionResult } from "@/domain/types";

/** Chama a ação e devolve o erro para a tela, também quando a internet cai no meio. */
export const attempt = <T>(call: Promise<ActionResult<T>>): Promise<ActionResult<T>> => call.catch(() => ({ ok: false as const, error: "Sem conexão. Verifique a internet e tente de novo." }));

/**
 * Número do envio: o mesmo enquanto o conteúdo não muda. Se a resposta se perde na rede, tocar em enviar de novo não
 * manda duas vezes. Depois de dar certo, `sent` libera mandar o mesmo texto outra vez.
 */
export function useSendId(): { idFor: (content: unknown) => string; sent: () => void } {
  const last = React.useRef<{ content: string; id: string } | null>(null);
  return {
    idFor: (content) => {
      const text = JSON.stringify(content);
      if (last.current?.content !== text) last.current = { content: text, id: Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("") };
      return last.current.id;
    },
    sent: () => {
      last.current = null;
    },
  };
}
