/**
 * Comissões v2 e Contas a Pagar: rótulos, tons e grupos de status. Puro (sem Firestore e sem React): usado pelos
 * serviços, pelas telas do Financeiro e pelos relatórios, para que o texto exibido seja o mesmo em todo lugar.
 */
import { plural } from "@/lib/format";
import type {
  CommissionBaseKind,
  CommissionBaseSource,
  CommissionRevenueType,
  CommissionRuleScope,
  CommissionStatus,
  CommissionTrigger,
  PayableCategory,
  PayableOrigin,
  PayableStatus,
} from "./types";

type Variant = "default" | "success" | "warning" | "danger" | "info" | "brand" | "purple" | "secondary" | "muted";

export const COMMISSION_REVENUE_LABELS: Record<CommissionRevenueType, string> = { setup: "Adesão/setup", recorrencia: "Recorrência", hardware: "Hardware" };
export const COMMISSION_REVENUE_TYPES: CommissionRevenueType[] = ["setup", "recorrencia", "hardware"];

export const COMMISSION_STATUSES: CommissionStatus[] = ["prevista", "em_carencia", "aguardando_recebimento", "liberada", "titulo_gerado", "paga", "bloqueada", "cancelada", "estornada"];

/** "liberada" é exibida como "Elegível" (o valor gravado continua "liberada" por compatibilidade). */
export const COMMISSION_STATUS_LABELS: Record<CommissionStatus, string> = {
  prevista: "Prevista",
  em_carencia: "Em carência",
  aguardando_recebimento: "Aguardando recebimento",
  liberada: "Elegível",
  titulo_gerado: "Título gerado",
  paga: "Paga",
  bloqueada: "Bloqueada",
  cancelada: "Cancelada",
  estornada: "Estornada",
};

export const COMMISSION_STATUS_VARIANT: Record<CommissionStatus, Variant> = {
  prevista: "muted",
  em_carencia: "info",
  aguardando_recebimento: "warning",
  liberada: "brand",
  titulo_gerado: "secondary",
  paga: "success",
  bloqueada: "danger",
  cancelada: "muted",
  estornada: "danger",
};

/** Ainda não adquiridas (o motor reavalia; cancelamento do contrato as cancela). */
export const COMMISSION_PENDING_STATUSES: readonly CommissionStatus[] = ["prevista", "em_carencia", "aguardando_recebimento"];
/** Já elegíveis (entram em contas a pagar). */
export const COMMISSION_EARNED_STATUSES: readonly CommissionStatus[] = ["liberada", "titulo_gerado", "paga"];
/** Não contam em nenhum total. */
export const COMMISSION_VOID_STATUSES: readonly CommissionStatus[] = ["cancelada", "estornada"];

/** Filtro de situação que junta as canceladas e as estornadas: a lista que soma o cartão "Canceladas e estornadas". */
export const COMMISSION_VOID_FILTER = "canceladas_estornadas";
export type CommissionStatusFilter = CommissionStatus | typeof COMMISSION_VOID_FILTER;

/** A comissão entra na lista com este filtro de situação? Sem filtro, canceladas e estornadas ficam de fora. */
export function inCommissionStatusFilter(status: CommissionStatus, filter: CommissionStatusFilter | undefined): boolean {
  if (!filter) return !COMMISSION_VOID_STATUSES.includes(status);
  if (filter === COMMISSION_VOID_FILTER) return COMMISSION_VOID_STATUSES.includes(status);
  return status === filter;
}

export const COMMISSION_TRIGGER_LABELS: Record<CommissionTrigger, string> = {
  venda: "Na venda",
  contrato_assinado: "Na assinatura do contrato",
  primeiro_pagamento: "No primeiro pagamento do contrato",
  pagamento: "No recebimento da cobrança",
  permanencia: "Após a carência (permanência)",
  pagamento_e_permanencia: "Recebimento + carência",
  mensalidade_n: "Na N-ésima mensalidade paga",
  licenca_aplicada: "Na licença aplicada pelo ERP",
  faturamento: "No faturamento da cobrança",
};

