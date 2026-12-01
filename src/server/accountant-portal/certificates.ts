/**
 * Portal do Contador — Certificados (docs/portal-contador/03-especificacao.md, seção 7.7; D1): os pedidos e as validades
 * dos clientes da carteira e a venda pelo escritório. A projeção não leva dado interno: o preço só nos pedidos que o
 * escritório vendeu; nunca o contrato, a cobrança, o vendedor interno ou o e-mail e o telefone do titular.
 */
import { dateKey } from "@/lib/format";
import {
  CERTIFICATE_HOLDER_LABELS,
  CERTIFICATE_MEDIA_LABELS,
  CERTIFICATE_ORDER_STATUS_LABELS,
  CERTIFICATE_SITUATIONS,
  CERTIFICATE_SITUATION_LABELS,
  VALIDATION_MODE_LABELS,
  certificateSituation,
  type CertificateHolderType,
  type CertificateSituation,
} from "@/domain/certificates";
import { certificateOrderRecords, linkedClientSummaries, portalCertificateProducts, type PortalScope } from "./scope";

/** "Vence em breve" no portal: fim da validade nos próximos 30 dias (o mesmo da fila interna). */
export const CERTIFICATE_SOON_DAYS = 30;

export interface PortalCertificateRow {
  id: string;
  code: string;
  /** Cliente da carteira (para renovar e abrir a ficha). */
  clientId: string;
  clientName: string;
  holderName: string;
  holderDocument: string;
  productId: string;
  productName: string;
  mediaLabel: string;
  situation: CertificateSituation;
  /** Situação dita ao contador (na emissão em andamento, a etapa: aguardando pagamento, a agendar, agendado). */
  statusLabel: string;
  soldByOffice: boolean;
  /** Pessoa do escritório que vendeu (só nos pedidos do escritório). */
  soldBy?: string;
  /** Só nos pedidos que o escritório vendeu. */
  price?: number;
  discountPct?: number;
  createdAt: string;
  schedule?: { at: string; modeLabel: string };
  protocol?: string;
  emittedAt?: string;
  validUntil?: string;
  /** Dias até o fim da validade (negativo = vencido). */
  daysToEnd?: number;
  renewal: boolean;
  /** Código do pedido de renovação já vendido (não cancelado) para este certificado. */
  renewedBy?: string;
}

export interface PortalCertificateProduct {
  id: string;
  name: string;
  price: number;
  maxDiscountPct: number;
  validityMonths: number;
  mediaLabel: string;
  holder: CertificateHolderType;
  holderLabel: string;
}

export interface OfficeCertificates {
  rows: PortalCertificateRow[];
  summary: Record<CertificateSituation, number>;
}

export interface CertificateSaleOptions {
  products: PortalCertificateProduct[];
  /** Clientes da carteira com a categoria certificados (nome e documento). */
  clients: { id: string; name: string; document?: string }[];
}

const SITUATION_ORDER: Record<CertificateSituation, number> = { em_andamento: 0, a_vencer: 1, vencido: 2, valido: 3, cancelado: 4 };
const DAY_MS = 86_400_000;

function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(`${toKey}T12:00:00.000Z`) - Date.parse(`${fromKey}T12:00:00.000Z`)) / DAY_MS);
}

export async function getOfficeCertificates(scope: PortalScope, now: Date = new Date()): Promise<OfficeCertificates> {
  const today = dateKey(now);
  const records = await certificateOrderRecords(scope);
  const renewals = new Map(records.filter((r) => r.order.renewalOf && r.order.status !== "cancelado").map((r) => [r.order.renewalOf!, r.order.code]));
  const rows: PortalCertificateRow[] = records.map(({ order: o, soldByOffice, clientName }) => {
    const situation = certificateSituation(o, today, CERTIFICATE_SOON_DAYS);
    return {
      id: o.id,
      code: o.code,
      clientId: o.clientId,
      clientName,
      holderName: o.holder.name,
      holderDocument: o.holder.document,
      productId: o.productId,
      productName: o.productName,
      mediaLabel: CERTIFICATE_MEDIA_LABELS[o.media],
      situation,
      statusLabel: situation === "em_andamento" ? CERTIFICATE_ORDER_STATUS_LABELS[o.status] : CERTIFICATE_SITUATION_LABELS[situation],
      soldByOffice,
      soldBy: soldByOffice ? o.acceptance.byName : undefined,
      price: soldByOffice ? o.price : undefined,
      discountPct: soldByOffice ? o.discountPct : undefined,
      createdAt: o.createdAt,
      schedule: o.status === "agendado" && o.schedule ? { at: o.schedule.at, modeLabel: VALIDATION_MODE_LABELS[o.schedule.mode] } : undefined,
      protocol: o.status === "emitido" ? o.protocol : undefined,
      emittedAt: o.status === "emitido" ? o.emittedAt : undefined,
      validUntil: o.status === "emitido" ? o.validUntil : undefined,
      daysToEnd: o.status === "emitido" && o.validUntil ? daysBetween(today, o.validUntil) : undefined,
      renewal: Boolean(o.renewalOf),
      renewedBy: renewals.get(o.id),
    };
  });
  rows.sort((a, b) => SITUATION_ORDER[a.situation] - SITUATION_ORDER[b.situation] || (a.validUntil ?? "").localeCompare(b.validUntil ?? "") || b.createdAt.localeCompare(a.createdAt));
  const summary = Object.fromEntries(CERTIFICATE_SITUATIONS.map((s) => [s, rows.filter((r) => r.situation === s).length])) as Record<CertificateSituation, number>;
  return { rows, summary };
}

/** Opções da venda: certificados liberados para o portal e os clientes da carteira com a categoria certificados. */
export async function getCertificateSaleOptions(scope: PortalScope): Promise<CertificateSaleOptions> {
  const [products, clients] = await Promise.all([portalCertificateProducts(), linkedClientSummaries(scope, "certificados")]);
  return {
    products: products.map((p) => ({
      id: p.id,
      name: p.name,
      price: p.setupPrice,
      maxDiscountPct: p.partnerSale?.maxDiscountPct ?? 0,
      validityMonths: p.certificate!.validityMonths,
      mediaLabel: CERTIFICATE_MEDIA_LABELS[p.certificate!.media],
      holder: p.certificate!.holder,
      holderLabel: CERTIFICATE_HOLDER_LABELS[p.certificate!.holder],
    })),
    clients: clients.map((c) => ({ id: c.id, name: c.tradeName, document: c.document })),
  };
}
