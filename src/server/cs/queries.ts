import "server-only";
/**
 * Leituras do módulo de Customer Success. Cada tela faz uma leitura em lote das coleções envolvidas
 * (filtradas por organização via `list()`, igualdade apenas) e agrega em memória, sem N+1.
 */
import { getReferenceGoals } from "@/server/kpis/reference-goals";
import { getById, getManyByIds, list, listLatest } from "@/server/db";
import { dateKey } from "@/lib/format";
import { pageOf, type Paged } from "@/lib/paging";
import {
  COLLECTIONS,
  type Billing,
  type ChurnRecord,
  type Client,
  type ClientProduct,
  type Contact,
  type Contract,
  type CsAccount,
  type CsatResponse,
  type CurrentUser,
  type DomainEvent,
  type HealthScore,
  type LeadSource,
  type Opportunity,
  type Product,
  type Renewal,
  type SuccessPlan,
  type SupportTicket,
  type TimelineEvent,
  type User,
} from "@/domain/types";
import { HEALTH_LEVELS, type DepartmentKey, type HealthLevel } from "@/domain/constants";
import { isMissingPrice } from "@/domain/products/price";
import { csatAverage, getHealthConfig, HEALTH_WINDOW_DAYS, isOpenTicket, isPortfolioClient, lastInteractionOf, overdueBillings, type HealthConfig } from "./health";
import { checkActivation, getLastHealthSweep, RENEWAL_LOOKAHEAD_DAYS, type ActivationCheck, type RecalculateAllResult, type SuccessPlanWithTasks } from "./service";
import { explainHealth } from "./schemas";
import { resolveDataScope, type DataScope } from "@/server/auth/scope";
import { can } from "@/server/auth/permissions";
import { clientOwners, isUnrestricted, loadOwnerFilter, ownerFilter, planOwners, type CsScreen } from "./access";

const DAY_MS = 86_400_000;
const OPEN_OPPORTUNITY = new Set<Opportunity["stage"]>(["qualificacao", "diagnostico", "proposta", "negociacao", "fechamento"]);
const OPEN_RENEWAL = new Set<Renewal["status"]>(["aguardando", "em_negociacao"]);

type SearchParams = Record<string, string | string[] | undefined>;
const one = (params: SearchParams, key: string) => {
  const v = params[key];
  return (Array.isArray(v) ? v[0] : v) || undefined;
};
const isLevel = (v: string | undefined): v is HealthLevel => Boolean(v) && (HEALTH_LEVELS as readonly string[]).includes(v!);

// ---------------------------------------------------------------------------
// Usuários e escopo
// ---------------------------------------------------------------------------

export interface UserLite {
  id: string;
  name: string;
  avatarUrl?: string;
  jobTitle?: string;
  departmentId: DepartmentKey;
}

const toLite = (u: User): UserLite => ({ id: u.id, name: u.name, avatarUrl: u.avatarUrl, jobTitle: u.jobTitle, departmentId: u.departmentId });
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "pt-BR");

export async function listActiveUsers(): Promise<UserLite[]> {
  const users = await list<User>(COLLECTIONS.users);
  return users.filter((u) => u.active !== false).map(toLite).sort(byName);
}

/** Usuários de CS (responsáveis possíveis pela carteira). */
export async function listCsUsers(): Promise<UserLite[]> {
  return (await listActiveUsers()).filter((u) => u.departmentId === "cs");
}

export interface CsScope {
  /** Responsável filtrado; undefined = carteira inteira (dentro do limite). */
  ownerId?: string;
  /** Valor do parâmetro `responsavel` na URL ("todos" ou id). */
  param: string;
  /** O limite recorta a carteira (escopo diferente de "empresa"): "Toda a equipe" vira "Toda a sua carteira". */
  restricted?: boolean;
}

/**
 * Visão com o limite da tela (só no servidor: o filtro é uma função e não vai para os Client Components — os
 * resultados expõem `publicScope`).
 */
export interface CsView extends CsScope {
  /** Limite da tela (escopo efetivo do usuário, A7). Ausente = sem recorte (empresa). */
  limit?: DataScope;
  /** Filtro de donos do limite (ausente = todos). */
  allows?: (owners: readonly (string | undefined | null)[]) => boolean;
}

/** Parte serializável da visão (vai para a página e os Client Components). */
const publicScope = (view: CsView): CsScope => (view.ownerId ? { ownerId: view.ownerId, param: view.param, restricted: view.restricted } : { param: view.param, restricted: view.restricted });

/**
 * Visão padrão (sem o limite da tela): analista de CS vê a própria carteira; gestores e demais áreas veem a equipe
 * inteira. Mantida como referência do comportamento anterior (tests/permissions/scope.test.ts); as telas usam
 * resolveCsView, que parte do escopo efetivo.
 */
export function resolveScope(user: Pick<CurrentUser, "id" | "departmentId" | "isManager">, requested?: string): CsScope {
  if (requested === "todos") return { param: "todos" };
  if (requested) return { ownerId: requested, param: requested };
  if (user.departmentId === "cs" && !user.isManager) return { ownerId: user.id, param: user.id };
  return { param: "todos" };
}

/**
 * Visão da carteira numa tela de CS (A7/A29): limite = escopo efetivo da tela (resolveDataScope; padrão "empresa"
 * para todos); visão inicial = a do catálogo (própria carteira para analista de CS não gestor, como antes).
 * `?responsavel=todos` = tudo dentro do limite; `?responsavel=<id>` só vale para quem está dentro do limite.
 */
export async function resolveCsView(user: CurrentUser, screen: CsScreen, requested?: string): Promise<CsView> {
  const limit = await resolveDataScope(user, screen);
  const restricted = !isUnrestricted(limit);
  const allows = restricted ? await loadOwnerFilter(limit) : undefined;
  const base = { limit, restricted, allows };
  if (requested === "todos") return { param: "todos", ...base };
  if (requested && (!allows || allows([requested]))) return { ownerId: requested, param: requested, ...base };
  if (limit.initialKind === "meus") return { ownerId: user.id, param: user.id, ...base };
  return { param: "todos", ...base };
}

/** Responsáveis que o usuário pode escolher no seletor de carteira (todos, ou só os do limite). */
function ownersWithin<T extends { id: string }>(owners: T[], scope: CsView): T[] {
  return scope.allows ? owners.filter((o) => scope.allows!([o.id])) : owners;
}

function inScope(client: Client, account: CsAccount | undefined, scope: CsView): boolean {
  if (scope.allows && !scope.allows(clientOwners(client, account))) return false;
  if (!scope.ownerId) return true;
  return (account?.ownerId ?? client.ownerCsId) === scope.ownerId;
}

// ---------------------------------------------------------------------------
// Base da carteira (uma leitura por coleção)
// ---------------------------------------------------------------------------

interface CsBase {
  clients: Client[];
  accounts: Map<string, CsAccount>;
  products: Map<string, ClientProduct[]>;
  tickets: Map<string, SupportTicket[]>;
  csat: Map<string, CsatResponse[]>;
  billings: Map<string, Billing[]>;
  opportunities: Map<string, Opportunity[]>;
  plans: Map<string, SuccessPlan[]>;
  renewals: Renewal[];
  contacts: Map<string, Contact[]>;
  users: Map<string, UserLite>;
  catalog: Product[];
}

function groupBy<T extends { clientId: string }>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const arr = map.get(item.clientId) ?? [];
    arr.push(item);
    map.set(item.clientId, arr);
  }
  return map;
}

