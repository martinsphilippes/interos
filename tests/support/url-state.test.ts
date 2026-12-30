/**
 * Aba da fila (?fila=) e filtros da base de conhecimento (?situacao=, ?q= …) moram na URL: a troca local vai para a URL
 * (router.replace) e o estado segue a URL sempre que ela muda. Antes o estado valia para a URL de quando foi escolhido,
 * e o clique num cartão que voltava a essa URL não mudava nada (src/components/support/ticket-queue.tsx e
 * articles-list.tsx, com os helpers de src/components/support/filters.ts e workspace-model.ts).
 */
import { describe, expect, it } from "vitest";
import { filtersQuery, followUrl, type UrlBacked } from "@/components/support/filters";
import { queueTabHref, type QueueTab } from "@/components/support/workspace-model";

/** O que o componente faz na renderização: segue a URL quando ela mudou. */
const render = <T,>(state: UrlBacked<T>, url: string, fromUrl: T) => followUrl(state, url, fromUrl);

describe("estado que segue a URL", () => {
  it("o cartão da aba de antes volta a valer depois de uma troca local", () => {
    // Abre em ?fila=novos; troca para "Em risco" (a URL vai junto); clica no cartão "Novos" (?fila=novos).
    let state: UrlBacked<QueueTab> = { url: "novos", value: "novos" };
    state = { url: "novos", value: "risco" };
    expect(render(state, "novos", "novos").value).toBe("risco");
    state = render(state, "risco", "risco");
    expect(state).toEqual({ url: "risco", value: "risco" });
    state = render(state, "novos", "novos");
    expect(state.value).toBe("novos");
  });

  it("sem mudança na URL, o estado (e o mesmo objeto) fica", () => {
    const state: UrlBacked<string> = { url: "situacao=publicado", value: "publicado" };
    expect(render(state, "situacao=publicado", "publicado")).toBe(state);
  });

  it("filtros: o cartão que mantém a situação e tira a busca limpa a busca", () => {
    const withSearch = { q: "nota", produto: "", modulo: "", categoria: "", situacao: "publicado" };
    const card = { q: "", produto: "", modulo: "", categoria: "", situacao: "publicado" };
    const state = { url: filtersQuery(withSearch), value: withSearch };
    expect(render(state, filtersQuery(card), card).value).toEqual(card);
  });
});

describe("query dos filtros", () => {
  it("só os preenchidos, na ordem dos campos", () => {
    expect(filtersQuery({ q: "nota fiscal", produto: "", modulo: "Fiscal", categoria: "", situacao: "rascunho" })).toBe("q=nota+fiscal&modulo=Fiscal&situacao=rascunho");
    expect(filtersQuery({ q: "", situacao: "" })).toBe("");
  });
});

describe("endereço da aba da fila", () => {
  it("troca ?fila= e mantém escopo e chamado; \"todos\" sai da URL", () => {
    expect(queueTabHref("/suporte", "escopo=minha&chamado=t1", "risco")).toBe("/suporte?escopo=minha&chamado=t1&fila=risco");
    expect(queueTabHref("/suporte", "escopo=minha&fila=novos&chamado=t1", "atendimento")).toBe("/suporte?escopo=minha&fila=atendimento&chamado=t1");
    expect(queueTabHref("/suporte", "fila=novos", "todos")).toBe("/suporte");
    expect(queueTabHref("/suporte", "escopo=equipe&fila=novos", "todos")).toBe("/suporte?escopo=equipe");
  });
});
