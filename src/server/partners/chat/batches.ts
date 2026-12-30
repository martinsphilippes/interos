import "server-only";
/**
 * Portal do Contador — ConnectInter (seção 8.9): o envio em lote. A revisão diz quem recebe o quê; o pedido de mandar a
 * refaz no servidor; e o envio anda sozinho, em rodadas com prazo, mesmo com a tela fechada. Uma mensagem por arquivo, e as
 * de uma pessoa na ordem. Nada é mandado duas vezes: cada linha é reservada antes de falar com a Meta.
 */
import { COLLECTIONS } from "@/domain/types";
import { DEFAULT_DAILY_LIMIT, MAX_FAILURES_IN_A_ROW, dailyRoom, refusalKind } from "@/domain/boleto-send";
import type { AppPerson } from "@/domain/partners/client-app";
import { CHAT_PRICES, CHAT_TEXT_MAX, phoneBook, phoneKey, phoneToWrite, usageId, windowUntil, type Chat, type ChatChannel, type ChatMessage, type ChatUsage } from "@/domain/partners/office-chat";
import {
  BATCH_MAX,
  BATCH_TITLE_MAX,
  DOCUMENT_TITLE_MAX,
  NO_BATCH,
  attemptOutcome,
  batchAuto,
  batchFileProblem,
  batchValues,
  contactFinder,
  draftDocuments,
  draftNotice,
  goodTime,
  joinNames,
  lineProblem,
  nextMorning,
  offReason,
  periodText,
  type BatchContact,
  type BatchDraft,
  type BatchKind,
  type ChatBatch,
  type ChatBatchItem,
} from "@/domain/partners/office-chat-batch";
import { TEMPLATE_LANGUAGE, currentStandard, standardTemplate, templateText, usableTemplate, type ChatTemplate, type ChatTemplateCategory, type StandardTemplate, type TemplateField } from "@/domain/partners/office-chat-templates";
import type { OfficeClient } from "@/domain/partners/office-clients";
import { hiddenFolders, isDriveCompetence, reservedFolders, type DriveFile, type OfficeDrive } from "@/domain/partners/office-drive";
import type { PartnerOffice } from "@/domain/partners/types";
import { WHATSAPP_CAPTION_MAX, attachmentMimeType } from "@/domain/whatsapp-media";
import { dateKey, formatDateTime, formatDecimal } from "@/lib/format";
import { clip } from "@/lib/text";
import { BusinessError } from "../../auth/error-classes";
import { ORG_ID, getById, getManyByIds, list, newId, orgQuery, stripUndefined, updateMany } from "../../db";
import { FieldValue, docdb } from "../../docdb";
import type { DriveAccess } from "../drive";
import { noticeOffice } from "../notices";
import type { PartnerActor } from "../service";
import { auditChat, readyChannel } from "./channels";
import { bytesOf, deliver } from "./send";
import { applyState, newsOf } from "./states";
import { batchRef, chatModuleOn, entityOf, holdContact, itemRef, lockChat, messageRef, newMessage, stableId, touch, writeChat, writeMessage, type ChatWho } from "./store";
import { accountTemplates } from "./templates";

type Sender = ChatWho & { access: DriveAccess };
const PAGE = "/portal-contador/conversas/envios";
export const BATCH_NOT_FOUND = "Envio não encontrado. Recarregue a página.";
const REVIEW_AGAIN = "Algo mudou desde a revisão";

// ---------------------------------------------------------------------------
// O texto
// ---------------------------------------------------------------------------

/** O texto do envio. Sem `id`, o modelo ainda não foi aprovado: só recebe quem escreveu nas últimas 24 horas. */
export interface BatchModel {
  id?: string;
  name: string;
  language: string;
  title: string;
  body: string;
  footer?: string;
  fields: TemplateField[];
  category: ChatTemplateCategory;
  problem?: string;
}

const STANDARD_OF: Record<BatchKind, StandardTemplate> = { documentos: "documento", aviso: "aviso" };

const statusProblem = (t: Pick<ChatTemplate, "title" | "status">): string =>
  t.status === "analise" ? `A Meta ainda está analisando o modelo “${t.title}”.` : t.status === "recusado" ? `A Meta recusou o modelo “${t.title}”.` : `O modelo “${t.title}” está ${t.status === "pausado" ? "pausado" : "desligado"} na Meta.`;

/** O modelo escolhido ou o de todo escritório; sem ele aprovado, o mesmo texto para quem está na janela de 24 horas. */
function modelOf(kind: BatchKind, office: Pick<PartnerOffice, "name">, templates: readonly ChatTemplate[], templateId?: string): BatchModel {
  const withFile = kind === "documentos";
  const chosen = templateId ? templates.find((t) => t.id === templateId) : currentStandard(templates, STANDARD_OF[kind]);
  if (chosen && usableTemplate(chosen, withFile)) return chosen;
  if (templateId) throw new BusinessError(!chosen ? "Modelo não encontrado. Recarregue a página." : chosen.status !== "aprovado" ? statusProblem(chosen) : withFile ? "Este modelo não leva arquivo." : "Este modelo precisa de um arquivo.");
  const { title, body, fields } = standardTemplate(STANDARD_OF[kind], office.name);
  return { name: "", language: TEMPLATE_LANGUAGE, title, body, fields, category: "utilidade", problem: chosen ? statusProblem(chosen) : `O modelo “${title}” ainda não foi criado. Crie em Modelos.` };
}

// ---------------------------------------------------------------------------
// Quem recebe
// ---------------------------------------------------------------------------

const CHAT_FIELDS = ["phone", "userId", "username", "name", "savedName", "profileName", "linked", "unlinked", "receives", "noBatch", "reserved", "personal", "oldHidden", "live", "status", "lastInboundAt", "lastAt", "createdAt"] as const;

interface Source {
  clients: ReadonlyMap<string, OfficeClient>;
  chats: ReadonlyMap<string, Chat>;
  contactsOf: (client: OfficeClient) => BatchContact[];
}

