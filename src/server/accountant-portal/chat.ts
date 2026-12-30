/**
 * Portal do Contador — ConnectInter: o que as telas de conversa leem (seção 8.9). O que vai para o navegador é montado aqui:
 * chave do número, código do contato na Meta e texto de mensagem apagada não saem do servidor.
 */
import { createHash } from "node:crypto";
import { COLLECTIONS } from "@/domain/types";
import type { AppPerson } from "@/domain/partners/client-app";
import {
  CHATS_IN_VIEWS,
  CHAT_MESSAGES_PAGE,
  CHAT_PAGE,
  CHAT_VIEWS,
  byTime,
  canSeeChat,
  canSeeMessage,
  channelLabel,
  chatName,
  clientsOf,
  inView,
  matchesChat,
  phoneBook,
  phoneText,
  quoteText,
  sortChats,
  windowUntil,
  withNine,
  type ChannelStatus,
  type Chat,
  type ChatChannel,
  type ChatMessage,
  type ChatSettings,
  type ChatSide,
  type ChatView,
  type PhoneBook,
  type QuickReply,
  type SyncState,
} from "@/domain/partners/office-chat";
import { usableTemplate, type ChatTemplate, type StandardTemplate, type TemplateField } from "@/domain/partners/office-chat-templates";
import type { OfficeClient, OfficeDepartment } from "@/domain/partners/office-clients";
import { folderOptions, hiddenFolders, type DriveClient, type DriveFile, type FolderOption, type OfficeDrive } from "@/domain/partners/office-drive";
import type { OfficeTask } from "@/domain/partners/office-tasks";
import { dateKey } from "@/lib/format";
import type { PartnerContext } from "../auth/partner-session";
import type { ChatWho } from "../partners/chat/store";
import type { DriveAccess } from "../partners/drive";
import { driveAccess } from "./drive";
import { actorOf } from "./http";
import { fieldsOwn, getManyOwn, getOwn, listOfficePeople, listOwn, pageOwn, scopeOf, type PortalScope } from "./scope";

const responsible = (scope: PortalScope) => scope.role === "responsavel";

/** Quem mexe, para o serviço: o autor, se responde pelo escritório e que pastas do DriveInter abre. */
export const whoOf = (ctx: PartnerContext): ChatWho & { access: DriveAccess } => ({ actor: actorOf(ctx), responsible: ctx.role === "responsavel", access: driveAccess(scopeOf(ctx)) });

// ---------------------------------------------------------------------------
// Quem é quem
// ---------------------------------------------------------------------------

/** Pessoa da equipe, ou cliente. */
export interface ChatPerson {
  id: string;
  name: string;
}

const CLIENT_FIELDS = ["tradeName", "legalName", "document", "externalCode", "phone", "contactName", "status"] as const;
type ClientRecord = Pick<OfficeClient, "id" | (typeof CLIENT_FIELDS)[number]>;

export interface ChatDirectory {
  clients: ReadonlyMap<string, ClientRecord>;
  /** Clientes de cada telefone. */
  book: PhoneBook;
  /** Quem atende: só quem consulta não cuida de conversa, e quem saiu do escritório também não. */
  people: ReadonlyMap<string, string>;
}

/** Clientes, telefones e pessoas do escritório: o que dá nome às conversas. Quem lê a lista e a conversa juntas lê isto uma vez. */
export async function chatDirectory(scope: PortalScope): Promise<ChatDirectory> {
  const [clients, appPeople, team] = await Promise.all([
    fieldsOwn<OfficeClient, (typeof CLIENT_FIELDS)[number]>(COLLECTIONS.partnerOfficeClients, scope, [], CLIENT_FIELDS),
    fieldsOwn<AppPerson, "phone" | "clientIds">(COLLECTIONS.partnerAppPeople, scope, [["status", "==", "ativo"]], ["phone", "clientIds"]),
    listOfficePeople(scope, ["ativo"]),
  ]);
  const attendants = team.filter((p) => p.membership.role !== "consulta").map((p) => p.person);
  return { clients: new Map(clients.map((c) => [c.id, c])), book: phoneBook(clients, appPeople), people: new Map(attendants.map((p) => [p.id, p.name])) };
}

