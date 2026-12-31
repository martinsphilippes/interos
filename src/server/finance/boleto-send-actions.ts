"use server";
/**
 * Server Actions da tela «Enviar boletos» (regras e fila em ./boleto-send.ts). As que tocam em cobranças pedem também
 * "Visualizar valores" (a mensagem leva o valor e o código do boleto), e o serviço confere o escopo de cada uma.
 */
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { failAction, requireAlso, requirePermission } from "@/server/auth/session";
import { checkWhatsappSending } from "@/server/integrations/whatsapp-cloud";
import type { ActionResult, CurrentUser, UserRef } from "@/domain/types";
import { whatsappStopText, type WhatsappStopKind } from "@/domain/whatsapp-health";
import {
  checkBoletoTemplates,
  createBoletoTemplates,
  pauseBoletoQueue,
  previewBoletoSend,
  queueBoletoSends,
  resumeBoletoQueue,
  returnBoletoSends,
  runBoletoQueue,
  saveBoletoMetaMessage,
  sendBoletoTest,
  stepDeviceSends,
  type DeviceStepResult,
  type QueueResult,
} from "./boleto-send";
import { saveBoletoText, saveBoletoVariation } from "./boleto-message";
import { billingIdSchema, boletoQueuePausedSchema, boletoTestSchema, boletoTextSchema, boletoVariationSchema, deviceSendStepSchema, queueBoletoSendsSchema, resendBoletosSchema, returnBoletoSendsSchema, zodMessage } from "./schemas";

/** Tempo para começar envios depois da resposta da tela (a página tem 5 minutos); o que sobra sai no agendador. */
const AFTER_RESPONSE_MS = 200_000;

function fail(error: unknown, fallback: string): { ok: false; error: string } {
  if (error instanceof z.ZodError) return { ok: false, error: zodMessage(error) };
  return failAction(error, fallback, "financeiro");
}

const actorOf = (user: CurrentUser): UserRef => ({ id: user.id, name: user.name });
const refreshPage = () => revalidatePath("/financeiro/cobrancas/enviar");

/** Envia a fila depois de responder à tela: o primeiro boleto não espera os 5 minutos do agendador. */
function sendAfterResponse() {
  after(() => runBoletoQueue(AFTER_RESPONSE_MS).catch((error) => console.error("[boletos] fila de envio", error)));
}

/** «Enviar pela Meta»: põe os boletos na fila e já começa a enviar. */
export async function queueBoletoSendsAction(input: unknown): Promise<ActionResult<QueueResult>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.enviar-em-lote");
    requireAlso(user, "financeiro.valores.ver");
    const { billingIds } = queueBoletoSendsSchema.parse(input);
    const result = await queueBoletoSends(user, billingIds);
    if (result.queued > 0) sendAfterResponse();
    refreshPage();
    return { ok: true, data: result };
  } catch (error) {
    return fail(error, "Não foi possível pôr os boletos na fila");
  }
}

/** «Enviar para outro número»: pela Meta, para o número escolhido de cada cliente, mesmo que o boleto já tenha saído. */
export async function resendBoletosAction(input: unknown): Promise<ActionResult<QueueResult>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.enviar-em-lote");
    requireAlso(user, "financeiro.valores.ver");
    const { items } = resendBoletosSchema.parse(input);
    const chosen = new Map(items.map((i) => [i.billingId, i.to]));
    const result = await queueBoletoSends(user, [...chosen.keys()], new Date(), chosen);
    if (result.queued > 0) sendAfterResponse();
    refreshPage();
    return { ok: true, data: result };
  } catch (error) {
    return fail(error, "Não foi possível enviar para o número escolhido");
  }
}

/** «Tirar da fila» e «Tentar de novo»: voltam para «a enviar» (sem ids, a fila inteira). */
export async function returnBoletoSendsAction(input: unknown): Promise<ActionResult<{ count: number }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.enviar-em-lote");
    requireAlso(user, "financeiro.valores.ver");
    const { billingIds } = returnBoletoSendsSchema.parse(input);
    const count = await returnBoletoSends(user, billingIds);
    refreshPage();
    return { ok: true, data: { count } };
  } catch (error) {
    return fail(error, "Não foi possível devolver os boletos para a lista");
  }
}

/** «Pausar» e «Continuar» a fila da Meta. `stop`: por que ela ainda espera. */
export async function setBoletoQueuePausedAction(input: unknown): Promise<ActionResult<{ stop?: string }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.enviar-em-lote");
    requireAlso(user, "financeiro.valores.ver");
    const { paused } = boletoQueuePausedSchema.parse(input);
    let stop: WhatsappStopKind | undefined;
    if (paused) await pauseBoletoQueue(actorOf(user));
    else {
      stop = await resumeBoletoQueue();
      if (!stop) sendAfterResponse();
    }
    refreshPage();
    return { ok: true, data: { stop: stop && whatsappStopText(stop) } };
  } catch (error) {
    return fail(error, "Não foi possível mudar a fila");
  }
}

