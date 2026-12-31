import "server-only";
/**
 * Leituras da Central de Atendimento (lista de conversas e conversa aberta com o contexto do cliente).
 *
 * Escopo (catálogo comunicacao.central): "meus" = conversas comigo + as sem responsável das filas em que sou operador;
 * "equipe" = as minhas e dos meus liderados (+ a fila); "empresa" = todas. A mesma regra vale para abrir por id
 * (`?conversa=`) e para as actions (assertConversationAccess).
 */
import { getById, getManyByIds, list, orgQuery } from "@/server/db";
import { can } from "@/server/auth/session";
import { resolveDataScope, type DataScope } from "@/server/auth/scope";
import { computeSlaState } from "@/server/sla";
import { getWhatsappCredentials, getWhatsappSending, whatsappStopKind, type WhatsappSending } from "@/server/integrations/whatsapp-credentials";
import { stopsTemplateReview, whatsappStopText } from "@/domain/whatsapp-health";
import { communicationStatusLabel } from "@/server/integrations/communications";
import { isOpenTicket } from "@/server/support/service";
import {
  CONVERSATION_CHANNELS,
  COLLECTIONS,
  type ChatVisitor,
  type Client,
  type Communication,
  type Contact,
  type Conversation,
  type ConversationChannel,
  type CurrentUser,
  type Lead,
  type ChannelEvent,
  type MessageTemplate,
  type QuickReply,
  type ServiceQueue,
  type SlaInstance,
  type SlaRule,
  type SupportTicket,
  type User,
  type WhatsappMediaKind,
} from "@/domain/types";
import type { SlaState } from "@/domain/constants";
import { displayPhone, mobileDigits, toInternationalDigits } from "@/domain/phone";
import { callNumbers, callThreadText, type CallNumber } from "@/domain/conversation-call";
import { hidePortalLinks } from "@/domain/portal";
import { splitAttachedLine } from "@/domain/sent-attachment";
import { unseal } from "@/server/integrations/vault";
import { CLOSE_REASON_LABELS, CONVERSATION_STATUS_LABELS, isOpenConversation, unreachableReason, whatsappWindow, type WindowState } from "@/domain/conversations";
import { listQueues, queuesOf } from "./queues";
import { conversationMediaUrl, mediaLabel } from "@/domain/whatsapp-media";
import { CHANNEL_NOTICE_TEMPLATE_KEY, NOTE_TEMPLATE_KEY, conversationValues, knownReach } from "./service";
import { templateUsage, usableTemplates, listTemplates } from "./templates";
import { listQuickReplies, quickRepliesFor } from "./quick-replies";
import { businessStatus, canAutoSend, getAutoMessages, type AutoMessagesConfig } from "./auto-messages";
import { fillTemplate, placeholderCount, templateParams } from "@/domain/message-variables";
import { CHANNEL_INFO, addressLabel, metaReplyWindow, unnamedContact } from "@/domain/channels";
import { channelConnected } from "@/server/integrations/communications";

export const CENTRAL_TABS = ["minhas", "fila", "aguardando", "todas"] as const;
export type CentralTab = (typeof CENTRAL_TABS)[number];

export function isCentralTab(v: unknown): v is CentralTab {
  return typeof v === "string" && (CENTRAL_TABS as readonly string[]).includes(v);
}

const OPEN_STATUSES = ["nova", "na_fila", "em_atendimento", "aguardando_cliente"] as const;

export interface ConversationRow {
  id: string;
  number: string;
  channel: ConversationChannel;
  status: Conversation["status"];
  statusLabel: string;
  name: string;
  /** Empresa, "Lead" ou "Não identificado". */
  subtitle: string;
  identity: Conversation["identity"];
  preview?: string;
  lastMessageAt: string;
  lastMessageDirection?: "entrada" | "saida";
  awaitingReply: boolean;
  /** Desde quando o cliente espera resposta (última mensagem dele sem resposta). */
  waitingSince?: string;
  assigneeId?: string;
  assigneeName?: string;
  queueId?: string;
  queueName?: string;
  sla?: { state: SlaState; dueAt: string };
  /** WhatsApp: a janela de 24 h está aberta (dá para responder com texto livre). */
  windowOpen: boolean;
  /** Escalada pelo gerente (prioridade). */
  escalated: boolean;
}

export interface CentralOverview {
  tab: CentralTab;
  rows: ConversationRow[];
  counts: Record<CentralTab, number>;
  queues: { id: string; name: string; waiting: number }[];
  /** Filas em que o usuário é operador. */
  myQueueIds: string[];
  /** Limite do escopo (o "todas" mostra até onde ele vai). */
  scopeKind: DataScope["kind"];
  generatedAt: number;
}

// ---------------------------------------------------------------------------
// Escopo
// ---------------------------------------------------------------------------

export interface AccessContext {
  scope: DataScope;
  myQueueIds: Set<string>;
  /** Filas ativas sem nenhum operador: o que espera nelas fica visível para qualquer operador (ninguém fica sem ver). */
  orphanQueueIds: Set<string>;
}

/** Escopo da tela (Central ou Histórico) + filas da pessoa. */
export async function accessContext(user: CurrentUser, queues?: ServiceQueue[], screen: "comunicacao.central" | "comunicacao.historico" = "comunicacao.central"): Promise<AccessContext> {
  const [scope, all] = await Promise.all([resolveDataScope(user, screen), queues ? Promise.resolve(queues) : listQueues()]);
  return { scope, myQueueIds: new Set(queuesOf(all, user.id).map((q) => q.id)), orphanQueueIds: new Set(all.filter((q) => q.active && q.memberIds.length === 0).map((q) => q.id)) };
}

