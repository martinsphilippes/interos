/**
 * Portal do Contador — ConnectInter: as rotas (seção 8.9). As de src/app/api/portal-contador/conversas só conferem a
 * permissão e chamam daqui.
 *
 * O que espera a Meta (mandar, ligar um número, o envio em lote) é rota, e não ação: as ações rodam uma de cada vez no
 * navegador, e uma demorada prenderia as outras.
 */
import { after } from "next/server";
import { z } from "zod";
import { CHATS_IN_VIEWS, CHAT_PAGE, CHAT_TEXT_MAX, CHAT_VIEWS } from "@/domain/partners/office-chat";
import { BATCH_FILTERS, BATCH_MAX, BATCH_TITLE_MAX, DOCUMENT_TITLE_MAX } from "@/domain/partners/office-chat-batch";
import { FIELD_MAX, missingStandards } from "@/domain/partners/office-chat-templates";
import { OFFICE_DEPARTMENTS } from "@/domain/partners/office-clients";
import { dateKey } from "@/lib/format";
import { isInlineMedia } from "@/domain/whatsapp-media";
import { ACCESS_DENIED_MESSAGE, BusinessError } from "../auth/errors";
import { OFFICE_CHANGED, canPortal, type PartnerContext } from "../auth/partner-session";
import { readBodyLimited, storedFileHeaders } from "../files/http";
import { batchSheet } from "../partners/chat/batch-sheet";
import { BATCH_NOT_FOUND, createBatch, resumeBatch, retryBatch, runBatches } from "../partners/chat/batches";
import { findNumbers, ownChannel, turnOn } from "../partners/chat/channels";
import { markRead } from "../partners/chat/organize";
import { sendMessage } from "../partners/chat/send";
import { accountTemplates } from "../partners/chat/templates";
import { CHAT_NOT_FOUND } from "../partners/chat/store";
import { DRIVE_MAX_PART_BYTES, cancelUpload, putPart, startChatUpload } from "../partners/drive";
import { mediaResponse } from "../partners/drive-content";
import { XLSX_TYPE } from "../partners/xml-sheet";
import { chatMessages, chatNews, findChat, findChatFile, getChat, ownMessage, whoOf } from "./chat";
import { batchSheetRows, getBatch } from "./chat-batches";
import { finishAuthorization } from "./chat-connect";
import { chatDriveFiles } from "./chat-drive";
import { channelView, type ConnectReply } from "./chat-settings";
import { actorOf, answer, deliveryFailed, fileError, refuse } from "./http";
import { scopeOf } from "./scope";

const TAG = "connectinter";
const CHAT_BACK = { href: "/portal-contador/conversas", label: "Voltar às conversas" };
const BATCH_BACK = { href: "/portal-contador/conversas/envios", label: "Voltar aos envios" };

export const chatError = (request: Request, status: number, message: string): Response => fileError(request, status, message, CHAT_BACK);

const id = z.string().trim().min(1).max(300);
/** Do clique, para repetir sem mandar duas vezes. */
const requestId = z.string().trim().min(8).max(100);
const instant = z.string().regex(/^\d{4}-\d{2}-\d{2}T[\d:.]{8,15}Z$/);

/** O corpo conferido, se o escritório da tela ainda é o da sessão. */
async function bodyOf<T>(ctx: PartnerContext, request: Request, schema: z.ZodType<T & { officeId: string }>, invalid: string): Promise<{ data: T } | { response: Response }> {
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return { response: refuse(invalid) };
  return body.data.officeId === ctx.office.id ? { data: body.data } : { response: refuse(OFFICE_CHANGED, 409) };
}

/** Os filtros do endereço, se o escritório da tela ainda é o da sessão. */
function queryOf<T>(ctx: PartnerContext, request: Request, schema: z.ZodType<T>): { data: T } | { response: Response } {
  const params = new URL(request.url).searchParams;
  if (params.get("escritorio") !== ctx.office.id) return { response: refuse(OFFICE_CHANGED, 409) };
  const query = schema.safeParse(Object.fromEntries([...params].filter(([, v]) => v)));
  return query.success ? { data: query.data } : { response: refuse("Endereço inválido. Recarregue a página.") };
}

