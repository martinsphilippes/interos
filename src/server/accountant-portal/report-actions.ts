"use server";
/**
 * Portal do Contador — ações da tela Relatórios (seção 8.3). O escritório é SEMPRE o da sessão; o `officeId` da tela só
 * serve para recusar quando o escritório ativo mudou em outra aba.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { REPORT_KINDS } from "@/domain/partners/office-reports";
import { failAction } from "../auth/errors";
import { requirePortalPermission, type PartnerContext } from "../auth/partner-session";
import { sendReportToMe, setReportSubscription } from "../partners/reports";
import type { PartnerActor } from "../partners/service";

const PATH = "/portal-contador/relatorios";
const officeOf = z.object({ officeId: z.string().trim().min(1).max(200) }).passthrough();
const kindOf = z.object({ kind: z.enum(REPORT_KINDS) });
const switchOf = kindOf.extend({ active: z.boolean() });
const actorOf = (ctx: PartnerContext): PartnerActor => ({ kind: "parceiro", id: ctx.user.id, name: ctx.user.name });

/** Liga ou desliga um relatório da própria pessoa. */
export async function setMyReportAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.relatorios.receber", { officeId });
    const { kind, active } = switchOf.parse(input);
    await setReportSubscription(ctx.office.id, ctx.user.id, kind, active, actorOf(ctx));
    revalidatePath(PATH);
    revalidatePath("/portal-contador");
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível mudar o relatório", "portal-contador");
  }
}

/** Liga ou desliga um relatório de outra pessoa do escritório. */
export async function setPersonReportAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.relatorios.configurar", { officeId });
    const { kind, active, personId } = switchOf.extend({ personId: z.string().trim().min(1).max(200) }).parse(input);
    await setReportSubscription(ctx.office.id, personId, kind, active, actorOf(ctx));
    revalidatePath(PATH);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível mudar quem recebe", "portal-contador");
  }
}

/** Manda agora, para a própria pessoa, o relatório com os dados deste momento. */
export async function sendMyReportAction(input: unknown): Promise<ActionResult<{ email: string }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.relatorios.receber", { officeId });
    return { ok: true, data: await sendReportToMe(ctx, kindOf.parse(input).kind) };
  } catch (error) {
    return failAction(error, "Não foi possível enviar o e-mail", "portal-contador");
  }
}
