import "server-only";
/**
 * Estado atual do INTEROS que a importação compara com a planilha: produtos, roteiros de implantação, itens de estoque,
 * fichas e preços dos módulos, pacotes e o catálogo do ERP em uso. Lido de novo na prévia e na gravação (a gravação
 * só acontece se o plano recalculado for igual ao da prévia).
 */
import { list } from "@/server/db";
import { COLLECTIONS, type ImplementationTemplate, type Product, type StockItem } from "@/domain/types";
import { getCommercialCatalog, quoteUnitsOf } from "@/server/products/catalog";
import { listCommercialModules, listProductPackages, todayKey } from "@/server/products/service";
import type { ImportState } from "./plan";

export async function loadImportState(): Promise<ImportState> {
  const [products, templates, stockItems, modules, packages, catalog] = await Promise.all([
    list<Product>(COLLECTIONS.products),
    list<ImplementationTemplate>(COLLECTIONS.implementationTemplates),
    list<StockItem>(COLLECTIONS.stockItems),
    listCommercialModules(),
    listProductPackages(),
    getCommercialCatalog(),
  ]);
  return {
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
}
