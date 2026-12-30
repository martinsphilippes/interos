/**
 * Filtros da Gestão de SLA (/sla): ?situacao= é o destino dos cartões "Dentro do prazo", "Em risco" e "Violados" (cada
 * cartão abre a lista que soma o seu número) e só muda a lista, nunca os cartões.
 */
import { describe, expect, it } from "vitest";
import { inSlaSituation, parseSlaFilters, slaHref } from "@/server/sla-report/schemas";

describe("situação na URL", () => {
  it("aceita dentro, risco e violado; ignora o resto", () => {
    expect(parseSlaFilters({ situacao: "dentro" }).situacao).toBe("dentro");
    expect(parseSlaFilters({ situacao: "risco" }).situacao).toBe("risco");
    expect(parseSlaFilters({ situacao: ["violado", "risco"] }).situacao).toBe("violado");
    expect(parseSlaFilters({ situacao: "em_risco" }).situacao).toBeUndefined();
    expect(parseSlaFilters({}).situacao).toBeUndefined();
  });

  it("os demais filtros seguem iguais", () => {
    expect(parseSlaFilters({ situacao: "risco", lista: "todos", janela: "1h", prioridade: "alta", tipo: "chamado" })).toMatchObject({
      situacao: "risco",
      lista: "todos",
      janela: "1h",
      prioridade: "alta",
      tipo: "chamado",
    });
  });

  it("o link dos cartões leva a situação junto com período e filtros", () => {
    expect(slaHref({ periodo: "2026-12", departamento: "suporte", situacao: "violado" })).toBe("/sla?periodo=2026-12&departamento=suporte&situacao=violado");
    expect(slaHref({ situacao: undefined })).toBe("/sla");
  });
});

describe("itens da situação", () => {
  it("cada situação pega só o seu grupo; sem situação, todos", () => {
    const items = [{ bucket: "dentro" as const }, { bucket: "risco" as const }, { bucket: "violado" as const }, { bucket: "violado" as const }];
    expect(items.filter((i) => inSlaSituation(i, "violado"))).toHaveLength(2);
    expect(items.filter((i) => inSlaSituation(i, "risco"))).toHaveLength(1);
    expect(items.filter((i) => inSlaSituation(i, "dentro"))).toHaveLength(1);
    expect(items.filter((i) => inSlaSituation(i, undefined))).toHaveLength(4);
  });
});