// ---------------------------------------------------------------------------
// Conversas
// ---------------------------------------------------------------------------

const listSchema = z.object({
  aba: z.enum(CHAT_VIEWS).catch("responder"),
  busca: z.string().max(100).optional(),
  departamento: z.enum(OFFICE_DEPARTMENTS).optional().catch(undefined),
  numero: id.optional(),
  linhas: z.coerce.number().int().min(CHAT_PAGE).max(CHATS_IN_VIEWS).catch(CHAT_PAGE),
  conversa: id.optional(),
  pulso: z.string().max(100).optional(),
  /** `1`: também os modelos, as respostas prontas, a equipe e os clientes. */
  casa: z.string().max(5).optional(),
});

/** O que mudou na lista e na conversa aberta desde o `pulso` da tela. */
export async function sendChatNews(ctx: PartnerContext, request: Request): Promise<Response> {
  const query = queryOf(ctx, request, listSchema);
  if ("response" in query) return query.response;
  const { aba, busca, departamento, numero, linhas, conversa, pulso, casa } = query.data;
  return answer(TAG, "Não foi possível carregar as conversas.", () => chatNews(scopeOf(ctx), { view: aba, q: busca, department: departamento, channelId: numero, limit: linhas, chatId: conversa, pulse: pulso, home: casa === "1" }));
}

/** A conversa e as mensagens novas ou, com `?antes=`, uma página das mais antigas. */
export async function sendChat(ctx: PartnerContext, request: Request, chatId: string): Promise<Response> {
  const query = queryOf(ctx, request, z.object({ antes: instant.optional() }));
  if ("response" in query) return query.response;
  const scope = scopeOf(ctx);
  const { antes } = query.data;
  return answer(
    TAG,
    "Não foi possível carregar as mensagens.",
    async () => {
      const chat = antes ? await findChat(scope, chatId) : await getChat(scope, chatId);
      if (!chat) throw new BusinessError(CHAT_NOT_FOUND);
      return "chat" in chat ? chat : chatMessages(scope, chat, antes);
    },
    () => 404,
  );
}

const messageSchema = z.object({
  officeId: id,
  requestId,
  text: z.string().max(CHAT_TEXT_MAX + 1).optional(),
  quoteId: id.optional(),
  uploadId: id.optional(),
  driveFileId: id.optional(),
  templateId: id.optional(),
  values: z.array(z.string().max(FIELD_MAX + 1)).max(20).optional(),
  again: id.optional(),
});

/** Manda uma mensagem e devolve como ela ficou: a recusa da Meta vem nela, com o motivo. */
export async function postMessage(ctx: PartnerContext, request: Request, chatId: string): Promise<Response> {
  const body = await bodyOf(ctx, request, messageSchema, "A mensagem chegou incompleta. Tente de novo.");
  if ("response" in body) return body.response;
  return answer(TAG, "Não foi possível mandar a mensagem.", async () => ownMessage(scopeOf(ctx), await sendMessage(ctx.office.id, { ...body.data, chatId }, whoOf(ctx))));
}

/** Quem abriu, leu. */
export async function readChat(ctx: PartnerContext, request: Request, chatId: string): Promise<Response> {
  const body = await bodyOf(ctx, request, z.object({ officeId: id }), "Pedido inválido.");
  return "response" in body ? body.response : answer(TAG, "Não foi possível marcar como lida.", () => markRead(ctx.office.id, chatId, whoOf(ctx)));
}

// ---------------------------------------------------------------------------
// Arquivos
// ---------------------------------------------------------------------------

const uploadSchema = z.object({ officeId: id, name: z.string().min(1).max(300), size: z.number().int().positive(), sha256: z.string().max(80) });

export async function openAttachment(ctx: PartnerContext, request: Request): Promise<Response> {
  const body = await bodyOf(ctx, request, uploadSchema, "Dados do arquivo inválidos.");
  return "response" in body ? body.response : answer(TAG, "Não foi possível começar o envio.", () => startChatUpload(ctx.office.id, body.data, actorOf(ctx)));
}