/** A conversa entra no escopo do usuário? */
export function conversationInScope(c: Pick<Conversation, "assigneeId" | "queueId">, ctx: AccessContext): boolean {
  const { scope } = ctx;
  if (!scope.userIds && !scope.departmentKeys) return true;
  if (c.assigneeId) return Boolean(scope.userIds?.has(c.assigneeId));
  // Sem responsável: as filas em que a pessoa está, filas sem operador ou conversa ainda sem fila.
  return !c.queueId || ctx.myQueueIds.has(c.queueId) || ctx.orphanQueueIds.has(c.queueId);
}

/** Para as actions: carrega a conversa e confere o escopo. Fora do escopo = "não encontrada" (não revela que existe). */
export async function loadConversationInScope(user: CurrentUser, id: string): Promise<Conversation | null> {
  const c = await getById<Conversation>(COLLECTIONS.conversations, id);
  if (!c) return null;
  return conversationInScope(c, await accessContext(user)) ? c : null;
}

// ---------------------------------------------------------------------------
// Lista
// ---------------------------------------------------------------------------

export interface Names {
  clients: Map<string, Client>;
  contacts: Map<string, Contact>;
  leads: Map<string, Lead>;
  users: Map<string, User>;
  queues: Map<string, ServiceQueue>;
  slas: Map<string, SlaInstance>;
}

export async function loadNames(items: Conversation[], queues: ServiceQueue[]): Promise<Names> {
  const ids = (f: (c: Conversation) => string | undefined) => items.map(f).filter((x): x is string => Boolean(x));
  const [clients, contacts, leads, users, slas] = await Promise.all([
    getManyByIds<Client>(COLLECTIONS.clients, ids((c) => c.clientId)),
    getManyByIds<Contact>(COLLECTIONS.contacts, ids((c) => c.contactId)),
    getManyByIds<Lead>(COLLECTIONS.leads, ids((c) => c.leadId)),
    getManyByIds<User>(COLLECTIONS.users, ids((c) => c.assigneeId)),
    getManyByIds<SlaInstance>(COLLECTIONS.slaInstances, ids((c) => c.slaInstanceId)),
  ]);
  return { clients, contacts, leads, users, slas, queues: new Map(queues.map((q) => [q.id, q])) };
}

export function nameOf(c: Conversation, n: Pick<Names, "clients" | "contacts" | "leads">): { name: string; subtitle: string } {
  const client = c.clientId ? n.clients.get(c.clientId) : undefined;
  const contact = c.contactId ? n.contacts.get(c.contactId) : undefined;
  const lead = c.leadId ? n.leads.get(c.leadId) : undefined;
  if (contact) return { name: contact.name, subtitle: client?.tradeName ?? "Cliente" };
  if (client) return { name: client.tradeName, subtitle: "Cliente" };
  if (lead) return { name: lead.name, subtitle: lead.company ? `Lead · ${lead.company}` : "Lead" };
  // Instagram, Messenger, Telegram e chat: o endereço é um id do provedor (não se mostra).
  if (CHANNEL_INFO[c.channel].addressKind === "id") return { name: unnamedContact(c), subtitle: "Não identificado" };
  const [name, address] = [unnamedContact(c), addressLabel(c)];
  // Número de mais de um cliente: diz por que não foi identificado (o atendente escolhe o cliente).
  const why = c.sharedClientCount && c.sharedClientCount > 1 ? `${c.channel === "email" ? "e-mail" : "número"} de ${c.sharedClientCount} clientes` : "não identificado";
  return { name, subtitle: name === address ? why.charAt(0).toUpperCase() + why.slice(1) : `${address} · ${why}` };
}

function toRow(c: Conversation, n: Names, now: number): ConversationRow {
  const { name, subtitle } = nameOf(c, n);
  const sla = c.slaInstanceId ? n.slas.get(c.slaInstanceId) : undefined;
  const view = sla ? computeSlaState(sla, new Date(now)) : undefined;
  return {
    id: c.id,
    number: c.number,
    channel: c.channel,
    status: c.status,
    statusLabel: CONVERSATION_STATUS_LABELS[c.status],
    name,
    subtitle,
    identity: c.identity,
    preview: c.lastMessagePreview,
    lastMessageAt: c.lastMessageAt,
    lastMessageDirection: c.lastMessageDirection,
    awaitingReply: c.awaitingReply,
    waitingSince: c.awaitingReply ? c.lastInboundAt : undefined,
    assigneeId: c.assigneeId,
    assigneeName: c.assigneeId ? n.users.get(c.assigneeId)?.name : undefined,
    queueId: c.queueId,
    queueName: c.queueId ? n.queues.get(c.queueId)?.name : undefined,
    sla: view ? { state: view.state, dueAt: view.dueAt } : undefined,
    windowOpen: c.channel !== "whatsapp" || whatsappWindow(c.lastInboundAt, now).open,
    escalated: Boolean(c.escalatedAt) && isOpenConversation(c),
  };
}

/** Escaladas primeiro; depois quem espera resposta (o mais antigo no topo); depois o resto, mais recente primeiro. */
function sortRows(rows: ConversationRow[]): ConversationRow[] {
  return [...rows].sort((a, b) => {
    if (a.escalated !== b.escalated) return a.escalated ? -1 : 1;
    if (a.awaitingReply !== b.awaitingReply) return a.awaitingReply ? -1 : 1;
    if (a.awaitingReply) return (a.waitingSince ?? a.lastMessageAt) < (b.waitingSince ?? b.lastMessageAt) ? -1 : 1;
    return a.lastMessageAt < b.lastMessageAt ? 1 : -1;
  });
}

