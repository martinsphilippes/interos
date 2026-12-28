/** Percurso das varreduras do portal pelos escritórios: em paralelo, até o prazo, sem que a falha de um pare os outros. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PartnerOffice } from "@/domain/partners/types";
import { eachOffice } from "@/server/partners/each-office";

const offices = Array.from({ length: 10 }, (_, i) => ({ id: `o${i}` })) as PartnerOffice[];
const DAY = 86_400_000;
const at = (day: number) => new Date(day * DAY);
afterEach(() => void vi.restoreAllMocks());

describe("eachOffice", () => {
  it("passa uma vez por cada um, três ao mesmo tempo, começando por um diferente a cada dia", async () => {
    let running = 0;
    let most = 0;
    const seen: string[] = [];
    const run = async (o: PartnerOffice) => {
      most = Math.max(most, ++running);
      seen.push(o.id);
      await new Promise((resolve) => setTimeout(resolve, 2));
      running--;
      return o.id !== "o4";
    };
    // o4 não tinha o que fazer: não conta.
    expect(await eachOffice("teste", offices, at(20_003), undefined, run)).toEqual({ offices: 9, failed: 0, pending: 0 });
    expect(most).toBe(3);
    expect(seen.slice(0, 3)).toEqual(["o3", "o4", "o5"]);
    expect([...seen].sort()).toEqual(offices.map((o) => o.id));
  });

  it("a falha de um não para os outros e o prazo deixa o resto para a próxima rodada", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fail = async (o: PartnerOffice) => {
      if (o.id === "o1") throw new Error("banco fora");
    };
    expect(await eachOffice("teste", offices, at(0), undefined, fail)).toEqual({ offices: 9, failed: 1, pending: 0 });
    expect(await eachOffice("teste", offices, at(0), Date.now() - 1, fail)).toEqual({ offices: 0, failed: 0, pending: 10 });
    expect(await eachOffice("teste", [], at(0), undefined, fail)).toEqual({ offices: 0, failed: 0, pending: 0 });
  });
});
