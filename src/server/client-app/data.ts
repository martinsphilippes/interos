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
import { addDays, addMonths, monthOf } from "@/domain/partners/bank-calendar";
import { UNPAID_DAYS, appFolderLabel, followsFolder, isToPay, payDueText, paymentState, shortDay, type PaymentState } from "@/domain/partners/client-app";
import { ASK_STATE_LABELS, askDueText, askFileName, askName, askState, type AppAsk, type AskState } from "@/domain/partners/client-app-asks";
import { fileTitle } from "@/domain/partners/client-app-digest";
import { TICKET_STATE_LABELS, sortTickets, ticketState, type AppTicket, type TicketKind, type TicketState } from "@/domain/partners/client-app-tickets";
import { billOf, chargeItems, chargeView, payeeOf, type Bill, type BillState, type ChargePayee, type ChargeView } from "@/domain/partners/office-charges";
import { wordsOf, type DriveFile, type DriveFolder, type OfficeDrive } from "@/domain/partners/office-drive";
import type { FinanceEntry, FinanceSettings } from "@/domain/partners/office-finance";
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

/** A pessoa acompanha a pasta, e ela não está reservada nesta abertura. */
const sees = (ctx: AppContext, folder: string): boolean => !ctx.hidden.has(folder) && followsFolder(ctx.person, folder);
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

/** O que `seesDoc` diz, na consulta: o limite conta só o que a pessoa vê. Quem não vê tudo tem também o que ela mandou. */
function seenBy(ctx: AppContext): WhereClause[][] {
  const open: WhereClause[] = [...ctx.hidden].map((folder) => ["folder", "!=", folder]);
  if (!ctx.person.folders) return [open];
  const folders = ctx.person.folders.filter((f) => !ctx.hidden.has(f));
  return [...(folders.length ? [[["folder", "in", folders] as WhereClause]] : []), [...open, ["uploadedById", "==", ctx.person.id]]];
}

/** Os mais novos de cada empresa. `dueFrom`: só as guias que vencem desse dia em diante. */
async function docsOf(ctx: AppContext, where: WhereClause[], limit: number, { only, dueFrom }: { only?: string; dueFrom?: string } = {}): Promise<DriveFile[]> {
  const rows = await perClient(
    ctx,
    async (clientId) => {
      const pages = await Promise.all(
        seenBy(ctx).map((seen) => {
          const query = orgQuery(COLLECTIONS.partnerFiles, [["clientId", "==", clientId], ["inApp", "==", true], ["status", "==", "ativo"], ...seen, ...where]);
          return (dueFrom ? query.where("app.dueDate", ">=", dueFrom) : query)
            .orderBy("app.at", "desc")
            .limit(limit)
            .select(...LISTED)
            .get();
        }),
      );
      return pages.flatMap(({ docs }) => docs.map((d) => ({ ...(d.data() as unknown as DriveFile), id: d.id })));
    },
    only,
  );
  return [...new Map(rows.map((f) => [f.id, f])).values()].filter((f) => seesDoc(ctx, f)).sort((a, b) => b.app!.at.localeCompare(a.app!.at) || a.id.localeCompare(b.id));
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
  const [own, found, recent] = await Promise.all([foldersOf(ctx.office.id), docsOf(ctx, where, size + 1, { only: query.clientId }), docsOf(ctx, [], 200, { only: query.clientId })]);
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
  if (ctx.hidden.has(f.folder) || !f.ticketIds?.length) return null;
  const tickets = await getManyByIds<AppTicket>(COLLECTIONS.partnerAppTickets, f.ticketIds);
  return [...tickets.values()].some((t) => t.clientId === f.clientId && seesTicket(ctx, t)) ? f : null;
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
  return { ...docView(ctx, await foldersOf(ctx.office.id), dateKey(new Date()), f), clientId: f.clientId!, fileName: f.name, size: f.size, mimeType: f.mimeType, fromAsk: ask && ask.officeId === ctx.office.id && ask.clientId === f.clientId ? askName(ask) : undefined };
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
    return f?.status === "ativo" && f.inApp && f.clientId === ask.clientId && seesDoc(ctx, f) ? [{ id: f.id, title: fileTitle(f.name), sentBy: f.uploadedById === ctx.person.id ? "Você" : f.uploadedByName, dayText: shortDay(dateKey(new Date(f.completedAt ?? f.createdAt)), today) }] : [];
  });
  const closedText = ask.status === "dispensado" ? (ask.closedByClient ? `${ask.closedByName ?? "Alguém da empresa"} respondeu que não tem${ask.reason ? `: ${ask.reason}` : "."}` : "O escritório dispensou este pedido.") : ask.status === "recebido" && !ask.fileIds.length && !ask.answer ? "O escritório já recebeu." : undefined;
  return { ...askView(ctx, ask, today), open: ask.status === "aberto", fileName: askFileName(ask), answer: ask.answer, closedText, files };
}

