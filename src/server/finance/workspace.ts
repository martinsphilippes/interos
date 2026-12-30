import "server-only";
/**
 * Leituras da tela de Contratos (tabela + painel lateral, padrão 02 das referências): KPIs com variação
 * sobre o fim do mês anterior, linhas da gestão de contratos, fluxo financeiro dos contratos listados e o
 * painel do contrato selecionado (assinatura, comunicação, histórico e linha do tempo a partir dos eventos).
 */
import { getById, getManyByIds, list } from "@/server/db";
import { buildContractSummary, redactContractSummary, type ContractSummaryData } from "@/components/finance/contract-summary";
import { dateKey } from "@/lib/format";
import { isBillingBeforeSignature, isSignatureLate, isSignedOutside } from "@/domain/contract-billing-early";
import { isPriorContract } from "@/domain/contract-term";
import { COLLECTIONS, type Billing, type Client, type Communication, type Contact, type Contract, type ContractSignerEntry, type DomainEvent, type Opportunity, type User } from "@/domain/types";
import { communicationStatusLabel } from "@/server/integrations/communications";
import { getIntegrationFlags } from "@/server/integrations/status";
import type { IntegrationFlags } from "@/server/integrations/types";
import { telHref, whatsappHref } from "@/components/clients/contact-links";
import { addDaysKey } from "@/domain/readjustment";
import { allSigned, isContractExpired, listBillingsSwept, RECEIVABLE_SOON_DAYS, splitReceivable, todayKey } from "./billing";
import { filterBillingsByContracts, filterContractsByScope, isCompanyScope, ownersPredicate } from "./access";
import { listContracts, type ContractFilters, type FinanceReadOptions } from "./queries";
import { maskMoneyText } from "./redact";
import { CONTRACT_QUEUE_GROUPS } from "./schemas";

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export type BillingState = "pago" | "em_aberto" | "vencido" | "sem_cobranca";

export interface WorkspaceRow {
  id: string;
  number: string;
  version: number;
  status: Contract["status"];
  clientId: string;
  clientName: string;
  productName: string;
  extraProducts: number;
  /** Mensalidade; sem recorrência, o valor único (adesão + hardware). */
  amount: number;
  amountKind: "mensal" | "unico";
  /** Próximo vencimento em aberto/vencido; sem cobrança, o 1º vencimento previsto. */
  nextDueDate?: string;
  billingDay: number;
  signersSigned: number;
  signersTotal: number;
  documentGenerated: boolean;
  billingState: BillingState;
  pendingReason?: string;
  ownerName?: string;
  whatsappUrl: string | null;
  telUrl: string | null;
  /** Vigência terminada sem renovação (estado derivado, D24b). */
  expired: boolean;
  /** Assinado fora do INTEROS, antes dele (`origin` "anterior"). */
  prior?: boolean;
  /** Cobrança liberada antes da assinatura, ainda pendente: o prazo para assinar (AAAA-MM-DD) e se já venceu. */
  early?: { signBy: string; late: boolean };
  /** Assinado fora do INTEROS com o arquivo anexado. */
  signedOutside?: boolean;
}

export interface KpiValue {
  value: number;
  /** Valor no fim do mês anterior (null quando não há base para comparar). */
  previous: number | null;
}

export interface WorkspaceKpis {
  mrr: KpiValue;
  /** "Vence até": em aberto e vencendo em até 30 dias, sem as vencidas, que têm cartão próprio (`until`: o último dia). */
  receivableSoon: KpiValue & { until: string; count: number };
  /** "Programado": em aberto e vencendo depois de 30 dias (as mensalidades já geradas para os próximos meses). */
  receivableLater: KpiValue & { count: number };
  overdue: KpiValue & { count: number };
  activeContracts: KpiValue;
  awaitingSignature: KpiValue;
  /** Data (AAAA-MM-DD) dos valores de comparação: o último dia do mês anterior. */
  previousDate: string;
}

