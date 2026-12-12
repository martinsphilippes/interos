/**
 * Preço de ligar cada item do ERP para ESTE cliente (etapa 2a da seção 22.1 de docs/central-de-produtos.md): o preço
 * avulso vigente da Gestão de Produtos e o contrato que está valendo (o que já vem no pacote do contrato não é cobrado
 * de novo). Só informa: o contrato e a cobrança não mudam aqui.
 *
 * Decisões do titular (12/12/2026): a cobrança começa na próxima mensalidade, com valor cheio; item sem preço liga como
 * cortesia (com motivo); cliente sem contrato liga sem cobrança, com aviso; em teste, sem cobrança durante o teste.
 *
 * Módulo puro: usado pelo servidor (monta os preços) e pela tela (soma do que foi preparado).
 */
import { AMENDABLE_CONTRACT_STATUSES } from "@/domain/contract-snapshot";
import { contractErpUnits } from "@/domain/erp/contract-items";
import { describePrice, monthlyFor, money, type CommercialModule } from "@/domain/products/commercial";
import { sellingPrice } from "@/domain/products/quote";
import type { Contract, ProposalItem } from "@/domain/types";
import type { ErpLicenseItemState } from "./types";

export type ErpUnitPrice =
  /**
   * Cobrado à parte: mensalidade de 1 unidade (por quantidade e por faixa: a primeira), implantação (cobrança única) e a
   * versão do preço usada (vai para o item do contrato no aditivo).
   */
  | { kind: "cobrado"; monthly: number; setup: number; description: string; priceVersion: number }
  /** Já está no contrato: no pacote (`packageName`) ou como módulo avulso já cobrado (null). Não é cobrado de novo. */
  | { kind: "incluido"; packageName: string | null }
  /** Sem preço para vender agora: liga como cortesia, com motivo. */
  | { kind: "sem_preco"; reason: string };

export interface ErpPriceContext {
  /** Fichas comerciais por código da unidade. */
  modules: ReadonlyMap<string, CommercialModule>;
  /** Unidades já pagas no contrato que está valendo → nome do pacote (módulo avulso: null). */
  included: ReadonlyMap<string, string | null>;
  /** Dia do preço (AAAA-MM-DD, fuso da operação). */
  date: string;
  /** Formata reais (formatCurrency). */
  fmt: (value: number) => string;
}

const NO_PRICE: ErpUnitPrice = { kind: "sem_preco", reason: "Sem preço cadastrado" };

export function erpUnitPrice(code: string, ctx: ErpPriceContext): ErpUnitPrice {
  if (ctx.included.has(code)) return { kind: "incluido", packageName: ctx.included.get(code) ?? null };
  const record = ctx.modules.get(code);
  const price = sellingPrice(record, ctx.date);
  if (price) return { kind: "cobrado", monthly: monthlyFor(price, 1), setup: money(price.setup), description: describePrice(price, ctx.fmt), priceVersion: price.version };
  if (!record) return NO_PRICE;
  switch (record.status) {
    case "a_venda":
      return { kind: "sem_preco", reason: "Sem preço vigente hoje" };
    case "sob_consulta":
      return { kind: "sem_preco", reason: "Preço sob consulta" };
    case "rascunho":
      return { kind: "sem_preco", reason: "Preço em definição" };
    case "descontinuado":
      return { kind: "sem_preco", reason: "Descontinuado (não entra em vendas novas)" };
  }
}

/** Preços das unidades com ficha comercial ou no pacote do contrato (as demais: `priceOf` responde «Sem preço cadastrado»). */
export function erpPrices(ctx: ErpPriceContext): Record<string, ErpUnitPrice> {
  const out: Record<string, ErpUnitPrice> = {};
  for (const code of new Set([...ctx.modules.keys(), ...ctx.included.keys()])) out[code] = erpUnitPrice(code, ctx);
  return out;
}

/** Preço de uma unidade na visão (sem ficha e fora do pacote = sem preço cadastrado). */
export function priceOf(prices: Readonly<Record<string, ErpUnitPrice>>, code: string): ErpUnitPrice {
  return prices[code] ?? NO_PRICE;
}

/** Texto do preço na tela («R$ 49,90/mês», «Incluído no pacote X», «Sem preço cadastrado: liga como cortesia»). */
export function erpPriceText(price: ErpUnitPrice): string {
  if (price.kind === "cobrado") return price.description;
  if (price.kind === "incluido") return price.packageName ? `Incluído no pacote ${price.packageName}` : "Já cobrado no contrato";
  return `${price.reason}: liga como cortesia`;
}

