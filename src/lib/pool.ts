/**
 * Trabalho em paralelo com limite, para as varreduras que tratam centenas de itens (consultas ao banco, baixas, eventos):
 * o prazo da rodada é conferido antes de começar cada item (`canStart`) e o que já começou termina. `fn` trata os
 * próprios erros: um erro que escapa interrompe a rodada inteira.
 */

/** Roda `fn` em até `size` itens ao mesmo tempo, na ordem, enquanto `canStart()`; devolve quantos não começaram. */
export async function inPool<T>(items: readonly T[], size: number, fn: (item: T) => Promise<void>, canStart: () => boolean = () => true): Promise<number> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && canStart()) {
      const item = items[next++];
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return items.length - next;
}

/**
 * Como `inPool`, com os itens do mesmo grupo sempre um depois do outro (ex.: cobranças do mesmo cliente, cujos eventos
 * mexem no mesmo cadastro). Os grupos começam na ordem do primeiro item de cada um.
 */
export async function inPoolBy<T>(items: readonly T[], size: number, groupOf: (item: T) => string, fn: (item: T) => Promise<void>, canStart: () => boolean = () => true): Promise<number> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = groupOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  let started = 0;
  await inPool(
    [...groups.values()],
    size,
    async (group) => {
      for (const item of group) {
        if (!canStart()) return;
        started += 1;
        await fn(item);
      }
    },
    canStart,
  );
  return items.length - started;
}
