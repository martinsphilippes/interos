/**
 * Portal do Contador — ConnectInter (seção 8.9): o WhatsApp do escritório, atendido pela equipe inteira. Quem é o
 * contato, de que cliente, quem cuida, o que espera resposta, a janela de 24 horas e quanto custa.
 *
 * Puro: vale no navegador e no servidor.
 */
import { displayPhone, digitsOnly, nationalNumber } from "../phone";
import type { BaseEntity } from "../types";
import { dateKey } from "@/lib/format";
import { clip } from "@/lib/text";
import { OFFICE_DEPARTMENT_LABELS, plain, type OfficeClient, type OfficeDepartment } from "./office-clients";

// ---------------------------------------------------------------------------
// Dados
// ---------------------------------------------------------------------------

/** ativo: manda e recebe · caiu: a Meta desligou ou o acesso foi retirado · desligado: o responsável desligou aqui. */
export type ChannelStatus = "ativo" | "caiu" | "desligado";
/** Andamento de cada sincronização pedida ao aplicativo do celular. */
export type SyncState = "pedida" | "chegando" | "pronta" | "recusada" | "falhou";

/**
 * Número de WhatsApp do escritório. Id `<escritório>__<número na Meta>`: se o mesmo número passar um dia para outro
 * escritório, as conversas de um nunca se misturam com as do outro. Ligado, ele é de um só.
 */
export interface ChatChannel extends BaseEntity {
  officeId: string;
  /** `phone_number_id` da Meta. */
  numberId: string;
  wabaId: string;
  /** Só dígitos, com o código do país. */
  phone: string;
  /** Nome que o cliente vê, verificado pela Meta. */
  name: string;
  /** Apelido dado pelo escritório, quando há mais de um número ("Fiscal"). */
  label?: string;
  status: ChannelStatus;
  statusAt: string;
  /** Por que caiu, em português. */
  statusReason?: string;
  /** Continua no aplicativo WhatsApp Business do celular. */
  onApp?: boolean;
  /** Cifrados; nunca saem do servidor. Desligado e com a chave: dá para ligar sem passar pela página da Meta. */
  tokenSealed?: string;
  pinSealed?: string;
  /** Até quando a chave vale. Ausente = não vence, que é como o aplicativo da Meta deve estar configurado. */
  accessUntil?: string;
  /** O número já tinha a confirmação em duas etapas: falta o responsável dizer o código. */
  needsPin?: true;
  contactSync?: SyncState;
  historySync?: SyncState;
  /** Quanto do histórico já chegou (0 a 100). */
  historyProgress?: number;
  health?: ChannelHealth;
  /** Última vez que se perguntou à Meta como ele está, com ou sem resposta. */
  checkedAt?: string;
  /** Muda a cada novidade nas conversas dele: a tela aberta pergunta por isto antes de ler o resto. */
  pulse?: string;
  /** Quando foi ligado e por quem. Ausentes: achado na conta da Meta, e nunca ligado. */
  connectedAt?: string;
  connectedByName?: string;
  /** Desde quando é atendido por aqui: o que é de antes é histórico do celular. Cair e voltar não recomeça. */
  since?: string;
}

export interface ChannelHealth {
  at: string;
  /** Pode mandar: sim, com limite ou não. */
  sends: "sim" | "limitado" | "nao";
  /** O que resolver na Meta, em português. */
  problems: string[];
  /** Pessoas diferentes por dia fora das 24 horas; null = sem limite. */
  dailyLimit?: number | null;
  quality?: "boa" | "media" | "baixa";
}

export type ChatSide = "cliente" | "escritorio";

/** Contato e conversa: uma por contato em cada número. Sem `status` é só um nome da agenda do celular, que ninguém vê. */
export interface Chat extends BaseEntity {
  officeId: string;
  channelId: string;
  /** Telefone e código da Meta, comparáveis (`contactKeys`): é por eles que a mensagem acha a conversa. */
  keys: string[];
  phone?: string;
  /** Código que a Meta dá a cada pessoa em cada empresa: é só o que vem de quem usa nome de usuário. */
  userId?: string;
  username?: string;
  /** Nome dado aqui pelo escritório; senão, o salvo no celular; senão, o do perfil. */
  name?: string;
  savedName?: string;
  profileName?: string;
  /** Clientes ligados e desligados na mão: valem mais que o telefone do cadastro. */
  linked?: string[];
  unlinked?: string[];
  /** Clientes de quem este contato recebe os documentos em lote. */
  receives?: string[];
  noBatch?: true;
  /** Só o responsável vê. */
  reserved?: true;
  /** Conversa pessoal: nada dela é guardado. */
  personal?: true;
  /** Contato que não era cliente quando o histórico veio do celular: as mensagens antigas são só do responsável. false = ele liberou. */
  oldHidden?: boolean;
  /** Já teve mensagem depois de ligar o número (o resto é histórico). */
  live?: true;
  status?: "aberta" | "encerrada";
  department?: OfficeDepartment;
  assigneeId?: string;
  /** Desde quando o cliente espera (a primeira mensagem sem resposta). Ausente = ninguém espera. */
  waitingSince?: string;
  /** Espera de que alguém já foi avisado no sino: igual a `waitingSince`, não avisa outra vez. */
  warnedFor?: string;
  unread?: number;
  /** Última mensagem do cliente: abre a janela de 24 horas. */
  lastInboundAt?: string;
  lastInboundWamid?: string;
  /** Última vez que alguém do escritório escreveu (automática e lote não contam). */
  lastReplyAt?: string;
  /** Último modelo que saiu para ela: conta no limite diário do número. */
  templateAt?: string;
  lastAt?: string;
  lastText?: string;
  lastFrom?: ChatSide;
  /** Quando saíram as automáticas. */
  menuAt?: string;
  closedNoticeAt?: string;
}