const byName = <T extends { name: string }>(rows: T[]): T[] => rows.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

export interface ChatClient extends DriveClient {
  phone?: string;
  contact?: string;
  inactive?: true;
}
export const chatClients = ({ clients }: ChatDirectory): ChatClient[] =>
  byName([...clients.values()].map((c) => ({ id: c.id, name: c.tradeName, legalName: c.legalName, document: c.document, externalCode: c.externalCode, phone: c.phone, contact: c.contactName, ...(c.status === "ativo" ? {} : { inactive: true as const }) })));

// ---------------------------------------------------------------------------
// Os números
// ---------------------------------------------------------------------------

export interface ChannelOption {
  id: string;
  label: string;
  phone: string;
  status: ChannelStatus;
  /** Por que caiu. */
  reason?: string;
  /** Conversas do celular que ainda estão chegando. */
  history?: { state: SyncState; progress: number };
  /** Continua no aplicativo do celular: dá para escrever por lá. */
  onApp?: true;
}

export const channelOption = (c: ChatChannel): ChannelOption => ({
  id: c.id,
  label: channelLabel(c),
  phone: phoneText(c.phone),
  status: c.status,
  reason: c.status === "caiu" ? c.statusReason : undefined,
  history: c.historySync && c.historySync !== "pronta" ? { state: c.historySync, progress: c.historyProgress ?? 0 } : undefined,
  onApp: c.onApp || undefined,
});

/** Todo número que o escritório ligou ou achou na conta da Meta, os ligados primeiro. */
export async function knownNumbers(scope: PortalScope): Promise<ChatChannel[]> {
  const rank: Record<ChannelStatus, number> = { ativo: 0, caiu: 1, desligado: 2 };
  return (await listOwn<ChatChannel>(COLLECTIONS.partnerChatChannels, scope)).sort((a, b) => rank[a.status] - rank[b.status] || channelLabel(a).localeCompare(channelLabel(b), "pt-BR"));
}
/** Números do escritório. O que só foi achado na conta, e ninguém ligou, só interessa aos ajustes. */
export const officeNumbers = async (scope: PortalScope): Promise<ChatChannel[]> => (await knownNumbers(scope)).filter((c) => c.connectedAt);

/** Muda a cada novidade em qualquer número do escritório. Lida antes dos dados: uma novidade no meio só repete a leitura. */
export async function chatPulse(scope: PortalScope): Promise<string> {
  const channels = await fieldsOwn<ChatChannel, "pulse" | "status">(COLLECTIONS.partnerChatChannels, scope, [], ["pulse", "status"]);
  const now = channels.map((c) => `${c.id}:${c.status}:${c.pulse ?? ""}`).sort();
  return createHash("sha256").update(now.join("|")).digest("hex").slice(0, 24);
}

// ---------------------------------------------------------------------------
// Lista
// ---------------------------------------------------------------------------

export interface ChatRow {
  id: string;
  channelId: string;
  name: string;
  /** Como se disca; ausente em quem só tem nome de usuário. */
  phone?: string;
  /** Nomes dos clientes de quem a pessoa fala. */
  clients: string[];
  open: boolean;
  department?: OfficeDepartment;
  assigneeId?: string;
  waitingSince?: string;
  unread: number;
  lastAt?: string;
  lastText?: string;
  lastFrom?: ChatSide;
  /** Só o responsável vê esta. */
  reserved?: true;
}

const ROW_FIELDS = [
  "channelId",
  "phone",
  "username",
  "name",
  "savedName",
  "profileName",
  "linked",
  "unlinked",
  "reserved",
  "personal",
  "oldHidden",
  "live",
  "status",
  "department",
  "assigneeId",
  "waitingSince",
  "unread",
  "lastAt",
  "lastText",
  "lastFrom",
] as const;
type RowRecord = Pick<Chat, "id" | (typeof ROW_FIELDS)[number]>;