/** Gatilho por extenso com o número da mensalidade ("Na 3ª mensalidade paga"). */
export function commissionTriggerText(trigger: CommissionTrigger, releaseInstallment?: number): string {
  return trigger === "mensalidade_n" ? `Na ${releaseInstallment ?? 3}ª mensalidade paga` : COMMISSION_TRIGGER_LABELS[trigger];
}

export const COMMISSION_BASE_LABELS: Record<CommissionBaseSource, string> = { contratado: "Valor contratado", recebido: "Valor recebido" };

export const COMMISSION_BASE_KINDS: CommissionBaseKind[] = ["liquido", "bruto", "referencia"];
export const COMMISSION_BASE_KIND_LABELS: Record<CommissionBaseKind, string> = { bruto: "Valor bruto", liquido: "Valor líquido", referencia: "Valor fixo de referência" };

/**
 * Status exibidos no controle de comissões (pedido do comercial). Derivados dos status gravados — sem status duplicado:
 * "Aprovada" = título da comissão aprovado/programado em Contas a Pagar; "Aguardando condição" = carência ou recebimento.
 */
export type CommissionDisplayStatus = "prevista" | "aguardando_condicao" | "liberada" | "aprovada" | "paga" | "cancelada" | "estornada" | "bloqueada";
export const COMMISSION_DISPLAY_STATUSES: CommissionDisplayStatus[] = ["prevista", "aguardando_condicao", "liberada", "aprovada", "paga", "cancelada", "estornada", "bloqueada"];
export const COMMISSION_DISPLAY_LABELS: Record<CommissionDisplayStatus, string> = {
  prevista: "Prevista",
  aguardando_condicao: "Aguardando condição de liberação",
  liberada: "Liberada",
  aprovada: "Aprovada",
  paga: "Paga",
  cancelada: "Cancelada",
  estornada: "Estornada",
  bloqueada: "Bloqueada",
};
export const COMMISSION_DISPLAY_VARIANT: Record<CommissionDisplayStatus, Variant> = {
  prevista: "muted",
  aguardando_condicao: "warning",
  liberada: "brand",
  aprovada: "info",
  paga: "success",
  cancelada: "muted",
  estornada: "danger",
  bloqueada: "danger",
};
/** Status gravado (+ status do título, quando houver) → status exibido. */
export function commissionDisplayStatus(status: CommissionStatus, payableStatus?: PayableStatus): CommissionDisplayStatus {
  switch (status) {
    case "prevista":
      return "prevista";
    case "em_carencia":
    case "aguardando_recebimento":
      return "aguardando_condicao";
    case "liberada":
      return "liberada";
    case "titulo_gerado":
      return payableStatus === "aprovado" || payableStatus === "a_pagar" ? "aprovada" : payableStatus === "pago" ? "paga" : "liberada";
    default:
      return status;
  }
}

export const COMMISSION_SCOPE_LABELS: Record<CommissionRuleScope | "produto", string> = {
  padrao: "Padrão",
  vendedor: "Por vendedor",
  contrato: "Exceção por contrato",
  produto: "Padrão do produto",
  parceiro: "Todos os escritórios",
  escritorio: "Exceção por escritório",
};

/** Abrangências das regras de escritório parceiro (Portal do Contador, D4); as demais são de vendedor. */
export const PARTNER_RULE_SCOPES: readonly CommissionRuleScope[] = ["parceiro", "escritorio"];
export const isPartnerRuleScope = (scope: CommissionRuleScope | "produto"): boolean => scope === "parceiro" || scope === "escritorio";

/** Comissão de escritório parceiro (beneficiário `officeId`, sem vendedor). */
export const isPartnerCommission = (c: { officeId?: string }): boolean => Boolean(c.officeId);

/**
 * Dono da comissão para visibilidade e filtros: o vendedor, ou `escritorio:<id>` na comissão de escritório parceiro.
 * Visão "todas" (Financeiro) inclui as de escritório; equipe e próprias (vendedor, gestor de vendas) nunca as incluem.
 */
export const commissionOwnerId = (c: { userId: string; officeId?: string }): string => (c.officeId ? `escritorio:${c.officeId}` : c.userId);

