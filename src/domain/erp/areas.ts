/**
 * Visão por área da aba Módulos ERP. O ERP abre e fecha o menu da empresa por ÁREA (tabela oficial
 * `translations.provisioningModules` do catálogo): sem nenhuma unidade de uma área contratada, a empresa não vê a área e
 * o ERP responde «Acesso não permitido». Por isso a tela mostra um cartão por área, com os mesmos agrupamentos do ERP,
 * e, dentro de cada uma, o que está ligado, o que pode ligar agora, o que precisa de outro item antes e o que o ERP
 * ainda não liberou.
 *
 * Módulo puro: usado pela tela (com o rascunho) e pelo servidor (contagem de «disponíveis» da árvore).
 */
import { compareCodes, isUnitSellable, type ErpCatalogArea, type ErpCatalogIndex } from "./catalog";

/** Nome curto do cartão (o rótulo do ERP vira a descrição). Chave nova do ERP usa o começo do rótulo. */
const AREA_TITLES: Record<string, string> = {
  pdv: "PDV e caixa",
  vendas: "Vendas",
  estoque: "Estoque",
  compras: "Compras",
  financeiro: "Financeiro",
  fiscal: "Fiscal",
  relatorios: "Relatórios",
  comercio_digital: "Comércio digital",
  gestao_contabil: "Gestão contábil",
  rede_certificacao: "Rede de certificação",
};

