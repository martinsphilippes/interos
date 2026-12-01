import "server-only";
/**
 * Gatilhos dos avisos do Portal do Contador (seção 7.5; D-A5): o que vira aviso e com qual texto.
 * - pedido do escritório aprovado ou recusado (handlers de `partner.request_approved` e `partner.request_rejected`);
 * - comissão do escritório liberada, paga ou estornada (handlers de `commission.released`, `commission.paid` e
 *   `commission.reversed`; só a comissão com `officeId`);
 * - licença que entrou em "a vencer" (varredura diária `avisos_portal`, pela mesma leitura da tela Licenças; um
 *   e-mail de resumo por escritório e dia);
 * - certificado emitido ou pedido cancelado (handlers de `certificate.order_emitted` e `certificate.order_cancelled`) e
 *   certificado a vencer nos marcos de 30, 15 e 7 dias (na mesma varredura), a quem acompanha o pedido: o escritório
 *   que vendeu e os que têm o cliente na carteira com a categoria certificados (seção 7.8).
 * Textos sem base de cálculo, regra, contrato nem dado interno da decisão além do motivo da recusa.
 */
import { getById, list } from "@/server/db";
import { dateKey, formatCompetence, formatCurrency, formatDateKey } from "@/lib/format";
import { COLLECTIONS, type Client, type Commission } from "@/domain/types";
import type { CertificateOrder } from "@/domain/certificates";
import { linkAllows } from "@/domain/partners/links";
import { certificateReminderMark } from "@/domain/partners/notices";
import { effectiveSubmodules } from "@/domain/partners/submodules";
import { portalSlotLabel } from "@/domain/partners/commissions";
import type { PartnerClientLink, PartnerNoticeKind, PartnerOffice, PartnerRequest } from "@/domain/partners/types";
import { getOfficeLicenses } from "@/server/accountant-portal/licenses";
import { getOfficeCertificates } from "@/server/accountant-portal/certificates";
import { emailOffice, noticeOffice, type OfficeNoticeResult } from "./notices";

/** Pedido do escritório decidido pela Intercert. */
export async function noticeRequestDecision(requestId: string, approved: boolean): Promise<OfficeNoticeResult | null> {
  const request = await getById<PartnerRequest>(COLLECTIONS.partnerRequests, requestId);
  if (!request || (approved ? request.status !== "aprovada" : request.status !== "recusada")) return null;
  const who = request.kind === "cadastro" ? (request.registration?.tradeName ?? "cliente") : (request.clientName ?? "cliente");
  // Concordância: "Cadastro … aprovado"; "Correção … aprovada".
  const title =
    request.kind === "cadastro" ? `Cadastro de ${who} ${approved ? "aprovado" : "recusado"} pela Intercert` : `Correção do cadastro de ${who} ${approved ? "aprovada" : "recusada"} pela Intercert`;
  const body = approved
    ? request.kind === "cadastro"
      ? "O cliente segue para o comercial da Intercert."
      : "A correção foi gravada no cadastro do cliente."
    : `Motivo: ${request.decisionNote ?? "não informado"}`;
  return noticeOffice({
    officeId: request.officeId,
    kind: approved ? "pedido_aprovado" : "pedido_recusado",
    title,
    body,
    href: "/portal-contador/clientes",
    entity: { type: "partner_request", id: request.id },
    eventKey: `pedido_${request.id}_${approved ? "aprovado" : "recusado"}`,
    email: { subject: title, text: `${title}.\n${body}` },
  });
}

const COMMISSION_NOTICE: Record<"comissao_liberada" | "comissao_paga" | "comissao_estornada", { verb: string; situacao: string }> = {
  comissao_liberada: { verb: "liberada", situacao: "a_receber" },
  comissao_paga: { verb: "paga", situacao: "paga" },
  comissao_estornada: { verb: "estornada", situacao: "cancelada" },
};

