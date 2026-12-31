"use server";
/** Actions do carnê (src/server/finance/carne.ts). A emissão de cada boleto é a de «Emitir no banco» (actions.ts). */
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/domain/types";
import { can, failAction, PermissionError, requirePermission } from "@/server/auth/session";
import { assertContractAccess, canSeeFinanceValues } from "./access";
import { prepareCarne, previewCarne, undoCarne, type CarnePreview } from "./carne";
import { carneSchema, undoCarneSchema } from "./schemas";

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
