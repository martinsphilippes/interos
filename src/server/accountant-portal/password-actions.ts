"use server";
/**
 * Portal do Contador — senha da própria pessoa, sem e-mail: criar no primeiro acesso (depois da senha provisória
 * definida pela Intercert em Administração › Parceiros) ou trocar em Perfil e segurança (com a senha atual). As regras
 * ficam em src/server/partners/service.ts (changeOwnPartnerPassword).
 */
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { failAction } from "../auth/errors";
import { createPartnerSession, requirePortalPermission } from "../auth/partner-session";
import { changeOwnPartnerPassword } from "../partners/service";

const passwordSchema = z.object({ password: z.string().max(200), currentPassword: z.string().max(200).optional() });

export async function savePortalPasswordAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const ctx = await requirePortalPermission("contador.perfil.senha");
    const data = passwordSchema.parse(input);
    await changeOwnPartnerPassword(ctx.user, ctx.office, data, { issuedAtMs: ctx.issuedAtMs });
    // Gravar a senha encerrou todas as sessões da pessoa, inclusive esta: o cookie deste navegador é reemitido (hora de
    // agora, depois do corte) para ela seguir sem entrar de novo. As outras sessões continuam encerradas.
    await createPartnerSession(ctx.user.id, ctx.office.id, { via: ctx.via, remember: ctx.remember });
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível salvar a senha", "portal-contador");
  }
}
