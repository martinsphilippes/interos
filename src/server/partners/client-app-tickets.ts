import "server-only";
/**
 * Portal do Contador — AppInter (seção 8.5): solicitações, dos dois lados da conversa. Quem chama confere a permissão (no
 * portal) ou que a pessoa vê a solicitação (no app).
 */
import { COLLECTIONS } from "@/domain/types";
import { isOpenGuide } from "@/domain/partners/client-app";
import { INACTIVE_CLIENT } from "@/domain/partners/client-app-office";
import {
  MAX_OPEN_TICKETS,
  MAX_TICKET_SUBJECT,
  TICKET_KIND_DEFS,
  closeTicket,
  messageProblem,
  reopenTicket,
  subjectFrom,
  withMessage,
  type AppTicket,
  type TicketKind,
  type TicketMessage,
  type TicketSide,
} from "@/domain/partners/client-app-tickets";
import type { OfficeClient, OfficeDepartment } from "@/domain/partners/office-clients";
import { changeFile, type DriveFile } from "@/domain/partners/office-drive";
import type { OfficeTask } from "@/domain/partners/office-tasks";
import { dateKey } from "@/lib/format";
import { BusinessError } from "../auth/error-classes";
import { ORG_ID, col, getById, newId, orgQuery, stripUndefined, txGetOwn } from "../db";
import { docdb, type Transaction } from "../docdb";
import { lockDrive, lockFiles, writeFile, type DriveAccess } from "./drive";
import { inactiveClients, type PublishItem } from "./client-app-files";
import { activeOfficePerson } from "./office-people";
import type { PartnerActor } from "./service";
import { createTask, type NewTaskInput } from "./tasks";

const ticketRef = (id: string) => col(COLLECTIONS.partnerAppTickets).doc(id);
const entityOf = <T>(snap: { id: string; data(): unknown }): T => ({ ...(snap.data() as object), id: snap.id }) as T;
export const TICKET_NOT_FOUND = "Solicitação não encontrada. Recarregue a página.";
/** O mesmo aviso do sino durante a conversa inteira. */
export const ticketNoticeKey = (id: string): string => `app_sol_${id}`;

/** Quem escreve. O alcance das pastas só importa para o escritório (os anexos dele saem do DriveInter). */
export interface TicketAuthor {
  side: TicketSide;
  actor: PartnerActor;
  access: DriveAccess;
}

export interface MessageInput {
  text: string;
  fileIds: readonly string[];
  /** Guias entre os anexos do escritório: o cliente as vê em "Para pagar", com vencimento, código e lembrete. */
  guides?: readonly PublishItem[];
  /** A guia de que se falava sai do app: a nova está nos anexos. */
  replaces?: boolean;
}

export interface NewTicket extends Omit<MessageInput, "replaces"> {
  clientId: string;
  kind: TicketKind;
  /** Vazio: sai do texto. */
  subject?: string;
  aboutFile?: Pick<DriveFile, "id" | "name">;
}

/** Os anexos da mensagem, conferidos e ligados à solicitação. O que o escritório anexa passa a aparecer no app. */
async function attach(tx: Transaction, officeId: string, ticket: Pick<AppTicket, "id" | "clientId" | "aboutFileId">, input: MessageInput, author: TicketAuthor, now: Date): Promise<{ files: TicketMessage["files"]; write: () => void }> {
  const ids = [...new Set(input.fileIds)];
  if (!ids.length) return { files: undefined, write: () => undefined };
  const at = now.toISOString();
  const byOffice = author.side === "escritorio";
  const guides = new Map((byOffice ? (input.guides ?? []) : []).map(({ id, ...info }) => [id, info]));
  const oldId = byOffice && input.replaces && ticket.aboutFileId && !ids.includes(ticket.aboutFileId) ? ticket.aboutFileId : null;
  const drive = await lockDrive(tx, officeId);
  const ctx = { at, today: dateKey(now), byName: author.actor.name, folders: drive.folders, clientName: () => "Cliente" };
  const locked = await lockFiles(tx, drive, oldId ? [...ids, oldId] : ids, byOffice ? author.access : { restricted: true });
  const files = locked.slice(0, ids.length).map((f) => {
    const own = f?.status === "ativo" && f.clientId === ticket.clientId && (byOffice || f.uploadedById === author.actor.id);
    if (!own) throw new BusinessError("Um dos anexos não está mais disponível. Anexe de novo.");
    const shown = changeFile(f, { kind: "publicar", ...(guides.get(f.id) ?? { dueDate: f.app?.dueDate, amount: f.app?.amount, payCode: f.app?.payCode }) }, ctx);
    if ("error" in shown) throw new BusinessError(shown.error);
    return { ...shown.file, ticketId: shown.file.ticketId ?? ticket.id };
  });
  const old = locked[ids.length];
  const out = old && isOpenGuide(old) ? changeFile(old, { kind: "despublicar" }, ctx) : null;
  return {
    files: files.map((f) => ({ id: f.id, name: f.name })),
    write: () => {
      for (const f of files) writeFile(tx, f, at);
      if (out && "file" in out) writeFile(tx, out.file, at);
    },
  };
}

