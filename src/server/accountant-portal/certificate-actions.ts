"use server";
/**
 * Portal do Contador — venda de certificado pelo escritório (seção 7.7; D1). O escritório é sempre o da sessão; o
 * `officeId` da tela só recusa quando o escritório ativo mudou em outra aba. As regras (carteira com a categoria
 * certificados ou cliente novo, recusa neutra, desconto até o máximo do produto, comissão do escritório) ficam em
 * src/server/certificates/service.ts.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { failAction } from "../auth/errors";
import { requirePortalPermission } from "../auth/partner-session";
import { sellCertificateFromPortal } from "../certificates/service";
import { PORTAL_SALE_PAYMENT_METHODS } from "@/domain/certificates";

const PATH = "/portal-contador/certificados";
const officeOf = z.object({ officeId: z.string().trim().min(1).max(200) }).passthrough();
const text = (max: number) => z.string().trim().max(max).optional();

const saleSchema = z
  .object({
    clientId: z.string().trim().max(200).optional(),
    newClient: z
      .object({
        document: z.string().trim().min(11, "Informe o CPF ou CNPJ do cliente").max(20),
        name: z.string().trim().min(2, "Informe o nome do cliente").max(160),
        email: z.union([z.string().trim().email("E-mail do cliente inválido").max(200), z.literal("")]).optional(),
        phone: text(30),
      })
      .optional(),
    holder: z.object({
      document: z.string().trim().min(11, "Informe o CPF ou CNPJ do titular").max(20),
      name: z.string().trim().min(2, "Informe o nome do titular").max(160),
      email: z.string().trim().email("E-mail do titular inválido").max(200),
      phone: text(30),
    }),
    productId: z.string().trim().min(1, "Escolha o certificado").max(200),
    discountPct: z.number("Desconto inválido").min(0, "Desconto inválido").max(100, "Desconto inválido"),
    dueDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Vencimento inválido"),
    paymentMethod: z.enum(PORTAL_SALE_PAYMENT_METHODS, { message: "Escolha boleto ou PIX" }),
    accepted: z.literal(true, { message: "Confirme que o cliente aceitou os termos da Intercert" }),
    renewalOf: z.string().trim().max(200).optional(),
  })
  .refine((v) => Boolean(v.clientId) !== Boolean(v.newClient), { message: "Escolha o cliente da carteira ou cadastre um novo", path: ["clientId"] });

export async function sellPortalCertificateAction(input: unknown): Promise<ActionResult<{ code: string }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.certificados.vender", { officeId });
    const data = saleSchema.parse(input);
    const order = await sellCertificateFromPortal(
      {
        clientId: data.clientId,
        newClient: data.newClient ? { ...data.newClient, email: data.newClient.email || undefined } : undefined,
        holder: data.holder,
        productId: data.productId,
        discountPct: data.discountPct,
        dueDate: data.dueDate,
        paymentMethod: data.paymentMethod,
        renewalOf: data.renewalOf,
      },
      { office: ctx.office, actor: { id: ctx.user.id, name: ctx.user.name } },
    );
    revalidatePath(PATH);
    revalidatePath("/portal-contador");
    return { ok: true, data: { code: order.code } };
  } catch (error) {
    return failAction(error, "Não foi possível registrar a venda do certificado", "portal-contador");
  }
}