export type ChatMessageKind = "texto" | "imagem" | "audio" | "video" | "documento" | "figurinha" | "outro";
/** De quem é a linha: além dos dois lados, o recado interno e o registro ("Ana passou para o Fiscal"). */
export type ChatLine = ChatSide | "recado" | "sistema";
/** incerta: a Meta não respondeu; o aviso que chega depois diz se foi. */
export type ChatMessageState = "enviando" | "incerta" | "enviada" | "falhou" | "entregue" | "lida";
export type ChatBilling = "gratis" | "servico" | "utilidade" | "divulgacao" | "autenticacao";

export interface ChatFile {
  /** Arquivo em `partner_files`, depois de guardado. */
  id?: string;
  name?: string;
  mime?: string;
  size?: number;
  voice?: true;
  state: "chegando" | "pronto" | "falhou";
  /** Enquanto não chega: onde buscar na Meta, quantas vezes já tentou e quando tentar de novo. */
  mediaId?: string;
  tries?: number;
  nextAt?: string;
  /** Por que não veio, ou o que falta para vir (espaço no DriveInter). */
  error?: string;
}

export interface ChatMessage extends BaseEntity {
  officeId: string;
  channelId: string;
  chatId: string;
  /** Hora do WhatsApp. */
  at: string;
  from: ChatLine;
  kind: ChatMessageKind;
  text: string;
  file?: ChatFile;
  byId?: string;
  byName?: string;
  /** Saiu pelo aplicativo do celular. */
  byPhone?: true;
  auto?: "menu" | "fechado";
  /** Id da mensagem no WhatsApp. */
  wamid?: string;
  /** `wamid` da mensagem citada. */
  quote?: string;
  reactions?: Partial<Record<ChatSide, string>>;
  /** Quando cada lado reagiu por último: a reação antiga que chega depois não vale. */
  reactedAt?: Partial<Record<ChatSide, string>>;
  state?: ChatMessageState;
  error?: string;
  errorCode?: number;
  deliveredAt?: string;
  readAt?: string;
  forwarded?: true;
  /** Veio do celular ao ligar o número. */
  history?: true;
  editedAt?: string;
  deletedAt?: string;
  deletedBy?: ChatSide;
  /** O que dizia antes de ser editada ou apagada: só para o responsável. */
  original?: string;
  /** Responsáveis que abriram o que foi apagado: cada um fica registrado antes de ver o arquivo. */
  shownTo?: string[];
  /** Resposta: desde quando esperava quem ela respondeu. Se ela não for, a espera volta a valer. */
  answers?: string;
  /** Do clique de quem a escreveu: a tela dessa pessoa reconhece a que ainda está saindo dali. */
  requestId?: string;
  /** Saiu por um modelo aprovado: qual, e com que dados. */
  template?: { id: string; title: string; values: string[] };
  /** Envio em lote e a linha dele. */
  batchId?: string;
  itemId?: string;
  billing?: ChatBilling;
  taskId?: string;
}

export interface QuickReply {
  id: string;
  title: string;
  text: string;
}

/** Atendimento num dia da semana ("08:00" a "18:00"). null = fechado. */
export type DayHours = { from: string; to: string } | null;

/** Ajustes do escritório (id = escritório). */
export interface ChatSettings extends BaseEntity {
  officeId: string;
  /** Assina com o nome de quem responde. Sem escolha: sim, se mais de uma pessoa atende. */
  sign?: boolean;
  /** O cliente vê quando a mensagem dele foi lida. */
  showRead?: boolean;
  quickReplies?: QuickReply[];
  /** Domingo (0) a sábado (6). */
  hours?: DayHours[];
  /** Ausentes: vale o automático (`closedTextOf`, `DEFAULT_MENU_TEXT`). */
  closedText?: string;
  closedOn?: boolean;
  menuOn?: boolean;
  menuText?: string;
  menuDepartments?: OfficeDepartment[];
  /** Avisa no sino a conversa que espera há mais que isto. 0 = não avisa. */
  warnMinutes?: number;
}

/** O mês de cada número. Id `<número>__<aaaa-mm>`. */
export interface ChatUsage extends BaseEntity {
  officeId: string;
  channelId: string;
  month: string;
  received?: number;
  sent?: number;
  billed?: Partial<Record<ChatBilling, number>>;
  /** Primeiras respostas, pelo tempo de espera (`WAIT_BUCKETS`). */
  waits?: Partial<Record<WaitBucket, number>>;
}

// ---------------------------------------------------------------------------
// Limites
// ---------------------------------------------------------------------------

/** Números que o escritório pode ligar; a Intercert ajusta em cada um. */
export const CHAT_NUMBERS_DEFAULT = 1;
export const CHAT_NUMBERS_MAX = 5;
/** Apelido de um número. */
export const CHANNEL_LABEL_MAX = 30;
/** Limite da Meta para o texto de uma mensagem. */
export const CHAT_TEXT_MAX = 4096;
export const CHAT_NOTE_MAX = 2000;
/** Nome que o escritório dá ao contato. */
export const CHAT_NAME_MAX = 80;
export const CHAT_PAGE = 40;
export const CHAT_MESSAGES_PAGE = 50;
/** Conversas lidas para montar as abas: as mais recentes. As outras aparecem pela busca. */
export const CHATS_IN_VIEWS = 1000;
export const MAX_QUICK_REPLIES = 50;
export const QUICK_REPLY_TITLE_MAX = 40;
export const QUICK_REPLY_TEXT_MAX = 1000;
export const AUTO_TEXT_MAX = 900;
export const WARN_MINUTES = [0, 15, 30, 60, 120, 240] as const;
export const WARN_MINUTES_DEFAULT = 60;

