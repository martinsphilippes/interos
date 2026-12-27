import type { ActionResult } from "@/domain/types";

/** Chama a ação e devolve o erro para a tela, também quando a internet cai no meio. */
export const attempt = <T>(call: Promise<ActionResult<T>>): Promise<ActionResult<T>> => call.catch(() => ({ ok: false as const, error: "Sem conexão. Verifique a internet e tente de novo." }));
