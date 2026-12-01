import "server-only";
/**
 * Operação › Certificados (seção 7.6): a fila da certificação e a venda. Contagem por situação, "a vencer" (emitidos
 * com a validade nos próximos 30 dias) e as opções da venda (certificados do catálogo e clientes).
 */
import { getManyByIds, list } from "@/server/db";
import { can } from "@/server/auth/permissions";
import { dateKey } from "@/lib/format";
import { COLLECTIONS, type Client, type CurrentUser, type Product } from "@/domain/types";
import type { ClientOption } from "@/components/tasks/task-model";
import { CERTIFICATE_HOLDER_LABELS, CERTIFICATE_MEDIA_LABELS, CERTIFICATE_ORDER_STATUSES, type CertificateOrder, type CertificateOrderStatus } from "@/domain/certificates";

export const CERTIFICATE_VIEWS = ["fila", "aguardando_pagamento", "pago", "agendado", "emitido", "a_vencer", "cancelado"] as const;
export type CertificateView = (typeof CERTIFICATE_VIEWS)[number];

export interface CertificateRow {
  id: string;
  code: string;
  clientId: string;
  clientName: string;
  holderName: string;
  holderDocument: string;
  holderEmail: string;
  holderPhone?: string;
  productId: string;
  productName: string;
  validityMonths: number;
  mediaLabel: string;
  price: number;
  discountPct: number;
  channel: CertificateOrder["channel"];
  sellerName?: string;
  /** Venda pelo portal: o escritório e a pessoa que registrou o aceite. */
  officeName?: string;
  soldByPartner?: string;
  status: CertificateOrderStatus;
  createdAt: string;
  schedule?: CertificateOrder["schedule"];
  protocol?: string;
  emittedAt?: string;
  validUntil?: string;
  cancelReason?: string;
  contractId: string;
}

export interface CertificateProductOption {
  id: string;
  name: string;
  price: number;
  validityMonths: number;
  mediaLabel: string;
  holder: NonNullable<Product["certificate"]>["holder"];
  holderLabel: string;
  maxDiscountPct: number;
}

export interface CertificatesWorkspace {
  view: CertificateView;
  rows: CertificateRow[];
  counts: Record<CertificateView, number>;
  products: CertificateProductOption[];
  clients: (ClientOption & { document?: string })[];
  can: { sell: boolean; schedule: boolean; emit: boolean; cancel: boolean };
}

const SOON_DAYS = 30;

export function isDueSoon(order: Pick<CertificateOrder, "status" | "validUntil">, today: string): boolean {
  if (order.status !== "emitido" || !order.validUntil) return false;
  const limit = new Date(Date.parse(`${today}T12:00:00.000Z`) + SOON_DAYS * 86_400_000).toISOString().slice(0, 10);
  return order.validUntil >= today && order.validUntil <= limit;
}

export async function getCertificatesWorkspace(viewer: CurrentUser, view: CertificateView): Promise<CertificatesWorkspace> {
  const [orders, products, clients] = await Promise.all([
    list<CertificateOrder & { holderDocument?: string }>(COLLECTIONS.certificateOrders),
    list<Product>(COLLECTIONS.products),
    list<Client>(COLLECTIONS.clients),
  ]);
  const clientById = await getManyByIds<Client>(COLLECTIONS.clients, orders.map((o) => o.clientId));
  const today = dateKey(new Date());
  const counts = Object.fromEntries(CERTIFICATE_VIEWS.map((v) => [v, 0])) as Record<CertificateView, number>;
  for (const o of orders) {
    counts[o.status] += 1;
    if (o.status === "pago" || o.status === "agendado" || o.status === "aguardando_pagamento") counts.fila += 1;
    if (isDueSoon(o, today)) counts.a_vencer += 1;
  }
  const visible = orders.filter((o) =>
    view === "fila" ? o.status === "pago" || o.status === "agendado" || o.status === "aguardando_pagamento" : view === "a_vencer" ? isDueSoon(o, today) : o.status === view,
  );
  const order: Record<CertificateOrderStatus, number> = { pago: 0, agendado: 1, aguardando_pagamento: 2, emitido: 3, cancelado: 4 };
  visible.sort((a, b) =>
    view === "a_vencer" || view === "emitido"
      ? (a.validUntil ?? "").localeCompare(b.validUntil ?? "")
      : order[a.status] - order[b.status] || (a.schedule?.at ?? a.createdAt).localeCompare(b.schedule?.at ?? b.createdAt),
  );
  const rows: CertificateRow[] = visible.map((o) => ({
    id: o.id,
    code: o.code,
    clientId: o.clientId,
    clientName: clientById.get(o.clientId)?.tradeName ?? "Cliente",
    holderName: o.holder.name,
    holderDocument: o.holder.document,
    holderEmail: o.holder.email,
    holderPhone: o.holder.phone,
    productId: o.productId,
    productName: o.productName,
    validityMonths: o.validityMonths,
    mediaLabel: CERTIFICATE_MEDIA_LABELS[o.media],
    price: o.price,
    discountPct: o.discountPct,
    channel: o.channel,
    sellerName: o.sellerName,
    officeName: o.channel === "portal" ? o.officeName : undefined,
    soldByPartner: o.channel === "portal" ? o.acceptance.byName : undefined,
    status: o.status,
    createdAt: o.createdAt,
    schedule: o.schedule,
    protocol: o.protocol,
    emittedAt: o.emittedAt,
    validUntil: o.validUntil,
    cancelReason: o.cancelReason,
    contractId: o.contractId,
  }));
  const certificateProducts = products
    .filter((p) => p.active && p.category === "certificado" && p.certificate && p.setupPrice > 0)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, "pt-BR"))
    .map((p) => ({
      id: p.id,
      name: p.name,
      price: p.setupPrice,
      validityMonths: p.certificate!.validityMonths,
      mediaLabel: CERTIFICATE_MEDIA_LABELS[p.certificate!.media],
      holder: p.certificate!.holder,
      holderLabel: CERTIFICATE_HOLDER_LABELS[p.certificate!.holder],
      maxDiscountPct: p.partnerSale?.maxDiscountPct ?? 0,
    }));
  return {
    view,
    rows,
    counts,
    products: certificateProducts,
    clients: clients
      .filter((c) => c.status !== "cancelado")
      .map((c) => ({ id: c.id, tradeName: c.tradeName, status: c.status, document: c.document }))
      .sort((a, b) => a.tradeName.localeCompare(b.tradeName, "pt-BR")),
    can: {
      sell: can(viewer, "operacao.certificados.vender"),
      schedule: can(viewer, "operacao.certificados.agendar"),
      emit: can(viewer, "operacao.certificados.emitir"),
      cancel: can(viewer, "operacao.certificados.cancelar"),
    },
  };
}

export { CERTIFICATE_ORDER_STATUSES };
