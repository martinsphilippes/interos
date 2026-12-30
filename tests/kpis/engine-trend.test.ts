/**
 * Variação dos indicadores (novo padrão dos painéis, "comparar só o comparável"), com o mês em andamento (15/12/2026):
 * - fluxo de fatos que já aconteceram (recebido, pela data do pagamento): o mesmo trecho do mês anterior (1 a 15/nov);
 * - fluxo pela data de vencimento (faturamento): o mês anterior inteiro — as cobranças do mês já existem antes de
 *   vencer, e cortar novembro no dia 15 mostraria um crescimento que não existe;
 * - estado que só se reconstrói pelo snapshot gravado (saúde do cliente): o snapshot de novembro.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const store: Record<string, unknown[]> = {};
vi.mock("@/server/db", () => ({
  ORG_ID: "org",
  nowIso: () => new Date().toISOString(),
  batchSet: async () => {},
  getById: async () => null,
  list: async (name: string, opts?: { where?: [string, string, unknown][] }) => {
    let rows = (store[name] ?? []) as Record<string, unknown>[];
    for (const [field, op, value] of opts?.where ?? []) {
      if (op === "==") rows = rows.filter((r) => r[field] === value);
      if (op === "in") rows = rows.filter((r) => (value as unknown[]).includes(r[field]));
    }
    return rows;
  },
}));
vi.mock("@/server/events", () => ({ emitEvent: async () => {} }));
vi.mock("@/server/notifications", () => ({ notify: async () => {} }));

describe("variação dos indicadores com o mês em andamento", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T15:00:00Z"));
  });
  afterAll(() => vi.useRealTimers());

  it("recebido pelo trecho, faturamento pelo mês inteiro e saúde pelo snapshot", async () => {
    const { COLLECTIONS } = await import("@/domain/types");
    store[COLLECTIONS.clients] = [{ id: "c1", tradeName: "A", status: "ativo", activatedAt: "2026-01-01T12:00:00Z", healthScore: 60, healthLevel: "atencao", mrr: 100, updatedAt: "2026-01-01T12:00:00Z" }];
    store[COLLECTIONS.kpiSnapshots] = [{ id: "s1", kpiKey: "saude_cliente", period: "2026-11", scope: "empresa", value: 80, computedAt: "2026-12-01T10:00:00Z" }];
    // Mensalidades de 100 vencendo nos dias 10 e 25, já geradas; pagas no dia do vencimento (dezembro: só a do dia 10).
    const bill = (id: string, due: string, paidAt?: string) => ({
      id,
      contractId: "k1",
      clientId: "c1",
      type: "mensalidade",
      status: paidAt ? "paga" : "aberta",
      amount: 100,
      ...(paidAt ? { paidAt, paidAmount: 100 } : {}),
      dueDate: due,
      createdAt: "2026-10-01T12:00:00Z",
    });
    store[COLLECTIONS.billing] = [
      bill("b1", "2026-11-10T12:00:00Z", "2026-11-10T15:00:00Z"),
      bill("b2", "2026-11-25T12:00:00Z", "2026-11-25T15:00:00Z"),
      bill("b3", "2026-12-10T12:00:00Z", "2026-12-10T15:00:00Z"),
      bill("b4", "2026-12-25T12:00:00Z"),
    ];
    store[COLLECTIONS.contracts] = [{ id: "k1", clientId: "c1", status: "liberado", releasedAt: "2026-01-01T12:00:00Z", monthlyTotal: 200, number: "1" }];

    const { computeKpis } = await import("@/server/kpis/engine");
    const { monthPeriod } = await import("@/server/kpis/period");
    const res = await computeKpis(["recebido", "faturamento", "saude_cliente"], monthPeriod("2026-12"), "empresa", undefined, { withSources: false });
    const by = new Map(res.map((r) => [r.key, r]));

    // Recebido: 100 em 1 a 15/dez contra 100 em 1 a 15/nov (e não contra os 200 de novembro inteiro).
    expect(by.get("recebido")?.value).toBe(100);
    expect(by.get("recebido")?.trend).toMatchObject({ value: 100, delta: 0 });
    expect(by.get("recebido")?.trend?.period.label).toBe("1 a 15/nov");

    // Faturamento: 200 em dezembro contra 200 em novembro inteiro.
    expect(by.get("faturamento")?.trend).toMatchObject({ value: 200, delta: 0 });
    expect(by.get("faturamento")?.trend?.period.key).toBe("2026-11");

    // Saúde do cliente: o snapshot de novembro (80), não "sem comparação".
    expect(by.get("saude_cliente")?.trend).toMatchObject({ value: 80, fromSnapshot: true });
    expect(by.get("saude_cliente")?.trend?.period.key).toBe("2026-11");
  });
});
