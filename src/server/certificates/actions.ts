"use server";
/**
 * Operação › Certificados (seção 7.6; D1): vender (venda simples com aceite na compra), agendar a validação, registrar a
 * emissão e cancelar. Cada ação confere a chave do catálogo (src/domain/permissions/operacao.ts, tela
 * operacao.certificados); as regras ficam em src/server/certificates/service.ts.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SALE_PAYMENT_METHODS, type ActionResult, type CurrentUser, type UserRef } from "@/domain/types";
import { VALIDATION_MODES } from "@/domain/certificates";
import { failAction, requirePermission } from "../auth/session";
import { cancelCertificateOrder, emitCertificate, scheduleCertificate, sellCertificate } from "./service";

const PATH = "/certificados";
const actorOf = (user: CurrentUser): UserRef => ({ id: user.id, name: user.name });
const id = z.string().trim().min(1).max(200);
const day = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida");

const sellSchema = z
  .object({
    clientId: z.string().trim().max(200).optional(),
    newClient: z
      .object({
        document: z.string().trim().min(11, "Informe o CPF ou CNPJ do cliente").max(20),
        name: z.string().trim().min(2, "Informe o nome do cliente").max(160),
        email: z.union([z.string().trim().email("E-mail do cliente inválido").max(200), z.literal("")]).optional(),
        phone: z.string().trim().max(30).optional(),
      })
      .optional(),
    holder: z.object({
      document: z.string().trim().min(11, "Informe o CPF ou CNPJ do titular").max(20),
      name: z.string().trim().min(2, "Informe o nome do titular").max(160),
      email: z.string().trim().email("E-mail do titular inválido").max(200),
      phone: z.string().trim().max(30).optional(),
    }),
    productId: id,
    discountPct: z.number("Desconto inválido").min(0, "Desconto inválido").max(100, "Desconto inválido"),
    dueDate: day,
    paymentMethod: z.enum(SALE_PAYMENT_METHODS, { message: "Escolha a forma de pagamento" }),
    renewalOf: z.string().trim().max(200).optional(),
  })
  .refine((v) => Boolean(v.clientId) !== Boolean(v.newClient), { message: "Escolha o cliente ou cadastre um novo", path: ["clientId"] });

export async function sellCertificateAction(input: unknown): Promise<ActionResult<{ id: string; code: string }>> {
  try {
    const user = await requirePermission("operacao.certificados.vender");
    const data = sellSchema.parse(input);
    const order = await sellCertificate(
      { ...data, newClient: data.newClient ? { ...data.newClient, email: data.newClient.email || undefined } : undefined },
      { channel: "interno", actor: actorOf(user), sellerId: user.id },
    );
    revalidatePath(PATH);
    return { ok: true, data: { id: order.id, code: order.code } };
  } catch (error) {
    return failAction(error, "Não foi possível registrar a venda do certificado", "certificados");
  }
}

export async function scheduleCertificateAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await requirePermission("operacao.certificados.agendar");
    const data = z.object({ orderId: id, at: z.string().trim().min(10).max(40), mode: z.enum(VALIDATION_MODES), notes: z.string().trim().max(500).optional() }).parse(input);
    await scheduleCertificate(data, actorOf(user));
    revalidatePath(PATH);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível agendar a validação", "certificados");
  }
}

export async function emitCertificateAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await requirePermission("operacao.certificados.emitir");
    const data = z.object({ orderId: id, protocol: z.string().trim().min(3, "Informe o protocolo da certificadora").max(80), emittedAt: day }).parse(input);
    await emitCertificate(data, actorOf(user));
    revalidatePath(PATH);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível registrar a emissão", "certificados");
  }
}

export async function cancelCertificateOrderAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await requirePermission("operacao.certificados.cancelar");
    const data = z.object({ orderId: id, reason: z.string().trim().min(5, "Descreva o motivo (mín. 5 caracteres)").max(500) }).parse(input);
    await cancelCertificateOrder(data, actorOf(user));
    revalidatePath(PATH);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível cancelar o pedido", "certificados");
  }
}
