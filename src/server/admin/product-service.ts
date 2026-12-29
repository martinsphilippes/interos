import "server-only";
/**
 * Gravação do catálogo de produtos (criar e alterar), usada pela gaveta do produto (admin/actions.ts) e pela importação
 * da planilha de cadastro (products/import). Unicidade do nome e do código, posição no catálogo e auditoria
 * (`product.updated`, D29) ficam aqui, num lugar só. A autorização é de quem chama (requirePermission na action).
 */
import type { z } from "zod";
import { create, getManyByIds, list, nowIso, update, type CreateInput } from "@/server/db";
import { emitEvent } from "@/server/events";
import { auditChanges, describeChanges, hasChanges } from "@/server/audit";
import { BusinessError } from "@/server/auth/error-classes";
import { normalizeProductCode, sameProductName } from "@/domain/products/code";
import { COLLECTIONS, type Product, type UserRef } from "@/domain/types";
import type { productFieldsSchema } from "./schemas";

/** Campos do produto já validados pelo schema (código em maiúsculas, textos aparados). */
export type ProductFields = z.output<typeof productFieldsSchema>;

/** Campos do produto auditados (preços e comissão entram nas propostas e no motor de comissões). */
const PRODUCT_AUDIT_FIELDS = ["code", "name", "category", "description", "setupPrice", "monthlyPrice", "hardwarePrice", "billingType", "commission", "implementationTemplateId", "implementationDays", "certificate", "partnerSale", "active"] as const;

const PRODUCT_FIELD_LABELS: Record<string, string> = {
  code: "código",
  name: "nome",
  category: "categoria",
  description: "descrição",
  setupPrice: "preço de adesão",
  monthlyPrice: "preço da mensalidade",
  hardwarePrice: "preço do hardware",
  billingType: "tipo de cobrança",
  commission: "comissão do produto",
  implementationTemplateId: "modelo de implantação",
  implementationDays: "prazo de implantação (dias)",
  certificate: "certificado digital (validade, mídia e titular)",
  partnerSale: "venda no Portal do Contador",
  active: "ativo",
};

export type ProductAuditAction = "criado" | "alterado" | "ativado" | "desativado";

/** Auditoria do catálogo (D29): `product.updated` com o valor anterior → novo (criação = tudo a partir de vazio). */
export async function emitProductAudit(actor: UserRef, before: Product | null, after: Product, action: ProductAuditAction): Promise<void> {
  const audit = auditChanges<Product>(before, after, PRODUCT_AUDIT_FIELDS);
  if (!hasChanges(audit)) return;
  await emitEvent({
    type: "product.updated",
    actor: { id: actor.id, name: actor.name },
    entity: { type: "product", id: after.id },
    title: `Produto ${action}: ${after.name}`,
    description: before ? describeChanges(audit, PRODUCT_FIELD_LABELS) : undefined,
    payload: { productId: after.id, action, created: !before, labels: PRODUCT_FIELD_LABELS, ...audit },
    timeline: false,
  });
}

function assertUnique(catalog: readonly Product[], data: ProductFields, exceptId: string | null): void {
  const others = catalog.filter((p) => p.id !== exceptId);
  const sameName = others.find((p) => sameProductName(p.name, data.name));
  if (sameName) throw new BusinessError(exceptId ? `Já existe outro produto chamado "${data.name}"` : `Já existe um produto chamado "${data.name}"`);
  if (data.code) {
    const sameCode = others.find((p) => p.code && normalizeProductCode(p.code) === data.code);
    if (sameCode) throw new BusinessError(`O código ${data.code} já é do produto "${sameCode.name}"`);
  }
}

/** Campos gravados a partir do formulário (o certificado só vale na categoria certificado). */
function fieldsOf(data: ProductFields) {
  return {
    code: data.code,
    name: data.name,
    category: data.category,
    description: data.description,
    setupPrice: data.setupPrice,
    monthlyPrice: data.monthlyPrice,
    hardwarePrice: data.hardwarePrice,
    billingType: data.billingType,
    commission: data.commission,
    implementationTemplateId: data.implementationTemplateId,
    implementationDays: data.implementationDays,
    certificate: data.category === "certificado" ? data.certificate : undefined,
    partnerSale: data.partnerSale,
    active: data.active,
  };
}

/**
 * Cria o produto. `catalog` é a lista viva do catálogo: quem grava vários produtos seguidos (a importação) passa a mesma
 * lista para não reler a coleção a cada produto; o produto criado entra nela.
 */
export async function createCatalogProduct(data: ProductFields, actor: UserRef, catalog?: Product[]): Promise<Product> {
  const products = catalog ?? (await list<Product>(COLLECTIONS.products));
  assertUnique(products, data, null);
  const order = data.order ?? Math.max(0, ...products.map((p) => p.order)) + 1;
  const product = await create<Product>(COLLECTIONS.products, { ...fieldsOf(data), order, createdBy: actor.id });
  products.push(product);
  await emitProductAudit(actor, null, product, "criado");
  return product;
}

/**
 * Regrava o produto inteiro com os campos do formulário (set sem merge: opcional vazio é removido, ex.: limpar o
 * roteiro de implantação). Campos de fora do formulário (perfil fiscal, criação) são preservados.
 */
export async function updateCatalogProduct(id: string, data: ProductFields, actor: UserRef, catalog?: Product[]): Promise<Product> {
  const products = catalog ?? (await list<Product>(COLLECTIONS.products));
  const current = products.find((p) => p.id === id);
  if (!current) throw new BusinessError("Produto não encontrado");
  assertUnique(products, data, id);
  const { id: _id, updatedAt: _previousUpdatedAt, ...rest } = current;
  void _id;
  void _previousUpdatedAt;
  const next = { ...rest, ...fieldsOf(data), order: data.order ?? current.order, updatedAt: nowIso() };
  await create<Product>(COLLECTIONS.products, next as CreateInput<Product>, id);
  const after = { ...next, id } as Product;
  if (catalog) catalog.splice(catalog.indexOf(current), 1, after);
  await emitProductAudit(actor, current, after, "alterado");
  return after;
}

/** Grava só adesão e mensalidade de produtos já cadastrados (aviso "Sem preço"), com a mesma auditoria da gaveta. */
export async function setCatalogProductPrices(items: readonly { id: string; setupPrice: number; monthlyPrice: number }[], actor: UserRef): Promise<void> {
  const products = await getManyByIds<Product>(
    COLLECTIONS.products,
    items.map((i) => i.id),
  );
  // Confere todos antes de gravar o primeiro: ou a lista inteira vale, ou nada muda.
  const changes = items.map(({ id, ...prices }) => {
    const before = products.get(id);
    if (!before) throw new BusinessError("Produto não encontrado. Atualize a página e tente de novo");
    return { before, prices };
  });
  for (const { before, prices } of changes) {
    await update<Product>(COLLECTIONS.products, before.id, prices);
    await emitProductAudit(actor, before, { ...before, ...prices }, "alterado");
  }
}