const save = (tx: Transaction, { id, ...data }: AppTicket, at: string) => tx.set(ticketRef(id), stripUndefined({ ...data, updatedAt: at }));
const messageOf = (author: TicketAuthor, text: string, files: TicketMessage["files"], at: string): TicketMessage => ({ id: newId(COLLECTIONS.partnerAppTickets), at, side: author.side, byId: author.actor.id, byName: author.actor.name, text, files });

/** Abre a solicitação, de qualquer um dos lados. */
export async function openTicket(officeId: string, input: NewTicket, author: TicketAuthor, now: Date = new Date()): Promise<AppTicket> {
  const problem = messageProblem(input.text, input.fileIds.length);
  if (problem) throw new BusinessError(problem);
  const subject = input.subject?.replace(/\s+/g, " ").trim() || (input.text.trim() ? subjectFrom(input.kind, input.text) : TICKET_KIND_DEFS[input.kind].label);
  if (subject.length > MAX_TICKET_SUBJECT) throw new BusinessError(`O assunto tem mais de ${MAX_TICKET_SUBJECT} letras.`);
  const client = await getById<OfficeClient>(COLLECTIONS.partnerOfficeClients, input.clientId);
  if (client?.officeId !== officeId || client.status !== "ativo") throw new BusinessError("Cliente não encontrado.");
  if (author.side === "cliente") {
    const open = await orgQuery(COLLECTIONS.partnerAppTickets, [["personId", "==", author.actor.id], ["status", "==", "aberta"]]).select("status").get();
    if (open.size >= MAX_OPEN_TICKETS) throw new BusinessError("Você já tem muitas solicitações abertas. Conclua alguma antes de abrir outra.");
  }
  const at = now.toISOString();
  return docdb.runTransaction(async (tx) => {
    const base: AppTicket = {
      id: newId(COLLECTIONS.partnerAppTickets),
      organizationId: ORG_ID,
      officeId,
      clientId: client.id,
      kind: input.kind,
      department: TICKET_KIND_DEFS[input.kind].department,
      subject,
      status: "aberta",
      waiting: author.side,
      personId: author.side === "cliente" ? author.actor.id : undefined,
      openedByName: author.actor.name,
      assigneeId: author.side === "escritorio" ? author.actor.id : undefined,
      messages: [],
      unread: { cliente: false, escritorio: false },
      lastMessageAt: at,
      aboutFileId: input.aboutFile?.id,
      aboutFileName: input.aboutFile?.name,
      createdAt: at,
      updatedAt: at,
      createdBy: author.actor.id,
    };
    const { files, write } = await attach(tx, officeId, base, input, author, now);
    const r = withMessage(base, messageOf(author, input.text, files, at));
    if ("error" in r) throw new BusinessError(r.error);
    write();
    save(tx, r.ticket, at);
    return r.ticket;
  });
}

