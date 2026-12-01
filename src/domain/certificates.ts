/**
 * Certificados digitais no Interos (docs/portal-contador/03-especificacao.md, seção 7.6; decisão D1, segunda rodada):
 * perfil do certificado no produto, venda no portal, pedido de certificado e a fila da certificação. Puro.
 *
 * O certificado é vendido em VENDA SIMPLES: sem contrato para assinar (o aceite dos termos na compra fica registrado),
 * cobrança na hora; depois de pago, a equipe de certificação agenda a validação e registra a emissão (protocolo), e a
 * validade fica guardada para a renovação. A chave privada nunca passa pelo Interos.
 */
import type { BaseEntity } from "./types";

export const CERTIFICATE_MEDIA = ["arquivo", "token", "cartao", "nuvem"] as const;
export type CertificateMedia = (typeof CERTIFICATE_MEDIA)[number];
export const CERTIFICATE_MEDIA_LABELS: Record<CertificateMedia, string> = {
  arquivo: "Arquivo (A1)",
  token: "Token (A3)",
  cartao: "Cartão (A3)",
  nuvem: "Nuvem",
};

export const CERTIFICATE_HOLDER_TYPES = ["cpf", "cnpj", "ambos"] as const;
export type CertificateHolderType = (typeof CERTIFICATE_HOLDER_TYPES)[number];
export const CERTIFICATE_HOLDER_LABELS: Record<CertificateHolderType, string> = {
  cpf: "e-CPF (pessoa)",
  cnpj: "e-CNPJ (empresa)",
  ambos: "e-CPF ou e-CNPJ",
};

/** Perfil do certificado no produto (categoria "certificado"). */
export interface ProductCertificateProfile {
  /** Validade a partir da emissão, em meses (1 a 60). */
  validityMonths: number;
  media: CertificateMedia;
  holder: CertificateHolderType;
}

/** Venda do produto pelo Portal do Contador (D9, segunda rodada). */
export interface ProductPartnerSale {
  enabled: boolean;
  /** Desconto máximo que o escritório pode dar (0 a 100%). */
  maxDiscountPct: number;
}

export const CERTIFICATE_ORDER_STATUSES = ["aguardando_pagamento", "pago", "agendado", "emitido", "cancelado"] as const;
export type CertificateOrderStatus = (typeof CERTIFICATE_ORDER_STATUSES)[number];
export const CERTIFICATE_ORDER_STATUS_LABELS: Record<CertificateOrderStatus, string> = {
  aguardando_pagamento: "Aguardando pagamento",
  pago: "Pago · a agendar",
  agendado: "Validação agendada",
  emitido: "Emitido",
  cancelado: "Cancelado",
};
/** Pedido em andamento (um por titular e produto). */
export const CERTIFICATE_OPEN_STATUSES: readonly CertificateOrderStatus[] = ["aguardando_pagamento", "pago", "agendado"];

export const VALIDATION_MODES = ["videoconferencia", "presencial"] as const;
export type ValidationMode = (typeof VALIDATION_MODES)[number];
export const VALIDATION_MODE_LABELS: Record<ValidationMode, string> = { videoconferencia: "Videoconferência", presencial: "Presencial" };

export type CertificateSaleChannel = "interno" | "portal";

/** Formas de pagamento da venda pelo Portal do Contador [PROPOSTA, seção 7.7]: boleto ou PIX (a Intercert emite e dá a baixa). */
export const PORTAL_SALE_PAYMENT_METHODS = ["boleto", "pix"] as const;

export interface CertificateHolder {
  /** CPF (11) ou CNPJ (14), só dígitos. */
  document: string;
  name: string;
  email: string;
  phone?: string;
}

export interface CertificateOrderHistoryEntry {
  at: string;
  byId: string;
  byName: string;
  from?: CertificateOrderStatus;
  to: CertificateOrderStatus;
  note?: string;
}

