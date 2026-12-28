/**
 * AppInter (seção 8.5): solicitações do cliente ao escritório. Cada uma tem assunto, departamento e conversa própria, e
 * diz sempre com quem está a bola: com o escritório ou com o cliente. É o que o grupo de WhatsApp não faz. Puro.
 */
import type { BaseEntity } from "../types";
import { addBusinessDays, daysBetween } from "./bank-calendar";
import { followsFolder, shortDay, type AppPerson } from "./client-app";
import type { OfficeDepartment } from "./office-clients";

export const TICKET_KINDS = ["guia", "certidao", "funcionario", "nota", "empresa", "pagamento", "duvida"] as const;
export type TicketKind = (typeof TICKET_KINDS)[number];

export interface TicketKindDef {
  label: string;
  /** Quem costuma resolver: define o responsável e a pasta dos anexos. */
  department: OfficeDepartment;
  /** O que escrever para resolver na primeira mensagem, sem vai e volta. */
  hint: string;
  icon: "Receipt" | "BadgeCheck" | "Users" | "FileText" | "Building2" | "Wallet" | "MessageCircleQuestion";
}

export const TICKET_KIND_DEFS: Record<TicketKind, TicketKindDef> = {
  guia: { label: "Guia ou imposto", department: "fiscal", hint: "Qual imposto e de qual mês? Se a guia venceu, diga para que dia quer a nova.", icon: "Receipt" },
  certidao: { label: "Certidão", department: "societario", hint: "Qual certidão (federal, FGTS, trabalhista, do estado ou da prefeitura) e para quando?", icon: "BadgeCheck" },
  funcionario: { label: "Funcionário", department: "pessoal", hint: "O que aconteceu (admissão, férias, atestado, demissão), com o nome da pessoa e a data.", icon: "Users" },
  nota: { label: "Nota fiscal", department: "fiscal", hint: "Para quem é a nota, o que foi vendido ou feito e o valor.", icon: "FileText" },
  empresa: { label: "Mudança na empresa", department: "societario", hint: "O que vai mudar: endereço, atividade, sócio, nome ou capital.", icon: "Building2" },
  pagamento: { label: "Pagamento ao escritório", department: "financeiro", hint: "Diga qual conta e o dia em que pagou. Se tiver o comprovante, anexe.", icon: "Wallet" },
  duvida: { label: "Outro assunto", department: "outro", hint: "Escreva sua dúvida ou o que você precisa.", icon: "MessageCircleQuestion" },
};

export type TicketSide = "cliente" | "escritorio";

export interface TicketMessage {
  id: string;
  at: string;
  side: TicketSide;
  byId: string;
  byName: string;
  text: string;
  /** Anexos guardados no DriveInter, com o nome de quando foram mandados. */
  files?: { id: string; name: string }[];
}

export interface AppTicket extends BaseEntity {
  officeId: string;
  clientId: string;
  kind: TicketKind;
  department: OfficeDepartment;
  subject: string;
  status: "aberta" | "concluida";
  /** De quem é a vez (numa solicitação aberta). */
  waiting: TicketSide;
  /** Pessoa do app que abriu; quando o escritório abriu, vazio. */
  personId?: string;
  openedByName: string;
  /** Pessoa do escritório que cuida; vazio = quem cuida do departamento. */
  assigneeId?: string;
  messages: TicketMessage[];
  /** Tem mensagem do outro lado que este ainda não abriu. */
  unread: Record<TicketSide, boolean>;
  lastMessageAt: string;
  /** Documento do app de que a solicitação trata ("pedir guia atualizada"). */
  aboutFileId?: string;
  aboutFileName?: string;
  /** Conta com o escritório de que o comprovante trata. Só quem cuida do financeiro vê qual é e quanto. */
  billId?: string;
  /** Tarefa do TaskInter criada a partir dela. */
  taskId?: string;
  closedAt?: string;
  closedByName?: string;
}

export const MAX_TICKET_MESSAGES = 200;
export const MAX_TICKET_TEXT = 2000;
export const MAX_TICKET_FILES = 10;
export const MAX_TICKET_SUBJECT = 80;
/** Solicitações abertas por pessoa: acima disso é engano ou abuso. */
export const MAX_OPEN_TICKETS = 30;

/** Quem do cliente acompanha esta solicitação: quem abriu ou, se foi o escritório, quem vê o departamento. */
export const ticketPeople = <P extends Pick<AppPerson, "id" | "clientIds" | "folders">>(people: readonly P[], ticket: Pick<AppTicket, "clientId" | "department" | "personId">): P[] => {
  const own = people.filter((p) => p.clientIds.includes(ticket.clientId));
  const opener = own.filter((p) => p.id === ticket.personId);
  return opener.length ? opener : own.filter((p) => followsFolder(p, ticket.department));
};

