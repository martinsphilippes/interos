/**
 * ConnectInter (seção 8.9): o envio em lote. As guias do mês, ou o mesmo aviso, para muitos clientes de uma vez: quem
 * recebe o quê, quem fica de fora e por quê, quanto custa e o que fazer com cada resposta do WhatsApp.
 *
 * Puro: a tela mostra a revisão, e o servidor a refaz antes de mandar.
 */
import { dateKey, formatNumber, toZonedDate } from "@/lib/format";
import { clip } from "@/lib/text";
import { SEND_HOURS, daysToSend, dailyRoom, inSendHours, refusalKind } from "../boleto-send";
import { fileExtension, formatBytes } from "../stored-files";
import type { BaseEntity } from "../types";
import { CONVERSATION_MEDIA_MAX_BYTES, attachmentKind, attachmentMimeType } from "../whatsapp-media";
import { addBusinessDays, isBusinessDay, isMonthKey } from "./bank-calendar";
import { followsFolder, shortDay, type AppPerson } from "./client-app";
import { CHAT_PRICES, FREE_REPLIES, canSeeChat, chatName, clientsOf, phoneKey, phoneText, phoneToWrite, phonesIn, windowUntil, withNine, type Chat, type ChatMessageState, type PhoneBook } from "./office-chat";
import { templateValues, type AutoValues, type ChatTemplateCategory, type TemplateField } from "./office-chat-templates";
import type { OfficeClient } from "./office-clients";
import { namesDas, wordsOf, type DriveFile } from "./office-drive";
import { competenceLabel, monthLabel } from "./office-tasks";

// ---------------------------------------------------------------------------
// Dados
// ---------------------------------------------------------------------------

export type BatchKind = "documentos" | "aviso";
/** parado: o resto só passa depois que alguém resolver algo (cartão, modelo) e mandar continuar. */
export type BatchStatus = "agendado" | "enviando" | "parado" | "pronto" | "cancelado";
export type BatchItemState = "fila" | ChatMessageState | "cancelada";

export interface ChatBatch extends BaseEntity {
  officeId: string;
  channelId: string;
  kind: BatchKind;
  title: string;
  /** Modelo que leva a mensagem a quem não escreveu nas últimas 24 horas. */
  templateId?: string;
  /** Como o modelo era cobrado quando o envio foi conferido. */
  category?: ChatTemplateCategory;
  /** Resumo do que foi pedido: o mesmo clique, repetido com outro conteúdo, não passa por igual. */
  order?: string;
  status: BatchStatus;
  /** Quando sai, ou quando continua o que ficou para depois. */
  nextAt: string;
  /** Por que parou ou espera. */
  reason?: string;
  total: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  /** Sem confirmação: a Meta não respondeu, e podem ter chegado. */
  unsure?: number;
  /** De quantas, das que não foram e das sem confirmação, quem mandou já soube pelo sino. */
  toldFailed?: number;
  /** Alguém está mandando agora, até esta hora. */
  leaseUntil?: string;
  createdById: string;
  createdByName: string;
  finishedAt?: string;
  endedByName?: string;
}

/** Uma mensagem do lote. A situação acompanha a da mensagem na conversa. */
export interface ChatBatchItem extends BaseEntity {
  officeId: string;
  batchId: string;
  channelId: string;
  order: number;
  clientIds: string[];
  clientName: string;
  chatId: string;
  contactName: string;
  phone?: string;
  fileId?: string;
  fileName?: string;
  /** Documento ou aviso, como vai escrito. */
  title: string;
  values: string[];
  state: BatchItemState;
  tries?: number;
  error?: string;
  messageId?: string;
  sentAt?: string;
  deliveredAt?: string;
  readAt?: string;
  /** A conversa foi excluída quando era reservada: a equipe continua sem saber com quem foi. */
  reserved?: true;
}

export const BATCH_STATUS_LABELS: Record<BatchStatus, string> = { agendado: "Agendado", enviando: "Enviando", parado: "Parado", pronto: "Concluído", cancelado: "Cancelado" };
export const BATCH_ITEM_LABELS: Record<BatchItemState, string> = { fila: "Na fila", enviando: "Enviando", incerta: "Sem confirmação", enviada: "Enviada", entregue: "Entregue", lida: "Lida", falhou: "Não foi", cancelada: "Cancelada" };

