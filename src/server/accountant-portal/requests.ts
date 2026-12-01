/**
 * Portal do Contador — "Enviados à Intercert": os pedidos do escritório como ele os vê (seção 7.2). Nada interno da
 * decisão além do motivo escrito para o escritório: nem quem decidiu, nem por que é duplicado, nem o lead criado.
 */
import { PARTNER_REQUEST_KIND_LABELS, PARTNER_REQUEST_STATUS_LABELS, type PartnerRequestKind, type PartnerRequestStatus } from "@/domain/partners/types";
import { listOfficeRequests, type PortalScope } from "./scope";

export interface OfficeRequestView {
  id: string;
  kind: PartnerRequestKind;
  kindLabel: string;
  status: PartnerRequestStatus;
  statusLabel: string;
  /** Cliente do pedido (cadastrado ou corrigido). */
  subject: string;
  document?: string;
  requestedByName: string;
  createdAt: string;
  decidedAt?: string;
  /** O que a Intercert escreveu para o escritório (ou o resultado, quando aprovado sem motivo). */
  outcome?: string;
}

export async function getOfficeRequests(scope: PortalScope): Promise<OfficeRequestView[]> {
  const rows = await listOfficeRequests(scope);
  return rows.map((r) => {
    const approvedText = r.kind === "cadastro" ? "A Intercert vai entrar em contato com o cliente." : "O cadastro foi corrigido.";
    const outcome = r.status === "pendente" ? undefined : r.status === "recusada" && r.duplicate ? `Já em atendimento pela Intercert.${r.decisionNote ? ` ${r.decisionNote}` : ""}` : (r.decisionNote ?? (r.status === "aprovada" ? approvedText : undefined));
    return {
      id: r.id,
      kind: r.kind,
      kindLabel: PARTNER_REQUEST_KIND_LABELS[r.kind],
      status: r.status,
      statusLabel: r.status === "recusada" && r.duplicate ? "Já em atendimento" : PARTNER_REQUEST_STATUS_LABELS[r.status],
      subject: r.kind === "cadastro" ? (r.registration?.tradeName ?? "Cliente") : (r.clientName ?? "Cliente"),
      document: r.kind === "cadastro" ? r.registration?.document : undefined,
      requestedByName: r.requestedByName,
      createdAt: r.createdAt,
      decidedAt: r.reviewedAt,
      outcome,
    };
  });
}
