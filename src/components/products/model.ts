/** Modelo das telas de /admin/produtos: as abas (?aba=) e os números da aba Módulos. */
import { versionAt, type CommercialModule } from "@/domain/products/commercial";
import type { CatalogUnitView } from "@/server/products/queries";

/** Abas de /admin/produtos (?aba=): o catálogo de produtos e a Gestão de Produtos (módulos, pacotes, simulador). */
export const PRODUCT_TABS = ["produtos", "modulos", "pacotes", "simulador"] as const;
export type ProductTab = (typeof PRODUCT_TABS)[number];

export interface ModuleCounts {
  /** Unidades do catálogo do ERP em uso (as linhas da lista). */
  units: number;
  /** Das unidades, as que o ERP já vende (homologadas). */
  sellable: number;
  withRecord: number;
  onSale: number;
  /** Com preço vigente na data, em qualquer situação comercial. */
  withPrice: number;
  /** À venda e sem preço vigente (o filtro "À venda sem preço vigente"). */
  onSaleWithoutPrice: number;
}

/**
 * Números dos cartões da aba Módulos, contados sobre as unidades do catálogo em uso — as mesmas linhas da lista, para
 * cada cartão bater com o filtro de situação correspondente. Fichas com código fora do catálogo (o aviso logo abaixo
 * dos cartões) não aparecem na lista e não entram nas contas.
 */
export function moduleCounts(units: readonly Pick<CatalogUnitView, "code" | "sellable">[], records: readonly Pick<CommercialModule, "code" | "status" | "prices">[], today: string): ModuleCounts {
  const byCode = new Map(records.map((r) => [r.code, r]));
  const out: ModuleCounts = { units: units.length, sellable: 0, withRecord: 0, onSale: 0, withPrice: 0, onSaleWithoutPrice: 0 };
  for (const unit of units) {
    if (unit.sellable) out.sellable += 1;
    const record = byCode.get(unit.code);
    if (!record) continue;
    out.withRecord += 1;
    const priced = versionAt(record.prices, today) !== null;
    if (priced) out.withPrice += 1;
    if (record.status === "a_venda") {
      out.onSale += 1;
      if (!priced) out.onSaleWithoutPrice += 1;
    }
  }
  return out;
}
