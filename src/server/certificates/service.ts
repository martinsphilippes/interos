import "server-only";
/**
 * Certificados digitais no Interos (docs/portal-contador/03-especificacao.md, seção 7.6; decisão D1, segunda rodada).
 *
 * Venda simples: o pedido nasce com a venda no financeiro (`createSimpleSaleContract`: o aceite na compra é a assinatura
 * do comprador e a cobrança de adesão sai na hora). A baixa da cobrança (evento `payment.approved`) leva o pedido a
 * "pago"; a equipe de certificação agenda a validação e registra a emissão (protocolo) — a validade fica no pedido.
 * Cancelar antes da emissão cancela a venda no financeiro (cobrança em aberto e comissões pendentes juntas).
 *
 * Toda troca de situação é uma transação condicionada à situação lida (`transitionOrder`): duas pessoas na fila, ou o
 * evento de pagamento repetido, não fazem a mesma passagem duas vezes.
 */
import { col, create, getById, list, newId, nextNumber, nowIso, txGetOwn } from "@/server/db";
import { docdb } from "@/server/docdb";
import { emitEvent } from "@/server/events";
import { BusinessError } from "@/server/auth/error-classes";
import { cancelContract, createSimpleSaleContract } from "@/server/finance/service";
import { reconcileContractCommissions } from "@/server/commissions/engine";
import { dateKey, formatCurrency, formatDateKey } from "@/lib/format";
import { isValidCnpj, isValidCpf } from "@/domain/documents";
import { COLLECTIONS, type Billing, type Client, type Contract, type Product, type SalePaymentMethod, type UserRef } from "@/domain/types";
import { clientLinkId, type PartnerClientLink, type PartnerOffice } from "@/domain/partners/types";
import { linkAllows } from "@/domain/partners/links";
import { linkClientFromPortalSale } from "@/server/partners/service";
import {
  CERTIFICATE_OPEN_STATUSES,
  CERTIFICATE_ORDER_STATUS_LABELS,
  canTransition,
  certificatePrice,
  holderKind,
  holderMatches,
  validityEnd,
  type CertificateHolder,
  type CertificateOrder,
  type CertificateOrderHistoryEntry,
  type CertificateOrderStatus,
  type CertificateSaleChannel,
  type ValidationMode,
} from "@/domain/certificates";

const CHANNEL_LABEL: Record<CertificateSaleChannel, string> = { interno: "Interos", portal: "Portal do Contador" };

const digits = (v: string | undefined) => (v ?? "").replace(/\D/g, "");

/** CPF ou CNPJ válido, só dígitos; senão BusinessError com a mensagem do campo. */
export function cleanDocument(raw: string, label = "CPF ou CNPJ"): string {
  const d = digits(raw);
  const ok = d.length === 11 ? isValidCpf(d) : d.length === 14 ? isValidCnpj(d) : false;
  if (!ok) throw new BusinessError(`${label} inválido: confira os números.`);
  return d;
}

export interface NewClientInput {
  document: string;
  name: string;
  email?: string;
  phone?: string;
}

/**
 * Cliente da venda: o existente com o mesmo CPF/CNPJ, ou um novo (sem duplicar). O cliente novo de certificado nasce
 * "prospect" [PROPOSTA, seção 7.6], sem jornada de vendas: comprou um certificado, ainda não contratou sistema.
 */
export async function ensureClientByDocument(input: NewClientInput, actor: UserRef, origin?: string, tags: readonly string[] = ["certificado"]): Promise<{ client: Client; created: boolean }> {
  const document = cleanDocument(input.document);
  const existing = (await list<Client>(COLLECTIONS.clients, { where: [["document", "==", document]] }))[0];
  if (existing) return { client: existing, created: false };
  const name = input.name.trim();
  if (name.length < 2) throw new BusinessError("Informe o nome do cliente");
  const client = await create<Client>(COLLECTIONS.clients, {
    legalName: name,
    tradeName: name,
    document,
    status: "prospect",
    origin,
    phone: input.phone?.trim() || undefined,
    email: input.email?.trim().toLowerCase() || undefined,
    mrr: 0,
    tags: [...tags],
    createdBy: actor.id,
  } as Parameters<typeof create<Client>>[1]);
  await emitEvent({
    type: "client.created",
    actor,
    clientId: client.id,
    entity: { type: "client", id: client.id },
    title: `Cliente ${client.tradeName} cadastrado na venda${tags.includes("certificado") ? " de certificado" : " pelo Portal do Contador"}`,
    description: `Status inicial: Prospect${origin ? ` · origem: ${origin}` : ""}`,
    department: "vendas",
    payload: { status: client.status, origin, source: tags.includes("certificado") ? "certificado" : "portal_contador" },
  });
  return { client, created: true };
}

