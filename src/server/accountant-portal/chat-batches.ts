/**
 * Portal do Contador — ConnectInter: o que as telas de envio em lote leem (seção 8.9). A lista dos envios, o andamento de
 * um deles, a planilha e o que há para mandar.
 */
import { COLLECTIONS } from "@/domain/types";
import { addMonths, monthOf } from "@/domain/partners/bank-calendar";
import { canSeeChat, phoneText, type Chat } from "@/domain/partners/office-chat";
import {
  BATCH_FILTERS,
  BATCH_FILTER_STATES,
  foldersToSend,
  type BatchFilter,
  type BatchFolder,
  type BatchItemState,
  type BatchKind,
  type BatchStatus,
  type ChatBatch,
  type ChatBatchItem,
} from "@/domain/partners/office-chat-batch";
import { plain, tagsInUse, type OfficeClient, type TaxRegime } from "@/domain/partners/office-clients";
import { folderOptions, hiddenFolders, type DriveFile, type DriveFolder, type FolderOption, type OfficeDrive } from "@/domain/partners/office-drive";
import type { ChatTemplate } from "@/domain/partners/office-chat-templates";
import { dateKey } from "@/lib/format";
import { channelOption, officeNumbers, templateOptions, type ChannelOption, type TemplateOption } from "./chat";
import { driveAccess } from "./drive";
import { fieldsOwn, firstOwn, getManyOwn, getOwn, listOwn, pageOwn, sumsOwn, type PortalScope } from "./scope";

const responsible = (scope: PortalScope) => scope.role === "responsavel";

// ---------------------------------------------------------------------------
// A lista dos envios
// ---------------------------------------------------------------------------

export interface BatchView {
  id: string;
  channelId: string;
  kind: BatchKind;
  title: string;
  status: BatchStatus;
  createdAt: string;
  byName: string;
  /** Quando sai, ou quando continua. */
  nextAt?: string;
  reason?: string;
  total: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  finishedAt?: string;
  endedByName?: string;
}

const batchView = (b: ChatBatch): BatchView => ({
  id: b.id,
  channelId: b.channelId,
  kind: b.kind,
  title: b.title,
  status: b.status,
  createdAt: b.createdAt,
  byName: b.createdByName,
  nextAt: b.status === "agendado" || b.status === "enviando" ? b.nextAt : undefined,
  reason: b.status === "parado" || b.status === "agendado" ? b.reason : undefined,
  total: b.total,
  sent: b.sent,
  delivered: b.delivered,
  read: b.read,
  failed: b.failed,
  finishedAt: b.finishedAt,
  endedByName: b.endedByName,
});

export const BATCHES_PAGE = 20;

/** Os envios do escritório, do mais novo para o mais antigo. `before`, na volta, é de onde continua. */
export async function listBatches(scope: PortalScope, before?: string): Promise<{ rows: BatchView[]; before?: string }> {
  const page = await pageOwn<ChatBatch>(COLLECTIONS.partnerChatBatches, scope, [], "createdAt", BATCHES_PAGE, before);
  return { rows: page.rows.map(batchView), before: page.before };
}

// ---------------------------------------------------------------------------
// Um envio
// ---------------------------------------------------------------------------

export interface BatchItemView {
  id: string;
  clientName: string;
  contactName: string;
  phone?: string;
  /** Documento ou aviso, como foi escrito. */
  title: string;
  state: BatchItemState;
  error?: string;
  sentAt?: string;
  deliveredAt?: string;
  readAt?: string;
  /** Para abrir a conversa; ausente se ela não é para esta pessoa. */
  chatId?: string;
}

export interface BatchDetail {
  batch: BatchView;
  counts: Record<BatchFilter, number>;
  rows: BatchItemView[];
  /** Linhas do recorte escolhido. */
  total: number;
  page: number;
}

export const BATCH_ITEMS_PAGE = 50;

export interface BatchRowsQuery {
  filter?: BatchFilter;
  q?: string;
  page?: number;
}

/** Reservada: só o responsável sabe com quem foi e o que era. */
const RESERVED = "Conversa reservada";

