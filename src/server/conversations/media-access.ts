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
import { COLLECTIONS, type Communication, type Conversation, type CurrentUser, type StoredFile } from "@/domain/types";
import { loadConversationInScope } from "./queries";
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
 * Arquivo de uma mensagem, para quem pode ver a conversa: na Central, no Histórico ou na Central de Comando (o escopo de
 * cada tela). null = não existe, ainda não foi baixado ou está fora do escopo (não revela qual).
 */
export async function openConversationMedia(user: CurrentUser, conversationId: string, communicationId: string): Promise<StoredFile | null> {
  const [conversation, message] = await Promise.all([getById<Conversation>(COLLECTIONS.conversations, conversationId), getById<Communication>(COLLECTIONS.communications, communicationId)]);
  if (!conversation || message?.conversationId !== conversationId || message.media?.status !== "pronta" || !message.media.fileId) return null;
  const visible =
    Boolean(await loadConversationInScope(user, conversationId)) ||
    (can(user, "comunicacao.historico.ver") && (await historyConversationInScope(user, conversation))) ||
    (can(user, "comunicacao.supervisao.ver") && Boolean(await supervisedConversation(user, conversationId)));
  if (!visible) return null;
  const file = await getOwnedFile({ ownerKind: "conversation_media", ownerId: conversationId, fileId: message.media.fileId });
  return file?.status === "ativo" ? file : null;
}

/** Erro das rotas de arquivo da conversa: permissão → 403; regra → 400 com a mensagem; o resto vai para o log. */
export function mediaErrorResponse(error: unknown, fallback: string): Response {
  if (error instanceof PermissionError) return Response.json({ ok: false, error: error.message }, { status: 403 });
  if (isUserFacingError(error)) return Response.json({ ok: false, error: error.message }, { status: 400 });
  console.error(`[conversas] ${fallback}`, error);
  return Response.json({ ok: false, error: fallback }, { status: 500 });
}