export interface FinanceFlow {
  received: number;
  open: number;
  overdue: number;
  total: number;
  billings: number;
}

export interface PanelInteraction {
  id: string;
  channel: Communication["channel"];
  direction: Communication["direction"];
  body?: string;
  at: string;
  statusLabel: string;
  manual: boolean;
  userName?: string;
  durationSeconds?: number;
}

export interface Milestone {
  key: "criado" | "enviado" | "visualizado" | "assinado" | "cobranca" | "pagamento";
  label: string;
  done: boolean;
  at?: string;
  by?: string;
  /** Complemento exibido quando o marco foi cumprido. */
  detail?: string;
  /** Explicação exibida enquanto o marco está pendente. */
  pendingHint?: string;
}

export interface ContractPanel {
  id: string;
  number: string;
  version: number;
  status: Contract["status"];
  clientId: string;
  clientName: string;
  clientLegalName: string;
  amount: number;
  amountKind: "mensal" | "unico";
  setupTotal: number;
  hardwareTotal: number;
  nextDueDate?: string;
  billingDay: number;
  signers: ContractSignerEntry[];
  signatureProvider?: string;
  documentId?: string;
  documentHash?: string;
  documentGenerated: boolean;
  /** Itens/condições/signatários ainda podem mudar (gera ou regera o documento). */
  editable: boolean;
  itemsCount: number;
  phone?: string;
  whatsappUrl: string | null;
  telUrl: string | null;
  lastWhatsapp?: PanelInteraction;
  lastCall?: PanelInteraction;
  interactions: PanelInteraction[];
  milestones: Milestone[];
  pendingReason?: string;
  /** Vigência terminada sem renovação (estado derivado). */
  expired: boolean;
  endDate?: string;
  /** Assinado fora do INTEROS, antes dele: números do contrato no sistema antigo. */
  prior?: { legacyNumbers?: string[] };
  /** Cobrança antes da assinatura e contrato assinado fora: como na linha da lista. */
  early?: WorkspaceRow["early"];
  signedOutside?: boolean;
  /** Resumo do contratado (D7). */
  summary: ContractSummaryData;
  /** Valores ocultos (A13): valor/adesão/hardware zerados e o resumo marcado. */
  valuesHidden?: boolean;
}

export interface ContractsWorkspace {
  rows: WorkspaceRow[];
  total: number;
  facets: { clients: { value: string; label: string }[]; owners: { value: string; label: string }[] };
  kpis: WorkspaceKpis;
  flow: FinanceFlow;
  selected: ContractPanel | null;
  integrations: IntegrationFlags;
  /** Vendas ganhas sem contrato e clientes, para o diálogo "Novo contrato". */
  newContract: { opportunities: { id: string; label: string }[]; clients: { value: string; label: string }[] };
  /** Valores ocultos (A13): KPIs de valor, fluxo e valores das linhas zerados. */
  valuesHidden?: boolean;
}

/**
 * Opções da tela Contratos: escopo e valores (FinanceReadOptions) e as seções do painel. Sem "Assinatura" o painel não
 * leva signatários; sem "Histórico" não leva os marcos do contrato.
 */
export interface WorkspaceOptions extends FinanceReadOptions {
  sections?: { signature?: boolean; history?: boolean };
}

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------

/** Último instante do mês anterior (ISO). */
function previousMonthEnd(): string {
  const [y, m] = todayKey().slice(0, 7).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 0, 23, 59, 59)).toISOString();
}

const netMonthly = (i: Contract["items"][number]) => i.monthlyValue * i.quantity * (1 - (i.discountPct ?? 0) / 100);

function mainProduct(contract: Contract): { name: string; extra: number } {
  if (contract.items.length === 0) return { name: "—", extra: 0 };
  const top = [...contract.items].sort((a, b) => netMonthly(b) - netMonthly(a) || b.setupValue - a.setupValue)[0];
  return { name: top.productName, extra: contract.items.length - 1 };
}

