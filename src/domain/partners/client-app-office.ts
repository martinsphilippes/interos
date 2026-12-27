/**
 * AppInter (seção 8.5): o lado do escritório. Quem de cada cliente usa o app, os grupos das telas e as mensagens prontas
 * do WhatsApp, para alcançar quem ainda não entrou ou não abriu o que foi mandado. Puro.
 */
import { dateKey } from "@/lib/format";
import { followsFolder, isToPay, payDueText, paymentState, seesFolder, shortDay, type AppAccessState, type AppPerson, type FolderView } from "./client-app";
import { askDueText, askName, askState, type AppAsk, type AskState } from "./client-app-asks";
import { fileTitle } from "./client-app-digest";
import { addDays, isBusinessDay } from "./bank-calendar";
import { waitingText, type AppTicket } from "./client-app-tickets";
import type { OfficeClient } from "./office-clients";
import type { DriveFile } from "./office-drive";

// ---------------------------------------------------------------------------
// Quem usa
// ---------------------------------------------------------------------------

/** "inativo": o app não abre para ele, tenha ou não quem o acompanhe. */
export type ClientAccess = "usa" | "convidado" | "sem" | "inativo";
export const CLIENT_ACCESS_LABELS: Record<ClientAccess, string> = { usa: "Usa o app", convidado: "Convidado, ainda não entrou", sem: "Sem acesso", inativo: "Cliente inativo" };
export const INACTIVE_CLIENT = "Este cliente está inativo: o app não abre para ele.";
/** Dá para falar com ele pelo app: alguém já entrou ou, pelo menos, foi convidado. */
export const isReachable = (access: ClientAccess | undefined): boolean => access === "usa" || access === "convidado";
/**
 * O que ficou em aberto com quem foi inativado sai das listas e dos números, porque ninguém vai responder, e volta se ele
 * for reativado. Escolhido no filtro, continua à vista: é como se confere o que ficou pendente.
 */
export function stillOpenFor(clients: readonly { id: string; inactive?: boolean }[], chosen?: string): (clientId: string | null) => boolean {
  const gone = new Set(clients.filter((c) => c.inactive && c.id !== chosen).map((c) => c.id));
  return (clientId) => !clientId || !gone.has(clientId);
}

/** Situação de cada cliente: a da pessoa mais adiantada. Fora do mapa, ninguém tem acesso. */
export function accessByClient(people: readonly Pick<AppPerson, "clientIds" | "firstAccessAt">[]): Map<string, ClientAccess> {
  const out = new Map<string, ClientAccess>();
  for (const p of people) for (const id of p.clientIds) if (p.firstAccessAt || !out.has(id)) out.set(id, p.firstAccessAt ? "usa" : "convidado");
  return out;
}

type Reader = FolderView & Pick<AppPerson, "clientIds" | "firstAccessAt">;
/** Quem tem acesso e as pastas reservadas do escritório: juntos, dizem quem vê o quê. */
export interface Readers<P extends Reader = Reader> {
  people: readonly P[];
  reserved: ReadonlySet<string>;
}
/** Um assunto do app: de qual cliente e em que pasta. */
interface Subject {
  clientId: string | null;
  folder: string;
}
const reads = (p: Reader, s: Subject, reserved: ReadonlySet<string>): boolean => Boolean(s.clientId && p.clientIds.includes(s.clientId) && seesFolder(p, s.folder, reserved));

/** Quem vai ver o que está sendo mandado: a tela diz de quem é preciso cuidar por fora. */
export interface Reach {
  people: number;
  /** Clientes (ids) sem ninguém que já use o app e veja a pasta. */
  missing: string[];
  /** Em algum deles, quem usa o app só não vê porque a pasta é reservada: quem mandou é o responsável, e pode liberá-la. */
  held?: true;
}
export function reachOf({ people, reserved }: Readers, items: readonly Subject[]): Reach {
  const using = people.filter((p) => p.firstAccessAt);
  const unread = items.filter((i) => i.clientId && !using.some((p) => reads(p, i, reserved)));
  return {
    people: using.filter((p) => items.some((i) => reads(p, i, reserved))).length,
    missing: [...new Set(unread.map((i) => i.clientId!))],
    held: unread.some((i) => reserved.has(i.folder) && using.some((p) => p.clientIds.includes(i.clientId!) && followsFolder(p, i.folder))) || undefined,
  };
}