// ---------------------------------------------------------------------------
// Venda
// ---------------------------------------------------------------------------

export interface CertificateSaleInput {
  /** Cliente existente; ou `newClient` para cadastrar na venda (sem duplicar pelo CPF/CNPJ). */
  clientId?: string;
  newClient?: NewClientInput;
  holder: CertificateHolder;
  productId: string;
  discountPct: number;
  /** Vencimento da cobrança (AAAA-MM-DD). */
  dueDate: string;
  paymentMethod: SalePaymentMethod;
  /** Pedido anterior, na renovação. */
  renewalOf?: string;
}

export interface CertificateSaleContext {
  channel: CertificateSaleChannel;
  /** Quem registra a venda (vendedor interno, ou a pessoa do escritório no portal). */
  actor: UserRef;
  /** Vendedor interno (comissão de vendedor). */
  sellerId?: string;
  /** Escritório parceiro (venda pelo portal, seção 7.7): vai no pedido e no contrato (comissão do escritório). */
  officeId?: string;
  officeName?: string;
  /** Origem do cliente novo. */
  clientOrigin?: string;
}

/** Produto de certificado à venda pelo canal; senão BusinessError. */
export async function certificateProductFor(productId: string, channel: CertificateSaleChannel): Promise<Product & { certificate: NonNullable<Product["certificate"]> }> {
  const product = await getById<Product>(COLLECTIONS.products, productId);
  if (!product || !product.active || product.category !== "certificado") throw new BusinessError("Certificado não encontrado no catálogo");
  if (!product.certificate) throw new BusinessError("Este certificado ainda não tem o perfil (validade, mídia e titular) no catálogo");
  if (product.setupPrice <= 0) throw new BusinessError("Este certificado está sem preço no catálogo");
  if (channel === "portal" && !product.partnerSale?.enabled) throw new BusinessError("Este certificado não está à venda pelo portal");
  return product as Product & { certificate: NonNullable<Product["certificate"]> };
}

