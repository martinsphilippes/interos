/**
 * Lista de clientes (src/server/clients/queries.ts → listClients): uma página de 50 por vez; filtros, busca e ordem valem
 * para a base inteira, e os indicadores do topo não mudam com eles.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { store } from "../stubs/memory-db";

vi.mock("@/server/db", async () => (await import("../stubs/memory-db")).memoryDb);

const { listClients, parseClientFilters } = await import("@/server/clients/queries");

const three = (n: number) => String(n).padStart(3, "0");

beforeEach(() => {
  store.data = new Map<string, Record<string, unknown>[]>([
    [
      "clients",
      Array.from({ length: 120 }, (_, i) => ({
        id: `cli${three(i + 1)}`,
        tradeName: `Cliente ${three(i + 1)}`,
        legalName: `Empresa ${three(i + 1)} LTDA`,
        status: i < 110 ? "ativo" : "cancelado",
        mrr: i,
        address: { city: i % 2 ? "Crato" : "Juazeiro do Norte" },
      })),
    ],
    ["contacts", [{ id: "ct1", clientId: "cli077", name: "Conceição Lima" }]],
  ]);
});

const load = (params: Record<string, string> = {}) => listClients(parseClientFilters(params));

describe("lista de clientes por página", () => {
  it("manda 50 clientes por vez, com o total e os indicadores da base inteira", async () => {
    const first = await load();
    expect(first).toMatchObject({ total: 120, page: 1, pageSize: 50, stats: { total: 120, active: 110 } });
    expect(first.rows.map((c) => c.id)).toEqual(Array.from({ length: 50 }, (_, i) => `cli${three(i + 1)}`));
    const last = await load({ pagina: "3" });
    expect(last.rows.map((c) => c.id)).toEqual(Array.from({ length: 20 }, (_, i) => `cli${three(i + 101)}`));
    expect(last.stats).toEqual(first.stats);
  });

  it("filtro, busca e ordem valem para a base toda, não só para a página aberta", async () => {
    expect((await load({ ordenar: "mrr" })).rows[0].id).toBe("cli120");
    expect(await load({ status: "cancelado", pagina: "3" })).toMatchObject({ total: 10, page: 1, stats: { total: 120 } });
    expect((await load({ q: "conceicao" })).rows.map((c) => c.id)).toEqual(["cli077"]);
    const crato = await load({ cidade: "crato", pagina: "2" });
    expect(crato).toMatchObject({ total: 60, page: 2 });
    expect(crato.rows).toHaveLength(10);
  });
});
