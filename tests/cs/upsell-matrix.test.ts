/**
 * Matriz de upsell (src/server/cs/queries.ts → getUpsellMatrix): o servidor manda uma página de clientes por vez, com
 * busca e filtro de produto; o indicador de combinações disponíveis continua contando a carteira e o catálogo inteiros.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asCurrentUser, ALL_USERS, SEED_USERS } from "../permissions/fixtures";

const store = vi.hoisted(() => ({ data: new Map<string, Record<string, unknown>[]>() }));

vi.mock("@/server/db", () => {
  const rows = (name: string) => store.data.get(name) ?? [];
  const fail = async () => {
    throw new Error("escrita não esperada");
  };
  return {
    ORG_ID: "intercert",
    nowIso: () => "2026-12-29T12:00:00.000Z",
    list: async (name: string) => rows(name),
    getById: async (name: string, id: string) => rows(name).find((r) => r.id === id) ?? null,
    getManyByIds: async (name: string, ids: string[]) => new Map(rows(name).filter((r) => ids.includes(r.id as string)).map((r) => [r.id as string, r])),
    create: fail,
    update: fail,
    remove: fail,
    batchSet: fail,
    col: () => ({}),
    newId: () => "novo",
    stripUndefined: <T>(v: T) => v,
    counterId: () => "c",
    clearCollection: fail,
  };
});

const { getUpsellMatrix } = await import("@/server/cs/queries");

const user = asCurrentUser(SEED_USERS.find((u) => u.role === "admin")!);
const two = (n: number) => String(n).padStart(2, "0");
const product = (id: string, monthlyPrice: number, order: number) => ({ id, name: `Produto ${id}`, active: true, billingType: "recorrente", setupPrice: 0, monthlyPrice, hardwarePrice: 0, order });

beforeEach(() => {
  store.data = new Map<string, Record<string, unknown>[]>([
    ["users", ALL_USERS as unknown as Record<string, unknown>[]],
    ["products", [product("a", 100, 1), product("b", 0, 2), { ...product("c", 10, 3), active: false }]],
    ["clients", Array.from({ length: 60 }, (_, i) => ({ id: `cli${two(i + 1)}`, tradeName: i === 41 ? "Pão de Açúcar 42" : `Cliente ${two(i + 1)}`, legalName: `Empresa ${two(i + 1)} LTDA`, status: "ativo", mrr: 0 }))],
    ["client_products", [
      { id: "l1", clientId: "cli01", productId: "a", productName: "Produto a", quantity: 1, setupValue: 0, monthlyValue: 90, hardwareValue: 0, status: "ativo" },
      { id: "l2", clientId: "cli02", productId: "a", productName: "Produto a", quantity: 1, setupValue: 0, monthlyValue: 90, hardwareValue: 0, status: "cancelado" },
    ]],
  ]);
});

const load = (params: Record<string, string> = {}) => getUpsellMatrix(user, { responsavel: "todos", ...params });

describe("matriz de upsell por página", () => {
  it("manda 25 clientes por vez, em ordem de nome, com o total da carteira", async () => {
    const first = await load();
    expect(first).toMatchObject({ clients: 60, total: 60, page: 1, pageSize: 25 });
    expect(first.rows.map((r) => r.clientId).slice(0, 2)).toEqual(["cli01", "cli02"]);
    expect(first.rows).toHaveLength(25);
    expect((await load({ pagina: "2" })).rows[0].clientId).toBe("cli26");
    const last = await load({ pagina: "3" });
    expect(last.rows).toHaveLength(10);
    expect(last.rows.at(-1)?.tradeName).toBe("Pão de Açúcar 42");
  });

  it("página fora do intervalo ou inválida cai na mais próxima", async () => {
    expect((await load({ pagina: "99" })).page).toBe(3);
    for (const pagina of ["0", "-2", "x", "1.9"]) expect((await load({ pagina })).page, pagina).toBe(1);
  });

  it("células: contratado, cancelado volta a disponível; produto inativo fica fora", async () => {
    const { rows, products } = await load();
    expect(products.map((p) => [p.id, p.missingPrice])).toEqual([["a", false], ["b", true]]);
    expect(rows[0].cells).toEqual({ a: "contratado", b: "disponivel" });
    expect(rows[1].cells).toEqual({ a: "disponivel", b: "disponivel" });
  });

  it("busca sem acento e filtro de produto mudam a matriz, não o indicador", async () => {
    const all = await load();
    expect(all.totals.available).toBe(60 * 2 - 1);
    const found = await load({ q: "pao de acucar", produto: "b", pagina: "2" });
    expect(found).toMatchObject({ total: 1, page: 1, clients: 60, filters: { q: "pao de acucar", productId: "b" } });
    expect(found.rows.map((r) => r.cells)).toEqual([{ b: "disponivel" }]);
    expect(found.products.map((p) => p.id)).toEqual(["b"]);
    expect(found.catalog.map((p) => p.id)).toEqual(["a", "b"]);
    expect(found.totals.available).toBe(all.totals.available);
    expect((await load({ produto: "naoexiste" })).products).toHaveLength(2);
    expect((await load({ q: "ninguem" })).rows).toEqual([]);
  });
});