function earlyFlag(contract: Contract): Pick<WorkspaceRow, "early"> {
  if (!isBillingBeforeSignature(contract)) return {};
  return { early: { signBy: contract.billingBeforeSignature!.signBy, late: isSignatureLate(contract, todayKey()) } };
}

function billingState(billings: Billing[]): BillingState {
  const active = billings.filter((b) => b.status !== "cancelada");
  if (active.length === 0) return "sem_cobranca";
  if (active.some((b) => b.status === "vencida")) return "vencido";
  if (active.some((b) => b.status === "aberta")) return "em_aberto";
  return "pago";
}

function nextDue(contract: Contract, billings: Billing[]): string | undefined {
  const pending = billings.filter((b) => b.status === "aberta" || b.status === "vencida").sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return pending[0]?.dueDate ?? (billings.length === 0 ? contract.firstDueDate : undefined);
}

function contactPhone(client: Client | undefined, contacts: Contact[]): { whatsapp?: string; phone?: string } {
  const primary = contacts.find((c) => c.isPrimary) ?? contacts[0];
  return { whatsapp: primary?.whatsapp ?? primary?.phone ?? client?.whatsapp ?? client?.phone, phone: primary?.phone ?? primary?.whatsapp ?? client?.phone ?? client?.whatsapp };
}

// ---------------------------------------------------------------------------
// Consulta principal
// ---------------------------------------------------------------------------