// ---------------------------------------------------------------------------
// Quem é o contato
// ---------------------------------------------------------------------------

/** O outro lado, como a Meta o identifica. */
export interface ContactRef {
  /** Só dígitos, com o código do país. */
  phone?: string;
  userId?: string;
  profileName?: string;
  username?: string;
}

const BRAZIL = /^55[1-9]{2}\d{8,9}$/;

/**
 * Telefones de um campo de cadastro, só com dígitos e com o código do país: a planilha costuma trazer dois no mesmo campo
 * ("88 99811-2040 / 3511-0000"). O que não tem DDD fica de fora: não dá para saber de quem é.
 */
export function phonesIn(raw: string | undefined): string[] {
  const out = (raw ?? "").split(/[/;,|]|\s(?:ou|e)\s/i).flatMap((part) => {
    const typed = part.trim();
    const foreign = typed.startsWith("+") && !typed.replace(/\s/g, "").startsWith("+55");
    const digits = foreign ? digitsOnly(typed) : `55${nationalNumber(typed)}`;
    return (foreign ? /^\d{8,15}$/ : BRAZIL).test(digits) ? [digits] : [];
  });
  return [...new Set(out)];
}

/** Celular do Brasil escrito sem o nono dígito, como o WhatsApp entrega, ganha o dígito. */
export const withNine = (digits: string): string => (/^55[1-9]{2}[6-9]\d{7}$/.test(digits) ? `${digits.slice(0, 4)}9${digits.slice(4)}` : digits);

/** O telefone do cadastro para onde escrever: o celular vem antes do fixo. */
export const phoneToWrite = (raw: string | undefined): string | undefined => {
  const all = phonesIn(raw).map(withNine);
  return all.find((d) => /^55[1-9]{2}9\d{8}$/.test(d)) ?? all[0];
};

/**
 * Com ou sem o nono dígito, a mesma chave. Só o celular que já existiu sem ele (de 6 a 9 no começo) tem as duas formas:
 * (11) 93456-7890 nunca foi (11) 3456-7890, que é o fixo de outra pessoa.
 */
export const phoneKey = (digits: string): string => (/^55[1-9]{2}9[6-9]\d{7}$/.test(digits) ? `${digits.slice(0, 4)}${digits.slice(5)}` : digits);

/** Como se disca: o WhatsApp entrega o celular de muitos DDDs sem o nono dígito. */
export const phoneText = (digits: string | undefined): string => (!digits ? "" : BRAZIL.test(digits) ? displayPhone(withNine(digits)) : `+${digits}`);

/** Chaves do contato num número. Quem tem telefone e código entra pelas duas. */
export const contactKeys = (channelId: string, ref: Pick<ContactRef, "phone" | "userId">): string[] => [
  ...(ref.phone ? [`${channelId}/p:${phoneKey(ref.phone)}`] : []),
  ...(ref.userId ? [`${channelId}/u:${ref.userId}`] : []),
];

type Named = Pick<Chat, "name" | "savedName" | "profileName" | "username" | "phone">;
export const chatName = (c: Named): string => c.name || c.savedName || c.profileName || (c.username ? `@${c.username}` : "") || phoneText(c.phone) || "Contato sem nome";

// ---------------------------------------------------------------------------
// De que cliente
// ---------------------------------------------------------------------------

/**
 * O que se sabe do contato, com o que a mensagem trouxe. As chaves saem sempre do telefone e do código atuais: o número
 * que a pessoa deixou de usar pode já ser de outra.
 */
export function withContact(channelId: string, chat: Partial<Chat>, ref: ContactRef): Pick<Chat, "keys" | "phone" | "userId" | "username" | "profileName"> {
  const who = { phone: ref.phone ?? chat.phone, userId: ref.userId ?? chat.userId };
  return { ...who, username: ref.username ?? chat.username, profileName: ref.profileName ?? chat.profileName, keys: contactKeys(channelId, who) };
}

/** Duas conversas achadas pelo mesmo aviso: a que fica é a particular, a que tem telefone ou a mais antiga. */
export function pickChat<T extends Pick<Chat, "id" | "personal" | "phone" | "createdAt">>(found: readonly T[]): T | undefined {
  const rank = (c: T) => (c.personal ? 0 : c.phone ? 1 : 2);
  return [...found].sort((a, b) => rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0];
}

/**
 * Conversa pessoal: fica só o bastante para reconhecer a pessoa e não guardar mais nada dela. Desmarcada, a que era
 * reservada continua sendo.
 */
export function asPersonal({ id, organizationId, officeId, channelId, createdAt, updatedAt, createdBy, keys, phone, userId, username, name, savedName, profileName, reserved }: Chat): Chat {
  return { id, organizationId, officeId, channelId, createdAt, updatedAt, createdBy, keys, phone, userId, username, name, savedName, profileName, reserved, personal: true };
}