export interface CentralFilters {
  tab?: CentralTab;
  queueId?: string;
  channel?: ConversationChannel;
  q?: string;
}

function matchesText(row: ConversationRow, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  const digits = t.replace(/\D/g, "");
  return [row.name, row.subtitle, row.number, row.preview].some((v) => v?.toLowerCase().includes(t)) || (digits.length >= 4 && row.subtitle.replace(/\D/g, "").includes(digits));
}

export async function getCentralOverview(user: CurrentUser, filters: CentralFilters = {}): Promise<CentralOverview> {
  const now = Date.now();
  const queues = await listQueues();
  const ctx = await accessContext(user, queues);
  const open = (await list<Conversation>(COLLECTIONS.conversations, { where: [["status", "in", [...OPEN_STATUSES]]] })).filter((c) => conversationInScope(c, ctx));
  const names = await loadNames(open, queues);
  let rows = open.map((c) => toRow(c, names, now));
  if (filters.queueId) rows = rows.filter((r) => r.queueId === filters.queueId);
  if (filters.channel) rows = rows.filter((r) => r.channel === filters.channel);
  if (filters.q) rows = rows.filter((r) => matchesText(r, filters.q!));

  const inTab: Record<CentralTab, (r: ConversationRow) => boolean> = {
    minhas: (r) => r.assigneeId === user.id && r.status !== "aguardando_cliente",
    fila: (r) => !r.assigneeId,
    aguardando: (r) => r.assigneeId === user.id && r.status === "aguardando_cliente",
    todas: () => true,
  };
  const counts = Object.fromEntries(CENTRAL_TABS.map((t) => [t, rows.filter(inTab[t]).length])) as Record<CentralTab, number>;
  // Sem conversas minhas, abre a fila (o operador começa o dia pela fila).
  const tab = filters.tab ?? (counts.minhas > 0 ? "minhas" : counts.fila > 0 ? "fila" : "minhas");
  const waitingByQueue = new Map<string, number>();
  for (const c of open) if (!c.assigneeId && c.queueId) waitingByQueue.set(c.queueId, (waitingByQueue.get(c.queueId) ?? 0) + 1);

  return {
    tab,
    rows: sortRows(rows.filter(inTab[tab])),
    counts,
    queues: queues.filter((q) => q.active && (!ctx.scope.userIds || ctx.myQueueIds.has(q.id) || ctx.orphanQueueIds.has(q.id))).map((q) => ({ id: q.id, name: q.name, waiting: waitingByQueue.get(q.id) ?? 0 })),
    myQueueIds: Array.from(ctx.myQueueIds),
    scopeKind: ctx.scope.kind,
    generatedAt: now,
  };
}

// ---------------------------------------------------------------------------
// Conversa aberta
// ---------------------------------------------------------------------------

/** Arquivo da mensagem, como a tela mostra. */
export interface ThreadMedia {
  kind: WhatsappMediaKind;
  status: "pendente" | "pronta" | "falha";
  name?: string;
  size?: number;
  mimeType?: string;
  /** Rota do arquivo (só com o arquivo pronto). */
  url?: string;
  error?: string;
}

/** Mensagem citada (a que esta responde). */
export interface ThreadQuote {
  authorName?: string;
  text: string;
}

/** Item da conversa (serializável; a tela converte em ThreadItem da ConversationThread). */
export type ThreadEntry =
  | { kind: "message"; id: string; at: string; direction: "entrada" | "saida"; authorName: string; authorRole?: string; body: string; channel: ConversationChannel; manual: boolean; delivered: boolean; statusLabel: string; media?: ThreadMedia; quote?: ThreadQuote; /** Dá para citar esta mensagem na resposta (WhatsApp, com id da Meta). */ quotable?: boolean }
  | { kind: "note"; id: string; at: string; authorName: string; body: string }
  | { kind: "system"; id: string; at: string; title: string; description?: string; /** Ligação (ícone de telefone). */ call?: boolean };

export interface ConversationContext {
  client?: { id: string; tradeName: string; status: Client["status"]; healthScore?: number; healthLevel?: Client["healthLevel"]; mrr: number };
  contact?: { id: string; name: string; role?: string };
  contacts: { id: string; name: string; role?: string; whatsapp?: string; phone?: string; email?: string; isPrimary: boolean }[];
  lead?: { id: string; name: string; company?: string; status: Lead["status"]; origin: string; ownerName?: string; score: number };
  openTickets: { id: string; number: string; subject: string; status: SupportTicket["status"]; priority: SupportTicket["priority"] }[];
  previous: { id: string; number: string; channel: ConversationChannel; at: string; reason?: string; assigneeName?: string }[];
}

export interface ConversationCapabilities {
  reply: boolean;
  note: boolean;
  assume: boolean;
  transfer: boolean;
  close: boolean;
  identify: boolean;
  assign: boolean;
  createTicket: boolean;
  createLead: boolean;
}

/** Modelo pronto para enviar na conversa (com o texto já preenchido). */
export interface ComposerTemplate {
  id: string;
  name: string;
  category: MessageTemplate["category"];
  preview: string;
  /** Variáveis sem valor nesta conversa (envio bloqueado). */
  missing: string[];
}

export interface ComposerQuickReply {
  id: string;
  shortcut: string;
  body: string;
}