export const PAYABLE_STATUSES: PayableStatus[] = ["previsto", "aprovado", "a_pagar", "pago", "cancelado"];
export const PAYABLE_STATUS_LABELS: Record<PayableStatus, string> = { previsto: "Previsto", aprovado: "Aprovado", a_pagar: "A pagar", pago: "Pago", cancelado: "Cancelado" };
export const PAYABLE_STATUS_VARIANT: Record<PayableStatus, Variant> = { previsto: "muted", aprovado: "info", a_pagar: "warning", pago: "success", cancelado: "muted" };

// ---------------------------------------------------------------------------
// Cartões de Contas a Pagar (padrão dos painéis): o prazo dos títulos em aberto e o que foi pago no mês
// ---------------------------------------------------------------------------

/** Títulos em aberto: ainda vão sair do caixa (previsto → aprovado → a pagar). */
export const PAYABLE_OPEN_STATUSES = ["previsto", "aprovado", "a_pagar"] as const satisfies readonly PayableStatus[];
export type PayableOpenStatus = (typeof PAYABLE_OPEN_STATUSES)[number];
/** Até quantos dias à frente o título "vence logo" ("Vence até dd/mm"); depois disso ele é "Programado". */
export const PAYABLE_SOON_DAYS = 30;

/**
 * Faixa do prazo de um título em aberto, a mesma nos cartões e no filtro ?vencimento= da lista: `vencidos` (vencimento
 * antes de hoje), `30d` (de hoje até hoje + 30 dias, inclusive: "Vence até dd/mm") e `depois` ("Programado"). As três
 * não se sobrepõem: um título em aberto está em uma só.
 */
export type PayableDueWindow = "vencidos" | "30d" | "depois";

/** Último dia da faixa "Vence até" (hoje + 30 dias). Datas AAAA-MM-DD no fuso da operação. */
export function payableSoonUntil(today: string): string {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + PAYABLE_SOON_DAYS);
  return d.toISOString().slice(0, 10);
}

/** Faixa do prazo do título (`due` e `today` em AAAA-MM-DD); pago ou cancelado: null. `until`: `payableSoonUntil(today)` já calculado. */
export function payableDueWindow(status: PayableStatus, due: string, today: string, until?: string): PayableDueWindow | null {
  if (!(PAYABLE_OPEN_STATUSES as readonly PayableStatus[]).includes(status)) return null;
  if (due < today) return "vencidos";
  return due <= (until ?? payableSoonUntil(today)) ? "30d" : "depois";
}

/** Pago com baixa no mês (`paidOn` AAAA-MM-DD, `month` AAAA-MM), de qualquer vencimento: o cartão "Pago em (mês)". */
export const paidInMonth = (status: PayableStatus, paidOn: string | undefined, month: string): boolean => status === "pago" && Boolean(paidOn) && paidOn!.slice(0, 7) === month;

export interface PayableWindowTotal {
  count: number;
  amount: number;
  /** Quantos títulos de cada situação formam a faixa ("2 previstos · 1 aprovado · 3 a pagar"). */
  byStatus: Record<PayableOpenStatus, number>;
}

export interface PayableCardTotals {
  vencidos: PayableWindowTotal;
  "30d": PayableWindowTotal;
  depois: PayableWindowTotal;
  /** Pagos com baixa no mês corrente, de qualquer vencimento. */
  pagosMes: { count: number; amount: number };
  /** Último dia da faixa "Vence até" (AAAA-MM-DD). */
  until: string;
  /** Mês corrente (AAAA-MM). */
  month: string;
}

/** Linha mínima para os cartões: situação, vencimento e baixa em AAAA-MM-DD. */
export interface PayableCardRow {
  status: PayableStatus;
  due: string;
  paidOn?: string;
  amount: number;
}