/** Recortes da lista de um envio, e as situações de cada um. */
export const BATCH_FILTERS = ["fila", "enviadas", "entregues", "lidas", "falharam", "incertas", "canceladas"] as const;
export type BatchFilter = (typeof BATCH_FILTERS)[number];
export const BATCH_FILTER_LABELS: Record<BatchFilter, string> = { fila: "Na fila", enviadas: "Enviadas", entregues: "Entregues", lidas: "Lidas", falharam: "Não foram", incertas: "Sem confirmação", canceladas: "Canceladas" };
export const BATCH_FILTER_STATES: Record<BatchFilter, readonly BatchItemState[]> = {
  fila: ["fila", "enviando"],
  enviadas: ["enviada"],
  entregues: ["entregue"],
  lidas: ["lida"],
  falharam: ["falhou"],
  incertas: ["incerta"],
  canceladas: ["cancelada"],
};

/** Mensagens por envio: as guias do mês de um escritório grande. */
export const BATCH_MAX = 1000;
export const BATCH_TITLE_MAX = 80;
/** Mensagens por página no acompanhamento. */
export const BATCH_ITEMS_PAGE = 50;
/** Arquivos escolhidos um a um que o endereço da conferência leva: com mais, ele fica longo demais para algumas redes. */
export const BATCH_LINK_MAX = 300;

// ---------------------------------------------------------------------------
// Quem recebe
// ---------------------------------------------------------------------------

export interface BatchContact {
  /** Identifica a pessoa entre os contatos do cliente. */
  key: string;
  /** Conversa que já existe; ausente = o número nunca falou com ela. */
  chatId?: string;
  phone?: string;
  name: string;
  /** Até quando recebe mensagem comum, sem modelo: 24 horas depois da última que escreveu. */
  openUntil?: string;
  /** Pastas que esta pessoa acompanha no AppInter. Ausente = todas, ou ela não está no AppInter. */
  folders?: string[];
  /**
   * Por que não recebe em lote: marcado para não receber · de uma conversa que quem manda não vê · telefone do cadastro que
   * alguém desligou deste cliente, na conversa.
   */
  off?: "marcado" | "reservada" | "desligado";
}

/** Recebe mensagem comum nesta hora, sem depender de modelo. */
export const isOpen = (contact: Pick<BatchContact, "openUntil">, at: Date): boolean => Boolean(contact.openUntil && Date.parse(contact.openUntil) > at.getTime());

export interface ContactSource {
  chats: readonly Chat[];
  book: PhoneBook;
  /** Pessoas dos clientes no AppInter. */
  people: readonly (Pick<AppPerson, "name" | "phone" | "folders"> & { clientIds: readonly string[] })[];
  responsible: boolean;
  now: Date;
}

type BatchClient = Pick<OfficeClient, "id" | "tradeName" | "contactName" | "phone">;

/** As pastas de duas pessoas do AppInter com o mesmo telefone, no mesmo cliente. */
const bothFolders = (a: { folders?: string[] }, b: { folders?: string[] }): string[] | undefined => (a.folders && b.folders ? [...new Set([...a.folders, ...b.folders])] : undefined);

/**
 * Prepara os contatos uma vez e responde por cliente, na ordem de quem deve receber: o escolhido da última vez, o telefone
 * do cadastro, quem conversou por último e as pessoas do AppInter. Quem não pode receber vem junto, com o motivo.
 */