export interface ConversationDetail {
  conversation: Conversation;
  /** Ligar para o cliente (quem tem a permissão de ligar): números conhecidos desta conversa. */
  call?: { numbers: CallNumber[] };
  /** Modelos aprovados para conversa (WhatsApp). */
  templates: ComposerTemplate[];
  /** Respostas rápidas das filas do usuário (e da empresa). */
  quickReplies: ComposerQuickReply[];
  /** Valores das variáveis ({contato}, {cliente}, {operador}, {atendimento}) desta conversa para quem está vendo. */
  values: Record<string, string>;
  row: ConversationRow;
  thread: ThreadEntry[];
  window: WindowState;
  /** O canal da conversa está conectado ao provedor (senão, tudo é registro manual). */
  channelConnected: boolean;
  /** Por que o WhatsApp ligado parou de enviar: `stop` segura o texto, `templateStop` também o modelo. */
  whatsapp?: Pick<WhatsappSending, "stop" | "templateStop">;
  /** Anexo, áudio e citação: só saem pela API (WhatsApp conectado, janela aberta e quem pode responder). */
  canAttach: boolean;
  /** Aviso da janela de resposta (Instagram/Messenger: mais de 24 h ou fora dos 7 dias). */
  windowNote?: string;
  /** Por que não dá para escrever agora a quem não mostra o telefone no WhatsApp (só modelo, ou nada até conectar). */
  unreachable?: string;
  /** Criar lead pede telefone ou e-mail: a conversa não tem nenhum dos dois. */
  leadNeedsReach: boolean;
  /** Mensagem automática de encerramento que sairia agora (ligada, canal conectado e janela aberta); null = nenhuma. */
  closingMessage: string | null;
  /** Prazo da primeira resposta e da solução (regra da fila). */
  sla?: { state: SlaState; dueAt: string; responseDueAt?: string; respondedAt?: string };
  context: ConversationContext;
  capabilities: ConversationCapabilities;
}

function metaWindowNote(lastInboundAt: string | undefined, now: number): string | undefined {
  const w = metaReplyWindow(lastInboundAt, now);
  if (!w.open) return "Fora da janela da Meta (7 dias): a resposta não sai; a pessoa precisa escrever de novo.";
  if (w.humanAgentTag) return "Mais de 24 h: a resposta vai como atendimento humano (vale até 7 dias).";
  return undefined;
}

function threadMedia(conversationId: string, m: Communication): ThreadMedia {
  const media = m.media!;
  const ready = media.status === "pronta" && Boolean(media.fileId);
  return { kind: media.kind, status: media.status, name: media.name, size: media.size, mimeType: media.mimeType, url: ready ? conversationMediaUrl(conversationId, m.id) : undefined, error: media.error };
}

/**
 * O que a mensagem levou, como a tela mostra: o texto que o cliente recebeu (com o link do portal, para quem pode
 * vê-lo) e o arquivo. O boleto enviado antes de o INTEROS guardar o PDF é gerado de novo ao abrir (media-access.ts).
 */
function messageContent(conversationId: string, m: Communication, showLinks: boolean): { body: string; media?: ThreadMedia } {
  const sent = m.sealedBody && showLinks ? unseal(m.sealedBody) : null;
  // Arquivo sem legenda: a própria foto ou o nome do documento já dizem o que é.
  if (m.media && m.body === mediaLabel(m.media)) return { body: "", media: threadMedia(conversationId, m) };
  const recorded = m.body ?? "";
  const { text, attached } = m.direction === "saida" ? splitAttachedLine(recorded) : { text: recorded, attached: undefined };
  const media = m.media ? threadMedia(conversationId, m) : attached && isSentBoleto(m) ? ({ kind: "document", status: "pronta", name: attached, url: conversationMediaUrl(conversationId, m.id) } as const) : undefined;
  const body = media ? text : recorded;
  return { body: sent ?? (m.sealedBody ? hidePortalLinks(body) : body), media };
}

/** Mensagem que levou o boleto em PDF pela Meta e chegou a sair. */
export function isSentBoleto(m: Communication): boolean {
  return m.channel === "whatsapp" && m.direction === "saida" && m.provider === "meta" && m.entityType === "billing" && Boolean(splitAttachedLine(m.body ?? "").attached) && ["enviada", "entregue", "lida"].includes(m.status);
}

/** Texto da citação. A mensagem citada pode ser de um atendimento anterior: aí só se sabe que houve citação. */
function quoteOf(m: Communication | undefined, authors: Map<string, User>, ctx: { viewerId: string; customerName: string }): ThreadQuote {
  if (!m) return { text: "Mensagem de um atendimento anterior" };
  const author = m.userId ?? m.createdBy;
  return { authorName: m.direction === "entrada" ? ctx.customerName : author === ctx.viewerId ? "Você" : author ? authors.get(author)?.name : undefined, text: (m.body ?? "").slice(0, 160) };
}

