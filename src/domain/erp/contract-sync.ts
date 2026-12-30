/**
 * O que acontece no contrato quando o ERP aplica uma alteração de módulos (etapa 2b da seção 22.1 de
 * docs/central-de-produtos.md). Módulo puro: a rotina do servidor (src/server/erp/contract-sync.ts) lê o contrato, os
 * preços e o catálogo, pede a decisão aqui e executa.
 *
 * Decisões do titular (12/12/2026): o módulo cobrado entra no contrato por aditivo que vale na hora (o cliente assina
 * depois); a mensalidade entra na próxima mensalidade, com valor cheio; a implantação é cobrada uma vez, à parte, no
 * próximo vencimento; sem preço = cortesia; em teste = sem cobrança; sem contrato = liga sem cobrança.
 *
 * Etapa 2c (30/12/2026): o módulo cobrado à parte que o ERP desliga sai do contrato por aditivo de retirada, sem
 * assinatura, que vale na hora (`turnedOff`); o desligamento agendado sai na data (`scheduledOff`). Desligar unidade do
 * pacote não muda o valor (o pacote tem preço fechado). Módulo cobrado com implantação avisa a Implantação
 * (`implementation`).
 *
 * Os textos (`message`) aparecem na aba Módulos ERP para quem não vê valores: sem preço e sem número de contrato. O
 * detalhe com valores vai na tarefa do Financeiro (`financeDetail`).
 */
import type { ProposalItem } from "@/domain/types";
import { formatDateKey } from "@/lib/format";
import { contractErpUnits, erpBaseItem, type ErpModuleLine } from "./contract-items";
import { isOffState, type PlannedChange } from "./license";
import { erpPriceSummary, priceOf, type ErpUnitPrice } from "./pricing";

export interface ErpContractSyncInput {
  plan: readonly Pick<PlannedChange, "code" | "from" | "to" | "effectiveAt">[];
  /** Preço de cada unidade para o contrato que recebe (sem contrato: só as fichas comerciais). */
  prices: Readonly<Record<string, ErpUnitPrice>>;
  /** Nome da unidade (ficha comercial ou catálogo). */
  nameOf: (code: string) => string;
  /** Contrato valendo que recebe os módulos (o mesmo da aba Módulos ERP); null = nenhum. */
  contract: { number: string; items: readonly ProposalItem[] } | null;
  /** Sem contrato valendo: número do contrato ainda não assinado (o módulo precisa entrar nele antes da assinatura). */
  pendingContractNumber: string | null;
  /** Produtos do catálogo da categoria ERP (dão o produto do item quando o contrato não tem o pacote). */
  erpProductIds: ReadonlySet<string>;
  /** Hoje (AAAA-MM-DD, fuso da operação). */
  today: string;
  /** Data (AAAA-MM-DD, fuso da operação) de um instante ISO. */
  dateOf: (iso: string) => string;
  fmt: (value: number) => string;
}

