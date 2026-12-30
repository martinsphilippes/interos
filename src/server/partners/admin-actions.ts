"use server";
/**
 * Administração › Parceiros — ações da equipe Intercert sobre escritórios, pessoas e carteira do Portal do Contador.
 * Cada uma confere a chave dona no catálogo (src/domain/permissions/admin.ts, tela admin.parceiros); todas estão na
 * trava de sessão (em produção, só com login verificado). As regras ficam em src/server/partners/service.ts.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult, CurrentUser } from "@/domain/types";
import { ASSISTANT_MAX_MONTHLY_QUESTIONS } from "@/domain/partners/office-assistant";
import { XML_NOTES_MAX, XML_NOTES_MIN } from "@/domain/partners/xml-import";
import { CHAT_NUMBERS_MAX } from "@/domain/partners/office-chat";
import { DRIVE_MAX_QUOTA_GB } from "@/domain/partners/office-drive";
import { PARTNER_LINK_CATEGORIES, PARTNER_OFFICE_STATUSES, PARTNER_ROLES } from "@/domain/partners/types";
import { failAction, requirePermission } from "../auth/session";
import {
  changePartnerMemberRole,
  changePartnerOfficeStatus,
  createPartnerClientLink,
  createPartnerOffice,
  endPartnerClientLink,
  endPartnerMembership,
  invitePartnerMember,
  resendPartnerInvite,
  setPartnerMemberPassword,
  setPartnerOfficeSubmodules,
  updatePartnerClientLink,
  updatePartnerOffice,
  type PartnerActor,
} from "./service";
import { approvePartnerRequest, rejectPartnerRequest } from "./requests";

const ADMIN_PATH = "/admin/parceiros";
const actorOf = (user: CurrentUser): PartnerActor => ({ kind: "interno", id: user.id, name: user.name });

function revalidateOffice(id?: string): void {
  revalidatePath(ADMIN_PATH);
  if (id) revalidatePath(`${ADMIN_PATH}/${id}`);
}

const id = z.string().trim().min(1).max(200);
const optionalText = (max: number) => z.string().trim().max(max).optional();
const officeSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do escritório").max(120),
  legalName: optionalText(200),
  document: z.string().trim().min(14, "Informe o CNPJ").max(20),
  email: z.union([z.string().trim().email("E-mail inválido").max(200), z.literal("")]).optional(),
  phone: optionalText(30),
  salesRepId: optionalText(128),
  licenseWindowDays: z.number().int("Janela em dias inteiros").min(1).max(180).optional(),
  driveQuotaGb: z.number().int("Espaço em GB inteiros").min(1).max(DRIVE_MAX_QUOTA_GB).optional(),
  assistantQuestions: z.number().int("Perguntas em número inteiro").min(1).max(ASSISTANT_MAX_MONTHLY_QUESTIONS).optional(),
  xmlNotes: z.number().int("Notas em número inteiro").min(XML_NOTES_MIN).max(XML_NOTES_MAX).optional(),
  chatNumbers: z.number().int("Números de WhatsApp em número inteiro").min(1).max(CHAT_NUMBERS_MAX).optional(),
});

export async function createPartnerOfficeAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await requirePermission("admin.parceiros.criar");
    const data = officeSchema.parse(input);
    const office = await createPartnerOffice(data, actorOf(user));
    revalidateOffice();
    return { ok: true, data: { id: office.id } };
  } catch (error) {
    return failAction(error, "Não foi possível cadastrar o escritório", "parceiros");
  }
}

export async function updatePartnerOfficeAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await requirePermission("admin.parceiros.editar");
    const data = officeSchema.extend({ id }).parse(input);
    await updatePartnerOffice(data.id, data, actorOf(user));
    revalidateOffice(data.id);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível salvar o escritório", "parceiros");
  }
}

const statusSchema = z
  .object({ id, status: z.enum(PARTNER_OFFICE_STATUSES), reason: optionalText(500) })
  .refine((v) => (v.status !== "suspenso" && v.status !== "encerrado") || (v.reason?.length ?? 0) >= 3, { message: "Informe o motivo para suspender ou encerrar.", path: ["reason"] });

export async function changePartnerOfficeStatusAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await requirePermission("admin.parceiros.editar");
    const data = statusSchema.parse(input);
    await changePartnerOfficeStatus(data.id, data.status, data.reason, actorOf(user));
    revalidateOffice(data.id);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível mudar a situação do escritório", "parceiros");
  }
}

export async function updatePartnerSubmodulesAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await requirePermission("admin.parceiros.submodulos.editar");
    const data = z.object({ id, submodules: z.array(z.string().trim().max(60)).max(30) }).parse(input);
    await setPartnerOfficeSubmodules(data.id, data.submodules, actorOf(user));
    revalidateOffice(data.id);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível salvar os submódulos", "parceiros");
  }
}

const memberSchema = z.object({ officeId: id, partnerUserId: id });

export async function invitePartnerMemberAction(input: unknown): Promise<ActionResult<{ delivery: string; manualUrl: string | null; partnerUserId: string; createdPerson: boolean }>> {
  try {
    const user = await requirePermission("admin.parceiros.equipe.convidar");
    const data = z
      .object({ officeId: id, name: z.string().trim().min(2, "Informe o nome").max(120), email: z.string().trim().email("E-mail inválido").max(200), phone: optionalText(30), role: z.enum(PARTNER_ROLES) })
      .parse(input);
    const outcome = await invitePartnerMember(data, actorOf(user));
    revalidateOffice(data.officeId);
    // partnerUserId e createdPerson: para login novo, a tela já abre a senha provisória (primeiro acesso sem e-mail).
    return { ok: true, data: { delivery: outcome.delivery, manualUrl: outcome.manualUrl, partnerUserId: outcome.partnerUserId, createdPerson: outcome.createdPerson } };
  } catch (error) {
    return failAction(error, "Não foi possível convidar a pessoa", "parceiros");
  }
}

export async function resendPartnerInviteAction(input: unknown): Promise<ActionResult<{ delivery: string; manualUrl: string | null }>> {
  try {
    const user = await requirePermission("admin.parceiros.equipe.convidar");
    const data = memberSchema.parse(input);
    const sent = await resendPartnerInvite(data.officeId, data.partnerUserId, actorOf(user));
    revalidateOffice(data.officeId);
    return { ok: true, data: sent };
  } catch (error) {
    return failAction(error, "Não foi possível reenviar o convite", "parceiros");
  }
}

/**
 * Senha provisória da pessoa (primeiro acesso sem e-mail): a Intercert entrega a senha à pessoa, que no primeiro acesso
 * cria a própria ou segue com esta. As regras (equipe, pessoa ativa, troca obrigatória, sessões encerradas) ficam no
 * serviço.
 */
export async function setPartnerMemberPasswordAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await requirePermission("admin.parceiros.equipe.senha");
    const data = memberSchema.extend({ password: z.string().max(200) }).parse(input);
    await setPartnerMemberPassword(data.officeId, data.partnerUserId, data.password, actorOf(user));
    revalidateOffice(data.officeId);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível definir a senha", "parceiros");
  }
}

export async function changePartnerMemberRoleAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await requirePermission("admin.parceiros.equipe.editar");
    const data = memberSchema.extend({ role: z.enum(PARTNER_ROLES) }).parse(input);
    await changePartnerMemberRole(data.officeId, data.partnerUserId, data.role, actorOf(user));
    revalidateOffice(data.officeId);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível mudar a função", "parceiros");
  }
}

export async function endPartnerMembershipAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await requirePermission("admin.parceiros.equipe.desligar");
    const data = memberSchema.extend({ reason: optionalText(500) }).parse(input);
    await endPartnerMembership(data.officeId, data.partnerUserId, data.reason, actorOf(user));
    revalidateOffice(data.officeId);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível desligar a pessoa", "parceiros");
  }
}

const categories = z.array(z.enum(PARTNER_LINK_CATEGORIES)).max(PARTNER_LINK_CATEGORIES.length);

export async function createPartnerClientLinkAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await requirePermission("admin.parceiros.carteira.editar");
    const data = z
      .object({ officeId: id, clientId: id, categories: categories.min(1, "Escolha ao menos uma categoria"), authorizedBy: z.string().trim().min(2, "Informe quem autorizou pelo cliente").max(200) })
      .parse(input);
    await createPartnerClientLink(data, actorOf(user));
    revalidateOffice(data.officeId);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível vincular o cliente", "parceiros");
  }
}

export async function updatePartnerClientLinkAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await requirePermission("admin.parceiros.carteira.editar");
    const data = z
      .object({ officeId: id, clientId: id, categories: categories.min(1, "Escolha ao menos uma categoria").optional(), status: z.enum(["ativo", "suspenso"]).optional(), authorizedBy: optionalText(200) })
      .parse(input);
    await updatePartnerClientLink(data, actorOf(user));
    revalidateOffice(data.officeId);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível alterar o vínculo", "parceiros");
  }
}

export async function endPartnerClientLinkAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await requirePermission("admin.parceiros.carteira.editar");
    const data = z.object({ officeId: id, clientId: id, reason: optionalText(500) }).parse(input);
    await endPartnerClientLink(data, actorOf(user));
    revalidateOffice(data.officeId);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível encerrar o vínculo", "parceiros");
  }
}

const requestSchema = z.object({ officeId: id, requestId: id });

export async function approvePartnerRequestAction(input: unknown): Promise<ActionResult<{ leadId?: string }>> {
  try {
    const user = await requirePermission("admin.parceiros.solicitacoes.decidir");
    const data = requestSchema.extend({ decisionNote: optionalText(1000) }).parse(input);
    const result = await approvePartnerRequest(data.requestId, data.decisionNote, actorOf(user));
    revalidateOffice(data.officeId);
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível aprovar o pedido", "parceiros");
  }
}

export async function rejectPartnerRequestAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await requirePermission("admin.parceiros.solicitacoes.decidir");
    const data = requestSchema.extend({ decisionNote: z.string().trim().min(3, "Informe o motivo da recusa").max(1000), duplicate: z.boolean().default(false) }).parse(input);
    await rejectPartnerRequest(data.requestId, data.decisionNote, data.duplicate, actorOf(user));
    revalidateOffice(data.officeId);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível recusar o pedido", "parceiros");
  }
}