export function areaTitle(area: Pick<ErpCatalogArea, "key" | "label">): string {
  return AREA_TITLES[area.key] ?? (area.label.split(/[,(]/)[0].trim() || area.key);
}

/** Unidade como a regra de oferta precisa: se é vendável e as dependências já resolvidas para unidades. */
export interface ErpOfferUnit {
  code: string;
  sellable: boolean;
  /** Dependências obrigatórias diretas (unidades). */
  requires: readonly string[];
  /** Grupos "basta um" (unidades): pelo menos uma de cada grupo ligada. */
  requiresAny: readonly (readonly string[])[];
}

export type ErpOfferLookup = (code: string) => ErpOfferUnit | undefined;

export type ErpUnitOffer =
  /** Ligada (ou escolhida no rascunho, conforme o `isOn` usado). */
  | { kind: "ligado" }
  /** Pode ligar agora. `together`: dependências obrigatórias desligadas que entram junto no pedido (como na revisão). */
  | { kind: "pode_ligar"; together: string[] }
  /**
   * Falta outro item: grupo "basta um" sem nenhuma alternativa ligada, ou dependência obrigatória que o ERP ainda não
   * liberou. `blocked`: não dá para resolver agora (algum grupo não tem alternativa que possa ser ligada).
   */
  | { kind: "precisa_antes"; missing: string[][]; blocked: boolean }
  /** O ERP ainda não liberou para contratar (integração externa sem homologação, em desenvolvimento, planejado...). */
  | { kind: "nao_liberado" };

/**
 * Situação de uma unidade para quem vai contratar, dado o que está ligado (`isOn`, com ou sem o rascunho). Mesma regra
 * do planejamento do lote (`planLicenseChanges`): dependência obrigatória vendável entra junto; dependência obrigatória
 * que o ERP não liberou impede; grupo "basta um" exige a escolha de quem pede.
 */
export function unitOffer(code: string, lookup: ErpOfferLookup, isOn: (code: string) => boolean): ErpUnitOffer {
  if (isOn(code)) return { kind: "ligado" };
  const unit = lookup(code);
  if (!unit || !unit.sellable) return { kind: "nao_liberado" };
  const together: string[] = [];
  const missing: string[][] = [];
  const seen = new Set([code]);
  const turningOn: ErpOfferUnit[] = [unit];
  for (let i = 0; i < turningOn.length; i += 1) {
    for (const dep of turningOn[i].requires) {
      if (seen.has(dep) || isOn(dep)) continue;
      seen.add(dep);
      const depUnit = lookup(dep);
      // Código que não é unidade do catálogo não entra no lote (mesma regra do fechamento de dependências).
      if (!depUnit) continue;
      if (!depUnit.sellable) {
        missing.push([dep]);
        continue;
      }
      together.push(dep);
      turningOn.push(depUnit);
    }
  }
  const onAfter = new Set([code, ...together]);
  const willBeOn = (c: string) => onAfter.has(c) || isOn(c);
  for (const u of turningOn) {
    for (const group of u.requiresAny) {
      if (!group.length || group.some(willBeOn)) continue;
      const sorted = [...group].sort(compareCodes);
      if (!missing.some((g) => g.join() === sorted.join())) missing.push(sorted);
    }
  }
  if (missing.length) return { kind: "precisa_antes", missing, blocked: missing.some((group) => !group.some((c) => lookup(c)?.sellable === true)) };
  return { kind: "pode_ligar", together: together.sort(compareCodes) };
}

/** Dá para contratar agora (sozinha, com as obrigatórias que entram junto, ou escolhendo uma alternativa que pode ser ligada). */
export function isOfferAvailable(offer: ErpUnitOffer): boolean {
  return offer.kind === "pode_ligar" || (offer.kind === "precisa_antes" && !offer.blocked);
}

/**
 * Por que a unidade não pode ser ligada agora, em uma frase; null quando pode (ou quando falta só escolher uma
 * alternativa que pode ser ligada, o que a tela pede à parte). Cita só os grupos que travam — os sem nenhuma alternativa
 * liberada no ERP —, com "ou" entre as alternativas de um grupo "basta um". Ex.: "Depende de 04.01 Emissão de NF-e ou
 * 04.02 Emissão de NFC-e, ainda não liberadas no ERP."
 */
export function offerBlockReason(offer: ErpUnitOffer, lookup: ErpOfferLookup, nameOf: (code: string) => string | undefined): string | null {
  if (offer.kind === "nao_liberado") return "Ainda não liberada no ERP.";
  if (offer.kind !== "precisa_antes" || !offer.blocked) return null;
  const label = (code: string) => `${code} ${nameOf(code) ?? ""}`.trim();
  const groups = offer.missing.filter((group) => !group.some((code) => lookup(code)?.sellable === true));
  const parts = groups.map((group) => {
    const names = group.map(label);
    return names.length > 1 ? `${names.slice(0, -1).join(", ")} ou ${names[names.length - 1]}` : names[0];
  });
  const count = groups.reduce((total, group) => total + group.length, 0);
  return `Depende de ${parts.join(" e ")}, ainda não ${count > 1 ? "liberadas" : "liberada"} no ERP.`;
}

/** Consulta das unidades pelo índice do catálogo (servidor). */
export function offerLookupFromIndex(index: ErpCatalogIndex): ErpOfferLookup {
  return (code) => {
    const item = index.byCode.get(code);
    if (!item?.unit) return undefined;
    return { code, sellable: isUnitSellable(item), requires: index.requiredUnitsOf(code), requiresAny: index.requiredAnyUnitsOf(code) };
  };
}

/** Módulo dos cadastros básicos: o ERP os trata como sempre disponíveis, fora das áreas. */
const CADASTROS_MODULE = "01";

/**
 * O catálogo usa o tipo interno da empresa (`retail`, `accounting`, `certification`); a API de provisionamento devolve
 * o nome em português (`varejo`, `escritorio_contabil`, `parceiro_rede`), que é o gravado no vínculo.
 */
const KIND_ALIASES: Record<string, string> = { varejo: "retail", escritorio_contabil: "accounting", parceiro_rede: "certification" };

export function catalogCompanyKind(kind: string | null | undefined): string | null {
  const k = kind?.trim().toLowerCase();
  return k ? (KIND_ALIASES[k] ?? k) : null;
}

export interface ErpAreaSectionUnit {
  code: string;
  module: string;
  /** Tipos de empresa a que a unidade se aplica; null = todos. */
  kinds: readonly string[] | null;
}

export interface ErpAreaSection {
  /** Chave da área do ERP, ou `cadastros` / `outros` (agrupamentos do INTEROS para o que não é de área). */
  key: string;
  origin: "erp" | "cadastros" | "outros";
  title: string;
  /** Rótulo do ERP, quando diz mais que o título. */
  description: string | null;
  /** Unidades que aparecem para esta empresa, em ordem de código. */
  units: string[];
}

/**
 * Cartões da aba: os cadastros básicos primeiro, depois as áreas do ERP (as que têm algo contratado antes das outras,
 * cada grupo na ordem do ERP) e, por último, «Outros recursos» (unidades que não são de área). Área ou unidade de outro
 * tipo de empresa só aparece se já estiver contratada (tipo desconhecido mostra tudo).
 */
export function areaSections(input: {
  areas: readonly ErpCatalogArea[];
  units: readonly ErpAreaSectionUnit[];
  companyKind: string | null;
  isContracted: (code: string) => boolean;
  moduleName: (moduleCode: string) => string | null;
}): ErpAreaSection[] {
  const { areas, units, isContracted } = input;
  const companyKind = catalogCompanyKind(input.companyKind);
  const byCode = new Map(units.map((u) => [u.code, u]));
  const fits = (kinds: readonly string[] | null) => !companyKind || !kinds || kinds.includes(companyKind);
  const visibleUnit = (code: string) => {
    const unit = byCode.get(code);
    return Boolean(unit && (isContracted(code) || fits(unit.kinds)));
  };
  const inSomeArea = new Set(areas.flatMap((a) => a.units));

  const fromErp: { section: ErpAreaSection; contracted: boolean }[] = [];
  for (const area of areas) {
    const visible = area.units.filter(visibleUnit).sort(compareCodes);
    const contracted = visible.some(isContracted);
    if (!visible.length || (!contracted && !fits(area.kinds))) continue;
    const title = areaTitle(area);
    fromErp.push({ section: { key: area.key, origin: "erp", title, description: area.label !== title ? area.label : null, units: visible }, contracted });
  }

  const leftovers = units.filter((u) => !inSomeArea.has(u.code) && visibleUnit(u.code)).sort((a, b) => compareCodes(a.code, b.code));
  const cadastros = leftovers.filter((u) => u.module === CADASTROS_MODULE).map((u) => u.code);
  const outros = leftovers.filter((u) => u.module !== CADASTROS_MODULE).map((u) => u.code);

  const out: ErpAreaSection[] = [];
  if (cadastros.length) out.push({ key: "cadastros", origin: "cadastros", title: input.moduleName(CADASTROS_MODULE) ?? "Cadastros básicos", description: null, units: cadastros });
  out.push(...fromErp.filter((s) => s.contracted).map((s) => s.section), ...fromErp.filter((s) => !s.contracted).map((s) => s.section));
  if (outros.length) out.push({ key: "outros", origin: "outros", title: "Outros recursos", description: "Itens que não fazem parte de uma área do menu do ERP", units: outros });
  return out;
}

export interface ErpAreaCounts {
  /** Contratadas (ligadas). */
  on: number;
  /** Dá para adicionar agora. */
  canAdd: number;
  /** O ERP ainda não liberou, ou dependem de algo que ele não liberou. */
  unavailable: number;
}

/** Números do cartão, pelo contratado (sem o rascunho). */
export function areaCounts(section: Pick<ErpAreaSection, "units">, lookup: ErpOfferLookup, isContracted: (code: string) => boolean): ErpAreaCounts {
  const counts: ErpAreaCounts = { on: 0, canAdd: 0, unavailable: 0 };
  for (const code of section.units) {
    const offer = unitOffer(code, lookup, isContracted);
    if (offer.kind === "ligado") counts.on += 1;
    else if (isOfferAvailable(offer)) counts.canAdd += 1;
    else counts.unavailable += 1;
  }
  return counts;
}