/** O que esta empresa mandou por último, por qualquer pessoa. */
export async function lastSent(ctx: AppContext, limit = 10): Promise<AppDoc[]> {
  const [own, files] = await Promise.all([foldersOf(ctx.office.id), docsOf(ctx, [["fromClient", "==", true]], limit)]);
  return files.slice(0, limit).map((f) => docView(ctx, own, dateKey(new Date()), f));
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
  ).map((t) => ({ id: t.id, subject: t.subject, kind: t.kind, company: companyOf(ctx, t.clientId), state: ticketState(t), stateLabel: TICKET_STATE_LABELS[ticketState(t)], unread: t.unread.cliente, dayText: dayText(t.lastMessageAt, today) }));
});

export interface AppTicketPage extends AppTicketRow {
  clientId: string;
  about?: { id: string; name: string };
  /** A conta do comprovante, para quem vê as contas com o escritório. */
  bill?: { id: string; title: string };
  messages: { id: string; mine: boolean; fromOffice: boolean; byName: string; at: string; text: string; files: { id: string; name: string; available: boolean }[] }[];
}

export async function getTicket(ctx: AppContext, id: string): Promise<AppTicketPage | null> {
  const t = await visibleTicket(ctx, id);
  if (!t) return null;
  const today = dateKey(new Date());
  const ids = [...new Set([...t.messages.flatMap((m) => m.files?.map((f) => f.id) ?? []), ...(t.aboutFileId ? [t.aboutFileId] : [])])];
  const [files, bill] = await Promise.all([getManyByIds<DriveFile>(COLLECTIONS.partnerFiles, ids), t.billId ? getBill(ctx, t.billId) : null]);
  // O que entrou na conversa se abre por ela, mesmo de uma pasta que a pessoa não acompanha; reservada, não: nem o nome.
  const inside = (f: DriveFile | undefined) => Boolean(f && f.status === "ativo" && f.inApp && f.clientId === t.clientId && !ctx.hidden.has(f.folder));
  const attached = ({ id, name }: { id: string; name: string }) => {
    const f = files.get(id);
    return { id, name: f && ctx.hidden.has(f.folder) ? "Documento" : name, available: inside(f) };
  };
  const about = t.aboutFileId ? files.get(t.aboutFileId) : undefined;
  return {
    id: t.id,
    clientId: t.clientId,
    subject: t.subject,
    kind: t.kind,
    company: companyOf(ctx, t.clientId),
    state: ticketState(t),
    stateLabel: TICKET_STATE_LABELS[ticketState(t)],
    unread: t.unread.cliente,
    dayText: dayText(t.lastMessageAt, today),
    about: about && inside(about) && seesDoc(ctx, about) ? { id: about.id, name: fileTitle(t.aboutFileName ?? "Documento") } : undefined,
    bill: bill?.clientId === t.clientId ? { id: bill.id, title: bill.title } : undefined,
    messages: t.messages.map((m) => ({ id: m.id, mine: m.byId === ctx.person.id, fromOffice: m.side === "escritorio", byName: m.byName, at: m.at, text: m.text, files: (m.files ?? []).map(attached) })),
  };
}

