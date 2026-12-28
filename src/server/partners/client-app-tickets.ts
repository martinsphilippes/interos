import "server-only";
/**
 * Portal do Contador — AppInter (seção 8.5): solicitações, dos dois lados da conversa. Quem chama confere a permissão (no
 * portal) ou que a pessoa vê a solicitação (no app).
 */
import { createHash } from "node:crypto";
import { COLLECTIONS } from "@/domain/types";
import { isOpenGuide, type AppPerson } from "@/domain/partners/client-app";
import { INACTIVE_CLIENT } from "@/domain/partners/client-app-office";
import {
  MAX_OPEN_TICKETS,
  MAX_TICKET_SUBJECT,
  TICKET_KIND_DEFS,
  closeTicket,
  messageProblem,
  reopenTicket,
  subjectFrom,
  ticketPeople,
  withMessage,
  type AppTicket,
  type TicketKind,
  type TicketMessage,
  type TicketSide,
} from "@/domain/partners/client-app-tickets";
import type { OfficeClient, OfficeDepartment } from "@/domain/partners/office-clients";
import { changeFile, reservedFolders, type DriveFile, type DriveFolder } from "@/domain/partners/office-drive";
import type { OfficeTask } from "@/domain/partners/office-tasks";
import { dateKey } from "@/lib/format";
import { BusinessError } from "../auth/error-classes";
import { ORG_ID, col, getById, newId, orgQuery, stripUndefined, txGetOwn, txList } from "../db";
import { docdb, type Transaction } from "../docdb";
import { lockDrive, lockFiles, writeFile, type DriveAccess } from "./drive";
import { inactiveClients, type PublishItem } from "./client-app-files";
import { activeOfficePerson } from "./office-people";
import type { PartnerActor } from "./service";
import { draftTask, type NewTaskInput } from "./tasks";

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
  /** Gerado na tela. Mandar de novo o que já chegou (a resposta se perdeu na rede) devolve o que existe. */
  requestId?: string;
}
/** Leva quem mandou: ninguém alcança a conversa de outro repetindo o número dele. */
const requestKey = (author: TicketAuthor, requestId: string) => createHash("sha256").update(`${author.actor.id}|${requestId}`).digest("hex").slice(0, 32);

export interface NewTicket extends Omit<MessageInput, "replaces"> {
  clientId: string;
  kind: TicketKind;
  /** Vazio: sai do texto. */
  subject?: string;
  aboutFile?: Pick<DriveFile, "id" | "name">;
  /** Conta com o escritório; quem chama confere que é deste cliente. */
  billId?: string;
}

/** O documento de pasta reservada só vai para a conversa se alguém nela o abre; senão, o cliente receberia o que não vê. */
async function assertReadable(tx: Transaction, officeId: string, ticket: Pick<AppTicket, "clientId" | "department" | "personId">, files: readonly (DriveFile | null)[], folders: readonly DriveFolder[]) {
  const closed = reservedFolders(folders);
  const file = files.find((f) => f && closed.has(f.folder));
  if (!file) return;
  const people = await txList<AppPerson>(tx, COLLECTIONS.partnerAppPeople, [["officeId", "==", officeId], ["status", "==", "ativo"]]);
  if (!ticketPeople(people, ticket).some((p) => p.reserved)) throw new BusinessError(`“${file.name}” está numa pasta reservada, que ninguém desta conversa vê no app. Libere a pasta em Acessos ou anexe de outra.`);
}