export interface CertificateOrder extends BaseEntity {
  /** CERT-AAAA-NNNNN. */
  code: string;
  clientId: string;
  holder: CertificateHolder;
  productId: string;
  productName: string;
  media: CertificateMedia;
  validityMonths: number;
  /** Preço de tabela, desconto (%) e preço cobrado. */
  listPrice: number;
  discountPct: number;
  price: number;
  channel: CertificateSaleChannel;
  /** Escritório parceiro que vendeu (venda pelo portal, seção 7.7) e o nome dele na venda (para a fila interna). */
  officeId?: string;
  officeName?: string;
  sellerId?: string;
  sellerName?: string;
  /** Contrato de venda simples e a cobrança da adesão. */
  contractId: string;
  billingId?: string;
  status: CertificateOrderStatus;
  /** Aceite dos termos na compra (vale como a assinatura do comprador). */
  acceptance: { at: string; byId: string; byName: string; channel: CertificateSaleChannel };
  schedule?: { at: string; mode: ValidationMode; notes?: string };
  /** Protocolo da certificadora. */
  protocol?: string;
  emittedAt?: string;
  /** Fim da validade (AAAA-MM-DD). */
  validUntil?: string;
  cancelledAt?: string;
  cancelReason?: string;
  /** Pedido anterior, na renovação. */
  renewalOf?: string;
  history: CertificateOrderHistoryEntry[];
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Situação do certificado para quem acompanha a validade (Portal do Contador, seção 7.7): em andamento (até a
 * emissão), válido, a vencer (fim da validade nos próximos `windowDays` dias), vencido ou cancelado.
 */
export const CERTIFICATE_SITUATIONS = ["em_andamento", "valido", "a_vencer", "vencido", "cancelado"] as const;
export type CertificateSituation = (typeof CERTIFICATE_SITUATIONS)[number];
export const CERTIFICATE_SITUATION_LABELS: Record<CertificateSituation, string> = {
  em_andamento: "Em andamento",
  valido: "Válido",
  a_vencer: "Vence em breve",
  vencido: "Vencido",
  cancelado: "Cancelado",
};

export function isCertificateSituation(value: unknown): value is CertificateSituation {
  return typeof value === "string" && (CERTIFICATE_SITUATIONS as readonly string[]).includes(value);
}

/** Dia AAAA-MM-DD somado de `days` dias (sem fuso: a conta é sobre o dia). */
export function addDaysKey(key: string, days: number): string {
  return new Date(Date.parse(`${key.slice(0, 10)}T12:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function certificateSituation(order: Pick<CertificateOrder, "status" | "validUntil">, today: string, windowDays = 30): CertificateSituation {
  if (order.status === "cancelado") return "cancelado";
  if (order.status !== "emitido") return "em_andamento";
  if (!order.validUntil) return "valido";
  if (order.validUntil < today) return "vencido";
  return order.validUntil <= addDaysKey(today, windowDays) ? "a_vencer" : "valido";
}

/** Documento é de pessoa (11 dígitos) ou empresa (14)? */
export function holderKind(document: string): "cpf" | "cnpj" | null {
  const digits = document.replace(/\D/g, "");
  return digits.length === 11 ? "cpf" : digits.length === 14 ? "cnpj" : null;
}

/** O titular serve para o produto (e-CPF só pessoa, e-CNPJ só empresa)? */
export function holderMatches(holder: CertificateHolderType, document: string): boolean {
  const kind = holderKind(document);
  return kind !== null && (holder === "ambos" || holder === kind);
}

/** Preço com o desconto (centavos); o desconto vai de 0 ao máximo informado. */
export function certificatePrice(listPrice: number, discountPct: number): number {
  return round2(listPrice * (1 - discountPct / 100));
}

/** Transições permitidas da fila. */
const NEXT: Record<CertificateOrderStatus, readonly CertificateOrderStatus[]> = {
  aguardando_pagamento: ["pago", "cancelado"],
  pago: ["agendado", "emitido", "cancelado", "aguardando_pagamento"],
  agendado: ["agendado", "emitido", "cancelado", "aguardando_pagamento"],
  emitido: [],
  cancelado: [],
};

export function canTransition(from: CertificateOrderStatus, to: CertificateOrderStatus): boolean {
  return NEXT[from].includes(to);
}

/** Fim da validade: data de emissão (AAAA-MM-DD) + meses, no mesmo dia (ou no último dia do mês). */
export function validityEnd(emittedKey: string, months: number): string {
  const [y, m, d] = emittedKey.slice(0, 10).split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}