export function contactFinder(source: ContactSource): (client: BatchClient) => BatchContact[] {
  const { book, responsible, now } = source;
  const byClient = new Map<string, Chat[]>();
  const byPhone = new Map<string, Chat>();
  for (const chat of source.chats) {
    if (chat.phone) byPhone.set(phoneKey(chat.phone), chat);
    for (const id of clientsOf(chat, book)) byClient.set(id, [...(byClient.get(id) ?? []), chat]);
  }
  /** Por cliente, as pessoas do AppInter com telefone. */
  const people = new Map<string, Map<string, { name: string; phone: string; folders?: string[] }>>();
  for (const { name, phone, folders, clientIds } of source.people) {
    const to = phoneToWrite(phone);
    if (!to) continue;
    for (const id of clientIds) {
      const own = people.get(id) ?? new Map<string, { name: string; phone: string; folders?: string[] }>();
      const same = own.get(phoneKey(to));
      own.set(phoneKey(to), same ? { ...same, folders: bothFolders(same, { folders }) } : { name, phone: to, folders });
      people.set(id, own);
    }
  }

  return (client) => {
    const out = new Map<string, { rank: string; contact: BatchContact }>();
    const own = people.get(client.id);
    const add = (rank: string, contact: BatchContact, chat: Chat | undefined) => {
      if (out.has(contact.key)) return;
      const until = chat && windowUntil(chat, now);
      const folders = own?.get(contact.key)?.folders;
      out.set(contact.key, { rank, contact: { ...contact, ...(until ? { openUntil: until.toISOString() } : {}), ...(folders ? { folders } : {}), ...(!contact.off && chat && (chat.noBatch || chat.personal) ? { off: "marcado" as const } : {}) } });
    };
    const main = phoneToWrite(client.phone);
    const isMain = (chat: Chat) => Boolean(main && chat.phone && phoneKey(chat.phone) === phoneKey(main));
    for (const chat of byClient.get(client.id) ?? []) {
      const chosen = chat.receives?.includes(client.id);
      // Uma conversa reservada não aparece para a equipe; o telefone do cadastro, sim.
      if (canSeeChat({ ...chat, personal: undefined, status: chat.status ?? "encerrada" }, responsible)) {
        // Só um nome da agenda do celular, que ninguém escolheu: não é contato deste cliente.
        if (!chat.status && !isMain(chat) && !chosen) continue;
        const rank = chosen ? "0" : isMain(chat) ? "1" : `2${9e15 - Date.parse(chat.lastAt ?? chat.createdAt)}`;
        add(rank, { key: chat.phone ? phoneKey(chat.phone) : chat.id, chatId: chat.id, phone: chat.phone, name: chatName(chat) }, chat);
      } else if (chosen && !isMain(chat)) add("0", { key: chat.id, name: "", off: "reservada" }, undefined);
    }
    const byRegistry = (rank: string, phone: string, name: string) => {
      const chat = byPhone.get(phoneKey(phone));
      if (chat?.unlinked?.includes(client.id)) add("9", { key: phoneKey(phone), phone, name, off: "desligado" }, undefined);
      else add(rank, { key: phoneKey(phone), phone, name }, chat);
    };
    if (main) byRegistry("1", main, client.contactName || client.tradeName);
    for (const p of own?.values() ?? []) byRegistry("3", p.phone, p.name);
    // Os outros telefones do mesmo campo do cadastro ficam como opção.
    for (const phone of phonesIn(client.phone).map(withNine)) byRegistry("4", phone, client.contactName || client.tradeName);
    return [...out.values()].sort((a, b) => a.rank.localeCompare(b.rank)).map((c) => c.contact);
  };
}

/** "Joana · (88) 99911-2233"; sem nome, só o telefone. */
export const contactLabel = ({ name, phone }: Pick<BatchContact, "name" | "phone">): string => [...new Set([name, phoneText(phone)])].filter(Boolean).join(" · ");

// ---------------------------------------------------------------------------
// O documento, como se fala
// ---------------------------------------------------------------------------

/**
 * O que o nome do arquivo diz que ele é, na ordem em que vale. Vale o grupo em que todas as palavras aparecem, em
 * qualquer ordem: o portal do Simples gera "PGDASD-RECIBO-…" e o programa do IR, "…-IRPF-2026-2025-ORIGI-IMAGEM-RECIBO".
 */
const DOCUMENT_WORDS: readonly [string, readonly string[]][] = [
  ["extrato do Simples Nacional", ["extrato pgdasd", "extrato pgdas", "extrato simples nacional"]],
  ["declaração do Simples Nacional", ["declaracao pgdasd", "declaracao pgdas", "declaracao simples nacional"]],
  ["recibo do Simples Nacional", ["recibo pgdasd", "recibo pgdas", "recibo simples nacional"]],
  ["recibo do imposto de renda", ["recibo irpf", "recibo dirpf", "recibo imposto renda"]],
  ["declaração do imposto de renda", ["declaracao irpf", "declaracao dirpf", "declaracao imposto renda"]],
  ["informe de rendimentos", ["informe rendimentos", "informe rendimento"]],
  ["DAS", ["das", "pgdas", "simples nacional"]],
  ["DARF", ["darf"]],
  ["guia do FGTS", ["fgts", "gfip", "sefip"]],
  ["guia do INSS", ["inss", "gps"]],
  ["guia do ICMS", ["icms"]],
  ["guia do ISS", ["iss", "issqn"]],
  ["DAE", ["dae"]],
  ["GNRE", ["gnre"]],
  ["holerites", ["holerite", "holerites", "contracheque", "contracheques"]],
  ["folha de pagamento", ["folha"]],
  ["balancete", ["balancete"]],
  ["balanço", ["balanco"]],
  ["DRE", ["dre"]],
  ["relatório de faturamento", ["faturamento"]],
  ["boleto dos honorários", ["honorarios", "honorario"]],
  ["boleto", ["boleto"]],
  ["recibo", ["recibo"]],
  ["certidão", ["certidao", "cnd", "crf"]],
  ["contrato social", ["contrato social"]],
  ["procuração", ["procuracao"]],
];

