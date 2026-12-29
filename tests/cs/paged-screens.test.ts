/**
 * Carteira, Riscos e Saúde (src/server/cs/queries.ts): o servidor manda uma página de clientes por vez, com busca; os
 * indicadores continuam contando a carteira inteira e o histórico de saúde só é lido para os clientes da página.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HealthLevel } from "@/domain/constants";
import { asCurrentUser, ALL_USERS, SEED_USERS } from "../permissions/fixtures";
import { store } from "../stubs/memory-db";

vi.mock("@/server/db", async () => (await import("../stubs/memory-db")).memoryDb);

const { getHealthDetail, getHealthOverview, getPortfolio, healthPeriods, listRisks } = await import("@/server/cs/queries");

const user = asCurrentUser(SEED_USERS.find((u) => u.role === "admin")!);
const two = (n: number) => String(n).padStart(2, "0");
const day = (n: number) => `2026-12-${two(n)}T09:00:00.000Z`;
/** 30 em risco (nota 1 a 30), 20 em atenção (51 a 70), 10 saudáveis (81 a 90) e 2 sem cálculo. */
const LEVELS: [HealthLevel | undefined, number, number][] = [["risco", 30, 0], ["atencao", 20, 50], ["saudavel", 10, 80], [undefined, 2, 0]];
const factor = (label: string, value: number, weight = 10) => ({ key: label, label, weight, value, contribution: 0 });

beforeEach(() => {
  const clients: Record<string, unknown>[] = [];
  const scores: Record<string, unknown>[] = [];
  for (const [level, count, base] of LEVELS) {
    for (let i = 1; i <= count; i++) {
      const id = `cli${two(clients.length + 1)}`;
      clients.push({ id, tradeName: `Cliente ${id}`, legalName: `Empresa ${id} LTDA`, status: "ativo", mrr: 100, healthLevel: level, healthScore: level ? base + i : undefined });
      if (level) for (const d of [10, 11]) scores.push({ id: `${id}_${d}`, clientId: id, score: base + i, level, computedAt: day(d), factors: [factor("Financeiro", 40, 20), factor("Uso", 60), factor("SLA", 100), factor("CSAT", 10, 5)] });
    }
  }
  clients[4].tradeName = "Pão de Açúcar";
  store.latest = [];
  store.data = new Map<string, Record<string, unknown>[]>([
    ["users", ALL_USERS as unknown as Record<string, unknown>[]],
    ["clients", clients],
    ["health_scores", scores],
  ]);
});

const todos = (params: Record<string, string> = {}) => ({ responsavel: "todos", ...params });

