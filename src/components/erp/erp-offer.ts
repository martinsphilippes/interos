/**
 * Ponte entre as linhas da aba Módulos ERP (`ErpItemRow`) e a regra de oferta do domínio (`unitOffer`): a mesma
 * resposta para a árvore («Disponíveis para contratar») e para os cartões por área.
 */
import type { ErpOfferLookup } from "@/domain/erp/areas";
import { isOnState, type ErpDraftChange, type ErpLicenseItem } from "@/domain/erp/license";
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