/** "novembro de 2026", ou só o ano. */
export const periodText = (competence: string | null | undefined): string => (!competence ? "" : isMonthKey(competence) ? monthLabel(competence) : competenceLabel(competence));

export const DOCUMENT_TITLE_MAX = 120;

/** "DAS_11-2026_11222333000181.pdf" vira "DAS de novembro de 2026, vence em 20/12". Sem reconhecer, vai o nome do arquivo. */
export function documentTitle(file: Pick<DriveFile, "name" | "competence"> & { app?: { dueDate?: string } }, today: string): string {
  const extension = fileExtension(file.name);
  const stem = extension ? file.name.slice(0, -(extension.length + 1)) : file.name;
  const has = new Set(wordsOf(stem));
  const isDas = namesDas(stem);
  const known = DOCUMENT_WORDS.find(([, groups]) => groups.some((g) => (g !== "das" || isDas) && g.split(" ").every((w) => has.has(w))))?.[0];
  const due = file.app?.dueDate ? `, vence em ${shortDay(file.app.dueDate, today)}` : "";
  if (known) return `${known}${file.competence ? ` de ${periodText(file.competence)}` : ""}${due}`;
  const readable = stem.replace(/[_]+/g, " ").replace(/\d{11,}/g, " ").replace(/\s+/g, " ").replace(/^[\s-]+|[\s-]+$/g, "");
  return `${clip(readable || file.name, DOCUMENT_TITLE_MAX - due.length)}${due}`;
}

// ---------------------------------------------------------------------------
// Revisão
// ---------------------------------------------------------------------------

export interface BatchDoc {
  fileId: string;
  name: string;
  title: string;
  size: number;
  /** Mês a que se refere, por extenso. */
  month?: string;
  /** Vencimento da guia, quando o portal sabe. */
  due?: string;
}
/** Um cliente na revisão. */
export interface BatchRow {
  clientId: string;
  clientName: string;
  /** O primeiro é quem recebe, se ninguém trocar. */
  contacts: BatchContact[];
  /** Vazio num aviso. */
  docs: BatchDoc[];
}
/** O que sai para uma pessoa. */
export interface BatchLine {
  clients: { id: string; name: string }[];
  contact: BatchContact;
  docs: BatchDoc[];
}
export interface BatchSkip {
  /** Arquivo ou, num aviso, cliente. */
  id: string;
  label: string;
  /** De quem é o arquivo. */
  client?: string;
  reason: string;
  /** Dá para incluir assim mesmo. */
  canForce?: true;
}
export interface BatchDraft {
  rows: BatchRow[];
  skipped: BatchSkip[];
}

export const NO_PHONE = "Sem telefone no cadastro do cliente.";
export const NO_BATCH = "Marcado para não receber em lote.";
export const NOT_FOLLOWED = "Quem recebe por este cliente não acompanha esta pasta no AppInter.";
const OFF_REASONS: Record<NonNullable<BatchContact["off"]>, string> = {
  marcado: NO_BATCH,
  reservada: "Quem recebe por este cliente está numa conversa reservada. Só o responsável manda.",
  desligado: "O telefone do cadastro foi desligado deste cliente na conversa.",
};
/** Por que este contato não recebe em lote; null = recebe. */
export const offReason = (contact: Pick<BatchContact, "off">): string | null => (contact.off ? OFF_REASONS[contact.off] : null);

export type BatchFile = Pick<DriveFile, "id" | "name" | "size" | "clientId" | "folder" | "competence" | "status" | "fromClient" | "app" | "wa">;

