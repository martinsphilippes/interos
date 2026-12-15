import "server-only";

/** Leituras da Gestão de Produtos (abas Módulos, Pacotes e Simulador de /admin/produtos). */
import { compareCodes } from "@/domain/erp/catalog";
import { ERP_PACKAGES, packageUnits } from "@/domain/erp/packages";
import type { CommercialModule, ProductPackage } from "@/domain/products/commercial";
import type { QuoteUnit } from "@/domain/products/quote";
import { COLLECTIONS, type Product } from "@/domain/types";
import { list } from "@/server/db";
import { getCommercialCatalog, quoteUnitsOf } from "./catalog";
import { listCommercialModules, listProductPackages, todayKey } from "./service";

export interface CatalogUnitView extends QuoteUnit {
  devStatus: string;
  description: string | null;
}

export interface StarterPackageView {
  key: string;
  name: string;
  description: string;
  kind: string;
  units: string[];
  /**
   * Códigos do pacote de partida que não existem, não são vendáveis ou ainda não podem ser ligados numa empresa nova no
   * catálogo em uso (dependem de uma unidade que o ERP não liberou; `packageUnits`).
   */
  skipped: string[];
}

export interface ProductManagementView {
  today: string;
  catalog: { source: "erp" | "referencia"; version: string; status: string | null; importedAt: string | null; units: number; sellable: number };
  /** Módulos do ERP (NN) que têm unidades comerciais, em ordem. */
  erpModules: { code: string; name: string }[];
  units: CatalogUnitView[];
  records: CommercialModule[];
  /** Fichas cujo código não existe mais no catálogo em uso (para revisar). */
  orphanCodes: string[];
  packages: ProductPackage[];
  starters: StarterPackageView[];
  /** Produtos da categoria ERP do catálogo: o "produto do contrato" da venda do pacote pelo portal (seção 7.9). */
  contractProducts: { id: string; name: string; active: boolean }[];
}

export async function loadProductManagement(): Promise<ProductManagementView> {
  const [catalog, records, packages, erpProducts] = await Promise.all([getCommercialCatalog(), listCommercialModules(), listProductPackages(), list<Product>(COLLECTIONS.products, { where: [["category", "==", "erp"]] })]);
  const { index } = catalog;
  const quoteUnits = quoteUnitsOf(index);
  const units: CatalogUnitView[] = [...quoteUnits.values()].map((u) => {
    const item = index.byCode.get(u.code);
    return { ...u, devStatus: item?.devStatus ?? "NAO", description: item?.description ?? null };
  });
  const moduleCodes = [...new Set(units.map((u) => u.module))].sort(compareCodes);
  return {
    today: todayKey(),
    catalog: { source: catalog.source, version: catalog.version, status: catalog.status, importedAt: catalog.importedAt, units: units.length, sellable: units.filter((u) => u.sellable).length },
    erpModules: moduleCodes.map((code) => ({ code, name: index.byCode.get(code)?.name ?? code })),
    units,
    records,
    orphanCodes: records.filter((r) => !quoteUnits.has(r.code)).map((r) => r.code),
    packages,
    starters: ERP_PACKAGES.map((p) => {
      const { units: kept, skipped } = packageUnits(index, p);
      return { key: p.key, name: p.name, description: p.description, kind: p.kind, units: kept, skipped };
    }),
    contractProducts: erpProducts.map((p) => ({ id: p.id, name: p.name, active: p.active })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
  };
}