async function loadBase(): Promise<CsBase> {
  const [clients, accounts, products, tickets, csat, billings, opportunities, plans, renewals, contacts, users, catalog] = await Promise.all([
    list<Client>(COLLECTIONS.clients),
    list<CsAccount>(COLLECTIONS.csAccounts),
    list<ClientProduct>(COLLECTIONS.clientProducts),
    list<SupportTicket>(COLLECTIONS.supportTickets),
    list<CsatResponse>(COLLECTIONS.csatResponses),
    list<Billing>(COLLECTIONS.billing),
    list<Opportunity>(COLLECTIONS.opportunities),
    list<SuccessPlan>(COLLECTIONS.successPlans),
    list<Renewal>(COLLECTIONS.renewals),
    list<Contact>(COLLECTIONS.contacts),
    list<User>(COLLECTIONS.users),
    list<Product>(COLLECTIONS.products),
  ]);
  const accountMap = new Map<string, CsAccount>();
  for (const a of [...accounts].sort((x, y) => (x.updatedAt < y.updatedAt ? -1 : 1))) accountMap.set(a.clientId, a);
  return {
    clients,
    accounts: accountMap,
    products: groupBy(products),
    tickets: groupBy(tickets),
    csat: groupBy(csat),
    billings: groupBy(billings),
    opportunities: groupBy(opportunities),
    plans: groupBy(plans),
    renewals,
    contacts: groupBy(contacts),
    users: new Map(users.map((u) => [u.id, toLite(u)])),
    catalog: catalog.filter((p) => p.active !== false).sort((a, b) => a.order - b.order),
  };
}

// ---------------------------------------------------------------------------
// Carteira
// ---------------------------------------------------------------------------

export interface PortfolioRow {
  clientId: string;
  tradeName: string;
  legalName: string;
  status: Client["status"];
  phone?: string;
  whatsapp?: string;
  mrr: number;
  activatedAt?: string;
  healthScore?: number;
  healthLevel?: HealthLevel;
  owner?: UserLite;
  products: { id: string; name: string; status: ClientProduct["status"] }[];
  accountId?: string;
  adoptionPct?: number;
  csatAvg?: number;
  csatCount: number;
  openTickets: number;
  overdueAmount: number;
  overdueCount: number;
  lastInteractionAt?: string;
  nextInteractionAt?: string;
  nextOverdue: boolean;
  riskLevel?: HealthLevel;
  riskReasons: string[];
  openOpportunities: number;
  activePlanId?: string;
  /** Jornada na etapa de CS: ativação pendente (botão "Ativar cliente"). */
  activationPending: boolean;
  contacts: Contact[];
}

export interface PortfolioFilters {
  ownerId?: string;
  health?: HealthLevel;
  productId?: string;
  risk?: HealthLevel;
  noInteraction?: boolean;
  overdue?: boolean;
  q?: string;
}

export interface PortfolioStats {
  clients: number;
  /** Receita mensal (produtos): soma de Client.mrr da carteira (não é o MRR dos contratos do Financeiro). */
  mrr: number;
  byLevel: Record<HealthLevel, number>;
  /** Receita mensal (produtos) dos clientes de cada nível de saúde. */
  mrrByLevel: Record<HealthLevel, number>;
  unscored: number;
  noInteraction30: number;
  overdueNext: number;
  /** Renovações abertas que vencem em até 60 dias, incluídas as já vencidas. */
  renewals60: number;
  /** Mensalidade dos contratos dessas renovações (mesma regra da tela Renovações); null sem os contratos carregados. */
  renewals60Mrr: number | null;
  /** Upsell e cross-sell gerados pelo CS e em negociação: as "em aberto" da lista de /cs/upsell (csExpansionOpportunities). */
  openUpsell: number;
  openUpsellMrr: number;
  activationPending: number;
}

/**
 * Clientes por página: cada linha (ou cartão) leva indicadores e diálogos, e a carteira inteira de uma vez travava o
 * navegador (1.110 clientes = 126 mil elementos na Carteira). Os indicadores continuam sobre a carteira inteira.
 */
const PAGE_SIZE = 25;
const HEALTH_PAGE_SIZE = 50;

export interface PortfolioResult extends Paged<PortfolioRow> {
  scope: CsScope;
  filters: PortfolioFilters;
  stats: PortfolioStats;
  owners: UserLite[];
  products: { id: string; name: string }[];
}

export function parsePortfolioFilters(params: SearchParams): PortfolioFilters {
  const health = one(params, "saude");
  const risk = one(params, "risco");
  return {
    health: isLevel(health) ? health : undefined,
    risk: isLevel(risk) ? risk : undefined,
    productId: one(params, "produto"),
    noInteraction: one(params, "sem_interacao") === "1",
    overdue: one(params, "vencidas") === "1",
    q: one(params, "q")?.trim(),
  };
}

const normalize = (v: string | undefined) =>
  (v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

function buildRows(base: CsBase, scope: CsView, now: Date): PortfolioRow[] {
  const nowIso = now.toISOString();
  const since = new Date(now.getTime() - HEALTH_WINDOW_DAYS * DAY_MS).toISOString();
  const today = dateKey(now);
  return base.clients
    .filter((c) => isPortfolioClient(c) && inScope(c, base.accounts.get(c.id), scope))
    .map((c) => {
      const account = base.accounts.get(c.id);
      const products = (base.products.get(c.id) ?? []).filter((p) => p.status !== "cancelado");
      const overdue = overdueBillings(base.billings.get(c.id) ?? [], today);
      const csat = csatAverage(base.csat.get(c.id) ?? [], since);
      const next = account?.nextInteractionAt ?? c.nextInteractionAt;
      const ownerId = account?.ownerId ?? c.ownerCsId;
      const plan = (base.plans.get(c.id) ?? []).find((p) => p.status === "ativo");
      return {
        clientId: c.id,
        tradeName: c.tradeName,
        legalName: c.legalName,
        status: c.status,
        phone: c.phone,
        whatsapp: c.whatsapp,
        mrr: c.mrr ?? 0,
        activatedAt: account?.activatedAt ?? c.activatedAt,
        healthScore: c.healthScore,
        healthLevel: c.healthLevel,
        owner: ownerId ? base.users.get(ownerId) : undefined,
        products: products.map((p) => ({ id: p.id, name: p.productName, status: p.status })),
        accountId: account?.id,
        adoptionPct: account?.adoptionPct,
        csatAvg: csat?.avg,
        csatCount: csat?.count ?? 0,
        openTickets: (base.tickets.get(c.id) ?? []).filter(isOpenTicket).length,
        overdueAmount: overdue.reduce((s, b) => s + b.amount, 0),
        overdueCount: overdue.length,
        lastInteractionAt: lastInteractionOf(c, account ?? null),
        nextInteractionAt: next,
        nextOverdue: Boolean(next && next < nowIso),
        riskLevel: account?.riskLevel,
        riskReasons: account?.riskReasons ?? [],
        openOpportunities: (base.opportunities.get(c.id) ?? []).filter((o) => OPEN_OPPORTUNITY.has(o.stage)).length,
        activePlanId: plan?.id,
        activationPending: c.currentStage === "cs",
        contacts: (base.contacts.get(c.id) ?? []).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)),
      };
    });
}

function daysSince(iso: string | undefined, now: Date): number | null {
  if (!iso) return null;
  return Math.floor((now.getTime() - new Date(iso).getTime()) / DAY_MS);
}

/**
 * Vendas adicionais (upsell e cross-sell) geradas pelo CS, sem as perdidas: a lista "Oportunidades originadas pelo CS"
 * de /cs/upsell e a base do cartão da Carteira, que conta as em negociação dela (cartão e lista com a mesma regra).
 * Sem recorte (equipe inteira, sem limite), de qualquer cliente; com recorte, só dos clientes da carteira da visão.
 */
function csExpansionOpportunities(base: CsBase, rows: readonly PortfolioRow[], scope: CsView): Opportunity[] {
  const scopedIds = new Set(rows.map((r) => r.clientId));
  return Array.from(base.opportunities.values())
    .flat()
    .filter((o) => (o.kind === "upsell" || o.kind === "cross_sell") && o.originDepartment === "cs" && o.stage !== "perdido")
    .filter((o) => (!scope.ownerId && !scope.allows) || scopedIds.has(o.clientId));
}

/**
 * Indicadores da carteira (sem os filtros da tabela). `contractMonthly` (mensalidade por contrato) dá o valor das
 * renovações; sem ele, `renewals60Mrr` fica null.
 */
