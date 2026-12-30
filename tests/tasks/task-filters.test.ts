/**
 * Central de Tarefas: o cartão "Minhas concluídas nesta semana" abre a lista com ?concluida=semana (concluídas desde a
 * segunda-feira), a mesma conta do cartão (countTaskSummary usa o mesmo weekStartKey).
 */
import { describe, expect, it } from "vitest";
import { applyTaskFilters, filtersFromParams, hasActiveFilters, weekStartKey, type TaskListItem } from "@/components/tasks/task-model";

function task(id: string, patch: Partial<TaskListItem>): TaskListItem {
  return {
    id,
    title: `Tarefa ${id}`,
    status: "aberta",
    priority: "media",
    tags: [],
    assigneeId: "u1",
    updatedAt: "2026-12-30T12:00:00.000Z",
    dueTone: "none",
    ...patch,
  } as TaskListItem;
}

describe("semana que começa na segunda", () => {
  it("de qualquer dia volta para a segunda-feira", () => {
    expect(weekStartKey("2026-12-28")).toBe("2026-12-28"); // segunda
    expect(weekStartKey("2026-12-30")).toBe("2026-12-28"); // quarta
    expect(weekStartKey("2027-01-02")).toBe("2026-12-28"); // sábado
    expect(weekStartKey("2027-01-03")).toBe("2026-12-28"); // domingo ainda é da semana que começou na segunda
    expect(weekStartKey("2027-01-04")).toBe("2027-01-04");
  });
});

describe("filtro de concluídas nesta semana", () => {
  it("vem da URL (?concluida=semana) e conta como filtro ativo; outro valor é ignorado", () => {
    const params = new URLSearchParams("concluida=semana&mine=1");
    const filters = filtersFromParams((k) => params.get(k));
    expect(filters.completed).toBe("semana");
    expect(hasActiveFilters(filters)).toBe(true);
    expect(filtersFromParams((k) => (k === "concluida" ? "mes" : null)).completed).toBeUndefined();
  });

  it("só as concluídas desde a segunda-feira (São Paulo), em qualquer status padrão da visão", () => {
    const items = [
      task("a", { status: "concluida", completedDayKey: "2026-12-28" }),
      task("b", { status: "concluida", completedDayKey: "2026-12-30" }),
      task("c", { status: "concluida", completedDayKey: "2026-12-27" }), // domingo da semana anterior
      task("d", { status: "concluida" }), // sem data de conclusão
      task("e", { status: "aberta", completedDayKey: "2026-12-29" }), // reaberta: não conta
    ];
    const out = applyTaskFilters(items, { completed: "semana" }, { userId: "u1", todayKey: "2026-12-30", defaultStatus: "todas" });
    expect(out.map((t) => t.id).sort()).toEqual(["a", "b"]);
  });

  it("junto com 'só minhas', como o cartão", () => {
    const items = [task("a", { status: "concluida", completedDayKey: "2026-12-29" }), task("b", { status: "concluida", completedDayKey: "2026-12-29", assigneeId: "u2" })];
    const out = applyTaskFilters(items, { completed: "semana", mine: true }, { userId: "u1", todayKey: "2026-12-30", defaultStatus: "todas" });
    expect(out.map((t) => t.id)).toEqual(["a"]);
  });
});
