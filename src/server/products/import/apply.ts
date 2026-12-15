import "server-only";
/**
 * Gravação do plano da importação de produtos, na ordem das dependências: roteiros de implantação → produtos (e perfil
 * fiscal) → itens de estoque → fichas e preços dos módulos → pacotes. Cada gravação passa pelo mesmo serviço da tela
 * correspondente (mesmas regras, mesma auditoria por registro) e o resumo da importação vira um evento próprio
 * (`product_import.applied`).
 *
 * Não há transação única: as regras já foram conferidas na prévia (e o plano recalculado é igual ao da prévia), então
 * uma falha aqui é exceção (ex.: alguém gravou o mesmo nome segundos antes). Ela entra no relatório e o restante segue;
 * como a importação casa por código, SKU e nome, importar o mesmo arquivo de novo completa o que faltou sem duplicar.
 */
import type { DepartmentKey } from "@/domain/constants";
import type { CommercialModule } from "@/domain/products/commercial";
import { normalizeProductCode } from "@/domain/products/code";
import type { CurrentUser, UserRef } from "@/domain/types";
import { productFieldsSchema } from "@/server/admin/schemas";
import { createCatalogProduct, updateCatalogProduct } from "@/server/admin/product-service";
import { BusinessError } from "@/server/auth/error-classes";
import { isUserFacingError } from "@/server/auth/errors";
import { emitEvent } from "@/server/events";
import { saveProductFiscal } from "@/server/finance/invoices";
import { saveTemplate } from "@/server/implementation/templates";
import { saveStockItem } from "@/server/stock/service";
import { createPackageSchema, packagePartnerSaleSchema, packageVersionSchema, priceSchema, saveModuleSchema, updatePackageSchema } from "@/server/products/schemas";
import {
  addModulePrice,
  addProductPackageVersion,
  createProductPackage,
  listCommercialModules,
  saveCommercialModule,
  updatePackagePartnerSale,
  updateProductPackage,
  type ProductActor,
} from "@/server/products/service";
import { normalizeLabel } from "./cells";
import type { ImportState } from "./plan";
import type { EntryKind, ImportPlan, ImportReport } from "./types";

const SECTION = {
  templates: "Roteiros de implantação",
  products: "Produtos",
  items: "Equipamentos",
  modules: "Módulos do ERP",
  packages: "Pacotes do ERP",
} as const;

class Recorder {
  readonly report: ImportReport;

  constructor(fileName: string) {
    this.report = { fileName, created: 0, updated: 0, unchanged: 0, failures: [], warnings: [] };
  }

  done(kind: EntryKind): void {
    if (kind === "create") this.report.created += 1;
    else if (kind === "update") this.report.updated += 1;
    else this.report.unchanged += 1;
  }

  fail(section: string, label: string, error: unknown): void {
    if (!isUserFacingError(error)) console.error(`[produtos-importacao] ${section} · ${label}`, error);
    this.report.failures.push({ section, label, error: isUserFacingError(error) ? error.message : "Erro inesperado ao gravar (registrado no log)." });
  }

  warn(messages: readonly string[]): void {
    for (const message of messages) if (!this.report.warnings.includes(message)) this.report.warnings.push(message);
  }
}

/**
 * Grava o plano (sem erros: quem chama confere). `state` é o mesmo estado lido para montar o plano: as listas vivas
 * (produtos) são atualizadas pelos serviços a cada gravação.
 */