async function lockTicket(tx: Transaction, officeId: string, id: string): Promise<AppTicket> {
  const snap = await txGetOwn(tx, ticketRef(id));
  const ticket = snap ? entityOf<AppTicket>(snap) : null;
  if (ticket?.officeId !== officeId) throw new BusinessError(TICKET_NOT_FOUND);
  return ticket;
}

/** Responde. Com `close`, responde e conclui. */
export async function replyTicket(officeId: string, id: string, input: MessageInput & { close?: boolean }, author: TicketAuthor, now: Date = new Date()): Promise<AppTicket> {
  const at = now.toISOString();
  return docdb.runTransaction(async (tx) => {
    const ticket = await lockTicket(tx, officeId, id);
    if (author.side === "escritorio" && (await inactiveClients(tx, officeId)).has(ticket.clientId)) throw new BusinessError(INACTIVE_CLIENT);
    const { files, write } = await attach(tx, officeId, ticket, input, author, now);
    const r = withMessage(ticket, messageOf(author, input.text, files, at), input.close);
    if ("error" in r) throw new BusinessError(r.error);
    // Quem responde primeiro passa a cuidar, se ninguém cuidava.
    const next = author.side === "escritorio" && !ticket.assigneeId ? { ...r.ticket, assigneeId: author.actor.id } : r.ticket;
    write();
    save(tx, next, at);
    return next;
  });
}

export type TicketChange = { kind: "concluir" } | { kind: "reabrir" } | { kind: "ler" } | { kind: "atribuir"; assigneeId: string | null } | { kind: "departamento"; department: OfficeDepartment } | { kind: "tarefa"; taskId: string };

/** Mudanças que não são mensagem. "ler" não muda a hora nem a vez: só tira a marca de novidade deste lado. */
export async function changeTicket(officeId: string, id: string, change: TicketChange, author: Pick<TicketAuthor, "side" | "actor">, now: Date = new Date()): Promise<AppTicket> {
  const at = now.toISOString();
  const assignee = change.kind === "atribuir" && change.assigneeId ? await activeOfficePerson(officeId, change.assigneeId) : null;
  return docdb.runTransaction(async (tx) => {
    const ticket = await lockTicket(tx, officeId, id);
    if (change.kind === "ler") {
      if (!ticket.unread[author.side]) return ticket;
      const read = { ...ticket, unread: { ...ticket.unread, [author.side]: false } };
      save(tx, read, at);
      return read;
    }
    const r = change.kind === "concluir" ? closeTicket(ticket, author.side, author.actor.name, at) : change.kind === "reabrir" ? reopenTicket(ticket, author.side) : { ticket: { ...ticket, ...patchOf(change, assignee?.id) } };
    if ("error" in r) throw new BusinessError(r.error);
    save(tx, r.ticket, at);
    return r.ticket;
  });
}

function patchOf(change: Extract<TicketChange, { kind: "atribuir" | "departamento" | "tarefa" }>, assigneeId: string | undefined): Partial<AppTicket> {
  if (change.kind === "tarefa") return { taskId: change.taskId };
  // Trocar de departamento é trocar de dono: volta a valer quem cuida dele naquele cliente.
  return change.kind === "departamento" ? { department: change.department, assigneeId: undefined } : { assigneeId };
}

/** Leva a solicitação para o TaskInter: cria a tarefa e deixa a conversa apontando para ela. */
export async function taskFromTicket(officeId: string, id: string, input: Pick<NewTaskInput, "title" | "department" | "dueDate" | "assigneeId" | "note">, actor: PartnerActor, now: Date = new Date()): Promise<OfficeTask> {
  const ticket = await getById<AppTicket>(COLLECTIONS.partnerAppTickets, id);
  if (ticket?.officeId !== officeId) throw new BusinessError(TICKET_NOT_FOUND);
  if (ticket.taskId && (await getById<OfficeTask>(COLLECTIONS.partnerTasks, ticket.taskId))) throw new BusinessError("Esta solicitação já tem uma tarefa.");
  const task = await createTask(officeId, { ...input, clientId: ticket.clientId, steps: [] }, actor, now);
  await changeTicket(officeId, id, { kind: "tarefa", taskId: task.id }, { side: "escritorio", actor }, now);
  return task;
}
