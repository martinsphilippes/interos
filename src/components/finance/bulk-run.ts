/**
 * Execução de uma ação em lote pela tela: um item por vez, na ordem, com o resultado de cada um. Sem React nem servidor
 * (testável). Para sozinha quando seguir pode repetir um erro: desfecho incerto (`stop`), falha de conexão ou recusas
 * seguidas do banco.
 */
export type BulkTone = "ok" | "atencao" | "erro";

export interface BulkResult {
  id: string;
  tone: BulkTone;
  message: string;
  /** O banco recusou. */
  refused?: boolean;
  /** Registrado (ou talvez), mas ainda não dá para usar o boleto: falta conferir. */
  unready?: boolean;
  /** Não seguir com o lote, e por quê. */
  stop?: string;
}

/** Recusas seguidas que param o lote (costuma ser a configuração, não o cliente). */
export const MAX_REFUSALS_IN_A_ROW = 3;

export async function runBulk(
  ids: readonly string[],
  one: (id: string) => Promise<Omit<BulkResult, "id">>,
  hooks: { stopped?: () => boolean; onResult?: (r: BulkResult) => void } = {},
): Promise<{ results: BulkResult[]; note: string | null }> {
  const results: BulkResult[] = [];
  let refusals = 0;
  for (const [i, id] of ids.entries()) {
    if (hooks.stopped?.()) return { results, note: "Você parou o lote: as que faltavam ficaram como estavam." };
    let r: BulkResult;
    try {
      r = { ...(await one(id)), id };
    } catch {
      r = { id, tone: "atencao", message: "Sem resposta do INTEROS: não dá para saber se foi feita", stop: "O lote parou: a conexão caiu. Recarregue a tela e veja como ficou o último item antes de continuar." };
    }
    results.push(r);
    hooks.onResult?.(r);
    if (r.stop) return { results, note: r.stop };
    refusals = r.refused ? refusals + 1 : 0;
    if (refusals >= MAX_REFUSALS_IN_A_ROW && i < ids.length - 1) return { results, note: `O lote parou: ${MAX_REFUSALS_IN_A_ROW} seguidas não foram feitas. Veja o motivo antes de tentar as outras.` };
  }
  return { results, note: null };
}