/** "Avisamos 3 pessoas. Boa Praça ainda não tem quem veja isto no app.": falta alguém entrar, ou alguém que veja a pasta. */
export function reachText({ people, missing, held }: Reach, nameOf: (clientId: string) => string): string {
  const told = people ? `Avisamos ${people === 1 ? "1 pessoa" : `${people} pessoas`}.` : "";
  if (!missing.length) return told;
  const names = missing.slice(0, 3).map(nameOf);
  const rest = missing.length - names.length;
  const who = rest ? `${names.join(", ")} e mais ${rest}` : names.join(", ").replace(/, ([^,]*)$/, " e $1");
  return [told, `${who} ainda não ${missing.length === 1 ? "tem" : "têm"} quem veja isto no app.`, held && "A pasta é reservada: escolha em Acessos quem a vê."].filter(Boolean).join(" ");
}

/** Para quem escrever sobre um assunto: quem usa o app e o vê; depois, quem foi convidado; por fim, o contato do cadastro. */
export function contactFor({ people, reserved }: Readers<Reader & Pick<AppPerson, "name" | "phone">>, subject: Subject, client: Pick<OfficeClient, "contactName" | "phone"> | undefined): { name?: string; phone?: string } {
  const able = people.filter((p) => p.phone && reads(p, subject, reserved));
  const person = able.find((p) => p.firstAccessAt) ?? able[0];
  return person ? { name: person.name, phone: person.phone } : { name: client?.contactName, phone: client?.phone };
}

// ---------------------------------------------------------------------------
// Mensagens prontas
// ---------------------------------------------------------------------------

export interface MessageTo {
  appName: string;
  personName?: string;
  /** Endereço que abre direto no assunto. */
  url: string;
  today: string;
}
const hello = ({ appName, personName }: MessageTo) => `Olá${personName ? `, ${personName.trim().split(/\s+/)[0]}` : ""}! Aqui é da ${appName}.`;
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** Cobrança de um pedido. */
export function askMessage(to: MessageTo, ask: Pick<AppAsk, "title" | "competence" | "dueDate" | "note" | "returned">): string {
  const about = ask.returned ? `Faltou algo em ${askName(ask)}: ${ask.returned.reason}` : `Precisamos de ${askName(ask)}, ${lower(askDueText(ask.dueDate, to.today))}.${ask.note ? `\n${ask.note}` : ""}`;
  return [hello(to), "", about, "", "Toque para mandar:", to.url].join("\n");
}

/** Aviso de documento que o cliente ainda não abriu. */
export function documentMessage(to: MessageTo, file: Pick<DriveFile, "name" | "app">): string {
  const due = file.app?.dueDate && !file.app.paidAt ? `, ${lower(payDueText(file.app.dueDate, to.today))}` : "";
  return [hello(to), "", `Seu documento está no aplicativo: ${fileTitle(file.name)}${due}.`, "", "Toque para abrir:", to.url].join("\n");
}

// ---------------------------------------------------------------------------
// Etiquetas
// ---------------------------------------------------------------------------

export interface AppStatus {
  text: string;
  tone: "bom" | "espera" | "atrasado" | "neutro";
}
const dayOf = (at: string, today: string) => shortDay(dateKey(new Date(at)), today);

/** Em que pé está o acesso de uma pessoa, com a data que importa. */
export function personStatus(p: { state: AppAccessState; invitedAt?: string; lastAccessAt?: string; endedAt?: string }, today: string): AppStatus {
  switch (p.state) {
    case "usa":
      return { text: p.lastAccessAt ? `Abriu em ${dayOf(p.lastAccessAt, today)}` : "Usa o app", tone: "bom" };
    case "convidado":
      return { text: p.invitedAt ? `Convite de ${dayOf(p.invitedAt, today)}` : "Convite enviado", tone: "neutro" };
    case "convite_vencido":
      return { text: "Convite vencido", tone: "espera" };
    case "sem_convite":
      return { text: "Falta convidar", tone: "espera" };
    case "encerrado":
      return { text: p.endedAt ? `Encerrado em ${dayOf(p.endedAt, today)}` : "Encerrado", tone: "neutro" };
  }
}

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

/** Situações da tela: o que vence hoje ainda está no prazo. */
export const ASK_GROUPS = ["atrasado", "devolvido", "aberto", "recebido", "dispensado"] as const;
export type AskGroup = (typeof ASK_GROUPS)[number];
export const ASK_GROUP_LABELS: Record<AskGroup, string> = { atrasado: "Atrasados", devolvido: "Devolvidos", aberto: "No prazo", recebido: "Recebidos", dispensado: "Dispensados" };
export function askGroup(a: Pick<AppAsk, "status" | "dueDate" | "returned">, today: string): AskGroup {
  const state = askState(a, today);
  return state === "hoje" ? "aberto" : state;
}

