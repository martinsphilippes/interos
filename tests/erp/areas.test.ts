/**
 * Visão por área da aba Módulos ERP: a tabela de áreas do catálogo (`translations.provisioningModules`), a regra de
 * oferta de cada unidade (pode ligar agora, precisa de outro item antes, ainda não liberado) e a contagem de
 * «disponíveis» da árvore, com um recorte do catálogo real (Fiscal da Quantso: livros fiscais, SPED e Sintegra podem
 * ser ligados; substituição tributária e IBS/CBS dependem de NF-e ou NFC-e, que o ERP ainda não liberou).
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { indexCatalog, normalizeCatalog } from "@/domain/erp/catalog";
import { areaCounts, areaSections, areaTitle, catalogCompanyKind, isOfferAvailable, offerLookupFromIndex, unitOffer } from "@/domain/erp/areas";
import { moduleSummary, unitStatus, type ErpUnitStatus } from "@/domain/erp/status";
import type { ErpCatalogPointer } from "@/domain/erp/types";
import { catalogHash, catalogNeedsRefresh } from "@/server/erp/catalog-store";

type RawItem = { code: string; name: string; sellable?: boolean; devStatus?: string; requires?: string[]; any?: string[][]; kinds?: string[] };

/** Módulo + unidades no formato do catálogo do ERP (o essencial para a regra). */
function raw(items: RawItem[], translations?: unknown) {
  const modules = [...new Set(items.map((i) => i.code.slice(0, 2)))].map((code) => ({ code, name: `MÓDULO ${code}`, level: "module", devStatus: "OP", commercialClass: "MODULO_COMERCIAL" }));
  return {
    catalogVersion: "2.0.0-teste",
    items: [
      ...modules,
      ...items.map((i) => ({
        code: i.code,
        name: i.name,
        level: "submodule",
        parent: i.code.slice(0, 2),
        devStatus: i.devStatus ?? "OP",
        commercialClass: "MODULO_COMERCIAL",
        commercialUnit: i.code,
        sellable: i.sellable ?? true,
        companyKinds: i.kinds ?? ["retail"],
        dependencies: { required: i.requires ?? [], requiredAnyOf: i.any ?? [], optional: [] },
      })),
    ],
    translations,
  };
}

const ITEMS: RawItem[] = [
  { code: "01.02", name: "Cadastro de clientes" },
  { code: "01.04", name: "Cadastro de produtos" },
  { code: "02.09", name: "Substituição tributária", any: [["04.01", "04.02"]] },
  { code: "02.14", name: "IBS e CBS", any: [["04.01", "04.02"]] },
  { code: "04.01", name: "Emissão de NF-e", sellable: false, devStatus: "EXT" },
  { code: "04.02", name: "Emissão de NFC-e", sellable: false, devStatus: "EXT" },
  { code: "06.01", name: "Orçamentos" },
  { code: "06.12", name: "Comissões", any: [["06.01", "07.01"]] },
  { code: "07.01", name: "Frente de caixa", requires: ["01.04", "07.02"] },
  { code: "07.02", name: "Abertura de caixa" },
  { code: "09.13", name: "Etiquetas de produtos" },
  { code: "22.02", name: "SPED Fiscal" },
  { code: "22.05", name: "Livros fiscais" },
  { code: "22.22", name: "Sintegra" },
  { code: "51.01", name: "Carteira de clientes", kinds: ["accounting"] },
];

const TRANSLATIONS = {
  provisioningModules: {
    pdv: { label: "PDV e caixa", companyKinds: ["retail"], units: ["07.01", "07.02"] },
    vendas: { label: "Vendas, orçamentos, pedidos e comissões", companyKinds: ["retail"], units: ["06.01", "06.12"] },
    fiscal: { label: "Fiscal (NF-e, NFC-e, NFS-e e arquivos fiscais)", companyKinds: ["retail", "accounting", "certification"], units: ["22.22", "02.09", "02.14", "04.01", "04.02", "22.02", "22.05", "99.99"] },
    gestao_contabil: { label: "Gestão contábil (carteira de clientes do escritório)", companyKinds: ["accounting"], units: ["51.01"] },
    vazia: { label: "Sem unidade conhecida", units: ["98.01"] },
  },
};

