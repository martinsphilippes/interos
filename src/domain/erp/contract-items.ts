/**
 * Itens do ERP no contrato: o pacote vendido e os módulos avulsos ligados na aba Módulos ERP (etapa 2b da seção 22.1 de
 * docs/central-de-produtos.md). Módulo puro: usado pelo Financeiro (aditivo, edição de itens e documento), pela aba
 * Módulos ERP (preço) e pela rotina que faz o aditivo quando o ERP aplica a alteração.
 *
 * O mesmo produto pode aparecer mais de uma vez no contrato (o pacote e cada módulo avulso usam o produto do ERP do
 * contrato): a origem do ERP (`erp`) é o que diferencia os itens entre uma versão e outra — `contractItemKey`.
 */
import type { ContractErpRef, ProposalItem } from "@/domain/types";

/** Limite do nome do item no Financeiro (a edição dos itens recusaria um nome maior). */
export const CONTRACT_ITEM_NAME_MAX = 120;

/** Unidades comerciais do item (pacote: as vendidas; módulo avulso: a própria). */
export function erpRefUnits(ref: ContractErpRef): string[] {
  return ref.kind === "pacote" ? [...ref.units] : [ref.unit];
}

/** Nomes dos módulos que o cliente lê no documento (mesma ordem de `erpRefUnits`). */
export function erpRefUnitNames(ref: ContractErpRef): string[] {
  return ref.kind === "pacote" ? [...ref.unitNames] : [ref.unitName];
}

export function cloneErpRef(ref: ContractErpRef): ContractErpRef {
  return ref.kind === "pacote" ? { ...ref, units: [...ref.units], unitNames: [...ref.unitNames] } : { ...ref };
}

/** Texto curto da origem do item no Financeiro. */
export function erpRefLabel(ref: ContractErpRef): string {
  return ref.kind === "pacote" ? `Pacote ${ref.packageName} (versão ${ref.packageVersion}) · ${ref.unitNames.join(", ")}` : `Módulo avulso do ERP: ${ref.unitName} (${ref.unit})`;
}

/** Origem do ERP como chave (`pacote:<id>` ou `modulo:<código>`); item sem ERP: null. */
export function erpRefKey(ref: ContractErpRef | undefined | null): string | null {
  if (!ref) return null;
  return ref.kind === "pacote" ? `pacote:${ref.packageId}` : `modulo:${ref.unit}`;
}

/** Identidade do item entre versões do contrato: o produto e, quando houver, a origem do ERP. */
export function contractItemKey(item: Pick<ProposalItem, "productId" | "erp">): string {
  const erp = erpRefKey(item.erp);
  return erp ? `${item.productId}|${erp}` : item.productId;
}

/**
 * Devolve a origem do ERP aos itens que vêm da tela (o pacote e os módulos não se editam): pela chave enviada (`erpKey`)
 * quando houver — só vale chave que existe no contrato, com o mesmo produto; `erpKey: null` = item sem ERP. Sem o campo
 * (tela antiga), na ordem dos itens do mesmo produto.
 */
export function reattachErpRefs(rows: readonly { productId: string; erpKey?: string | null }[], previous: readonly Pick<ProposalItem, "productId" | "erp">[]): (ContractErpRef | undefined)[] {
  const pool = previous.filter((p) => p.erp);
  const out: (ContractErpRef | undefined)[] = rows.map(() => undefined);
  rows.forEach((row, index) => {
    if (typeof row.erpKey !== "string") return;
    const at = pool.findIndex((p) => p.productId === row.productId && erpRefKey(p.erp) === row.erpKey);
    if (at < 0) return;
    const [kept] = pool.splice(at, 1);
    out[index] = cloneErpRef(kept.erp!);
  });
  rows.forEach((row, index) => {
    if (row.erpKey !== undefined) return;
    const at = pool.findIndex((p) => p.productId === row.productId);
    if (at < 0) return;
    const [kept] = pool.splice(at, 1);
    out[index] = cloneErpRef(kept.erp!);
  });
  return out;
}

/** Unidades que o contrato já paga: no pacote (→ nome do pacote) ou como módulo avulso (→ null). */
export function contractErpUnits(items: readonly Pick<ProposalItem, "erp">[]): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const item of items) {
    if (!item.erp) continue;
    if (item.erp.kind === "pacote") {
      for (const code of item.erp.units) if (!out.has(code)) out.set(code, item.erp.packageName);
    } else if (!out.has(item.erp.unit)) out.set(item.erp.unit, null);
  }
  return out;
}

/**
 * Itens do aditivo de retirada (etapa 2c): o contrato sem os módulos AVULSOS das unidades desligadas. O pacote fica
 * inteiro (tem preço fechado: desligar uma unidade dele não muda o valor) e os demais itens também.
 */
export function withoutErpModules<I extends Pick<ProposalItem, "erp">>(items: readonly I[], codes: readonly string[]): { kept: I[]; removed: I[] } {
  const off = new Set(codes);
  const kept: I[] = [];
  const removed: I[] = [];
  for (const item of items) (item.erp?.kind === "modulo" && off.has(item.erp.unit) ? removed : kept).push(item);
  return { kept, removed };
}

/**
 * Item que dá o produto aos módulos avulsos: o do pacote do ERP; sem pacote, o primeiro item de um produto do ERP
 * (categoria "erp" do catálogo). Sem nenhum dos dois: null (o Financeiro decide o produto).
 */
export function erpBaseItem<I extends Pick<ProposalItem, "productId" | "erp">>(items: readonly I[], erpProductIds: ReadonlySet<string>): I | null {
  return items.find((i) => i.erp?.kind === "pacote") ?? items.find((i) => erpProductIds.has(i.productId)) ?? null;
}

/** Módulo avulso a incluir: o preço de tabela vigente (1 unidade) e a implantação (cobrança única). */
export interface ErpModuleLine {
  code: string;
  name: string;
  monthly: number;
  setup: number;
  priceVersion: number | null;
}

/** Item do contrato de um módulo avulso: produto do ERP do contrato, 1 unidade, sem desconto (preço de tabela). */
export function erpModuleItem(product: { id: string; name: string }, line: ErpModuleLine, changeId: string): ProposalItem {
  return {
    productId: product.id,
    productName: `${product.name} — módulo ${line.name}`.slice(0, CONTRACT_ITEM_NAME_MAX),
    quantity: 1,
    setupValue: line.setup,
    monthlyValue: line.monthly,
    hardwareValue: 0,
    discountPct: 0,
    erp: { kind: "modulo", unit: line.code, unitName: line.name, priceVersion: line.priceVersion, changeId },
  };
}
