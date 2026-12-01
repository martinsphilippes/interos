"use server";
/**
 * Portal do Contador — venda de pacote do ERP pelo escritório (seção 7.9; D9). O escritório é sempre o da sessão; o
 * `officeId` da tela só recusa quando o escritório ativo mudou em outra aba. As regras (pacote liberado, desconto até o
 * máximo do pacote, carteira ou cliente novo, recusa neutra, contrato fora do funil e comissão do escritório) ficam em
 * src/server/partner-sales/service.ts.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { failAction } from "../auth/errors";
import { requirePortalPermission } from "../auth/partner-session";
import { sellErpPackageFromPortal } from "../partner-sales/service";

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
    packageId: z.string().trim().min(1, "Escolha o pacote").max(200),
    discountPct: z.number("Desconto inválido").min(0, "Desconto inválido").max(100, "Desconto inválido"),
    signer: z.object({
      name: z.string().trim().min(2, "Informe quem assina pelo cliente").max(160),
      email: z.string().trim().email("E-mail de quem assina inválido").max(200),
    }),
    billingDay: z.number("Dia de vencimento inválido").int("Dia de vencimento inválido").min(1, "Dia de vencimento entre 1 e 28").max(28, "Dia de vencimento entre 1 e 28"),
    termMonths: z.number("Prazo inválido").int("Prazo inválido").min(1, "Prazo entre 1 e 60 meses").max(60, "Prazo entre 1 e 60 meses"),
    paymentMethod: z.enum(["boleto", "pix"], { message: "Escolha boleto ou PIX" }),
    notes: text(500),
  })
  .refine((v) => Boolean(v.clientId) !== Boolean(v.newClient), { message: "Escolha o cliente da carteira ou cadastre um novo", path: ["clientId"] });

export async function sellErpPackageAction(input: unknown): Promise<ActionResult<{ number: string }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.vendas.vender", { officeId });
    const data = saleSchema.parse(input);
    const contract = await sellErpPackageFromPortal(
      {
        clientId: data.clientId,
        newClient: data.newClient ? { ...data.newClient, email: data.newClient.email || undefined } : undefined,
        packageId: data.packageId,
        discountPct: data.discountPct,
        signer: data.signer,
        billingDay: data.billingDay,
        termMonths: data.termMonths,
        paymentMethod: data.paymentMethod,
        notes: data.notes || undefined,
      },
      { office: ctx.office, actor: { id: ctx.user.id, name: ctx.user.name } },
    );
    revalidatePath("/portal-contador/vendas");
    revalidatePath("/portal-contador");
    return { ok: true, data: { number: contract.number } };
  } catch (error) {
    return failAction(error, "Não foi possível registrar a venda", "portal-contador");
  }
}
