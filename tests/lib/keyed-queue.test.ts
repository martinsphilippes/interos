/** Fila por chave (src/lib/keyed-queue.ts): uma tarefa por vez, na ordem, e quem desiste não atrapalha os outros. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { keyedQueue } from "../../src/lib/keyed-queue";

afterEach(() => void vi.useRealTimers());

/** Tarefa que só acaba quando o teste manda. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}
/** Deixa as promessas prontas andarem. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe("fila por chave", () => {
  it("roda uma por vez, na ordem de chegada, e devolve o resultado de cada uma", async () => {
    const inLine = keyedQueue(1_000, () => new Error("demorou"));
    let running = 0;
    let most = 0;
    const order: number[] = [];
    const results = await Promise.all(
      [5, 1, 3, 0].map((ms, i) =>
        inLine("a", async () => {
          most = Math.max(most, ++running);
          order.push(i);
          await new Promise((resolve) => setTimeout(resolve, ms));
          running--;
          return i * 10;
        }),
      ),
    );
    expect([most, order, results]).toEqual([1, [0, 1, 2, 3], [0, 10, 20, 30]]);
  });

  it("chaves diferentes não esperam uma pela outra", async () => {
    const inLine = keyedQueue(1_000, () => new Error("demorou"));
    const first = gate();
    const slow = inLine("a", () => first.opened);
    expect(await inLine("b", async () => "b")).toBe("b");
    first.open();
    await slow;
  });

  it("a tarefa que falha passa a vez, com o próprio erro", async () => {
    const inLine = keyedQueue(1_000, () => new Error("demorou"));
    const failing = inLine("a", async () => {
      throw new Error("caiu");
    });
    const next = inLine("a", async () => "feita");
    await expect(failing).rejects.toThrow("caiu");
    expect(await next).toBe("feita");
  });

  it("quem espera demais desiste; quem está atrás continua esperando a tarefa da frente", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const inLine = keyedQueue(1_000, () => new Error("demorou"));
    const first = gate();
    const log: string[] = [];
    const running = inLine("a", async () => {
      await first.opened;
      log.push("primeira");
    });
    const quitting = inLine("a", async () => void log.push("desistiu")).catch((error: Error) => error.message);
    vi.advanceTimersByTime(600);
    const waiting = inLine("a", async () => void log.push("terceira"));
    vi.advanceTimersByTime(500);
    expect(await quitting).toBe("demorou");
    await settle();
    expect(log).toEqual([]);
    first.open();
    await Promise.all([running, waiting]);
    expect(log).toEqual(["primeira", "terceira"]);
    // Acabada a fila, quem chega entra direto.
    expect(vi.getTimerCount()).toBe(0);
    expect(await inLine("a", async () => "livre")).toBe("livre");
    expect(vi.getTimerCount()).toBe(0);
  });
});