export type TicketState = "escritorio" | "cliente" | "concluida";
export const ticketState = (t: Pick<AppTicket, "status" | "waiting">): TicketState => (t.status === "concluida" ? "concluida" : t.waiting);
/** Como o cliente lê; o escritório tem os seus (`ticketStatus`). */
export const TICKET_STATE_LABELS: Record<TicketState, string> = { escritorio: "Com o escritório", cliente: "Aguardando você", concluida: "Concluída" };

/** Assunto curto a partir do que a pessoa escreveu, quando ela não deu um. */
export function subjectFrom(kind: TicketKind, text: string): string {
  const first = text.trim().split(/[\r\n]+/)[0].replace(/\s+/g, " ");
  const sentence = /^.{12,}?[.!?](?=\s|$)/.exec(first)?.[0].replace(/[.!]$/, "") ?? first;
  if (sentence.length < 3) return TICKET_KIND_DEFS[kind].label;
  if (sentence.length <= MAX_TICKET_SUBJECT) return sentence;
  const cut = sentence.slice(0, MAX_TICKET_SUBJECT - 1);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 40 ? cut.lastIndexOf(" ") : undefined)}…`;
}

/** O que escreve quem pede de novo a guia vencida. Já vem completo, com a data: tocar em "Enviar" basta. */
export const renewalText = (title: string, dueDate: string, today: string): string =>
  `Guia atualizada: ${title}. Venceu em ${shortDay(dueDate, today)} e quero pagar em ${shortDay(addBusinessDays(today, 1), today)}.`;

/** O que escreve quem manda o comprovante de uma conta com o escritório. A conta vai à parte (`billId`): a mensagem é lida por gente que não vê o financeiro. */
export const RECEIPT_TEXT = "Comprovante de pagamento.";

export function messageProblem(text: string, files: number): string | null {
  if (!text.trim() && !files) return "Escreva a mensagem.";
  if (text.length > MAX_TICKET_TEXT) return `A mensagem passou de ${MAX_TICKET_TEXT} letras. Divida em duas.`;
  return files > MAX_TICKET_FILES ? `No máximo ${MAX_TICKET_FILES} arquivos por mensagem.` : null;
}

const other = (side: TicketSide): TicketSide => (side === "cliente" ? "escritorio" : "cliente");

/** A conversa com mais uma mensagem: a vez passa para o outro lado, e responder a uma concluída a reabre. */
export function withMessage(ticket: AppTicket, message: TicketMessage, close = false): { ticket: AppTicket } | { error: string } {
  const problem = messageProblem(message.text, message.files?.length ?? 0);
  if (problem) return { error: problem };
  if (ticket.messages.length >= MAX_TICKET_MESSAGES) return { error: "Esta conversa ficou longa demais. Abra uma nova solicitação." };
  const from = message.side;
  return {
    ticket: {
      ...ticket,
      messages: [...ticket.messages, { ...message, text: message.text.trim() }],
      waiting: other(from),
      unread: { ...ticket.unread, [from]: false, [other(from)]: true },
      lastMessageAt: message.at,
      ...(close ? { status: "concluida" as const, closedAt: message.at, closedByName: message.byName } : { status: "aberta" as const, closedAt: undefined, closedByName: undefined }),
    },
  };
}

/** Concluir sem escrever nada. O cliente vê a mudança; quem conclui não fica com nada por ler. */
export function closeTicket(ticket: AppTicket, side: TicketSide, byName: string, at: string): { ticket: AppTicket } | { error: string } {
  if (ticket.status === "concluida") return { error: "Esta solicitação já foi concluída." };
  return { ticket: { ...ticket, status: "concluida", closedAt: at, closedByName: byName, unread: { ...ticket.unread, [side]: false, ...(side === "escritorio" ? { cliente: true } : {}) } } };
}

export function reopenTicket(ticket: AppTicket, side: TicketSide): { ticket: AppTicket } | { error: string } {
  if (ticket.status === "aberta") return { error: "Esta solicitação já está aberta." };
  return { ticket: { ...ticket, status: "aberta", waiting: "escritorio", closedAt: undefined, closedByName: undefined, unread: { ...ticket.unread, [other(side)]: true } } };
}

/** Quem espera há mais tempo primeiro (as do escritório para responder); depois as mais recentes. */
export function sortTickets<T extends Pick<AppTicket, "status" | "waiting" | "lastMessageAt">>(rows: readonly T[], side: TicketSide): T[] {
  const group = (t: T) => (t.status === "concluida" ? 2 : t.waiting === side ? 0 : 1);
  return [...rows].sort((a, b) => group(a) - group(b) || (group(a) === 0 ? a.lastMessageAt.localeCompare(b.lastMessageAt) : b.lastMessageAt.localeCompare(a.lastMessageAt)));
}

/** "Agora", "hoje", "há 3 dias": há quanto tempo alguém espera. */
export function waitingText(lastMessageDay: string, today: string): string {
  const days = daysBetween(lastMessageDay, today);
  return days <= 0 ? "hoje" : days === 1 ? "desde ontem" : `há ${days} dias`;
}