// ---------------------------------------------------------------------------
// Contas com o escritório (seção 8.6)
// ---------------------------------------------------------------------------

/** O escritório cobra pelo app, e a pessoa acompanha o financeiro da empresa. */
export const seesBills = (ctx: AppContext): boolean => ctx.bills && sees(ctx, "financeiro");

/** Nada além disto sai do lançamento: a observação e o histórico são do escritório. */
const BILL_FIELDS = ["officeId", "kind", "clientId", "description", "category", "competence", "installment", "amount", "dueDate", "status", "open", "told", "paidOn", "paidAmount"] as const;
type BillEntry = Pick<FinanceEntry, "id" | (typeof BILL_FIELDS)[number]>;
const PAID_MONTHS = 12;

/** Os ajustes do financeiro; null = esta pessoa não vê as contas aqui. */
const billSettings = cache(async (ctx: AppContext): Promise<FinanceSettings | null> => {
  const settings = seesBills(ctx) ? await getById<FinanceSettings>(COLLECTIONS.partnerFinanceSettings, ctx.office.id) : null;
  return settings?.inApp ? settings : null;
});
async function billEntries(ctx: AppContext, where: WhereClause[]): Promise<BillEntry[]> {
  const { docs } = await orgQuery(COLLECTIONS.partnerFinanceEntries, [["officeId", "==", ctx.office.id], ["clientId", "in", [...ctx.clientIds]], ["kind", "==", "receber"], ...where]).select(...BILL_FIELDS).get();
  return docs.map((d) => ({ ...(d.data() as unknown as BillEntry), id: d.id }));
}

export interface AppCompanyBills extends ChargeView {
  id: string;
  name: string;
  /** Pagas nos últimos doze meses, da mais nova à mais antiga. */
  paid: Bill[];
}
export interface AppBills {
  /** Só as empresas com alguma conta, primeiro as que têm atraso. Cada uma paga a sua. */
  companies: AppCompanyBills[];
  /** Ausente = o escritório não cadastrou a chave Pix. */
  payee?: ChargePayee;
}

const urgency = ({ now: [first] }: AppCompanyBills): number => (first?.state === "vencida" ? 0 : first ? 1 : 2);

/** As contas das empresas desta pessoa com o escritório; null = ela não as vê aqui. */
export async function getBills(ctx: AppContext): Promise<AppBills | null> {
  const settings = await billSettings(ctx);
  if (!settings) return null;
  const today = dateKey(new Date());
  const months = Array.from({ length: PAID_MONTHS }, (_, i) => addMonths(monthOf(today), -i));
  const [open, paid] = await Promise.all([billEntries(ctx, [["open", "==", true]]), billEntries(ctx, [["status", "==", "pago"], ["paidMonth", "in", months]])]);
  const companies = ctx.clients.map(({ id, tradeName }): AppCompanyBills => {
    const about = { clientName: tradeName, pix: settings.pix, today };
    const done = paid.filter((e) => e.clientId === id).sort((a, b) => b.paidOn!.localeCompare(a.paidOn!) || b.dueDate.localeCompare(a.dueDate));
    return { id, name: tradeName, ...chargeView(chargeItems(open, id, today), about), paid: done.map((e) => billOf(e, about)) };
  });
  return { companies: companies.filter((c) => c.now.length || c.checking.length || c.paid.length).sort((a, b) => urgency(a) - urgency(b)), payee: payeeOf(settings.pix) };
}