/** Linha do tempo da conversa: mensagens (WhatsApp/e-mail), notas internas e o encerramento. */
export function buildThread(conversation: Conversation, messages: Communication[], authors: Map<string, User>, ctx: { viewerId: string; customerName: string; customerRole?: string; /** Mostra o link do portal que foi na mensagem. */ showLinks?: boolean }): ThreadEntry[] {
  const thread: ThreadEntry[] = [];
  const byExternalId = new Map(messages.filter((m) => m.externalId).map((m) => [m.externalId!, m]));
  for (const m of messages.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))) {
    const author = m.userId ?? m.createdBy;
    const authorName = author ? (authors.get(author)?.name ?? (author === "sistema" ? "Central de Atendimento" : "Equipe")) : "Equipe";
    if (m.templateKey === NOTE_TEMPLATE_KEY) {
      thread.push({ kind: "note", id: m.id, at: m.createdAt, authorName, body: m.body ?? "" });
      continue;
    }
    // Sussurro do gerente (Central de Comando): nota privada para o operador.
    if (m.templateKey === "sussurro") {
      thread.push({ kind: "note", id: m.id, at: m.createdAt, authorName: `Sussurro de ${authorName}`, body: m.body ?? "" });
      continue;
    }
    // Ligação feita/recebida a partir da conversa: aparece como registro (não é mensagem).
    if (m.channel === "voip") {
      const { title, description } = callThreadText({
        direction: m.direction,
        number: m.direction === "entrada" ? (m.fromNumber ?? m.address) : (m.toNumber ?? m.address),
        status: m.callStatus,
        durationSeconds: m.durationSeconds,
        manual: m.status === "manual",
        authorName: author ? (author === ctx.viewerId ? "você" : authorName) : undefined,
        note: m.body,
      });
      thread.push({ kind: "system", id: m.id, at: m.createdAt, title, description, call: true });
      continue;
    }
    // Aviso do próprio WhatsApp (contato trocou de número…): linha discreta, não é mensagem.
    if (m.templateKey === CHANNEL_NOTICE_TEMPLATE_KEY) {
      thread.push({ kind: "system", id: m.id, at: m.createdAt, title: "Aviso do WhatsApp", description: m.body });
      continue;
    }
    // Registros internos não são mensagens da conversa.
    if (m.channel === "interno") continue;
    thread.push({
      kind: "message",
      id: m.id,
      at: m.createdAt,
      direction: m.direction,
      authorName: m.direction === "entrada" ? ctx.customerName : author === ctx.viewerId ? "Você" : authorName,
      authorRole: m.direction === "entrada" ? ctx.customerRole : undefined,
      ...messageContent(conversation.id, m, Boolean(ctx.showLinks)),
      quote: m.replyToExternalId ? quoteOf(byExternalId.get(m.replyToExternalId), authors, ctx) : undefined,
      quotable: m.channel === "whatsapp" && Boolean(m.externalId) && m.status !== "falha",
      channel: m.channel,
      manual: m.status === "manual",
      delivered: m.status === "entregue" || m.status === "lida",
      statusLabel: communicationStatusLabel(m.status),
    });
    if (m.direction === "saida" && (m.status === "falha" || m.status === "nao_enviada")) {
      thread.push({ kind: "system", id: `${m.id}_erro`, at: m.createdAt, title: m.status === "falha" ? "Falha no envio" : "Não enviada", description: m.error });
    }
  }
  if (conversation.status === "encerrada" && conversation.closedAt) {
    const closer = conversation.closedById ? (authors.get(conversation.closedById)?.name ?? "") : "";
    thread.push({ kind: "system", id: `${conversation.id}_fim`, at: conversation.closedAt, title: `Atendimento encerrado${closer ? ` por ${closer}` : ""}`, description: [conversation.closeReason ? CLOSE_REASON_LABELS[conversation.closeReason] : undefined, conversation.closeSummary].filter(Boolean).join(" · ") });
  }
  return thread;
}

/** Números para ligar a partir da conversa: o da conversa (WhatsApp), o do contato, do cliente, do lead ou do chat. */
async function conversationCallNumbers(c: Conversation, who: { client?: Client; contact?: Contact; lead?: Lead; contacts: Contact[] }): Promise<CallNumber[]> {
  const visitor = c.channel === "chat" ? await getById<ChatVisitor>(COLLECTIONS.chatVisitors, c.address) : null;
  const others = who.contacts.filter((x) => x.id !== who.contact?.id);
  return callNumbers([
    { label: "WhatsApp desta conversa", numbers: c.channel === "whatsapp" ? [c.address] : [] },
    { label: who.contact?.name ?? "Contato", numbers: who.contact ? [who.contact.phone, who.contact.whatsapp] : [] },
    { label: "Telefone informado no chat", numbers: [visitor?.phone] },
    { label: who.lead ? `Lead ${who.lead.name}` : "Lead", numbers: who.lead ? [who.lead.phone] : [] },
    { label: who.client?.tradeName ?? "Cliente", numbers: who.client ? [who.client.phone, who.client.whatsapp, who.client.whatsapp2] : [] },
    ...others.map((x) => ({ label: x.name, numbers: [x.phone, x.whatsapp] })),
  ]);
}

/** Quanto antes da conversa uma cobrança enviada ainda explica a resposta do cliente. */
const BILLING_CONTEXT_MS = 7 * 86_400_000;

/**
 * Cobranças que saíram deste mesmo número do WhatsApp (boleto em lote, régua, «Cobrar») antes ou durante a conversa:
 * sem elas o atendente lê "já paguei" sem saber de qual boleto o cliente fala. A Meta entrega alguns celulares sem o 9.
 */
async function billingMessagesTo(conversation: Conversation): Promise<Communication[]> {
  if (conversation.channel !== "whatsapp") return [];
  const { addresses, since } = billingReach(conversation);
  const snaps = await Promise.all([...addresses].map((address) => orgQuery(COLLECTIONS.communications, [["address", "==", address], ["entityType", "==", "billing"], ["provider", "==", "meta"]]).where("createdAt", ">=", since).get()));
  return snaps.flatMap((s) => s.docs.map((d) => ({ ...d.data(), id: d.id }) as unknown as Communication)).filter((m) => isBillingMessageOf(conversation, m));
}

