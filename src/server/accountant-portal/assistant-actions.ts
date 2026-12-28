"use server";
/**
 * Portal do Contador — ações do Assistente de IA (seção 8.7), fora a pergunta, que é uma rota (assistant-http.ts). O
 * escritório é SEMPRE o da sessão; o `officeId` da tela só serve para recusar quando ele mudou em outra aba.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { failAction } from "../auth/errors";
import { requirePortalPermission, type PartnerContext } from "../auth/partner-session";
import { changeChat, rateAnswer, removeChat } from "../partners/assistant";
import type { PartnerActor } from "../partners/service";

const PATH = "/portal-contador/assistente";
const id = z.string().trim().min(1).max(300);
const officeOf = z.object({ officeId: id }).passthrough();
const chatOf = z.object({ chatId: id });
const changeOf = z.discriminatedUnion("kind", [z.object({ kind: z.literal("nome"), title: z.string().max(500) }), z.object({ kind: z.literal("compartilhar"), shared: z.boolean() })]);
const actorOf = (ctx: PartnerContext): PartnerActor => ({ kind: "parceiro", id: ctx.user.id, name: ctx.user.name });

/** Muda o nome da própria conversa, ou compartilha com o escritório. */
export async function changeChatAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.assistente.perguntar", { officeId });
    await changeChat(ctx.office.id, chatOf.parse(input).chatId, changeOf.parse(input), actorOf(ctx));
    revalidatePath(PATH);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível mudar a conversa", "portal-contador");
  }
}

/** Exclui a própria conversa; o responsável, também as compartilhadas pelos outros. */
export async function removeChatAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.assistente.perguntar", { officeId });
    await removeChat(ctx.office.id, chatOf.parse(input).chatId, { shared: ctx.role === "responsavel" }, actorOf(ctx));
    // Sem `revalidatePath`: a tela mostraria "não encontrada" por um instante, antes de sair da conversa e se atualizar.
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível excluir a conversa", "portal-contador");
  }
}

/** "A resposta ajudou?" e, se não, o que faltou. */
export async function rateAnswerAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.assistente.perguntar", { officeId });
    const { turnId, ...rating } = z.object({ turnId: id, helpful: z.boolean(), feedback: z.string().max(5000).optional() }).parse(input);
    await rateAnswer(ctx.office, turnId, rating, actorOf(ctx));
    revalidatePath(PATH);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível guardar a avaliação", "portal-contador");
  }
}