function computeStats(base: CsBase, rows: PortfolioRow[], scope: CsView, now: Date, contractMonthly?: Map<string, number>): PortfolioStats {
  const ids = new Set(rows.map((r) => r.clientId));
  const in60 = new Date(now.getTime() + 60 * DAY_MS).toISOString();
  const byLevel: Record<HealthLevel, number> = { saudavel: 0, atencao: 0, risco: 0 };
  const mrrByLevel: Record<HealthLevel, number> = { saudavel: 0, atencao: 0, risco: 0 };
  for (const r of rows) {
    if (!r.healthLevel) continue;
    byLevel[r.healthLevel] += 1;
    mrrByLevel[r.healthLevel] += r.mrr;
  }
  const renewals = base.renewals.filter((r) => ids.has(r.clientId) && OPEN_RENEWAL.has(r.status) && r.dueDate <= in60);
  const upsell = csExpansionOpportunities(base, rows, scope).filter((o) => OPEN_OPPORTUNITY.has(o.stage));
  return {
    clients: rows.length,
    mrr: rows.reduce((s, r) => s + r.mrr, 0),
    byLevel,
    mrrByLevel,
    unscored: rows.filter((r) => !r.healthLevel).length,
    noInteraction30: rows.filter((r) => (daysSince(r.lastInteractionAt, now) ?? Infinity) > 30).length,
    overdueNext: rows.filter((r) => r.nextOverdue).length,
    renewals60: renewals.length,
    renewals60Mrr: contractMonthly ? renewals.reduce((s, r) => s + (contractMonthly.get(r.contractId) ?? 0), 0) : null,
    openUpsell: upsell.length,
    openUpsellMrr: upsell.reduce((s, o) => s + (o.monthlyTotal || 0), 0),
    activationPending: rows.filter((r) => r.activationPending).length,
  };
}

function applyFilters(rows: PortfolioRow[], filters: PortfolioFilters, now: Date): PortfolioRow[] {
  let out = rows;
  if (filters.health) out = out.filter((r) => r.healthLevel === filters.health);
  if (filters.risk) out = out.filter((r) => r.riskLevel === filters.risk);
  if (filters.productId) out = out.filter((r) => r.products.some((p) => p.id === filters.productId || p.name === filters.productId));
  if (filters.noInteraction) out = out.filter((r) => (daysSince(r.lastInteractionAt, now) ?? Infinity) > 30);
  if (filters.overdue) out = out.filter((r) => r.nextOverdue);
  return out.filter((r) => matchesName(r, filters.q));
}

/** Busca pelo nome fantasia ou pela razão social, sem acento nem maiúscula. */
function matchesName(client: Pick<Client, "tradeName" | "legalName">, q: string | undefined): boolean {
  return !q || normalize(`${client.tradeName} ${client.legalName}`).includes(normalize(q));
}

/** Carteira de CS: página das linhas filtradas, indicadores do escopo (sem os filtros) e opções de filtro. */
export async function getPortfolio(user: CurrentUser, params: SearchParams): Promise<PortfolioResult> {
  const now = new Date();
  const scope = await resolveCsView(user, "cs.carteira", one(params, "responsavel"));
  const filters = parsePortfolioFilters(params);
  // Contratos só para o valor das renovações do cartão (mesma mensalidade da tela Renovações).
  const [base, contracts] = await Promise.all([loadBase(), list<Contract>(COLLECTIONS.contracts)]);
  const scoped = buildRows(base, scope, now);
  const rows = applyFilters(scoped, filters, now).sort((a, b) => {
    // Risco primeiro, depois menor score, depois nome.
    const rank = (r: PortfolioRow) => (r.healthLevel === "risco" ? 0 : r.healthLevel === "atencao" ? 1 : r.healthLevel ? 2 : 3);
    return rank(a) - rank(b) || (a.healthScore ?? 101) - (b.healthScore ?? 101) || a.tradeName.localeCompare(b.tradeName, "pt-BR");
  });
  const ownerIds = new Set(buildRows(base, { param: "todos", allows: scope.allows }, now).map((r) => r.owner?.id).filter(Boolean));
  const csUsers = Array.from(base.users.values()).filter((u) => u.departmentId === "cs" || ownerIds.has(u.id));
  const productNames = new Map<string, string>();
  for (const r of scoped) for (const p of r.products) productNames.set(p.name, p.name);
  return {
    scope: publicScope(scope),
    filters: { ...filters, ownerId: scope.ownerId },
    ...pageOf(rows, one(params, "pagina"), PAGE_SIZE),
    stats: computeStats(base, scoped, scope, now, new Map(contracts.map((c) => [c.id, c.monthlyTotal || 0]))),
    owners: ownersWithin(csUsers, scope).sort(byName),
    products: Array.from(productNames.keys())
      .sort((a, b) => a.localeCompare(b, "pt-BR"))
      .map((name) => ({ id: name, name })),
  };
}

/**
 * Linhas da carteira para um escopo e filtros (reuso por outros módulos). Com `user`, aplica o limite da Carteira
 * do usuário (sem ele, a carteira inteira — chamadas de sistema).
 */
export async function listPortfolio(filters: PortfolioFilters = {}, user?: CurrentUser): Promise<PortfolioRow[]> {
  const now = new Date();
  const [base, view] = await Promise.all([loadBase(), user ? resolveCsView(user, "cs.carteira", "todos") : Promise.resolve<CsView>({ param: "todos" })]);
  return applyFilters(buildRows(base, { ...view, ownerId: filters.ownerId, param: filters.ownerId ?? "todos" }, now), filters, now);
}

/** Indicadores da carteira do usuário (ou do responsável informado / "todos"). */
export async function getCsOverview(user: CurrentUser, requestedScope?: string): Promise<PortfolioStats> {
  const now = new Date();
  const [base, scope] = await Promise.all([loadBase(), resolveCsView(user, "cs.carteira", requestedScope)]);
  return computeStats(base, buildRows(base, scope, now), scope, now);
}

// ---------------------------------------------------------------------------
// Saúde
// ---------------------------------------------------------------------------

export interface HealthRow {
  clientId: string;
  tradeName: string;
  owner?: UserLite;
  mrr: number;
  score?: number;
  level?: HealthLevel;
  computedAt?: string;
  previousScore?: number;
  /** Os dois fatores que mais tiram pontos. */
  weakest: { label: string; value: number }[];
}

export interface HealthOverview extends Paged<HealthRow> {
  scope: CsScope;
  filters: { q?: string; level?: HealthLevel };
  distribution: Record<HealthLevel, { count: number; mrr: number }>;
  unscored: number;
  config: HealthConfig;
  lastSweep: { ranAt?: string; result?: RecalculateAllResult };
  owners: UserLite[];
}

/**
 * Nota e nível saem do próprio cliente (o recálculo grava os dois). O histórico, que tem milhares de registros, é lido
 * só para os clientes da página: fatores, data do cálculo e a variação.
 */
export async function getHealthOverview(user: CurrentUser, params: SearchParams): Promise<HealthOverview> {
  const scope = await resolveCsView(user, "cs.saude", one(params, "responsavel"));
  const levelParam = one(params, "nivel");
  const filters = { q: one(params, "q")?.trim() || undefined, level: isLevel(levelParam) ? levelParam : undefined };
  const [clients, accounts, users, config, lastSweep] = await Promise.all([
    list<Client>(COLLECTIONS.clients),
    list<CsAccount>(COLLECTIONS.csAccounts),
    listActiveUsers(),
    getHealthConfig(),
    getLastHealthSweep(),
  ]);
  const accountBy = new Map(accounts.map((a) => [a.clientId, a]));
  const userBy = new Map(users.map((u) => [u.id, u]));
  const scoped = clients.filter((c) => isPortfolioClient(c) && inScope(c, accountBy.get(c.id), scope));
  const distribution: HealthOverview["distribution"] = { saudavel: { count: 0, mrr: 0 }, atencao: { count: 0, mrr: 0 }, risco: { count: 0, mrr: 0 } };
  let unscored = 0;
  for (const c of scoped) {
    if (c.healthLevel) {
      distribution[c.healthLevel].count += 1;
      distribution[c.healthLevel].mrr += c.mrr ?? 0;
    } else unscored += 1;
  }
  const found = scoped
    .filter((c) => (!filters.level || c.healthLevel === filters.level) && matchesName(c, filters.q))
    .sort((a, b) => (a.healthScore ?? 101) - (b.healthScore ?? 101) || a.tradeName.localeCompare(b.tradeName, "pt-BR"));
  const paged = pageOf(found, one(params, "pagina"), HEALTH_PAGE_SIZE);
  const history = await listLatest<HealthScore>(COLLECTIONS.healthScores, "clientId", paged.rows.map((c) => c.id), "computedAt", 2);
  const rows = paged.rows.map((c): HealthRow => {
    const [latest, previous] = history.get(c.id) ?? [];
    const ownerId = accountBy.get(c.id)?.ownerId ?? c.ownerCsId;
    return {
      clientId: c.id,
      tradeName: c.tradeName,
      owner: ownerId ? userBy.get(ownerId) : undefined,
      mrr: c.mrr ?? 0,
      score: c.healthScore,
      level: c.healthLevel,
      computedAt: latest?.computedAt,
      // Com `since`, o último cálculo repetiu a nota: não há variação a mostrar.
      previousScore: latest?.since ? undefined : previous?.score,
      weakest: (latest?.factors ?? [])
        .filter((f) => f.value < 75)
        .sort((a, b) => b.weight * (100 - b.value) - a.weight * (100 - a.value))
        .slice(0, 2)
        .map((f) => ({ label: f.label, value: f.value })),
    };
  });
  return { ...paged, rows, scope: publicScope(scope), filters, distribution, unscored, config, lastSweep, owners: ownersWithin(users.filter((u) => u.departmentId === "cs"), scope) };
}

