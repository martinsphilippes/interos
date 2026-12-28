/** Portal do Contador — Assistente de IA: o que cada pessoa vê (seção 8.7). A conversa particular de outra pessoa não existe para quem lê. */
import { COLLECTIONS } from "@/domain/types";
import { turnView, type AssistantChat, type AssistantQuota, type TurnView } from "@/domain/partners/office-assistant";
import { plain, type OfficeClient } from "@/domain/partners/office-clients";
import { PARTNER_MEMBERSHIP_STATUSES, type PartnerOffice } from "@/domain/partners/types";
import { assistantOn } from "../ai/office-assistant";
import { assistantUsage, turnsOf } from "../partners/assistant";
import { fieldsOwn, getOwn, listOfficePeople, type PortalScope } from "./scope";

const { partnerAiChats: CHATS, partnerOfficeClients: CLIENTS } = COLLECTIONS;
export const CHATS_PAGE_SIZE = 30;
/** As mais recentes: até tantas das próprias e tantas das compartilhadas. */
const MAX_CHATS = 1000;
const LISTED = ["ownerId", "ownerName", "title", "shared", "clientId", "lastAt"] as const;
type Listed = Pick<AssistantChat, "id" | (typeof LISTED)[number]>;

export interface ChatRow {
  id: string;
  title: string;
  /** Última pergunta. */
  lastAt: string;
  mine: boolean;
  shared: boolean;
  ownerName: string;
  /** Cliente de quem se fala. */
  clientName?: string;
}

export interface ChatDetail extends ChatRow {
  turns: TurnView[];
}

export interface AssistantHome {
  /** A IA está configurada neste ambiente. */
  on: boolean;
  /** Conversas da página, da mais nova para a mais antiga. */
  chats: ChatRow[];
  total: number;
  page: number;
  /** A do endereço. null = não existe mais, ou não é para esta pessoa. */
  chat?: ChatDetail | null;
  quota: AssistantQuota;
  /** Quanto cada pessoa usou no mês, de quem mais usou para quem menos: só para o responsável. */
  people?: { id: string; name: string; used: number }[];
  /** Clientes ativos, para dizer de quem se fala. */
  clients: { id: string; name: string; document: string }[];
}

export interface AssistantQuery {
  chatId?: string;
  q?: string;
  page: number;
}

/** A conversa inteira, da própria pessoa ou compartilhada com o escritório. */
async function openChat(scope: PortalScope, chatId: string): Promise<{ chat: AssistantChat; turns: Awaited<ReturnType<typeof turnsOf>> } | null> {
  const chat = await getOwn<AssistantChat>(CHATS, scope, chatId);
  if (!chat || (chat.ownerId !== scope.partnerUserId && !chat.shared)) return null;
  return { chat, turns: await turnsOf(chat) };
}

export async function getAssistant(scope: PortalScope, office: Pick<PartnerOffice, "id" | "assistantQuestions">, query: AssistantQuery, access: { usage: boolean }, now: Date = new Date()): Promise<AssistantHome> {
  const latest = (where: [string, "==", unknown]) => fieldsOwn<AssistantChat, (typeof LISTED)[number]>(CHATS, scope, [where], LISTED, { by: "lastAt", limit: MAX_CHATS });
  const [mine, shared, open, { usage, quota }, clients, team] = await Promise.all([
    latest(["ownerId", "==", scope.partnerUserId]),
    latest(["shared", "==", true]),
    query.chatId ? openChat(scope, query.chatId) : undefined,
    assistantUsage(office, now),
    scope.submodules.has("meus-clientes") ? fieldsOwn<OfficeClient, "tradeName" | "document" | "status">(CLIENTS, scope, [], ["tradeName", "document", "status"]) : [],
    // Quem já saiu também: o que usou no mês continua na conta.
    access.usage ? listOfficePeople(scope, PARTNER_MEMBERSHIP_STATUSES) : undefined,
  ]);
  const clientNames = new Map(clients.map((c) => [c.id, c.tradeName]));
  const rowOf = (c: Listed): ChatRow => ({ id: c.id, title: c.title, lastAt: c.lastAt, mine: c.ownerId === scope.partnerUserId, shared: c.shared, ownerName: c.ownerName, clientName: c.clientId ? clientNames.get(c.clientId) : undefined });

  const q = plain(query.q ?? "");
  const found = [...new Map([...mine, ...shared].map((c) => [c.id, rowOf(c)])).values()]
    .filter((c) => !q || [c.title, c.clientName, c.mine ? undefined : c.ownerName].some((text) => text && plain(text).includes(q)))
    .sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  const page = Math.min(Math.max(1, Math.trunc(query.page)), Math.max(1, Math.ceil(found.length / CHATS_PAGE_SIZE)));
  const names = new Map(team?.map(({ person }) => [person.id, person.name]));
  return {
    on: assistantOn(),
    chats: found.slice((page - 1) * CHATS_PAGE_SIZE, page * CHATS_PAGE_SIZE),
    total: found.length,
    page,
    chat: open && { ...rowOf(open.chat), turns: open.turns.map((t) => turnView(t, now)) },
    quota,
    people:
      team &&
      Object.entries(usage?.byPerson ?? {})
        .filter(([, used]) => used > 0)
        .map(([id, used]) => ({ id, name: names.get(id) ?? "Quem saiu do escritório", used }))
        .sort((a, b) => b.used - a.used || a.name.localeCompare(b.name, "pt-BR")),
    clients: clients
      .filter((c) => c.status === "ativo")
      .map((c) => ({ id: c.id, name: c.tradeName, document: c.document }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
  };
}
