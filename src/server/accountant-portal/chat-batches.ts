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
  BATCH_ITEMS_PAGE,
  foldersToSend,
  periodText,
  type BatchFilter,
  type BatchFolder,
  type BatchItemState,
  type BatchKind,
  type BatchStatus,
  type ChatBatch,
  type ChatBatchItem,
} from "@/domain/partners/office-chat-batch";
import { plain, tagsInUse, type OfficeClient } from "@/domain/partners/office-clients";
import { folderLabel, folderOptions, hiddenFolders, type DriveFile, type DriveFolder, type FolderOption, type OfficeDrive } from "@/domain/partners/office-drive";
import type { ChatTemplate } from "@/domain/partners/office-chat-templates";
import { dateKey } from "@/lib/format";
import { BusinessError } from "../auth/errors";
import type { PartnerContext } from "../auth/partner-session";
import { reviewBatch, type BatchReview, type BatchSource } from "../partners/chat/batches";
import { channelOption, officeNumbers, templateOptions, whoOf, type ChannelOption, type TemplateOption } from "./chat";
import { driveAccess, type DriveClientOption } from "./drive";
import { fieldsOwn, firstOwn, getManyOwn, getOwn, listOwn, pageOwn, scopeOf, sumsOwn, type PortalScope } from "./scope";

export type { BatchReview, BatchSource };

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
  /** Sem confirmação: podem ter chegado. */
  unsure: number;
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
  unsure: b.unsure ?? 0,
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
    const hidden = Boolean(chats && (i.reserved || chat?.reserved || chat?.personal));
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

/** Onde um envio começa: o que falta mandar e o que a janela de enviar arquivos do DriveInter precisa. */
export interface BatchStart {
  today: string;
  channels: ChannelOption[];
  clients: DriveClientOption[];
  /** Pastas do DriveInter que vão em lote: as reservadas, não. */
  folders: FolderOption[];
  own: DriveFolder[];
  /** O que há para mandar nos últimos meses, por pasta. */
  suggestions: BatchFolder[];
}

/** Meses em que se procura o que falta mandar: o corrente e os dois anteriores. */
const MONTHS_BACK = 2;
const FILE_FIELDS = ["folder", "competence", "clientId", "fromClient", "wa"] as const;

export async function getBatchStart(scope: PortalScope): Promise<BatchStart> {
  const today = dateKey(new Date());
  const months = Array.from({ length: MONTHS_BACK + 1 }, (_, i) => addMonths(monthOf(today), -i));
  const [channels, clients, drive, files] = await Promise.all([
    officeNumbers(scope),
    fieldsOwn<OfficeClient, "tradeName" | "legalName" | "document" | "externalCode" | "phone" | "status">(COLLECTIONS.partnerOfficeClients, scope, [], ["tradeName", "legalName", "document", "externalCode", "phone", "status"]),
    getOwn<OfficeDrive>(COLLECTIONS.partnerDrives, scope, scope.officeId),
    fieldsOwn<DriveFile, (typeof FILE_FIELDS)[number]>(COLLECTIONS.partnerFiles, scope, [["status", "==", "ativo"], ["competence", "in", months]], FILE_FIELDS),
  ]);
  const hidden = hiddenFolders(drive?.folders ?? [], false);
  const own = (drive?.folders ?? []).filter((f) => !hidden.includes(f.id));
  const active = new Set(clients.filter((c) => c.status === "ativo").map((c) => c.id));
  return {
    today,
    channels: channels.filter((c) => c.status === "ativo").map(channelOption),
    clients: clients
      .map((c) => ({ id: c.id, name: c.tradeName, legalName: c.legalName, document: c.document, externalCode: c.externalCode, phone: c.phone, ...(c.status === "ativo" ? {} : { inactive: true }) }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    folders: folderOptions(own, false),
    own,
    suggestions: foldersToSend(files.filter((f) => active.has(f.clientId ?? "")), hidden),
  };
}

/** Cliente entre os que podem receber um aviso. */
export type NoticeClient = { id: string; name: string } & Pick<OfficeClient, "status" | "taxRegime" | "tags">;

/** Tudo o que se confere antes de mandar. */
export interface BatchSetup {
  /** Números ligados, e o que manda este envio, se ninguém trocar. */
  channels: ChannelOption[];
  channelId: string;
  /** "Fiscal de novembro de 2026", quando os documentos vêm de uma pasta. */
  folder?: string;
  /** Modelos aprovados que servem para ele, com os números que os têm. */
  templates: TemplateOption[];
  /** Num aviso, para escolher quem recebe. */
  clients: NoticeClient[];
  tags: string[];
  review: BatchReview;
}

/**
 * `from`: de onde vêm os documentos; sem ele, é um aviso. Manda o número do último envio, se ainda estiver ligado. Sem
 * número ligado, ou com a pasta trocada, volta só o motivo.
 */
export async function getBatchSetup(ctx: PartnerContext, from?: BatchSource): Promise<BatchSetup | { problem: string }> {
  const scope = scopeOf(ctx);
  const [numbers, last] = await Promise.all([officeNumbers(scope), pageOwn<ChatBatch>(COLLECTIONS.partnerChatBatches, scope, [], "createdAt", 1)]);
  const channels = numbers.filter((c) => c.status === "ativo");
  const channel = channels.find((c) => c.id === last.rows[0]?.channelId) ?? channels[0];
  if (!channel) return { problem: "Nenhum número do escritório está ligado no ConnectInter." };
  try {
    const [review, templates, clients, drive] = await Promise.all([
      reviewBatch(scope.officeId, { channelId: channel.id, ...(from ? { kind: "documentos", from } : { kind: "aviso" }) }, whoOf(ctx)),
      listOwn<ChatTemplate>(COLLECTIONS.partnerChatTemplates, scope, [["status", "==", "aprovado"]]),
      from ? [] : fieldsOwn<OfficeClient, "tradeName" | "taxRegime" | "tags" | "status">(COLLECTIONS.partnerOfficeClients, scope, [["status", "==", "ativo"]], ["tradeName", "taxRegime", "tags", "status"]),
      from && "folder" in from ? getOwn<OfficeDrive>(COLLECTIONS.partnerDrives, scope, scope.officeId) : null,
    ]);
    return {
      channels: channels.map(channelOption),
      channelId: channel.id,
      folder: from && "folder" in from ? `${folderLabel(from.folder, drive?.folders ?? [])} de ${periodText(from.competence)}` : undefined,
      templates: templateOptions(templates, channels).filter((t) => t.channelIds.length && t.withFile === Boolean(from)),
      clients: clients.map(({ id, tradeName, taxRegime, tags, status }) => ({ id, name: tradeName, taxRegime, tags, status })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
      tags: tagsInUse(clients),
      review,
    };
  } catch (error) {
    if (error instanceof BusinessError) return { problem: error.message };
    throw error;
  }
}
