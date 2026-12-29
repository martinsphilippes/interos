/**
 * Uma tarefa por vez para cada chave, neste processo. Quem chega depois espera a vez, na ordem de chegada, sem ocupar nada
 * enquanto isso. Quem espera mais que `maxWaitMs` desiste com o erro de `onLate`, sem passar ninguém à frente.
 */
export function keyedQueue(maxWaitMs: number, onLate: () => Error): <T>(key: string, task: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<void>>();
  return async (key, task) => {
    const ahead = tails.get(key);
    let leave!: () => void;
    const mine = new Promise<void>((resolve) => (leave = resolve));
    // A vez seguinte vem depois de todos os da frente, mesmo que este desista antes deles.
    const tail = ahead ? ahead.then(() => mine) : mine;
    tails.set(key, tail);
    void tail.then(() => tails.get(key) === tail && tails.delete(key));
    try {
      if (ahead) await atMost(maxWaitMs, ahead, onLate);
      return await task();
    } finally {
      leave();
    }
  };
}

async function atMost(ms: number, turn: Promise<void>, onLate: () => Error): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(onLate()), ms)));
  try {
    await Promise.race([turn, late]);
  } finally {
    clearTimeout(timer);
  }
}