/** Os anexos da mensagem, conferidos e ligados à solicitação. O que o escritório anexa passa a aparecer no app. */
async function attach(tx: Transaction, officeId: string, ticket: Pick<AppTicket, "id" | "clientId" | "department" | "personId" | "aboutFileId">, input: MessageInput, author: TicketAuthor, now: Date): Promise<{ files: TicketMessage["files"]; write: () => void }> {
  const ids = [...new Set(input.fileIds)];
  if (!ids.length) return { files: undefined, write: () => undefined };
  const at = now.toISOString();
  const byOffice = author.side === "escritorio";
  const guides = new Map((byOffice ? (input.guides ?? []) : []).map(({ id, ...info }) => [id, info]));
  const oldId = byOffice && input.replaces && ticket.aboutFileId && !ids.includes(ticket.aboutFileId) ? ticket.aboutFileId : null;
  const drive = await lockDrive(tx, officeId);
  const ctx = { at, today: dateKey(now), byName: author.actor.name, folders: drive.folders, clientName: () => "Cliente" };
  const locked = await lockFiles(tx, drive, oldId ? [...ids, oldId] : ids, byOffice ? author.access : { restricted: true });
  if (byOffice) await assertReadable(tx, officeId, ticket, locked.slice(0, ids.length), drive.folders);
  const files = locked.slice(0, ids.length).map((f) => {
    const own = f?.status === "ativo" && f.clientId === ticket.clientId && (byOffice || f.uploadedById === author.actor.id);
    if (!own) throw new BusinessError("Um dos anexos não está mais disponível. Anexe de novo.");
    const shown = changeFile(f, { kind: "publicar", ...(guides.get(f.id) ?? { dueDate: f.app?.dueDate, amount: f.app?.amount, payCode: f.app?.payCode }) }, ctx);
    if ("error" in shown) throw new BusinessError(shown.error);
    return { ...shown.file, ticketIds: [...new Set([...(shown.file.ticketIds ?? []), ticket.id])] };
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
const messageOf = (author: TicketAuthor, { text, requestId }: MessageInput, files: TicketMessage["files"], at: string): TicketMessage => ({ id: requestId ? requestKey(author, requestId) : newId(COLLECTIONS.partnerAppTickets), at, side: author.side, byId: author.actor.id, byName: author.actor.name, text, files });

/** Abre a solicitação, de qualquer um dos lados. */
export async function openTicket(officeId: string, input: NewTicket, author: TicketAuthor, now: Date = new Date()): Promise<AppTicket> {
  const problem = messageProblem(input.text, input.fileIds.length);
  if (problem) throw new BusinessError(problem);
  const subject = input.subject?.replace(/\s+/g, " ").trim() || (input.text.trim() ? subjectFrom(input.kind, input.text) : TICKET_KIND_DEFS[input.kind].label);
  if (subject.length > MAX_TICKET_SUBJECT) throw new BusinessError(`O assunto tem mais de ${MAX_TICKET_SUBJECT} letras.`);
  const client = await getById<OfficeClient>(COLLECTIONS.partnerOfficeClients, input.clientId);
  if (client?.officeId !== officeId || client.status !== "ativo") throw new BusinessError("Cliente não encontrado.");
  const at = now.toISOString();
  const id = input.requestId ? requestKey(author, input.requestId) : newId(COLLECTIONS.partnerAppTickets);
  return docdb.runTransaction(async (tx) => {
    const again = input.requestId ? await tx.get(ticketRef(id)) : null;
    if (again?.exists) return entityOf<AppTicket>(again);
    if (author.side === "cliente") {
      // Uma de cada vez por pessoa: duas juntas passariam do limite.
      await tx.get(col(COLLECTIONS.partnerAppPeople).doc(author.actor.id));
      const open = await tx.getUnlocked(orgQuery(COLLECTIONS.partnerAppTickets, [["personId", "==", author.actor.id], ["status", "==", "aberta"]]).select("status"));
      if (open.size >= MAX_OPEN_TICKETS) throw new BusinessError("Você já tem muitas solicitações abertas. Conclua alguma antes de abrir outra.");
    }
    const base: AppTicket = {
      id,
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
      billId: input.billId,
      createdAt: at,
      updatedAt: at,
      createdBy: author.actor.id,
    };
    const { files, write } = await attach(tx, officeId, base, input, author, now);
    const r = withMessage(base, messageOf(author, input, files, at));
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
    if (input.requestId && ticket.messages.some((m) => m.id === requestKey(author, input.requestId!))) return ticket;
    if (author.side === "escritorio" && (await inactiveClients(tx, officeId)).has(ticket.clientId)) throw new BusinessError(INACTIVE_CLIENT);
    const { files, write } = await attach(tx, officeId, ticket, input, author, now);
    const r = withMessage(ticket, messageOf(author, input, files, at), input.close);
    if ("error" in r) throw new BusinessError(r.error);
    // Quem responde primeiro passa a cuidar, se ninguém cuidava.
    const next = author.side === "escritorio" && !ticket.assigneeId ? { ...r.ticket, assigneeId: author.actor.id } : r.ticket;
    write();
    save(tx, next, at);
    return next;
  });
}

export type TicketChange = { kind: "concluir" } | { kind: "reabrir" } | { kind: "ler" } | { kind: "atribuir"; assigneeId: string | null } | { kind: "departamento"; department: OfficeDepartment };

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

function patchOf(change: Extract<TicketChange, { kind: "atribuir" | "departamento" }>, assigneeId: string | undefined): Partial<AppTicket> {
  // Trocar de departamento é trocar de dono: volta a valer quem cuida dele naquele cliente.
  return change.kind === "departamento" ? { department: change.department, assigneeId: undefined } : { assigneeId };
}

/** Leva a solicitação para o TaskInter: a tarefa e a ligação com a conversa entram juntas, e uma vez só. */
export async function taskFromTicket(officeId: string, id: string, input: Pick<NewTaskInput, "title" | "department" | "dueDate" | "assigneeId" | "note">, actor: PartnerActor, now: Date = new Date()): Promise<OfficeTask> {
  const ticket = await getById<AppTicket>(COLLECTIONS.partnerAppTickets, id);
  if (ticket?.officeId !== officeId) throw new BusinessError(TICKET_NOT_FOUND);
  const task = await draftTask(officeId, { ...input, clientId: ticket.clientId, steps: [] }, actor, now);
  const taskRef = (taskId: string) => col(COLLECTIONS.partnerTasks).doc(taskId);
  await docdb.runTransaction(async (tx) => {
    const current = await lockTicket(tx, officeId, id);
    if (current.taskId && (await tx.get(taskRef(current.taskId))).exists) throw new BusinessError("Esta solicitação já tem uma tarefa.");
    const { id: taskId, ...data } = task;
    tx.set(taskRef(taskId), stripUndefined(data));
    save(tx, { ...current, taskId }, now.toISOString());
  });
  return task;
}