async function sourceOf(channel: ChatChannel, who: Pick<ChatWho, "responsible">, now: Date): Promise<Source> {
  const { officeId } = channel;
  const [clients, chats, people] = await Promise.all([
    list<OfficeClient>(COLLECTIONS.partnerOfficeClients, { where: [["officeId", "==", officeId]] }),
    orgQuery(COLLECTIONS.partnerChats, [["channelId", "==", channel.id]]).select(...CHAT_FIELDS).get(),
    list<AppPerson>(COLLECTIONS.partnerAppPeople, { where: [["officeId", "==", officeId], ["status", "==", "ativo"]] }),
  ]);
  const known = chats.docs.map((d) => entityOf<Chat>(d));
  return { clients: new Map(clients.map((c) => [c.id, c])), chats: new Map(known.map((c) => [c.id, c])), contactsOf: contactFinder({ chats: known, book: phoneBook(clients, people), people, responsible: who.responsible, now }) };
}

/** Arquivos que já esperam em outro envio: dois colegas mandando as mesmas guias não mandam em dobro. */
const queuedQuery = (officeId: string) => orgQuery(COLLECTIONS.partnerChatBatchItems, [["officeId", "==", officeId], ["state", "in", ["fila", "enviando"]]]).select("fileId");
const IN_OTHER_BATCH = "Já está em outro envio.";
/** O lote é acompanhado pela equipe inteira: o que está numa pasta reservada não vai por ele, nem pelo responsável. */
const IN_RESERVED = "Está numa pasta reservada. Mande pela conversa.";
const reservedOf = async (officeId: string): Promise<ReadonlySet<string>> => reservedFolders((await getById<OfficeDrive>(COLLECTIONS.partnerDrives, officeId))?.folders ?? []);

const DAY_MS = 86_400_000;
/** Pessoas alcançadas por modelo nas últimas 24 horas, e quando. O limite da Meta é da conta, e não de cada número. */
async function reachedToday(channel: ChatChannel, now: Date): Promise<Map<string, string>> {
  const numbers = await list<ChatChannel>(COLLECTIONS.partnerChatChannels, { where: [["officeId", "==", channel.officeId], ["wabaId", "==", channel.wabaId]] });
  const since = new Date(now.getTime() - DAY_MS).toISOString();
  const read = await Promise.all(numbers.map((n) => orgQuery(COLLECTIONS.partnerChats, [["channelId", "==", n.id]]).where("templateAt", ">=", since).select("phone", "templateAt").get()));
  return new Map(read.flatMap((snap) => snap.docs).map((d) => [personOf({ id: d.id, phone: d.get("phone") as string | undefined }), String(d.get("templateAt"))]));
}
const personOf = (chat: Pick<Chat, "id" | "phone">): string => (chat.phone ? phoneKey(chat.phone) : chat.id);
const limitOf = (channel: ChatChannel): number | null => (channel.health?.dailyLimit === undefined ? DEFAULT_DAILY_LIMIT : channel.health.dailyLimit);

// ---------------------------------------------------------------------------
// Revisão
// ---------------------------------------------------------------------------

/** De onde vêm os documentos: os escolhidos, ou os de uma pasta e mês que ainda não foram. */
export type BatchSource = { fileIds: string[] } | { folder: string; competence: string };
/** Um aviso traz todos os clientes ativos: a tela escolhe quais. */
export type BatchAsk = { channelId: string } & ({ kind: "documentos"; from: BatchSource; forced?: string[] } | { kind: "aviso" });

export interface BatchReview extends BatchDraft {
  model: BatchModel;
  /** Respostas grátis já usadas no mês. */
  freeUsed: number;
  /** Pessoas por dia fora das 24 horas; null = sem limite. */
  limit: number | null;
  usedToday: number;
  /** Arquivos da pasta que já foram pelo WhatsApp. */
  already: number;
}

export async function reviewBatch(officeId: string, ask: BatchAsk, who: Sender, now: Date = new Date()): Promise<BatchReview> {
  const [office, channel] = await Promise.all([getById<PartnerOffice>(COLLECTIONS.partnerOffices, officeId), readyChannel(officeId, ask.channelId)]);
  if (!office) throw new BusinessError(BATCH_NOT_FOUND);
  const [source, templates, used, usage] = await Promise.all([sourceOf(channel, who, now), accountTemplates(channel), reachedToday(channel, now), getById<ChatUsage>(COLLECTIONS.partnerChatUsage, usageId(channel.id, now))]);
  const about = {
    model: modelOf(ask.kind, office, templates),
    freeUsed: usage?.billed?.gratis ?? 0,
    limit: limitOf(channel),
    usedToday: used.size,
    already: 0,
  };
  if (ask.kind === "aviso") return { ...draftNotice([...source.clients.values()].filter((c) => c.status === "ativo"), source.contactsOf), ...about };
  const [{ files, already, reserved }, queued] = await Promise.all([filesFor(officeId, ask.from, who.access), queuedQuery(officeId).get()]);
  const waiting = new Set(queued.docs.map((d) => d.get("fileId")));
  const barred = (f: DriveFile) => (waiting.has(f.id) ? IN_OTHER_BATCH : reserved.has(f.folder) ? IN_RESERVED : null);
  const draft = draftDocuments(files.filter((f) => !barred(f)), new Set(ask.forced), { ...source, today: dateKey(now) });
  const skipped = files.flatMap((f) => {
    const [reason, client] = [barred(f), source.clients.get(f.clientId ?? "")];
    return reason ? [{ id: f.id, label: f.name, ...(client ? { client: client.tradeName } : {}), reason }] : [];
  });
  return { rows: draft.rows, skipped: [...draft.skipped, ...skipped], ...about, already };
}

/**
 * Os arquivos escolhidos, ou os da pasta e do mês que ainda não foram, até o máximo de um envio. O que foi sem confirmação
 * vem junto: quem confere decide. `reserved`: as pastas que não vão em lote.
 */
