/**
 * Trabalho em paralelo com limite (src/lib/pool.ts): limite respeitado, prazo conferido antes de cada item e grupos em
 * série.
 */
import { describe, expect, it } from "vitest";
import { inPool, inPoolBy } from "@/lib/pool";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));

describe("inPool", () => {
  it("todos os itens, na ordem, com no máximo `size` ao mesmo tempo", async () => {
    let running = 0;
    let peak = 0;
    const started: number[] = [];
    const left = await inPool([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      started.push(n);
      running += 1;
      peak = Math.max(peak, running);
      await tick();
      running -= 1;
    });
    expect(left).toBe(0);
    expect(started).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(peak).toBe(3);
  });

  it("para de começar quando `canStart` diz não e devolve quantos ficaram; o que começou termina", async () => {
    const finished: number[] = [];
    let allowed = 3;
    const left = await inPool(
      [1, 2, 3, 4, 5],
      2,
      async (n) => {
        await tick();
        finished.push(n);
      },
      () => allowed-- > 0,
    );
    expect(left).toBe(2);
    expect(finished.sort()).toEqual([1, 2, 3]);
    expect(await inPool([1, 2], 2, async () => undefined, () => false)).toBe(2);
    expect(await inPool([], 4, async () => undefined)).toBe(0);
  });
});

describe("inPoolBy", () => {
  it("itens do mesmo grupo nunca ao mesmo tempo, e na ordem", async () => {
    const running = new Set<string>();
    const order: string[] = [];
    const left = await inPoolBy(
      ["a1", "b1", "a2", "c1", "a3", "b2"],
      4,
      (item) => item[0],
      async (item) => {
        expect(running.has(item[0])).toBe(false);
        running.add(item[0]);
        order.push(item);
        await tick();
        running.delete(item[0]);
      },
    );
    expect(left).toBe(0);
    expect(order.filter((i) => i.startsWith("a"))).toEqual(["a1", "a2", "a3"]);
    expect(order).toHaveLength(6);
  });

  it("o prazo também vale dentro do grupo: o resto do grupo fica para depois", async () => {
    const done: string[] = [];
    let allowed = 3; // uma conferência para o grupo e uma para cada item
    const left = await inPoolBy(["a1", "a2", "a3", "a4"], 4, () => "a", async (item) => void done.push(item), () => allowed-- > 0);
    expect(done).toEqual(["a1", "a2"]);
    expect(left).toBe(2);
  });
});
