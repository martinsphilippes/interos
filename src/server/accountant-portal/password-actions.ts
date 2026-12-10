"use server";
/**
 * Portal do Contador — senha da própria pessoa, sem e-mail: criar no primeiro acesso (depois da senha provisória
 * definida pela Intercert em Administração › Parceiros) ou seguir com a provisória, e trocar em Perfil e segurança (com
 * a senha atual). As regras ficam em src/server/partners/service.ts (changeOwnPartnerPassword e
 * keepProvisionalPartnerPassword).
 */
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { failAction } from "../auth/errors";
import { createPartnerSession, requirePortalPermission } from "../auth/partner-session";
import { changeOwnPartnerPassword, keepProvisionalPartnerPassword } from "../partners/service";

const passwordSchema = z.object({ password: z.string().max(200), currentPassword: z.string().max(200).optional() });

export async function savePortalPasswordAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const ctx = await requirePortalPermission("contador.perfil.senha");
    const data = passwordSchema.parse(input);
    const outcome = await changeOwnPartnerPassword(ctx.user, ctx.office, data, { issuedAtMs: ctx.issuedAtMs });
    // Gravar a senha encerrou todas as sessões da pessoa, inclusive esta: o cookie deste navegador é reemitido (hora de
    // agora, depois do corte) para ela seguir sem entrar de novo. As outras sessões continuam encerradas. Quem só repetiu
    // a provisória não encerrou nada e segue com o cookie que já tem: reemitir faria valer de novo uma sessão cortada no
    // meio do pedido (a Intercert definindo outra provisória).
    if (outcome === "changed") await createPartnerSession(ctx.user.id, ctx.office.id, { via: ctx.via, remember: ctx.remember });
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível salvar a senha", "portal-contador");
  }
}

/** "Continuar com a senha atual" no primeiro acesso: segue com a senha provisória (a senha e as sessões não mudam). */
export async function keepPortalPasswordAction(): Promise<ActionResult<null>> {
  try {
    const ctx = await requirePortalPermission("contador.perfil.senha");
    await keepProvisionalPartnerPassword(ctx.user, ctx.office, { issuedAtMs: ctx.issuedAtMs });
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível continuar", "portal-contador");
  }
}