/** Cálculos seguidos com a mesma nota: do primeiro (`from`) ao último (`to`). */
export interface HealthPeriod {
  from: string;
  to: string;
  score: number;
  level: HealthLevel;
}

/** Junta em períodos os cálculos repetidos, do mais antigo para o mais recente (antes de `since`, cada um era um registro). */
export function healthPeriods(scores: HealthScore[]): HealthPeriod[] {
  const out: HealthPeriod[] = [];
  for (const s of [...scores].sort((a, b) => (a.computedAt < b.computedAt ? -1 : 1))) {
    const last = out.at(-1);
    if (last?.score === s.score && last.level === s.level) last.to = s.computedAt;
    else out.push({ from: s.since ?? s.computedAt, to: s.computedAt, score: s.score, level: s.level });
  }
  return out;
}

export interface HealthDetail {
  clientId: string;
  tradeName: string;
  mrr: number;
  latest: HealthScore | null;
  /** Últimos períodos, do mais antigo para o mais recente (gráfico). */
  history: HealthPeriod[];
  explanation: string[];
  account: CsAccount | null;
}

/**
 * Detalhe do score de um cliente (?cliente=). Com `user`, confere a tela Saúde e o escopo ANTES de montar o
 * detalhe: fora do escopo = null (o drawer não abre). Sem `user` (assistente, sistema), sem recorte.
 */
export async function getHealthDetail(clientId: string, user?: CurrentUser): Promise<HealthDetail | null> {
  if (user && !can(user, "cs.saude.ver")) return null;
  const client = await getById<Client>(COLLECTIONS.clients, clientId);
  if (!client) return null;
  const [scores, accounts] = await Promise.all([
    list<HealthScore>(COLLECTIONS.healthScores, { where: [["clientId", "==", clientId]] }),
    list<CsAccount>(COLLECTIONS.csAccounts, { where: [["clientId", "==", clientId]] }),
  ]);
  const account = [...accounts].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0] ?? null;
  if (user) {
    const limit = await resolveDataScope(user, "cs.saude");
    if (!isUnrestricted(limit) && !(await loadOwnerFilter(limit))(clientOwners(client, account))) return null;
  }
  scores.sort((a, b) => (a.computedAt < b.computedAt ? 1 : -1));
  const latest = scores[0] ?? null;
  return {
    clientId,
    tradeName: client.tradeName,
    mrr: client.mrr ?? 0,
    latest,
    history: healthPeriods(scores).slice(-12),
    explanation: latest ? explainHealth(latest) : [],
    account,
  };
}

// ---------------------------------------------------------------------------
// Checkpoints (agenda)
// ---------------------------------------------------------------------------

export interface AgendaItem {
  clientId: string;
  tradeName: string;
  owner?: UserLite;
  nextInteractionAt: string;
  lastInteractionAt?: string;
  healthScore?: number;
  healthLevel?: HealthLevel;
  adoptionPct?: number;
  overdue: boolean;
}

export interface RecentCheckpoint {
  id: string;
  clientId: string;
  tradeName: string;
  occurredAt: string;
  actorName: string;
  title: string;
  description?: string;
}

export interface CheckpointAgenda {
  scope: CsScope;
  view: "semana" | "mes";
  offset: number;
  /** Chaves AAAA-MM-DD do período exibido. */
  start: string;
  end: string;
  days: { key: string; items: AgendaItem[] }[];
  overdue: AgendaItem[];
  withoutSchedule: { clientId: string; tradeName: string; owner?: UserLite }[];
  recent: RecentCheckpoint[];
  owners: UserLite[];
}

/** Soma dias a uma chave AAAA-MM-DD (aritmética em UTC, sem fuso). */
function addDaysKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function periodRange(view: "semana" | "mes", offset: number, today: string): { start: string; end: string } {
  const [y, m, d] = today.split("-").map(Number);
  if (view === "mes") {
    const first = new Date(Date.UTC(y, m - 1 + offset, 1));
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
    return { start: first.toISOString().slice(0, 10), end: last.toISOString().slice(0, 10) };
  }
  // Semana de segunda a domingo.
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const monday = addDaysKey(today, -((weekday + 6) % 7) + offset * 7);
  return { start: monday, end: addDaysKey(monday, 6) };
}

export async function getCheckpointAgenda(user: CurrentUser, params: SearchParams): Promise<CheckpointAgenda> {
  const scope = await resolveCsView(user, "cs.checkpoints", one(params, "responsavel"));
  const view = one(params, "visao") === "mes" ? "mes" : "semana";
  const offset = Math.max(-24, Math.min(24, Number(one(params, "ref") ?? 0) || 0));
  const now = new Date();
  const nowIso = now.toISOString();
  const today = dateKey(now);
  const { start, end } = periodRange(view, offset, today);

  const [clients, accounts, users, events] = await Promise.all([
    list<Client>(COLLECTIONS.clients),
    list<CsAccount>(COLLECTIONS.csAccounts),
    listActiveUsers(),
    list<DomainEvent>(COLLECTIONS.events, { where: [["type", "==", "customer.checkpoint.completed"]] }),
  ]);
  const accountBy = new Map(accounts.map((a) => [a.clientId, a]));
  const userBy = new Map(users.map((u) => [u.id, u]));
  const items: AgendaItem[] = [];
  const withoutSchedule: CheckpointAgenda["withoutSchedule"] = [];
  const scopedIds = new Set<string>();
  const names = new Map<string, string>();
  for (const c of clients) {
    names.set(c.id, c.tradeName);
    const account = accountBy.get(c.id);
    if (!isPortfolioClient(c) || !inScope(c, account, scope)) continue;
    scopedIds.add(c.id);
    const ownerId = account?.ownerId ?? c.ownerCsId;
    const next = account?.nextInteractionAt ?? c.nextInteractionAt;
    if (!next) {
      withoutSchedule.push({ clientId: c.id, tradeName: c.tradeName, owner: ownerId ? userBy.get(ownerId) : undefined });
      continue;
    }
    items.push({
      clientId: c.id,
      tradeName: c.tradeName,
      owner: ownerId ? userBy.get(ownerId) : undefined,
      nextInteractionAt: next,
      lastInteractionAt: lastInteractionOf(c, account ?? null),
      healthScore: c.healthScore,
      healthLevel: c.healthLevel,
      adoptionPct: account?.adoptionPct,
      overdue: next < nowIso,
    });
  }
  items.sort((a, b) => a.nextInteractionAt.localeCompare(b.nextInteractionAt));

  const days: CheckpointAgenda["days"] = [];
  for (let key = start; key <= end; key = addDaysKey(key, 1)) days.push({ key, items: [] });
  const dayIndex = new Map(days.map((d, i) => [d.key, i]));
  for (const item of items) {
    const idx = dayIndex.get(dateKey(item.nextInteractionAt));
    if (idx !== undefined) days[idx].items.push(item);
  }

  const since = new Date(now.getTime() - 30 * DAY_MS).toISOString();
  const recent = events
    .filter((e) => e.clientId && scopedIds.has(e.clientId) && e.occurredAt >= since)
    .sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1))
    .slice(0, 20)
    .map((e) => ({ id: e.id, clientId: e.clientId!, tradeName: names.get(e.clientId!) ?? e.clientId!, occurredAt: e.occurredAt, actorName: e.actorName, title: e.title, description: e.description }));

  return { scope: publicScope(scope), view, offset, start, end, days, overdue: items.filter((i) => i.overdue), withoutSchedule, recent, owners: ownersWithin(users.filter((u) => u.departmentId === "cs"), scope) };
}

