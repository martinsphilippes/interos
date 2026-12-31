"use server";
/**
 * Actions do carnê: de um contrato (./carne.ts, a emissão de cada boleto é a de «Emitir no banco») e da tela «Carnês»,
 * que emite vários pela fila (./carne-batch.ts).
 */
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { ActionResult } from "@/domain/types";
import { can, failAction, PermissionError, requireAlso, requirePermission } from "@/server/auth/session";
import { assertContractAccess, canSeeFinanceValues } from "./access";
import { prepareCarne, previewCarne, undoCarne, type CarnePreview } from "./carne";
import {
  clearCarneQueue,
  continueCarne,
  dismissCarneFailure,
  pauseCarneQueue,
  previewCarneBatch,
  queueCarnes,
  resumeCarneQueue,
  runCarneQueue,
  setCarnePrinted,
  type CarneBatchPreview,
} from "./carne-batch";
import { carneBatchPreviewSchema, carneBatchSchema, carnePrintedSchema, carneQueueSchema, carneSchema, undoCarneSchema } from "./schemas";

const PAGE = "/financeiro/carnes";
/** Tempo para começar boletos depois da resposta da tela (a página tem 5 minutos); o que sobra sai no agendador. */
const AFTER_RESPONSE_MS = 200_000;

function emitAfterResponse() {
  after(() => runCarneQueue(AFTER_RESPONSE_MS).catch((error) => console.error("[carnes] fila de emissão", error)));
}

/** Folhas do carnê antes de gerar. Só leitura. */
export async function previewCarneAction(input: unknown): Promise<ActionResult<CarnePreview>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    if (!canSeeFinanceValues(user)) throw new PermissionError("O carnê mostra os valores: exige «Visualizar valores».", "financeiro.valores.ver");
    const data = carneSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    return { ok: true, data: await previewCarne(data) };
  } catch (error) {
    return failAction(error, "Não foi possível montar o carnê");
  }
}

/** Cria as mensalidades que faltam e marca as folhas; a tela emite os boletos em seguida e atualiza no fim. */
export async function prepareCarneAction(input: unknown): Promise<ActionResult<Awaited<ReturnType<typeof prepareCarne>>>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.gerar");
    if (!can(user, "financeiro.cobrancas.boleto.emitir")) throw new PermissionError("Gerar o carnê emite boletos: exige «Emitir o boleto no banco».", "financeiro.cobrancas.boleto.emitir");
    if (!canSeeFinanceValues(user)) throw new PermissionError("O carnê mostra os valores: exige «Visualizar valores».", "financeiro.valores.ver");
    const data = carneSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    return { ok: true, data: await prepareCarne(data, { id: user.id, name: user.name }) };
  } catch (error) {
    return failAction(error, "Não foi possível gerar o carnê");
  }
}

export async function undoCarneAction(input: unknown): Promise<ActionResult<{ count: number }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    const data = undoCarneSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const count = await undoCarne(data.contractId, data.carneId, { id: user.id, name: user.name });
    revalidatePath("/financeiro", "layout");
    return { ok: true, data: { count } };
  } catch (error) {
    return failAction(error, "Não foi possível desfazer o carnê");
  }
}

// ---------------------------------------------------------------------------
// Tela «Carnês»
// ---------------------------------------------------------------------------

/** O que sai para cada cliente marcado, antes de gerar. Só leitura. */
export async function previewCarneBatchAction(input: unknown): Promise<ActionResult<CarneBatchPreview>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    requireAlso(user, "financeiro.valores.ver");
    return { ok: true, data: await previewCarneBatch(user, carneBatchPreviewSchema.parse(input)) };
  } catch (error) {
    return failAction(error, "Não foi possível montar os carnês");
  }
}

/** «Gerar carnês»: entra na fila e já começa a emitir; com a tela fechada, continua. */
export async function queueCarnesAction(input: unknown): Promise<ActionResult<{ queued: number }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.gerar");
    requireAlso(user, "financeiro.cobrancas.boleto.emitir");
    requireAlso(user, "financeiro.valores.ver");
    const result = await queueCarnes(user, carneBatchSchema.parse(input));
    if (result.queued > 0) emitAfterResponse();
    revalidatePath(PAGE);
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível gerar os carnês");
  }
}

/** Comandos da fila. `andar`: a tela aberta viu a fila esperando o agendador e começa outra rodada. */
export async function carneQueueAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    const { command } = carneQueueSchema.parse(input);
    if (command === "parar") await pauseCarneQueue({ id: user.id, name: user.name });
    if (command === "esvaziar") await clearCarneQueue();
    if (command === "continuar") await resumeCarneQueue();
    if (command === "continuar" || command === "andar") emitAfterResponse();
    revalidatePath(PAGE);
    return { ok: true, data: undefined };
  } catch (error) {
    return failAction(error, "Não foi possível mudar a fila");
  }
}

/** «Emitir o que falta» de um carnê que parou no meio. */
export async function continueCarneAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    const { contractId, carneId } = undoCarneSchema.parse(input);
    await assertContractAccess(user, contractId, "financeiro.cobrancas");
    await continueCarne(contractId, carneId, { id: user.id, name: user.name });
    emitAfterResponse();
    revalidatePath(PAGE);
    return { ok: true, data: undefined };
  } catch (error) {
    return failAction(error, "Não foi possível emitir o que falta");
  }
}

export async function setCarnePrintedAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    const { contractId, carneId, printed } = carnePrintedSchema.parse(input);
    await assertContractAccess(user, contractId, "financeiro.cobrancas");
    await setCarnePrinted(contractId, carneId, printed, { id: user.id, name: user.name });
    revalidatePath(PAGE);
    return { ok: true, data: undefined };
  } catch (error) {
    return failAction(error, "Não foi possível marcar o carnê");
  }
}

export async function dismissCarneFailureAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    const { contractId } = undoCarneSchema.pick({ contractId: true }).parse(input);
    await assertContractAccess(user, contractId, "financeiro.cobrancas");
    await dismissCarneFailure(contractId);
    revalidatePath(PAGE);
    return { ok: true, data: undefined };
  } catch (error) {
    return failAction(error, "Não foi possível tirar o aviso");
  }
}