async function filesFor(officeId: string, from: BatchSource, access: DriveAccess): Promise<{ files: DriveFile[]; already: number; reserved: ReadonlySet<string> }> {
  const drive = await getById<OfficeDrive>(COLLECTIONS.partnerDrives, officeId);
  const hidden = hiddenFolders(drive?.folders ?? [], access.restricted);
  const reserved = reservedFolders(drive?.folders ?? []);
  if ("fileIds" in from) {
    const ids = [...new Set(from.fileIds)];
    if (ids.length > BATCH_MAX) throw new BusinessError(`No máximo ${BATCH_MAX} arquivos por envio.`);
    const found = await getManyByIds<DriveFile>(COLLECTIONS.partnerFiles, ids);
    return { files: ids.flatMap((id) => found.get(id) ?? []).filter((f) => f.officeId === officeId && !hidden.includes(f.folder)), already: 0, reserved };
  }
  if (hidden.includes(from.folder) || !isDriveCompetence(from.competence)) throw new BusinessError("Escolha a pasta e o mês.");
  const all = await list<DriveFile>(COLLECTIONS.partnerFiles, { where: [["officeId", "==", officeId], ["status", "==", "ativo"], ["folder", "==", from.folder], ["competence", "==", from.competence]] });
  const own = all.filter((f) => f.clientId && !f.fromClient);
  const files = own.filter((f) => !f.wa || f.wa.unsure).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return { files: files.slice(0, BATCH_MAX), already: own.length - files.length, reserved };
}

// ---------------------------------------------------------------------------
// Mandar
// ---------------------------------------------------------------------------

export interface BatchOrder {
  /** Do clique: repetir devolve o mesmo envio. */
  requestId: string;
  channelId: string;
  kind: BatchKind;
  title: string;
  templateId?: string;
  /** O que a pessoa escreveu nos campos do modelo, na posição de cada um. */
  typed?: (string | null)[];
  /** Só no próximo dia útil, às 8 horas. */
  later?: boolean;
  /** Arquivos que ela mandou incluir apesar do aviso. */
  forced?: string[];
  lines: { clientIds: string[]; contact: string; docs?: { fileId: string; title: string }[] }[];
}

interface Line {
  clients: OfficeClient[];
  contact: BatchContact;
  docs: { file?: DriveFile; title: string }[];
}

/** `changed`: o mesmo clique já tinha criado o envio, com outro conteúdo. Vale o de antes, e a pessoa precisa saber. */
export interface BatchCreated {
  id: string;
  changed?: true;
}

/** Refaz a revisão com o que vale agora e põe na fila. Quem chama começa a mandar (`runBatches`). */
export async function createBatch(officeId: string, order: BatchOrder, who: Sender, now: Date = new Date()): Promise<BatchCreated> {
  const id = stableId("lote", officeId, who.actor.id, order.requestId);
  const asked = stableId(JSON.stringify({ ...order, requestId: undefined }));
  const same = (own: Pick<ChatBatch, "order">): BatchCreated => (own.order === asked ? { id } : { id, changed: true });
  const [before, office, channel] = await Promise.all([getById<ChatBatch>(COLLECTIONS.partnerChatBatches, id), getById<PartnerOffice>(COLLECTIONS.partnerOffices, officeId), readyChannel(officeId, order.channelId)]);
  if (before) return same(before);
  if (!office) throw new BusinessError(BATCH_NOT_FOUND);
  const title = clip(order.title.replace(/\s+/g, " ").trim(), BATCH_TITLE_MAX) || (order.kind === "documentos" ? "Documentos" : "Aviso");
  const total = order.lines.reduce((sum, l) => sum + (order.kind === "documentos" ? (l.docs?.length ?? 0) : 1), 0);
  if (!total) throw new BusinessError("Ninguém vai receber este envio. Confira a revisão.");
  if (total > BATCH_MAX) throw new BusinessError(`No máximo ${BATCH_MAX} mensagens por envio. Divida em dois.`);

  const [source, templates] = await Promise.all([sourceOf(channel, who, now), accountTemplates(channel)]);
  const model = modelOf(order.kind, office, templates, order.templateId);
  const leaves = order.later ? nextMorning(now) : now;
  const lines = await checkLines(officeId, order, source, model, who.access, now, leaves);
  const texts = lines.map((line) => line.docs.map((doc) => valuesFor(model, line, doc, order.typed, who.actor)));
  const chatIds = await inParallel(lines, (line) => chatFor(channel, line, now));
  await inParallel(lines, (line, i) => rememberContact(line, chatIds[i], source, now));

  const at = now.toISOString();
  const base = { organizationId: ORG_ID, officeId, channelId: channel.id, createdAt: at, updatedAt: at, createdBy: who.actor.id };
  const items = lines.flatMap((line, i) =>
    line.docs.map((doc, j): Omit<ChatBatchItem, "id" | "order"> => ({
      ...base,
      batchId: id,
      clientIds: line.clients.map((c) => c.id),
      clientName: joinNames(line.clients.map((c) => c.tradeName)),
      chatId: chatIds[i],
      contactName: line.contact.name,
      phone: line.contact.phone,
      fileId: doc.file?.id,
      fileName: doc.file?.name,
      title: doc.title,
      values: texts[i][j],
      state: "fila",
    })),
  );
  const batch: Omit<ChatBatch, "id"> = {
    ...base,
    kind: order.kind,
    title,
    templateId: model.id,
    category: model.id ? model.category : undefined,
    order: asked,
    status: "agendado",
    nextAt: leaves.toISOString(),
    total: items.length,
    sent: 0,
    delivered: 0,
    read: 0,
    failed: 0,
    unsure: 0,
    createdById: who.actor.id,
    createdByName: who.actor.name,
  };
  const created = await docdb.runTransaction(async (tx) => {
    // Um pedido por vez no escritório: o segundo já vê os arquivos do primeiro na fila.
    const [, own] = await tx.getAll(batchRef(`fila ${officeId}`), batchRef(id));
    if (own.exists) return entityOf<ChatBatch>(own);
    const waiting = new Set((await tx.getUnlocked(queuedQuery(officeId))).docs.map((d) => d.get("fileId")));
    const twice = items.filter((item) => item.fileId && waiting.has(item.fileId)).length;
    if (twice) throw new BusinessError(`${REVIEW_AGAIN}: ${twice === 1 ? "um arquivo já está" : `${twice} arquivos já estão`} em outro envio.`);
    tx.set(batchRef(id), stripUndefined(batch));
    for (const [order, item] of items.entries()) tx.set(itemRef(`${id}_${String(order).padStart(4, "0")}`), stripUndefined({ ...item, order }));
    return null;
  });
  // O mesmo clique, repetido enquanto o primeiro ainda gravava.
  if (created) return same(created);
  await auditChat(officeId, who.actor, "Escritório pediu um envio em lote no ConnectInter", { action: "lote", kind: order.kind, messages: items.length });
  return { id };
}

