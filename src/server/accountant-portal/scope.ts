/**
 * Portal do Contador — camada ÚNICA de acesso a dados do portal (regra 2 da spec §1.1).
 *
 * Toda leitura e gravação do portal recebe o escopo da sessão (`PortalScope`, montado só no servidor a partir do
 * cookie conferido) e filtra pelo escritório ativo. Leitura por id de registro de outro escritório devolve null: para
 * a página é "não encontrado", nunca "acesso negado" (não revela que existe). Só este arquivo fala com o banco: o lint
 * (eslint.config.mjs) recusa `db`/`docdb` no resto de src/server/accountant-portal e qualquer `@/server/*` fora daqui
 * e da sessão do parceiro nas telas e componentes do portal.
 */
import type { BaseEntity, Client, ClientProduct, Commission, Contact, Contract, Payable, Product, ReadjustmentIndex } from "@/domain/types";
import type { CertificateOrder } from "@/domain/certificates";
import { COLLECTIONS } from "@/domain/types";
import {
  clientLinkId,
  type PartnerClientLink,
  type PartnerLinkCategory,
  type PartnerMembership,
  type PartnerMembershipStatus,
  type PartnerNotice,
  type PartnerRequest,
  type PartnerRole,
  type PartnerUser,
} from "@/domain/partners/types";
import { linkAllows } from "@/domain/partners/links";
import type { PortalSubmoduleKey } from "@/domain/partners/submodules";
import { summarizeIndex } from "@/domain/readjustment";
import type { PartnerContext } from "../auth/partner-session";
import { getById, getManyByIds, list, nowIso, orgQuery, update, type ListOptions } from "../db";
import type { GroupSum } from "../docdb";

/** Escopo de dados da requisição do parceiro. Nunca vem do navegador. */
export interface PortalScope {
  readonly officeId: string;
  readonly partnerUserId: string;
  readonly role: PartnerRole;
  readonly submodules: ReadonlySet<PortalSubmoduleKey>;
}

export function scopeOf(ctx: PartnerContext): PortalScope {
  return { officeId: ctx.office.id, partnerUserId: ctx.user.id, role: ctx.role, submodules: ctx.submodules };
}

/** Coleções do portal com dono por escritório (`officeId`). Cada submódulo novo acrescenta as suas aqui. */
export type OfficeOwnedCollection =
  | typeof COLLECTIONS.partnerMemberships
  | typeof COLLECTIONS.partnerClientLinks
  | typeof COLLECTIONS.partnerRequests
  | typeof COLLECTIONS.commissions
  | typeof COLLECTIONS.partnerNotices
  | typeof COLLECTIONS.certificateOrders
  | typeof COLLECTIONS.partnerOfficeClients
  | typeof COLLECTIONS.partnerRoutines
  | typeof COLLECTIONS.partnerTasks
  | typeof COLLECTIONS.partnerReportSubscriptions
  | typeof COLLECTIONS.partnerFiles
  | typeof COLLECTIONS.partnerDrives
  | typeof COLLECTIONS.partnerShares
  | typeof COLLECTIONS.partnerApps
  | typeof COLLECTIONS.partnerAppPeople
  | typeof COLLECTIONS.partnerAppAsks
  | typeof COLLECTIONS.partnerAppAskRules
  | typeof COLLECTIONS.partnerAppTickets
  | typeof COLLECTIONS.partnerFinanceSettings
  | typeof COLLECTIONS.partnerFinanceRules
  | typeof COLLECTIONS.partnerFinanceEntries
  | typeof COLLECTIONS.partnerAiChats
  | typeof COLLECTIONS.partnerAiTurns
  | typeof COLLECTIONS.partnerAiUsage
  | typeof COLLECTIONS.partnerXmls
  | typeof COLLECTIONS.partnerXmlFiles
  | typeof COLLECTIONS.partnerXmlMonths
  | typeof COLLECTIONS.partnerXmlSeries
  | typeof COLLECTIONS.partnerXmlMoves
  | typeof COLLECTIONS.partnerXmlBoxes
  | typeof COLLECTIONS.partnerChatChannels
  | typeof COLLECTIONS.partnerChats
  | typeof COLLECTIONS.partnerChatMessages
  | typeof COLLECTIONS.partnerChatSettings
  | typeof COLLECTIONS.partnerChatTemplates
  | typeof COLLECTIONS.partnerChatBatches
  | typeof COLLECTIONS.partnerChatBatchItems
  | typeof COLLECTIONS.partnerChatUsage;