const catalog = normalizeCatalog(raw(ITEMS, TRANSLATIONS));
const index = indexCatalog(catalog);
const lookup = offerLookupFromIndex(index);
const onSet = (codes: string[]) => {
  const set = new Set(codes);
  return (code: string) => set.has(code);
};
/** O que a Quantso tem hoje (recorte): cadastros, orçamentos e o caixa. */
const quantso = onSet(["01.02", "01.04", "06.01", "07.01", "07.02"]);

describe("tabela de áreas do catálogo", () => {
  it("lê as áreas na ordem do ERP, com rótulo, tipos de empresa e só unidades que existem (em ordem de código)", () => {
    expect(catalog.areas?.map((a) => a.key)).toEqual(["pdv", "vendas", "fiscal", "gestao_contabil"]);
    const fiscal = catalog.areas?.find((a) => a.key === "fiscal");
    expect(fiscal?.units).toEqual(["02.09", "02.14", "04.01", "04.02", "22.02", "22.05", "22.22"]);
    expect(fiscal?.kinds).toEqual(["retail", "accounting", "certification"]);
    expect(fiscal?.label).toBe("Fiscal (NF-e, NFC-e, NFS-e e arquivos fiscais)");
  });

  it("catálogo sem a tabela (ERP antigo) fica sem áreas", () => {
    expect(normalizeCatalog(raw(ITEMS)).areas).toBeNull();
    expect(normalizeCatalog(raw(ITEMS, { provisioningModules: {} })).areas).toBeNull();
  });

  it("título curto do cartão; chave nova usa o começo do rótulo do ERP", () => {
    expect(areaTitle({ key: "fiscal", label: "Fiscal (NF-e, NFC-e, NFS-e e arquivos fiscais)" })).toBe("Fiscal");
    expect(areaTitle({ key: "vendas", label: "Vendas, orçamentos, pedidos e comissões" })).toBe("Vendas");
    expect(areaTitle({ key: "servicos", label: "Serviços (ordens de serviço)" })).toBe("Serviços");
  });

  it("tipo da empresa: o nome do provisionamento (varejo) vale como o do catálogo (retail)", () => {
    expect(catalogCompanyKind("varejo")).toBe("retail");
    expect(catalogCompanyKind("escritorio_contabil")).toBe("accounting");
    expect(catalogCompanyKind(" Retail ")).toBe("retail");
    expect(catalogCompanyKind(null)).toBeNull();
  });
});

describe("regra de oferta (o que dá para ligar)", () => {
  it("Fiscal da Quantso: livros, SPED e Sintegra podem ser ligados agora", () => {
    for (const code of ["22.02", "22.05", "22.22"]) expect(unitOffer(code, lookup, quantso)).toEqual({ kind: "pode_ligar", together: [] });
  });

  it("substituição tributária e IBS/CBS precisam de NF-e ou NFC-e, que o ERP não liberou: bloqueados", () => {
    expect(unitOffer("02.09", lookup, quantso)).toEqual({ kind: "precisa_antes", missing: [["04.01", "04.02"]], blocked: true });
    expect(isOfferAvailable(unitOffer("02.14", lookup, quantso))).toBe(false);
  });

  it("NF-e e NFC-e: ainda não liberados pelo ERP; quem já tem continua ligado", () => {
    expect(unitOffer("04.01", lookup, quantso)).toEqual({ kind: "nao_liberado" });
    expect(unitOffer("04.01", lookup, onSet(["04.01"]))).toEqual({ kind: "ligado" });
  });

  it("quando o ERP liberar a NF-e e ela estiver ligada (ou escolhida), a substituição tributária passa a poder ser ligada", () => {
    expect(unitOffer("02.09", lookup, onSet(["04.01"]))).toEqual({ kind: "pode_ligar", together: [] });
  });

  it("dependência obrigatória vendável entra junto (como na revisão)", () => {
    expect(unitOffer("07.01", lookup, onSet([]))).toEqual({ kind: "pode_ligar", together: ["01.04", "07.02"] });
  });

  it("'basta um' com alternativa que pode ser ligada: precisa de outro item, mas não está bloqueado", () => {
    const offer = unitOffer("06.12", lookup, onSet([]));
    expect(offer).toEqual({ kind: "precisa_antes", missing: [["06.01", "07.01"]], blocked: false });
    expect(isOfferAvailable(offer)).toBe(true);
    expect(unitOffer("06.12", lookup, quantso)).toEqual({ kind: "pode_ligar", together: [] });
  });
});

