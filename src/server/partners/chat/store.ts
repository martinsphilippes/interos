import "server-only";
/**
 * Portal do Contador — ConnectInter (seção 8.9): onde as conversas ficam. Achar (ou abrir) a conversa de um contato,
 * travá-la, gravar e contar o mês. O escritório vem da sessão do parceiro ou do número que recebeu o aviso, nunca do texto.
 *
 * Ordem das travas, para duas gravações ao mesmo tempo nunca se esperarem: a conversa; depois, de uma vez, mensagem, item
 * do lote e arquivo; ao gravar, o mês e, por último, o número (`touch`).
 */
import { createHash } from "node:crypto";
import { COLLECTIONS } from "@/domain/types";
import type { AppPerson } from "@/domain/partners/client-app";
import {
  canSeeChat,
  contactKeys,
  joinChats,
  ownerOf,
  clientsOf,
  phoneBook,
  pickChat,
  usageId,
  withContact,
  type Chat,
  type ChatBilling,
  type ChatChannel,
  type ChatMessage,
  type ChatSettings,
  type ContactRef,
  type PhoneBook,
  type WaitBucket,
} from "@/domain/partners/office-chat";
import type { OfficeClient, OfficeDepartment } from "@/domain/partners/office-clients";
import { effectiveSubmodules } from "@/domain/partners/submodules";
import { membershipId, type PartnerOffice } from "@/domain/partners/types";
import { BusinessError } from "../../auth/error-classes";
import { ORG_ID, col, getById, list, newId, orgQuery, stripUndefined, txGetOwn } from "../../db";
import { FieldValue, docdb, type DocumentSnapshot, type Query, type QuerySnapshot, type Transaction } from "../../docdb";
import type { PartnerActor } from "../service";

/** Quem age numa conversa. O responsável também alcança as reservadas. */
export interface ChatWho {
  actor: PartnerActor;
  responsible: boolean;
}

/** Quem recebe os avisos da Meta e manda as automáticas. */
export const WHATSAPP_ACTOR = "whatsapp";
export const CHAT_NOT_FOUND = "Conversa não encontrada. Recarregue a página.";

export const channelRef = (id: string) => col(COLLECTIONS.partnerChatChannels).doc(id);
export const chatRef = (id: string) => col(COLLECTIONS.partnerChats).doc(id);
export const messageRef = (id: string) => col(COLLECTIONS.partnerChatMessages).doc(id);
export const batchRef = (id: string) => col(COLLECTIONS.partnerChatBatches).doc(id);
export const itemRef = (id: string) => col(COLLECTIONS.partnerChatBatchItems).doc(id);
export const entityOf = <T>(snap: { id: string; data(): unknown }): T => ({ ...(snap.data() as object), id: snap.id }) as T;

/** Id que sai sempre igual para a mesma coisa: repetir o aviso ou o clique não duplica. */
export const stableId = (...parts: readonly string[]): string => createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 32);
export const arrivedId = (channelId: string, wamid: string): string => stableId(channelId, wamid);

export const chatModuleOn = (office: Pick<PartnerOffice, "status" | "submodules"> | null): boolean => office?.status === "ativo" && effectiveSubmodules(office.submodules).has("conversas");
export const chatSettings = (officeId: string): Promise<ChatSettings | null> => getById<ChatSettings>(COLLECTIONS.partnerChatSettings, officeId);

// ---------------------------------------------------------------------------
// Gravar
// ---------------------------------------------------------------------------

export const writeChat = (tx: Transaction, { id, ...data }: Chat, at: string) => tx.set(chatRef(id), stripUndefined({ ...data, updatedAt: at }));
export const writeMessage = (tx: Transaction, { id, ...data }: ChatMessage, at: string) => tx.set(messageRef(id), stripUndefined({ ...data, updatedAt: at }));

type InChat = Pick<Chat, "id" | "officeId" | "channelId">;

export function newMessage(chat: InChat, id: string, data: Pick<ChatMessage, "at" | "from" | "kind" | "text"> & Partial<ChatMessage>, at: string): ChatMessage {
  return { createdBy: data.byId ?? WHATSAPP_ACTOR, ...data, id, organizationId: ORG_ID, officeId: chat.officeId, channelId: chat.channelId, chatId: chat.id, createdAt: at, updatedAt: at };
}