export async function getContractsWorkspace(filters: ContractFilters, selectedId?: string, options: WorkspaceOptions = {}): Promise<ContractsWorkspace> {
  const [queue, allContracts, allBillings, sentEvents, contacts, allWon] = await Promise.all([
    listContracts(filters, { scope: options.scope }),
    list<Contract>(COLLECTIONS.contracts),
    listBillingsSwept(),
    list<DomainEvent>(COLLECTIONS.events, { where: [["type", "==", "contract.sent_for_signature"]] }),
    list<Contact>(COLLECTIONS.contacts, { where: [["isPrimary", "==", true]] }),
    list<Opportunity>(COLLECTIONS.opportunities, { where: [["stage", "==", "ganho"]] }),
  ]);
  // Escopo (A7): KPIs, fluxo e painel só com os contratos (e cobranças) visíveis; vendas ganhas pelo vendedor.
  const scope = options.scope;
  const restricted = Boolean(scope && !isCompanyScope(scope));
  const contracts = scope ? await filterContractsByScope(allContracts, scope) : allContracts;
  const billings = restricted ? filterBillingsByContracts(allBillings, new Set(contracts.map((c) => c.id))) : allBillings;
  const allows = scope ? await ownersPredicate(scope) : () => true;
  const wonOpps = allWon.filter((o) => allows([o.ownerId]));
  const hide = Boolean(options.hideValues);
  const byId = new Map(contracts.map((c) => [c.id, c]));
  const billingsByContract = new Map<string, Billing[]>();
  for (const b of billings) if (b.contractId) billingsByContract.set(b.contractId, [...(billingsByContract.get(b.contractId) ?? []), b]);
  const clientIds = Array.from(new Set(contracts.map((c) => c.clientId)));
  const clients = await getManyByIds<Client>(COLLECTIONS.clients, clientIds);
  const contactsByClient = new Map<string, Contact[]>();
  for (const c of contacts) contactsByClient.set(c.clientId, [...(contactsByClient.get(c.clientId) ?? []), c]);

  const rows: WorkspaceRow[] = queue.rows.map((r) => {
    const contract = byId.get(r.id)!;
    const cb = billingsByContract.get(r.id) ?? [];
    const product = mainProduct(contract);
    const phones = contactPhone(clients.get(r.clientId), contactsByClient.get(r.clientId) ?? []);
    const recurring = contract.monthlyTotal > 0 && contract.recurrence !== "unico";
    return {
      id: r.id,
      number: r.number,
      version: r.version,
      status: r.status,
      clientId: r.clientId,
      clientName: r.clientName,
      productName: product.name,
      extraProducts: product.extra,
      amount: hide ? 0 : recurring ? contract.monthlyTotal : contract.setupTotal + contract.hardwareTotal,
      amountKind: recurring ? "mensal" : "unico",
      nextDueDate: nextDue(contract, cb),
      billingDay: contract.billingDay,
      signersSigned: r.signersSigned,
      signersTotal: r.signersTotal,
      documentGenerated: Boolean(contract.signatureEnvelopeId),
      billingState: billingState(cb),
      pendingReason: r.pendingReason,
      ownerName: r.ownerName,
      whatsappUrl: whatsappHref(phones.whatsapp),
      telUrl: telHref(phones.phone),
      expired: r.expired,
      ...(isPriorContract(contract) ? { prior: true } : {}),
      ...earlyFlag(contract),
      ...(isSignedOutside(contract) ? { signedOutside: true } : {}),
    };
  });

  // Fluxo financeiro das cobranças dos contratos listados.
  const listed = new Set(rows.map((r) => r.id));
  const flowBillings = billings.filter((b) => listed.has(b.contractId ?? "") && b.status !== "cancelada");
  const received = flowBillings.filter((b) => b.status === "paga").reduce((s, b) => s + (b.paidAmount ?? b.amount), 0);
  const open = flowBillings.filter((b) => b.status === "aberta").reduce((s, b) => s + b.amount, 0);
  const overdueFlow = flowBillings.filter((b) => b.status === "vencida").reduce((s, b) => s + b.amount, 0);

  // Contrato fora do escopo pedido por ?contrato= não abre (byId só tem os visíveis).
  const selectedContract = selectedId ? byId.get(selectedId) : rows[0] ? byId.get(rows[0].id) : undefined;
  const withContract = new Set(allContracts.filter((c) => c.status !== "cancelado" && c.opportunityId).map((c) => c.opportunityId));
  const orphans = wonOpps.filter((o) => !withContract.has(o.id));
  const allClients = await list<Client>(COLLECTIONS.clients);
  const clientName = new Map(allClients.map((c) => [c.id, c.tradeName]));

  const kpis = computeKpis(contracts, billings, sentEvents);
  const panel = selectedContract ? await buildPanel(selectedContract, clients.get(selectedContract.clientId), billingsByContract.get(selectedContract.id) ?? []) : null;
  return {
    rows,
    total: queue.total,
    facets: queue.facets,
    kpis: hide ? redactKpis(kpis) : kpis,
    flow: hide ? { received: 0, open: 0, overdue: 0, total: 0, billings: flowBillings.length } : { received, open, overdue: overdueFlow, total: received + open + overdueFlow, billings: flowBillings.length },
    selected: panel ? shapePanel(panel, options) : null,
    ...(hide ? { valuesHidden: true } : {}),
    integrations: await getIntegrationFlags(),
    newContract: {
      opportunities: orphans
        .sort((a, b) => (b.wonAt ?? "").localeCompare(a.wonAt ?? ""))
        .map((o) => ({ id: o.id, label: `${clientName.get(o.clientId) ?? o.clientId} — ${o.title}` })),
      clients: allClients
        .filter((c) => c.status !== "lead" && c.status !== "cancelado")
        .map((c) => ({ value: c.id, label: c.tradeName }))
        .sort((a, b) => a.label.localeCompare(b.label, "pt-BR")),
    },
  };
}

/** KPIs sem valores (A13): quantias e variações zeradas; contagens ficam. */
function redactKpis(k: WorkspaceKpis): WorkspaceKpis {
  return {
    ...k,
    mrr: { value: 0, previous: null },
    receivableSoon: { value: 0, previous: null, until: k.receivableSoon.until, count: k.receivableSoon.count },
    receivableLater: { value: 0, previous: null, count: k.receivableLater.count },
    overdue: { value: 0, previous: null, count: k.overdue.count },
  };
}