export async function sellCertificate(input: CertificateSaleInput, ctx: CertificateSaleContext): Promise<CertificateOrder> {
  const product = await certificateProductFor(input.productId, ctx.channel);
  const holderDocument = cleanDocument(input.holder.document, "Documento do titular");
  if (!holderMatches(product.certificate.holder, holderDocument)) {
    throw new BusinessError(holderKind(holderDocument) === "cpf" ? "Este certificado é e-CNPJ: o titular precisa ser uma empresa (CNPJ)." : "Este certificado é e-CPF: o titular precisa ser uma pessoa (CPF).");
  }
  const holderName = input.holder.name.trim();
  if (holderName.length < 2) throw new BusinessError("Informe o nome do titular");
  const maxDiscount = product.partnerSale?.maxDiscountPct ?? 0;
  if (!(input.discountPct >= 0) || input.discountPct > maxDiscount) {
    throw new BusinessError(maxDiscount > 0 ? `Desconto máximo deste certificado: ${maxDiscount}%` : "Este certificado não tem desconto");
  }
  const open = (await list<CertificateOrder>(COLLECTIONS.certificateOrders, { where: [["holderDocument", "==", holderDocument]] })).filter(
    (o) => o.productId === product.id && CERTIFICATE_OPEN_STATUSES.includes(o.status),
  );
  if (open.length > 0) throw new BusinessError(`Já existe o pedido ${open[0].code} em andamento deste certificado para este titular`);
  if (input.renewalOf) {
    const previous = await getById<CertificateOrder>(COLLECTIONS.certificateOrders, input.renewalOf);
    if (!previous || previous.status !== "emitido") throw new BusinessError("A renovação parte de um certificado emitido");
  }
  // Antes de criar o cliente novo: vencimento inválido não deixa cliente sem venda.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) throw new BusinessError("Vencimento da cobrança inválido");
  if (input.dueDate < dateKey(new Date())) throw new BusinessError("O vencimento da cobrança não pode ser no passado");

  // Cliente: o informado, ou o do documento (sem duplicar).
  let client: Client;
  if (input.clientId) {
    const found = await getById<Client>(COLLECTIONS.clients, input.clientId);
    if (!found) throw new BusinessError("Cliente não encontrado");
    client = found;
  } else if (input.newClient) {
    client = (await ensureClientByDocument(input.newClient, ctx.actor, ctx.clientOrigin)).client;
  } else {
    throw new BusinessError("Escolha o cliente ou cadastre um novo");
  }

  const id = newId(COLLECTIONS.certificateOrders);
  const code = await nextNumber("CERT", { pad: 5, initFrom: { collection: COLLECTIONS.certificateOrders, field: "code" } });
  const listPrice = product.setupPrice;
  const price = certificatePrice(listPrice, input.discountPct);
  if (price <= 0) throw new BusinessError("O preço do certificado precisa ser maior que zero");
  const at = nowIso();
  const holder: CertificateHolder = { document: holderDocument, name: holderName, email: input.holder.email.trim().toLowerCase(), phone: input.holder.phone?.trim() || undefined };
  const { contract, billings } = await createSimpleSaleContract(
    {
      clientId: client.id,
      item: { productId: product.id, productName: product.name, quantity: 1, setupValue: listPrice, monthlyValue: 0, hardwareValue: 0, discountPct: input.discountPct },
      firstDueDate: input.dueDate,
      paymentMethod: input.paymentMethod,
      buyer: { name: holder.name, email: holder.email },
      acceptance: { at, by: ctx.actor, channelLabel: ctx.channel === "portal" && ctx.officeName ? `${CHANNEL_LABEL.portal} · ${ctx.officeName}` : CHANNEL_LABEL[ctx.channel] },
      sellerId: ctx.sellerId,
      partnerOfficeId: ctx.channel === "portal" ? ctx.officeId : undefined,
      reference: { type: "certificate_order", id, label: `Pedido ${code}: ${product.name} para ${holder.name}` },
    },
    ctx.actor,
  );
  const order = await create<CertificateOrder & { holderDocument: string }>(
    COLLECTIONS.certificateOrders,
    {
      code,
      clientId: client.id,
      holder,
      holderDocument,
      productId: product.id,
      productName: product.name,
      media: product.certificate.media,
      validityMonths: product.certificate.validityMonths,
      listPrice,
      discountPct: input.discountPct,
      price,
      channel: ctx.channel,
      officeId: ctx.officeId,
      officeName: ctx.officeName,
      sellerId: ctx.sellerId,
      sellerName: ctx.sellerId ? ctx.actor.name : undefined,
      contractId: contract.id,
      billingId: billings[0]?.id,
      status: "aguardando_pagamento",
      acceptance: { at, byId: ctx.actor.id, byName: ctx.actor.name, channel: ctx.channel },
      renewalOf: input.renewalOf,
      history: [{ at, byId: ctx.actor.id, byName: ctx.actor.name, to: "aguardando_pagamento", note: `Venda pelo ${CHANNEL_LABEL[ctx.channel]}${ctx.officeName ? ` (${ctx.officeName})` : ""}; cobrança ${formatCurrency(price)} gerada (contrato ${contract.number})` }],
      createdBy: ctx.actor.id,
    } as Parameters<typeof create<CertificateOrder & { holderDocument: string }>>[1],
    id,
  );
  await emitEvent({
    type: "certificate.order_created",
    actor: ctx.actor,
    clientId: client.id,
    entity: { type: "certificate_order", id },
    title: `Certificado vendido: ${product.name} · ${formatCurrency(price)}`,
    description: `Pedido ${code} · titular ${holder.name} · ${CHANNEL_LABEL[ctx.channel]}${ctx.officeName ? ` (${ctx.officeName})` : ""}${input.discountPct > 0 ? ` · desconto ${input.discountPct}%` : ""}${input.renewalOf ? " · renovação" : ""}`,
    department: "vendas",
    payload: { orderId: id, code, productId: product.id, price, listPrice, discountPct: input.discountPct, channel: ctx.channel, officeId: ctx.officeId, contractId: contract.id, billingId: billings[0]?.id, renewalOf: input.renewalOf },
  });
  // Comissões pelas regras (vendedor; escritório na venda pelo portal): previstas até o pagamento.
  await reconcileContractCommissions(contract.id, ctx.actor);
  return order;
}

// ---------------------------------------------------------------------------
// Venda pelo Portal do Contador (seção 7.7)
// ---------------------------------------------------------------------------