/** Cada linha contra o cadastro, as conversas e os arquivos de agora, para a hora em que vai sair. */
async function checkLines(officeId: string, order: BatchOrder, source: Source, model: BatchModel, access: DriveAccess, now: Date, leaves: Date): Promise<Line[]> {
  const today = dateKey(now);
  const wanted = order.kind === "documentos" ? order.lines.flatMap((l) => l.docs ?? []) : [];
  if (new Set(wanted.map((d) => d.fileId)).size !== wanted.length) throw new BusinessError("O mesmo arquivo aparece duas vezes no envio.");
  const { files, reserved } = wanted.length ? await filesFor(officeId, { fileIds: wanted.map((d) => d.fileId) }, access) : { files: [], reserved: new Set<string>() };
  const byId = new Map(files.map((f) => [f.id, f]));
  const forced = new Set(order.forced);
  const again = (what: string) => new BusinessError(`${REVIEW_AGAIN}: ${what} Confira a revisão de novo.`);
  const lines = order.lines.map((l): Line => {
    const clients = l.clientIds.flatMap((id) => source.clients.get(id) ?? []).filter((c) => c.status === "ativo");
    if (!clients.length || clients.length !== l.clientIds.length) throw again("um dos clientes foi excluído ou está inativo.");
    const known = clients.map((c) => source.contactsOf(c));
    const contact = known.flat().find((c) => c.key === l.contact);
    if (!contact) throw again(`o contato de ${clients[0].tradeName} mudou.`);
    // Quem o responsável escolheu, numa conversa que só ele vê, não é trocado por outro sem ele saber.
    const at = known.findIndex(([first]) => first?.off === "reservada");
    const off = at < 0 ? offReason(contact) : offReason(known[at][0]);
    if (off) throw again(`${clients[Math.max(0, at)].tradeName}: ${off}`);
    if (order.kind === "aviso") return { clients, contact, docs: [{ title: "" }] };
    const docs = (l.docs ?? []).map(({ fileId, title }) => {
      const file = byId.get(fileId);
      if (!file || file.clientId !== clients[0].id) throw again("um dos arquivos foi excluído ou mudou de cliente.");
      const problem = reserved.has(file.folder) ? { reason: IN_RESERVED } : batchFileProblem(file, today);
      if (problem && !("canForce" in problem && forced.has(fileId))) throw again(`${file.name}: ${problem.reason}`);
      return { file, title: clip(title.replace(/\s+/g, " ").trim(), DOCUMENT_TITLE_MAX) || file.name };
    });
    return { clients, contact, docs };
  });
  for (const { contact, docs } of lines) {
    const problem = docs.map((d) => lineProblem(contact, d.file?.name, Boolean(model.id), now, leaves)).find(Boolean);
    if (problem) throw again(`${contact.name}: ${problem}`);
  }
  return lines;
}

function valuesFor(model: BatchModel, line: Line, doc: Line["docs"][number], typed: BatchOrder["typed"], actor: PartnerActor): string[] {
  const clients = line.clients.map((c) => ({ id: c.id, name: c.tradeName }));
  const auto = batchAuto({ clients, contact: line.contact }, { title: doc.title, month: periodText(doc.file?.competence) }, actor.name);
  const { values, missing } = batchValues(model.fields, auto, typed);
  if (missing.length) throw new BusinessError(`Preencha: ${missing[0]}.`);
  return values;
}

/** A conversa de quem recebe. Quem nunca falou com o número ganha uma, que só aparece quando a mensagem sai. */
async function chatFor(channel: ChatChannel, { contact, clients }: Line, now: Date): Promise<string> {
  if (contact.chatId) return contact.chatId;
  const at = now.toISOString();
  return docdb.runTransaction(async (tx) => {
    const { before, save } = await holdContact(tx, channel, { phone: contact.phone }, at);
    return before?.id ?? save({ name: contact.name || clients[0].tradeName }).id;
  });
}

/** Na próxima vez, o cliente já vem com o contato escolhido agora. O telefone do cadastro não precisa ser lembrado. */
async function rememberContact({ clients, contact }: Line, chatId: string, { chats }: Source, now: Date): Promise<void> {
  for (const client of clients) {
    const main = phoneToWrite(client.phone);
    const isMain = Boolean(main && contact.phone && phoneKey(main) === phoneKey(contact.phone));
    const holders = [...chats.values()].filter((c) => c.receives?.includes(client.id) && (isMain || c.id !== chatId)).map((c) => c.id);
    const add = !isMain && !chats.get(chatId)?.receives?.includes(client.id);
    // Uma conversa por vez, como em todo lugar: a trava de duas ao mesmo tempo pode esperar por quem espera por esta.
    for (const id of [...holders, ...(add ? [chatId] : [])]) {
      await docdb.runTransaction(async (tx) => {
        const chat = await lockChat(tx, id);
        if (!chat) return;
        const others = (chat.receives ?? []).filter((c) => c !== client.id);
        const receives = add && id === chatId ? [...others, client.id] : others;
        writeChat(tx, { ...chat, receives: receives.length ? receives : undefined }, now.toISOString());
      });
    }
  }
}

const WORKERS = 4;
async function inParallel<T, R>(list: readonly T[], run: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(list.length);
  let next = 0;
  const work = async () => {
    for (let i = next++; i < list.length; i = next++) out[i] = await run(list[i], i);
  };
  await Promise.all(Array.from({ length: WORKERS }, work));
  return out;
}

// ---------------------------------------------------------------------------
// A rodada
// ---------------------------------------------------------------------------