/** Comissão do escritório liberada, paga ou estornada (comissão de vendedor: nada). */
export async function noticeCommission(commissionId: string, kind: Extract<PartnerNoticeKind, `comissao_${string}`>): Promise<OfficeNoticeResult | null> {
  const commission = await getById<Commission>(COLLECTIONS.commissions, commissionId);
  if (!commission?.officeId) return null;
  const client = await getById<Client>(COLLECTIONS.clients, commission.clientId);
  const { verb, situacao } = COMMISSION_NOTICE[kind];
  const title = `Comissão ${verb}: ${formatCurrency(commission.amount)}`;
  const detail = [client?.tradeName ?? "Cliente", commission.productName, portalSlotLabel(commission.slot, commission.revenueType), `competência ${formatCompetence(commission.competence)}`].filter(Boolean).join(" · ");
  const body = kind === "comissao_estornada" && commission.reverseReason ? `${detail}. Motivo: ${commission.reverseReason}` : detail;
  return noticeOffice({
    officeId: commission.officeId,
    kind,
    title,
    body,
    href: `/portal-contador/comissoes?situacao=${situacao}`,
    entity: { type: "commission", id: commission.id },
    eventKey: `com_${commission.id}_${kind}`,
    email: { subject: title, text: `${title}.\n${body}` },
  });
}

export interface LicenseNoticeSweepResult {
  offices: number;
  notices: number;
  emails: number;
}

/**
 * Varredura diária: licenças que estão "a vencer" (janela do escritório) viram aviso, uma vez por licença e fim de
 * vigência. O e-mail ao escritório é um resumo das que viraram aviso hoje (um por escritório e dia).
 */
