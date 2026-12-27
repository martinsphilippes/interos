import "server-only";
/**
 * AppInter (seção 8.5) — ÚNICA camada de leitura do app do cliente. Tudo sai do contexto conferido na requisição
 * (`AppContext`): só empresas da pessoa, só pastas que ela vê, só o que o escritório publicou. O que as telas recebem é
 * um resumo próprio, nunca o documento gravado: o histórico interno do escritório fica de fora.
 *
 * Só este arquivo fala com o banco nesta pasta (o lint confere); as gravações são dos serviços de `partners/`.
 */
import { cache } from "react";
import { COLLECTIONS } from "@/domain/types";
import { addDays } from "@/domain/partners/bank-calendar";
import { appFolderLabel, isToPay, payDueText, paymentState, seesFolder, shortDay, type PaymentState } from "@/domain/partners/client-app";
import { ASK_STATE_LABELS, askDueText, askFileName, askName, askState, type AppAsk, type AskState } from "@/domain/partners/client-app-asks";
import { fileTitle } from "@/domain/partners/client-app-digest";
import { TICKET_STATE_LABELS, sortTickets, ticketState, type AppTicket, type TicketKind, type TicketState } from "@/domain/partners/client-app-tickets";
import { wordsOf, type DriveFile, type DriveFolder, type OfficeDrive } from "@/domain/partners/office-drive";
import { competenceLabel } from "@/domain/partners/office-tasks";
import { dateKey } from "@/lib/format";
import type { AppContext } from "../auth/app-session";
import { getById, getManyByIds, list, orgQuery, type WhereClause } from "../db";

const PARALLEL = 5;
/** Uma consulta por empresa: é o filtro que o índice resolve depressa, qualquer que seja o tamanho do escritório. */
async function perClient<T>(ctx: AppContext, run: (clientId: string) => Promise<T[]>, only?: string): Promise<T[]> {
  const ids = only ? [only].filter((id) => ctx.clientIds.has(id)) : [...ctx.clientIds];
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += PARALLEL) out.push(...(await Promise.all(ids.slice(i, i + PARALLEL).map(run))).flat());
  return out;
}

/** A pessoa vê a pasta, e quem abriu a prévia também. */
const sees = (ctx: AppContext, folder: string): boolean => !ctx.hidden.has(folder) && seesFolder(ctx.person, folder);
/** O arquivo de uma pasta que ela vê, ou que ela mesma mandou. */
const seesDoc = (ctx: AppContext, f: Pick<DriveFile, "folder" | "uploadedById">): boolean => sees(ctx, f.folder) || (!ctx.hidden.has(f.folder) && f.uploadedById === ctx.person.id);

const foldersOf = cache(async (officeId: string): Promise<DriveFolder[]> => (await getById<OfficeDrive>(COLLECTIONS.partnerDrives, officeId))?.folders ?? []);
/** Nome da empresa, só para quem acompanha mais de uma. */
const companyOf = (ctx: AppContext, clientId: string | null): string | undefined => (ctx.clients.length > 1 ? ctx.clients.find((c) => c.id === clientId)?.tradeName : undefined);
export const ownFolders = foldersOf;

// ---------------------------------------------------------------------------
// Documentos
// ---------------------------------------------------------------------------

export interface AppDoc {
  id: string;
  title: string;
  company?: string;
  folder: string;
  /** Mês a que se refere ("11/2026"). */
  period?: string;
  /** Quando entrou no app. */
  day: string;
  dayText: string;
  /** O escritório mandou e ninguém do cliente abriu. */
  isNew: boolean;
  /** Mandado pelo cliente. */
  sentBy?: string;
  pay?: { state: PaymentState; dueText: string; dueDate: string; amount?: number; code?: string; paidText?: string };
}

const LISTED: readonly (keyof DriveFile)[] = ["name", "folder", "competence", "clientId", "status", "inApp", "app", "fromClient", "uploadedById", "uploadedByName", "completedAt", "mimeType", "size"];

async function docsOf(ctx: AppContext, where: WhereClause[], limit: number, only?: string): Promise<DriveFile[]> {
  const rows = await perClient(
    ctx,
    async (clientId) => {
      const query = orgQuery(COLLECTIONS.partnerFiles, [["clientId", "==", clientId], ["inApp", "==", true], ["status", "==", "ativo"], ...where]);
      const { docs } = await query
        .orderBy("app.at", "desc")
        .limit(limit)
        .select(...LISTED)
        .get();
      return docs.map((d) => ({ ...(d.data() as unknown as DriveFile), id: d.id }));
    },
    only,
  );
  return rows.filter((f) => seesDoc(ctx, f)).sort((a, b) => b.app!.at.localeCompare(a.app!.at) || a.id.localeCompare(b.id));
}