/** O que impede este arquivo de ir em lote. `canForce`: é só um cuidado, a pessoa pode mandar assim mesmo. */
export function batchFileProblem(file: BatchFile, today: string): { reason: string; canForce?: true } | null {
  if (file.status !== "ativo") return { reason: "O arquivo foi excluído." };
  if (!file.clientId) return { reason: "Sem cliente. Escolha o cliente no DriveInter." };
  if (attachmentKind(attachmentMimeType(file.name) ?? "") !== "document") return { reason: "Em lote vão PDF, Word, Excel, PowerPoint e texto." };
  if (file.size > CONVERSATION_MEDIA_MAX_BYTES) return { reason: `Tem ${formatBytes(file.size)}. O limite é ${formatBytes(CONVERSATION_MEDIA_MAX_BYTES)}.` };
  if (file.fromClient) return { reason: "Foi o cliente que mandou.", canForce: true };
  if (file.wa?.unsure) return { reason: `Foi pelo WhatsApp em ${shortDay(dateKey(file.wa.at), today)}, sem confirmação: pode ter chegado.`, canForce: true };
  if (file.wa) return { reason: `Já foi pelo WhatsApp em ${shortDay(dateKey(file.wa.at), today)}.`, canForce: true };
  if (file.app?.paidAt) return { reason: "O cliente já marcou como paga.", canForce: true };
  if (file.app?.dueDate && file.app.dueDate < today) return { reason: `Venceu em ${shortDay(file.app.dueDate, today)}.`, canForce: true };
  return null;
}

interface DraftContext<C> {
  clients: ReadonlyMap<string, C>;
  contactsOf: (client: C) => BatchContact[];
  today: string;
}
type DraftClient = BatchClient & Pick<OfficeClient, "status">;

/** Quem pode receber, ou por que ninguém recebe. */
function reach(contacts: readonly BatchContact[]): { contacts: BatchContact[] } | { reason: string } {
  const [first] = contacts;
  const able = contacts.filter((c) => !c.off);
  // Quem o escritório escolheu para receber não pode: não vai para outra pessoa sem avisar.
  if (!able.length || (first.off && first.off !== "desligado")) return { reason: (first && offReason(first)) ?? NO_PHONE };
  return { contacts: able };
}

const follows = (contact: BatchContact, file: Pick<BatchFile, "folder">): boolean => followsFolder(contact, file.folder);
/** Primeiro quem acompanha as pastas destes arquivos: a folha não vai por padrão para quem só acompanha os impostos. */
function byFolders(contacts: readonly BatchContact[], files: readonly BatchFile[]): BatchContact[] {
  const followed = contacts.map((c) => files.filter((f) => follows(c, f)).length);
  const best = contacts[followed.indexOf(Math.max(...followed))];
  return [best, ...contacts.filter((c) => c !== best)];
}

/** As guias por cliente. `forced`: arquivos que a pessoa mandou incluir apesar do aviso. */
export function draftDocuments<C extends DraftClient>(files: readonly BatchFile[], forced: ReadonlySet<string>, { clients, contactsOf, today }: DraftContext<C>): BatchDraft {
  type Why = Pick<BatchSkip, "reason" | "canForce">;
  const barred = (why: Why | null, file: BatchFile) => (why?.canForce && forced.has(file.id) ? null : why);
  const problemOf = (file: BatchFile): Why | null => {
    const problem = barred(batchFileProblem(file, today), file);
    if (problem) return problem;
    const client = clients.get(file.clientId ?? "");
    return client?.status === "ativo" ? null : { reason: client ? "O cliente está inativo." : "O cliente foi excluído." };
  };
  const problems = new Map(files.map((f) => [f.id, problemOf(f)]));
  const rows = new Map<string, BatchRow>();
  const held = new Map<string, string>();
  for (const id of new Set(files.map((f) => f.clientId ?? ""))) {
    const own = files.filter((f) => (f.clientId ?? "") === id && !problems.get(f.id));
    const client = clients.get(id);
    if (!own.length || !client) continue;
    const to = reach(contactsOf(client));
    if ("reason" in to) held.set(id, to.reason);
    else rows.set(id, { clientId: id, clientName: client.tradeName, contacts: byFolders(to.contacts, own), docs: [] });
  }
  const skipped: BatchSkip[] = [];
  for (const file of files) {
    const id = file.clientId ?? "";
    const row = rows.get(id);
    const why = problems.get(file.id) ?? (!row ? { reason: held.get(id) ?? NO_PHONE } : follows(row.contacts[0], file) ? null : barred({ reason: NOT_FOLLOWED, canForce: true }, file));
    const client = clients.get(id);
    if (why) skipped.push({ id: file.id, label: file.name, ...(client ? { client: client.tradeName } : {}), ...why });
    else row?.docs.push({ fileId: file.id, name: file.name, title: documentTitle(file, today), size: file.size, month: periodText(file.competence) || undefined, due: file.app?.dueDate });
  }
  return { rows: [...rows.values()].filter((r) => r.docs.length).sort(byClient), skipped };
}
const byClient = (a: BatchRow, b: BatchRow) => a.clientName.localeCompare(b.clientName, "pt-BR");