function billingReach(conversation: Conversation): { addresses: Set<string>; since: string } {
  const full = mobileDigits(conversation.address) || toInternationalDigits(conversation.address);
  return {
    // Quem não mostra o telefone não tem número para comparar.
    addresses: new Set(full ? [full, full.length === 13 ? full.slice(0, 4) + full.slice(5) : full, displayPhone(full)] : []),
    since: new Date(new Date(conversation.openedAt).getTime() - BILLING_CONTEXT_MS).toISOString(),
  };
}

/** Esta cobrança aparece nesta conversa? A mesma regra decide quem abre o arquivo dela. */
export function isBillingMessageOf(conversation: Conversation, m: Communication): boolean {
  if (conversation.channel !== "whatsapp" || m.conversationId || m.entityType !== "billing" || m.provider !== "meta" || !m.address) return false;
  const { addresses, since } = billingReach(conversation);
  return addresses.has(m.address) && m.createdAt >= since && (!conversation.closedAt || m.createdAt <= conversation.closedAt);
}

export async function getConversationDetail(user: CurrentUser, id: string): Promise<ConversationDetail | null> {
  const conversation = await loadConversationInScope(user, id);
  if (!conversation) return null;
  const now = Date.now();
  const queues = await listQueues();
  const names = await loadNames([conversation], queues);
  const row = toRow(conversation, names, now);

  const [own, billing, contacts, tickets, previousAll] = await Promise.all([
    list<Communication>(COLLECTIONS.communications, { where: [["conversationId", "==", conversation.id]] }),
    billingMessagesTo(conversation),
    conversation.clientId ? list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", conversation.clientId]] }) : Promise.resolve([] as Contact[]),
    conversation.clientId ? list<SupportTicket>(COLLECTIONS.supportTickets, { where: [["clientId", "==", conversation.clientId]] }) : Promise.resolve([] as SupportTicket[]),
    list<Conversation>(COLLECTIONS.conversations, { where: [["contactKey", "==", conversation.contactKey]] }),
  ]);
  const messages = [...billing, ...own];
  const authorIds = messages.map((m) => m.userId ?? m.createdBy).filter((x): x is string => Boolean(x));
  const previous = previousAll.filter((c) => c.id !== conversation.id && !isOpenConversation(c)).sort((a, b) => ((a.closedAt ?? a.openedAt) < (b.closedAt ?? b.openedAt) ? 1 : -1)).slice(0, 5);
  const authors = await getManyByIds<User>(COLLECTIONS.users, [...authorIds, ...previous.map((p) => p.assigneeId ?? "")]);
  const customerName = row.name;

  const thread = buildThread(conversation, messages, authors, { viewerId: user.id, customerName, customerRole: row.subtitle, showLinks: can(user, "comunicacao.central.link-cliente.ver") });

  const client = conversation.clientId ? names.clients.get(conversation.clientId) : undefined;
  const contact = conversation.contactId ? names.contacts.get(conversation.contactId) : undefined;
  const lead = conversation.leadId ? names.leads.get(conversation.leadId) : undefined;
  const leadOwner = lead?.ownerId ? await getById<User>(COLLECTIONS.users, lead.ownerId) : null;
  const sla = conversation.slaInstanceId ? names.slas.get(conversation.slaInstanceId) : undefined;
  const slaView = sla ? computeSlaState(sla, new Date(now)) : undefined;

  const open = isOpenConversation(conversation);
  const capabilities: ConversationCapabilities = {
    reply: open && can(user, "comunicacao.central.atender"),
    note: can(user, "comunicacao.central.atender"),
    assume: open && conversation.assigneeId !== user.id && can(user, "comunicacao.central.atender") && (!conversation.assigneeId || can(user, "comunicacao.central.distribuir")),
    transfer: open && can(user, "comunicacao.central.transferir"),
    close: open && can(user, "comunicacao.central.encerrar"),
    identify: can(user, "comunicacao.central.identificar"),
    assign: open && can(user, "comunicacao.central.distribuir"),
    createTicket: can(user, "suporte.chamados.criar"),
    createLead: can(user, "marketing.leads.criar"),
  };

  const [templates, replies, values, auto, whatsapp] = await Promise.all([
    conversation.channel === "whatsapp" ? usableTemplates("conversa") : Promise.resolve([] as MessageTemplate[]),
    listQuickReplies(),
    conversationValues(conversation, { id: user.id, name: user.name }),
    getAutoMessages(),
    conversation.channel === "whatsapp" ? getWhatsappSending() : undefined,
  ]);
  const myQueues = queuesOf(queues, user.id).map((q) => q.id);
  const call = can(user, "comunicacao.ligacoes.ligar") ? { numbers: await conversationCallNumbers(conversation, { client, contact, lead, contacts }) } : undefined;
  return {
    conversation,
    call,
    templates: templates.map((t) => {
      const { params, missing } = templateParams(t.variables.slice(0, placeholderCount(t.body)), values);
      return { id: t.id, name: t.name, category: t.category, preview: fillTemplate(t.body, params.map((p, i) => p || `[${t.variables[i]}]`)), missing };
    }),
    quickReplies: quickRepliesFor(replies, conversation.queueId ? [...myQueues, conversation.queueId] : myQueues).map((r) => ({ id: r.id, shortcut: r.shortcut, body: r.body })),
    values,
    row,
    thread,
    window: conversation.channel === "whatsapp" ? whatsappWindow(conversation.lastInboundAt, now) : { open: CHANNEL_INFO[conversation.channel].metaWindow ? metaReplyWindow(conversation.lastInboundAt, now).open : true },
    channelConnected: whatsapp ? whatsapp.connected : await channelConnected(conversation.channel),
    whatsapp,
    canAttach: capabilities.reply && Boolean(whatsapp?.connected) && whatsappWindow(conversation.lastInboundAt, now).open,
    windowNote: CHANNEL_INFO[conversation.channel].metaWindow ? metaWindowNote(conversation.lastInboundAt, now) : undefined,
    unreachable: whatsapp && unreachableReason(conversation, whatsapp, now),
    leadNeedsReach: Object.values(await knownReach(conversation)).every((v) => !v),
    closingMessage: open && auto.encerramento.ativa && (await canAutoSend(conversation, now)) ? auto.encerramento.texto : null,
    sla: slaView && sla ? { state: slaView.state, dueAt: slaView.dueAt, responseDueAt: sla.responseDueAt, respondedAt: sla.respondedAt } : undefined,
    context: {
      client: client ? { id: client.id, tradeName: client.tradeName, status: client.status, healthScore: client.healthScore, healthLevel: client.healthLevel, mrr: client.mrr } : undefined,
      contact: contact ? { id: contact.id, name: contact.name, role: contact.role } : undefined,
      contacts: contacts
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name, "pt-BR"))
        .slice(0, 6)
        .map((c) => ({ id: c.id, name: c.name, role: c.role, whatsapp: c.whatsapp, phone: c.phone, email: c.email, isPrimary: c.isPrimary })),
      lead: lead ? { id: lead.id, name: lead.name, company: lead.company, status: lead.status, origin: lead.origin, ownerName: leadOwner?.name, score: lead.score } : undefined,
      openTickets: tickets
        .filter(isOpenTicket)
        .sort((a, b) => (a.openedAt < b.openedAt ? 1 : -1))
        .slice(0, 5)
        .map((t) => ({ id: t.id, number: t.number, subject: t.subject, status: t.status, priority: t.priority })),
      previous: previous.map((p) => ({ id: p.id, number: p.number, channel: p.channel, at: p.closedAt ?? p.openedAt, reason: p.closeReason ? CLOSE_REASON_LABELS[p.closeReason] : undefined, assigneeName: p.assigneeId ? authors.get(p.assigneeId)?.name : undefined })),
    },
    capabilities,
  };
}