/** Depois do prazo da rodada, folga para a última mensagem terminar antes de outra rodada pegar o envio. */
const LEASE_MARGIN_MS = 120_000;
const RETRY_MS = 5 * 60_000;
/** Muitas mensagens seguidas para a mesma pessoa: só ela espera. */
const SAME_PERSON_TOO_FAST = 131056;
/** Lidas por vez: o cancelamento e as que outra rodada já mandou aparecem a cada bloco. */
const BLOCK = 60;

export interface BatchRunReport {
  batches: number;
  sent: number;
  failed: number;
}

interface Run {
  batch: ChatBatch;
  channel: ChatChannel;
  model: BatchModel;
  /** O cadastro e as conversas, relidos a cada bloco: entre a revisão e a saída, muita coisa muda. */
  source: Source;
  reserved: ReadonlySet<string>;
  deadline: number;
  limit: number | null;
  used: Map<string, string>;
  /** O WhatsApp pediu para ir mais devagar: ninguém manda antes disto. */
  pausedUntil: number;
  /** Seguidas, sem nenhuma aceita no meio. */
  failures: number;
  sent: number;
  failed: number;
  /** Pessoas que ficaram para quando o limite do dia abrir. */
  held: number;
  /** Alguém precisa resolver algo antes de seguir. */
  stop?: string;
  canceled?: true;
  crashed?: true;
}

const over = (run: Run) => Boolean(run.stop || run.canceled || run.crashed) || Date.now() >= run.deadline;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Manda o que está na hora, até o prazo. `batchId`: só este, logo depois do clique. */
export async function runBatches({ deadline, batchId }: { deadline: number; batchId?: string }): Promise<BatchRunReport> {
  const at = new Date().toISOString();
  const due = batchId ? [batchId] : (await orgQuery(COLLECTIONS.partnerChatBatches, [["status", "in", ["agendado", "enviando"]]]).where("nextAt", "<=", at).orderBy("nextAt").select("nextAt").get()).docs.map((d) => d.id);
  const out: BatchRunReport = { batches: 0, sent: 0, failed: 0 };
  await inParallel(due, async (id) => {
    if (Date.now() >= deadline) return;
    const batch = await claimBatch(id, deadline);
    if (!batch) return;
    const run = await runOne(batch, deadline);
    out.batches++;
    out.sent += run.sent;
    out.failed += run.failed;
  });
  return out;
}

/** Só uma rodada por envio: quem reserva primeiro. */
const claimBatch = (id: string, deadline: number): Promise<ChatBatch | null> =>
  docdb.runTransaction(async (tx) => {
    const snap = await tx.get(batchRef(id));
    const at = new Date().toISOString();
    const batch = snap.exists ? entityOf<ChatBatch>(snap) : null;
    if (!batch || (batch.status !== "agendado" && batch.status !== "enviando") || batch.nextAt > at || (batch.leaseUntil && batch.leaseUntil > at)) return null;
    tx.update(snap.ref, { status: "enviando", leaseUntil: new Date(deadline + LEASE_MARGIN_MS).toISOString(), reason: FieldValue.delete(), updatedAt: at });
    return { ...batch, status: "enviando" };
  });

async function runOne(batch: ChatBatch, deadline: number): Promise<Pick<Run, "sent" | "failed">> {
  const [office, channel] = await Promise.all([getById<PartnerOffice>(COLLECTIONS.partnerOffices, batch.officeId), getById<ChatChannel>(COLLECTIONS.partnerChatChannels, batch.channelId)]);
  const idle = { sent: 0, failed: 0 };
  if (!office || !channel || channel.status !== "ativo" || !chatModuleOn(office)) {
    await stopBatch(batch.id, "O número do escritório não está ligado no ConnectInter.");
    return idle;
  }
  let model: BatchModel;
  try {
    model = modelOf(batch.kind, office, await accountTemplates(channel), batch.templateId);
  } catch (error) {
    if (!(error instanceof BusinessError)) throw error;
    await stopBatch(batch.id, error.message);
    return idle;
  }
  // Pedido sem modelo segue sem ele, mesmo que tenha sido aprovado depois: o texto conferido na revisão é o que vale.
  if (!batch.templateId) model = { ...model, id: undefined };
  else if (batch.category === "utilidade" && model.category === "divulgacao") {
    // Para uma vez só: quem manda continuar já sabe do preço.
    const { utilidade, divulgacao } = CHAT_PRICES;
    await stopBatch(batch.id, `A Meta passou o modelo “${model.title}” para divulgação: cada mensagem custa R$ ${formatDecimal(divulgacao, 2)}, em vez de R$ ${formatDecimal(utilidade, 3)}. Continue para mandar assim mesmo, ou cancele.`, { category: model.category });
    return idle;
  }
  const run: Run = { batch, channel, model, source: { clients: new Map(), chats: new Map(), contactsOf: () => [] }, reserved: new Set(), deadline, limit: limitOf(channel), used: new Map(), pausedUntil: 0, failures: 0, sent: 0, failed: 0, held: 0 };
  for (let after = -1; !over(run); ) {
    const block = await list<ChatBatchItem>(COLLECTIONS.partnerChatBatchItems, { where: [["batchId", "==", batch.id], ["state", "==", "fila"]] });
    const next = block.filter((i) => i.order > after).sort((a, b) => a.order - b.order).slice(0, BLOCK);
    if (!next.length) break;
    after = next[next.length - 1].order;
    if (next.some((i) => i.values.length !== model.fields.length)) {
      run.stop = `O modelo “${model.title}” mudou na Meta depois da revisão. Cancele este envio e faça outro.`;
      break;
    }
    // O limite do dia é da conta: outro envio pode estar gastando dele ao mesmo tempo.
    const [reached, source, reserved] = await Promise.all([reachedToday(channel, new Date()), sourceOf(channel, { responsible: true }, new Date()), reservedOf(batch.officeId)]);
    for (const [person, at] of reached) run.used.set(person, at);
    Object.assign(run, { source, reserved });
    await inParallel(byPerson(next), async (items) => {
      for (const item of items) if (!over(run)) await sendItem(run, item);
    });
  }
  await finish(run);
  return run;
}