export async function receiveAttachmentPart(ctx: PartnerContext, request: Request, fileId: string): Promise<Response> {
  const part = new URL(request.url).searchParams.get("parte") ?? "";
  if (!/^\d{1,3}$/.test(part)) return refuse("Parte do arquivo inválida.");
  const bytes = await readBodyLimited(request, DRIVE_MAX_PART_BYTES);
  if (!bytes) return refuse("Parte do arquivo maior que o permitido.", 413);
  return answer(TAG, "Não foi possível guardar esta parte do arquivo.", () => putPart(ctx.office.id, fileId, Number(part), bytes, actorOf(ctx)));
}

export const cancelAttachment = (ctx: PartnerContext, fileId: string): Promise<Response> => answer(TAG, "Não foi possível cancelar o envio.", () => cancelUpload(ctx.office.id, fileId, actorOf(ctx)));

/** Arquivos do DriveInter para escolher: os dos clientes da conversa ou, com `?todos=1`, os de todos. */
export async function sendDriveChoice(ctx: PartnerContext, request: Request, chatId: string): Promise<Response> {
  if (!canPortal(ctx, "contador.documentos.ver")) return refuse(ACCESS_DENIED_MESSAGE, 403);
  const query = queryOf(ctx, request, z.object({ busca: z.string().max(100).optional(), todos: z.string().optional() }));
  if ("response" in query) return query.response;
  return answer(
    TAG,
    "Não foi possível carregar os arquivos.",
    async () => {
      const found = await chatDriveFiles(scopeOf(ctx), ctx.office, chatId, { q: query.data.busca, everyone: query.data.todos === "1" });
      if (!found) throw new BusinessError(CHAT_NOT_FOUND);
      return found;
    },
    () => 404,
  );
}

/** O arquivo de uma mensagem. Só imagem, áudio, vídeo e PDF abrem no navegador; o resto, e `?download=1`, baixa. */
export async function sendChatFile(ctx: PartnerContext, request: Request, messageId: string): Promise<Response> {
  try {
    const file = await findChatFile(scopeOf(ctx), messageId);
    if (!file) return chatError(request, 404, "Arquivo não encontrado: ele pode ter sido excluído.");
    return await mediaResponse(file, request, new URL(request.url).searchParams.get("download") === "1" || !isInlineMedia(file.mimeType));
  } catch (error) {
    return deliveryFailed(TAG, request, error, "Não foi possível abrir o arquivo. Tente de novo.", CHAT_BACK);
  }
}

// ---------------------------------------------------------------------------
// Envios em lote
// ---------------------------------------------------------------------------

/** Quanto se manda logo depois do clique; o resto segue na rotina de cinco em cinco minutos. */
const RUN_MS = 180_000;
const runAfter = (batchId: string) =>
  after(async () => {
    try {
      await runBatches({ batchId, deadline: Date.now() + RUN_MS });
    } catch (error) {
      console.error(`[${TAG}] o envio ${batchId} parou no meio e continua na rotina`, error);
    }
  });

const orderSchema = z.object({
  officeId: id,
  requestId,
  channelId: id,
  kind: z.enum(["documentos", "aviso"]),
  title: z.string().max(BATCH_TITLE_MAX * 2),
  templateId: id.optional(),
  typed: z.array(z.string().max(FIELD_MAX + 1).nullable()).max(20).optional(),
  later: z.boolean().optional(),
  forced: z.array(id).max(BATCH_MAX).optional(),
  lines: z
    .array(z.object({ clientIds: z.array(id).min(1).max(5000), contact: id, docs: z.array(z.object({ fileId: id, title: z.string().max(DOCUMENT_TITLE_MAX * 2) })).max(BATCH_MAX).optional() }))
    .min(1)
    .max(BATCH_MAX),
});

/** Põe o envio na fila e começa a mandar. Fechar a tela não interrompe. */
export async function postBatch(ctx: PartnerContext, request: Request): Promise<Response> {
  const body = await bodyOf(ctx, request, orderSchema, "O envio chegou incompleto. Confira a revisão de novo.");
  if ("response" in body) return body.response;
  return answer(TAG, "Não foi possível fazer o envio.", async () => {
    const batch = await createBatch(ctx.office.id, body.data, whoOf(ctx));
    if (!body.data.later) runAfter(batch.id);
    return batch;
  });
}