/** Pessoas para transferir/atribuir: operadores das filas ativas (com presença e carga). */
export async function getTransferOptions(): Promise<{ users: { id: string; name: string; presence?: User["presence"]; load: number; queueNames: string[] }[]; queues: { id: string; name: string; channels: ConversationChannel[] }[] }> {
  const queues = (await listQueues()).filter((q) => q.active);
  const memberIds = Array.from(new Set(queues.flatMap((q) => q.memberIds)));
  const [users, open] = await Promise.all([
    getManyByIds<User>(COLLECTIONS.users, memberIds),
    list<Conversation>(COLLECTIONS.conversations, { where: [["status", "in", ["em_atendimento", "aguardando_cliente"]]] }),
  ]);
  const load = new Map<string, number>();
  for (const c of open) if (c.assigneeId) load.set(c.assigneeId, (load.get(c.assigneeId) ?? 0) + 1);
  return {
    users: Array.from(users.values())
      .filter((u) => u.active !== false)
      .map((u) => ({ id: u.id, name: u.name, presence: u.presence, load: load.get(u.id) ?? 0, queueNames: queues.filter((q) => q.memberIds.includes(u.id)).map((q) => q.name) }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    queues: queues.map((q) => ({ id: q.id, name: q.name, channels: q.channels })),
  };
}


// ---------------------------------------------------------------------------
// Canais e filas
// ---------------------------------------------------------------------------

export interface ChannelHealth {
  channel: ConversationChannel;
  /** Último aviso recebido do provedor (qualquer tipo). */
  lastEventAt?: string;
  failures24h: number;
  duplicates24h: number;
  received24h: number;
  rejected24h: number;
}

/** Saúde de cada canal nas últimas 24 h, pelos registros técnicos. */
export async function getChannelHealth(now: number = Date.now()): Promise<ChannelHealth[]> {
  const since = new Date(now - 24 * 3600_000).toISOString();
  const out: ChannelHealth[] = [];
  for (const channel of CONVERSATION_CHANNELS) {
    const events = await list<ChannelEvent>(COLLECTIONS.channelEvents, { where: [["channel", "==", channel]] });
    const recent = events.filter((e) => e.occurredAt >= since);
    out.push({
      channel,
      lastEventAt: events.reduce<string | undefined>((max, e) => (!max || e.occurredAt > max ? e.occurredAt : max), undefined),
      failures24h: recent.filter((e) => e.result === "falha").length,
      duplicates24h: recent.filter((e) => e.result === "duplicado").length,
      received24h: recent.filter((e) => e.kind === "mensagem_recebida" && e.result === "processado").length,
      rejected24h: recent.filter((e) => e.result === "recusado").length,
    });
  }
  return out;
}

export interface QueueAdminRow {
  queue: ServiceQueue;
  members: { id: string; name: string; presence?: User["presence"]; active: boolean }[];
  waiting: number;
  open: number;
  overflowName?: string;
}

export interface QueuesAdmin {
  rows: QueueAdminRow[];
  users: { id: string; name: string; departmentId: User["departmentId"] }[];
  slaRules: { key: string; name: string }[];
}

export async function getQueuesAdmin(): Promise<QueuesAdmin> {
  const [queues, users, rules, open] = await Promise.all([
    listQueues(),
    list<User>(COLLECTIONS.users),
    list<SlaRule>(COLLECTIONS.slaRules),
    list<Conversation>(COLLECTIONS.conversations, { where: [["status", "in", [...OPEN_STATUSES]]] }),
  ]);
  const byId = new Map(users.map((u) => [u.id, u]));
  const names = new Map(queues.map((q) => [q.id, q.name]));
  return {
    rows: queues.map((q) => ({
      queue: q,
      members: q.memberIds.map((id) => byId.get(id)).filter((u): u is User => Boolean(u)).map((u) => ({ id: u.id, name: u.name, presence: u.presence, active: u.active !== false })),
      waiting: open.filter((c) => c.queueId === q.id && !c.assigneeId).length,
      open: open.filter((c) => c.queueId === q.id).length,
      overflowName: q.overflowQueueId ? names.get(q.overflowQueueId) : undefined,
    })),
    users: users.filter((u) => u.active !== false).map((u) => ({ id: u.id, name: u.name, departmentId: u.departmentId })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    slaRules: rules
      .filter((r) => r.active && (r.appliesTo === "conversa" || r.appliesTo === "chamado"))
      .map((r) => ({ key: r.key, name: r.name }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
  };
}

// ---------------------------------------------------------------------------
// Modelos, respostas rápidas, mensagens automáticas e registros técnicos (tela Canais e filas)
// ---------------------------------------------------------------------------

export interface TemplatesAdmin {
  templates: (MessageTemplate & { usage30d: number })[];
  /** Conta do WhatsApp Business configurada (dá para sincronizar e enviar à análise). */
  metaConfigured: boolean;
  /** Por que a Meta não recebe nem responde sobre modelos agora. */
  reviewStop?: string;
  /** Régua: marcos de WhatsApp ainda sem modelo (com o canal conectado, a Meta recusa fora da janela). */
  reguaWithoutTemplate: string[];
}

export async function getTemplatesAdmin(): Promise<TemplatesAdmin> {
  const templates = await listTemplates();
  const usage = await templateUsage(templates);
  const whatsapp = await getWhatsappCredentials();
  const settings = await list<{ id: string; organizationId: string; createdAt: string; updatedAt: string; key: string; value: { marcos?: { nome: string; canal: string; ativo: boolean; modeloWhatsapp?: string }[]; ativa?: boolean } }>(COLLECTIONS.settings, { where: [["key", "==", "regua_cobranca"]] });
  const marcos = settings[0]?.value?.marcos ?? [];
  const stop = whatsappStopKind(whatsapp, true);
  return {
    templates: templates.map((t) => ({ ...t, usage30d: usage.get(t.id) ?? 0 })),
    metaConfigured: Boolean(whatsapp.token && whatsapp.businessAccountId),
    reviewStop: stop && stopsTemplateReview(stop) ? whatsappStopText(stop) : undefined,
    reguaWithoutTemplate: marcos.filter((m) => m.ativo && (m.canal === "whatsapp" || m.canal === "whatsapp_email") && !m.modeloWhatsapp).map((m) => m.nome),
  };
}

export async function getQuickRepliesAdmin(): Promise<{ replies: QuickReply[]; queues: { id: string; name: string }[] }> {
  const [replies, queues] = await Promise.all([listQuickReplies(), listQueues()]);
  return { replies, queues: queues.filter((q) => q.active).map((q) => ({ id: q.id, name: q.name })) };
}

export async function getAutoMessagesAdmin(): Promise<{ config: AutoMessagesConfig; stored: boolean; queues: { id: string; name: string }[]; openNow: boolean; nextOpening: string; channelConnected: boolean; whatsappStop?: string }> {
  const [config, queues, status, whatsapp] = await Promise.all([getAutoMessages(), listQueues(), businessStatus(), getWhatsappSending()]);
  const { stored, ...rest } = config;
  return { config: rest, stored, queues: queues.filter((q) => q.active).map((q) => ({ id: q.id, name: q.name })), openNow: status.open, nextOpening: status.nextOpening, channelConnected: whatsapp.connected, whatsappStop: whatsapp.stop };
}

export interface ChannelEventsAdmin {
  events: ChannelEvent[];
  summary: { received: number; duplicates: number; failures: number; rejected: number };
}

export async function getChannelEventsAdmin(filters: { channel?: ConversationChannel | "voz"; result?: ChannelEvent["result"]; q?: string } = {}): Promise<ChannelEventsAdmin> {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const all = await list<ChannelEvent>(COLLECTIONS.channelEvents, filters.channel ? { where: [["channel", "==", filters.channel]] } : {});
  const recent = all.filter((e) => e.occurredAt >= since);
  let events = all;
  if (filters.result) events = events.filter((e) => e.result === filters.result);
  if (filters.q?.trim()) {
    const t = filters.q.trim().toLowerCase();
    events = events.filter((e) => [e.externalId, e.detail, e.contactMasked, e.providerCode].some((v) => v?.toLowerCase().includes(t)));
  }
  return {
    events: events.sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1)).slice(0, 200),
    summary: {
      received: recent.filter((e) => e.kind === "mensagem_recebida" && e.result === "processado").length,
      duplicates: recent.filter((e) => e.result === "duplicado").length,
      failures: recent.filter((e) => e.result === "falha").length,
      rejected: recent.filter((e) => e.result === "recusado").length,
    },
  };
}