/** O registro do que houve na conversa: "Ana passou para o Fiscal". */
export function logInChat(tx: Transaction, chat: InChat, text: string, actor: Pick<PartnerActor, "id" | "name"> | null, at: string) {
  writeMessage(tx, newMessage(chat, newId(COLLECTIONS.partnerChatMessages), { at, from: "sistema", kind: "texto", text, byId: actor?.id, byName: actor?.name }, at), at);
}

/** A tela aberta percebe a novidade. É sempre a última gravação da transação. */
export const touch = (tx: Transaction, channelId: string) => tx.update(channelRef(channelId), { pulse: newId(COLLECTIONS.partnerChatChannels) });

export interface MonthCount {
  received?: number;
  /** Negativo quando a mensagem aceita volta recusada. */
  sent?: number;
  billed?: ChatBilling;
  wait?: WaitBucket;
  /** A resposta que tinha sido contada nesta faixa voltou: quem esperava continua esperando. */
  unwait?: WaitBucket;
}

export function countMonth(tx: Transaction, { officeId, channelId }: Pick<Chat, "officeId" | "channelId">, when: Date, add: MonthCount) {
  const id = usageId(channelId, when);
  const month = id.slice(-7);
  const plus = FieldValue.increment;
  tx.set(
    col(COLLECTIONS.partnerChatUsage).doc(id),
    {
      organizationId: ORG_ID,
      officeId,
      channelId,
      month,
      createdAt: `${month}-01T03:00:00.000Z`,
      updatedAt: new Date().toISOString(),
      ...(add.received ? { received: plus(add.received) } : {}),
      ...(add.sent ? { sent: plus(add.sent) } : {}),
      ...(add.billed ? { billed: { [add.billed]: plus(1) } } : {}),
      ...(add.wait ? { waits: { [add.wait]: plus(1) } } : add.unwait ? { waits: { [add.unwait]: plus(-1) } } : {}),
    },
    { merge: true },
  );
}

// ---------------------------------------------------------------------------
// Achar e travar
// ---------------------------------------------------------------------------

/** A conversa como está, travada; null = não existe mais. */
export async function lockChat(tx: Transaction, id: string): Promise<Chat | null> {
  const snap = await txGetOwn(tx, chatRef(id));
  return snap && entityOf<Chat>(snap);
}

/** A conversa travada, se é do escritório e esta pessoa a vê. */
export async function holdChat(tx: Transaction, officeId: string, id: string, who: Pick<ChatWho, "responsible">): Promise<Chat> {
  const chat = await lockChat(tx, id);
  if (chat?.officeId !== officeId || !canSeeChat(chat, who.responsible)) throw new BusinessError(CHAT_NOT_FOUND);
  return chat;
}

/** A mensagem de uma conversa já travada. */
export async function lockMessage(tx: Transaction, chat: Pick<Chat, "id">, id: string): Promise<ChatMessage | null> {
  const snap = await txGetOwn(tx, messageRef(id));
  return snap?.get("chatId") === chat.id ? entityOf<ChatMessage>(snap) : null;
}

/** A mensagem mudou de conversa entre a leitura e a trava. */
const MOVED = Symbol("moved");

/**
 * Muda uma mensagem, com a conversa dela travada antes. Se ela trocou de conversa no meio do caminho (duas viraram uma),
 * começa de novo. null = a mensagem não existe mais.
 */
export async function withMessage<T>(id: string, run: (tx: Transaction, chat: Chat, message: ChatMessage) => Promise<T>): Promise<T | null> {
  for (let tries = 0; tries < 3; tries++) {
    const found = await getById<ChatMessage>(COLLECTIONS.partnerChatMessages, id);
    if (!found) return null;
    const done = await docdb.runTransaction(async (tx): Promise<T | null | typeof MOVED> => {
      const chat = await lockChat(tx, found.chatId);
      const snap = await txGetOwn(tx, messageRef(id));
      const message = snap && entityOf<ChatMessage>(snap);
      if (!message || (!chat && message.chatId === found.chatId)) return null;
      return chat && message.chatId === chat.id ? run(tx, chat, message) : MOVED;
    });
    if (done !== MOVED) return done;
  }
  throw new Error(`A mensagem ${id} não parou numa conversa`);
}