/** Painel conforme as seções e os valores permitidos (o que não pode ser visto não sai do servidor). */
function shapePanel(panel: ContractPanel, options: WorkspaceOptions): ContractPanel {
  let out = panel;
  if (options.sections?.signature === false) out = { ...out, signers: [] };
  if (options.sections?.history === false) out = { ...out, milestones: [] };
  if (options.hideValues) {
    const mask = (i: PanelInteraction): PanelInteraction => ({ ...i, body: maskMoneyText(i.body) });
    out = {
      ...out,
      amount: 0,
      setupTotal: 0,
      hardwareTotal: 0,
      summary: redactContractSummary(out.summary),
      interactions: out.interactions.map(mask),
      lastWhatsapp: out.lastWhatsapp ? mask(out.lastWhatsapp) : undefined,
      lastCall: out.lastCall ? mask(out.lastCall) : undefined,
      milestones: out.milestones.map((m) => ({ ...m, detail: maskMoneyText(m.detail) })),
      valuesHidden: true,
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// KPIs com variação vs. fim do mês anterior
// ---------------------------------------------------------------------------

function computeKpis(contracts: Contract[], billings: Billing[], sentEvents: DomainEvent[]): WorkspaceKpis {
  const prevEnd = previousMonthEnd();
  const prevDay = dateKey(prevEnd);
  // MRR e contratos ativos: liberados com vigência em curso (vencidos sem renovação ficam de fora, D24b).
  const released = contracts.filter((c) => c.status === "liberado" && !isContractExpired(c));
  // Cancelado depois de liberado: a última atualização aproxima a data da saída.
  const activeAt = (c: Contract) => Boolean(c.releasedAt && c.releasedAt <= prevEnd) && !(c.status === "cancelado" && c.updatedAt <= prevEnd);
  const activePrev = contracts.filter(activeAt);

  const active = billings.filter((b) => b.status !== "cancelada");
  const unpaidAt = (b: Billing) => b.createdAt <= prevEnd && !(b.status === "paga" && b.paidAt && b.paidAt <= prevEnd);
  // "Vence até" e "Programado" só com as em aberto: as vencidas têm o próprio cartão (um número, uma coisa).
  const receivableNow = active.filter((b) => b.status === "aberta");
  const receivablePrev = active.filter((b) => unpaidAt(b) && dateKey(b.dueDate) >= prevDay);
  const overdueNow = active.filter((b) => b.status === "vencida");
  const overduePrev = active.filter((b) => unpaidAt(b) && dateKey(b.dueDate) < prevDay);

  const firstSent = new Map<string, string>();
  for (const e of sentEvents) if (e.entityId && (!firstSent.has(e.entityId) || e.occurredAt < firstSent.get(e.entityId)!)) firstSent.set(e.entityId, e.occurredAt);
  const awaitingNow = contracts.filter((c) => (CONTRACT_QUEUE_GROUPS.assinatura as readonly string[]).includes(c.status) || (c.status === "pendencia" && Boolean(c.signatureEnvelopeId) && !allSigned(c)));
  const awaitingPrev = contracts.filter((c) => {
    const sent = firstSent.get(c.id);
    return Boolean(sent && sent <= prevEnd) && !(c.signedAt && c.signedAt <= prevEnd) && !(c.releasedAt && c.releasedAt <= prevEnd) && !(c.status === "cancelado" && c.updatedAt <= prevEnd);
  });

  const sum = (items: Billing[]) => items.reduce((s, b) => s + b.amount, 0);
  // "A receber" separado pelo prazo (as faixas da Contas a Receber): hoje e, para a variação, no fim do mês anterior.
  const today = todayKey();
  const receivableNowSplit = splitReceivable(receivableNow, today);
  const receivablePrevSplit = splitReceivable(receivablePrev, prevDay);
  const hasHistory = contracts.some((c) => c.createdAt <= prevEnd) || billings.some((b) => b.createdAt <= prevEnd);
  const prev = (v: number) => (hasHistory ? v : null);
  return {
    mrr: { value: released.reduce((s, c) => s + c.monthlyTotal, 0), previous: prev(activePrev.reduce((s, c) => s + c.monthlyTotal, 0)) },
    receivableSoon: { value: receivableNowSplit.soon, previous: prev(receivablePrevSplit.soon), until: addDaysKey(today, RECEIVABLE_SOON_DAYS), count: receivableNowSplit.soonCount },
    receivableLater: { value: receivableNowSplit.later, previous: prev(receivablePrevSplit.later), count: receivableNowSplit.laterCount },
    overdue: { value: sum(overdueNow), previous: prev(sum(overduePrev)), count: overdueNow.length },
    activeContracts: { value: released.length, previous: prev(activePrev.length) },
    awaitingSignature: { value: awaitingNow.length, previous: prev(awaitingPrev.length) },
    previousDate: prevDay,
  };
}

// ---------------------------------------------------------------------------
// Painel do contrato selecionado
// ---------------------------------------------------------------------------

/** Marcos da assinatura pelo INTEROS: não existem no contrato assinado fora dele. */
const SIGNATURE_MILESTONES = new Set<Milestone["key"]>(["enviado", "visualizado", "assinado"]);

async function buildPanel(contract: Contract, client: Client | undefined, billings: Billing[]): Promise<ContractPanel> {
  const [contacts, comms, contractEvents, billingEvents] = await Promise.all([
    list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", contract.clientId]] }),
    list<Communication>(COLLECTIONS.communications, { where: [["clientId", "==", contract.clientId]] }),
    list<DomainEvent>(COLLECTIONS.events, { where: [["entityId", "==", contract.id]] }),
    billings.length > 0 ? list<DomainEvent>(COLLECTIONS.events, { where: [["entityId", "in", billings.map((b) => b.id)]] }) : Promise.resolve([] as DomainEvent[]),
  ]);
  const opp = !contract.sellerId && contract.opportunityId ? await getById<Opportunity>(COLLECTIONS.opportunities, contract.opportunityId) : null;
  const sellerId = contract.sellerId ?? opp?.ownerId;
  const users = await getManyByIds<User>(COLLECTIONS.users, [...comms.map((c) => c.userId ?? ""), sellerId ?? ""]);
  const phones = contactPhone(client, contacts);
  const saleContactId = contract.contactId ?? opp?.closing?.contactId;
  const summary = buildContractSummary(contract, { billings, sellerName: sellerId ? users.get(sellerId)?.name : undefined, contact: saleContactId ? contacts.find((c) => c.id === saleContactId) : null });

  const interactions: PanelInteraction[] = comms
    .filter((c) => c.channel !== "interno")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((c) => ({
      id: c.id,
      channel: c.channel,
      direction: c.direction,
      body: c.body,
      at: c.createdAt,
      statusLabel: communicationStatusLabel(c.status),
      manual: (c.status as string) === "manual" || c.status === "simulada",
      userName: c.userId ? users.get(c.userId)?.name : undefined,
      durationSeconds: c.durationSeconds,
    }));

  const events = [...contractEvents, ...billingEvents].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  const first = (type: DomainEvent["type"]) => events.find((e) => e.type === type);
  const last = (type: DomainEvent["type"]) => [...events].reverse().find((e) => e.type === type);
  const created = first("contract.created");
  const sent = last("contract.sent_for_signature");
  const signed = last("contract.signed");
  const billed = first("billing.created");
  const paid = first("payment.approved");
  const signedCount = contract.signers.filter((s) => s.status === "assinado").length;
  const outside = isSignedOutside(contract);
  const manualDoc = contract.signatureProvider === "manual" || (typeof sent?.payload.method === "string" && sent.payload.method === "manual");

  const prior = isPriorContract(contract);
  const allMilestones: Milestone[] = [
    { key: "criado", label: prior ? "Contrato trazido do sistema antigo" : "Contrato criado", done: true, at: created?.occurredAt ?? contract.createdAt, by: created?.actorName, detail: created ? undefined : "Registro anterior ao histórico de eventos" },
    {
      key: "enviado",
      label: manualDoc ? "Documento gerado para assinatura" : "Enviado para assinatura",
      done: Boolean(contract.signatureEnvelopeId) || contract.status === "liberado",
      at: sent?.occurredAt,
      by: sent?.actorName,
      detail: contract.signatureEnvelopeId ? (manualDoc ? "Envio manual ao cliente" : undefined) : undefined,
      pendingHint: "Gere o documento do contrato",
    },
    { key: "visualizado", label: "Documento visualizado pelo cliente", done: false, pendingHint: "Disponível com provedor de assinatura conectado" },
    {
      key: "assinado",
      label: "Contrato assinado",
      done: Boolean(contract.signatureEnvelopeId) && allSigned(contract),
      at: signed?.occurredAt ?? contract.signedAt,
      by: signed?.actorName,
      detail: contract.signers.length > 0 ? `${signedCount} de ${contract.signers.length} assinatura(s)` : undefined,
      pendingHint: contract.signers.length > 0 ? `${signedCount} de ${contract.signers.length} assinatura(s)` : "Sem signatários",
    },
    { key: "cobranca", label: "Cobrança gerada", done: billings.some((b) => b.status !== "cancelada"), at: billed?.occurredAt, by: billed?.actorName, detail: billed?.description },
    { key: "pagamento", label: "Pagamento registrado", done: billings.some((b) => b.status === "paga"), at: paid?.occurredAt, by: paid?.actorName, detail: paid?.title },
  ];

  // Assinado fora do INTEROS: não houve documento gerado nem aberto aqui.
  const milestones = outside ? allMilestones.filter((m) => m.key !== "enviado" && m.key !== "visualizado") : allMilestones;
  const recurring = contract.monthlyTotal > 0 && contract.recurrence !== "unico";
  const signedByAll = Boolean(contract.signatureEnvelopeId) && allSigned(contract);
  return {
    id: contract.id,
    number: contract.number,
    version: contract.version,
    status: contract.status,
    clientId: contract.clientId,
    clientName: client?.tradeName ?? contract.clientId,
    clientLegalName: client?.legalName ?? "",
    amount: recurring ? contract.monthlyTotal : contract.setupTotal + contract.hardwareTotal,
    amountKind: recurring ? "mensal" : "unico",
    setupTotal: contract.setupTotal,
    hardwareTotal: contract.hardwareTotal,
    nextDueDate: nextDue(contract, billings),
    billingDay: contract.billingDay,
    signers: contract.signers,
    signatureProvider: contract.signatureProvider,
    documentId: contract.signatureEnvelopeId,
    documentHash: contract.documentHash,
    documentGenerated: Boolean(contract.signatureEnvelopeId),
    editable: contract.status !== "liberado" && contract.status !== "cancelado" && !signedByAll,
    itemsCount: contract.items.length,
    phone: phones.whatsapp ?? phones.phone,
    whatsappUrl: whatsappHref(phones.whatsapp),
    telUrl: telHref(phones.phone),
    lastWhatsapp: interactions.find((i) => i.channel === "whatsapp"),
    lastCall: interactions.find((i) => i.channel === "voip"),
    interactions: interactions.slice(0, 6),
    milestones: prior ? milestones.filter((m) => !SIGNATURE_MILESTONES.has(m.key)) : milestones,
    pendingReason: contract.pendingReason,
    expired: isContractExpired(contract),
    endDate: contract.endDate,
    ...earlyFlag(contract),
    ...(isSignedOutside(contract) ? { signedOutside: true } : {}),
    ...(prior ? { prior: { legacyNumbers: contract.legacyContractIds } } : {}),
    summary,
  };
}
