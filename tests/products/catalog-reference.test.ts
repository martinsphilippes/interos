/**
 * Catálogo de referência embutido (`src/server/products/catalog-reference.json`), usado pela Gestão de Produtos enquanto
 * a integração com o ERP não está ligada (e pelo seed). Ele precisa ser uma cópia de uma versão PUBLICADA do catálogo
 * v2 do ERP, com o conteúdo comercial completo: até 12/2026 a cópia era de uma proposta anterior à de 26/11 e não tinha
 * vendável, tipos de empresa, inclusão no pai nem as dependências "basta um" (o simulador não apontava, por exemplo,
 * que 06.12 Comissões exige 06.01, 07.01 ou 12.01).
 *
 * Para atualizar: `npx tsx scripts/catalog-reference.ts <catalogo-modulos-erp-v2.json do ERP>`.
 */
import { describe, expect, it } from "vitest";
import reference from "@/server/products/catalog-reference.json";
import { indexCatalog, isUnitSellable, normalizeCatalog } from "@/domain/erp/catalog";
import { slimCatalog } from "../../scripts/catalog-reference";

const catalog = normalizeCatalog(reference);
const index = indexCatalog(catalog);
const units = catalog.items.filter((i) => i.unit);

describe("catálogo de referência embutido", () => {
  it("é uma versão publicada do ERP, não uma proposta", () => {
    expect(catalog.catalogVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(catalog.status ?? "").not.toMatch(/proposta/i);
  });

  it("traz vendável, tipos de empresa e inclusão no pai em todas as unidades comerciais", () => {
    expect(units.length).toBeGreaterThan(0);
    for (const unit of units) {
      expect(unit.sellable, unit.code).not.toBeNull();
      expect(unit.kinds, unit.code).not.toBeNull();
      expect(unit.includedInParent, unit.code).not.toBeNull();
    }
    expect(units.some(isUnitSellable)).toBe(true);
  });

  it("traz as dependências 'basta um' do contrato com o ERP", () => {
    expect(index.byCode.get("06.12")?.requiresAny).toEqual([["06.01", "07.01", "12.01"]]);
    expect(index.byCode.get("22.21")?.requiresAny).toEqual([["18.01", "18.02"]]);
    expect(index.byCode.get("02.09")?.requiresAny).toEqual([["04.01", "04.02"]]);
    expect(index.byCode.get("02.14")?.requiresAny).toEqual([["04.01", "04.02"]]);
  });

  it("o gerador é estável: aplicado à própria cópia, devolve a mesma cópia", () => {
    expect(slimCatalog(reference)).toEqual(reference);
  });
});