/** Uma mensagem pelo id dela no WhatsApp. */
export const byWamid = async (channelId: string, wamid: string): Promise<ChatMessage | null> => (await list<ChatMessage>(COLLECTIONS.partnerChatMessages, { where: [["channelId", "==", channelId], ["wamid", "==", wamid]], limit: 1 }))[0] ?? null;

export interface HeldContact {
  /** Como estava; null = este número nunca falou com o contato. */
  before: Chat | null;
  /** Já com o que o aviso ensinou de quem é. */
  chat: Chat;
  /** O aviso ensinou algo: outro telefone, outro código, ou que duas conversas eram de uma pessoa só. */
  learned: boolean;
  /** Arquivos do que sai junto, porque a pessoa está marcada como particular: apagar depois da transação. */
  orphans: string[];
  /** Grava a conversa com as mudanças. Depois de todas as leituras da transação. */
  save(patch?: Partial<Chat>): Chat;
}

const docsOf = (snap: QuerySnapshot): DocumentSnapshot[] => snap.docs;

/**
 * A conversa do contato neste número, travada. A trava vale também para quem ainda não tem conversa: duas mensagens juntas
 * de alguém novo abrem uma só. `was`: como ele era conhecido, quando o aviso é de que mudou de número.
 */
export async function holdContact(tx: Transaction, channel: Pick<ChatChannel, "id" | "officeId">, ref: ContactRef, at: string, was?: ContactRef): Promise<HeldContact> {
  const keys = [...new Set([...(was ? contactKeys(channel.id, was) : []), ...contactKeys(channel.id, ref)])];
  if (!keys.length) throw new Error("Contato sem telefone nem código");
  const homes = await tx.getAll(...keys.map((key) => chatRef(stableId(key))));
  const found = docsOf(await tx.get(orgQuery(COLLECTIONS.partnerChats, [["keys", "array-contains-any", keys]]))).map((d) => entityOf<Chat>(d));
  // O telefone passou para outra pessoa que já tem conversa pelo código: quem o usava antes fica sem ele.
  const strangers = !was && ref.userId && found.some((c) => c.userId === ref.userId) ? found.filter((c) => c.userId && c.userId !== ref.userId) : [];
  const same = found.filter((c) => !strangers.includes(c));
  const before = pickChat(same) ?? null;
  const others = same.filter((c) => c !== before);
  const moving = await Promise.all(others.flatMap((c) => [COLLECTIONS.partnerChatMessages, COLLECTIONS.partnerChatBatchItems].map((name) => tx.get(orgQuery(name, [["chatId", "==", c.id]])))));
  const joined = before && others.reduce(joinChats, before);
  // Trocou de número: o telefone e o código de antes não são mais desta pessoa. Se ela já escreveu do novo, vale o que essa
  // conversa sabe dela.
  const current = contactKeys(channel.id, ref);
  const newer = was && found.find((c) => c.keys.some((key) => current.includes(key)));
  const known = was ? { ...joined, phone: newer?.phone, userId: newer?.userId } : (joined ?? {});
  const fresh: Pick<Chat, "id" | "organizationId" | "officeId" | "channelId" | "createdAt" | "updatedAt" | "createdBy"> = {
    id: homes.find((home) => !home.exists)?.id ?? newId(COLLECTIONS.partnerChats),
    organizationId: ORG_ID,
    officeId: channel.officeId,
    channelId: channel.id,
    createdAt: at,
    updatedAt: at,
    createdBy: WHATSAPP_ACTOR,
  };
  const chat: Chat = { ...(joined ?? fresh), ...withContact(channel.id, known, ref) };
  const moved = moving.flatMap(docsOf);
  return {
    before,
    chat,
    learned: others.length > 0 || strangers.length > 0 || before?.keys.join() !== chat.keys.join(),
    orphans: chat.personal ? moved.map((d) => d.get("file.id")).filter((id): id is string => typeof id === "string") : [],
    save(patch = {}) {
      const next: Chat = { ...chat, ...patch };
      for (const s of strangers) writeChat(tx, { ...s, phone: undefined, keys: contactKeys(channel.id, { userId: s.userId }) }, at);
      // De quem é particular, nada fica; o registro do envio em lote é do escritório.
      const gone = (d: DocumentSnapshot) => next.personal && d.ref.collectionName === COLLECTIONS.partnerChatMessages;
      for (const d of moved.filter(gone)) tx.delete(d.ref);
      for (const d of moved.filter((d) => !gone(d))) tx.set(d.ref, { ...d.data()!, chatId: next.id });
      for (const c of others) tx.delete(chatRef(c.id));
      writeChat(tx, next, at);
      return next;
    },
  };
}

