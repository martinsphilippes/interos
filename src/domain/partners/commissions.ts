/**
 * Portal do Contador — Minhas comissões (docs/portal-contador/03-especificacao.md, seção 7.4; decisão D4): a situação
 * da comissão no Interos dita para o escritório, em quatro grupos (previstas, a receber, pagas e canceladas). Puro.
 */
import type { CommissionRevenueType, CommissionStatus } from "@/domain/types";

export const PORTAL_COMMISSION_GROUPS = ["a_receber", "prevista", "paga", "cancelada"] as const;
export type PortalCommissionGroup = (typeof PORTAL_COMMISSION_GROUPS)[number];

export const PORTAL_COMMISSION_GROUP_LABELS: Record<PortalCommissionGroup, string> = {
  a_receber: "A receber",
  prevista: "Previstas",
  paga: "Pagas",
  cancelada: "Canceladas",
};

export function isPortalCommissionGroup(value: unknown): value is PortalCommissionGroup {
  return typeof value === "string" && (PORTAL_COMMISSION_GROUPS as readonly string[]).includes(value);
}

/**
 * Grupo da comissão para o escritório: ainda depende de algo (prevista, em carência, aguardando o cliente pagar) =
 * prevista; adquirida e ainda não paga (liberada, com pagamento agendado ou retida pela Intercert) = a receber.
 */
export function portalCommissionGroup(status: CommissionStatus): PortalCommissionGroup {
  if (status === "prevista" || status === "em_carencia" || status === "aguardando_recebimento") return "prevista";
  if (status === "liberada" || status === "titulo_gerado" || status === "bloqueada") return "a_receber";
  if (status === "paga") return "paga";
  return "cancelada";
}

/** Situação na linguagem do escritório (sem os termos internos de Contas a Pagar). */
export const PORTAL_COMMISSION_STATUS_LABELS: Record<CommissionStatus, string> = {
  prevista: "Prevista",
  em_carencia: "Em carência",
  aguardando_recebimento: "Aguardando o pagamento do cliente",
  liberada: "Liberada",
  titulo_gerado: "Pagamento agendado",
  paga: "Paga",
  bloqueada: "Retida pela Intercert",
  cancelada: "Cancelada",
  estornada: "Estornada",
};

export const PORTAL_REVENUE_LABELS: Record<CommissionRevenueType, string> = {
  setup: "Adesão",
  recorrencia: "Mensalidade",
  hardware: "Equipamento",
};

/** Parcela da comissão ("3ª mensalidade", "Adesão 2/3", "Equipamento"). */
export function portalSlotLabel(slot: string | undefined, revenueType: CommissionRevenueType): string {
  if (!slot) return PORTAL_REVENUE_LABELS[revenueType];
  if (slot.startsWith("hw")) return "Equipamento";
  const n = Number(slot.slice(1));
  if (slot.startsWith("m") && n > 0) return `${n}ª mensalidade`;
  if (slot.startsWith("s") && n > 1) return `Adesão (${n}ª parcela)`;
  return PORTAL_REVENUE_LABELS[revenueType];
}

export interface PortalCommissionTotals {
  totals: Record<PortalCommissionGroup, { count: number; amount: number }>;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function summarizePortalCommissions(rows: readonly { group: PortalCommissionGroup; amount: number }[]): PortalCommissionTotals["totals"] {
  const totals = Object.fromEntries(PORTAL_COMMISSION_GROUPS.map((g) => [g, { count: 0, amount: 0 }])) as PortalCommissionTotals["totals"];
  for (const r of rows) {
    totals[r.group].count += 1;
    totals[r.group].amount = round2(totals[r.group].amount + r.amount);
  }
  return totals;
}
