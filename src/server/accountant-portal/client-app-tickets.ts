/** Portal do Contador — AppInter: solicitações dos clientes, do lado do escritório (seção 8.5). */
import { COLLECTIONS } from "@/domain/types";
import { monthOf } from "@/domain/partners/bank-calendar";
import { isOpenGuide } from "@/domain/partners/client-app";
import { stillOpenFor, ticketView, ticketHolder, TICKET_VIEWS, type ClientAccess, type TicketView } from "@/domain/partners/client-app-office";
import { sortTickets, type AppTicket, type TicketKind } from "@/domain/partners/client-app-tickets";
import type { OfficeDepartment } from "@/domain/partners/office-clients";
import type { DriveFile } from "@/domain/partners/office-drive";
import { entryText, entryTitle, isLate, isTold, type FinanceEntry } from "@/domain/partners/office-finance";
import type { OfficeTask, OfficeTaskStatus } from "@/domain/partners/office-tasks";
import type { AppHome } from "./client-app";
import { fieldsOwn, getManyOwn, getOwn, type PortalScope } from "./scope";
import { activePeople, type TaskPerson } from "./tasks";

export interface TicketRow {
  id: string;
  clientId: string;
  clientName: string;
  subject: string;
  kind: TicketKind;
  department: OfficeDepartment;
  view: TicketView;
  /** Tem mensagem do cliente que ninguém do escritório abriu. */
  unread: boolean;
  openedByName: string;
  /** Quem cuida: o responsável dela ou o do departamento no cliente. */
  holderId?: string;
  lastMessageAt: string;
}

const ROW_FIELDS = ["clientId", "subject", "kind", "department", "status", "waiting", "unread", "openedByName", "assigneeId", "lastMessageAt"] as const;
type RowRecord = Pick<AppTicket, (typeof ROW_FIELDS)[number]> & { id: string };

export const TICKETS_PAGE_SIZE = 50;
/** Concluídas que a tela lê: as mais recentes. */
const MAX_CLOSED = 500;

export interface TicketPage {
  rows: TicketRow[];
  total: number;
  page: number;
  counts: Record<TicketView, number>;
  people: TaskPerson[];
}

export interface TicketQuery {
  view: TicketView;
  clientId?: string;
  /** Só as desta pessoa. */
  holderId?: string;
  page: number;
}

function rowOf(home: AppHome, active: ReadonlySet<string>, t: RowRecord): TicketRow {
  return {
    id: t.id,
    clientId: t.clientId,
    clientName: home.clients.find((c) => c.id === t.clientId)?.name ?? "Cliente",
    subject: t.subject,
    kind: t.kind,
    department: t.department,
    view: ticketView(t),
    unread: t.unread.escritorio,
    openedByName: t.openedByName,
    holderId: ticketHolder(t, home.records.find((c) => c.id === t.clientId)?.owners, active),
    lastMessageAt: t.lastMessageAt,
  };
}

/** Quem espera o escritório há mais tempo vem primeiro. */
export async function listOfficeTickets(scope: PortalScope, home: AppHome, query: TicketQuery): Promise<TicketPage> {
  const by = query.clientId ? [["clientId", "==", query.clientId] as ["clientId", "==", string]] : [];
  const [open, closed, people] = await Promise.all([
    fieldsOwn<AppTicket, (typeof ROW_FIELDS)[number]>(COLLECTIONS.partnerAppTickets, scope, [["status", "==", "aberta"], ...by], ROW_FIELDS),
    fieldsOwn<AppTicket, (typeof ROW_FIELDS)[number]>(COLLECTIONS.partnerAppTickets, scope, [["status", "==", "concluida"], ...by], ROW_FIELDS, { by: "lastMessageAt", limit: MAX_CLOSED }),
    activePeople(scope),
  ]);
  const active = new Set(people.map((p) => p.id));
  const live = stillOpenFor(home.clients, query.clientId);
  const all = sortTickets([...open.filter((t) => live(t.clientId)), ...closed], "escritorio")
    .map((t) => rowOf(home, active, t))
    .filter((r) => !query.holderId || r.holderId === query.holderId);
  const shown = all.filter((r) => r.view === query.view);
  const page = Math.min(Math.max(1, Math.trunc(query.page)), Math.max(1, Math.ceil(shown.length / TICKETS_PAGE_SIZE)));
  return {
    rows: shown.slice((page - 1) * TICKETS_PAGE_SIZE, page * TICKETS_PAGE_SIZE),
    total: shown.length,
    page,
    counts: Object.fromEntries(TICKET_VIEWS.map((v) => [v, all.filter((r) => r.view === v).length])) as Record<TicketView, number>,
    people,
  };
}