function docView(ctx: AppContext, folders: readonly DriveFolder[], today: string, f: DriveFile): AppDoc {
  const at = f.app?.at ?? f.createdAt;
  const day = dateKey(new Date(at));
  const state = paymentState(f.app, today);
  return {
    id: f.id,
    title: fileTitle(f.name),
    company: companyOf(ctx, f.clientId),
    folder: appFolderLabel(f.folder, folders),
    period: competenceLabel(f.competence ?? undefined) || undefined,
    day,
    dayText: day === today ? "Hoje" : day === addDays(today, -1) ? "Ontem" : shortDay(day, today),
    isNew: !f.fromClient && !f.app?.seenAt,
    sentBy: f.fromClient ? (f.uploadedById === ctx.person.id ? "Você" : f.uploadedByName) : undefined,
    pay: state
      ? {
          state,
          dueText: state === "paga" ? "Paga" : payDueText(f.app!.dueDate!, today),
          dueDate: f.app!.dueDate!,
          amount: f.app!.amount,
          code: f.app!.payCode,
          paidText: f.app!.paidAt ? `Marcada como paga por ${f.app!.paidByName ?? "alguém da empresa"} em ${shortDay(dateKey(new Date(f.app!.paidAt)), today)}` : undefined,
        }
      : undefined,
  };
}

const DOCS_PAGE = 30;
const MAX_PAGES = 20;

export interface DocsQuery {
  /** Empresa. */
  clientId?: string;
  folder?: string;
  q?: string;
  /** Quantas páginas já estão na tela ("Mostrar mais"). */
  pages: number;
}
export interface DocsPage {
  rows: AppDoc[];
  more: boolean;
  folders: { key: string; label: string }[];
}

/** Documentos do app, dos mais novos aos mais antigos. */
export async function listDocuments(ctx: AppContext, query: DocsQuery): Promise<DocsPage> {
  const today = dateKey(new Date());
  const size = DOCS_PAGE * Math.min(Math.max(1, Math.trunc(query.pages) || 1), MAX_PAGES);
  const where: WhereClause[] = query.folder ? [["folder", "==", query.folder]] : [];
  for (const word of [...new Set(wordsOf(query.q ?? "").map((w) => w.slice(0, 12)))].slice(0, 5)) where.push(["terms", "array-contains", word]);
  const [own, found, recent] = await Promise.all([foldersOf(ctx.office.id), docsOf(ctx, where, size + 1, query.clientId), docsOf(ctx, [], 200, query.clientId)]);
  // Só as pastas em que há algo para esta pessoa.
  const used = [...new Set(recent.map((f) => f.folder))];
  const folders = used.map((key) => ({ key, label: appFolderLabel(key, own) })).sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
  return { rows: found.slice(0, size).map((f) => docView(ctx, own, today, f)), more: found.length > size, folders };
}

/** O arquivo, se esta pessoa pode abri-lo: publicado, de empresa dela e de pasta que ela vê (ou da conversa dela). */
export async function openableFile(ctx: AppContext, id: string): Promise<DriveFile | null> {
  const f = await getById<DriveFile>(COLLECTIONS.partnerFiles, id);
  if (!f || f.officeId !== ctx.office.id || f.status !== "ativo" || !f.inApp || !f.clientId || !ctx.clientIds.has(f.clientId)) return null;
  if (seesDoc(ctx, f)) return f;
  return !ctx.hidden.has(f.folder) && f.ticketId && (await visibleTicket(ctx, f.ticketId)) ? f : null;
}

export interface AppDocPage extends AppDoc {
  clientId: string;
  /** Nome com a extensão, para salvar e compartilhar. */
  fileName: string;
  size: number;
  mimeType: string;
  /** Mandado em resposta a um pedido. */
  fromAsk?: string;
}

export async function getDocument(ctx: AppContext, id: string): Promise<AppDocPage | null> {
  const f = await openableFile(ctx, id);
  if (!f) return null;
  const ask = f.askId ? await getById<AppAsk>(COLLECTIONS.partnerAppAsks, f.askId) : null;
  return { ...docView(ctx, await foldersOf(ctx.office.id), dateKey(new Date()), f), clientId: f.clientId!, fileName: f.name, size: f.size, mimeType: f.mimeType, fromAsk: ask && ask.officeId === ctx.office.id ? askName(ask) : undefined };
}

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

export interface AppAskRow {
  id: string;
  name: string;
  note?: string;
  company?: string;
  state: AskState;
  stateLabel: string;
  dueText: string;
  /** O que faltou, se o escritório devolveu. */
  returned?: string;
}

