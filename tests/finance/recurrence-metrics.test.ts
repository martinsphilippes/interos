/**
 * Recorrência: o ponto do mês corrente no histórico (e o "Crescimento no mês") usa a mesma regra da "Receita mensal" de
 * hoje — contratos liberados com a vigência em curso. Antes era a receita reconstruída para "agora", que ainda contava o
 * contrato já cancelado com a data do cancelamento no futuro, e o gráfico e o crescimento não batiam com o cartão.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { COLLECTIONS } from "@/domain/types";

const store = vi.hoisted(() => ({ data: new Map<string, Record<string, unknown>[]>() }));

vi.mock("@/server/db", () => {
  type Row = Record<string, unknown>;
  const rows = (name: string): Row[] => store.data.get(name) ?? [];
  const list = async (name: string) => rows(name);
  const getById = async (name: string, id: string) => rows(name).find((r) => r.id === id) ?? null;
  const getManyByIds = async (name: string, ids: string[]) => new Map(rows(name).filter((r) => ids.includes(r.id as string)).map((r) => [r.id as string, r]));
  const fail = async () => {
    throw new Error("escrita não esperada no teste da recorrência");
  };
  return { ORG_ID: "intercert", nowIso: () => new Date().toISOString(), list, getById, getManyByIds, create: fail, update: fail, remove: fail, batchSet: fail, newId: () => "novo", stripUndefined: <T>(v: T) => v, counterId: () => "c", clearCollection: fail };
});
vi.mock("@/server/kpis/reference-goals", () => ({ getReferenceGoals: async () => ({ mrrCrescimento: 0.05 }) }));

const { getRecurrenceMetrics } = await import("@/server/finance/queries");

const contract = (id: string, patch: Record<string, unknown>) => ({
  id,
  number: `CT-${id}`,
  clientId: `cli_${id}`,
  status: "liberado",
  monthlyTotal: 0,
  items: [{ productId: "erp", productName: "ERP", monthlyValue: Number(patch.monthlyTotal ?? 0), discountPct: 0 }],
  createdAt: "2026-08-01T12:00:00.000Z",
  updatedAt: "2026-08-01T12:00:00.000Z",
  ...patch,
});

beforeAll(() => {
  vi.useFakeTimers();
  // 15/12/2026, meio-dia em São Paulo.
  vi.setSystemTime(new Date("2026-12-15T15:00:00.000Z"));
  store.data.set(COLLECTIONS.contracts, [
    contract("a", { monthlyTotal: 1000, releasedAt: "2026-10-01T12:00:00.000Z" }),
    contract("b", { monthlyTotal: 500, releasedAt: "2026-12-05T12:00:00.000Z" }),
    // Cancelado com a data do cancelamento no futuro (20/12): já não está na receita de hoje.
    contract("c", { status: "cancelado", monthlyTotal: 300, releasedAt: "2026-09-01T12:00:00.000Z", updatedAt: "2026-12-14T12:00:00.000Z" }),
    // Liberado e cancelado no mesmo mês: entra na receita nova e na perdida, mas não na lista "Liberados no mês".
    contract("d", { status: "cancelado", monthlyTotal: 200, releasedAt: "2026-12-02T12:00:00.000Z", updatedAt: "2026-12-10T12:00:00.000Z" }),
  ]);
  store.data.set(COLLECTIONS.churnRecords, [
    { id: "ch_c", clientId: "cli_c", date: "2026-12-20T12:00:00.000Z", lostMrr: 300 },
    { id: "ch_d", clientId: "cli_d", date: "2026-12-10T12:00:00.000Z", lostMrr: 200 },
  ]);
  store.data.set(COLLECTIONS.clients, ["a", "b", "c", "d"].map((id) => ({ id: `cli_${id}`, tradeName: `Cliente ${id}` })));
});

afterAll(() => {
  vi.useRealTimers();
});

describe("recorrência: receita mensal de hoje, histórico e crescimento numa regra só", () => {
  it("o mês corrente do histórico é a receita mensal do cartão", async () => {
    const m = await getRecurrenceMetrics();
    expect([m.mrr, m.activeContracts]).toEqual([1500, 2]);
    const last = m.history.at(-1)!;
    expect(last.month).toBe("2026-12");
    expect(last.mrr).toBe(m.mrr);
  });

  it("crescimento: receita de hoje contra a do fim do mês anterior", async () => {
    const m = await getRecurrenceMetrics();
    const november = m.history.at(-2)!;
    // Em 30/11 o contrato "c" ainda compunha a receita (sai em 20/12): 1000 + 300.
    expect([november.month, november.mrr]).toEqual(["2026-11", 1300]);
    expect(m.growthMonth).toBeCloseTo((1500 - 1300) / 1300, 10);
    expect(m.history.at(-1)!.growth).toBe(m.growthMonth);
  });

  it("receita nova do mês conta o liberado e já cancelado, e diz quantos são", async () => {
    const m = await getRecurrenceMetrics();
    expect([m.newMrrMonth, m.newContractsMonth, m.newCancelledMonth]).toEqual([700, 2, 1]);
    expect([m.lostMrrMonth, m.churnCountMonth, m.netNewMrr]).toEqual([500, 2, 200]);
  });

  it("sem \"Visualizar valores\": quantias e variações saem, as contagens ficam", async () => {
    const m = await getRecurrenceMetrics({ hideValues: true });
    expect([m.mrr, m.newMrrMonth, m.growthMonth, m.history.at(-1)!.mrr]).toEqual([0, 0, null, 0]);
    expect([m.activeContracts, m.newContractsMonth, m.newCancelledMonth, m.churnCountMonth]).toEqual([2, 2, 1, 2]);
  });
});