/** Quem recebe um aviso, cliente a cliente. */
export function draftNotice<C extends DraftClient>(chosen: readonly C[], contactsOf: (client: C) => BatchContact[]): BatchDraft {
  const rows: BatchRow[] = [];
  const skipped: BatchSkip[] = [];
  for (const client of chosen) {
    const to = reach(contactsOf(client));
    if ("reason" in to) skipped.push({ id: client.id, label: client.tradeName, reason: to.reason });
    else rows.push({ clientId: client.id, clientName: client.tradeName, contacts: to.contacts, docs: [] });
  }
  return { rows: rows.sort(byClient), skipped };
}

/** O que mudou de uma revisão para a outra, numa frase: quem confere não precisa adivinhar. */
export function reviewChange(kind: BatchKind, before: Pick<BatchDraft, "rows">, after: Pick<BatchDraft, "rows">): string {
  const carried = ({ rows }: Pick<BatchDraft, "rows">) => new Set(rows.flatMap((r) => (kind === "aviso" ? r.clientId : r.docs.map((d) => d.fileId))));
  const [was, is] = [carried(before), carried(after)];
  const to = new Map(before.rows.map((r) => [r.clientId, r.contacts[0].key]));
  const count = (n: number, one: string, many: string) => (n ? [`${formatNumber(n)} ${n === 1 ? one : many}`] : []);
  const what = kind === "aviso" ? "cliente" : "arquivo";
  const said = [
    ...count([...is].filter((id) => !was.has(id)).length, `${what} entrou`, `${what}s entraram`),
    ...count([...was].filter((id) => !is.has(id)).length, `${what} saiu`, `${what}s saíram`),
    ...count(after.rows.filter((r) => to.has(r.clientId) && to.get(r.clientId) !== r.contacts[0].key).length, "cliente", "clientes").map((n) => `mudou quem recebe por ${n}`),
  ];
  return `Conferido de novo: ${joinNames(said) || "nada mudou"}.`;
}

/** O que sai: os documentos de cada cliente, ou um aviso por pessoa. Quem tem três empresas recebe uma vez, com o nome das três. */
export function batchLines(kind: BatchKind, rows: readonly BatchRow[], contactOf: (row: BatchRow) => BatchContact): BatchLine[] {
  const lines = new Map<string, BatchLine>();
  for (const row of rows) {
    const contact = contactOf(row);
    const key = kind === "aviso" ? contact.key : row.clientId;
    const same = lines.get(key);
    const client = { id: row.clientId, name: row.clientName };
    if (same) same.clients.push(client);
    else lines.set(key, { clients: [client], contact, docs: row.docs });
  }
  return [...lines.values()];
}

// ---------------------------------------------------------------------------
// O texto de cada mensagem
// ---------------------------------------------------------------------------