type OfficeOwned = BaseEntity & { officeId: string };
type Where = NonNullable<ListOptions["where"]>;

/** Registros do escritório ativo (o filtro por escritório vai sempre na consulta e é conferido de novo no resultado). */
export async function listOwn<T extends OfficeOwned>(name: OfficeOwnedCollection, scope: PortalScope, where: Where = []): Promise<T[]> {
  const rows = await list<T>(name, { where: [["officeId", "==", scope.officeId], ...where] });
  return rows.filter((row) => row.officeId === scope.officeId);
}

/** Registro por id, só se for do escritório ativo; de outro escritório (ou inexistente) = null. */
export async function getOwn<T extends OfficeOwned>(name: OfficeOwnedCollection, scope: PortalScope, id: string): Promise<T | null> {
  const doc = await getById<T>(name, id);
  return doc && doc.officeId === scope.officeId ? doc : null;
}

/** Registros do escritório pelos ids, na ordem pedida; os de outro escritório (ou inexistentes) ficam de fora. */
export async function getManyOwn<T extends OfficeOwned>(name: OfficeOwnedCollection, scope: PortalScope, ids: readonly string[]): Promise<T[]> {
  const found = await getManyByIds<T>(name, [...ids]);
  return ids.map((id) => found.get(id)).filter((row): row is T => row?.officeId === scope.officeId);
}

/** Alguns campos dos registros do escritório: para o que é muito e só entra em contas ou na ordem da lista. */
export async function fieldsOwn<T extends OfficeOwned, K extends Extract<keyof T, string>>(
  name: OfficeOwnedCollection,
  scope: PortalScope,
  where: Where,
  fields: readonly K[],
  latest?: { by: K; limit: number },
): Promise<(Pick<T, K> & { id: string })[]> {
  const query = orgQuery(name, [["officeId", "==", scope.officeId], ...where]).select(...fields);
  const { docs } = await (latest ? query.orderBy(latest.by, "desc").limit(latest.limit) : query).get();
  return docs.map((d) => ({ ...(d.data() as Pick<T, K>), id: d.id }));
}

/**
 * Uma página de uma lista que cresce sem fim, da mais nova para a mais antiga por `by`. `before`, na volta, é de onde a
 * próxima começa; ausente = acabou. Registros do mesmo instante vêm sempre na mesma página.
 */
export async function pageOwn<T extends OfficeOwned>(name: OfficeOwnedCollection, scope: PortalScope, where: Where, by: Extract<keyof T, string>, limit: number, before?: string): Promise<{ rows: T[]; before?: string }> {
  const query = orgQuery(name, [["officeId", "==", scope.officeId], ...where]);
  const { docs } = await (before ? query.where(by, "<", before) : query).orderBy(by, "desc").limit(limit + 1).get();
  const rows = docs.map((d) => ({ ...(d.data() as T), id: d.id }));
  if (rows.length <= limit) return { rows };
  const edge = String(rows[limit - 1][by]);
  if (rows[limit][by] !== edge) return { rows: rows.slice(0, limit), before: edge };
  return { rows: [...rows.filter((r) => r[by] !== edge), ...(await listOwn<T>(name, scope, [...where, [by, "==", edge]]))], before: edge };
}

/** Os primeiros `limit` registros em ordem crescente de `by`, que é um número. `from`: a partir de qual. */
export async function firstOwn<T extends OfficeOwned>(name: OfficeOwnedCollection, scope: PortalScope, where: Where, by: Extract<keyof T, string>, limit: number, from?: number): Promise<T[]> {
  const query = orgQuery(name, [["officeId", "==", scope.officeId], ...where]);
  const { docs } = await (from === undefined ? query : query.where(by, ">=", from)).orderBy(by, "asc").limit(limit).get();
  return docs.map((d) => ({ ...(d.data() as T), id: d.id }));
}

/** Somas feitas no banco, uma por combinação dos campos de `by`: para contas sobre muitos registros. */
export function sumsOwn<K extends string>(name: OfficeOwnedCollection, scope: PortalScope, where: Where, field: string, by: readonly K[], since?: { field: string; from: string | number }): Promise<GroupSum<K>[]> {
  const query = orgQuery(name, [["officeId", "==", scope.officeId], ...where]);
  return (since ? query.where(since.field, ">=", since.from) : query).sumBy(field, by);
}

