/**
 * Pontos de partida e assistente "Criar empresa no ERP": unidade vendável que depende, direto ou em cadeia, de outra que
 * o ERP ainda não liberou fica de fora do pacote e aparece travada com o motivo escrito — a mesma regra da aba
 * (`unitOffer`). Caso real de 11/12/2026: 12.01 Loja virtual exige 04.01 Emissão de NF-e, e Substituição tributária
 * exige NF-e ou NFC-e, ambas aguardando homologação externa; antes, o pacote e o assistente deixavam marcar e só o
 * servidor recusava, na revisão.
 */
import { describe, expect, it } from "vitest";
import { isOfferAvailable, offerBlockReason, offerLookupFromIndex, unitOffer } from "@/domain/erp/areas";
import { indexCatalog, normalizeCatalog } from "@/domain/erp/catalog";
import { packageUnits } from "@/domain/erp/packages";

const index = indexCatalog(
  normalizeCatalog({
    catalogVersion: "teste",
    items: [
      { code: "02", name: "Fiscal" },
      { code: "02.09", name: "Substituição tributária", commercialUnit: "02.09", devStatus: "OP", dependencies: { requiredAnyOf: [["04.01", "04.02"]] } },
      { code: "02.14", name: "Configuração IBS e CBS", commercialUnit: "02.14", devStatus: "OP", dependencies: { requiredAnyOf: [["04.01", "04.05"]] } },
      { code: "04", name: "Documentos fiscais" },
      { code: "04.01", name: "Emissão de NF-e", commercialUnit: "04.01", devStatus: "EXT" },
      { code: "04.02", name: "Emissão de NFC-e", commercialUnit: "04.02", devStatus: "OP", sellable: false },
      { code: "04.05", name: "Emissão liberada", commercialUnit: "04.05", devStatus: "OP" },
      { code: "12", name: "Canais" },
      { code: "12.01", name: "Loja virtual", commercialUnit: "12.01", devStatus: "OP", dependencies: { required: ["04.01"] } },
      { code: "12.02", name: "Cupons", commercialUnit: "12.02", devStatus: "OP", dependencies: { required: ["12.01"] } },
      { code: "12.03", name: "Vitrine", commercialUnit: "12.03", devStatus: "OP", dependencies: { required: ["04.05"] } },
      { code: "13", name: "Ciclo" },
      { code: "13.01", name: "A", commercialUnit: "13.01", devStatus: "OP", dependencies: { required: ["13.02", "04.01"] } },
      { code: "13.02", name: "B", commercialUnit: "13.02", devStatus: "OP", dependencies: { required: ["13.01"] } },
    ],
  }),
);
const lookup = offerLookupFromIndex(index);
const nameOf = (code: string) => index.byCode.get(code)?.name;
/** Empresa nova: nada ligado ainda. */
const offer = (code: string) => unitOffer(code, lookup, () => false);
const reason = (code: string) => offerBlockReason(offer(code), lookup, nameOf);

describe("unidade travada por dependência ainda não liberada (empresa nova)", () => {
  it("trava quem exige uma não liberada, direto ou em cadeia, e explica pela que trava", () => {
    expect(isOfferAvailable(offer("12.01"))).toBe(false);
    expect(reason("12.01")).toBe("Depende de 04.01 Emissão de NF-e, ainda não liberada no ERP.");
    expect(isOfferAvailable(offer("12.02"))).toBe(false);
    expect(reason("12.02")).toBe("Depende de 04.01 Emissão de NF-e, ainda não liberada no ERP.");
  });

  it("no 'basta um', trava só sem alternativa liberada, e o motivo usa 'ou'", () => {
    expect(reason("02.09")).toBe("Depende de 04.01 Emissão de NF-e ou 04.02 Emissão de NFC-e, ainda não liberadas no ERP.");
    expect(isOfferAvailable(offer("02.14"))).toBe(true);
    expect(reason("02.14")).toBeNull();
  });

  it("ciclo não muda o resultado conforme a ordem: os dois lados travam pela mesma raiz", () => {
    expect(reason("13.01")).toBe("Depende de 04.01 Emissão de NF-e, ainda não liberada no ERP.");
    expect(reason("13.02")).toBe("Depende de 04.01 Emissão de NF-e, ainda não liberada no ERP.");
  });

  it("não liberada aparece como tal; quem pode ligar não tem motivo", () => {
    expect(reason("04.01")).toBe("Ainda não liberada no ERP.");
    expect(reason("12.03")).toBeNull();
  });

  it("o ponto de partida deixa de fora as travadas e as não liberadas, mas mantém a de 'basta um' com alternativa", () => {
    const pkg = { key: "teste", name: "Teste", description: "", kind: "varejo" as const, units: ["12.01", "12.02", "12.03", "02.09", "02.14", "04.01", "99.99"] };
    expect(packageUnits(index, pkg)).toEqual({ units: ["02.14", "12.03"], skipped: ["02.09", "04.01", "12.01", "12.02", "99.99"] });
  });
});