// ---------------------------------------------------------------------------
// De que cliente e de quem cuida
// ---------------------------------------------------------------------------

export interface OfficeBook {
  clients: ReadonlyMap<string, Pick<OfficeClient, "id" | "phone" | "owners">>;
  book: PhoneBook;
  /** Pessoas do escritório que atendem: quem só consulta não cuida de conversa. */
  active: ReadonlySet<string>;
}

const membersQuery = (officeId: string) => orgQuery(COLLECTIONS.partnerMemberships, [["officeId", "==", officeId], ["status", "==", "ativo"]]).select("partnerUserId", "role");
const attendantsOf = (snap: QuerySnapshot): string[] => snap.docs.filter((d) => d.get("role") !== "consulta").map((d) => String(d.get("partnerUserId")));

/** Quem atende no escritório: id e nome. */
export async function officeAttendants(officeId: string, tx?: Transaction): Promise<Map<string, string>> {
  const ids = attendantsOf(await (tx ? tx.getUnlocked(membersQuery(officeId)) : membersQuery(officeId).get()));
  const refs = ids.map((id) => col(COLLECTIONS.partnerUsers).doc(id));
  if (!refs.length) return new Map();
  const users = tx ? await tx.getAllUnlocked(...refs) : await Promise.all(refs.map((ref) => ref.get()));
  return new Map(users.filter((u) => u.exists).map((u) => [u.id, String(u.get("name"))]));
}

/** Quem responde pelo escritório: conversa reservada é só dele. */
export const officeResponsibles = async (officeId: string): Promise<ReadonlySet<string>> => new Set((await membersQuery(officeId).get()).docs.filter((d) => d.get("role") === "responsavel").map((d) => String(d.get("partnerUserId"))));

/** Telefones e donos dos clientes do escritório, com só os campos que isso pede. Dentro de uma transação, por ela. */
export async function officeBook(officeId: string, tx?: Transaction): Promise<OfficeBook> {
  const read = (query: Query) => (tx ? tx.getUnlocked(query) : query.get());
  const [clients, people, members] = await Promise.all([
    read(orgQuery(COLLECTIONS.partnerOfficeClients, [["officeId", "==", officeId]]).select("phone", "owners")),
    read(orgQuery(COLLECTIONS.partnerAppPeople, [["officeId", "==", officeId], ["status", "==", "ativo"]]).select("phone", "clientIds")),
    read(membersQuery(officeId)),
  ]);
  const rows = clients.docs.map((d) => entityOf<Pick<OfficeClient, "id" | "phone" | "owners">>(d));
  return {
    clients: new Map(rows.map((c) => [c.id, c])),
    book: phoneBook(
      rows,
      people.docs.map((d) => entityOf<Pick<AppPerson, "phone" | "clientIds">>(d)),
    ),
    active: new Set(attendantsOf(members)),
  };
}

const attends = async (tx: Transaction, officeId: string, id: string): Promise<boolean> => {
  const [snap] = await tx.getAllUnlocked(col(COLLECTIONS.partnerMemberships).doc(membershipId(officeId, id)));
  return snap.exists && snap.get("status") === "ativo" && snap.get("role") !== "consulta";
};

/** Quem cuida da conversa, se ainda atende no escritório; senão, quem cuida desses clientes no TaskInter. */
export async function keeperOf(tx: Transaction, chat: Chat, department?: OfficeDepartment): Promise<string | undefined> {
  // Reservada é só do responsável: não vai para as mãos de quem não a vê.
  if (chat.reserved) return chat.assigneeId;
  // Quem escolheu o departamento no menu quer falar com ele, e não com quem o atendeu da última vez.
  if (!department && chat.assigneeId && (await attends(tx, chat.officeId, chat.assigneeId))) return chat.assigneeId;
  const { clients, book, active } = await officeBook(chat.officeId, tx);
  return ownerOf(clientsOf(chat, book), department ?? chat.department, clients, active);
}