const batchQuery = z.object({ situacao: z.enum(BATCH_FILTERS).optional().catch(undefined), busca: z.string().max(100).optional(), pagina: z.coerce.number().int().min(1).max(BATCH_MAX).catch(1) });

export async function sendBatch(ctx: PartnerContext, request: Request, batchId: string): Promise<Response> {
  const query = queryOf(ctx, request, batchQuery);
  if ("response" in query) return query.response;
  const { situacao, busca, pagina } = query.data;
  return answer(
    TAG,
    "Não foi possível carregar o envio.",
    async () => {
      const batch = await getBatch(scopeOf(ctx), batchId, { filter: situacao, q: busca, page: pagina });
      if (!batch) throw new BusinessError(BATCH_NOT_FOUND);
      return batch;
    },
    () => 404,
  );
}

/** continuar: o que parou, ou o que estava marcado para depois · reenviar: o que não foi, ou o que está sem confirmação. */
export async function changeBatch(ctx: PartnerContext, request: Request, batchId: string): Promise<Response> {
  const body = await bodyOf(ctx, request, z.object({ officeId: id, kind: z.enum(["continuar", "reenviar"]), which: z.enum(["falhou", "incerta"]).optional() }), "Pedido inválido.");
  if ("response" in body) return body.response;
  return answer(TAG, "Não foi possível continuar o envio.", async () => {
    const result = body.data.kind === "continuar" ? await resumeBatch(ctx.office.id, batchId) : await retryBatch(ctx.office.id, batchId, body.data.which);
    runAfter(batchId);
    return result ?? null;
  });
}

export async function sendBatchSheet(ctx: PartnerContext, request: Request, batchId: string): Promise<Response> {
  try {
    const found = await batchSheetRows(scopeOf(ctx), batchId);
    if (!found) return fileError(request, 404, "Envio não encontrado.", BATCH_BACK);
    const content = await batchSheet(found.rows);
    return new Response(new Uint8Array(content), { headers: storedFileHeaders({ name: `envio-${dateKey(found.batch.createdAt)}.xlsx`, mimeType: XLSX_TYPE, size: content.byteLength }, true) });
  } catch (error) {
    return deliveryFailed(TAG, request, error, "Não foi possível montar a planilha. Tente de novo.", BATCH_BACK);
  }
}

// ---------------------------------------------------------------------------
// Números
// ---------------------------------------------------------------------------

/** Com o código que a página da Meta devolveu, acha os números da conta. Nenhum é ligado ainda. */
export async function searchNumbers(ctx: PartnerContext, request: Request): Promise<Response> {
  const body = await bodyOf(ctx, request, z.object({ officeId: id, code: z.string().min(10).max(4000), state: z.string().min(1).max(200) }), "A Meta não devolveu a autorização. Clique em Ligar um número e tente de novo.");
  if ("response" in body) return body.response;
  return answer(TAG, "Não foi possível ler os números da conta.", async () => {
    const authorization = await finishAuthorization(ctx.office.id, body.data);
    return (await findNumbers(ctx.office.id, authorization, actorOf(ctx))).map(channelView);
  });
}

export async function connectNumber(ctx: PartnerContext, request: Request): Promise<Response> {
  const body = await bodyOf(ctx, request, z.object({ officeId: id, id, history: z.boolean().default(false), pin: z.string().regex(/^\d{6}$/).optional() }), "O código tem seis números.");
  if ("response" in body) return body.response;
  const { id: channelId, history, pin } = body.data;
  return answer(TAG, "Não foi possível ligar o número.", async (): Promise<ConnectReply> => {
    const result = await turnOn(ctx.office.id, channelId, { history, pin }, actorOf(ctx));
    if (result.state !== "ligado") return result;
    return { ...result, templates: missingStandards(await accountTemplates(await ownChannel(ctx.office.id, channelId))).length };
  });
}