/** Via do aparelho: guarda o que a pessoa fez com as conversas e separa as próximas. A tela atualiza no fim. */
export async function stepDeviceSendsAction(input: unknown): Promise<ActionResult<DeviceStepResult>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.enviar-em-lote");
    requireAlso(user, "financeiro.valores.ver");
    return { ok: true, data: await stepDeviceSends(user, deviceSendStepSchema.parse(input)) };
  } catch (error) {
    return fail(error, "Não foi possível preparar as conversas");
  }
}

/** O texto que cada via manda para uma cobrança. */
export async function previewBoletoSendAction(input: unknown): Promise<ActionResult<Awaited<ReturnType<typeof previewBoletoSend>>>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.enviar-em-lote");
    requireAlso(user, "financeiro.valores.ver");
    const { billingId } = billingIdSchema.parse(input);
    return { ok: true, data: await previewBoletoSend(user, billingId) };
  } catch (error) {
    return fail(error, "Não foi possível montar a mensagem");
  }
}

/** «Enviar teste»: a mensagem de verdade, com dados inventados, para o celular de quem está testando. */
export async function sendBoletoTestAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.enviar-em-lote");
    const { phone } = boletoTestSchema.parse(input);
    await sendBoletoTest(phone, actorOf(user));
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Não foi possível enviar o teste");
  }
}

/** «Verificar de novo»: pergunta à Meta se o WhatsApp voltou a enviar. `stop`: por que continua parado. */
export async function checkWhatsappSendingAction(): Promise<ActionResult<{ stop?: string }>> {
  try {
    await requirePermission("financeiro.cobrancas.boleto.enviar-em-lote");
    const stop = await checkWhatsappSending(true);
    refreshPage();
    return { ok: true, data: { stop: stop && whatsappStopText(stop) } };
  } catch (error) {
    return fail(error, "Não foi possível conferir o WhatsApp");
  }
}

/** «Editar a mensagem» da via do aparelho: vale para todos que enviam, da próxima conversa em diante. */
export async function saveBoletoTextAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.mensagem.editar");
    const { text } = boletoTextSchema.parse(input);
    await saveBoletoText(text, actorOf(user));
    refreshPage();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Não foi possível salvar a mensagem");
  }
}

/** «Variar as palavras» da via do aparelho: vale para todos que enviam, da próxima conversa em diante. */
export async function setBoletoVariationAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.mensagem.editar");
    const { vary } = boletoVariationSchema.parse(input);
    await saveBoletoVariation(vary, actorOf(user));
    refreshPage();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Não foi possível mudar a variação das palavras");
  }
}

/** «Editar a mensagem» da via da Meta: o texto novo vai para a análise dela, e só sai depois de aprovado. */
export async function saveBoletoMetaTextAction(input: unknown): Promise<ActionResult<Awaited<ReturnType<typeof saveBoletoMetaMessage>>>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.mensagem.editar");
    requireAlso(user, "comunicacao.canais.modelos.editar");
    const { text } = boletoTextSchema.parse(input);
    const saved = await saveBoletoMetaMessage(text, actorOf(user));
    refreshPage();
    revalidatePath("/comunicacao/canais");
    return { ok: true, data: saved };
  } catch (error) {
    return fail(error, "Não foi possível salvar a mensagem");
  }
}

/** «Criar a mensagem na Meta»: manda os modelos dos boletos para a análise (mesma chave dos outros modelos). */
export async function createBoletoTemplatesAction(): Promise<ActionResult<{ created: number; errors: string[] }>> {
  try {
    const user = await requirePermission("comunicacao.canais.modelos.editar");
    const result = await createBoletoTemplates(actorOf(user));
    refreshPage();
    revalidatePath("/comunicacao/canais");
    return { ok: true, data: result };
  } catch (error) {
    return fail(error, "Não foi possível criar a mensagem na Meta");
  }
}

/** «Verificar agora»: lê a resposta da Meta e diz como está cada versão da mensagem. */
export async function checkBoletoTemplatesAction(): Promise<ActionResult<Awaited<ReturnType<typeof checkBoletoTemplates>>>> {
  try {
    await requirePermission("comunicacao.canais.modelos.editar");
    const result = await checkBoletoTemplates();
    refreshPage();
    revalidatePath("/comunicacao/canais");
    return { ok: true, data: result };
  } catch (error) {
    return fail(error, "Não foi possível ler a resposta da Meta");
  }
}