/** Em que pé está o pedido, com a data que importa. */
export function askStatus(a: Pick<AppAsk, "dueDate" | "closedAt" | "closedByClient"> & { state: AskState }, today: string): AppStatus {
  switch (a.state) {
    case "devolvido":
      return { text: "Devolvido", tone: "espera" };
    case "atrasado":
      return { text: askDueText(a.dueDate, today), tone: "atrasado" };
    case "hoje":
      return { text: askDueText(a.dueDate, today), tone: "espera" };
    case "aberto":
      return { text: askDueText(a.dueDate, today), tone: "neutro" };
    case "recebido":
      return { text: a.closedAt ? `Recebido em ${dayOf(a.closedAt, today)}` : "Recebido", tone: "bom" };
    case "dispensado":
      return { text: a.closedByClient ? "O cliente disse que não tem" : "Dispensado", tone: "neutro" };
  }
}

/** O que falta primeiro, do prazo mais antigo ao mais distante; depois o que chegou, do mais novo ao mais antigo. */
export function sortAsks<T extends Pick<AppAsk, "id" | "status" | "dueDate" | "returned" | "closedAt">>(asks: readonly T[], today: string): T[] {
  const order = new Map(asks.map((a) => [a.id, ASK_GROUPS.indexOf(askGroup(a, today))]));
  return [...asks].sort((a, b) => order.get(a.id)! - order.get(b.id)! || (a.status === "aberto" ? a.dueDate.localeCompare(b.dueDate) : (b.closedAt ?? "").localeCompare(a.closedAt ?? "")) || a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------------------
// Documentos
// ---------------------------------------------------------------------------

export const DOC_VIEWS = ["recebidos", "nao-vistos", "a-pagar", "enviados"] as const;
export type DocView = (typeof DOC_VIEWS)[number];
export const DOC_VIEW_LABELS: Record<DocView, string> = { recebidos: "Recebidos dos clientes", "nao-vistos": "Ainda não vistos", "a-pagar": "Guias a pagar", enviados: "Tudo o que foi para o app" };

export function inDocView(f: Pick<DriveFile, "fromClient" | "app">, view: DocView, today: string): boolean {
  if (view === "recebidos") return Boolean(f.fromClient);
  if (f.fromClient) return false;
  return view === "enviados" || (view === "nao-vistos" ? !f.app?.seenAt : isToPay(f.app, today));
}

/** O que o cliente já fez com o documento: abriu? pagou? É a prova de entrega, e o que ainda falta ir atrás. */
export function docStatus(f: Pick<DriveFile, "fromClient" | "app">, today: string): AppStatus[] {
  if (f.fromClient || !f.app) return [];
  const { dueDate, paidAt, seenAt } = f.app;
  const pay = paymentState(f.app, today);
  if (paidAt) return [{ text: `Paga em ${dayOf(paidAt, today)}`, tone: "bom" }];
  return [
    ...(dueDate ? [{ text: payDueText(dueDate, today), tone: pay === "vencida" ? "atrasado" : pay === "hoje" ? "espera" : "neutro" } as const] : []),
    seenAt ? { text: `Visto em ${dayOf(seenAt, today)}`, tone: "bom" } : { text: "Não visto", tone: "espera" },
  ];
}

// ---------------------------------------------------------------------------
// Solicitações
// ---------------------------------------------------------------------------

export const TICKET_VIEWS = ["responder", "aguardando", "concluidas"] as const;
export type TicketView = (typeof TICKET_VIEWS)[number];
export const TICKET_VIEW_LABELS: Record<TicketView, string> = { responder: "Para responder", aguardando: "Aguardando o cliente", concluidas: "Concluídas" };
export const ticketView = (t: Pick<AppTicket, "status" | "waiting">): TicketView => (t.status === "concluida" ? "concluidas" : t.waiting === "escritorio" ? "responder" : "aguardando");

/** Há quanto tempo o cliente espera. A cor conta só dias úteis: o que chegou na sexta à noite não está atrasado no domingo. */
export function ticketStatus(t: Pick<AppTicket, "lastMessageAt"> & { view: TicketView }, today: string): AppStatus {
  if (t.view === "concluidas") return { text: "Concluída", tone: "bom" };
  const day = dateKey(new Date(t.lastMessageAt));
  if (t.view === "aguardando") return { text: `Respondida em ${shortDay(day, today)}`, tone: "neutro" };
  let waited = 0;
  for (let d = addDays(day, 1); d <= today && waited < 2; d = addDays(d, 1)) if (isBusinessDay(d)) waited++;
  return { text: day >= today ? "Chegou hoje" : `Espera ${waitingText(day, today)}`, tone: waited >= 2 ? "atrasado" : waited ? "espera" : "neutro" };
}

/** Quem cuida: o responsável da solicitação; sem ele, o do departamento naquele cliente. Quem saiu do escritório não conta. */
export function ticketHolder(t: Pick<AppTicket, "assigneeId" | "department">, owners: OfficeClient["owners"] | undefined, active: ReadonlySet<string>): string | undefined {
  return [t.assigneeId, owners?.[t.department]].find((id): id is string => Boolean(id && active.has(id)));
}
