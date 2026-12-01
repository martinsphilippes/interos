"use server";
/**
 * Portal do Contador — troca de escritório (seletor do cabeçalho). Reemite o cookie para outro escritório em que a
 * pessoa tem vínculo ativo (ou convidado, que a troca aceita) num escritório ativo, com a MESMA hora de sessão e a
 * mesma escolha de "lembrar meu acesso": trocar de escritório não estende nem renova a sessão.
 */
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { BusinessError, failAction } from "../auth/errors";
import { createPartnerSession, requirePortalPermission } from "../auth/partner-session";
import { recordOfficeSwitch } from "../partners/session-events";
import { activateInvitedMemberships, loginOfficesOf } from "../partners/offices";

const switchSchema = z.object({ officeId: z.string().trim().min(1).max(200) });

export async function switchOfficeAction(input: unknown): Promise<ActionResult<{ officeId: string }>> {
  try {
    const ctx = await requirePortalPermission("contador.visao-geral.trocar-escritorio");
    const { officeId } = switchSchema.parse(input);
    if (officeId === ctx.office.id) return { ok: true, data: { officeId } };
    const target = (await loginOfficesOf(ctx.user.id)).find((c) => c.office.id === officeId);
    if (!target) throw new BusinessError("Você não tem acesso ativo a esse escritório.");
    await activateInvitedMemberships(ctx.user, [target]);
    await createPartnerSession(ctx.user.id, officeId, { via: ctx.via, remember: ctx.remember, issuedAtMs: ctx.issuedAtMs });
    await recordOfficeSwitch(ctx.user, ctx.office, target.office);
    return { ok: true, data: { officeId } };
  } catch (error) {
    return failAction(error, "Não foi possível trocar de escritório", "portal-contador");
  }
}
