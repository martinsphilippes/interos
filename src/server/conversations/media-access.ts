import "server-only";
/**
 * Quem pode anexar e abrir os arquivos das conversas (rotas /api/conversas/…). Separado de media.ts, que também roda
 * fora de requisição (agendador e serviços).
 */
import { getById } from "@/server/db";
import { can } from "@/server/auth/permissions";
import { BusinessError, PermissionError } from "@/server/auth/error-classes";
import { isUserFacingError } from "@/server/auth/errors";
import { getOwnedFile } from "@/server/files/store";
import { getWhatsappSending } from "@/server/integrations/whatsapp-credentials";
import { unreachableReason } from "@/domain/conversations";
import { COLLECTIONS, type Billing, type Communication, type Conversation, type CurrentUser, type StoredFile } from "@/domain/types";
import { isBillingMessageOf, isSentBoleto, loadConversationInScope } from "./queries";
import { historyConversationInScope } from "./history";
import { supervisedConversation } from "./supervision";

/** Quem pode anexar: conversa no escopo, do WhatsApp e — se for de outra pessoa — só quem distribui (como no texto). */
export async function assertCanAttach(user: CurrentUser, conversationId: string): Promise<Conversation> {
  const c = await loadConversationInScope(user, conversationId);
  if (!c) throw new BusinessError("Conversa não encontrada");
  if (c.assigneeId && c.assigneeId !== user.id && !can(user, "comunicacao.central.distribuir")) throw new PermissionError("Esta conversa está com outra pessoa: peça a transferência");
  if (c.channel !== "whatsapp") throw new BusinessError("Por enquanto, anexo só no WhatsApp");
  const whatsapp = await getWhatsappSending();
  const unreachable = unreachableReason(c, whatsapp);
  if (unreachable) throw new BusinessError(unreachable);
  if (!whatsapp.connected) throw new BusinessError(`${whatsapp.stop ?? "WhatsApp não conectado."} Envie o arquivo pelo aparelho.`);
  return c;
}

/**
 * A mensagem, para quem pode ver a conversa: na Central, no Histórico ou na Central de Comando (o escopo de cada tela).
 * A cobrança que saiu para o mesmo número não tem conversa: vale na conversa em que aparece. null = não existe ou está
 * fora do escopo (não revela qual).
 */
async function visibleMessage(user: CurrentUser, conversationId: string, communicationId: string): Promise<Communication | null> {
  const [conversation, message] = await Promise.all([getById<Conversation>(COLLECTIONS.conversations, conversationId), getById<Communication>(COLLECTIONS.communications, communicationId)]);
  if (!conversation || !message || (message.conversationId !== conversationId && !isBillingMessageOf(conversation, message))) return null;
  const visible =
    Boolean(await loadConversationInScope(user, conversationId)) ||
    (can(user, "comunicacao.historico.ver") && (await historyConversationInScope(user, conversation))) ||
    (can(user, "comunicacao.supervisao.ver") && Boolean(await supervisedConversation(user, conversationId)));
  return visible ? message : null;
}

/** Arquivo guardado de uma mensagem. null = não existe, ainda não foi baixado ou está fora do escopo. */
export async function openConversationMedia(user: CurrentUser, conversationId: string, communicationId: string): Promise<StoredFile | null> {
  const message = await visibleMessage(user, conversationId, communicationId);
  if (message?.media?.status !== "pronta" || !message.media.fileId) return null;
  const fileId = message.media.fileId;
  const file = (await getOwnedFile({ ownerKind: "conversation_media", ownerId: conversationId, fileId })) ?? (await getOwnedFile({ ownerKind: "sent_document", ownerId: message.id, fileId }));
  return file?.status === "ativo" ? file : null;
}

/**
 * O boleto de uma mensagem que saiu antes de o INTEROS guardar o PDF: gerado de novo, só se a cobrança ainda tem o mesmo
 * boleto daquele envio. Paga também gera (o atendente confere o que o cliente recebeu): aqui não é envio. null = a mensagem não levou boleto ou está fora do escopo.
 */
export async function regenerateSentBoleto(user: CurrentUser, conversationId: string, communicationId: string): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer> } | null> {
  const message = await visibleMessage(user, conversationId, communicationId);
  if (!message?.entityId || message.media || !isSentBoleto(message)) return null;
  const billing = await getById<Billing>(COLLECTIONS.billing, message.entityId);
  const send = billing?.boletoSend;
  if (!billing || send?.communicationId !== message.id || send.ref !== billing.boleto?.nossoNumero) {
    throw new BusinessError("Este boleto foi enviado antes de o INTEROS guardar os anexos, e o boleto da cobrança mudou desde então: não dá mais para gerar o mesmo PDF.");
  }
  const pdf = await (await import("@/server/finance/boleto-pdf")).billingBoletoPdf({ ...billing, status: "aberta" });
  return { name: pdf.fileName, bytes: new Uint8Array(pdf.buffer) };
}

/** Erro das rotas de arquivo da conversa: permissão → 403; regra → 400 com a mensagem; o resto vai para o log. */
export function mediaErrorResponse(error: unknown, fallback: string): Response {
  if (error instanceof PermissionError) return Response.json({ ok: false, error: error.message }, { status: 403 });
  if (isUserFacingError(error)) return Response.json({ ok: false, error: error.message }, { status: 400 });
  console.error(`[conversas] ${fallback}`, error);
  return Response.json({ ok: false, error: fallback }, { status: 500 });
}