/** Os clientes de quem a pessoa fala, por nome. */
const linkedOf = (chat: Pick<Chat, "phone" | "linked" | "unlinked">, dir: ChatDirectory): ChatPerson[] =>
  byName(
    clientsOf(chat, dir.book).flatMap((id) => {
      const c = dir.clients.get(id);
      return c ? [{ id, name: c.tradeName }] : [];
    }),
  );
export const linkedClients = async (scope: PortalScope, chat: Chat): Promise<ChatPerson[]> => linkedOf(chat, await chatDirectory(scope));

/** Quem cuida, se ainda atende. */
const keeperIn = (chat: Pick<Chat, "assigneeId">, dir: ChatDirectory): string | undefined => (chat.assigneeId && dir.people.has(chat.assigneeId) ? chat.assigneeId : undefined);

function rowOf(chat: RowRecord, dir: ChatDirectory): ChatRow {
  return {
    id: chat.id,
    channelId: chat.channelId,
    name: chatName(chat),
    phone: phoneText(chat.phone) || undefined,
    clients: linkedOf(chat, dir).map((c) => c.name),
    open: chat.status === "aberta",
    department: chat.department,
    assigneeId: keeperIn(chat, dir),
    waitingSince: chat.waitingSince,
    unread: chat.unread ?? 0,
    lastAt: chat.lastAt,
    lastText: chat.lastText,
    lastFrom: chat.lastFrom,
    reserved: chat.reserved,
  };
}

export interface ChatQuery {
  view: ChatView;
  /** A busca olha todas as conversas, também as que não cabem nas abas. */
  q?: string;
  department?: OfficeDepartment | "";
  channelId?: string;
  /** Quantas linhas a tela já mostra. */
  limit?: number;
}

export interface ChatList {
  rows: ChatRow[];
  total: number;
  counts: Record<ChatView, number>;
}

/** Conversas que esta pessoa vê: as mais recentes e, de qualquer data, todas as que esperam resposta. */
async function visibleChats(scope: PortalScope, all: boolean): Promise<RowRecord[]> {
  const read = (where: Parameters<typeof fieldsOwn>[2], latest?: { by: "lastAt"; limit: number }) => fieldsOwn<Chat, (typeof ROW_FIELDS)[number]>(COLLECTIONS.partnerChats, scope, where, ROW_FIELDS, latest);
  const found = await (all ? read([["status", "in", ["aberta", "encerrada"]]]) : Promise.all([read([], { by: "lastAt", limit: CHATS_IN_VIEWS }), read([["waitingSince", "!=", ""]])]).then((lists) => lists.flat()));
  return [...new Map(found.map((c) => [c.id, c])).values()].filter((c) => canSeeChat(c, responsible(scope)));
}

/** A lista de uma aba, ou o resultado da busca. */
export async function listChats(scope: PortalScope, query: ChatQuery, directory = chatDirectory(scope)): Promise<ChatList> {
  const q = query.q?.trim() ?? "";
  const [found, dir] = await Promise.all([visibleChats(scope, Boolean(q)), directory]);
  const chats = found
    .filter((c) => (!query.channelId || c.channelId === query.channelId) && (!query.department || c.department === query.department))
    // Quem saiu do escritório não cuida de nada: a conversa volta para "Sem dono".
    .map((c) => ({ ...c, assigneeId: keeperIn(c, dir) }));
  const view = q ? "todas" : query.view;
  const shown = sortChats(q ? chats.filter((c) => matchesChat(c, linkedOf(c, dir).map((l) => l.name), q)) : chats.filter((c) => inView(c, view, scope.partnerUserId)), view);
  return {
    rows: shown.slice(0, query.limit ?? CHAT_PAGE).map((c) => rowOf(c, dir)),
    total: shown.length,
    counts: Object.fromEntries(CHAT_VIEWS.map((v) => [v, chats.filter((c) => inView(c, v, scope.partnerUserId)).length])) as Record<ChatView, number>,
  };
}

export interface ChatSummary {
  toReply: number;
  free: number;
  mine: number;
  /** Desde quando espera quem espera há mais tempo. */
  oldest?: string;
}

