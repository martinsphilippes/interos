import "server-only";
/**
 * Estado atual do INTEROS que a importação compara com a planilha: produtos, roteiros de implantação, itens de estoque,
 * fichas e preços dos módulos, pacotes e o catálogo do ERP em uso. Lido de novo na prévia e na gravação (a gravação
 * só acontece se o plano recalculado for igual ao da prévia) e no download da planilha com o cadastro atual.
 */
import { list } from "@/server/db";
import { COLLECTIONS, type ImplementationTemplate, type Product, type StockItem } from "@/domain/types";
import { getCommercialCatalog, quoteUnitsOf, type CommercialCatalog } from "@/server/products/catalog";
import { listCommercialModules, listProductPackages, todayKey } from "@/server/products/service";
import type { ImportState } from "./plan";

export interface ImportContext {
  state: ImportState;
  /** Catálogo do ERP em uso (o mesmo de onde vêm state.units e state.unitKinds). */
  catalog: CommercialCatalog;
}

export async function loadImportContext(): Promise<ImportContext> {
  const [products, templates, stockItems, modules, packages, catalog] = await Promise.all([
    list<Product>(COLLECTIONS.products),
    list<ImplementationTemplate>(COLLECTIONS.implementationTemplates),
    list<StockItem>(COLLECTIONS.stockItems),
    listCommercialModules(),
    listProductPackages(),
    getCommercialCatalog(),
  ]);
  const state: ImportState = {
    today: todayKey(),
    catalogVersion: catalog.version,
    products,
    templates,
    stockItems,
    modules,
    packages,
    units: quoteUnitsOf(catalog.index),
    unitKinds: new Map(catalog.index.units.map((u) => [u.code, u.kinds])),
  };
  return { state, catalog };
}

export async function loadImportState(): Promise<ImportState> {
  return (await loadImportContext()).state;
}
