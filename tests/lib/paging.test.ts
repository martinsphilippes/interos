import { describe, expect, it } from "vitest";
import { pageOf } from "@/lib/paging";

const items = Array.from({ length: 60 }, (_, i) => i + 1);

describe("pageOf", () => {
  it("devolve a página pedida e o total", () => {
    expect(pageOf(items, "2", 25)).toEqual({ rows: items.slice(25, 50), total: 60, page: 2, pageSize: 25 });
    expect(pageOf(items, undefined, 25).rows[0]).toBe(1);
    expect(pageOf(items, "3", 25).rows).toEqual(items.slice(50));
  });

  it("página fora do intervalo ou inválida cai na mais próxima", () => {
    expect(pageOf(items, "99", 25).page).toBe(3);
    for (const page of ["0", "-2", "x", "", "1.9", "NaN"]) expect(pageOf(items, page, 25).page, page).toBe(1);
    expect(pageOf(items, "Infinity", 25).page).toBe(3);
  });

  it("lista vazia tem uma página vazia", () => {
    expect(pageOf([], "4", 25)).toEqual({ rows: [], total: 0, page: 1, pageSize: 25 });
  });
});
