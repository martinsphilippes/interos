import "server-only";
/**
 * Portal do Contador — Assistente de IA (seção 8.7): a pergunta chega num pedido só, com o arquivo, e a resposta sai aos
 * pedaços, uma linha JSON por pedaço. Quem fecha a tela não perde a resposta: o servidor termina e grava.
 */
import { after } from "next/server";
import { z } from "zod";
import { ASSISTANT_FILE_MAX_BYTES, turnView, type AssistantLine } from "@/domain/partners/office-assistant";
import { assistantOn, type QuestionContent } from "../ai/office-assistant";
import { isUserFacingError } from "../auth/errors";
import { OFFICE_CHANGED, type PartnerContext } from "../auth/partner-session";
import { readBodyLimited } from "../files/http";
import { answerTurn, startQuestion, type QuestionStart } from "../partners/assistant";
import { readQuestionFile } from "../partners/assistant-file";

const refuse = (error: string, status = 400) => Response.json({ ok: false, error }, { status });

const id = z.string().trim().min(1).max(300);
const askSchema = z.object({
  /** Escritório que a tela mostrava: nada vai para outro, se ele mudou em outra aba. */
  officeId: id,
  code: z.string().regex(/^[\w-]{16,64}$/),
  chatId: id.optional(),
  clientId: id.optional(),
  question: z.string().max(20_000),
});

/** O arquivo mais a pergunta e as marcas do formulário. */
const MAX_BODY = ASSISTANT_FILE_MAX_BYTES + 100_000;
/** Sem nada de novo por este tempo, uma linha vazia: alguns caminhos cortam a conexão parada. */
const BEAT_MS = 10_000;

export async function askAssistant(ctx: PartnerContext, request: Request): Promise<Response> {
  if (!assistantOn()) return refuse("O assistente ainda não está ligado neste ambiente. Avise a Intercert.", 503);
  const bytes = await readBodyLimited(request, MAX_BODY);
  if (!bytes) return refuse("O arquivo passou do tamanho permitido. Envie só as páginas da dúvida.", 413);
  try {
    const form = await new Response(bytes as BodyInit, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
    const { officeId, ...input } = askSchema.parse(JSON.parse(String(form.get("dados"))));
    if (officeId !== ctx.office.id) return refuse(OFFICE_CHANGED, 409);
    const sent = form.get("arquivo");
    const read = sent && typeof sent !== "string" ? await readQuestionFile(sent.name, Buffer.from(await sent.arrayBuffer())) : undefined;
    const started = await startQuestion(ctx.office, { ...input, file: read?.file }, { kind: "parceiro", id: ctx.user.id, name: ctx.user.name });
    return stream((send) => reply(ctx, started, read?.content, send));
  } catch (error) {
    // Antes do aviso ao usuário: a mensagem do Zod é técnica.
    if (error instanceof z.ZodError || error instanceof SyntaxError || error instanceof TypeError) return refuse("Pergunta inválida. Recarregue a página e tente de novo.");
    if (isUserFacingError(error)) return refuse(error.message);
    console.error("[assistente] a pergunta não foi recebida", error);
    return refuse("Não foi possível perguntar agora. Tente de novo.", 500);
  }
}

async function reply(ctx: PartnerContext, { turn, quota, context }: QuestionStart, content: QuestionContent | undefined, send: (line: AssistantLine) => void): Promise<void> {
  send({ kind: "inicio", chatId: turn.chatId, question: turn.question });
  // Envio repetido: devolve como a pergunta está agora. Se ainda responde, a tela espera e confere.
  if (!context) return send({ kind: "fim", turn: turnView(turn, new Date()), quota });
  const beat = setInterval(() => send({ kind: "espera" }), BEAT_MS);
  try {
    const settled = await answerTurn(ctx.office, turn, context, content, send);
    if (settled.turn) send({ kind: "fim", turn: turnView(settled.turn, new Date()), quota: settled.quota });
  } finally {
    clearInterval(beat);
  }
}

/** Começa o trabalho já e manda cada linha na hora. A função só termina com ele, mesmo que ninguém esteja mais ouvindo. */
function stream(work: (send: (line: AssistantLine) => void) => Promise<void>): Response {
  const encoder = new TextEncoder();
  let gone = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const running = work((line) => {
        if (!gone) controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
      })
        // O banco caiu ao gravar: a linha final não vai, e a tela confere a conversa de novo.
        .catch((error) => console.error("[assistente] a resposta não foi gravada", error))
        .finally(() => {
          if (!gone) controller.close();
        });
      after(() => running);
    },
    cancel() {
      gone = true;
    },
  });
  // "no-transform": sem compactar, que juntaria os pedaços até encher.
  return new Response(body, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" } });
}