const visibleAsk = (ctx: AppContext, a: AppAsk): boolean => a.officeId === ctx.office.id && ctx.clientIds.has(a.clientId) && sees(ctx, a.folder);
function askView(ctx: AppContext, a: AppAsk, today: string): AppAskRow {
  const state = askState(a, today);
  return { id: a.id, name: askName(a), note: a.note, company: companyOf(ctx, a.clientId), state, stateLabel: ASK_STATE_LABELS[state], dueText: askDueText(a.dueDate, today), returned: a.returned?.reason };
}

/** O que falta mandar, do prazo mais próximo ao mais distante. Uma leitura por pedido (o menu também usa). */
export const openAsks = cache(async (ctx: AppContext): Promise<AppAskRow[]> => {
  const today = dateKey(new Date());
  const rows = await list<AppAsk>(COLLECTIONS.partnerAppAsks, { where: [["officeId", "==", ctx.office.id], ["status", "==", "aberto"], ["clientId", "in", [...ctx.clientIds]]] });
  return rows
    .filter((a) => visibleAsk(ctx, a))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title, "pt-BR"))
    .map((a) => askView(ctx, a, today));
});

export async function askFor(ctx: AppContext, id: string): Promise<AppAsk | null> {
  const ask = await getById<AppAsk>(COLLECTIONS.partnerAppAsks, id);
  return ask && visibleAsk(ctx, ask) ? ask : null;
}

export interface AppAskPage extends AppAskRow {
  open: boolean;
  /** Nome que as fotos ganham ao subir. */
  fileName: string;
  /** O que a empresa respondeu por escrito. */
  answer?: string;
  /** Como fechou, quando não foi por resposta do cliente. */
  closedText?: string;
  files: { id: string; title: string; sentBy: string; dayText: string }[];
}

export async function getAsk(ctx: AppContext, id: string): Promise<AppAskPage | null> {
  const ask = await askFor(ctx, id);
  if (!ask) return null;
  const today = dateKey(new Date());
  const found = await getManyByIds<DriveFile>(COLLECTIONS.partnerFiles, ask.fileIds);
  const files = ask.fileIds.flatMap((fileId) => {
    const f = found.get(fileId);
    return f?.status === "ativo" && f.inApp && f.clientId === ask.clientId && !ctx.hidden.has(f.folder) ? [{ id: f.id, title: fileTitle(f.name), sentBy: f.uploadedById === ctx.person.id ? "Você" : f.uploadedByName, dayText: shortDay(dateKey(new Date(f.completedAt ?? f.createdAt)), today) }] : [];
  });
  const closedText = ask.status === "dispensado" ? (ask.closedByClient ? `${ask.closedByName ?? "Alguém da empresa"} respondeu que não tem${ask.reason ? `: ${ask.reason}` : "."}` : "O escritório dispensou este pedido.") : ask.status === "recebido" && !ask.fileIds.length && !ask.answer ? "O escritório já recebeu." : undefined;
  return { ...askView(ctx, ask, today), open: ask.status === "aberto", fileName: askFileName(ask), answer: ask.answer, closedText, files };
}

/** O que esta empresa mandou por último, por qualquer pessoa. */
export async function lastSent(ctx: AppContext, limit = 10): Promise<AppDoc[]> {
  const [own, files] = await Promise.all([foldersOf(ctx.office.id), docsOf(ctx, [["fromClient", "==", true]], limit)]);
  return files.slice(0, limit).map((f) => docView(ctx, own, dateKey(new Date()), f));
}

/** Arquivos que a pessoa começou a mandar hoje (para o limite do dia). */
export async function sentToday(ctx: AppContext, today: string): Promise<number> {
  const { docs } = await orgQuery(COLLECTIONS.partnerFiles, [["uploadedById", "==", ctx.person.id], ["sentMonth", "==", today.slice(0, 7)]]).select("createdAt").get();
  return docs.filter((d) => dateKey(new Date(String(d.get("createdAt")))) === today).length;
}

/** Só do próprio envio: quem não o abriu não o enxerga. */
export async function ownUpload(ctx: AppContext, id: string): Promise<DriveFile | null> {
  const f = await getById<DriveFile>(COLLECTIONS.partnerFiles, id);
  return f && f.officeId === ctx.office.id && f.uploadedById === ctx.person.id ? f : null;
}

// ---------------------------------------------------------------------------
// Solicitações
// ---------------------------------------------------------------------------

export interface AppTicketRow {
  id: string;
  subject: string;
  kind: TicketKind;
  company?: string;
  state: TicketState;
  stateLabel: string;
  unread: boolean;
  dayText: string;
}

const seesTicket = (ctx: AppContext, t: Pick<AppTicket, "officeId" | "clientId" | "personId" | "department">): boolean =>
  t.officeId === ctx.office.id && ctx.clientIds.has(t.clientId) && (t.personId === ctx.person.id || sees(ctx, t.department));