/** As mensagens de cada pessoa juntas, na ordem: ela recebe uma depois da outra. */
function byPerson(items: readonly ChatBatchItem[]): ChatBatchItem[][] {
  const groups = new Map<string, ChatBatchItem[]>();
  for (const item of items) groups.set(item.chatId, [...(groups.get(item.chatId) ?? []), item]);
  return [...groups.values()];
}

async function sendItem(run: Run, item: ChatBatchItem): Promise<void> {
  try {
    // Cada volta é uma tentativa: a recusa por pressa volta para a fila e espera.
    for (;;) {
      const rest = run.pausedUntil - Date.now();
      if (rest > 0) {
        if (run.pausedUntil >= run.deadline) return;
        await sleep(rest);
      }
      if (over(run)) return;
      const waitMs = await attempt(run, item);
      if (waitMs === null) return;
      if (Date.now() + waitMs >= run.deadline) return;
      await sleep(waitMs);
    }
  } catch (error) {
    console.error("[connectinter] envio em lote interrompido", error);
    run.crashed = true;
  }
}

/** Uma tentativa. Devolve quanto esperar para repetir esta mensagem; null = resolvida, ou fica para depois. */
async function attempt(run: Run, item: ChatBatchItem): Promise<number | null> {
  const document = await documentOf(run, item);
  if (document && "error" in document) {
    await failItem(run, item, document.error);
    return null;
  }
  const reserved = await reserve(run, item, document?.file);
  if (!reserved) return null;
  const { message, chat, tries, byTemplate } = reserved;
  const template = byTemplate ? { model: run.model, values: item.values } : undefined;
  const result = await deliver(run.channel, chat, message, message.text, { kind: message.kind, ...document, template });
  const outcome = attemptOutcome(tries, result);
  if (outcome.to === "espera" || outcome.to === "para") {
    await backToQueue(item, message);
    if (outcome.to === "para") {
      run.stop ??= result.ok ? "" : result.error;
      return null;
    }
    if (!result.ok && result.code === SAME_PERSON_TOO_FAST) return outcome.waitMs;
    run.pausedUntil = Math.max(run.pausedUntil, Date.now() + outcome.waitMs);
    return 0;
  }
  await applyState(message.id, newsOf(result, new Date()));
  if (outcome.to === "enviada") {
    run.sent++;
    run.failures = 0;
  } else countFailure(run, outcome.to === "incerta" ? "o WhatsApp não respondeu, e ela pode ter chegado." : result.ok ? "" : result.error);
  return null;
}

/** Muitas seguidas, de qualquer motivo: alguém precisa olhar antes de as próximas saírem. */
function countFailure(run: Run, error: string) {
  run.failed++;
  if (++run.failures >= MAX_FAILURES_IN_A_ROW) run.stop ??= `${MAX_FAILURES_IN_A_ROW} mensagens seguidas não foram. A última: ${error}`;
}

/** O que mudou desde a revisão e faria a mensagem chegar a quem não devia, ou duas vezes; null = nada. */
function changedSince({ source, reserved }: Run, item: ChatBatchItem, file: DriveFile | null): string | null {
  const clients = item.clientIds.flatMap((id) => source.clients.get(id) ?? []).filter((c) => c.status === "ativo");
  if (!clients.length) return "O cliente foi excluído ou está inativo.";
  if (file) {
    if (file.clientId !== item.clientIds[0]) return "O arquivo mudou de cliente no DriveInter. Faça outro envio.";
    if (reserved.has(file.folder)) return IN_RESERVED;
    if (file.wa && file.wa.messageId !== item.messageId && file.wa.at > item.createdAt) return "Este arquivo já foi pelo WhatsApp depois da revisão.";
  }
  const chat = source.chats.get(item.chatId);
  if (!chat) return null;
  const same = (c: BatchContact) => c.off !== "desligado" && (c.chatId === chat.id || (chat.phone !== undefined && c.key === phoneKey(chat.phone)));
  return clients.some((c) => source.contactsOf(c).some(same)) ? null : "O contato deste cliente mudou depois da revisão. Faça outro envio.";
}

type Document = { file: DriveFile; bytes: Uint8Array<ArrayBuffer> };
/** O arquivo da mensagem, se ela ainda pode ir como foi conferida; null num aviso. */
async function documentOf(run: Run, item: ChatBatchItem): Promise<Document | { error: string } | null> {
  const file = item.fileId ? await getById<DriveFile>(COLLECTIONS.partnerFiles, item.fileId) : null;
  if (item.fileId && (file?.officeId !== item.officeId || file.status !== "ativo")) return { error: "O arquivo foi excluído do DriveInter." };
  const changed = changedSince(run, item, file);
  if (changed) return { error: changed };
  if (!file) return null;
  try {
    return { file: { ...file, mimeType: attachmentMimeType(file.name) ?? file.mimeType }, bytes: await bytesOf(file) };
  } catch (error) {
    console.error("[connectinter] arquivo do envio não foi lido", error);
    return { error: "Não foi possível ler o arquivo no DriveInter. Tente de novo." };
  }
}

interface Reserved {
  message: ChatMessage;
  chat: Chat;
  tries: number;
  byTemplate: boolean;
}

