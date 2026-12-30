/**
 * Filtros das listas do Suporte que os cartões abrem (regra "o clique abre a lista exata"): o atendente "fila" é a
 * "Minha fila" da Central (os meus e os em aberto ainda sem atendente, a mesma conta dos indicadores do escopo "minha")
 * e a situação dos artigos da base de conhecimento.
 */
import { describe, expect, it } from "vitest";
import { matchesArticleSituation, matchesAssignee } from "@/components/support/filters";

const ME = "u-eu";
const row = (assigneeId: string | undefined, open = true) => ({ assigneeId, open });

describe("atendente da lista de chamados", () => {
  it("vazio: todos", () => {
    expect(matchesAssignee(row("outro"), "", ME)).toBe(true);
    expect(matchesAssignee(row(undefined, false), "", ME)).toBe(true);
  });

  it('"meus": só os atribuídos a quem vê', () => {
    expect(matchesAssignee(row(ME), "meus", ME)).toBe(true);
    expect(matchesAssignee(row(undefined), "meus", ME)).toBe(false);
    expect(matchesAssignee(row("outro"), "meus", ME)).toBe(false);
  });

  it('"fila": os meus (abertos ou não) e os em aberto sem atendente, como a "Minha fila" da Central', () => {
    expect(matchesAssignee(row(ME), "fila", ME)).toBe(true);
    expect(matchesAssignee(row(ME, false), "fila", ME)).toBe(true);
    expect(matchesAssignee(row(undefined, true), "fila", ME)).toBe(true);
    // Sem atendente e já resolvido não está na fila de ninguém (o indicador também não conta).
    expect(matchesAssignee(row(undefined, false), "fila", ME)).toBe(false);
    expect(matchesAssignee(row("outro"), "fila", ME)).toBe(false);
  });

  it('"sem" e o id de um atendente continuam valendo', () => {
    expect(matchesAssignee(row(undefined), "sem", ME)).toBe(true);
    expect(matchesAssignee(row(ME), "sem", ME)).toBe(false);
    expect(matchesAssignee(row("outro"), "outro", ME)).toBe(true);
    expect(matchesAssignee(row(ME), "outro", ME)).toBe(false);
  });
});

describe("situação dos artigos da base de conhecimento", () => {
  it("publicado, rascunho ou todos", () => {
    expect(matchesArticleSituation({ published: true }, "publicado")).toBe(true);
    expect(matchesArticleSituation({ published: false }, "publicado")).toBe(false);
    expect(matchesArticleSituation({ published: false }, "rascunho")).toBe(true);
    expect(matchesArticleSituation({ published: true }, "rascunho")).toBe(false);
    expect(matchesArticleSituation({ published: false }, "")).toBe(true);
    expect(matchesArticleSituation({ published: true }, "qualquer")).toBe(true);
  });
});