export async function visibleTicket(ctx: AppContext, id: string): Promise<AppTicket | null> {
  const ticket = await getById<AppTicket>(COLLECTIONS.partnerAppTickets, id);
  return ticket && seesTicket(ctx, ticket) ? ticket : null;
}

const TICKET_LIST = 50;
const TICKET_FIELDS: readonly (keyof AppTicket)[] = ["officeId", "clientId", "personId", "department", "subject", "kind", "status", "waiting", "unread", "lastMessageAt"];
const dayText = (at: string, today: string) => {
  const day = dateKey(new Date(at));
  return day === today ? "Hoje" : day === addDays(today, -1) ? "Ontem" : shortDay(day, today);
};

/** As solicitações, primeiro as que esperam o cliente. Uma leitura por pedido (o menu também usa). */
export const listTickets = cache(async (ctx: AppContext): Promise<AppTicketRow[]> => {
  const today = dateKey(new Date());
  const rows = await perClient(ctx, async (clientId) => {
    const { docs } = await orgQuery(COLLECTIONS.partnerAppTickets, [["clientId", "==", clientId]])
      .orderBy("lastMessageAt", "desc")
      .limit(TICKET_LIST)
      .select(...TICKET_FIELDS)
      .get();
    return docs.map((d) => ({ ...(d.data() as unknown as AppTicket), id: d.id }));
  });
  return sortTickets(
    rows.filter((t) => seesTicket(ctx, t)),
    "cliente",
  ).map((t) => ({ id: t.id, subject: t.subject, kind: t.kind, company: companyOf(ctx, t.clientId), state: ticketState(t), stateLabel: TICKET_STATE_LABELS.cliente[ticketState(t)], unread: t.unread.cliente, dayText: dayText(t.lastMessageAt, today) }));
});

export interface AppTicketPage extends AppTicketRow {
  clientId: string;
  about?: { id: string; name: string };
  messages: { id: string; mine: boolean; fromOffice: boolean; byName: string; at: string; text: string; files: { id: string; name: string; available: boolean }[] }[];
}

export async function getTicket(ctx: AppContext, id: string): Promise<AppTicketPage | null> {
  const t = await visibleTicket(ctx, id);
  if (!t) return null;
  const today = dateKey(new Date());
  const ids = [...new Set([...t.messages.flatMap((m) => m.files?.map((f) => f.id) ?? []), ...(t.aboutFileId ? [t.aboutFileId] : [])])];
  const files = await getManyByIds<DriveFile>(COLLECTIONS.partnerFiles, ids);
  const available = (fileId: string) => {
    const f = files.get(fileId);
    return Boolean(f && f.status === "ativo" && f.inApp && f.clientId === t.clientId && !ctx.hidden.has(f.folder));
  };
  return {
    id: t.id,
    clientId: t.clientId,
    subject: t.subject,
    kind: t.kind,
    company: companyOf(ctx, t.clientId),
    state: ticketState(t),
    stateLabel: TICKET_STATE_LABELS.cliente[ticketState(t)],
    unread: t.unread.cliente,
    dayText: dayText(t.lastMessageAt, today),
    about: t.aboutFileId && available(t.aboutFileId) ? { id: t.aboutFileId, name: fileTitle(t.aboutFileName ?? "Documento") } : undefined,
    messages: t.messages.map((m) => ({ id: m.id, mine: m.byId === ctx.person.id, fromOffice: m.side === "escritorio", byName: m.byName, at: m.at, text: m.text, files: (m.files ?? []).map((f) => ({ ...f, available: available(f.id) })) })),
  };
}

// ---------------------------------------------------------------------------
// Início
// ---------------------------------------------------------------------------

export interface AppHome {
  asks: AppAskRow[];
  toPay: AppDoc[];
  /** Não abertos nos últimos 30 dias, fora os que já estão em "para pagar". */
  news: AppDoc[];
  tickets: AppTicketRow[];
}

const NEWS_DAYS = 30;

export async function getHome(ctx: AppContext): Promise<AppHome> {
  const today = dateKey(new Date());
  const [asks, tickets, own, files] = await Promise.all([openAsks(ctx), listTickets(ctx), foldersOf(ctx.office.id), docsOf(ctx, [], 100)]);
  const toPay = files.filter((f) => isToPay(f.app, today)).sort((a, b) => a.app!.dueDate!.localeCompare(b.app!.dueDate!));
  const since = addDays(today, -NEWS_DAYS);
  const news = files.filter((f) => !toPay.includes(f) && !f.fromClient && !f.app!.seenAt && dateKey(new Date(f.app!.at)) >= since);
  return { asks, toPay: toPay.map((f) => docView(ctx, own, today, f)), news: news.map((f) => docView(ctx, own, today, f)), tickets: tickets.filter((t) => t.unread || t.state === "cliente") };
}