/**
 * Recusa neutra: não diz se o CPF/CNPJ é ou não cliente da Intercert nem nada dele (seção 7.7, regra 4) — só como o
 * escritório pode seguir.
 */
export const PORTAL_SALE_REFUSAL =
  "Não é possível vender pelo portal para este cliente. Se ele já é atendido pela Intercert, peça a inclusão na sua carteira (Clientes › Cadastrar cliente) com a categoria Certificados.";

/** O escritório pode vender ao cliente: vínculo ativo com a categoria certificados. */
async function officeCanSellTo(officeId: string, clientId: string): Promise<boolean> {
  const link = await getById<PartnerClientLink>(COLLECTIONS.partnerClientLinks, clientLinkId(officeId, clientId));
  return Boolean(link && link.officeId === officeId && link.clientId === clientId && linkAllows(link, "certificados"));
}

export interface PortalSaleContext {
  office: Pick<PartnerOffice, "id" | "name" | "status">;
  /** A pessoa do escritório que registra a venda (e declara o aceite do cliente). */
  actor: UserRef;
}

/**
 * Venda pelo escritório (seção 7.7): para cliente da carteira com a categoria certificados ou para quem ainda não é
 * cliente da Intercert (o cliente nasce na venda e entra na carteira do escritório). Documento de cliente fora da carteira:
 * recusa neutra. O contrato leva o escritório (`partnerOfficeId`): a comissão é dele, pelas regras da família do
 * escritório; não há vendedor interno.
 */
export async function sellCertificateFromPortal(input: CertificateSaleInput, ctx: PortalSaleContext): Promise<CertificateOrder> {
  if (ctx.office.status !== "ativo") throw new BusinessError("O escritório não está ativo para vender pelo portal");
  let clientId: string | undefined;
  let newClient: NewClientInput | undefined;
  if (input.clientId) {
    if (!(await officeCanSellTo(ctx.office.id, input.clientId))) throw new BusinessError(PORTAL_SALE_REFUSAL);
    clientId = input.clientId;
  } else if (input.newClient) {
    const document = cleanDocument(input.newClient.document, "CPF ou CNPJ do cliente");
    const existing = (await list<Client>(COLLECTIONS.clients, { where: [["document", "==", document]] }))[0];
    if (existing) {
      // Já é cliente: só serve se estiver na carteira do escritório com a categoria certificados.
      if (!(await officeCanSellTo(ctx.office.id, existing.id))) throw new BusinessError(PORTAL_SALE_REFUSAL);
      clientId = existing.id;
    } else {
      newClient = { ...input.newClient, document };
    }
  } else {
    throw new BusinessError("Escolha o cliente da carteira ou cadastre um novo");
  }
  if (input.renewalOf) {
    const previous = await getById<CertificateOrder>(COLLECTIONS.certificateOrders, input.renewalOf);
    const visible = previous && (previous.officeId === ctx.office.id || (await officeCanSellTo(ctx.office.id, previous.clientId)));
    if (!visible) throw new BusinessError("A renovação parte de um certificado emitido");
  }
  const order = await sellCertificate(
    { ...input, clientId, newClient },
    { channel: "portal", actor: ctx.actor, officeId: ctx.office.id, officeName: ctx.office.name, clientOrigin: `Portal do Contador · ${ctx.office.name}` },
  );
  if (newClient) {
    try {
      await linkClientFromPortalSale({ officeId: ctx.office.id, clientId: order.clientId, reference: `pedido ${order.code}` }, { kind: "parceiro", id: ctx.actor.id, name: ctx.actor.name });
    } catch (error) {
      // A venda vale (o pedido é do escritório); o vínculo pode ser feito pela Intercert em Administração › Parceiros.
      console.error(`[certificados] pedido ${order.code}: falha ao incluir o cliente na carteira do escritório ${ctx.office.id}`, error);
    }
  }
  return order;
}

// ---------------------------------------------------------------------------
// Fila
// ---------------------------------------------------------------------------