/** Resumo da Visão geral: as mesmas contas das abas. */
export async function getChatSummary(scope: PortalScope): Promise<ChatSummary> {
  const [waiting, team] = await Promise.all([
    fieldsOwn<Chat, (typeof ROW_FIELDS)[number]>(COLLECTIONS.partnerChats, scope, [["waitingSince", "!=", ""]], ROW_FIELDS),
    listOfficePeople(scope, ["ativo"]),
  ]);
  const active = new Set(team.filter((p) => p.membership.role !== "consulta").map((p) => p.person.id));
  const chats = waiting.filter((c) => canSeeChat(c, responsible(scope))).map((c) => ({ ...c, assigneeId: c.assigneeId && active.has(c.assigneeId) ? c.assigneeId : undefined }));
  const count = (view: ChatView) => chats.filter((c) => inView(c, view, scope.partnerUserId)).length;
  return { toReply: count("responder"), free: count("livres"), mine: count("minhas"), oldest: sortChats(chats.filter((c) => inView(c, "responder", "")), "responder")[0]?.waitingSince };
}

// ---------------------------------------------------------------------------
// Uma conversa
// ---------------------------------------------------------------------------

export interface ChatDetail extends ChatRow {
  /** Nome dado pelo escritório; ausente = o do celular ou do perfil. */
  ownName?: string;
  /** O nome que vale sem o do escritório. */
  baseName: string;
  username?: string;
  /** Só números, com o código do país: para abrir no celular. */
  dial?: string;
  linked: ChatPerson[];
  /** Até quando dá para escrever livremente; ausente = só com modelo ou pelo celular. */
  windowUntil?: string;
  /** Quando saiu o último modelo, se a pessoa ainda não respondeu a ele. */
  templateAt?: string;
  /** Não recebe envio em lote. */
  noBatch?: true;
  /** Mensagens de antes de ligar o número que a equipe ainda não vê. */
  oldHidden?: true;
  /** Já houve alguma mensagem com esta pessoa. */
  started: boolean;
}

export interface ChatFileView {
  /** fora: excluído do DriveInter, ou numa pasta que esta pessoa não abre. */
  state: "chegando" | "pronto" | "falhou" | "fora";
  name?: string;
  mime?: string;
  size?: number;
  voice?: true;
  /** Por que não veio, ou o que falta para vir. */
  error?: string;
  /** Está no DriveInter, guardado daqui ou mandado de lá. */
  inDrive?: true;
}

export interface MessageView extends Pick<ChatMessage, "id" | "at" | "from" | "kind" | "text" | "byName" | "byPhone" | "auto" | "reactions" | "state" | "error" | "deliveredAt" | "readAt" | "forwarded" | "history" | "editedAt" | "deletedAt" | "deletedBy" | "batchId"> {
  byId?: string;
  /** Só nas que esta pessoa escreveu: a tela reconhece a que ela mesma ainda está mandando. */
  requestId?: string;
  file?: ChatFileView;
  /** Mensagem respondida. `id` ausente: não está mais aqui. */
  quote?: { id?: string; from?: ChatSide; text: string };
  /** Nome do modelo que a levou. */
  template?: string;
  /** Há um texto de antes (editada ou apagada) que o responsável pode abrir. */
  hasOriginal?: true;
  /** Dá para responder citando. */
  quotable?: true;
  task?: { id: string; title: string; dueMonth: string; clientId?: string; done: boolean };
}

export interface MessagePage {
  messages: MessageView[];
  /** De onde vêm as mais antigas; ausente = é o começo da conversa. */
  before?: string;
}

/** Leituras seguidas à procura de uma página cheia, quando parte das mensagens não é para esta pessoa. */
const MAX_READS = 20;

async function readMessages(scope: PortalScope, chat: Chat, limit: number, before?: string): Promise<{ rows: ChatMessage[]; before?: string }> {
  const rows: ChatMessage[] = [];
  let from = before;
  for (let i = 0; i < MAX_READS; i++) {
    const page = await pageOwn<ChatMessage>(COLLECTIONS.partnerChatMessages, scope, [["chatId", "==", chat.id]], "at", limit, from);
    rows.push(...page.rows.filter((m) => canSeeMessage(chat, m, responsible(scope))));
    from = page.before;
    if (!from || rows.length >= limit) break;
  }
  return { rows: rows.sort(byTime), before: from };
}

