"use server";
/**
 * Portal do Contador — ações da tela Equipe (só o responsável, decisão D-A1). O escritório é SEMPRE o da sessão; o
 * `officeId` enviado pela tela só serve para recusar quando o escritório ativo mudou em outra aba. P1 e P2 (ninguém muda
 * a própria função nem se desliga) são conferidos no serviço, no estado resultante.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { PARTNER_EXTRAS, PARTNER_ROLES } from "@/domain/partners/types";
import { failAction } from "../auth/errors";
import { requirePortalPermission, type PartnerContext } from "../auth/partner-session";
import { changePartnerMemberRole, endPartnerMembership, invitePartnerMember, resendPartnerInvite, setPartnerMemberExtra, type PartnerActor } from "../partners/service";

const TEAM_PATH = "/portal-contador/equipe";
const officeOf = z.object({ officeId: z.string().trim().min(1).max(200) }).passthrough();
const memberSchema = z.object({ partnerUserId: z.string().trim().min(1).max(200) });
const inviteSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome").max(120),
  email: z.string().trim().email("E-mail inválido").max(200),
  phone: z.string().trim().max(30).optional(),
  role: z.enum(PARTNER_ROLES),
});

const actorOf = (ctx: PartnerContext): PartnerActor => ({ kind: "parceiro", id: ctx.user.id, name: ctx.user.name });

export interface InviteDelivery {
  delivery: string;
  manualUrl: string | null;
}

export async function invitePortalMemberAction(input: unknown): Promise<ActionResult<InviteDelivery>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.equipe.convidar", { officeId });
    const data = inviteSchema.parse(input);
    const outcome = await invitePartnerMember({ officeId: ctx.office.id, ...data }, actorOf(ctx));
    revalidatePath(TEAM_PATH);
    return { ok: true, data: { delivery: outcome.delivery, manualUrl: outcome.manualUrl } };
  } catch (error) {
    return failAction(error, "Não foi possível convidar a pessoa", "portal-contador");
  }
}

export async function resendPortalInviteAction(input: unknown): Promise<ActionResult<InviteDelivery>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.equipe.convidar", { officeId });
    const { partnerUserId } = memberSchema.parse(input);
    const sent = await resendPartnerInvite(ctx.office.id, partnerUserId, actorOf(ctx));
    revalidatePath(TEAM_PATH);
    return { ok: true, data: sent };
  } catch (error) {
    return failAction(error, "Não foi possível reenviar o convite", "portal-contador");
  }
}

export async function changePortalMemberRoleAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.equipe.editar", { officeId });
    const data = memberSchema.extend({ role: z.enum(PARTNER_ROLES) }).parse(input);
    await changePartnerMemberRole(ctx.office.id, data.partnerUserId, data.role, actorOf(ctx));
    revalidatePath(TEAM_PATH);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível mudar a função", "portal-contador");
  }
}

/** Liberar o financeiro do escritório a um operador é do responsável: a Intercert não faz por ele. */
export async function setPortalMemberExtraAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.equipe.editar", { officeId });
    const data = memberSchema.extend({ extra: z.enum(PARTNER_EXTRAS), on: z.boolean() }).parse(input);
    await setPartnerMemberExtra(ctx.office.id, data.partnerUserId, data.extra, data.on, actorOf(ctx));
    revalidatePath(TEAM_PATH);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível mudar o acesso", "portal-contador");
  }
}

export async function endPortalMembershipAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.equipe.desligar", { officeId });
    const data = memberSchema.extend({ reason: z.string().trim().max(500).optional() }).parse(input);
    await endPartnerMembership(ctx.office.id, data.partnerUserId, data.reason, actorOf(ctx));
    revalidatePath(TEAM_PATH);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível desligar a pessoa", "portal-contador");
  }
}
