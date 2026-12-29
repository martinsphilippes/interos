/**
 * Aviso "Sem preço" da tela de Produtos no banco (npm run test:db): a leitura marca o produto e mostra o que os clientes
 * pagam só para quem pode editar; a gravação muda só adesão e mensalidade, com o antes e o depois na auditoria, e tira o
 * produto do aviso; com um produto inexistente na lista, nada é gravado.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { create, getById, list, remove } from "@/server/db";
import { COLLECTIONS, type ClientProduct, type DomainEvent, type Product } from "@/domain/types";
import { listProductsForAdmin } from "@/server/admin/queries";
import { setCatalogProductPrices } from "@/server/admin/product-service";

const RUN = `preco${Date.now().toString(36)}`;
const actor = { id: `${RUN}_ana`, name: "Ana Preços", departmentId: "administrativo" as const };
const A = `${RUN}_a`;
const B = `${RUN}_b`;
const links = [`${RUN}_l1`, `${RUN}_l2`];

const product = (name: string): Parameters<typeof create<Product>>[1] => ({
  code: `${RUN}-${name}`.toUpperCase(),
  name: `Produto ${name} ${RUN}`,
  category: "erp",
  billingType: "recorrente",
  setupPrice: 0,
  monthlyPrice: 0,
  hardwarePrice: 0,
  commission: { setupPct: 25, recurringPct: 100, hardwarePct: 2.5, recurringReleaseInstallment: 3 },
  fiscal: { nature: "software" },
  active: true,
  order: 900,
});
const rowOf = async (id: string, options?: { paidToday?: boolean }) => (await listProductsForAdmin(options)).products.find((p) => p.id === id)!;
const updatesOf = async (id: string) => (await list<DomainEvent>(COLLECTIONS.events, { where: [["entityId", "==", id]] })).filter((e) => e.type === "product.updated");

beforeAll(async () => {
  await create<Product>(COLLECTIONS.products, product("a"), A);
  await create<Product>(COLLECTIONS.products, product("b"), B);
  for (const [i, monthlyValue] of [65, 80].entries())
    await create<ClientProduct>(COLLECTIONS.clientProducts, { clientId: `${RUN}_c${i}`, productId: A, productName: "Produto a", quantity: 1, setupValue: 0, monthlyValue, hardwareValue: 0, status: "ativo" }, links[i]);
});

afterAll(async () => {
  for (const id of [A, B]) {
    for (const e of await list<DomainEvent>(COLLECTIONS.events, { where: [["entityId", "==", id]] })) await remove(COLLECTIONS.events, e.id);
    await remove(COLLECTIONS.products, id);
  }
  for (const id of links) await remove(COLLECTIONS.clientProducts, id);
});

describe("produtos sem preço", () => {
  it("marca o produto e só mostra o que os clientes pagam para quem pode editar", async () => {
    expect(await rowOf(A, { paidToday: true })).toMatchObject({ missingPrice: true, paidToday: { clients: 2, min: 65, max: 80 } });
    expect((await rowOf(B, { paidToday: true })).paidToday).toBeUndefined();
    expect((await rowOf(A)).paidToday).toBeUndefined();
  });

  it("com um produto inexistente na lista, nada é gravado", async () => {
    await expect(setCatalogProductPrices([{ id: A, setupPrice: 0, monthlyPrice: 90 }, { id: `${RUN}_x`, setupPrice: 0, monthlyPrice: 10 }], actor)).rejects.toThrow("Produto não encontrado");
    expect((await getById<Product>(COLLECTIONS.products, A))?.monthlyPrice).toBe(0);
    expect(await updatesOf(A)).toHaveLength(0);
  });

  it("grava só os preços, registra o antes e o depois e tira o produto do aviso", async () => {
    await setCatalogProductPrices([{ id: A, setupPrice: 30, monthlyPrice: 79.9 }], actor);
    const after = await rowOf(A, { paidToday: true });
    expect(after).toMatchObject({ missingPrice: false, setupPrice: 30, monthlyPrice: 79.9, hardwarePrice: 0, order: 900, fiscal: { nature: "software" }, commission: { setupPct: 25 } });
    expect(after.paidToday).toBeUndefined();
    const [event] = await updatesOf(A);
    expect(event.actorName).toBe("Ana Preços");
    expect(event.payload?.changes).toEqual({ setupPrice: { from: 0, to: 30 }, monthlyPrice: { from: 0, to: 79.9 } });
    expect((await rowOf(B)).missingPrice).toBe(true);
  });
});