export interface ErpContractSyncDecision {
  /** `aditivo`: incluir os módulos por aditivo; os demais como em `ErpContractSync`. */
  status: "aditivo" | "sem_cobranca" | "sem_contrato" | "manual";
  /** Texto para a aba Módulos ERP (sem valores nem número do contrato). */
  message: string;
  /** Texto com valores e números para a tarefa do Financeiro (status `manual`). */
  financeDetail: string | null;
  /** Mensalidade e implantação a mais dos módulos cobrados (soma da tabela vigente). */
  monthly: number;
  setup: number;
  /** aditivo: vigência (AAAA-MM-DD), item que dá o produto e os módulos a incluir. */
  effectiveFrom: string | null;
  base: ProposalItem | null;
  lines: ErpModuleLine[];
  /** Módulos cobrados à parte que o ERP desligou agora: saem do contrato por aditivo de retirada (etapa 2c). */
  turnedOff: string[];
  /** Módulos cobrados à parte com desligamento agendado: saem do contrato na data (AAAA-MM-DD) do desligamento. */
  scheduledOff: { code: string; date: string }[];
  /** Módulos cobrados que ligam e têm implantação: o gestor da Implantação agenda com o cliente (etapa 2c). */
  implementation: { code: string; name: string }[];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Texto da alteração em que nada liga (só desliga, por exemplo): o servidor o troca pelo resultado da retirada. */
export const ERP_NOTHING_TO_CHARGE = "Nada a cobrar nesta alteração.";

/**
 * Decide o ajuste do contrato. A cobrança olha o que LIGA (de desligado ou em teste para ligado, ou «ligar na data»);
 * o que DESLIGA só conta quando é módulo cobrado à parte no contrato (`turnedOff` e `scheduledOff`).
 */
export function decideErpContractSync(input: ErpContractSyncInput): ErpContractSyncDecision {
  const summary = erpPriceSummary(input.plan, input.prices);
  const separate = input.contract ? contractErpUnits(input.contract.items) : new Map<string, string | null>();
  const chargedApart = (code: string) => separate.has(code) && separate.get(code) === null;
  const turnedOff = input.plan.filter((p) => isOffState(p.to) && chargedApart(p.code)).map((p) => p.code);
  const scheduledOff = input.plan
    .filter((p) => p.to === "suspension_scheduled" && chargedApart(p.code))
    .map((p) => {
      const date = p.effectiveAt ? input.dateOf(p.effectiveAt) : input.today;
      return { code: p.code, date: date < input.today ? input.today : date };
    });
  const implementation = summary.charged.flatMap((code) => {
    const price = priceOf(input.prices, code);
    return price.kind === "cobrado" && price.setup > 0 ? [{ code, name: input.nameOf(code) }] : [];
  });
  const out: ErpContractSyncDecision = { status: "sem_cobranca", message: "", financeDetail: null, monthly: summary.monthly, setup: summary.setup, effectiveFrom: null, base: null, lines: [], turnedOff, scheduledOff, implementation };

  if (summary.charged.length === 0) {
    const free = [
      summary.included.length ? `${summary.included.length} já no contrato` : null,
      summary.courtesy.length ? `${summary.courtesy.length} sem preço (cortesia)` : null,
      summary.trial.length ? `${summary.trial.length} em teste, sem cobrança durante o teste` : null,
    ].filter(Boolean);
    return { ...out, monthly: 0, setup: 0, message: free.length ? `Nada a cobrar: ${free.join(", ")}.` : ERP_NOTHING_TO_CHARGE };
  }

  const names = summary.charged.map((code) => `${code} ${input.nameOf(code)}`).join(", ");
  const amount = `+${input.fmt(summary.monthly)} por mês${summary.setup > 0 ? ` e implantação de ${input.fmt(summary.setup)}` : ""}`;
  const manual = (message: string, financeDetail: string): ErpContractSyncDecision => ({ ...out, status: "manual", message, financeDetail });

  if (!input.contract) {
    if (input.pendingContractNumber) {
      return manual(
        "O contrato do cliente ainda não foi assinado: o Financeiro inclui o módulo nos itens antes da assinatura.",
        `Ligado no ERP: ${names} (${amount}). O contrato ${input.pendingContractNumber} ainda não foi assinado: inclua o módulo nos itens antes da assinatura.`,
      );
    }
    return { ...out, status: "sem_contrato", message: "Cliente sem contrato valendo: ligou sem cobrança." };
  }

  const base = erpBaseItem(input.contract.items, input.erpProductIds);
  if (!base) {
    return manual(
      "O contrato não tem item do ERP para receber o módulo: o Financeiro faz o aditivo.",
      `Ligado no ERP: ${names} (${amount}). O contrato ${input.contract.number} não tem item do ERP (pacote ou produto da categoria ERP) para receber o módulo: faça o aditivo pelo Financeiro escolhendo o produto.`,
    );
  }

  const dateOf = (code: string) => {
    const planned = input.plan.find((p) => p.code === code);
    return planned?.to === "activation_scheduled" && planned.effectiveAt ? input.dateOf(planned.effectiveAt) : input.today;
  };
  const dates = [...new Set(summary.charged.map(dateOf))].sort();
  if (dates.length > 1) {
    return manual(
      "Módulos cobrados que ligam em datas diferentes: o Financeiro faz um aditivo por data.",
      `Ligado no ERP: ${names} (${amount}), em datas diferentes (${dates.map((d) => formatDateKey(d)).join(", ")}). Faça um aditivo por data no contrato ${input.contract.number}.`,
    );
  }

  const lines: ErpModuleLine[] = summary.charged.map((code) => {
    const price = priceOf(input.prices, code);
    if (price.kind !== "cobrado") throw new Error(`Preço da unidade ${code} mudou durante o ajuste`);
    return { code, name: input.nameOf(code), monthly: price.monthly, setup: price.setup, priceVersion: price.priceVersion };
  });
  const effectiveFrom = dates[0] < input.today ? input.today : dates[0];
  return { ...out, status: "aditivo", message: `${plural(lines.length, "módulo cobrado entrou", "módulos cobrados entraram")} no contrato por aditivo.`, effectiveFrom, base, lines };
}

/** Texto curto do resultado para a aba Módulos ERP. */
export const ERP_CONTRACT_SYNC_LABELS: Record<"processando" | "aditivo" | "sem_cobranca" | "sem_contrato" | "manual" | "falhou", string> = {
  processando: "Ajustando o contrato",
  aditivo: "Aditivo aplicado",
  sem_cobranca: "Sem cobrança",
  sem_contrato: "Sem contrato",
  manual: "Com o Financeiro",
  falhou: "Ajuste com erro",
};