/**
 * Contrato que recebe o que é ligado no ERP: valendo (as situações que aceitam aditivo), com cobrança recorrente e
 * que não seja venda simples. Havendo mais de um, o que já tem pacote do ERP; depois, o mais novo.
 */
export function currentErpContract<C extends Pick<Contract, "status" | "recurrence" | "saleMode" | "items" | "startDate" | "createdAt">>(contracts: readonly C[]): C | null {
  const valid = contracts.filter((c) => AMENDABLE_CONTRACT_STATUSES.includes(c.status) && c.recurrence !== "unico" && c.saleMode !== "venda_simples");
  const hasErp = (c: C) => (c.items.some((i) => i.erp) ? 1 : 0);
  const since = (c: C) => c.startDate ?? c.createdAt ?? "";
  return [...valid].sort((a, b) => hasErp(b) - hasErp(a) || since(b).localeCompare(since(a)))[0] ?? null;
}

/**
 * Unidades que o contrato já paga (o que o cliente assinou): as dos pacotes do ERP (→ nome do pacote) e os módulos
 * avulsos incluídos por aditivo (→ null).
 */
export function includedErpUnits(items: readonly ProposalItem[]): Map<string, string | null> {
  return contractErpUnits(items);
}

/** O que a aba recebe do servidor (só para quem tem «Visualizar valores»). */
export interface ErpCommercialView {
  /**
   * Contrato que recebe o que for ligado; null = cliente sem contrato (liga sem cobrança). Id e número só para quem vê o
   * contrato no Financeiro; mensalidade só com «Valores do contrato».
   */
  contract: { id: string | null; number: string | null; monthlyTotal: number | null; packages: string[] } | null;
  /** Preço das unidades com ficha comercial ou no pacote do contrato (consultar com `priceOf`). */
  prices: Record<string, ErpUnitPrice>;
}

export interface ErpPriceSummary {
  /** Mensalidade a mais: itens cobrados que vão ligar (no teste, não). */
  monthly: number;
  /** Implantação (cobrança única) dos itens cobrados. */
  setup: number;
  charged: string[];
  /** Já no contrato (pacote ou módulo avulso). */
  included: string[];
  /** Sem preço: ligam como cortesia. */
  courtesy: string[];
  /** Em teste: sem cobrança durante o teste. */
  trial: string[];
}

/** Uma unidade que muda (rascunho da tela ou plano da revisão). */
export interface ErpPriceChange {
  code: string;
  to: ErpLicenseItemState | string;
  from: ErpLicenseItemState | string | null;
}

/** Já pago antes da mudança (ligado, ou ligado com desligamento agendado). O teste não conta: ao efetivar, passa a cobrar. */
const PAID_STATES: readonly string[] = ["active", "suspension_scheduled"];

/**
 * Soma do que vai LIGAR (de desligado ou em teste para ligado, ou «ligar na data»), pelo preço de cada unidade.
 * Desligar não entra: os itens do contrato ainda não têm preço por unidade (etapa 2b).
 */
export function erpPriceSummary(changes: readonly ErpPriceChange[], prices: Readonly<Record<string, ErpUnitPrice>>): ErpPriceSummary {
  const out: ErpPriceSummary = { monthly: 0, setup: 0, charged: [], included: [], courtesy: [], trial: [] };
  for (const change of changes) {
    if (change.from && PAID_STATES.includes(change.from)) continue;
    if (change.to === "trial") {
      out.trial.push(change.code);
      continue;
    }
    if (change.to !== "active" && change.to !== "activation_scheduled") continue;
    const price = priceOf(prices, change.code);
    if (price.kind === "sem_preco") out.courtesy.push(change.code);
    else if (price.kind === "incluido") out.included.push(change.code);
    else {
      out.charged.push(change.code);
      out.monthly += price.monthly;
      out.setup += price.setup;
    }
  }
  out.monthly = money(out.monthly);
  out.setup = money(out.setup);
  return out;
}

/** Linha curta da soma (barra de alterações e revisão). Vazia quando nada do que vai ligar tem preço ou aviso. */
export function erpPriceSummaryText(summary: ErpPriceSummary, hasContract: boolean, fmt: (value: number) => string): string {
  const parts: string[] = [];
  if (summary.charged.length) parts.push(hasContract ? `+${fmt(summary.monthly)} por mês${summary.setup > 0 ? ` e implantação de ${fmt(summary.setup)}` : ""}` : "cliente sem contrato: liga sem cobrança");
  if (summary.included.length) parts.push(`${summary.included.length} já no contrato`);
  if (summary.courtesy.length) parts.push(`${summary.courtesy.length} sem preço (cortesia)`);
  if (summary.trial.length) parts.push(`${summary.trial.length} em teste, sem cobrança`);
  const text = parts.join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
