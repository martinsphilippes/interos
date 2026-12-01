"use server";
/**
 * Portal do Contador — pedidos do escritório à Intercert (seção 7.2): cadastrar cliente (fica aguardando a Intercert,
 * fora do funil) e pedir correção de cadastro (a Intercert aprova antes de gravar). O escritório é sempre o da sessão;
 * o `officeId` da tela só recusa quando o escritório ativo mudou em outra aba.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { failAction } from "../auth/errors";
import { requirePortalPermission, type PartnerContext } from "../auth/partner-session";
import { createCorrectionRequest, createRegistrationRequest } from "../partners/requests";
import type { PartnerActor } from "../partners/service";
import { clientLinkFor, scopeOf } from "./scope";

const CLIENTS_PATH = "/portal-contador/clientes";
const officeOf = z.object({ officeId: z.string().trim().min(1).max(200) }).passthrough();
const text = (max: number) => z.string().trim().max(max).optional();
const actorOf = (ctx: PartnerContext): PartnerActor => ({ kind: "parceiro", id: ctx.user.id, name: ctx.user.name });

const registrationSchema = z.object({
  tradeName: z.string().trim().min(2, "Informe o nome do cliente").max(160),
  legalName: text(200),
  document: z.string().trim().min(11, "Informe o CPF ou CNPJ").max(20),
  contactName: z.string().trim().min(2, "Informe o nome do contato").max(120),
  email: z.union([z.string().trim().email("E-mail inválido").max(200), z.literal("")]).optional(),
  phone: text(30),
  city: text(80),
  state: z
    .string()
    .trim()
    .max(2)
    .optional()
    .refine((v) => !v || /^[A-Za-z]{2}$/.test(v), "UF inválida"),
  note: text(1000),
});

export async function requestClientRegistrationAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.clientes.cadastrar", { officeId });
    const data = registrationSchema.parse(input);
    const request = await createRegistrationRequest(ctx.office.id, { ...data, email: data.email || undefined }, actorOf(ctx));
    revalidatePath(CLIENTS_PATH);
    return { ok: true, data: { id: request.id } };
  } catch (error) {
    return failAction(error, "Não foi possível enviar o cadastro", "portal-contador");
  }
}

const correctionSchema = z.object({
  clientId: z.string().trim().min(1).max(200),
  tradeName: text(160),
  legalName: text(200),
  phone: text(30),
  whatsapp: text(30),
  email: z.union([z.string().trim().email("E-mail inválido").max(200), z.literal("")]).optional(),
  website: text(200),
  address: z
    .object({ street: text(160), number: text(20), complement: text(80), district: text(80), city: text(80), state: text(2), zip: text(12) })
    .optional(),
  note: text(1000),
});

export async function requestClientCorrectionAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.clientes.pedir-correcao", { officeId });
    const { clientId, note, ...requested } = correctionSchema.parse(input);
    // Só de cliente da carteira com a categoria cadastro (o serviço confere de novo).
    if (!(await clientLinkFor(scopeOf(ctx), clientId, "cadastro"))) return { ok: false, error: "Cliente não encontrado na carteira do escritório." };
    const request = await createCorrectionRequest(ctx.office.id, clientId, { ...requested, email: requested.email || undefined }, note, actorOf(ctx));
    revalidatePath(CLIENTS_PATH);
    revalidatePath(`${CLIENTS_PATH}/${clientId}`);
    return { ok: true, data: { id: request.id } };
  } catch (error) {
    return failAction(error, "Não foi possível enviar o pedido de correção", "portal-contador");
  }
}