// ---------------------------------------------------------------------------
// Planos de sucesso
// ---------------------------------------------------------------------------

export interface PlanRow {
  plan: SuccessPlanWithTasks;
  tradeName: string;
  owner?: UserLite;
  done: number;
  total: number;
  overdueActions: number;
}

export interface PlansResult {
  scope: CsScope;
  status: SuccessPlan["status"] | "todos";
  rows: PlanRow[];
  counts: Record<SuccessPlan["status"], number>;
  users: UserLite[];
  /** Responsáveis de CS para o seletor de carteira (só os do limite quando o escopo é restrito). */
  owners: UserLite[];
  clients: { id: string; tradeName: string }[];
}

export async function listSuccessPlans(user: CurrentUser, params: SearchParams): Promise<PlansResult> {
  const scope = await resolveCsView(user, "cs.planos", one(params, "responsavel"));
  const statusParam = one(params, "status");
  const status: PlansResult["status"] = statusParam === "concluido" || statusParam === "cancelado" || statusParam === "todos" ? statusParam : "ativo";
  const [plans, clients, users] = await Promise.all([list<SuccessPlan>(COLLECTIONS.successPlans), list<Client>(COLLECTIONS.clients), listActiveUsers()]);
  const clientBy = new Map(clients.map((c) => [c.id, c]));
  const userBy = new Map(users.map((u) => [u.id, u]));
  const nowIso = new Date().toISOString();
  const scoped = plans.filter((p) => (!scope.allows || scope.allows(planOwners(p))) && (!scope.ownerId || p.ownerId === scope.ownerId));
  const counts: PlansResult["counts"] = { ativo: 0, concluido: 0, cancelado: 0 };
  for (const p of scoped) counts[p.status] += 1;
  const rows = scoped
    .filter((p) => status === "todos" || p.status === status)
    .map((p) => ({
      plan: p as PlanRow["plan"],
      tradeName: clientBy.get(p.clientId)?.tradeName ?? p.clientId,
      owner: userBy.get(p.ownerId),
      done: p.actions.filter((a) => a.done).length,
      total: p.actions.length,
      overdueActions: p.actions.filter((a) => !a.done && a.dueAt < nowIso).length,
    }))
    .sort((a, b) => (a.plan.createdAt < b.plan.createdAt ? 1 : -1));
  return {
    scope: publicScope(scope),
    status,
    rows,
    counts,
    users,
    owners: ownersWithin(users.filter((u) => u.departmentId === "cs"), scope),
    clients: clients
      .filter((c) => c.status !== "cancelado" && (isPortfolioClient(c) || c.status === "em_implantacao"))
      // Escopo restrito: só clientes cujo responsável de CS está no limite (o plano gravado é conferido na action).
      .filter((c) => !scope.allows || scope.allows([c.ownerCsId]))
      .map((c) => ({ id: c.id, tradeName: c.tradeName }))
      .sort((a, b) => a.tradeName.localeCompare(b.tradeName, "pt-BR")),
  };
}

/**
 * Plano por id (?plano=). Com `user`, confere a tela Planos e o escopo (responsável do plano ou das ações) antes de
 * devolver: fora do escopo = null (o drawer não abre).
 */
export async function getSuccessPlan(id: string, user?: CurrentUser): Promise<SuccessPlanWithTasks | null> {
  if (user && !can(user, "cs.planos.ver")) return null;
  const plan = await getById<SuccessPlan>(COLLECTIONS.successPlans, id);
  if (!plan || !user) return plan;
  const limit = await resolveDataScope(user, "cs.planos");
  if (isUnrestricted(limit)) return plan;
  return (await loadOwnerFilter(limit))(planOwners(plan)) ? plan : null;
}

// ---------------------------------------------------------------------------
// Renovações
// ---------------------------------------------------------------------------

export interface RenewalRow {
  id: string;
  clientId: string;
  tradeName: string;
  contractId: string;
  contractNumber: string;
  mrr: number;
  dueDate: string;
  daysLeft: number;
  healthLevel?: HealthLevel;
  healthScore?: number;
  owner?: UserLite;
  status: Renewal["status"];
  notes?: string;
  result?: string;
  windowOpen: boolean;
  /** Vence em até 60 dias (inclui as já vencidas). */
  dueIn60: boolean;
  updatedAt: string;
}

export interface UnscheduledRenewal {
  contractId: string;
  contractNumber: string;
  clientId: string;
  tradeName: string;
  mrr: number;
  endDate: string;
  daysLeft: number;
  healthLevel?: HealthLevel;
}

export interface RenewalsResult {
  open: RenewalRow[];
  closed: RenewalRow[];
  unscheduled: UnscheduledRenewal[];
  /** Responsável filtrado (?responsavel=), com o nome para o aviso da tela. */
  owner?: { id: string; name: string };
  totals: {
    openCount: number;
    openMrr: number;
    in60: number;
    in60Mrr: number;
    negotiating: number;
    negotiatingMrr: number;
    renewedMrr90: number;
    renewedCount90: number;
    lostMrr90: number;
    lostCount90: number;
  };
}

/**
 * Renovações abertas/encerradas e contratos vencendo sem renovação. Com `user`, aplica o escopo de Renovações
 * (responsável da renovação; nas linhas vindas de contratos, o responsável de CS do cliente). Padrão "empresa".
 * `ownerId` (?responsavel= vindo da Carteira) recorta ainda mais, dentro do escopo: renovações do responsável e
 * contratos dos clientes dele.
 */
