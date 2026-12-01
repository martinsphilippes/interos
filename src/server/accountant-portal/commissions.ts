/**
 * Portal do Contador — Minhas comissões (seção 7.4; decisão D4): as comissões do escritório ativo, projetadas para o
 * escritório inteiro. Projeção: cliente, sistema, parcela, competência, valor, situação e datas — nunca a base de
 * cálculo, a regra, o contrato, o vendedor ou o título interno.
 */
import { portalCommissionGroup, portalSlotLabel, summarizePortalCommissions, PORTAL_COMMISSION_STATUS_LABELS, type PortalCommissionGroup } from "@/domain/partners/commissions";
import type { CommissionStatus } from "@/domain/types";
import { commissionRecords, type PortalScope } from "./scope";

export interface PortalCommissionRow {
  id: string;
  clientName: string;
  system: string;
  slotLabel: string;
  /** AAAA-MM. */
  competence: string;
  amount: number;
  status: CommissionStatus;
  statusLabel: string;
  group: PortalCommissionGroup;
  /** Previsão: vencimento da cobrança do cliente que libera a comissão. */
  expectedAt?: string;
  eligibleAt?: string;
  /** Pagamento agendado pela Intercert. */
  paymentDueAt?: string;
  paidAt?: string;
}

export interface OfficeCommissions {
  rows: PortalCommissionRow[];
  totals: ReturnType<typeof summarizePortalCommissions>;
  /** Competências com comissão (AAAA-MM, da mais recente para a mais antiga), para o filtro. */
  competences: string[];
}

const ORDER: Record<PortalCommissionGroup, number> = { a_receber: 0, prevista: 1, paga: 2, cancelada: 3 };

export async function getOfficeCommissions(scope: PortalScope): Promise<OfficeCommissions> {
  const records = await commissionRecords(scope);
  const rows: PortalCommissionRow[] = records.map(({ commission: c, clientName, paymentDueAt, paidAt }) => ({
    id: c.id,
    clientName,
    system: c.productName ?? "Sistema",
    slotLabel: portalSlotLabel(c.slot, c.revenueType),
    competence: c.competence,
    amount: c.amount,
    status: c.status,
    statusLabel: PORTAL_COMMISSION_STATUS_LABELS[c.status],
    group: portalCommissionGroup(c.status),
    expectedAt: c.expectedAt,
    eligibleAt: c.eligibleAt,
    paymentDueAt,
    paidAt,
  }));
  // Em cada grupo, o que importa primeiro: a receber e previstas pela competência mais próxima; pagas e canceladas, as
  // mais recentes.
  const within = (a: PortalCommissionRow, b: PortalCommissionRow) => {
    if (a.group === "paga") return (b.paidAt ?? b.competence).localeCompare(a.paidAt ?? a.competence);
    if (a.group === "cancelada") return b.competence.localeCompare(a.competence);
    return a.competence.localeCompare(b.competence);
  };
  rows.sort((a, b) => ORDER[a.group] - ORDER[b.group] || within(a, b) || a.clientName.localeCompare(b.clientName, "pt-BR") || a.id.localeCompare(b.id));
  const competences = Array.from(new Set(rows.map((r) => r.competence))).sort().reverse();
  return { rows, totals: summarizePortalCommissions(rows), competences };
}
