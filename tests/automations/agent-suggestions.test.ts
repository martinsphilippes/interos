/**
 * Sugestões das telas internas: abrir a tela usa só as regras, que são de graça. A IA é cobrada, demora e recebe dados de
 * clientes, então só é chamada no clique, por uma rota própria, e o texto vai sem CPF, telefone e e-mail.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DATA = { ticketId: "t1", number: "CH-1", subject: "Nota não sai", clientId: "c1", clientName: "Padaria Sol", status: "aberto", priority: "alta", open: true, hoursOpen: 30, articles: [], previousSimilar: [], previousCount: 0, reopenRate: 0, hasOpportunity: false };
vi.mock("@/server/ai/context", () => ({
  buildSupportContext: async (id: string) =>
    id === "t1" ? { subject: { id, label: "CH-1" }, data: DATA, context: { summary: "Descrição: me liga no (81) 99999-8888, CPF 529.982.247-25, joana@cliente.com.br", facts: { ...DATA } } } : null,
}));
const emitted: { type: string }[] = [];
vi.mock("@/server/events", () => ({ emitEvent: async (event: { type: string }) => void emitted.push(event) }));

/** Quem está na sessão: nada, sem a chave, ou com ela. */
let session: "fora" | "sem-chave" | "ok";
const asked: string[] = [];
const USER = { id: "u1", name: "Pessoa do suporte", permissions: { scopes: {} } };
vi.mock("@/server/auth/session", async () => {
  const errors = await vi.importActual<typeof import("@/server/auth/errors")>("@/server/auth/errors");
  return {
    ...errors,
    canSeeHref: () => true,
    requirePermission: async (key: string) => {
      asked.push(key);
      if (session !== "ok") throw new errors.PermissionError("Sem acesso", key as never);
      return USER;
    },
    requireApiPermission: async (key: string) => (asked.push(key), session === "ok" ? USER : Response.json({ ok: false, error: "Sem acesso" }, { status: session === "fora" ? 401 : 403 })),
  };
});
vi.mock("@/server/support/access", () => ({
  assertTicketAccess: async (_: unknown, id: string) => {
    const { BusinessError } = await vi.importActual<typeof import("@/server/auth/errors")>("@/server/auth/errors");
    if (id === "de-outra-equipe") throw new BusinessError("Chamado fora do seu alcance");
  },
}));
vi.mock("@/server/implementation/access", () => ({ assertProjectAccess: async () => undefined }));
vi.mock("@/server/cs/access", () => ({ assertCsClientAccess: async () => undefined }));
vi.mock("@/server/automations/engine", () => ({}));
vi.mock("@/server/automations/scheduler", () => ({}));
vi.mock("@/server/automations/queries", () => ({}));
vi.mock("@/server/audit", () => ({}));
vi.mock("@/server/db", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { POST } from "@/app/api/sugestoes/route";
import { AgentSuggestions } from "@/components/automations/agent-suggestions";
import type { AgentRun } from "@/server/ai/types";
import { getAgentSuggestions } from "@/server/automations/actions";

const calls: { max_tokens: number; messages: { content: string }[] }[] = [];
let answer: () => Response;
const said = (text: string, extra: object = {}) => new Response(JSON.stringify({ model: "modelo-de-teste", stop_reason: "end_turn", content: [{ type: "text", text }], ...extra }), { status: 200 });
const open = async (id = "t1") => {
  const result = await getAgentSuggestions("suporte", id);
  if (!result.ok) throw new Error(result.error);
  return result.data!;
};
const click = async (body: unknown = { kind: "suporte", subjectId: "t1" }) => {
  const response = await POST(new Request("https://sistema.example/api/sugestoes", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
  return { status: response.status, ...((await response.json()) as { ok: boolean; error?: string; data?: AgentRun }) };
};

beforeEach(() => {
  calls.length = emitted.length = asked.length = 0;
  session = "ok";
  answer = () => said('{"suggestions":[{"title":"Ligar para o cliente","detail":"Hoje cedo","priority":"alta"}]}');
  vi.stubEnv("ANTHROPIC_API_KEY", "chave-de-teste");
  vi.stubGlobal("fetch", async (_: string, init: { body: string }) => (calls.push(JSON.parse(init.body)), answer()));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("sugestões das telas internas", () => {
  it("abrir a tela não chama a IA, mesmo com a chave; só avisa que dá para pedir", async () => {
    const run = await open();
    expect(calls).toEqual([]);
    expect(emitted).toEqual([]);
    expect(run).toMatchObject({ usedLlm: false, llmAvailable: true });
    expect(run.suggestions.length).toBeGreaterThan(0);
    expect(run.suggestions.every((s) => s.source === "regras")).toBe(true);
    expect(asked).toEqual(["suporte.chamados.sugestoes.ver"]);
  });

  it("no clique, chama uma vez, soma às das regras e registra quem pediu", async () => {
    const before = await open();
    const { status, data } = await click();
    expect(status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(data).toMatchObject({ usedLlm: true, model: "modelo-de-teste" });
    expect(data!.suggestions).toHaveLength(before.suggestions.length + 1);
    expect(data!.suggestions.filter((s) => s.source === "ia").map((s) => s.title)).toEqual(["Ligar para o cliente"]);
    expect(emitted).toMatchObject([{ type: "ai.suggestion_generated", actor: { id: "u1" }, payload: { kind: "suporte", subjectId: "t1", count: 1 } }]);
  });

  it("a rota exige a mesma chave e o mesmo alcance da tela, e recusa sem gastar", async () => {
    session = "fora";
    expect(await click()).toMatchObject({ status: 401, ok: false });
    session = "sem-chave";
    expect(await click()).toMatchObject({ status: 403, ok: false });
    expect(asked).toEqual(["suporte.chamados.sugestoes.ver", "suporte.chamados.sugestoes.ver"]);
    session = "ok";
    expect(await click({ kind: "suporte", subjectId: "de-outra-equipe" })).toMatchObject({ status: 400, error: "Chamado fora do seu alcance" });
    expect(await click({ kind: "suporte", subjectId: "nao-existe" })).toMatchObject({ status: 400, error: "Registro não encontrado para o assistente" });
    expect(await click({ kind: "comercial", subjectId: "outra-pessoa" })).toMatchObject({ status: 400, error: "Você só pode ver as sugestões da sua própria carteira" });
    for (const body of ["", "nada", "null", { kind: "outro", subjectId: "t1" }, { kind: "suporte" }]) expect(await click(body)).toMatchObject({ status: 400, error: "Pedido inválido." });
    expect(calls).toEqual([]);
  });

  it("CPF, telefone e e-mail do texto não saem daqui", async () => {
    await click();
    const sent = calls[0].messages[0].content;
    expect(sent).toContain("Padaria Sol");
    for (const secret of ["99999-8888", "529.982.247-25", "joana@cliente.com.br"]) expect(sent).not.toContain(secret);
    expect(sent).toMatch(/\[CPF omitido\].*\[e-mail omitido\]/);
    expect(calls[0].max_tokens).toBe(8000);
  });

  it("sem a chave não oferece nem chama; com a IA fora do ar ficam as das regras", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await open()).toMatchObject({ llmAvailable: false });
    expect((await click()).data).toMatchObject({ usedLlm: false, llmAvailable: false });
    expect(calls).toEqual([]);
    vi.stubEnv("ANTHROPIC_API_KEY", "chave-de-teste");
    for (const broken of [() => new Response("{}", { status: 529 }), () => said("sem formato"), () => said("", { stop_reason: "refusal" })]) {
      answer = broken;
      const { status, data } = await click();
      expect(status).toBe(200);
      expect(data).toMatchObject({ usedLlm: false, llmAvailable: true });
      expect(data!.suggestions.length).toBeGreaterThan(0);
    }
    expect(emitted).toEqual([]);
  });
});

describe("cartão das sugestões", () => {
  const html = (extra: Partial<AgentRun>) =>
    renderToStaticMarkup(createElement(AgentSuggestions, { kind: "suporte", subjectId: "t1", initial: { kind: "suporte", subject: { id: "t1", label: "CH-1" }, context: { summary: "", facts: {} }, suggestions: [], generatedAt: "", usedLlm: false, llmAvailable: true, ...extra } }));

  it("oferece a IA só com a chave, diz para onde o resumo vai e some depois da resposta", () => {
    expect(html({})).toContain("Pedir mais à IA");
    expect(html({})).toMatch(/para a Anthropic\. Cada pedido é cobrado/);
    expect(html({ llmAvailable: false })).not.toContain("Pedir mais à IA");
    expect(html({ usedLlm: true })).not.toContain("Pedir mais à IA");
  });
});