/** Grava a mensagem antes de mandar. null = não é mais para mandar, não pode ir a esta pessoa ou fica para outro dia. */
async function reserve(run: Run, item: ChatBatchItem, file: DriveFile | undefined): Promise<Reserved | null> {
  const { batch, model } = run;
  const now = new Date();
  const at = now.toISOString();
  const id = newId(COLLECTIONS.partnerChatMessages);
  const done = await docdb.runTransaction(async (tx): Promise<Reserved | "cancelado" | "fora" | "limite" | { error: string }> => {
    const chat = await lockChat(tx, item.chatId);
    const [own, old] = await tx.getAll(itemRef(item.id), messageRef(item.messageId ?? id));
    const [batchNow] = await tx.getAllUnlocked(batchRef(batch.id));
    if (batchNow.get("status") !== "enviando") return "cancelado";
    if (!own.exists || own.get("state") !== "fila") return "fora";
    const current = entityOf<ChatBatchItem>(own);
    const text = templateText(model, current.values);
    // Texto grande demais para ir como mensagem comum: o modelo leva.
    const fits = text.length <= (file ? WHATSAPP_CAPTION_MAX : CHAT_TEXT_MAX);
    const until = (fits || !model.id) && chat ? windowUntil(chat, now) : null;
    const open = until !== null;
    const problem = !chat ? "A conversa com este contato foi excluída." : chat.personal || chat.noBatch ? NO_BATCH : lineProblem({ openUntil: until?.toISOString() }, file?.name, Boolean(model.id), now);
    if (!chat || problem) {
      const error = problem ?? "";
      tx.update(own.ref, { state: "falhou", error, updatedAt: at });
      tx.update(batchRef(batch.id), { failed: FieldValue.increment(1) });
      return { error };
    }
    if (!open && !run.used.has(personOf(chat)) && dailyRoom(run.limit, run.used.size) <= 0) return "limite";
    const tries = (current.tries ?? 0) + 1;
    const message = newMessage(
      chat,
      id,
      {
        at,
        from: "escritorio",
        kind: file ? "documento" : "texto",
        text,
        file: file && { id: file.id, name: file.name, mime: file.mimeType, size: file.size, state: "pronto" },
        byId: batch.createdById,
        byName: batch.createdByName,
        state: "enviando",
        batchId: batch.id,
        itemId: item.id,
        template: open || !model.id ? undefined : { id: model.id, title: model.title, values: current.values },
      },
      at,
    );
    // Mandando de novo: a que não foi dá lugar a esta.
    if (item.messageId && old.exists && old.get("state") === "falhou") tx.delete(old.ref);
    writeMessage(tx, message, at);
    tx.update(own.ref, { state: "enviando", messageId: id, tries, error: FieldValue.delete(), updatedAt: at });
    if (!open) run.used.set(personOf(chat), at);
    return { message, chat, tries, byTemplate: !open };
  });
  if (done === "cancelado") run.canceled = true;
  else if (done === "limite") run.held++;
  else if (done !== "fora" && "error" in done) countFailure(run, done.error);
  return typeof done === "string" || "error" in done ? null : done;
}

async function failItem(run: Run, item: ChatBatchItem, error: string): Promise<void> {
  const failed = await updateMany(COLLECTIONS.partnerChatBatchItems, [item.id], [["state", "==", "fila"]], { state: "falhou", error, updatedAt: new Date().toISOString() });
  if (!failed.length) return;
  await batchRef(run.batch.id).update({ failed: FieldValue.increment(1) });
  countFailure(run, error);
}

/** A Meta não aceitou agora: a mensagem não existiu, e a linha volta para a fila. Cancelado no meio-tempo, não volta. */
const backToQueue = (item: ChatBatchItem, message: ChatMessage): Promise<void> =>
  docdb.runTransaction(async (tx) => {
    const chat = await lockChat(tx, message.chatId);
    const [own, sent] = await tx.getAll(itemRef(item.id), messageRef(message.id));
    if (own.get("messageId") !== message.id || own.get("state") !== "enviando") return;
    const canceled = (await tx.get(batchRef(item.batchId))).get("status") === "cancelado";
    const at = new Date().toISOString();
    if (sent.exists) tx.delete(sent.ref);
    tx.update(own.ref, { state: canceled ? "cancelada" : "fila", messageId: FieldValue.delete(), updatedAt: at });
    if (chat) touch(tx, chat.channelId);
  });

/** O que falta, e quando continua. */
async function finish(run: Run): Promise<void> {
  const { batch } = run;
  if (run.stop !== undefined) return stopBatch(batch.id, run.stop || "A Meta recusou as mensagens da conta.");
  await docdb.runTransaction(async (tx) => {
    // Conta com o envio travado: a última que termina agora não passa entre a conta e a situação.
    const snap = await tx.get(batchRef(batch.id));
    if (!snap.exists) return;
    const left = (await tx.getUnlocked(orgQuery(COLLECTIONS.partnerChatBatchItems, [["batchId", "==", batch.id], ["state", "in", ["fila", "enviando"]]]).select("state"))).docs.map((d) => d.get("state"));
    const now = Date.now();
    const at = new Date(now).toISOString();
    const free = { leaseUntil: FieldValue.delete(), updatedAt: at };
    if (snap.get("status") !== "enviando") return void tx.update(snap.ref, free);
    if (!left.length) return void tx.update(snap.ref, { ...free, status: "pronto", finishedAt: at });
    const queued = left.includes("fila");
    // Enquanto o limite de hoje segura uns, outros ainda podem estar por tentar: só espera o dia seguinte quem já tentou todos.
    if (queued && run.held > 0 && now < run.deadline && !run.crashed) {
      const nextAt = roomAt(run).toISOString();
      return void tx.update(snap.ref, { ...free, status: "agendado", nextAt, reason: `O número já alcançou o limite de pessoas por dia da Meta. O resto sai em ${formatDateTime(nextAt)}.` });
    }
    tx.update(snap.ref, { ...free, nextAt: new Date(run.crashed || !queued ? now + RETRY_MS : Math.max(now, run.pausedUntil)).toISOString() });
  });
}

/** Quando o limite abre: 24 horas depois da primeira pessoa alcançada, se for hora boa; senão, na manhã seguinte. */
function roomAt(run: Run): Date {
  const first = [...run.used.values()].sort()[0];
  const opens = first ? new Date(Date.parse(first) + DAY_MS) : null;
  return opens && goodTime(opens) ? opens : nextMorning(opens ?? new Date());
}

// ---------------------------------------------------------------------------
// Parar, continuar, cancelar e mandar de novo
// ---------------------------------------------------------------------------

/** Para o envio e avisa quem mandou e o responsável. O que já saiu fica como está. */
export async function stopBatch(id: string, reason: string, more: Pick<ChatBatch, "category"> = {}): Promise<void> {
  const at = new Date().toISOString();
  const batch = await docdb.runTransaction(async (tx) => {
    const snap = await tx.get(batchRef(id));
    if (!snap.exists || (snap.get("status") !== "enviando" && snap.get("status") !== "agendado")) return null;
    tx.update(snap.ref, { ...more, status: "parado", reason, leaseUntil: FieldValue.delete(), updatedAt: at });
    return entityOf<ChatBatch>(snap);
  });
  if (batch) await tellSender(batch, `O envio “${batch.title}” parou`, reason, `chat_envio_parado_${id}_${at}`);
}