async function itemViews(scope: PortalScope, items: readonly ChatBatchItem[]): Promise<BatchItemView[]> {
  const chats = responsible(scope) ? null : new Map((await getManyOwn<Chat>(COLLECTIONS.partnerChats, scope, [...new Set(items.map((i) => i.chatId))])).map((c) => [c.id, c]));
  return items.map((i) => {
    const chat = chats?.get(i.chatId);
    const { id, state, error, sentAt, deliveredAt, readAt } = i;
    // A conversa que ainda não começou (a mensagem está na fila) não é segredo; a marcada pelo responsável é.
    const hidden = Boolean(chat && (chat.reserved || chat.personal));
    if (hidden) return { id, state, error, sentAt, deliveredAt, readAt, clientName: RESERVED, contactName: "", title: "" };
    const visible = chats ? Boolean(chat && canSeeChat(chat, false)) : true;
    return { id, state, error, sentAt, deliveredAt, readAt, clientName: i.clientName, contactName: i.contactName, phone: phoneText(i.phone) || undefined, title: i.title, chatId: visible ? i.chatId : undefined };
  });
}

/** O andamento e uma página das mensagens. null = o envio não existe. A tela repete enquanto ele não termina. */
export async function getBatch(scope: PortalScope, id: string, { filter, q, page = 1 }: BatchRowsQuery = {}): Promise<BatchDetail | null> {
  const batch = await getOwn<ChatBatch>(COLLECTIONS.partnerChatBatches, scope, id);
  if (!batch) return null;
  const own: [string, "==", string][] = [["batchId", "==", id]];
  const sums = await sumsOwn(COLLECTIONS.partnerChatBatchItems, scope, own, "order", ["state"]);
  const countOf = (state: BatchItemState) => sums.filter((s) => s.state === state).reduce((n, s) => n + s.count, 0);
  const counts = Object.fromEntries(BATCH_FILTERS.map((f) => [f, BATCH_FILTER_STATES[f].reduce((n, s) => n + countOf(s), 0)])) as Record<BatchFilter, number>;
  const states: [string, "in", string[]][] = filter ? [["state", "in", [...BATCH_FILTER_STATES[filter]]]] : [];
  const search = (q ?? "").trim();
  const read = (limit: number, from?: number) => firstOwn<ChatBatchItem>(COLLECTIONS.partnerChatBatchItems, scope, [...own, ...states], "order", limit, from);

  let items: ChatBatchItem[];
  let total = filter ? counts[filter] : batch.total;
  let at = Math.max(1, Math.min(page, Math.ceil(total / BATCH_ITEMS_PAGE) || 1));
  if (search) {
    const found = await matching(scope, await read(batch.total), search);
    total = found.length;
    at = Math.max(1, Math.min(page, Math.ceil(total / BATCH_ITEMS_PAGE) || 1));
    items = found.slice((at - 1) * BATCH_ITEMS_PAGE, at * BATCH_ITEMS_PAGE);
  } else if (filter) items = (await read(at * BATCH_ITEMS_PAGE)).slice((at - 1) * BATCH_ITEMS_PAGE);
  // Sem recorte, a ordem não tem buracos: dá para ir direto à página.
  else items = await read(BATCH_ITEMS_PAGE, (at - 1) * BATCH_ITEMS_PAGE);
  return { batch: batchView(batch), counts, rows: await itemViews(scope, items), total, page: at };
}

/** Por cliente, contato e documento, com as palavras em qualquer ordem, ou pelo telefone. Só acha o que a pessoa pode ler. */
async function matching(scope: PortalScope, items: readonly ChatBatchItem[], q: string): Promise<ChatBatchItem[]> {
  const views = await itemViews(scope, items);
  const words = q.split(/\s+/).map(plain);
  const digits = /^\d{4,}$/.test(plain(q)) ? plain(q) : null;
  return items.filter((_, i) => {
    const { clientName, contactName, title, phone } = views[i];
    const text = plain([clientName, contactName, title].join(" "));
    return words.every((w) => text.includes(w)) || Boolean(digits && phone && plain(phone).includes(digits));
  });
}

export interface BatchSheetRow extends BatchItemView {
  fileName?: string;
}