/** "A", "A e B", "A, B e mais 2": as empresas de quem recebe um aviso só. */
export function joinNames(names: readonly string[], max = 3): string {
  const shown = names.length > max ? [...names.slice(0, max - 1), `mais ${names.length - max + 1}`] : [...names];
  return shown.length < 2 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} e ${shown[shown.length - 1]}`;
}

export const firstName = (name: string): string => name.trim().split(/\s+/).find((word) => /\p{L}/u.test(word)) ?? "";

/** Como chamar quem recebe: o primeiro nome. Quem só tem telefone, ou o próprio nome do cliente, é chamado por ele. */
export function callName({ name, phone }: Pick<BatchContact, "name" | "phone">, clients: readonly string[]): string {
  const person = name !== phoneText(phone) && !clients.includes(name) ? firstName(name) : "";
  return person || joinNames(clients);
}

/** O que o portal sabe preencher no texto de uma mensagem. */
export function batchAuto({ clients, contact }: Pick<BatchLine, "clients" | "contact">, doc: Pick<BatchDoc, "title" | "month"> | undefined, sender: string): AutoValues {
  const names = clients.map((c) => c.name);
  return { cliente: joinNames(names), contato: callName(contact, names), atendente: firstName(sender), documento: doc?.title, mes: doc?.month };
}

/** Os campos que a pessoa escreve na revisão: os livres e os que o portal não sabe em alguma das mensagens. */
export const fieldsToAsk = (fields: readonly TemplateField[], autos: readonly AutoValues[]): number[] => fields.flatMap((f, i) => (f.key === "livre" || autos.some((a) => !a[f.key as keyof AutoValues]) ? [i] : []));

/** O texto de uma mensagem. O que a pessoa escreveu preenche só o que o portal não sabe. */
export const batchValues = (fields: readonly TemplateField[], auto: AutoValues, typed: readonly (string | null | undefined)[] = []): { values: string[]; missing: string[] } =>
  templateValues(fields, auto, fields.map((f, i) => (f.key !== "livre" && auto[f.key] ? undefined : (typed[i] ?? undefined))));

/** Nome do envio na lista: a pasta, o documento ou quantos são; num aviso, como ele começa. */
export function batchTitle({ folder, docs, text = "" }: { folder?: string; /** Ausente num aviso. */ docs?: readonly { title: string }[]; text?: string }): string {
  const notice = text.replace(/\s+/g, " ").trim();
  return clip(folder || (docs ? (docs.length === 1 ? docs[0].title : `${docs.length} documentos`) : notice ? `Aviso: ${notice}` : "Aviso"), BATCH_TITLE_MAX);
}

// ---------------------------------------------------------------------------
// O que há para mandar
// ---------------------------------------------------------------------------

export interface BatchFolder {
  folder: string;
  competence: string;
  /** Arquivos que ainda não foram pelo WhatsApp. */
  files: number;
  clients: number;
}
/** O que há para mandar em cada pasta e mês, do mês mais novo para o mais antigo. O que o cliente mandou não conta. */
export function foldersToSend(files: readonly Pick<DriveFile, "folder" | "competence" | "clientId" | "fromClient" | "wa">[], hidden: readonly string[]): BatchFolder[] {
  const groups = new Map<string, BatchFolder & { ids: Set<string> }>();
  for (const f of files) {
    if (!f.clientId || !f.competence || f.fromClient || f.wa || hidden.includes(f.folder)) continue;
    const key = `${f.competence}|${f.folder}`;
    const group = groups.get(key) ?? { folder: f.folder, competence: f.competence, files: 0, clients: 0, ids: new Set<string>() };
    group.files += 1;
    group.ids.add(f.clientId);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ ids, ...g }) => ({ ...g, clients: ids.size })).sort((a, b) => b.competence.localeCompare(a.competence) || b.files - a.files || a.folder.localeCompare(b.folder));
}

// ---------------------------------------------------------------------------
// Quanto custa e quando sai
// ---------------------------------------------------------------------------

export interface BatchSummary {
  messages: number;
  people: number;
  /** Mensagens que dependem de modelo. */
  byTemplate: number;
  reais: number;
  /** Dias até sair tudo, pelo limite do número. */
  days: number;
}

/** `freeUsed`: respostas grátis já gastas no mês. `usedToday`: pessoas alcançadas por modelo nas últimas 24 horas. */
export function batchSummary(
  lines: readonly { person: string; open: boolean; messages: number }[],
  { category, freeUsed, limit, usedToday }: { category: ChatTemplateCategory; freeUsed: number; limit: number | null; usedToday: number },
): BatchSummary {
  const count = (list: typeof lines) => list.reduce((sum, l) => sum + l.messages, 0);
  const closed = lines.filter((l) => !l.open);
  const plain = count(lines) - count(closed);
  const paid = Math.max(0, plain - Math.max(0, FREE_REPLIES - freeUsed));
  return {
    messages: count(lines),
    people: new Set(lines.map((l) => l.person)).size,
    byTemplate: count(closed),
    reais: paid * CHAT_PRICES.servico + count(closed) * (category === "divulgacao" ? CHAT_PRICES.divulgacao : CHAT_PRICES.utilidade),
    days: Math.max(lines.length ? 1 : 0, daysToSend(new Set(closed.map((l) => l.person)).size, limit, dailyRoom(limit, usedToday))),
  };
}

export const NO_TEMPLATE = "Passaram 24 horas desde a última mensagem do cliente, e o modelo ainda não foi aprovado.";
export const ONLY_PDF = "Passaram 24 horas desde a última mensagem do cliente: agora o WhatsApp só leva PDF.";
const BY_THEN = "Na hora de sair já terão passado 24 horas da última mensagem do cliente";

/** Por que esta mensagem não chega a este contato; null = chega. Aviso vai sem arquivo. `at`: quando ela sai. */
export function lineProblem(contact: Pick<BatchContact, "openUntil">, fileName: string | undefined, hasTemplate: boolean, now: Date, at: Date = now): string | null {
  if (isOpen(contact, at)) return null;
  const later = isOpen(contact, now);
  if (!hasTemplate) return later ? `${BY_THEN}, e o modelo ainda não foi aprovado.` : NO_TEMPLATE;
  return fileName && fileExtension(fileName) !== "pdf" ? (later ? `${BY_THEN}: aí o WhatsApp só leva PDF.` : ONLY_PDF) : null;
}

/** Dia útil, das 8h às 20h: hora em que ninguém estranha receber uma guia. */
export const goodTime = (now: Date): boolean => isBusinessDay(dateKey(now)) && inSendHours(now);

/** Oito da manhã do próximo dia útil (ou de hoje, se ainda não chegou). */
export function nextMorning(now: Date): Date {
  const today = dateKey(now);
  const early = isBusinessDay(today) && toZonedDate(now).getHours() < SEND_HOURS.from;
  return new Date(`${early ? today : addBusinessDays(today, 1)}T${String(SEND_HOURS.from).padStart(2, "0")}:00:00-03:00`);
}

// ---------------------------------------------------------------------------
// Fila
// ---------------------------------------------------------------------------

export const MAX_TRIES = 5;

export type AttemptOutcome =
  | { to: "enviada" | "incerta" | "falhou" }
  /** Rápido demais, ou o WhatsApp fora do ar: volta para a fila e espera. */
  | { to: "espera"; waitMs: number }
  /** As próximas também seriam recusadas: o lote para, e esta continua na fila. */
  | { to: "para" };

/** O que fazer depois de mandar uma. Sem resposta, nunca repete: pode ter ido. */
export function attemptOutcome(tries: number, result: { ok: boolean; code?: number; unanswered?: boolean; retryable?: boolean }): AttemptOutcome {
  if (result.ok) return { to: "enviada" };
  if (result.unanswered) return { to: "incerta" };
  // A resposta que se perdeu foi a do arquivo subindo: a mensagem não chegou a sair.
  const kind = result.retryable ? "ritmo" : refusalKind(result.code);
  if (kind === "conta") return { to: "para" };
  if (kind === "ritmo" && tries < MAX_TRIES) return { to: "espera", waitMs: 30_000 * 2 ** Math.max(0, tries - 1) };
  return { to: "falhou" };
}

export type BatchCounts = Required<Pick<ChatBatch, "sent" | "delivered" | "read" | "failed" | "unsure">>;
const flags = (state: BatchItemState | undefined): BatchCounts => {
  const read = Number(state === "lida");
  const delivered = Number(read || state === "entregue");
  return { read, delivered, sent: Number(delivered || state === "enviada"), failed: Number(state === "falhou"), unsure: Number(state === "incerta") };
};
/** Quanto cada contador muda quando uma mensagem muda de situação. Lida conta como entregue; entregue, como enviada. */
export function countChange(from: BatchItemState | undefined, to: BatchItemState): BatchCounts {
  const [a, b] = [flags(from), flags(to)];
  return { sent: b.sent - a.sent, delivered: b.delivered - a.delivered, read: b.read - a.read, failed: b.failed - a.failed, unsure: b.unsure - a.unsure };
}

/** Falta mandar. */
export const isWaiting = (state: BatchItemState): boolean => state === "fila" || state === "enviando";