export async function chatMessages(scope: PortalScope, chat: Chat, before?: string): Promise<MessagePage> {
  const page = await readMessages(scope, chat, CHAT_MESSAGES_PAGE, before);
  return { messages: await messageViews(scope, chat, page.rows), before: page.before };
}

/** As mensagens como a tela as mostra, com o que cada uma cita, o arquivo e a tarefa que nasceu dela. */
export async function messageViews(scope: PortalScope, chat: Chat, rows: readonly ChatMessage[]): Promise<MessageView[]> {
  const here = new Map(rows.flatMap((m) => (m.wamid ? [[m.wamid, m] as const] : [])));
  const away = [...new Set(rows.flatMap((m) => (m.quote && !here.has(m.quote) ? [m.quote] : [])))];
  const unique = (ids: (string | undefined)[]) => [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const quoted = away.length ? listOwn<ChatMessage>(COLLECTIONS.partnerChatMessages, scope, [["chatId", "==", chat.id], ["wamid", "in", away]]) : Promise.resolve([]);
  const [cited, files, drive, tasks] = await Promise.all([
    quoted,
    quoted.then((more) => getManyOwn<DriveFile>(COLLECTIONS.partnerFiles, scope, unique([...rows, ...more].map((m) => (m.deletedAt ? undefined : m.file?.id))))),
    getOwn<OfficeDrive>(COLLECTIONS.partnerDrives, scope, scope.officeId),
    scope.submodules.has("tarefas") ? getManyOwn<OfficeTask>(COLLECTIONS.partnerTasks, scope, unique(rows.map((m) => m.taskId))) : [],
  ]);
  for (const m of cited) if (m.wamid && canSeeMessage(chat, m, responsible(scope))) here.set(m.wamid, m);
  const hidden = hiddenFolders(drive?.folders ?? [], driveAccess(scope).restricted);
  const fileById = new Map(files.map((f) => [f.id, f]));
  const taskById = new Map(tasks.map((t) => [t.id, t]));

  const fileOf = (m: ChatMessage) => (m.file && !m.deletedAt ? fileView(m.file, m.file.id ? fileById.get(m.file.id) : undefined, hidden) : undefined);

  const quoteOf = (m: ChatMessage): MessageView["quote"] => {
    if (!m.quote) return undefined;
    const q = here.get(m.quote);
    return q ? { id: q.id, from: q.from === "cliente" ? "cliente" : "escritorio", text: quoteText(q, fileOf(q)?.name) } : { text: "Mensagem anterior" };
  };
  return rows.map((m) => {
    const task = m.taskId ? taskById.get(m.taskId) : undefined;
    return {
      id: m.id,
      at: m.at,
      from: m.from,
      kind: m.kind,
      text: m.deletedAt ? "" : m.text,
      byId: m.byId,
      requestId: m.byId === scope.partnerUserId ? m.requestId : undefined,
      byName: m.byName,
      byPhone: m.byPhone,
      auto: m.auto,
      reactions: m.reactions,
      state: m.state,
      error: m.error,
      deliveredAt: m.deliveredAt,
      readAt: m.readAt,
      forwarded: m.forwarded,
      history: m.history,
      editedAt: m.editedAt,
      deletedAt: m.deletedAt,
      deletedBy: m.deletedBy,
      batchId: m.batchId,
      file: fileOf(m),
      quote: quoteOf(m),
      template: m.template?.title,
      hasOriginal: responsible(scope) && m.original !== undefined ? true : undefined,
      quotable: m.wamid && !m.deletedAt ? true : undefined,
      task: task && { id: task.id, title: task.title, dueMonth: task.dueMonth, clientId: task.clientId, done: task.status === "concluida" },
    };
  });
}

/** Aberto na conversa (`conversa`) ou guardado no DriveInter (`ativo`), fora das pastas que a pessoa não vê. */
const openable = (file: DriveFile | undefined, hidden: readonly string[]): boolean => file?.status === "conversa" || (file?.status === "ativo" && !hidden.includes(file.folder));

function fileView(f: NonNullable<ChatMessage["file"]>, file: DriveFile | undefined, hidden: readonly string[]): ChatFileView {
  if (f.state !== "pronto") return { state: f.state, name: f.name, mime: f.mime, size: f.size, voice: f.voice, error: f.error };
  // O nome também conta o que é: "Retirada dos sócios.pdf". Do que já não existe não se sabe em que pasta estava.
  if (!openable(file, hidden)) return { state: "fora", name: !hidden.length || (file && !hidden.includes(file.folder)) ? f.name : undefined };
  return { state: "pronto", name: f.name ?? file?.name, mime: f.mime ?? file?.mimeType, size: f.size ?? file?.size, voice: f.voice, inDrive: file?.status === "ativo" ? true : undefined };
}

/** A conversa pelo id, se esta pessoa a vê; senão null, sem dizer se existe. */
export async function findChat(scope: PortalScope, id: string): Promise<Chat | null> {
  const chat = await getOwn<Chat>(COLLECTIONS.partnerChats, scope, id);
  return chat && canSeeChat(chat, responsible(scope)) ? chat : null;
}

function chatDetail(scope: PortalScope, chat: Chat, dir: ChatDirectory): ChatDetail {
  const until = windowUntil(chat, new Date());
  return {
    ...rowOf(chat, dir),
    ownName: chat.name,
    baseName: chatName({ ...chat, name: undefined }),
    username: chat.username,
    dial: chat.phone && withNine(chat.phone),
    linked: linkedOf(chat, dir),
    windowUntil: until?.toISOString(),
    ...(chat.templateAt && chat.templateAt > (chat.lastInboundAt ?? "") ? { templateAt: chat.templateAt } : {}),
    noBatch: chat.noBatch,
    oldHidden: chat.oldHidden && responsible(scope) ? true : undefined,
    started: Boolean(chat.lastAt),
  };
}

export interface OpenChat extends MessagePage {
  chat: ChatDetail;
}

/** A conversa e as mensagens mais novas dela. null = não existe, ou não é para esta pessoa. */
export async function getChat(scope: PortalScope, id: string, directory = chatDirectory(scope)): Promise<OpenChat | null> {
  const [chat, dir] = await Promise.all([findChat(scope, id), directory]);
  return chat && { chat: chatDetail(scope, chat, dir), ...(await chatMessages(scope, chat)) };
}

/** Uma mensagem que esta pessoa acabou de escrever, como a tela a mostra. */
export async function ownMessage(scope: PortalScope, message: ChatMessage): Promise<MessageView> {
  const chat = await getOwn<Chat>(COLLECTIONS.partnerChats, scope, message.chatId);
  const [view] = chat ? await messageViews(scope, chat, [message]) : [];
  return view;
}

/** O que mudou desde a última leitura da tela. */
export interface ChatNews {
  pulse: string;
  /** Ausentes: nada mudou. */
  list?: ChatList;
  channels?: ChannelOption[];
  /** A conversa aberta na tela; null = não existe mais, ou deixou de ser para esta pessoa. */
  open?: OpenChat | null;
  /** Só quando a tela pede. */
  home?: ChatHome;
}

/** A tela pergunta de tempos em tempos: com o mesmo `pulse`, a resposta é curta e barata. */
export async function chatNews(scope: PortalScope, query: ChatQuery & { chatId?: string; pulse?: string; home?: boolean }): Promise<ChatNews> {
  const pulse = await chatPulse(scope);
  if (query.pulse === pulse) return { pulse };
  const directory = chatDirectory(scope);
  const [list, channels, open, home] = await Promise.all([
    listChats(scope, query, directory),
    officeNumbers(scope),
    query.chatId ? getChat(scope, query.chatId, directory) : undefined,
    query.home ? getChatHome(scope, directory) : undefined,
  ]);
  return { pulse, list, channels: channels.map(channelOption), ...(open === undefined ? {} : { open }), ...(home ? { home } : {}) };
}

/** O arquivo de uma mensagem que esta pessoa vê. O de mensagem apagada, só para o responsável que abriu o que ela dizia: isso fica registrado. */
export async function findChatFile(scope: PortalScope, messageId: string): Promise<DriveFile | null> {
  const message = await getOwn<ChatMessage>(COLLECTIONS.partnerChatMessages, scope, messageId);
  const chat = message && (await findChat(scope, message.chatId));
  if (!message?.file?.id || !chat || !canSeeMessage(chat, message, responsible(scope)) || (message.deletedAt && !(responsible(scope) && message.shownTo?.includes(scope.partnerUserId)))) return null;
  const [file, drive] = await Promise.all([getOwn<DriveFile>(COLLECTIONS.partnerFiles, scope, message.file.id), getOwn<OfficeDrive>(COLLECTIONS.partnerDrives, scope, scope.officeId)]);
  if (!file || !openable(file, hiddenFolders(drive?.folders ?? [], driveAccess(scope).restricted))) return null;
  // O nome e o tipo com que chegou: guardado no DriveInter, ele pode ter sido renomeado.
  return { ...file, name: message.file.name ?? file.name, mimeType: message.file.mime ?? file.mimeType };
}

/** Nome do arquivo de uma mensagem apagada, para o responsável que abriu o que ela dizia. */
export async function deletedFile(scope: PortalScope, messageId: string): Promise<ChatFileView | undefined> {
  const file = await findChatFile(scope, messageId);
  return file ? { state: "pronto", name: file.name, mime: file.mimeType, size: file.size } : undefined;
}

// ---------------------------------------------------------------------------
// O que a tela usa em volta
// ---------------------------------------------------------------------------

export interface TemplateOption {
  id: string;
  /** Números da conta em que ele vale. */
  channelIds: string[];
  title: string;
  body: string;
  footer?: string;
  fields: TemplateField[];
  withFile: boolean;
  /** Divulgação: a Meta cobra mais por ele. */
  promotional: boolean;
  standard?: StandardTemplate;
}

/** Os modelos que dá para mandar agora. */
export function templateOptions(templates: readonly ChatTemplate[], channels: readonly ChatChannel[]): TemplateOption[] {
  return templates
    .filter((t) => usableTemplate(t, t.header === "documento"))
    .map((t) => ({
      id: t.id,
      channelIds: channels.filter((c) => c.wabaId === t.wabaId).map((c) => c.id),
      title: t.title,
      body: t.body,
      footer: t.footer,
      fields: t.fields,
      withFile: t.header === "documento",
      promotional: t.category === "divulgacao",
      standard: t.standard,
    }))
    .sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
}

export interface ChatHome {
  today: string;
  me: string;
  responsible: boolean;
  channels: ChannelOption[];
  people: ChatPerson[];
  clients: ChatClient[];
  quickReplies: QuickReply[];
  templates: TemplateOption[];
  /** Pastas para guardar um arquivo; vazio sem o DriveInter. */
  folders: FolderOption[];
}

/** O que toda conversa usa: números, pessoas, clientes, respostas prontas, modelos e pastas. */
export async function getChatHome(scope: PortalScope, directory = chatDirectory(scope)): Promise<ChatHome> {
  const [channels, dir, settings, templates, drive] = await Promise.all([
    officeNumbers(scope),
    directory,
    getOwn<ChatSettings>(COLLECTIONS.partnerChatSettings, scope, scope.officeId),
    listOwn<ChatTemplate>(COLLECTIONS.partnerChatTemplates, scope, [["status", "==", "aprovado"]]),
    scope.submodules.has("documentos") ? getOwn<OfficeDrive>(COLLECTIONS.partnerDrives, scope, scope.officeId) : null,
  ]);
  const { restricted } = driveAccess(scope);
  const hidden = hiddenFolders(drive?.folders ?? [], restricted);
  return {
    today: dateKey(new Date()),
    me: scope.partnerUserId,
    responsible: responsible(scope),
    channels: channels.map(channelOption),
    people: byName([...dir.people].map(([id, name]) => ({ id, name }))),
    clients: chatClients(dir),
    quickReplies: settings?.quickReplies ?? [],
    templates: templateOptions(templates, channels),
    folders: scope.submodules.has("documentos") ? folderOptions((drive?.folders ?? []).filter((f) => !hidden.includes(f.id)), restricted) : [],
  };
}