export async function listRenewals(user?: CurrentUser, options: { ownerId?: string } = {}): Promise<RenewalsResult> {
  const [allRenewals, contracts, clients, users, limit] = await Promise.all([
    list<Renewal>(COLLECTIONS.renewals),
    list<Contract>(COLLECTIONS.contracts),
    list<Client>(COLLECTIONS.clients),
    listActiveUsers(),
    user ? resolveDataScope(user, "cs.renovacoes") : Promise.resolve(null),
  ]);
  const departmentOf = new Map(users.map((u) => [u.id, u.departmentId as string]));
  const allows = limit && !isUnrestricted(limit) ? ownerFilter(limit, (id) => departmentOf.get(id)) : null;
  const ownerId = options.ownerId && options.ownerId !== "todos" ? options.ownerId : undefined;
  const renewals = (allows ? allRenewals.filter((r) => allows([r.ownerId])) : allRenewals).filter((r) => !ownerId || r.ownerId === ownerId);
  const now = new Date();
  const nowIso = now.toISOString();
  const contractBy = new Map(contracts.map((c) => [c.id, c]));
  const clientBy = new Map(clients.map((c) => [c.id, c]));
  const userBy = new Map(users.map((u) => [u.id, u]));
  const daysLeft = (iso: string) => Math.ceil((new Date(iso).getTime() - now.getTime()) / DAY_MS);
  const in60 = new Date(now.getTime() + 60 * DAY_MS).toISOString();

  const rows: RenewalRow[] = renewals.map((r) => {
    const contract = contractBy.get(r.contractId);
    const client = clientBy.get(r.clientId);
    return {
      id: r.id,
      clientId: r.clientId,
      tradeName: client?.tradeName ?? r.clientId,
      contractId: r.contractId,
      contractNumber: contract?.number ?? r.contractId,
      mrr: contract?.monthlyTotal ?? 0,
      dueDate: r.dueDate,
      daysLeft: daysLeft(r.dueDate),
      healthLevel: client?.healthLevel ?? r.risk,
      healthScore: client?.healthScore,
      owner: userBy.get(r.ownerId),
      status: r.status,
      notes: r.notes,
      result: r.result,
      windowOpen: r.windowOpensAt <= nowIso,
      dueIn60: r.dueDate <= in60,
      updatedAt: r.updatedAt,
    };
  });
  const open = rows.filter((r) => OPEN_RENEWAL.has(r.status)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const since90 = new Date(now.getTime() - 90 * DAY_MS).toISOString();
  const closed = rows.filter((r) => !OPEN_RENEWAL.has(r.status) && r.updatedAt >= since90).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));

  const openContracts = new Set(allRenewals.filter((r) => OPEN_RENEWAL.has(r.status)).map((r) => r.contractId));
  const horizon = new Date(now.getTime() + RENEWAL_LOOKAHEAD_DAYS * DAY_MS).toISOString();
  const unscheduled: UnscheduledRenewal[] = contracts
    .filter((c) => c.status === "liberado" && c.endDate && c.endDate <= horizon && !openContracts.has(c.id))
    .filter((c) => !allows || allows([clientBy.get(c.clientId)?.ownerCsId]))
    .filter((c) => !ownerId || clientBy.get(c.clientId)?.ownerCsId === ownerId)
    .filter((c) => !allRenewals.some((r) => r.contractId === c.id && r.dueDate.slice(0, 10) === c.endDate!.slice(0, 10)))
    .map((c) => {
      const client = clientBy.get(c.clientId);
      return { contractId: c.id, contractNumber: c.number, clientId: c.clientId, tradeName: client?.tradeName ?? c.clientId, mrr: c.monthlyTotal, endDate: c.endDate!, daysLeft: daysLeft(c.endDate!), healthLevel: client?.healthLevel };
    })
    .sort((a, b) => a.endDate.localeCompare(b.endDate));

  const sumMrr = (rows: RenewalRow[]) => rows.reduce((s, r) => s + r.mrr, 0);
  const due60 = open.filter((r) => r.dueIn60);
  const negotiating = open.filter((r) => r.status === "em_negociacao");
  const renewed = closed.filter((r) => r.status === "renovado");
  const lost = closed.filter((r) => r.status === "perdido");
  return {
    open,
    closed,
    unscheduled,
    owner: ownerId ? { id: ownerId, name: userBy.get(ownerId)?.name ?? "o responsável selecionado" } : undefined,
    totals: {
      openCount: open.length,
      openMrr: sumMrr(open),
      in60: due60.length,
      in60Mrr: sumMrr(due60),
      negotiating: negotiating.length,
      negotiatingMrr: sumMrr(negotiating),
      renewedMrr90: sumMrr(renewed),
      renewedCount90: renewed.length,
      lostMrr90: sumMrr(lost),
      lostCount90: lost.length,
    },
  };
}

// ---------------------------------------------------------------------------
// Riscos
// ---------------------------------------------------------------------------

export interface RiskRow extends PortfolioRow {
  activePlanObjective?: string;
}

export interface RisksResult extends Paged<RiskRow> {
  scope: CsScope;
  /** Busca e recortes dos cartões (?sem_plano=1, ?vencido=1): mudam a lista, não os indicadores. */
  filters: { q?: string; withoutPlan?: boolean; overdue?: boolean };
  /** Da carteira selecionada (só clientes em risco ou atenção), sem a busca nem os recortes. */
  totals: { risk: number; attention: number; mrrRisk: number; mrrAttention: number; withoutPlan: number; overdueAmount: number; overdueClients: number };
  /** Clientes que passam na busca, por grupo (`rows` traz só os da página). */
  found: { risk: number; attention: number };
  owners: UserLite[];
}

export async function listRisks(user: CurrentUser, params: SearchParams): Promise<RisksResult> {
  const now = new Date();
  const [scope, base] = await Promise.all([resolveCsView(user, "cs.riscos", one(params, "responsavel")), loadBase()]);
  const rows: RiskRow[] = buildRows(base, scope, now)
    .filter((r) => r.healthLevel === "risco" || r.healthLevel === "atencao")
    .map((r) => ({ ...r, activePlanObjective: r.activePlanId ? (base.plans.get(r.clientId) ?? []).find((p) => p.id === r.activePlanId)?.objective : undefined }))
    .sort((a, b) => (a.healthLevel === b.healthLevel ? (a.healthScore ?? 0) - (b.healthScore ?? 0) || b.mrr - a.mrr : a.healthLevel === "risco" ? -1 : 1));
  const risk = rows.filter((r) => r.healthLevel === "risco");
  const attention = rows.filter((r) => r.healthLevel === "atencao");
  const q = one(params, "q")?.trim() || undefined;
  const withoutPlan = one(params, "sem_plano") === "1";
  const overdue = one(params, "vencido") === "1";
  const found = rows.filter((r) => matchesName(r, q) && (!withoutPlan || !r.activePlanId) && (!overdue || r.overdueAmount > 0));
  const foundRisk = found.filter((r) => r.healthLevel === "risco").length;
  return {
    scope: publicScope(scope),
    filters: { q, withoutPlan: withoutPlan || undefined, overdue: overdue || undefined },
    ...pageOf(found, one(params, "pagina"), PAGE_SIZE),
    found: { risk: foundRisk, attention: found.length - foundRisk },
    totals: {
      risk: risk.length,
      attention: attention.length,
      mrrRisk: risk.reduce((s, r) => s + r.mrr, 0),
      mrrAttention: attention.reduce((s, r) => s + r.mrr, 0),
      withoutPlan: rows.filter((r) => !r.activePlanId).length,
      overdueAmount: rows.reduce((s, r) => s + r.overdueAmount, 0),
      overdueClients: rows.filter((r) => r.overdueAmount > 0).length,
    },
    owners: ownersWithin(
      Array.from(base.users.values()).filter((u) => u.departmentId === "cs"),
      scope,
    ).sort(byName),
  };
}

// ---------------------------------------------------------------------------
// Upsell
// ---------------------------------------------------------------------------

export type UpsellCell = "contratado" | "em_implantacao" | "oportunidade" | "disponivel";

/** Recortes da lista de oportunidades do CS abertos pelos cartões (?situacao=): as em negociação ou as ganhas. */
export const UPSELL_SITUATIONS = ["abertas", "ganhas"] as const;
export type UpsellSituation = (typeof UPSELL_SITUATIONS)[number];

interface UpsellRow {
  clientId: string;
  tradeName: string;
  healthLevel?: HealthLevel;
  healthScore?: number;
  cells: Record<string, UpsellCell>;
}

/** `total` conta os clientes que passam na busca; `rows` traz só os da página. */
export interface UpsellMatrix extends Paged<UpsellRow> {
  scope: CsScope;
  /** `situation` recorta só a lista de oportunidades (os indicadores contam a lista inteira). */
  filters: { q?: string; productId?: string; situation?: UpsellSituation };
  /** Catálogo ativo, para o filtro de produto. */
  catalog: { id: string; name: string }[];
  /** Clientes da carteira selecionada, sem a busca. */
  clients: number;
  /** Colunas da matriz: o catálogo inteiro ou só o produto do filtro. */
  products: { id: string; name: string; monthlyPrice: number; setupPrice: number; missingPrice: boolean }[];
  opportunities: {
    id: string;
    title: string;
    clientId: string;
    tradeName: string;
    kind: Opportunity["kind"];
    stage: Opportunity["stage"];
    monthlyTotal: number;
    setupTotal: number;
    owner?: UserLite;
    origin?: UserLite;
    createdAt: string;
    wonAt?: string;
  }[];
  totals: { open: number; openMrr: number; won: number; wonMrr: number; available: number };
  owners: UserLite[];
}