describe("Carteira de CS por página", () => {
  it("manda 25 clientes por vez, risco primeiro, e os indicadores contam a carteira inteira", async () => {
    const first = await getPortfolio(user, todos());
    expect(first).toMatchObject({ total: 62, page: 1, pageSize: 25, stats: { clients: 62, mrr: 6200, unscored: 2, byLevel: { risco: 30, atencao: 20, saudavel: 10 } } });
    expect(first.rows.map((r) => r.healthScore)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    const last = await getPortfolio(user, todos({ pagina: "3" }));
    expect(last.rows).toHaveLength(12);
    expect(last.rows.at(-1)?.healthScore).toBeUndefined();
    expect(last.stats).toEqual(first.stats);
  });

  it("filtro e busca valem para a carteira toda, não só para a página aberta", async () => {
    expect(await getPortfolio(user, todos({ saude: "saudavel", pagina: "3" }))).toMatchObject({ total: 10, page: 1, stats: { clients: 62 } });
    expect((await getPortfolio(user, todos({ q: "pao de acucar" }))).rows.map((r) => r.clientId)).toEqual(["cli05"]);
  });
});

describe("Riscos por página", () => {
  it("risco antes de atenção; cada grupo mostra o total dele, mesmo dividido entre páginas", async () => {
    const first = await listRisks(user, todos());
    expect(first).toMatchObject({ total: 50, page: 1, pageSize: 25, found: { risk: 30, attention: 20 }, totals: { risk: 30, attention: 20, mrrRisk: 3000, mrrAttention: 2000 } });
    expect(new Set(first.rows.map((r) => r.healthLevel))).toEqual(new Set(["risco"]));
    const second = await listRisks(user, todos({ pagina: "2" }));
    expect(second.rows.filter((r) => r.healthLevel === "risco")).toHaveLength(5);
    expect(second.rows.filter((r) => r.healthLevel === "atencao")).toHaveLength(20);
    expect(second.totals).toEqual(first.totals);
  });

  it("a busca muda a lista e a contagem dos grupos, não os indicadores", async () => {
    const found = await listRisks(user, todos({ q: "PÃO", pagina: "2" }));
    expect(found).toMatchObject({ total: 1, page: 1, filters: { q: "PÃO" }, found: { risk: 1, attention: 0 }, totals: { risk: 30, attention: 20 } });
  });
});

describe("Saúde por página", () => {
  it("manda 50 clientes por vez, da menor nota para a maior, e lê o histórico só dos clientes da página", async () => {
    const first = await getHealthOverview(user, todos());
    expect(first).toMatchObject({ total: 62, page: 1, pageSize: 50, unscored: 2, distribution: { risco: { count: 30, mrr: 3000 }, atencao: { count: 20 }, saudavel: { count: 10 } } });
    expect(first.rows.map((r) => r.score)).toEqual([...Array.from({ length: 30 }, (_, i) => i + 1), ...Array.from({ length: 20 }, (_, i) => i + 51)]);
    expect(first.rows[0]).toMatchObject({ computedAt: day(11), weakest: [{ label: "Financeiro", value: 40 }, { label: "CSAT", value: 10 }] });
    const second = await getHealthOverview(user, todos({ pagina: "2" }));
    expect(second.rows.at(-1)).toMatchObject({ score: undefined, computedAt: undefined, weakest: [] });
    expect(store.latest.map((ids) => ids.length)).toEqual([50, 12]);
    expect(second.distribution).toEqual(first.distribution);
  });

  it("nível e busca juntos; a distribuição não muda", async () => {
    const found = await getHealthOverview(user, todos({ nivel: "risco", q: "acucar" }));
    expect(found).toMatchObject({ total: 1, filters: { level: "risco", q: "acucar" }, distribution: { risco: { count: 30 } } });
    expect((await getHealthOverview(user, todos({ nivel: "saudavel", q: "acucar" }))).rows).toEqual([]);
    expect((await getHealthOverview(user, todos({ nivel: "inventado" }))).total).toBe(62);
  });

  it("variação: só quando o último cálculo trouxe nota nova", async () => {
    const scores = store.data.get("health_scores")!;
    scores.push({ id: "novo", clientId: "cli01", score: 1, level: "risco", computedAt: day(20), factors: [] });
    scores.find((s) => s.id === "cli01_11")!.score = 9;
    const byId = async (id: string) => (await getHealthOverview(user, todos())).rows.find((r) => r.clientId === id)!;
    expect((await byId("cli01")).previousScore).toBe(9);
    // No cálculo seguinte com a mesma nota o registro ganha `since`: a variação já foi mostrada.
    Object.assign(scores.find((s) => s.id === "novo")!, { computedAt: day(21), since: day(20) });
    expect((await byId("cli01")).previousScore).toBeUndefined();
  });
});

describe("histórico em períodos", () => {
  const score = (computedAt: string, value: number, since?: string) => ({ id: computedAt, clientId: "c", score: value, level: value < 60 ? "atencao" : "saudavel", factors: [], computedAt, since }) as never;

  it("junta os registros antigos (um por dia) e respeita o começo guardado no registro atual", () => {
    expect(healthPeriods([score(day(20), 50, day(14)), score(day(11), 83), score(day(10), 83), score(day(13), 83), score(day(12), 83)])).toEqual([
      { from: day(10), to: day(13), score: 83, level: "saudavel" },
      { from: day(14), to: day(20), score: 50, level: "atencao" },
    ]);
    // Último registro antigo já atualizado pela regra nova: continua o mesmo período.
    expect(healthPeriods([score(day(10), 83), score(day(20), 83, day(11))])).toEqual([{ from: day(10), to: day(20), score: 83, level: "saudavel" }]);
    expect(healthPeriods([])).toEqual([]);
  });

  it("o detalhe do cliente mostra os últimos 12 períodos", async () => {
    const scores = store.data.get("health_scores")!;
    for (let d = 12; d <= 28; d++) scores.push({ id: `p${d}`, clientId: "cli01", score: d, level: "risco", computedAt: day(d), factors: [] });
    const detail = await getHealthDetail("cli01", user);
    expect(detail?.latest?.score).toBe(28);
    expect(detail?.history.map((h) => h.score)).toEqual(Array.from({ length: 12 }, (_, i) => i + 17));
  });
});