export async function noticeLicensesDue(now: Date = new Date(), options: { officeIds?: readonly string[] } = {}): Promise<LicenseNoticeSweepResult> {
  const out: LicenseNoticeSweepResult = { offices: 0, notices: 0, emails: 0 };
  const today = dateKey(now);
  const offices = (await list<PartnerOffice>(COLLECTIONS.partnerOffices)).filter(
    (o) => o.status === "ativo" && effectiveSubmodules(o.submodules).has("licencas") && (!options.officeIds || options.officeIds.includes(o.id)),
  );
  for (const office of offices) {
    const submodules = effectiveSubmodules(office.submodules);
    // Leitura de sistema do escritório: a mesma função da tela (o escopo só usa o escritório).
    const { rows } = await getOfficeLicenses({ officeId: office.id, partnerUserId: "sistema", role: "responsavel", submodules }, office.licenseWindowDays, now);
    const fresh: string[] = [];
    for (const r of rows.filter((x) => x.situation === "a_vencer" && x.endDateKey)) {
      const when = r.daysToEnd === 0 ? "vence hoje" : `vence em ${r.daysToEnd} ${r.daysToEnd === 1 ? "dia" : "dias"}`;
      const res = await noticeOffice({
        officeId: office.id,
        kind: "licenca_a_vencer",
        title: `Licença a vencer: ${r.clientName} · ${r.system}`,
        body: `Vigência até ${formatDateKey(r.endDateKey!)} (${when})${r.autoRenew ? " · renova automaticamente" : ""}.`,
        href: "/portal-contador/licencas?situacao=a_vencer",
        entity: { type: "client", id: r.clientId },
        eventKey: `lic_${office.id}_${r.clientId}_${r.productId}_${r.endDateKey}`,
        email: null,
      });
      if (res.created > 0) {
        out.notices += res.created;
        fresh.push(`- ${r.clientName} · ${r.system}: vigência até ${formatDateKey(r.endDateKey!)} (${when})`);
      }
    }
    if (fresh.length > 0) {
      out.offices++;
      const subject = `${fresh.length} licença(s) a vencer nos clientes da carteira`;
      if (await emailOffice(office, `lic_resumo_${office.id}_${today}`, "resumo", subject, `${subject}:\n${fresh.join("\n")}`, "/portal-contador/licencas?situacao=a_vencer")) out.emails++;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Certificados (seção 7.8)
// ---------------------------------------------------------------------------

/** Escritórios que acompanham o pedido: o que vendeu e os que têm o cliente na carteira com a categoria certificados. */
async function officesWatchingOrder(order: CertificateOrder): Promise<string[]> {
  const links = await list<PartnerClientLink>(COLLECTIONS.partnerClientLinks, { where: [["clientId", "==", order.clientId]] });
  const ids = new Set(links.filter((l) => l.clientId === order.clientId && linkAllows(l, "certificados")).map((l) => l.officeId));
  if (order.officeId) ids.add(order.officeId);
  return [...ids].sort();
}

/**
 * Certificado emitido ou pedido cancelado: aviso a cada escritório que acompanha o pedido (o envio filtra quem pode ver:
 * escritório ativo, submódulo e função). Sem o motivo interno do cancelamento.
 */
export async function noticeCertificateOrder(orderId: string, kind: "certificado_emitido" | "certificado_cancelado"): Promise<OfficeNoticeResult[]> {
  const order = await getById<CertificateOrder>(COLLECTIONS.certificateOrders, orderId);
  if (!order || order.status !== (kind === "certificado_emitido" ? "emitido" : "cancelado")) return [];
  const client = await getById<Client>(COLLECTIONS.clients, order.clientId);
  const clientName = client?.tradeName ?? "cliente";
  const title = kind === "certificado_emitido" ? `Certificado emitido: ${order.holder.name}` : `Pedido de certificado cancelado: ${order.holder.name}`;
  const body =
    kind === "certificado_emitido"
      ? `${order.productName} · cliente ${clientName} · válido até ${order.validUntil ? formatDateKey(order.validUntil) : "—"}${order.protocol ? ` · protocolo ${order.protocol}` : ""}.`
      : `Pedido ${order.code} · ${order.productName} · cliente ${clientName}. A cobrança em aberto foi cancelada; fale com a Intercert se precisar de detalhes.`;
  const results: OfficeNoticeResult[] = [];
  for (const officeId of await officesWatchingOrder(order)) {
    results.push(
      await noticeOffice({
        officeId,
        kind,
        title,
        body,
        href: kind === "certificado_emitido" ? "/portal-contador/certificados" : "/portal-contador/certificados?situacao=cancelado",
        entity: { type: "certificate_order", id: order.id },
        eventKey: `cert_${order.id}_${kind}_${officeId}`,
        email: { subject: title, text: `${title}.\n${body}` },
      }),
    );
  }
  return results;
}

export interface CertificateNoticeSweepResult {
  offices: number;
  notices: number;
  emails: number;
}

/**
 * Varredura diária: certificados que vencem em até 30 dias viram aviso uma vez por marco (30, 15 e 7 dias), pela mesma
 * leitura da tela Certificados; o que já tem renovação vendida não é lembrado. O e-mail ao escritório é um resumo dos
 * avisos do dia (um por escritório e dia).
 */
export async function noticeCertificatesDue(now: Date = new Date(), options: { officeIds?: readonly string[] } = {}): Promise<CertificateNoticeSweepResult> {
  const out: CertificateNoticeSweepResult = { offices: 0, notices: 0, emails: 0 };
  const today = dateKey(now);
  const offices = (await list<PartnerOffice>(COLLECTIONS.partnerOffices)).filter(
    (o) => o.status === "ativo" && effectiveSubmodules(o.submodules).has("certificados") && (!options.officeIds || options.officeIds.includes(o.id)),
  );
  for (const office of offices) {
    const submodules = effectiveSubmodules(office.submodules);
    // Leitura de sistema do escritório: a mesma função da tela (o escopo só usa o escritório).
    const { rows } = await getOfficeCertificates({ officeId: office.id, partnerUserId: "sistema", role: "responsavel", submodules }, now);
    const fresh: string[] = [];
    for (const r of rows) {
      if (r.situation !== "a_vencer" || !r.validUntil || r.daysToEnd === undefined || r.renewedBy) continue;
      const mark = certificateReminderMark(r.daysToEnd);
      if (!mark) continue;
      const when = r.daysToEnd === 0 ? "vence hoje" : `vence em ${r.daysToEnd} ${r.daysToEnd === 1 ? "dia" : "dias"}`;
      const res = await noticeOffice({
        officeId: office.id,
        kind: "certificado_a_vencer",
        title: `Certificado a vencer: ${r.holderName}`,
        body: `${r.productName} · cliente ${r.clientName} · válido até ${formatDateKey(r.validUntil)} (${when}). Renove pelo portal.`,
        href: "/portal-contador/certificados?situacao=a_vencer",
        entity: { type: "certificate_order", id: r.id },
        eventKey: `cert_vence_${office.id}_${r.id}_${mark}`,
        email: null,
      });
      if (res.created > 0) {
        out.notices += res.created;
        fresh.push(`- ${r.holderName} (${r.clientName}) · ${r.productName}: válido até ${formatDateKey(r.validUntil)} (${when})`);
      }
    }
    if (fresh.length > 0) {
      out.offices++;
      const subject = `${fresh.length} certificado(s) a vencer na carteira`;
      if (await emailOffice(office, `cert_resumo_${office.id}_${today}`, "resumo", subject, `${subject}:\n${fresh.join("\n")}`, "/portal-contador/certificados?situacao=a_vencer")) out.emails++;
    }
  }
  return out;
}