/** Troca de situação em transação: só passa se a situação lida permitir (`canTransition`). */
async function transitionOrder(
  id: string,
  to: CertificateOrderStatus,
  patch: Partial<CertificateOrder>,
  entry: Omit<CertificateOrderHistoryEntry, "from" | "to">,
): Promise<{ before: CertificateOrder; after: CertificateOrder } | null> {
  const ref = col(COLLECTIONS.certificateOrders).doc(id);
  return docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, ref);
    if (!snap) return null;
    const before = { ...(snap.data() as Omit<CertificateOrder, "id">), id } as CertificateOrder;
    if (!canTransition(before.status, to)) return null;
    const history = [...(before.history ?? []), { ...entry, from: before.status, to }];
    const data = Object.fromEntries(Object.entries({ ...patch, status: to, history, updatedAt: nowIso() }).filter(([, v]) => v !== undefined));
    tx.update(ref, data);
    return { before, after: { ...before, ...data } as CertificateOrder };
  });
}

async function loadOrder(id: string): Promise<CertificateOrder> {
  const order = await getById<CertificateOrder>(COLLECTIONS.certificateOrders, id);
  if (!order) throw new BusinessError("Pedido de certificado não encontrado");
  return order;
}

function refused(order: CertificateOrder, action: string): BusinessError {
  return new BusinessError(`Não dá para ${action}: o pedido ${order.code} está "${CERTIFICATE_ORDER_STATUS_LABELS[order.status]}"`);
}

async function emitOrderEvent(type: "certificate.order_paid" | "certificate.order_scheduled" | "certificate.order_emitted" | "certificate.order_cancelled", order: CertificateOrder, actor: UserRef, title: string, description?: string, extra: Record<string, unknown> = {}) {
  await emitEvent({
    type,
    actor,
    clientId: order.clientId,
    entity: { type: "certificate_order", id: order.id },
    title,
    description,
    department: type === "certificate.order_paid" ? "financeiro" : "administrativo",
    payload: { orderId: order.id, code: order.code, productId: order.productId, channel: order.channel, officeId: order.officeId, changes: { status: { from: extra.from ?? null, to: order.status } }, ...extra },
  });
}

/**
 * Pagamento da venda (handler de `payment.approved` / `payment.reversed`): pago leva o pedido de "aguardando pagamento"
 * a "pago"; o estorno devolve "pago" ou "agendado" a "aguardando pagamento". Emitido e cancelado não mudam.
 */
export async function syncCertificatePayment(contractId: string, paid: boolean, actor: UserRef): Promise<CertificateOrder | null> {
  const order = (await list<CertificateOrder>(COLLECTIONS.certificateOrders, { where: [["contractId", "==", contractId]] }))[0];
  if (!order) return null;
  if (paid) {
    if (order.status !== "aguardando_pagamento") return null;
    const r = await transitionOrder(order.id, "pago", {}, { at: nowIso(), byId: actor.id, byName: actor.name, note: "Pagamento confirmado: pode agendar a validação" });
    if (r) await emitOrderEvent("certificate.order_paid", r.after, actor, `Certificado pago: ${order.productName} (${order.code})`, `Titular ${order.holder.name}: pode agendar a validação`, { from: r.before.status });
    return r?.after ?? null;
  }
  if (order.status !== "pago" && order.status !== "agendado") return null;
  const r = await transitionOrder(order.id, "aguardando_pagamento", {}, { at: nowIso(), byId: actor.id, byName: actor.name, note: "Pagamento estornado no Financeiro" });
  if (r) await emitOrderEvent("certificate.order_paid", r.after, actor, `Pagamento do certificado ${order.code} estornado`, "O pedido voltou a aguardar pagamento", { from: r.before.status, reversed: true });
  return r?.after ?? null;
}

export async function scheduleCertificate(input: { orderId: string; at: string; mode: ValidationMode; notes?: string }, actor: UserRef): Promise<CertificateOrder> {
  const order = await loadOrder(input.orderId);
  if (order.status !== "pago" && order.status !== "agendado") throw refused(order, "agendar");
  const when = new Date(input.at);
  if (Number.isNaN(when.getTime())) throw new BusinessError("Data e hora da validação inválidas");
  const r = await transitionOrder(order.id, "agendado", { schedule: { at: when.toISOString(), mode: input.mode, notes: input.notes?.trim() || undefined } }, { at: nowIso(), byId: actor.id, byName: actor.name, note: `Validação agendada (${input.mode === "presencial" ? "presencial" : "videoconferência"})` });
  if (!r) throw refused(await loadOrder(order.id), "agendar");
  await emitOrderEvent("certificate.order_scheduled", r.after, actor, `Validação do certificado ${order.code} agendada`, `${order.holder.name}`, { from: r.before.status, at: when.toISOString(), mode: input.mode });
  return r.after;
}