export async function getUpsellMatrix(user: CurrentUser, params: SearchParams): Promise<UpsellMatrix> {
  const now = new Date();
  const [scope, base] = await Promise.all([resolveCsView(user, "cs.upsell", one(params, "responsavel")), loadBase()]);
  const rows = buildRows(base, scope, now).sort((a, b) => a.tradeName.localeCompare(b.tradeName, "pt-BR"));
  const cellsOf = (clientId: string, products: Product[]) => {
    const owned = base.products.get(clientId) ?? [];
    const opps = (base.opportunities.get(clientId) ?? []).filter((o) => OPEN_OPPORTUNITY.has(o.stage));
    const cells: Record<string, UpsellCell> = {};
    for (const p of products) {
      const cp = owned.find((x) => x.productId === p.id && x.status !== "cancelado");
      if (cp) cells[p.id] = cp.status === "em_implantacao" ? "em_implantacao" : "contratado";
      else cells[p.id] = opps.some((o) => o.products.some((x) => x.productId === p.id)) ? "oportunidade" : "disponivel";
    }
    return cells;
  };
  // O indicador conta a carteira e o catálogo inteiros; busca, produto e página só mudam o que aparece na matriz.
  const available = rows.reduce((sum, r) => sum + Object.values(cellsOf(r.clientId, base.catalog)).filter((c) => c === "disponivel").length, 0);
  const q = one(params, "q")?.trim() || undefined;
  const product = base.catalog.find((p) => p.id === one(params, "produto"));
  const columns = product ? [product] : base.catalog;
  const paged = pageOf(rows.filter((r) => matchesName(r, q)), one(params, "pagina"), PAGE_SIZE);

  const names = new Map(base.clients.map((c) => [c.id, c.tradeName]));
  const csOpps = csExpansionOpportunities(base, rows, scope).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const open = csOpps.filter((o) => OPEN_OPPORTUNITY.has(o.stage));
  const won = csOpps.filter((o) => o.stage === "ganho");
  const situationParam = one(params, "situacao");
  const situation = UPSELL_SITUATIONS.find((s) => s === situationParam);
  const listed = situation === "abertas" ? open : situation === "ganhas" ? won : csOpps;
  return {
    scope: publicScope(scope),
    filters: { q, productId: product?.id, ...(situation ? { situation } : {}) },
    catalog: base.catalog.map((p) => ({ id: p.id, name: p.name })),
    clients: rows.length,
    ...paged,
    rows: paged.rows.map((r) => ({ clientId: r.clientId, tradeName: r.tradeName, healthLevel: r.healthLevel, healthScore: r.healthScore, cells: cellsOf(r.clientId, columns) })),
    products: columns.map((p) => ({ id: p.id, name: p.name, monthlyPrice: p.monthlyPrice, setupPrice: p.setupPrice, missingPrice: isMissingPrice(p) })),
    opportunities: listed.map((o) => ({
      id: o.id,
      title: o.title,
      clientId: o.clientId,
      tradeName: names.get(o.clientId) ?? o.clientId,
      kind: o.kind,
      stage: o.stage,
      monthlyTotal: o.monthlyTotal,
      setupTotal: o.setupTotal,
      owner: base.users.get(o.ownerId),
      origin: o.originUserId ? base.users.get(o.originUserId) : undefined,
      createdAt: o.createdAt,
      wonAt: o.wonAt,
    })),
    totals: { open: open.length, openMrr: open.reduce((s, o) => s + o.monthlyTotal, 0), won: won.length, wonMrr: won.reduce((s, o) => s + o.monthlyTotal, 0), available },
    owners: ownersWithin(
      Array.from(base.users.values()).filter((u) => u.departmentId === "cs"),
      scope,
    ).sort(byName),
  };
}

// ---------------------------------------------------------------------------
// Churn
// ---------------------------------------------------------------------------

export interface ChurnMonth {
  month: string;
  /** Clientes cancelados no mês / ativos no início do mês (fração). */
  rate: number | null;
  cancelledClients: number;
  activeAtStart: number;
  /** Receita perdida (mensalidades dos produtos cancelados), cancelamentos totais e parciais. */
  lostMrr: number;
  /** Registros de cancelamento no mês (totais + parciais). */
  records: number;
  /** Registros que foram o cancelamento total do cliente. */
  fullRecords: number;
}

/** Churn do mês anterior até o mesmo dia de hoje (comparação proporcional do mês em andamento). */
export interface ChurnSlice {
  month: string;
  /** Último dia (AAAA-MM-DD) do trecho; o mês inteiro quando `full`. */
  endKey: string;
  full: boolean;
  rate: number | null;
  cancelledClients: number;
  activeAtStart: number;
}

export type ChurnRecordRow = { id: string; clientId: string; tradeName: string; date: string; lostMrr: number; reasonCategory: ChurnRecord["reasonCategory"]; reason: string; products: string[]; responsible?: UserLite; full: boolean };

export interface ChurnMetrics {
  months: ChurnMonth[];
  target: number;
  current: ChurnMonth;
  previous: ChurnMonth | null;
  /** Mês anterior até o mesmo dia de hoje: a base da variação do mês corrente (regra "comparar só o comparável"). */
  previousSlice: ChurnSlice | null;
  status: "atingida" | "atencao" | "critico";
  byReason: { key: ChurnRecord["reasonCategory"]; count: number; lostMrr: number }[];
  byProduct: { productId: string; name: string; count: number }[];
  byOrigin: { key: string; name: string; count: number; lostMrr: number }[];
  /** Os 30 cancelamentos mais recentes (lista padrão da tela). */
  records: ChurnRecordRow[];
  /** Todos os cancelamentos dos 8 meses do painel, mais recentes primeiro (listas abertas pelos cartões). */
  windowRecords: ChurnRecordRow[];
  totals: { lostMrr8m: number; cancelled8m: number; records8m: number };
}

/** Início do mês AAAA-MM à meia-noite de São Paulo (UTC-3), em ISO. */
const monthStartIso = (ym: string) => `${ym}-01T03:00:00.000Z`;