export interface TicketDetail extends TicketRow {
  access: ClientAccess;
  /** Responsável escolhido nela; vazio = quem cuida do departamento no cliente. */
  assigneeId?: string;
  /** `guide`: é uma guia que continua no app sem pagar; a resposta pode trocá-la pela nova, guardada no mesmo lugar. */
  about?: { id: string; name: string; available: boolean; guide?: { dueDate: string; folder: string; competence: string | null } };
  task?: { id: string; title: string; status: OfficeTaskStatus; dueMonth: string };
  /** A conta do comprovante: só para quem vê o financeiro. */
  bill?: TicketBill;
  closedAt?: string;
  closedByName?: string;
  messages: { id: string; fromOffice: boolean; byName: string; at: string; text: string; files: { id: string; name: string; available: boolean }[] }[];
}

export interface TicketBill {
  title: string;
  amount: number;
  /** "Pagamento avisado. Confira no extrato.", "Vence em 3 dias", "Recebido em 09/01/2027". */
  stateText: string;
  /** Filtro do Movimento em que ela aparece: situação e mês. */
  situation: "avisado" | "vencido" | "aberto" | "pago" | "cancelado";
  month: string;
}
function billOf(e: FinanceEntry, today: string): TicketBill {
  const situation = !e.open ? (e.status === "pago" ? "pago" : "cancelado") : isTold(e) ? "avisado" : isLate(e, today) ? "vencido" : "aberto";
  // O atrasado e o avisado, de qualquer mês, ficam à vista no mês corrente.
  const month = situation === "avisado" || situation === "vencido" ? monthOf(today) : (e.paidMonth ?? e.dueMonth);
  return { title: entryTitle(e), amount: e.paidAmount ?? e.amount, stateText: situation === "avisado" ? "Pagamento avisado. Confira no extrato." : entryText(e, today), situation, month };
}

/** A conversa inteira. null = não existe (ou é de outro escritório). `finance`: quem lê vê o financeiro do escritório. */
export async function getOfficeTicket(scope: PortalScope, home: AppHome, id: string, finance = false): Promise<TicketDetail | null> {
  const t = await getOwn<AppTicket>(COLLECTIONS.partnerAppTickets, scope, id);
  if (!t) return null;
  const ids = [...new Set([...t.messages.flatMap((m) => m.files?.map((f) => f.id) ?? []), ...(t.aboutFileId ? [t.aboutFileId] : [])])];
  const [found, task, bill, people] = await Promise.all([
    getManyOwn<DriveFile>(COLLECTIONS.partnerFiles, scope, ids),
    t.taskId && scope.submodules.has("tarefas") ? getOwn<OfficeTask>(COLLECTIONS.partnerTasks, scope, t.taskId) : null,
    t.billId && finance ? getOwn<FinanceEntry>(COLLECTIONS.partnerFinanceEntries, scope, t.billId) : null,
    activePeople(scope),
  ]);
  const usable = new Set(found.filter((f) => f.status === "ativo" && !home.hidden.includes(f.folder)).map((f) => f.id));
  // O nome também conta o que é: "Retirada dos sócios.pdf".
  const closed = new Set(found.filter((f) => home.hidden.includes(f.folder)).map((f) => f.id));
  const nameOf = (fileId: string, name: string) => (closed.has(fileId) ? "Documento reservado" : name);
  const guide = found.find((f) => f.id === t.aboutFileId && usable.has(f.id) && isOpenGuide(f));
  return {
    ...rowOf(home, new Set(people.map((p) => p.id)), t),
    access: home.clients.find((c) => c.id === t.clientId)?.access ?? "sem",
    assigneeId: t.assigneeId,
    about: t.aboutFileId ? { id: t.aboutFileId, name: nameOf(t.aboutFileId, t.aboutFileName ?? "Documento"), available: usable.has(t.aboutFileId), guide: guide && { dueDate: guide.app!.dueDate!, folder: guide.folder, competence: guide.competence } } : undefined,
    task: task ? { id: task.id, title: task.title, status: task.status, dueMonth: task.dueMonth } : undefined,
    bill: bill ? billOf(bill, home.today) : undefined,
    closedAt: t.closedAt,
    closedByName: t.closedByName,
    messages: t.messages.map((m) => ({ id: m.id, fromOffice: m.side === "escritorio", byName: m.byName, at: m.at, text: m.text, files: (m.files ?? []).map((f) => ({ id: f.id, name: nameOf(f.id, f.name), available: usable.has(f.id) })) })),
  };
}
