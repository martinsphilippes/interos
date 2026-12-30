/**
 * Cartão "Erros nos últimos 7 dias" de /admin/automacoes (src/server/automations/queries.ts → getAutomationsOverview):
 * conta só os erros de regras que ainda existem, a soma da lista "com erro" (?situacao=com-erro) que ele abre. A
 * execução de uma regra excluída não aparece em regra nenhuma da lista, então não entra no cartão.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { store } from "../stubs/memory-db";

vi.mock("@/server/db", async () => (await import("../stubs/memory-db")).memoryDb);
vi.mock("@/server/automations/scheduler", () => ({ getSweepStatus: async () => [] }));

const { getAutomationsOverview } = await import("@/server/automations/queries");

const DAY_MS = 86_400_000;
const NOW = Date.now();
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY_MS).toISOString();
const rule = (id: string) => ({ id, name: `Regra ${id}`, active: true, trigger: { type: "evento", eventType: "lead.created" }, conditions: [], actions: [], runCount: 0, createdAt: at(30), updatedAt: at(30) });
const run = (id: string, ruleId: string, status: "sucesso" | "erro" | "ignorada", daysAgo: number) => ({ id, ruleId, ruleName: `Regra ${ruleId}`, status, ranAt: at(daysAgo), detail: status === "erro" ? "Falhou" : undefined, createdAt: at(daysAgo), updatedAt: at(daysAgo) });

beforeEach(() => {
  store.data = new Map<string, Record<string, unknown>[]>([
    ["automation_rules", [rule("a"), rule("b")]],
    [
      "automation_runs",
      [
        run("r1", "a", "erro", 1),
        run("r2", "a", "erro", 2),
        run("r3", "b", "sucesso", 1),
        // Regra excluída: o erro não tem regra na lista.
        run("r4", "excluida", "erro", 1),
        // Fora da janela de 7 dias.
        run("r5", "b", "erro", 9),
      ],
    ],
  ]);
});

describe("erros nos últimos 7 dias", () => {
  it("soma os erros das regras da lista, sem os de regras excluídas nem os de fora da janela", async () => {
    const { rules, stats } = await getAutomationsOverview();
    expect(rules.map((r) => [r.id, r.recentErrors])).toEqual([
      ["a", 2],
      ["b", 0],
    ]);
    expect(stats.errors7d).toBe(2);
    expect(stats.errors7d).toBe(rules.filter((r) => r.recentErrors > 0).reduce((s, r) => s + r.recentErrors, 0));
  });
});
