/**
 * Schemas (zod) do cadastro de itens de estoque, usados pela tela do Estoque (actions.ts) e pela importação da planilha
 * de cadastro de produtos (aba Equipamentos). As regras que dependem do banco (SKU e nome únicos, troca do controle de
 * série só com o item zerado) ficam no serviço.
 */
import { z } from "zod";
import { STOCK_ORIGINS } from "@/domain/stock";

const id = (label: string) => z.string().trim().min(1, `${label} inválido(a)`).max(160);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "Texto muito longo")
    .optional()
    .transform((v) => v || undefined);

/** Máximo de produtos vinculados a um item. */
export const STOCK_ITEM_MAX_PRODUCTS = 50;

export const stockItemSchema = z.object({
  id: z.string().trim().max(80).optional(),
  name: z.string().trim().min(2, "Informe o nome do item").max(120, "Nome muito longo"),
  sku: optText(60),
  manufacturer: optText(80),
  model: optText(80),
  unit: optText(10),
  serialControlled: z.boolean(),
  origin: z.enum(STOCK_ORIGINS, { message: "Origem inválida" }),
  minQuantity: z.coerce.number({ message: "Estoque mínimo inválido" }).int("Estoque mínimo: número inteiro").min(0, "Estoque mínimo não pode ser negativo").max(1_000_000),
  products: z
    .array(z.object({ productId: id("Produto"), units: z.coerce.number().int("Unidades por produto: número inteiro").min(1, "Unidades por produto: mínimo 1").max(1000) }))
    .max(STOCK_ITEM_MAX_PRODUCTS, `No máximo ${STOCK_ITEM_MAX_PRODUCTS} produtos por item`),
  location: optText(80),
  notes: optText(500),
  active: z.boolean(),
});
export type StockItemFormInput = z.input<typeof stockItemSchema>;