export async function applyImportPlan(plan: ImportPlan, state: ImportState, user: Pick<CurrentUser, "id" | "name" | "departmentId">, planHash: string): Promise<ImportReport> {
  const actor: UserRef = { id: user.id, name: user.name };
  const productActor: ProductActor = { id: user.id, name: user.name, departmentId: user.departmentId };
  const rec = new Recorder(plan.fileName);

  // 1. Roteiros de implantação (os produtos apontam para eles pelo nome).
  const templateIds = new Map(state.templates.map((t) => [normalizeLabel(t.name), t.id]));
  for (const entry of plan.templates) {
    if (entry.kind === "unchanged") {
      rec.done(entry.kind);
      continue;
    }
    try {
      const saved = await saveTemplate({ ...entry.input, id: entry.id }, actor);
      templateIds.set(entry.key, saved.id);
      rec.done(entry.kind);
    } catch (error) {
      rec.fail(SECTION.templates, entry.label, error);
    }
  }

  // 2. Produtos e perfil fiscal (equipamentos e pacotes apontam para eles pelo código).
  const productIds = new Map<string, string>();
  for (const p of state.products) if (p.code) productIds.set(normalizeProductCode(p.code), p.id);
  for (const entry of plan.products) {
    if (entry.kind === "unchanged") {
      rec.done(entry.kind);
      continue;
    }
    try {
      let implementationTemplateId: string | undefined;
      if (entry.templateName) {
        implementationTemplateId = templateIds.get(normalizeLabel(entry.templateName));
        if (!implementationTemplateId) throw new BusinessError(`O roteiro "${entry.templateName}" não foi gravado: o produto fica para a próxima importação.`);
      }
      const fields = productFieldsSchema.parse({ ...entry.fields, implementationTemplateId });
      let id = entry.id;
      if (!id) id = (await createCatalogProduct(fields, actor, state.products)).id;
      else if (entry.fieldsChanged) await updateCatalogProduct(id, fields, actor, state.products);
      productIds.set(entry.code, id);
      if (entry.fiscal) await saveProductFiscal(id, entry.fiscal, actor);
      rec.done(entry.kind);
    } catch (error) {
      rec.fail(SECTION.products, entry.label, error);
    }
  }

  // 3. Itens de estoque (vínculos com os produtos da planilha + os que o item já tinha com outros produtos).
  for (const entry of plan.items) {
    if (entry.kind === "unchanged") {
      rec.done(entry.kind);
      continue;
    }
    try {
      const products = [...entry.keptLinks];
      for (const link of entry.links) {
        const productId = link.productId ?? productIds.get(link.productCode);
        if (!productId) throw new BusinessError(`O produto ${link.productCode} não foi gravado: o equipamento fica para a próxima importação.`);
        products.push({ productId, units: link.units });
      }
      await saveStockItem({ id: entry.id, ...entry.data, products }, actor);
      rec.done(entry.kind);
    } catch (error) {
      rec.fail(SECTION.items, entry.label, error);
    }
  }

  // 4. Módulos do ERP: ficha comercial e versão de preço.
  for (const entry of plan.modules) {
    if (entry.kind === "unchanged") {
      rec.done(entry.kind);
      continue;
    }
    let ok = true;
    if (entry.ficha) {
      try {
        await saveCommercialModule(saveModuleSchema.parse(entry.ficha), productActor, state.units);
      } catch (error) {
        ok = false;
        rec.fail(SECTION.modules, `${entry.label} (ficha)`, error);
      }
    }
    if (entry.price) {
      try {
        await addModulePrice(priceSchema.parse(entry.price), productActor, state.units);
      } catch (error) {
        ok = false;
        rec.fail(SECTION.modules, `${entry.label} (preço)`, error);
      }
    }
    if (ok) rec.done(entry.kind);
  }

  // 5. Pacotes: versão (ou criação), depois a ficha (situação) e a venda pelo portal.
  const packageEntries = plan.packages.filter((e) => e.kind !== "unchanged");
  const modules = new Map<string, CommercialModule>(packageEntries.length ? (await listCommercialModules()).map((m) => [m.code, m]) : []);
  for (const entry of plan.packages) {
    if (entry.kind === "unchanged") {
      rec.done(entry.kind);
      continue;
    }
    let id = entry.id;
    let step = "pacote";
    try {
      if (!id) {
        step = "criação";
        const version = entry.version;
        if (!version) throw new BusinessError("Pacote novo sem versão.");
        const created = await createProductPackage(createPackageSchema.parse({ ...entry.info, ...version }), productActor, state.units, modules);
        id = created.id;
        rec.warn(created.warnings.map((w) => `Pacote ${entry.label}: ${w}`));
      } else if (entry.version) {
        step = "nova versão";
        const added = await addProductPackageVersion(packageVersionSchema.parse({ id, ...entry.version }), productActor, state.units, modules);
        rec.warn(added.warnings.map((w) => `Pacote ${entry.label}: ${w}`));
      }
      if (entry.infoChanged) {
        step = "situação e descrição";
        await updateProductPackage(updatePackageSchema.parse({ id, name: entry.info.name, segment: entry.info.segment, description: entry.info.description, status: entry.info.status }), productActor, state.units);
      }
      if (entry.partner) {
        step = "venda pelo portal";
        const contractProductId = entry.partner.contractProductId ?? (entry.partner.contractCode ? productIds.get(entry.partner.contractCode) : undefined) ?? null;
        if (entry.partner.contractCode && !contractProductId) throw new BusinessError(`O produto ${entry.partner.contractCode} não foi gravado: a venda pelo portal fica para a próxima importação.`);
        await updatePackagePartnerSale(packagePartnerSaleSchema.parse({ id, enabled: entry.partner.enabled, contractProductId, maxDiscountPct: entry.partner.maxDiscountPct }), productActor);
      }
      rec.done(entry.kind);
    } catch (error) {
      // Pacote criado e falha num passo seguinte: ele existe; a reimportação acerta o resto.
      if (!entry.id && id) rec.done("create");
      rec.fail(SECTION.packages, `${entry.label} (${step})`, error);
    }
  }

  await emitSummary(plan, rec.report, actor, user.departmentId, planHash);
  return rec.report;
}

async function emitSummary(plan: ImportPlan, report: ImportReport, actor: UserRef, departmentId: string | undefined, planHash: string): Promise<void> {
  const count = (list: { kind: EntryKind }[], kind: EntryKind) => list.filter((e) => e.kind === kind).length;
  const sections = {
    templates: { created: count(plan.templates, "create"), updated: count(plan.templates, "update") },
    products: { created: count(plan.products, "create"), updated: count(plan.products, "update") },
    items: { created: count(plan.items, "create"), updated: count(plan.items, "update") },
    modules: { created: count(plan.modules, "create"), updated: count(plan.modules, "update") },
    packages: { created: count(plan.packages, "create"), updated: count(plan.packages, "update") },
  };
  const parts = [
    report.created ? `${report.created} criado(s)` : null,
    report.updated ? `${report.updated} alterado(s)` : null,
    report.unchanged ? `${report.unchanged} sem mudança` : null,
    report.failures.length ? `${report.failures.length} falha(s)` : null,
  ].filter(Boolean);
  try {
    await emitEvent({
      type: "product_import.applied",
      actor,
      entity: { type: "product_import", id: planHash.slice(0, 16) },
      title: `Planilha de produtos importada: ${plan.fileName}`,
      description: parts.join(" · ") || "Nada a gravar",
      department: departmentId as DepartmentKey | undefined,
      payload: { ...report, fileHash: plan.fileHash, planHash, today: plan.today, sheetCatalogVersion: plan.sheetCatalogVersion, sections },
      timeline: false,
    });
  } catch (error) {
    console.error("[produtos-importacao] importação sem registro na auditoria", error);
  }
}
