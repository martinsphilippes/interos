/** Assistente de IA: a conversa com a API, contra um servidor falso que fala o mesmo formato. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OFFICIAL_DOMAINS, type AnswerPiece } from "@/domain/partners/office-assistant";
import { AssistantError, answerQuestion, assistantModel, assistantOn, type AnswerDone, type AskInput } from "@/server/ai/office-assistant";
import { fakeAnswer, fakeResults, fakeSearch, fakeText, fakeThinking, startFakeAnthropic, type FakeAnthropic } from "./fake-anthropic";

let api: FakeAnthropic;
beforeAll(async () => {
  api = await startFakeAnthropic();
});
afterAll(() => api.close());
beforeEach(() => {
  api.reset();
  vi.stubEnv("ANTHROPIC_BASE_URL", api.url);
  // Uma chave por teste: o cliente é refeito quando a chave muda.
  vi.stubEnv("ANTHROPIC_API_KEY", `chave-de-teste-${Math.random()}`);
});
afterEach(() => vi.unstubAllEnvs());

const RECEITA = { url: "https://www.gov.br/receitafederal/fator-r", title: "Fator R" };
const PLANALTO = { url: "https://www.planalto.gov.br/lcp123.htm", title: "LC 123" };
const base: AskInput = { question: "Qual é o Fator R?", history: [], now: new Date("2026-12-28T15:00:00Z"), userTag: "abc123" };

async function ask(input: Partial<AskInput> = {}): Promise<{ pieces: AnswerPiece[]; done: AnswerDone }> {
  const pieces: AnswerPiece[] = [];
  const run = answerQuestion({ ...base, ...input });
  for (;;) {
    const step = await run.next();
    if (step.done) return { pieces, done: step.value };
    pieces.push(step.value);
  }
}
const failed = async (input: Partial<AskInput> = {}): Promise<AssistantError> => {
  try {
    await ask(input);
  } catch (error) {
    expect(error).toBeInstanceOf(AssistantError);
    return error as AssistantError;
  }
  throw new Error("devia ter falhado");
};
const failure = async (input: Partial<AskInput> = {}) => (await failed(input)).reason;

describe("a resposta", () => {
  it("entrega aos pedaços e, no fim, inteira, com as fontes numeradas e o custo", async () => {
    api.reply(
      fakeAnswer([fakeThinking(), fakeText("Vou conferir. "), fakeSearch("fator r simples nacional"), fakeResults(RECEITA, PLANALTO), fakeText("É a folha dividida pela receita."), fakeText(" Com 28% ou mais, vale o Anexo III.\n", PLANALTO, RECEITA)], {
        usage: { input_tokens: 9000, output_tokens: 600, cache_read_input_tokens: 1000, cache_creation_input_tokens: 500, searches: 1 },
      }),
    );
    const { pieces, done } = await ask();
    expect(pieces.flatMap((p) => (p.kind === "busca" ? [p.query] : []))).toEqual(["fator r simples nacional"]);
    const written = pieces.flatMap((p) => (p.kind === "texto" ? [p.text] : [])).join("");
    expect(written).toBe(done.answer);
    expect(done).toEqual({
      answer: "Vou conferir. É a folha dividida pela receita. Com 28% ou mais, vale o Anexo III.[^1][^2]",
      sources: [PLANALTO, RECEITA],
      cut: false,
      spent: { searches: 1, costMicros: 18_000 + 6_000 + 100 + 1_250 + 10_000 },
    });
  });

  it("busca que não achou nada ou deu erro não derruba a resposta", async () => {
    api.reply(
      fakeAnswer([fakeSearch("x"), (index) => [{ type: "content_block_start", index, content_block: { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: { type: "web_search_tool_result_error", error_code: "unavailable" } } }, { type: "content_block_stop", index }], fakeText("Não encontrei em fonte oficial.")]),
    );
    expect((await ask()).done).toMatchObject({ answer: "Não encontrei em fonte oficial.", sources: [], cut: false });
  });

  it("a que parou no limite de tamanho vem com o aviso", async () => {
    api.reply(fakeAnswer([fakeText("Começo da resposta")], { stop: "max_tokens" }));
    expect((await ask()).done).toMatchObject({ answer: "Começo da resposta", cut: true });
  });

  it("a API pausa uma resposta longa: continua de onde parou e soma o consumo", async () => {
    api.reply(fakeAnswer([fakeSearch("prazo"), fakeResults(RECEITA)], { stop: "pause_turn", usage: { searches: 1 } }), fakeAnswer([fakeText("Até o dia 20.", RECEITA)], { usage: { searches: 1 } }));
    const { done } = await ask();
    expect(done).toMatchObject({ answer: "Até o dia 20.[^1]", spent: { searches: 2, costMicros: 2 * (2_000 + 2_000 + 10_000) } });
    const messages = api.requests[1].body.messages as { role: string }[];
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant"]);
  });
});

describe("o que sai daqui", () => {
  it("vai só o necessário: regras, data, pergunta, busca em site oficial e um código de quem pergunta", async () => {
    api.reply(fakeAnswer([fakeText("Certo.")]));
    await ask({ facts: "Simples Nacional, em Recife/PE." });
    const [{ path, headers, body }] = api.requests;
    expect(path).toMatch(/^\/v1\/messages/);
    expect(headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    expect(body).toMatchObject({ model: "claude-sonnet-5-6", stream: true, fallbacks: "default", metadata: { user_id: "abc123" }, output_config: { effort: "medium" } });
    expect(body.tools).toEqual([{ type: "web_search_20260318", name: "web_search", max_uses: 3, allowed_domains: [...OFFICIAL_DOMAINS], allowed_callers: ["direct"] }]);
    expect(body.messages).toEqual([{ role: "user", content: "A pergunta é sobre um cliente do escritório: Simples Nacional, em Recife/PE.\n\nQual é o Fator R?" }]);
    const system = body.system as { text: string; cache_control?: unknown }[];
    // As regras ficam na memória da API; a data, que muda todo dia, vem depois do ponto de corte.
    expect(system.map((s) => Boolean(s.cache_control))).toEqual([true, false]);
    expect(system[0].text).not.toMatch(/\d{4}/);
    expect(system[1].text).toBe("Hoje é segunda-feira, 28 de dezembro de 2026.");
    // Nada que a API recusa neste modelo.
    for (const field of ["temperature", "top_p", "top_k", "thinking"]) expect(body).not.toHaveProperty(field);
  });

  it("a data é a de São Paulo", async () => {
    api.reply(fakeAnswer([fakeText("Certo.")]));
    await ask({ now: new Date("2027-01-01T01:30:00Z") });
    expect((api.requests[0].body.system as { text: string }[])[1].text).toBe("Hoje é quinta-feira, 31 de dezembro de 2026.");
  });

  it("o arquivo vem antes do histórico, sem o nome", async () => {
    api.reply({ tokens: 5000 }, fakeAnswer([fakeText("É uma guia.")]));
    await ask({ history: [{ role: "user", text: "Oi" }, { role: "assistant", text: "Olá" }], file: { kind: "pdf", base64: "JVBERi0=" } });
    expect(api.requests[0].path).toMatch(/count_tokens/);
    // Mede só o arquivo: a conversa comprida não recusa, na quinta pergunta, o PDF que coube na primeira.
    expect(api.requests[0].body).toEqual({ model: "claude-sonnet-5-6", messages: [{ role: "user", content: [expect.objectContaining({ type: "document" })] }] });
    const messages = api.requests[1].body.messages as { role: string; content: unknown }[];
    expect(messages).toEqual([
      { role: "user", content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" }, cache_control: { type: "ephemeral" } }] },
      { role: "user", content: "Oi" },
      { role: "assistant", content: "Olá" },
      { role: "user", content: "Qual é o Fator R?" },
    ]);
  });

  it("imagem e texto vão sem contar antes: o tamanho deles já tem limite", async () => {
    api.reply(fakeAnswer([fakeText("a")]), fakeAnswer([fakeText("b")]));
    await ask({ file: { kind: "imagem", mediaType: "image/png", base64: "iVBO" } });
    await ask({ file: { kind: "texto", text: "a;b\n1;2" } });
    const blocks = api.requests.map((r) => (r.body.messages as { content: Record<string, unknown>[] }[])[0].content[0]);
    expect(blocks[0]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/png", data: "iVBO" } });
    expect(blocks[1]).toMatchObject({ type: "text", text: "<arquivo>\na;b\n1;2\n</arquivo>" });
  });
});

describe("falhas", () => {
  it("sem chave, fica desligado", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(assistantOn()).toBe(false);
    expect(await failure()).toBe("fora_do_ar");
    expect(api.requests).toHaveLength(0);
  });

  it.each([
    ["limite de uso", { status: 429, error: "rate_limit_error" }, "ocupado"],
    ["API cheia", { status: 529, error: "overloaded_error" }, "ocupado"],
    ["chave inválida", { status: 401, error: "authentication_error" }, "fora_do_ar"],
    ["sem saldo", { status: 402, error: "billing_error" }, "fora_do_ar"],
    ["erro da API", { status: 500, error: "api_error" }, "fora_do_ar"],
    ["pedido recusado sem arquivo", { status: 400, error: "invalid_request_error" }, "fora_do_ar"],
    ["teto de gasto do mês, com o tipo da API cheia", { status: 429, error: "rate_limit_error", code: "enforced_spend_limit_reached" }, "fora_do_ar"],
  ] as const)("%s", async (_, reply, reason) => {
    // A biblioteca tenta de novo duas vezes quando vale a pena.
    api.reply(reply, reply, reply);
    expect(await failure()).toBe(reason);
  });

  it("limite de uso e API cheia: tenta mais duas vezes antes de desistir", async () => {
    api.reply({ status: 429, error: "rate_limit_error" }, { status: 529, error: "overloaded_error" }, fakeAnswer([fakeText("Agora foi.")]));
    expect((await ask()).done.answer).toBe("Agora foi.");
    expect(api.requests).toHaveLength(3);
  });

  it("a API fica cheia no meio: se nada tinha saído, está ocupada; se já havia texto, foi interrompida", async () => {
    const full = { type: "error", error: { type: "overloaded_error", message: "Overloaded" } };
    const start = fakeAnswer([fakeText("Começo")], { corta: true }) as { events: Record<string, unknown>[] };
    api.reply({ events: [start.events[0], full] }, { events: [...start.events, full] });
    expect(await failure()).toBe("ocupado");
    expect(await failure()).toBe("interrompida");
  });

  it("a conexão cai no meio", async () => {
    api.reply(fakeAnswer([fakeText("Começo da resposta")], { corta: true }));
    expect(await failure()).toBe("interrompida");
  });

  it("recusa, mesmo depois de começar a escrever", async () => {
    api.reply(fakeAnswer([], { stop: "refusal" }), fakeAnswer([fakeText("Bem")], { stop: "refusal" }));
    expect([await failure(), await failure()]).toEqual(["recusada", "recusada"]);
  });

  it("terminou sem escrever nada", async () => {
    api.reply(fakeAnswer([fakeThinking()], { stop: "max_tokens" }));
    expect(await failure()).toBe("interrompida");
  });

  it("PDF com conteúdo demais é recusado antes de custar; com senha ou corrompido, o problema é o arquivo", async () => {
    api.reply({ tokens: 80_001 }, { status: 400, error: "invalid_request_error", message: "messages.0.content.0.pdf.source.base64.data: The PDF specified is password protected." });
    expect(await failure({ file: { kind: "pdf", base64: "JVBERi0=" } })).toBe("arquivo_grande");
    expect(await failure({ file: { kind: "pdf", base64: "JVBERi0=" } })).toBe("arquivo");
    expect(api.requests.map((r) => /count_tokens/.test(r.path))).toEqual([true, true]);
  });

  it("só culpa o arquivo quando a API fala dele: outro pedido recusado é defeito daqui", async () => {
    const refused = (message: string) => ({ status: 400, error: "invalid_request_error", message });
    const [image, text] = [{ kind: "imagem", mediaType: "image/png", base64: "iVBO" } as const, { kind: "texto", text: "a" } as const];
    api.reply(refused("messages.0.content.0.image.source.base64: Could not process image"), refused("fallbacks: unknown field"), refused("the document is invalid"), { status: 413, error: "request_too_large" });
    expect([await failure({ file: image }), await failure({ file: image }), await failure({ file: text }), await failure({ file: text })]).toEqual(["arquivo", "fora_do_ar", "fora_do_ar", "arquivo_grande"]);
  });
});

describe("o que a falha já custou", () => {
  it("recusa, resposta vazia e queda no meio levam o gasto; a pergunta que nem saiu, zero", async () => {
    const usage = { input_tokens: 3000, output_tokens: 100, searches: 1 };
    api.reply(fakeAnswer([fakeText("Bem")], { stop: "refusal", usage }), fakeAnswer([fakeThinking()], { stop: "max_tokens", usage }));
    const whole = { searches: 1, costMicros: 6_000 + 1_000 + 10_000 };
    expect([(await failed()).spent, (await failed()).spent]).toEqual([whole, whole]);
    // Caiu no meio: a API não chega a dizer quanto escreveu. Entram a leitura e as pesquisas vistas.
    api.reply(fakeAnswer([fakeSearch("a"), fakeSearch("b"), fakeText("Começo")], { corta: true, usage }));
    expect((await failed()).spent).toEqual({ searches: 2, costMicros: 6_000 + 10 + 20_000 });
    api.reply(...Array.from({ length: 3 }, () => ({ status: 529, error: "overloaded_error" })));
    expect((await failed()).spent).toEqual({ searches: 0, costMicros: 0 });
  });

  it("caiu depois de uma pausa: a primeira parte também entra", async () => {
    api.reply(fakeAnswer([fakeSearch("a"), fakeResults(RECEITA)], { stop: "pause_turn", usage: { searches: 1 } }), ...Array.from({ length: 3 }, () => ({ status: 500, error: "api_error" })));
    expect(await failed()).toMatchObject({ reason: "fora_do_ar", spent: { searches: 1, costMicros: 2_000 + 2_000 + 10_000 } });
  });

  it("o filtro parou a primeira tentativa e a reserva respondeu: as duas são cobradas", async () => {
    const attempt = (type: string, output_tokens: number) => ({ type, model: "claude-sonnet-5-6", input_tokens: 1000, output_tokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null });
    api.reply(fakeAnswer([fakeText("Certo.")], { usage: { input_tokens: 1000, output_tokens: 200, iterations: [attempt("message", 50), attempt("fallback_message", 200)] } }));
    expect((await ask()).done.spent).toEqual({ searches: 0, costMicros: 2 * 2_000 + 500 + 2_000 });
  });
});

describe("modelo", () => {
  it("o combinado, ou outro da lista de preços; nome desconhecido não vale", () => {
    expect(assistantModel()).toBe("claude-sonnet-5-6");
    vi.stubEnv("INTEROS_ASSISTANT_MODEL", "claude-opus-5-6");
    expect(assistantModel()).toBe("claude-opus-5-6");
    vi.stubEnv("INTEROS_ASSISTANT_MODEL", "outro-modelo");
    expect(assistantModel()).toBe("claude-sonnet-5-6");
  });
});