describe("cartões por área", () => {
  const units = index.units.map((u) => ({ code: u.code, module: u.module, kinds: u.kinds }));
  const sections = (companyKind: string | null, isContracted = quantso) => areaSections({ areas: catalog.areas ?? [], units, companyKind, isContracted, moduleName: (m) => index.byCode.get(m)?.name ?? null });

  it("cadastros primeiro, áreas com algo contratado antes das outras, «Outros recursos» por último", () => {
    const s = sections("varejo");
    expect(s.map((x) => x.key)).toEqual(["cadastros", "pdv", "vendas", "fiscal", "outros"]);
    expect(s.find((x) => x.key === "outros")?.units).toEqual(["09.13"]);
    expect(s.find((x) => x.key === "cadastros")?.units).toEqual(["01.02", "01.04"]);
    expect(s.find((x) => x.key === "fiscal")?.description).toBe("Fiscal (NF-e, NFC-e, NFS-e e arquivos fiscais)");
  });

  it("área de outro tipo de empresa só aparece se já tiver algo contratado; tipo desconhecido mostra tudo", () => {
    expect(sections("varejo").some((x) => x.key === "gestao_contabil")).toBe(false);
    expect(sections("varejo", onSet(["51.01"])).some((x) => x.key === "gestao_contabil")).toBe(true);
    expect(sections(null).some((x) => x.key === "gestao_contabil")).toBe(true);
  });

  it("contagem do cartão Fiscal da Quantso: nada ligado, 3 para adicionar, 4 não liberados (2 bloqueados por dependência)", () => {
    const fiscal = sections("varejo").find((x) => x.key === "fiscal")!;
    expect(areaCounts(fiscal, lookup, quantso)).toEqual({ on: 0, canAdd: 3, unavailable: 4 });
    const pdv = sections("varejo").find((x) => x.key === "pdv")!;
    expect(areaCounts(pdv, lookup, quantso)).toEqual({ on: 2, canAdd: 0, unavailable: 0 });
  });
});

describe("«disponíveis» da árvore", () => {
  it("não conta o que depende de item que o ERP não liberou", () => {
    const statuses = new Map<string, ErpUnitStatus>();
    for (const u of index.units) statuses.set(u.code, unitStatus({ item: u, contracted: null, runtime: null, effective: null, mode: null }));
    // Módulo 02: substituição tributária e IBS/CBS são vendáveis, mas exigem NF-e ou NFC-e (não liberadas).
    expect(moduleSummary(index, "02", statuses).available).toBe(0);
    expect(moduleSummary(index, "22", statuses).available).toBe(3);
  });
});

describe("versão do catálogo com áreas", () => {
  it("sem a tabela, o hash é o de antes (versões gravadas mantêm o id); com a tabela, muda (vira versão nova com as áreas)", () => {
    const withoutAreas = normalizeCatalog(raw(ITEMS));
    expect(catalogHash(withoutAreas)).toBe(createHash("sha256").update(JSON.stringify(withoutAreas.items)).digest("hex"));
    expect(catalogHash(catalog)).not.toBe(catalogHash(withoutAreas));
  });

  it("versão gravada sem áreas é conferida de novo depois de 10 minutos (não a cada tela); com áreas, só depois de 6 horas", () => {
    const now = Date.parse("2026-12-11T12:00:00Z");
    const pointer = (minutesAgo: number): ErpCatalogPointer => ({ id: "homologacao__atual", kind: "atual", environment: "homologacao", currentId: "x", checkedAt: new Date(now - minutesAgo * 60_000).toISOString(), lastError: null, organizationId: "org", createdAt: "", updatedAt: "" });
    expect(catalogNeedsRefresh(pointer(5), now, true)).toBe(false);
    expect(catalogNeedsRefresh(pointer(11), now, true)).toBe(true);
    expect(catalogNeedsRefresh(pointer(11), now, false)).toBe(false);
    expect(catalogNeedsRefresh(pointer(6 * 60 + 1), now, false)).toBe(true);
  });
});