/** Uma pessoa atendida por telefone e por nome de usuário vira uma conversa só. */
export function joinChats(keep: Chat, other: Chat): Chat {
  if (keep.personal) return asPersonal({ ...other, ...keep });
  const both = <T>(a: readonly T[] | undefined, b: readonly T[] | undefined) => (a?.length || b?.length ? [...new Set([...(a ?? []), ...(b ?? [])])] : undefined);
  const last = (a?: string, b?: string) => (a && b ? (a > b ? a : b) : (a ?? b));
  const [newer, writer] = [(other.lastAt ?? "") > (keep.lastAt ?? "") ? other : keep, (other.lastInboundAt ?? "") > (keep.lastInboundAt ?? "") ? other : keep];
  const unread = (keep.unread ?? 0) + (other.unread ?? 0);
  return {
    ...other,
    ...keep,
    linked: both(keep.linked, other.linked),
    unlinked: both(keep.unlinked, other.unlinked),
    receives: both(keep.receives, other.receives),
    oldHidden: keep.oldHidden ?? other.oldHidden,
    // Se uma delas é reservada, as duas passam a ser: quem cuidava da outra não a vê mais.
    assigneeId: keep.reserved ? keep.assigneeId : other.reserved ? other.assigneeId : (keep.assigneeId ?? other.assigneeId),
    status: [keep.status, other.status].includes("aberta") ? "aberta" : (keep.status ?? other.status),
    waitingSince: [keep.waitingSince, other.waitingSince].filter((v): v is string => Boolean(v)).sort()[0],
    unread: unread || undefined,
    lastInboundAt: writer.lastInboundAt,
    lastInboundWamid: writer.lastInboundWamid,
    lastReplyAt: last(keep.lastReplyAt, other.lastReplyAt),
    templateAt: last(keep.templateAt, other.templateAt),
    menuAt: last(keep.menuAt, other.menuAt),
    closedNoticeAt: last(keep.closedNoticeAt, other.closedNoticeAt),
    lastAt: newer.lastAt,
    lastText: newer.lastText,
    lastFrom: newer.lastFrom,
  };
}

/** Clientes de cada telefone, pelo cadastro e pelas pessoas do AppInter. Montado na leitura: nunca fica desatualizado. */
export type PhoneBook = ReadonlyMap<string, readonly string[]>;

export function phoneBook(clients: readonly Pick<OfficeClient, "id" | "phone">[], people: readonly { phone?: string; clientIds: readonly string[] }[] = []): PhoneBook {
  const book = new Map<string, string[]>();
  const add = (phone: string | undefined, ids: readonly string[]) => {
    for (const digits of phonesIn(phone)) {
      const key = phoneKey(digits);
      book.set(key, [...new Set([...(book.get(key) ?? []), ...ids])]);
    }
  };
  for (const c of clients) add(c.phone, [c.id]);
  for (const p of people) add(p.phone, p.clientIds);
  return book;
}

/** Clientes de um contato: os do telefone e os ligados na mão, menos os desligados. */
export function clientsOf(chat: Pick<Chat, "phone" | "linked" | "unlinked">, book: PhoneBook): string[] {
  const found = [...(chat.linked ?? []), ...(chat.phone ? (book.get(phoneKey(chat.phone)) ?? []) : [])];
  return [...new Set(found)].filter((id) => !chat.unlinked?.includes(id));
}

/** Liga ou desliga um cliente, desfazendo o contrário. */
export function linkClient(chat: Pick<Chat, "phone" | "linked" | "unlinked">, clientId: string, on: boolean, book: PhoneBook): Pick<Chat, "linked" | "unlinked"> {
  const without = (list: readonly string[] | undefined) => (list ?? []).filter((id) => id !== clientId);
  const byPhone = Boolean(chat.phone && book.get(phoneKey(chat.phone))?.includes(clientId));
  const linked = on && !byPhone ? [...without(chat.linked), clientId] : without(chat.linked);
  const unlinked = !on && byPhone ? [...without(chat.unlinked), clientId] : without(chat.unlinked);
  return { linked: linked.length ? linked : undefined, unlinked: unlinked.length ? unlinked : undefined };
}

/**
 * Quem cuida do departamento nesses clientes; sem departamento, quem cuida de todos. Só responde quando é uma pessoa só:
 * com duas empresas de donos diferentes, a conversa fica sem dono, em vez de cair com a pessoa errada.
 */
export function ownerOf(clientIds: readonly string[], department: OfficeDepartment | undefined, clients: ReadonlyMap<string, Pick<OfficeClient, "owners">>, active: ReadonlySet<string>): string | undefined {
  const all = clientIds.flatMap((id) => {
    const owners = clients.get(id)?.owners ?? {};
    return department ? [owners[department]] : Object.values(owners);
  });
  const owners = new Set(all.filter((id): id is string => Boolean(id && active.has(id))));
  return owners.size === 1 ? [...owners][0] : undefined;
}

// ---------------------------------------------------------------------------
// Quem vê
// ---------------------------------------------------------------------------

/** O histórico de quem não era cliente é só do responsável; quando a pessoa escreve de novo, a conversa aparece, sem ele. */
export const canSeeChat = (chat: Pick<Chat, "reserved" | "personal" | "oldHidden" | "live" | "status">, responsible: boolean): boolean =>
  Boolean(chat.status) && !chat.personal && (responsible || (!chat.reserved && (!chat.oldHidden || Boolean(chat.live))));