export async function emitCertificate(input: { orderId: string; protocol: string; emittedAt: string }, actor: UserRef): Promise<CertificateOrder> {
  const order = await loadOrder(input.orderId);
  if (order.status !== "pago" && order.status !== "agendado") throw refused(order, "registrar a emissão");
  const protocol = input.protocol.trim();
  if (protocol.length < 3) throw new BusinessError("Informe o protocolo da certificadora");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.emittedAt)) throw new BusinessError("Data de emissão inválida");
  if (input.emittedAt > dateKey(new Date())) throw new BusinessError("A data de emissão não pode ser no futuro");
  const validUntil = validityEnd(input.emittedAt, order.validityMonths);
  const r = await transitionOrder(order.id, "emitido", { protocol, emittedAt: input.emittedAt, validUntil }, { at: nowIso(), byId: actor.id, byName: actor.name, note: `Emitido (protocolo ${protocol}); válido até ${formatDateKey(validUntil)}` });
  if (!r) throw refused(await loadOrder(order.id), "registrar a emissão");
  await emitOrderEvent("certificate.order_emitted", r.after, actor, `Certificado ${order.productName} emitido (${order.code})`, `Titular ${order.holder.name} · protocolo ${protocol} · válido até ${formatDateKey(validUntil)}`, { from: r.before.status, protocol, emittedAt: input.emittedAt, validUntil });
  return r.after;
}

/** Motivo do cancelamento da venda feito pela fila de Certificados (o handler devolve ao pedido só o motivo). */
const cancelPrefix = (code: string) => `Pedido de certificado ${code} cancelado: `;

async function cancelOrderNow(order: CertificateOrder, reason: string, actor: UserRef): Promise<CertificateOrder | null> {
  const at = nowIso();
  const r = await transitionOrder(order.id, "cancelado", { cancelledAt: at, cancelReason: reason }, { at, byId: actor.id, byName: actor.name, note: `Cancelado: ${reason}` });
  if (r) await emitOrderEvent("certificate.order_cancelled", r.after, actor, `Pedido de certificado ${order.code} cancelado`, reason, { from: r.before.status, reason });
  return r?.after ?? null;
}

/**
 * Venda cancelada no Financeiro (handler de `contract.cancelled`): o contrato é a fonte da venda, então o pedido que
 * ainda não foi emitido é cancelado junto. Emitido não muda (o certificado existe; o acerto é do Financeiro).
 */
export async function syncCertificateCancellation(contractId: string, contractReason: string, actor: UserRef): Promise<CertificateOrder | null> {
  const order = (await list<CertificateOrder>(COLLECTIONS.certificateOrders, { where: [["contractId", "==", contractId]] }))[0];
  if (!order || !canTransition(order.status, "cancelado")) return null;
  const prefix = cancelPrefix(order.code);
  const reason = contractReason.startsWith(prefix) ? contractReason.slice(prefix.length) : `Venda cancelada no Financeiro: ${contractReason}`;
  return cancelOrderNow(order, reason, actor);
}

/**
 * Cancela antes da emissão, com a cobrança ainda sem pagamento: cancela a venda no Financeiro (cobrança em aberto e
 * comissões pendentes juntas) e o handler de `contract.cancelled` cancela o pedido — o mesmo caminho do cancelamento
 * feito no Financeiro. Contrato já cancelado (ou handler que falhou): o pedido é cancelado aqui.
 */
export async function cancelCertificateOrder(input: { orderId: string; reason: string }, actor: UserRef): Promise<CertificateOrder> {
  const order = await loadOrder(input.orderId);
  const reason = input.reason.trim();
  if (reason.length < 5) throw new BusinessError("Descreva o motivo do cancelamento");
  if (!canTransition(order.status, "cancelado")) throw refused(order, "cancelar");
  const billings = await list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", order.contractId]] });
  if (billings.some((b) => b.status === "paga")) throw new BusinessError("A cobrança deste pedido já foi paga: estorne o pagamento no Financeiro antes de cancelar");
  const contract = await getById<Contract>(COLLECTIONS.contracts, order.contractId);
  if (contract && contract.status !== "cancelado") await cancelContract({ contractId: contract.id, reason: `${cancelPrefix(order.code)}${reason}` }, actor);
  const current = await loadOrder(order.id);
  if (current.status === "cancelado") return current;
  const after = await cancelOrderNow(current, reason, actor);
  if (!after) throw refused(await loadOrder(order.id), "cancelar");
  return after;
}
