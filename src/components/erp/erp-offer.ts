/**
 * Ponte entre as linhas da aba Módulos ERP (`ErpItemRow`) e a regra de oferta do domínio (`unitOffer`): a mesma
 * resposta para a árvore («Disponíveis para contratar») e para os cartões por área.
 */
import { unitOffer, type ErpOfferLookup } from "@/domain/erp/areas";
import { isOnState, type ErpDraftChange, type ErpLicenseItem } from "@/domain/erp/license";
import type { ErpPriceChange } from "@/domain/erp/pricing";
import type { ErpItemRow } from "@/server/erp/company-view";

/** Consulta das unidades pelas linhas da tela (as dependências das unidades já vêm resolvidas para unidades). */
export function rowsOfferLookup(byCode: ReadonlyMap<string, ErpItemRow>): ErpOfferLookup {
  return (code) => {
    const row = byCode.get(code);
    return row && row.role === "unit" ? { code, sellable: row.sellable, requires: row.requires, requiresAny: row.requiresAny } : undefined;
  };
}

/** Ligada no contratado (sem o rascunho). */
export function contractedOn(contracted: ReadonlyMap<string, ErpLicenseItem>): (code: string) => boolean {
  return (code) => isOnState(contracted.get(code)?.state ?? null);
}

/** Ligada depois do rascunho (ativação agendada conta como ligada, como no planejamento do lote). */
export function desiredOn(contracted: ReadonlyMap<string, ErpLicenseItem>, draft: ReadonlyMap<string, ErpDraftChange>): (code: string) => boolean {
  return (code) => {
    const state = draft.get(code)?.state ?? contracted.get(code)?.state ?? null;
    return isOnState(state) || state === "activation_scheduled";
  };
}

/**
 * O que muda com o rascunho, para a soma de valores da barra: as escolhas e, para cada uma que liga, as obrigatórias que
 * entram junto (ligadas, como no planejamento do lote). A revisão confere com o plano completo.
 */
export function draftPriceChanges(list: readonly ErpDraftChange[], contracted: ReadonlyMap<string, ErpLicenseItem>, lookup: ErpOfferLookup, isDesired: (code: string) => boolean): ErpPriceChange[] {
  const out = new Map<string, ErpPriceChange>();
  const from = (code: string) => contracted.get(code)?.state ?? null;
  for (const change of list) out.set(change.code, { code: change.code, to: change.state, from: from(change.code) });
  for (const change of list) {
    if (!isOnState(change.state) && change.state !== "activation_scheduled") continue;
    const offer = unitOffer(change.code, lookup, (c) => c !== change.code && isDesired(c));
    if (offer.kind !== "pode_ligar") continue;
    for (const dep of offer.together) if (!out.has(dep)) out.set(dep, { code: dep, to: "active", from: from(dep) });
  }
  return [...out.values()];
}