export interface AppBillPage extends Bill {
  clientId: string;
  company?: string;
  payee?: ChargePayee;
}
export async function getBill(ctx: AppContext, id: string): Promise<AppBillPage | null> {
  const settings = await billSettings(ctx);
  const e = settings ? await getById<FinanceEntry>(COLLECTIONS.partnerFinanceEntries, id) : null;
  const client = ctx.clients.find((c) => c.id === e?.clientId);
  if (!settings || !e || !client || e.officeId !== ctx.office.id || e.kind !== "receber") return null;
  const today = dateKey(new Date());
  // A que vence daqui a meses ainda não aparece: o escritório pode mudá-la até lá.
  if (e.status !== "pago" && !chargeItems([e], client.id, today).length) return null;
  return { ...billOf(e, { clientName: client.tradeName, pix: settings.pix, today }), clientId: client.id, company: companyOf(ctx, client.id), payee: payeeOf(settings.pix) };
}

// ---------------------------------------------------------------------------
// Início
// ---------------------------------------------------------------------------

/** Guia ou conta com o escritório, no que pede pagamento. */
export interface AppDue {
  id: string;
  /** Tela que abre, a partir do endereço do app. */
  path: string;
  title: string;
  company?: string;
  amount?: number;
  dueDate: string;
  state: PaymentState | BillState;
  dueText: string;
}

export interface AppHome {
  asks: AppAskRow[];
  toPay: AppDue[];
  /** Não abertos nos últimos 30 dias, fora os que já estão em "para pagar". */
  news: AppDoc[];
  tickets: AppTicketRow[];
}

const NEWS_DAYS = 30;
/** Antes disto a conta com o escritório fica só em Pagamentos: com o honorário do mês que vem na lista, nunca haveria "Tudo em dia". */
const BILL_SOON_DAYS = 7;

/** As contas atrasadas e as que vencem nestes dias. */
async function billsDue(ctx: AppContext, today: string): Promise<AppDue[]> {
  const settings = await billSettings(ctx);
  const open = settings ? await billEntries(ctx, [["open", "==", true]]) : [];
  return ctx.clients.flatMap(({ id, tradeName }) => {
    const { now, later } = chargeView(chargeItems(open, id, today), { clientName: tradeName, today });
    return [...now, ...later].filter((b) => b.dueDate <= addDays(today, BILL_SOON_DAYS)).map((b) => ({ id: b.id, path: `/pagamentos/${b.id}`, title: b.title, company: companyOf(ctx, id), amount: b.amount, dueDate: b.dueDate, state: b.state, dueText: b.stateText }));
  });
}
const guideDue = ({ id, title, company, pay }: AppDoc): AppDue => ({ id, path: `/documentos/${id}`, title, company, amount: pay!.amount, dueDate: pay!.dueDate, state: pay!.state, dueText: pay!.dueText });

export async function getHome(ctx: AppContext): Promise<AppHome> {
  const today = dateKey(new Date());
  // As guias têm consulta própria: publicadas há semanas, não estariam entre os documentos mais novos.
  const [asks, tickets, own, files, guides, bills] = await Promise.all([openAsks(ctx), listTickets(ctx), foldersOf(ctx.office.id), docsOf(ctx, [], 100), docsOf(ctx, [], 200, { dueFrom: addDays(today, -UNPAID_DAYS) }), billsDue(ctx, today)]);
  const unpaid = guides.filter((f) => isToPay(f.app, today)).map((f) => guideDue(docView(ctx, own, today, f)));
  const toPay = [...unpaid, ...bills].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title, "pt-BR"));
  const listed = new Set(unpaid.map((d) => d.id));
  const since = addDays(today, -NEWS_DAYS);
  const news = files.filter((f) => !listed.has(f.id) && !f.fromClient && !f.app!.seenAt && dateKey(new Date(f.app!.at)) >= since);
  return { asks, toPay, news: news.map((f) => docView(ctx, own, today, f)), tickets: tickets.filter((t) => t.unread || t.state === "cliente") };
}