/** IPCA acumulado em 12 meses, do cadastro de índices da Intercert: é público, e serve de referência para o reajuste. */
export async function inflation12m(): Promise<{ pct: number; month: string } | null> {
  const index = await getById<ReadjustmentIndex>(COLLECTIONS.readjustmentIndices, "ipca");
  const total = index && summarizeIndex(index.values ?? {}).accumulated12m;
  return total ? { pct: total.pct, month: total.to } : null;
}

// ---------------------------------------------------------------------------
// Equipe do escritório
// ---------------------------------------------------------------------------

/** Pessoa do escritório como o portal a mostra: só nome e e-mail (nada de sessão, corte ou atividade em outros escritórios). */
export interface OfficePerson {
  membership: PartnerMembership;
  person: Pick<PartnerUser, "id" | "name" | "email">;
}

/** Pessoas com vínculo no escritório ativo (por padrão, ativos e convidados). */
export async function listOfficePeople(scope: PortalScope, statuses: readonly PartnerMembershipStatus[] = ["ativo", "convidado"]): Promise<OfficePerson[]> {
  const memberships = await listOwn<PartnerMembership>(COLLECTIONS.partnerMemberships, scope, [["status", "in", [...statuses]]]);
  const people = await getManyByIds<PartnerUser>(COLLECTIONS.partnerUsers, memberships.map((m) => m.partnerUserId));
  return memberships.flatMap((membership) => {
    const p = people.get(membership.partnerUserId);
    return p ? [{ membership, person: { id: p.id, name: p.name, email: p.email } }] : [];
  });
}

// ---------------------------------------------------------------------------
// Carteira (regra 3: só cliente com vínculo ATIVO e a categoria autorizada)
// ---------------------------------------------------------------------------

/** Regra do vínculo por categoria (pura, em src/domain/partners/links.ts). */
export { linkAllows } from "@/domain/partners/links";

/** Ids dos clientes da carteira com vínculo ativo que autoriza a categoria. */
export async function linkedClientIds(scope: PortalScope, category: PartnerLinkCategory): Promise<string[]> {
  const links = await listOwn<PartnerClientLink>(COLLECTIONS.partnerClientLinks, scope, [["status", "==", "ativo"]]);
  return links.filter((l) => linkAllows(l, category)).map((l) => l.clientId);
}

/** Vínculo do cliente com o escritório ativo, se vale para a categoria; senão null ("não encontrado"). */
export async function clientLinkFor(scope: PortalScope, clientId: string, category: PartnerLinkCategory): Promise<PartnerClientLink | null> {
  const link = await getOwn<PartnerClientLink>(COLLECTIONS.partnerClientLinks, scope, clientLinkId(scope.officeId, clientId));
  if (!link || link.clientId !== clientId || !linkAllows(link, category)) return null;
  return link;
}

/** Resumo de cliente que o portal pode mostrar (nunca o documento interno inteiro). */
export interface LinkedClientSummary {
  id: string;
  tradeName: string;
  document?: string;
}

/** Clientes da carteira para a categoria, só com nome e documento, em ordem de nome. */
export async function linkedClientSummaries(scope: PortalScope, category: PartnerLinkCategory): Promise<LinkedClientSummary[]> {
  const ids = await linkedClientIds(scope, category);
  const clients = await getManyByIds<Client>(COLLECTIONS.clients, ids);
  return ids
    .flatMap((id) => {
      const c = clients.get(id);
      return c ? [{ id: c.id, tradeName: c.tradeName, document: c.document }] : [];
    })
    .sort((a, b) => a.tradeName.localeCompare(b.tradeName, "pt-BR"));
}

/** Vínculo ativo com o cadastro interno do cliente. SÓ SERVIDOR: quem chama monta a projeção que vai para a tela. */
export interface LinkedClientRecord {
  link: PartnerClientLink;
  client: Client;
}

/** Clientes da carteira ATIVA do escritório (qualquer categoria), com o cadastro interno para projeção. */
export async function activeLinksWithClients(scope: PortalScope): Promise<LinkedClientRecord[]> {
  const links = await listOwn<PartnerClientLink>(COLLECTIONS.partnerClientLinks, scope, [["status", "==", "ativo"]]);
  const clients = await getManyByIds<Client>(COLLECTIONS.clients, links.map((l) => l.clientId));
  return links.flatMap((link) => {
    const client = clients.get(link.clientId);
    return client ? [{ link, client }] : [];
  });
}