/** Tudo o que a planilha do envio leva, na ordem em que saiu. */
export async function batchSheetRows(scope: PortalScope, id: string): Promise<{ batch: BatchView; rows: BatchSheetRow[] } | null> {
  const batch = await getOwn<ChatBatch>(COLLECTIONS.partnerChatBatches, scope, id);
  if (!batch) return null;
  const items = await firstOwn<ChatBatchItem>(COLLECTIONS.partnerChatBatchItems, scope, [["batchId", "==", id]], "order", batch.total);
  const [views, unseen] = await Promise.all([itemViews(scope, items), unseenFiles(scope, items)]);
  return { batch: batchView(batch), rows: views.map((v, i) => ({ ...v, fileName: v.contactName && !unseen.has(items[i].fileId ?? "") ? items[i].fileName : undefined })) };
}

/** Arquivos em pasta que esta pessoa não abre: o nome deles também conta o que são. */
async function unseenFiles(scope: PortalScope, items: readonly ChatBatchItem[]): Promise<ReadonlySet<string>> {
  const drive = await getOwn<OfficeDrive>(COLLECTIONS.partnerDrives, scope, scope.officeId);
  const hidden = hiddenFolders(drive?.folders ?? [], driveAccess(scope).restricted);
  if (!hidden.length) return new Set();
  const files = await getManyOwn<DriveFile>(COLLECTIONS.partnerFiles, scope, [...new Set(items.flatMap((i) => i.fileId ?? []))]);
  return new Set(files.filter((f) => hidden.includes(f.folder)).map((f) => f.id));
}

// ---------------------------------------------------------------------------
// Envio novo
// ---------------------------------------------------------------------------

export interface BatchClient {
  id: string;
  name: string;
  legalName?: string;
  document?: string;
  externalCode?: string;
  regime?: TaxRegime;
  tags: string[];
  inactive?: boolean;
}

export interface BatchHome {
  today: string;
  channels: ChannelOption[];
  templates: TemplateOption[];
  clients: BatchClient[];
  tags: string[];
  /** Pastas do DriveInter que esta pessoa abre. */
  folders: FolderOption[];
  own: DriveFolder[];
  /** O que há para mandar nos últimos meses, por pasta. */
  suggestions: BatchFolder[];
}

/** Meses em que se procura o que falta mandar: o corrente e os dois anteriores. */
const MONTHS_BACK = 2;
const CLIENT_FIELDS = ["tradeName", "legalName", "document", "externalCode", "taxRegime", "tags", "status"] as const;
const FILE_FIELDS = ["folder", "competence", "clientId", "fromClient", "wa"] as const;

export async function getBatchHome(scope: PortalScope): Promise<BatchHome> {
  const today = dateKey(new Date());
  const months = Array.from({ length: MONTHS_BACK + 1 }, (_, i) => addMonths(monthOf(today), -i));
  const [channels, templates, clients, drive, files] = await Promise.all([
    officeNumbers(scope),
    listOwn<ChatTemplate>(COLLECTIONS.partnerChatTemplates, scope, [["status", "==", "aprovado"]]),
    fieldsOwn<OfficeClient, (typeof CLIENT_FIELDS)[number]>(COLLECTIONS.partnerOfficeClients, scope, [], CLIENT_FIELDS),
    getOwn<OfficeDrive>(COLLECTIONS.partnerDrives, scope, scope.officeId),
    fieldsOwn<DriveFile, (typeof FILE_FIELDS)[number]>(COLLECTIONS.partnerFiles, scope, [["status", "==", "ativo"], ["competence", "in", months]], FILE_FIELDS),
  ]);
  const { restricted } = driveAccess(scope);
  const hidden = hiddenFolders(drive?.folders ?? [], restricted);
  const own = (drive?.folders ?? []).filter((f) => !hidden.includes(f.id));
  const active = new Set(clients.filter((c) => c.status === "ativo").map((c) => c.id));
  return {
    today,
    channels: channels.map(channelOption),
    templates: templateOptions(templates, channels),
    clients: clients
      .map((c) => ({ id: c.id, name: c.tradeName, legalName: c.legalName, document: c.document, externalCode: c.externalCode, regime: c.taxRegime, tags: c.tags ?? [], ...(c.status === "ativo" ? {} : { inactive: true }) }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    tags: tagsInUse(clients.filter((c) => c.status === "ativo")),
    folders: folderOptions(own, restricted),
    own,
    suggestions: foldersToSend(files.filter((f) => active.has(f.clientId ?? "")), hidden),
  };
}