function lastMonths(count: number, today: string): string[] {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

/**
 * Painel de churn. Com `user`, aplica o escopo de Churn (A7): registros do responsável ou de clientes do escopo, e a
 * taxa calculada sobre os clientes do escopo. Padrão "empresa" (a base inteira, como antes).
 */
export async function getChurnMetrics(user?: CurrentUser): Promise<ChurnMetrics> {
  const [allRecords, allClients, products, sources, users, metas, allows] = await Promise.all([
    list<ChurnRecord>(COLLECTIONS.churnRecords),
    list<Client>(COLLECTIONS.clients),
    list<Product>(COLLECTIONS.products),
    list<LeadSource>(COLLECTIONS.leadSources),
    listActiveUsers(),
    getReferenceGoals(),
    churnScopeFilter(user),
  ]);
  const clients = allows ? allClients.filter((c) => allows([c.ownerCsId])) : allClients;
  const ownerOf = new Map(allClients.map((c) => [c.id, c.ownerCsId]));
  const records = allows ? allRecords.filter((r) => allows([r.responsibleId, ownerOf.get(r.clientId)])) : allRecords;
  const clientBy = new Map(clients.map((c) => [c.id, c]));
  const productName = new Map(products.map((p) => [p.id, p.name]));
  const sourceName = new Map(sources.map((s) => [s.key, s.name]));
  const userBy = new Map(users.map((u) => [u.id, u]));
  const target = typeof metas.churnMax === "number" ? metas.churnMax : 0.03;

  // Data do cancelamento total: registro mais recente dos clientes cancelados.
  const cancelDate = new Map<string, string>();
  for (const r of records) {
    const client = clientBy.get(r.clientId);
    if (client?.status !== "cancelado") continue;
    if (!cancelDate.has(r.clientId) || r.date > cancelDate.get(r.clientId)!) cancelDate.set(r.clientId, r.date);
  }
  const fullRecord = (r: ChurnRecord) => cancelDate.get(r.clientId) === r.date;

  const today = dateKey(new Date());
  const months = lastMonths(8, today).map((ym): ChurnMonth => {
    const start = monthStartIso(ym);
    const activeAtStart = clients.filter((c) => c.activatedAt && c.activatedAt < start && !(cancelDate.has(c.id) && cancelDate.get(c.id)! < start)).length;
    const inMonth = records.filter((r) => dateKey(r.date).slice(0, 7) === ym);
    const cancelledClients = new Set(inMonth.filter(fullRecord).map((r) => r.clientId)).size;
    return {
      month: ym,
      rate: activeAtStart > 0 ? cancelledClients / activeAtStart : null,
      cancelledClients,
      activeAtStart,
      lostMrr: inMonth.reduce((s, r) => s + r.lostMrr, 0),
      records: inMonth.length,
      fullRecords: inMonth.filter(fullRecord).length,
    };
  });
  const current = months[months.length - 1];
  const previous = months[months.length - 2] ?? null;
  // O mês corrente está em andamento: a variação compara com o mês anterior até o mesmo dia (1 a 15/nov no dia 15).
  let previousSlice: ChurnSlice | null = null;
  if (previous) {
    const [py, pm] = previous.month.split("-").map(Number);
    const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    const endDay = Math.min(Number(today.slice(8, 10)), lastDay);
    const endKey = `${previous.month}-${String(endDay).padStart(2, "0")}`;
    const inSlice = records.filter((r) => {
      const key = dateKey(r.date);
      return key.slice(0, 7) === previous.month && key <= endKey;
    });
    const cancelledClients = new Set(inSlice.filter(fullRecord).map((r) => r.clientId)).size;
    previousSlice = { month: previous.month, endKey, full: endDay === lastDay, rate: previous.activeAtStart > 0 ? cancelledClients / previous.activeAtStart : null, cancelledClients, activeAtStart: previous.activeAtStart };
  }
  const rate = current.rate ?? 0;
  const status: ChurnMetrics["status"] = rate <= target ? "atingida" : rate <= target * 1.15 ? "atencao" : "critico";

  const since = monthStartIso(months[0].month);
  const window = records.filter((r) => r.date >= since);
  const reasonMap = new Map<ChurnRecord["reasonCategory"], { count: number; lostMrr: number }>();
  const productMap = new Map<string, number>();
  const originMap = new Map<string, { count: number; lostMrr: number }>();
  for (const r of window) {
    const reason = reasonMap.get(r.reasonCategory) ?? { count: 0, lostMrr: 0 };
    reason.count += 1;
    reason.lostMrr += r.lostMrr;
    reasonMap.set(r.reasonCategory, reason);
    for (const p of r.productIds) productMap.set(p, (productMap.get(p) ?? 0) + 1);
    const originKey = clientBy.get(r.clientId)?.origin ?? r.origin ?? "sem_origem";
    const origin = originMap.get(originKey) ?? { count: 0, lostMrr: 0 };
    origin.count += 1;
    origin.lostMrr += r.lostMrr;
    originMap.set(originKey, origin);
  }

  const toRow = (r: ChurnRecord): ChurnRecordRow => ({
    id: r.id,
    clientId: r.clientId,
    tradeName: clientBy.get(r.clientId)?.tradeName ?? r.clientId,
    date: r.date,
    lostMrr: r.lostMrr,
    reasonCategory: r.reasonCategory,
    reason: r.reason,
    products: r.productIds.map((p) => productName.get(p) ?? p),
    responsible: userBy.get(r.responsibleId),
    full: fullRecord(r),
  });
  const newestFirst = (a: ChurnRecord, b: ChurnRecord) => (a.date < b.date ? 1 : -1);

  return {
    months,
    target,
    current,
    previous,
    previousSlice,
    status,
    byReason: Array.from(reasonMap.entries())
      .map(([key, v]) => ({ key, ...v }))
      .sort((a, b) => b.count - a.count),
    byProduct: Array.from(productMap.entries())
      .map(([productId, count]) => ({ productId, name: productName.get(productId) ?? productId, count }))
      .sort((a, b) => b.count - a.count),
    byOrigin: Array.from(originMap.entries())
      .map(([key, v]) => ({ key, name: key === "sem_origem" ? "Sem origem" : sourceName.get(key) ?? key, ...v }))
      .sort((a, b) => b.count - a.count),
    records: [...records].sort(newestFirst).slice(0, 30).map(toRow),
    windowRecords: [...window].sort(newestFirst).map(toRow),
    totals: { lostMrr8m: window.reduce((s, r) => s + r.lostMrr, 0), cancelled8m: months.reduce((s, m) => s + m.cancelledClients, 0), records8m: window.length },
  };
}

/** Filtro de donos do escopo de Churn (null = sem recorte). Dono do cliente = responsável de CS do cliente. */
async function churnScopeFilter(user?: CurrentUser): Promise<((owners: readonly (string | undefined | null)[]) => boolean) | null> {
  if (!user) return null;
  const limit = await resolveDataScope(user, "cs.churn");
  return isUnrestricted(limit) ? null : loadOwnerFilter(limit);
}

export interface ChurnFormClient {
  id: string;
  tradeName: string;
  ownerCsId?: string;
  products: { id: string; name: string; monthlyValue: number; status: ClientProduct["status"] }[];
}

/** Clientes com produtos vigentes (para o diálogo de cancelamento). Com `user`, só os clientes do escopo de Churn. */
export async function getChurnFormOptions(user?: CurrentUser): Promise<{ clients: ChurnFormClient[]; users: UserLite[] }> {
  const [allClients, products, users, allows] = await Promise.all([list<Client>(COLLECTIONS.clients), list<ClientProduct>(COLLECTIONS.clientProducts), listActiveUsers(), churnScopeFilter(user)]);
  const clients = allows ? allClients.filter((c) => allows([c.ownerCsId])) : allClients;
  const byClient = groupBy(products.filter((p) => p.status !== "cancelado"));
  return {
    clients: clients
      .filter((c) => c.status !== "cancelado" && (byClient.get(c.id)?.length ?? 0) > 0)
      .map((c) => ({
        id: c.id,
        tradeName: c.tradeName,
        ownerCsId: c.ownerCsId,
        products: (byClient.get(c.id) ?? []).map((p) => ({ id: p.id, name: p.productName, monthlyValue: p.monthlyValue, status: p.status })),
      }))
      .sort((a, b) => a.tradeName.localeCompare(b.tradeName, "pt-BR")),
    users,
  };
}

// ---------------------------------------------------------------------------
// Ficha 360º (aba CS)
// ---------------------------------------------------------------------------

export interface ClientCs {
  account: CsAccount | null;
  health: HealthScore | null;
  explanation: string[];
  plans: SuccessPlanWithTasks[];
  renewals: Renewal[];
  checkpoints: TimelineEvent[];
  activation: ActivationCheck;
  users: Record<string, UserLite>;
}

/**
 * Dados da aba CS da ficha 360º. Com `user`, aplica a tela dona (Carteira de CS) e o escopo dela (A29): sem a tela
 * ou fora do escopo = null (o painel não aparece). Sem `user`, sem recorte (compatível).
 */
export async function getClientCs(clientId: string, user?: CurrentUser): Promise<ClientCs | null> {
  if (user && !can(user, "cs.carteira.ver")) return null;
  const client = await getById<Client>(COLLECTIONS.clients, clientId);
  if (!client) return null;
  const byClient = { where: [["clientId", "==", clientId]] as [string, "==", unknown][] };
  const [accounts, lastScores, plans, renewals, timeline, activation] = await Promise.all([
    list<CsAccount>(COLLECTIONS.csAccounts, byClient),
    listLatest<HealthScore>(COLLECTIONS.healthScores, "clientId", [clientId], "computedAt"),
    list<SuccessPlan>(COLLECTIONS.successPlans, byClient),
    list<Renewal>(COLLECTIONS.renewals, byClient),
    list<TimelineEvent>(COLLECTIONS.timelineEvents, byClient),
    checkActivation(clientId),
  ]);
  const health = lastScores.get(clientId)?.[0] ?? null;
  const account = accounts.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0] ?? null;
  if (user) {
    const limit = await resolveDataScope(user, "cs.carteira");
    if (!isUnrestricted(limit) && !(await loadOwnerFilter(limit))(clientOwners(client, account))) return null;
  }
  const userIds = [account?.ownerId, ...plans.flatMap((p) => [p.ownerId, ...p.actions.map((a) => a.responsibleId)]), ...renewals.map((r) => r.ownerId)].filter((id): id is string => Boolean(id));
  const userMap = await getManyByIds<User>(COLLECTIONS.users, userIds);
  const users: Record<string, UserLite> = {};
  for (const [id, u] of userMap) users[id] = toLite(u);
  return {
    account,
    health,
    explanation: health ? explainHealth(health) : [],
    plans: plans.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)) as ClientCs["plans"],
    renewals: renewals.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    checkpoints: timeline.filter((t) => t.type === "customer.checkpoint.completed").sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1)),
    activation,
    users,
  };
}
