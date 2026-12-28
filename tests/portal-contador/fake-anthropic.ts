/**
 * Servidor falso da API da Anthropic, para testar o assistente sem chave e sem gasto: fala o mesmo formato (eventos SSE)
 * e devolve, na ordem, as respostas combinadas. Guarda cada pedido recebido.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

type Json = Record<string, unknown>;

export interface FakeRequest {
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: Json;
}

/** `corta`: a conexão cai depois do que já saiu. `code`: o motivo que a API detalha dentro do tipo do erro. */
export type FakeReply = { events: Json[]; pauseMs?: number; corta?: boolean } | { status: number; error: string; message?: string; code?: string; headers?: Record<string, string> } | { tokens: number };

export interface FakeSource {
  url: string;
  title: string;
}

/** Um bloco da resposta, já nos eventos em que chega. */
export type FakeBlock = (index: number) => Json[];
const block = (content_block: Json, deltas: Json[]): FakeBlock => (index) => [
  { type: "content_block_start", index, content_block },
  ...deltas.map((delta) => ({ type: "content_block_delta", index, delta })),
  { type: "content_block_stop", index },
];
const pieces = (text: string, size = 12) => text.match(new RegExp(`[\\s\\S]{1,${size}}`, "g")) ?? [];

export const fakeText = (text: string, ...sources: FakeSource[]): FakeBlock =>
  block({ type: "text", text: "", citations: null }, [
    ...sources.map((s) => ({ type: "citations_delta", citation: { type: "web_search_result_location", ...s, cited_text: "trecho", encrypted_index: "x" } })),
    ...pieces(text).map((t) => ({ type: "text_delta", text: t })),
  ]);
export const fakeThinking = (): FakeBlock => block({ type: "thinking", thinking: "", signature: "" }, [{ type: "signature_delta", signature: "x" }]);
export const fakeSearch = (query: string): FakeBlock => block({ type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: {} }, pieces(JSON.stringify({ query }), 7).map((partial_json) => ({ type: "input_json_delta", partial_json })));
export const fakeResults = (...sources: FakeSource[]): FakeBlock =>
  block({ type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: sources.map((s) => ({ type: "web_search_result", ...s, page_age: null, encrypted_content: "x" })) }, []);

export interface FakeUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  searches?: number;
  /** Uma por tentativa, quando um filtro parou a primeira e a API passou para o modelo de reserva. */
  iterations?: Json[];
}

/** Uma resposta inteira. */
export function fakeAnswer(blocks: FakeBlock[], { stop = "end_turn", usage = {}, pauseMs, corta }: { stop?: string; usage?: FakeUsage; pauseMs?: number; corta?: boolean } = {}): FakeReply {
  const { searches = 0, output_tokens = 200, iterations, ...input } = usage;
  const counts = { input_tokens: 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...input };
  return {
    pauseMs,
    corta,
    events: [
      { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { ...counts, output_tokens: 1 } } },
      ...blocks.flatMap((b, i) => b(i)),
      ...(corta
        ? []
        : [
            { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { ...counts, output_tokens, iterations, server_tool_use: { web_search_requests: searches, web_fetch_requests: 0 } } },
            { type: "message_stop" },
          ]),
    ],
  };
}

export interface FakeAnthropic {
  url: string;
  requests: FakeRequest[];
  /** As próximas respostas, na ordem. */
  reply(...replies: FakeReply[]): void;
  /** Esquece os pedidos recebidos e as respostas que sobraram. */
  reset(): void;
  close(): Promise<void>;
}

/** `fallback`: o que responder quando não há resposta combinada (para uso no navegador). */
export async function startFakeAnthropic(port = 0, fallback?: (request: FakeRequest) => FakeReply): Promise<FakeAnthropic> {
  const requests: FakeRequest[] = [];
  const queue: FakeReply[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const request = { path: req.url ?? "", headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Json };
      requests.push(request);
      const reply = queue.shift() ?? fallback?.(request) ?? { status: 500, error: "api_error" };
      if ("tokens" in reply) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: reply.tokens }));
      if ("status" in reply)
        return res.writeHead(reply.status, { "content-type": "application/json", "retry-after-ms": "1", ...reply.headers }).end(JSON.stringify({ type: "error", error: { type: reply.error, message: reply.message ?? "falha combinada", details: reply.code && { error_code: reply.code } } }));
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const event of reply.events) {
        res.write(`event: ${event.type as string}\ndata: ${JSON.stringify(event)}\n\n`);
        if (reply.pauseMs) await new Promise((r) => setTimeout(r, reply.pauseMs));
      }
      if (reply.corta) setTimeout(() => res.destroy(), 20);
      else res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    reply: (...replies) => void queue.push(...replies),
    reset: () => void (queue.splice(0), requests.splice(0)),
    close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(() => resolve()))),
  };
}