const tellSender = (batch: ChatBatch, title: string, body: string, eventKey: string) =>
  noticeOffice({
    officeId: batch.officeId,
    kind: "envio_parado",
    title,
    body,
    href: `${PAGE}/${encodeURIComponent(batch.id)}`,
    entity: { type: "partner_chat_batch", id: batch.id },
    eventKey,
    only: (m) => m.partnerUserId === batch.createdById || m.role === "responsavel",
    email: null,
  });

/** A recusa que chega depois, num aviso: se é da conta, as próximas também não iriam. */
export async function refusedLater(message: ChatMessage): Promise<void> {
  if (message.batchId && message.state === "falhou" && refusalKind(message.errorCode) === "conta") await stopBatch(message.batchId, message.error ?? "A Meta recusou as mensagens da conta.");
}

/** Depois de o envio terminar, quando as recusas atrasadas já chegaram: quem mandou precisa saber o que não foi. */
const SETTLE_MS = 10 * 60_000;
export async function tellFailures(now: Date): Promise<number> {
  const since = new Date(now.getTime() - 2 * DAY_MS).toISOString();
  const recent = (await orgQuery(COLLECTIONS.partnerChatBatches, [["status", "==", "pronto"]]).where("finishedAt", ">=", since).get()).docs.map((d) => entityOf<ChatBatch>(d));
  const missed = (b: ChatBatch) => b.failed + (b.unsure ?? 0);
  const due = recent.filter((b) => missed(b) > (b.toldFailed ?? 0) && now.getTime() - Date.parse(b.finishedAt!) > SETTLE_MS);
  for (const batch of due) {
    const { id, failed, unsure = 0, finishedAt } = batch;
    const about = (n: number, one: string, many: string) => `${n === 1 ? "Uma mensagem" : `${n} mensagens`} do envio “${batch.title}” ${n === 1 ? one : many}`;
    const others = !failed ? "" : unsure === 1 ? "Outra está sem confirmação. " : `Outras ${unsure} estão sem confirmação. `;
    const body = [failed ? "Veja o motivo de cada uma e mande de novo." : "", unsure ? `${others}A Meta não respondeu, e ${unsure === 1 ? "pode" : "podem"} ter chegado: confira antes de repetir.` : ""].filter(Boolean).join(" ");
    await tellSender(batch, failed ? about(failed, "não foi", "não foram") : about(unsure, "está sem confirmação", "estão sem confirmação"), body, `chat_envio_falhas_${id}_${finishedAt}_${failed}_${unsure}`);
    await batchRef(id).update({ toldFailed: missed(batch) });
  }
  return due.length;
}

async function ownBatch(officeId: string, id: string): Promise<ChatBatch> {
  const batch = await getById<ChatBatch>(COLLECTIONS.partnerChatBatches, id);
  if (batch?.officeId !== officeId) throw new BusinessError(BATCH_NOT_FOUND);
  return batch;
}

/** As que ainda estavam na fila não saem mais. */
export async function cancelBatch(officeId: string, id: string, actor: PartnerActor, now: Date = new Date()): Promise<void> {
  await ownBatch(officeId, id);
  const at = now.toISOString();
  const changed = await updateMany(COLLECTIONS.partnerChatBatches, [id], [["status", "in", ["agendado", "enviando", "parado"]]], { status: "cancelado", endedByName: actor.name, finishedAt: at, updatedAt: at });
  if (!changed.length) throw new BusinessError("Este envio já terminou.");
  const queued = await list<ChatBatchItem>(COLLECTIONS.partnerChatBatchItems, { where: [["batchId", "==", id], ["state", "==", "fila"]] });
  await updateMany(COLLECTIONS.partnerChatBatchItems, queued.map((i) => i.id), [["state", "==", "fila"]], { state: "cancelada", updatedAt: at });
}

/** Continua o que parou, ou o que estava marcado para depois. */
export async function resumeBatch(officeId: string, id: string, now: Date = new Date()): Promise<void> {
  await readyChannel(officeId, (await ownBatch(officeId, id)).channelId);
  const at = now.toISOString();
  const changed = await updateMany(COLLECTIONS.partnerChatBatches, [id], [["status", "in", ["parado", "agendado"]]], { status: "agendado", nextAt: at, reason: null, updatedAt: at });
  if (!changed.length) throw new BusinessError("Este envio não está parado. Recarregue a página.");
}

/** Põe de volta na fila as que não foram. As sem confirmação, só a pedido, e à parte: podem ter chegado. */
export async function retryBatch(officeId: string, id: string, which: "falhou" | "incerta" = "falhou", now: Date = new Date()): Promise<{ count: number }> {
  await ownBatch(officeId, id);
  const at = now.toISOString();
  const count = await docdb.runTransaction(async (tx) => {
    // Só as linhas, e por último o envio: a mesma ordem de quem muda a situação de uma mensagem.
    const missed = await tx.get(orgQuery(COLLECTIONS.partnerChatBatchItems, [["batchId", "==", id], ["state", "==", which]]));
    const snap = await tx.get(batchRef(id));
    const status = snap.get("status") as ChatBatch["status"];
    if (!missed.docs.length) throw new BusinessError(which === "falhou" ? "Nenhuma mensagem deste envio falhou." : "Nenhuma mensagem deste envio está sem confirmação.");
    if (status === "cancelado") throw new BusinessError("Este envio foi cancelado. Faça um novo com os que faltam.");
    for (const d of missed.docs) tx.update(d.ref, { state: "fila", tries: 0, error: FieldValue.delete(), updatedAt: at });
    const running = status === "enviando";
    tx.update(snap.ref, { [which === "falhou" ? "failed" : "unsure"]: FieldValue.increment(-missed.docs.length), toldFailed: FieldValue.delete(), finishedAt: FieldValue.delete(), updatedAt: at, ...(running ? {} : { status: "agendado", nextAt: at, reason: FieldValue.delete() }) });
    return missed.docs.length;
  });
  return { count };
}