/** Totais dos cartões: as três faixas do prazo (só títulos em aberto) e o pago no mês. Somas em centavos. */
export function payableCardTotals(rows: readonly PayableCardRow[], today: string): PayableCardTotals {
  const until = payableSoonUntil(today);
  const month = today.slice(0, 7);
  const windows = { vencidos: { count: 0, cents: 0, byStatus: { previsto: 0, aprovado: 0, a_pagar: 0 } }, "30d": { count: 0, cents: 0, byStatus: { previsto: 0, aprovado: 0, a_pagar: 0 } }, depois: { count: 0, cents: 0, byStatus: { previsto: 0, aprovado: 0, a_pagar: 0 } } };
  const paid = { count: 0, cents: 0 };
  for (const r of rows) {
    const w = payableDueWindow(r.status, r.due, today, until);
    if (w) {
      windows[w].count += 1;
      windows[w].cents += Math.round(r.amount * 100);
      windows[w].byStatus[r.status as PayableOpenStatus] += 1;
    }
    if (paidInMonth(r.status, r.paidOn, month)) {
      paid.count += 1;
      paid.cents += Math.round(r.amount * 100);
    }
  }
  const total = ({ count, cents, byStatus }: (typeof windows)["vencidos"]): PayableWindowTotal => ({ count, amount: cents / 100, byStatus });
  return { vencidos: total(windows.vencidos), "30d": total(windows["30d"]), depois: total(windows.depois), pagosMes: { count: paid.count, amount: paid.cents / 100 }, until, month };
}

const OPEN_STATUS_WORDS: Record<PayableOpenStatus, [singular: string, plural: string]> = { previsto: ["previsto", "previstos"], aprovado: ["aprovado", "aprovados"], a_pagar: ["a pagar", "a pagar"] };

/** "2 previstos · 1 aprovado · 3 a pagar": só as situações que há, na ordem do fluxo. Vazio quando não há nenhum. */
export function payableStatusBreakdown(byStatus: Record<PayableOpenStatus, number>): string {
  return PAYABLE_OPEN_STATUSES.filter((s) => byStatus[s] > 0)
    .map((s) => plural(byStatus[s], ...OPEN_STATUS_WORDS[s]))
    .join(" · ");
}

/** Categorias fixas do circuito (sempre válidas). As demais vêm do setting `contas_a_pagar`. */
export const PAYABLE_CATEGORIES: PayableCategory[] = ["comissao_comercial", "comissao_parceiro", "bonus", "outros", "estorno_comissao"];
/** Rótulos das categorias conhecidas (fixas + gerais propostas). Categoria desconhecida: `payableCategoryLabel`. */
export const PAYABLE_CATEGORY_LABELS: Record<string, string> = {
  comissao_comercial: "Comissão comercial",
  comissao_parceiro: "Comissão de parceiro",
  bonus: "Bônus",
  outros: "Outros",
  estorno_comissao: "Estorno de comissão",
  fornecedor: "Fornecedor",
  imposto: "Imposto",
  folha: "Folha de pagamento",
  aluguel: "Aluguel",
  servicos: "Serviços",
  software: "Software e assinaturas",
};
/** Rótulo de qualquer categoria (as do setting sem rótulo fixo viram "Primeira maiúscula" com espaços). */
export function payableCategoryLabel(category: string | undefined): string {
  if (!category) return "—";
  const known = PAYABLE_CATEGORY_LABELS[category];
  if (known) return known;
  const text = category.replace(/_/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}
export const PAYABLE_ORIGIN_LABELS: Record<PayableOrigin, string> = { comissao_automatica: "Comissão (automática)", bonus: "Bônus", manual: "Lançamento manual", estorno: "Estorno", recorrencia: "Recorrência (série)" };

/** "s1" → "Adesão 1/3" etc. (rótulo da parcela da chave). */
export function commissionSlotLabel(slot: string | undefined, revenueType: CommissionRevenueType, installments?: number): string {
  if (!slot) return COMMISSION_REVENUE_LABELS[revenueType];
  if (slot === "hw") return "Hardware";
  if (slot === "total") return "Adesão (total)";
  const n = Number(slot.slice(1));
  if (slot.startsWith("s")) return installments && installments > 1 ? `Adesão ${n}/${installments}` : "Adesão";
  if (slot.startsWith("m")) return `Mensalidade ${n}`;
  return slot;
}