/** Um cliente da carteira ativa do escritório; de outro escritório, inativo ou inexistente = null ("não encontrado"). */
export async function activeLinkWithClient(scope: PortalScope, clientId: string): Promise<LinkedClientRecord | null> {
  const link = await getOwn<PartnerClientLink>(COLLECTIONS.partnerClientLinks, scope, clientLinkId(scope.officeId, clientId));
  if (!link || link.status !== "ativo" || link.clientId !== clientId) return null;
  const client = await getById<Client>(COLLECTIONS.clients, clientId);
  return client ? { link, client } : null;
}

/** Contato principal do cliente, só quando o vínculo ativo autoriza a categoria cadastro (conferido de novo aqui). */
export async function primaryContactOf(scope: PortalScope, clientId: string): Promise<Contact | null> {
  if (!(await clientLinkFor(scope, clientId, "cadastro"))) return null;
  const contacts = await list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", clientId]] });
  return contacts.find((c) => c.clientId === clientId && c.isPrimary) ?? null;
}

/** Pedidos do escritório à Intercert (cadastros e correções), do mais novo para o mais antigo. */
export async function listOfficeRequests(scope: PortalScope): Promise<PartnerRequest[]> {
  const rows = await listOwn<PartnerRequest>(COLLECTIONS.partnerRequests, scope);
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Produto contratado de um cliente da carteira com o contrato dele (SÓ SERVIDOR: quem chama projeta). */
export interface LicenseRecord {
  client: Client;
  product: ClientProduct;
  contract: Contract | null;
}

/** Produtos (não cancelados) dos clientes da carteira com a categoria licenças, com o contrato de cada um. */
export async function licenseRecords(scope: PortalScope): Promise<LicenseRecord[]> {
  const ids = await linkedClientIds(scope, "licencas");
  if (!ids.length) return [];
  const allowed = new Set(ids);
  const [clients, products] = await Promise.all([getManyByIds<Client>(COLLECTIONS.clients, ids), list<ClientProduct>(COLLECTIONS.clientProducts, { where: [["clientId", "in", ids]] })]);
  const visible = products.filter((p) => allowed.has(p.clientId) && p.status !== "cancelado");
  const contracts = await getManyByIds<Contract>(COLLECTIONS.contracts, visible.map((p) => p.contractId ?? "").filter(Boolean));
  return visible.flatMap((product) => {
    const client = clients.get(product.clientId);
    if (!client) return [];
    const contract = product.contractId ? (contracts.get(product.contractId) ?? null) : null;
    return [{ client, product, contract: contract && contract.clientId === product.clientId ? contract : null }];
  });
}

export interface CommissionRecord {
  commission: Commission & { officeId: string };
  /** Nome fantasia do cliente indicado (o escritório o conhece: foi ele que indicou). */
  clientName: string;
  /** Vencimento e pagamento do título da Intercert, quando há (só as datas). */
  paymentDueAt?: string;
  paidAt?: string;
}

/**
 * Comissões do escritório ativo (D4, seção 7.4): as do motor com `officeId` do escritório, com o nome do cliente e as
 * datas do título — nunca o título, o vendedor nem o contrato.
 */
export async function commissionRecords(scope: PortalScope): Promise<CommissionRecord[]> {
  const commissions = await listOwn<Commission & { officeId: string }>(COLLECTIONS.commissions, scope);
  if (!commissions.length) return [];
  const [clients, payables] = await Promise.all([
    getManyByIds<Client>(COLLECTIONS.clients, commissions.map((c) => c.clientId)),
    getManyByIds<Payable>(COLLECTIONS.payables, commissions.map((c) => c.payableId ?? "")),
  ]);
  return commissions.map((commission) => {
    const payable = commission.payableId ? payables.get(commission.payableId) : undefined;
    return {
      commission,
      clientName: clients.get(commission.clientId)?.tradeName ?? "Cliente",
      paymentDueAt: payable && payable.status !== "cancelado" ? payable.dueDate : undefined,
      paidAt: commission.paidAt ?? (payable?.status === "pago" ? payable.paidAt : undefined),
    };
  });
}

// ---------------------------------------------------------------------------
// Certificados (seção 7.7)
// ---------------------------------------------------------------------------

export interface CertificateOrderRecord {
  /** SÓ SERVIDOR: quem chama monta a projeção (preço só dos pedidos que o escritório vendeu). */
  order: CertificateOrder;
  /** O escritório ativo vendeu este pedido. */
  soldByOffice: boolean;
  clientName: string;
}

/**
 * Pedidos de certificado que o escritório ativo vê: os que ele vendeu (mesmo se o vínculo com o cliente acabou depois) e
 * os dos clientes da carteira com a categoria certificados, vendidos por ele ou pela Intercert.
 */
export async function certificateOrderRecords(scope: PortalScope): Promise<CertificateOrderRecord[]> {
  const [own, clientIds] = await Promise.all([listOwn<CertificateOrder & { officeId: string }>(COLLECTIONS.certificateOrders, scope), linkedClientIds(scope, "certificados")]);
  const allowed = new Set(clientIds);
  const ofPortfolio = clientIds.length ? (await list<CertificateOrder>(COLLECTIONS.certificateOrders, { where: [["clientId", "in", clientIds]] })).filter((o) => allowed.has(o.clientId)) : [];
  const byId = new Map<string, CertificateOrder>();
  for (const o of [...own, ...ofPortfolio]) byId.set(o.id, o);
  const orders = [...byId.values()];
  const clients = await getManyByIds<Client>(COLLECTIONS.clients, orders.map((o) => o.clientId));
  return orders.map((order) => ({ order, soldByOffice: order.officeId === scope.officeId, clientName: clients.get(order.clientId)?.tradeName ?? "Cliente" }));
}

/** Certificados à venda pelo portal: ativos, com o perfil, com preço e liberados para o escritório no catálogo. */
export async function portalCertificateProducts(): Promise<Product[]> {
  const products = await list<Product>(COLLECTIONS.products, { where: [["category", "==", "certificado"]] });
  return products.filter((p) => p.active && p.certificate && p.partnerSale?.enabled && p.setupPrice > 0).sort((a, b) => a.order - b.order);
}

// ---------------------------------------------------------------------------
// Venda de sistemas (seção 7.9)
// ---------------------------------------------------------------------------

export interface SaleContractRecord {
  /** SÓ SERVIDOR: quem chama monta a projeção (sem signatários, cobranças, dono interno ou notas). */
  contract: Contract;
  clientName: string;
}

/** Contratos que o escritório ativo vendeu pelo portal (sem as vendas de certificado, que têm a tela delas). */
export async function officeSaleContracts(scope: PortalScope): Promise<SaleContractRecord[]> {
  const contracts = (await list<Contract>(COLLECTIONS.contracts, { where: [["partnerOfficeId", "==", scope.officeId]] })).filter((c) => c.partnerOfficeId === scope.officeId && c.saleMode !== "venda_simples");
  const clients = await getManyByIds<Client>(COLLECTIONS.clients, contracts.map((c) => c.clientId));
  return contracts.map((contract) => ({ contract, clientName: clients.get(contract.clientId)?.tradeName ?? "Cliente" }));
}

/** Avisos da própria pessoa no escritório ativo (D-A5), do mais recente para o mais antigo. */
export async function myNotices(scope: PortalScope, limit?: number): Promise<PartnerNotice[]> {
  const rows = await listOwn<PartnerNotice>(COLLECTIONS.partnerNotices, scope, [["partnerUserId", "==", scope.partnerUserId]]);
  const mine = rows.filter((n) => n.partnerUserId === scope.partnerUserId).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  return limit ? mine.slice(0, limit) : mine;
}

/**
 * Marca como lidos avisos da própria pessoa no escritório ativo: os ids de outra pessoa ou de outro escritório são
 * ignorados (só o estado de leitura dela muda). Devolve quantos foram marcados.
 */
export async function markMyNoticesRead(scope: PortalScope, ids: readonly string[] | "todos"): Promise<number> {
  const unread = (await myNotices(scope)).filter((n) => !n.readAt && (ids === "todos" || ids.includes(n.id)));
  const at = nowIso();
  await Promise.all(unread.map((n) => update<PartnerNotice>(COLLECTIONS.partnerNotices, n.id, { readAt: at })));
  return unread.length;
}