export const canSeeMessage = (chat: Pick<Chat, "oldHidden">, m: Pick<ChatMessage, "history">, responsible: boolean): boolean => responsible || !(chat.oldHidden && m.history);

// ---------------------------------------------------------------------------
// Abas
// ---------------------------------------------------------------------------

export const CHAT_VIEWS = ["responder", "minhas", "livres", "todas"] as const;
export type ChatView = (typeof CHAT_VIEWS)[number];
export const CHAT_VIEW_LABELS: Record<ChatView, string> = { responder: "Para responder", minhas: "Minhas", livres: "Sem dono", todas: "Todas" };

type Listed = Pick<Chat, "status" | "waitingSince" | "assigneeId" | "lastAt">;

/** `assigneeId` já conferido: quem saiu do escritório não cuida de nada. "Sem dono" é o que espera alguém assumir. */
export function inView(chat: Listed, view: ChatView, me: string): boolean {
  if (view === "todas") return true;
  if (chat.status !== "aberta") return false;
  if (view === "minhas") return chat.assigneeId === me;
  return Boolean(chat.waitingSince) && (view === "responder" || !chat.assigneeId);
}

/** Em "Para responder" e "Sem dono", quem espera há mais tempo vem primeiro; nas outras, a conversa mais recente. */
export function sortChats<T extends Listed & { id: string }>(chats: readonly T[], view: ChatView): T[] {
  const byLast = (a: T, b: T) => (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || a.id.localeCompare(b.id);
  if (view === "todas") return [...chats].sort(byLast);
  // Quem não espera fica depois de todas as datas.
  return [...chats].sort((a, b) => (a.waitingSince ?? "9999").localeCompare(b.waitingSince ?? "9999") || byLast(a, b));
}

/** Busca por nome, telefone (com ou sem o nono dígito) e nome do cliente, com as palavras em qualquer ordem. */
export function matchesChat(chat: Named, clientNames: readonly string[], q: string): boolean {
  const text = plain(q);
  if (!text) return !q.trim();
  // Só números: é telefone, digitado com ou sem o nono dígito e o zero da operadora.
  const digits = /^\d{4,}$/.test(text) ? text.replace(/^0+/, "") : "";
  if (digits && chat.phone && [chat.phone, withNine(chat.phone), phoneKey(chat.phone)].some((p) => p.includes(digits))) return true;
  const texts = [chat.name, chat.savedName, chat.profileName, chat.username, ...clientNames].map((v) => plain(v ?? ""));
  return q.split(/\s+/).every((word) => texts.some((t) => t.includes(plain(word))));
}

// ---------------------------------------------------------------------------
// A janela de 24 horas
// ---------------------------------------------------------------------------

const WINDOW_MS = 24 * 3_600_000;

/** Até quando dá para escrever livremente; null = já passou, ou o cliente nunca escreveu. */
export function windowUntil(chat: Pick<Chat, "lastInboundAt">, now: Date): Date | null {
  const until = chat.lastInboundAt ? Date.parse(chat.lastInboundAt) + WINDOW_MS : 0;
  return until > now.getTime() ? new Date(until) : null;
}

// ---------------------------------------------------------------------------
// O que cada mensagem muda na conversa
// ---------------------------------------------------------------------------

const later = (a: string | undefined, b: string): string => (a && a > b ? a : b);
export const PREVIEW_MAX = 120;

const KIND_LABELS: Record<Exclude<ChatMessageKind, "texto" | "outro">, string> = { imagem: "Foto", audio: "Áudio", video: "Vídeo", documento: "Documento", figurinha: "Figurinha" };

type Shown = Pick<ChatMessage, "kind" | "text" | "deletedAt">;
/** A mensagem numa linha, para a lista. Sem o nome do arquivo, que diz o que ele é a quem não abre a pasta dele. */
export function previewOf(m: Shown): string {
  if (m.deletedAt) return "Mensagem apagada";
  const label = m.kind === "texto" || m.kind === "outro" ? "" : KIND_LABELS[m.kind];
  return clip([label, m.text.replace(/\s+/g, " ").trim()].filter(Boolean).join(": "), PREVIEW_MAX) || "Mensagem";
}
/** A mensagem citada, que diz o nome do arquivo a quem o abre. */
export const quoteText = (m: Shown, fileName?: string): string => (fileName && m.kind === "documento" && !m.deletedAt ? previewOf({ kind: "texto", text: [fileName, m.text].filter((t) => t.trim()).join(": ") }) : previewOf(m));
/** É esta que a lista mostra: mudou, a linha muda com ela. */
export const isLastLine = (chat: Pick<Chat, "lastAt" | "lastText">, m: Shown & Pick<ChatMessage, "at">): boolean => chat.lastAt === m.at && chat.lastText === previewOf(m);

interface Arrival {
  at: string;
  preview: string;
  wamid?: string;
}

/** Na ordem em que aconteceram. O WhatsApp conta em segundos: no mesmo segundo, vale a ordem de chegada. */
export const byTime = <T extends Pick<ChatMessage, "id" | "at" | "createdAt">>(a: T, b: T): number => a.at.localeCompare(b.at) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/** Depois de uma mensagem do cliente. A que chega atrasada não reabre o que já foi respondido. */
export function afterInbound(chat: Partial<Chat>, m: Arrival): Partial<Chat> {
  // No mesmo segundo não dá para saber quem falou primeiro: na dúvida, alguém olha.
  const answered = Boolean(chat.lastReplyAt && chat.lastReplyAt.slice(0, 19) > m.at.slice(0, 19));
  const newest = !chat.lastInboundAt || m.at >= chat.lastInboundAt;
  return {
    status: answered && chat.status ? chat.status : "aberta",
    live: true,
    lastInboundAt: later(chat.lastInboundAt, m.at),
    ...(newest && m.wamid ? { lastInboundWamid: m.wamid } : {}),
    ...(answered ? {} : { waitingSince: chat.waitingSince && chat.waitingSince < m.at ? chat.waitingSince : m.at, unread: (chat.unread ?? 0) + 1 }),
    ...lastLine(chat, m, "cliente"),
  };
}

const lastLine = (chat: Partial<Chat>, m: Arrival, from: ChatSide): Partial<Chat> => (chat.lastAt && chat.lastAt > m.at ? {} : { lastAt: m.at, lastText: m.preview, lastFrom: from });

/** pessoa: alguém respondeu, aqui ou no celular · lote: guia ou aviso, que não responde a pergunta de ninguém. */
export type OutboundBy = "pessoa" | "lote";

/**
 * Depois de uma mensagem do escritório. `byId` só quando é possível saber quem foi: pelo celular, não é. A confirmação da
 * Meta pode chegar depois de tudo: ela não reabre a conversa encerrada nem devolve à fila quem já foi respondido.
 */
export function afterOutbound(chat: Partial<Chat>, m: Arrival, by: OutboundBy, byId?: string): Partial<Chat> {
  const line = { live: true as const, ...lastLine(chat, m, "escritorio") };
  // O envio em lote não deixa cem conversas abertas esperando por ninguém: a resposta do cliente é que abre a dele.
  if (by === "lote") return { ...line, status: chat.status ?? "encerrada" };
  const asked = (at: string | undefined) => (at && at > m.at ? at : undefined);
  const crossed = chat.waitingSince && (asked(chat.waitingSince) ?? asked(chat.lastInboundAt));
  return {
    ...line,
    status: chat.status ?? "aberta",
    lastReplyAt: later(chat.lastReplyAt, m.at),
    waitingSince: crossed,
    unread: crossed ? chat.unread : 0,
    ...(byId && !chat.assigneeId ? { assigneeId: byId } : {}),
  };
}

/** O WhatsApp aceitou e depois devolveu a resposta: quem perguntou continua esperando, desde quando esperava. */
export function afterFailure(chat: Partial<Chat>, m: Pick<ChatMessage, "at" | "answers">): Partial<Chat> {
  if (chat.lastReplyAt !== m.at || !m.answers) return {};
  return { status: "aberta", waitingSince: chat.waitingSince && chat.waitingSince < m.answers ? chat.waitingSince : m.answers };
}

/** Uma noite: o que ficou sem resposta até ontem ainda é para responder; antes disso, é só história. */
const RECENT_MS = 86_400_000;

/**
 * Depois de um pedaço do histórico do celular, que pode vir fora de ordem. Não abre a janela de 24 horas nem conta como
 * novidade: só diz como a conversa terminou. Na que já era atendida por aqui, é o que chegou enquanto o número estava fora:
 * quem ficou sem resposta espera desde então, por mais tempo que faça.
 */
export function afterHistory(chat: Partial<Chat>, messages: readonly (Arrival & { from: ChatSide })[], now: Date): Partial<Chat> {
  const sorted = [...messages].sort((a, b) => a.at.localeCompare(b.at));
  const last = sorted.at(-1);
  if (!last) return {};
  const reply = sorted.findLast((m) => m.from === "escritorio");
  const line = { ...lastLine(chat, last, last.from), ...(reply ? { lastReplyAt: later(chat.lastReplyAt, reply.at) } : {}) };
  const status = chat.status ?? "encerrada";
  // Já se sabe o que veio depois deste pedaço.
  if (!("lastAt" in line)) return { ...line, status };
  if (last.from === "escritorio") return { ...line, status: chat.live ? status : "encerrada", waitingSince: undefined, unread: undefined };
  if (!chat.live && now.getTime() - Date.parse(last.at) > RECENT_MS) return { ...line, status };
  const replied = line.lastReplyAt ?? chat.lastReplyAt ?? "";
  const asked = sorted.find((m) => m.from === "cliente" && m.at > replied)?.at ?? last.at;
  const waiting = chat.waitingSince && chat.waitingSince > (reply?.at ?? "") ? chat.waitingSince : asked;
  return { ...line, status: "aberta", waitingSince: waiting < asked ? waiting : asked };
}

const STATE_RANK: Record<ChatMessageState, number> = { enviando: 0, incerta: 1, enviada: 2, falhou: 3, entregue: 4, lida: 5 };
/** Os avisos chegam fora de ordem: a situação só anda para a frente. */
export const advances = (from: ChatMessageState | undefined, to: ChatMessageState): boolean => STATE_RANK[to] > (from ? STATE_RANK[from] : -1);

export const MESSAGE_STATE_LABELS: Record<ChatMessageState, string> = { enviando: "Enviando", incerta: "Sem confirmação", enviada: "Enviada", falhou: "Não foi", entregue: "Entregue", lida: "Lida" };

// ---------------------------------------------------------------------------
// Escrever
// ---------------------------------------------------------------------------

/** Sem escolha do escritório, assina quando mais de uma pessoa atende. */
export const signsByDefault = (attendants: number): boolean => attendants > 1;
/** "*Ana:*" na primeira linha: com um número para todos, o cliente sabe com quem está falando. */
export const signed = (text: string, byName: string): string => {
  const first = byName.trim().split(/\s+/)[0];
  return first && text.trim() ? `*${first}:*\n${text}` : text;
};

export function chatTextProblem(text: string, max = CHAT_TEXT_MAX): string | null {
  if (!text.trim()) return "Escreva a mensagem.";
  return text.length > max ? `A mensagem passou de ${max.toLocaleString("pt-BR")} letras. Divida em duas.` : null;
}

/** O que a pessoa digitou depois de "/", no começo da mensagem; null = não está chamando uma resposta pronta. */
export const quickReplyQuery = (text: string): string | null => /^\/([^\n/]{0,40})$/.exec(text)?.[1] ?? null;
export const filterQuickReplies = (list: readonly QuickReply[], q: string): QuickReply[] => list.filter((r) => [r.title, r.text].some((v) => plain(v).includes(plain(q))));

export function checkQuickReply(title: string, text: string): { title: string; text: string } | { error: string } {
  const name = title.replace(/\s+/g, " ").trim();
  if (!name || name.length > QUICK_REPLY_TITLE_MAX) return { error: `Dê um nome curto, com até ${QUICK_REPLY_TITLE_MAX} letras.` };
  const problem = chatTextProblem(text, QUICK_REPLY_TEXT_MAX);
  return problem ? { error: problem } : { title: name, text: text.trim() };
}

// ---------------------------------------------------------------------------
// Horário e mensagens automáticas
// ---------------------------------------------------------------------------

export const WEEK_DAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"] as const;
const WORK_DAY: DayHours = { from: "08:00", to: "18:00" };
export const DEFAULT_HOURS: DayHours[] = [null, WORK_DAY, WORK_DAY, WORK_DAY, WORK_DAY, WORK_DAY, null];
export const DEFAULT_MENU_TEXT = "Olá! Com qual setor você quer falar? Escolha abaixo e já pode escrever o que precisa.";
export const DEFAULT_MENU_DEPARTMENTS: OfficeDepartment[] = ["fiscal", "contabil", "pessoal", "societario", "financeiro"];

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const DAY_NAMES = WEEK_DAYS.map((d) => d.toLowerCase());
const hourText = (time: string) => `${Number(time.slice(0, 2))}h${time.slice(3).replace(/^00$/, "")}`;

/** "de segunda a sexta, das 8h às 18h, e no sábado, das 8h às 12h30". */
export function hoursText(hours: readonly DayHours[]): string {
  const spans: { first: number; last: number; from: string; to: string }[] = [];
  for (const i of [1, 2, 3, 4, 5, 6, 0]) {
    const day = hours[i];
    if (!day) continue;
    const before = spans.at(-1);
    if (before && (before.last + 1) % 7 === i && before.from === day.from && before.to === day.to) before.last = i;
    else spans.push({ first: i, last: i, ...day });
  }
  const parts = spans.map(({ first, last, from, to }) => {
    const days = first === last ? `${first % 6 ? "na" : "no"} ${DAY_NAMES[first]}` : `de ${DAY_NAMES[first]} a ${DAY_NAMES[last]}`;
    return `${days}, das ${hourText(from)} às ${hourText(to)}`;
  });
  return parts.length < 3 ? parts.join(", e ") : `${parts.slice(0, -1).join("; ")}; e ${parts.at(-1)}`;
}

/** O aviso de fora do horário de quem não escreveu o próprio: diz o horário que está nos ajustes. */
export const closedTextOf = (hours: readonly DayHours[]): string =>
  ["Olá! Recebemos sua mensagem.", hours.some(Boolean) ? `Nosso atendimento é ${hoursText(hours)}.` : "", "Assim que voltarmos, respondemos por aqui."].filter(Boolean).join(" ");

/** Dia a dia conferido; null = algum horário não faz sentido. */
export function checkHours(days: readonly DayHours[]): DayHours[] | null {
  return days.length === 7 && days.every((d) => !d || (TIME.test(d.from) && TIME.test(d.to) && d.from < d.to)) ? days.map((d) => d && { from: d.from, to: d.to }) : null;
}

/** São Paulo, como no SLA e no expediente da Central: três horas atrás de Greenwich, sem horário de verão desde 2019. */
const OFFSET_MS = 3 * 3_600_000;
const MINUTE = 60_000;
const DAY = 86_400_000;
/** Meia-noite de São Paulo do dia do instante. */
const dayStart = (ms: number) => Math.floor((ms - OFFSET_MS) / DAY) * DAY + OFFSET_MS;
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** Período aberto do dia que contém o instante, em milissegundos. */
function openPeriod(hours: readonly DayHours[], ms: number): [number, number] | null {
  const start = dayStart(ms);
  const day = hours[new Date(start - OFFSET_MS).getUTCDay()];
  return day ? [start + minutesOf(day.from) * MINUTE, start + minutesOf(day.to) * MINUTE] : null;
}

export function isOpenAt(hours: readonly DayHours[], now: Date): boolean {
  const period = openPeriod(hours, now.getTime());
  return Boolean(period && now.getTime() >= period[0] && now.getTime() < period[1]);
}

/** Quando fechou pela última vez, para o aviso sair uma vez só por período fechado. */
function closedSince(hours: readonly DayHours[], now: Date): number {
  for (let back = 0; back <= 7; back++) {
    const period = openPeriod(hours, now.getTime() - back * DAY);
    if (period && period[1] <= now.getTime()) return period[1];
  }
  return now.getTime() - 7 * DAY;
}

/** Minutos de atendimento entre dois instantes: a noite e o fim de semana não contam como espera. */
export function openMinutes(hours: readonly DayHours[] | undefined, from: Date, to: Date): number {
  const [a, b] = [from.getTime(), to.getTime()];
  if (b <= a) return 0;
  if (!hours?.some(Boolean)) return Math.round((b - a) / MINUTE);
  let total = 0;
  for (let at = dayStart(a), days = 0; at < b && days < 60; at += DAY, days++) {
    const period = openPeriod(hours, at);
    if (period) total += Math.max(0, Math.min(b, period[1]) - Math.max(a, period[0]));
  }
  return Math.round(total / MINUTE);
}

export type AutoReply = "menu" | "fechado";

/** Quem acabou de falar com uma pessoa não recebe resposta de robô. */
const ATTENDED_MS = 3_600_000;

/**
 * A automática que sai depois de uma mensagem do cliente, se alguma. `chat` é a conversa antes dela: o menu é para quem
 * começa (conversa nova ou encerrada), não para quem está no meio de uma.
 */
export function autoReplyFor(chat: Partial<Chat>, settings: ChatSettings | null, now: Date): AutoReply | null {
  if (!settings || chat.personal || chat.reserved) return null;
  const within = (at: string | undefined, ms: number) => at !== undefined && now.getTime() - Date.parse(at) < ms;
  if (within(chat.lastReplyAt, ATTENDED_MS)) return null;
  const hours = settings.hours ?? DEFAULT_HOURS;
  if (settings.closedOn && !isOpenAt(hours, now)) return chat.closedNoticeAt && Date.parse(chat.closedNoticeAt) >= closedSince(hours, now) ? null : "fechado";
  const starts = chat.status !== "aberta" && !within(chat.lastReplyAt, WINDOW_MS) && !within(chat.menuAt, WINDOW_MS);
  return settings.menuOn && starts ? "menu" : null;
}

/** O que o cliente toca para abrir a lista de setores. */
export const MENU_BUTTON = "Escolher setor";
/** Opções do menu: a resposta volta com o id, e não depende do texto do botão. */
const MENU_PREFIX = "setor:";
export const menuOptions = (departments: readonly OfficeDepartment[]): { id: string; title: string }[] => departments.map((d) => ({ id: `${MENU_PREFIX}${d}`, title: d === "outro" ? "Outro assunto" : OFFICE_DEPARTMENT_LABELS[d] }));
export function menuChoice(id: string | undefined): OfficeDepartment | null {
  const key = id?.startsWith(MENU_PREFIX) ? id.slice(MENU_PREFIX.length) : "";
  return key in OFFICE_DEPARTMENT_LABELS ? (key as OfficeDepartment) : null;
}

// ---------------------------------------------------------------------------
// Tempo de resposta
// ---------------------------------------------------------------------------

export const WAIT_BUCKETS = ["15min", "1h", "4h", "1dia", "mais"] as const;
export type WaitBucket = (typeof WAIT_BUCKETS)[number];
export const WAIT_BUCKET_LABELS: Record<WaitBucket, string> = { "15min": "Até 15 min", "1h": "Até 1 hora", "4h": "Até 4 horas", "1dia": "Até 1 dia", mais: "Mais de 1 dia" };
export const waitBucket = (minutes: number): WaitBucket => (minutes <= 15 ? "15min" : minutes <= 60 ? "1h" : minutes <= 240 ? "4h" : minutes <= 1440 ? "1dia" : "mais");

/** "agora", "12 min", "3 h", "2 dias": há quanto tempo o cliente espera. */
export function waitText(since: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(since)) / MINUTE));
  if (minutes < 1) return "agora";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h`;
  const days = Math.floor(minutes / 1440);
  return days === 1 ? "1 dia" : `${days} dias`;
}

// ---------------------------------------------------------------------------
// Quanto custa
// ---------------------------------------------------------------------------

/** Respostas grátis por mês em cada número, desde 01/10/2026. */
export const FREE_REPLIES = 1000;
/** Tabela da Meta para o Brasil em 12/2026, em reais e sem impostos. A conta é dela: aqui é estimativa. */
export const CHAT_PRICES: Record<Exclude<ChatBilling, "gratis">, number> = { servico: 0.035, utilidade: 0.035, divulgacao: 0.3217, autenticacao: 0.035 };
export const CHAT_BILLING_LABELS: Record<ChatBilling, string> = { gratis: "Respostas grátis", servico: "Respostas", utilidade: "Avisos e documentos", divulgacao: "Divulgação", autenticacao: "Códigos" };

export function usageCost(billed: ChatUsage["billed"]): number {
  return (Object.keys(CHAT_PRICES) as (keyof typeof CHAT_PRICES)[]).reduce((sum, key) => sum + (billed?.[key] ?? 0) * CHAT_PRICES[key], 0);
}

export const usageId = (channelId: string, now: Date): string => `${channelId}__${dateKey(now).slice(0, 7)}`;

// ---------------------------------------------------------------------------
// Número
// ---------------------------------------------------------------------------

export const channelId = (officeId: string, numberId: string): string => `${officeId}__${numberId}`;
export const channelLabel = (c: Pick<ChatChannel, "label" | "name" | "phone">): string => c.label || phoneText(c.phone) || c.name;
export const CHANNEL_STATUS_LABELS: Record<ChannelStatus, string> = { ativo: "Ligado", caiu: "Caiu", desligado: "Desligado" };
