import "server-only";
/**
 * Identificação única do contato (Central de Atendimento): telefone ou e-mail → cliente/contato, lead ou desconhecido.
 *
 * Substitui as três comparações parecidas que existiam (phoneKey do Marketing, samePhone do Suporte e
 * findMatchingClient) para as mensagens que chegam: a mesma regra de telefone (src/domain/phone.ts) vale para
 * contato, cliente e lead, e o lead passa a ser reconhecido. Cliente vence lead; contato vence o telefone geral do
 * cliente; cliente cancelado só entra se não houver outro. Número de mais de um cliente (ex.: o contador de vários)
 * não vincula sozinho: a conversa chega sem cliente e o atendente escolhe em «Quem é?».
 */
import { getById, list } from "@/server/db";
import { COLLECTIONS, type Client, type Contact, type Conversation, type ConversationChannel, type ConversationIdentity, type Lead } from "@/domain/types";
import { contactKeyOf, emailIdentity, samePhoneNumber } from "@/domain/phone";
import { CHANNEL_INFO, isPhoneOrEmail } from "@/domain/channels";

export interface ResolvedIdentity {
  identity: ConversationIdentity;
  clientId?: string;
  contactId?: string;
  leadId?: string;
  /** Nome para exibir (contato, cliente ou lead). */
  name?: string;
  /** Dono natural do contato (responsável pelo lead). */
  ownerId?: string;
  /** Número de mais de um cliente: quantos são (identity fica "desconhecido" até o atendente escolher). */
  sharedClientCount?: number;
}

export interface IdentityCandidate {
  kind: "contato" | "cliente" | "lead";
  id: string;
  clientId?: string;
  name: string;
  /** Empresa (contato/cliente) ou empresa informada pelo lead. */
  company?: string;
  /** Por que apareceu ("mesmo telefone", "mesmo e-mail", "nome parecido"). */
  reason: string;
  /** O telefone cadastrado não está no formato com 9 dígitos (dá para corrigir ao vincular). */
  phoneWithoutNine?: boolean;
}

interface Directory {
  contacts: Contact[];
  clients: Client[];
  leads: Lead[];
}

async function loadDirectory(): Promise<Directory> {
  const [contacts, clients, leads] = await Promise.all([list<Contact>(COLLECTIONS.contacts), list<Client>(COLLECTIONS.clients), list<Lead>(COLLECTIONS.leads)]);
  return { contacts, clients, leads };
}

function matches(channel: ConversationChannel, address: string, values: (string | undefined)[]): boolean {
  // Instagram, Messenger, Telegram e chat: o endereço é um id do provedor, nunca comparado com telefone ou e-mail.
  if (CHANNEL_INFO[channel].addressKind === "id") return false;
  if (channel === "email") {
    const e = emailIdentity(address);
    return Boolean(e) && values.some((v) => emailIdentity(v) === e);
  }
  return values.some((v) => samePhoneNumber(v, address));
}

/** Puro sobre o diretório (testável). */
export function resolveIdentityIn(dir: Directory, channel: ConversationChannel, address: string): ResolvedIdentity {
  const clientById = new Map(dir.clients.map((c) => [c.id, c]));
  const contacts = dir.contacts.filter((c) => clientById.has(c.clientId) && matches(channel, address, channel === "email" ? [c.email] : [c.whatsapp, c.phone]));
  const clients = dir.clients.filter((c) => matches(channel, address, channel === "email" ? [c.email] : [c.whatsapp, c.whatsapp2, c.phone]));
  // Clientes com este número (num contato ou no próprio cadastro); cancelado só conta se não houver outro.
  const owners = Array.from(new Set([...contacts.map((c) => c.clientId), ...clients.map((c) => c.id)]));
  const active = owners.filter((id) => clientById.get(id)?.status !== "cancelado");
  const candidates = active.length > 0 ? active : owners;
  // Número de mais de um cliente: escolher um deles seria chute — a conversa chega sem cliente e o atendente escolhe.
  if (candidates.length > 1) return { identity: "desconhecido", sharedClientCount: candidates.length };
  const clientId = candidates[0];
  if (clientId) {
    const contact = contacts.filter((c) => c.clientId === clientId).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))[0];
    if (contact) return { identity: "cliente", clientId, contactId: contact.id, name: contact.name };
    return { identity: "cliente", clientId, name: clientById.get(clientId)?.tradeName };
  }

  const leads = dir.leads
    .filter((l) => l.status !== "desqualificado" && !l.duplicateOfId && matches(channel, address, [channel === "email" ? l.email : l.phone]))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const lead = leads[0];
  if (lead) {
    // Lead convertido em cliente: a conversa é do cliente.
    if (lead.clientId && clientById.has(lead.clientId)) return { identity: "cliente", clientId: lead.clientId, leadId: lead.id, name: lead.name, ownerId: lead.ownerId };
    return { identity: "lead", leadId: lead.id, name: lead.name, ownerId: lead.ownerId };
  }
  return { identity: "desconhecido" };
}

/** E-mail e telefone que a pessoa informou (formulário do chat do site). */
export interface IdentityHints {
  email?: string;
  phone?: string;
}

/**
 * Endereço que não é telefone nem e-mail (Instagram, Messenger, Telegram, chat e WhatsApp de quem não mostra o número): a
 * pessoa é reconhecida pelo que ficou na última conversa dela (o operador identificou quem era) ou, no chat, pelo
 * e-mail/telefone que ela informou.
 */
export async function resolveIdentity(channel: ConversationChannel, address: string, hints?: IdentityHints): Promise<ResolvedIdentity> {
  if (isPhoneOrEmail(channel, address)) return resolveIdentityIn(await loadDirectory(), channel, address);
  const remembered = await rememberedIdentity(channel, address);
  if (remembered) return remembered;
  if (hints?.email || hints?.phone) {
    const dir = await loadDirectory();
    if (hints.email) {
      const r = resolveIdentityIn(dir, "email", hints.email);
      if (r.identity !== "desconhecido") return r;
    }
    if (hints.phone) {
      const r = resolveIdentityIn(dir, "whatsapp", hints.phone);
      if (r.identity !== "desconhecido") return r;
    }
  }
  return { identity: "desconhecido" };
}

/**
 * De quem é a última conversa do mesmo id. Deixada sem identificar, continua sem; com um contato que saiu do cadastro,
 * também: a pessoa pode não ser mais do cliente. Contato que mudou de empresa e lead que virou cliente vêm com o de hoje.
 */
async function rememberedIdentity(channel: ConversationChannel, address: string): Promise<ResolvedIdentity | null> {
  const key = contactKeyOf(channel, address);
  if (!key) return null;
  const [last] = (await list<Conversation>(COLLECTIONS.conversations, { where: [["channel", "==", channel], ["contactKey", "==", key]] })).sort((a, b) => (a.openedAt < b.openedAt ? 1 : -1));
  if (!last) return null;
  const [contact, lead] = await Promise.all([
    last.contactId ? getById<Contact>(COLLECTIONS.contacts, last.contactId) : null,
    last.leadId ? getById<Lead>(COLLECTIONS.leads, last.leadId) : null,
  ]);
  if (last.contactId && !contact) return null;
  const clientId = contact?.clientId ?? last.clientId ?? lead?.clientId;
  const client = clientId ? await getById<Client>(COLLECTIONS.clients, clientId) : null;
  if (client) return { identity: "cliente", clientId: client.id, contactId: contact?.id, leadId: lead?.id, name: contact?.name ?? client.tradeName, ownerId: lead?.ownerId };
  if (lead) return { identity: "lead", leadId: lead.id, name: lead.name, ownerId: lead.ownerId };
  return null;
}

function nameKey(value: string | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .trim();
}

/** Primeiro nome com 3+ letras em comum ("João AP" ~ "João Lima"). */
function similarName(a: string | undefined, b: string | undefined): boolean {
  const fa = nameKey(a).split(/\s+/)[0];
  const fb = nameKey(b).split(/\s+/)[0];
  return Boolean(fa && fb && fa.length >= 3 && fa === fb);
}

function withoutNine(value: string | undefined): boolean {
  const d = (value ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  return d.length === 10 && /^[6-9]/.test(d.slice(2));
}

/** Sugestões por nome parecido: completam a lista até este total. */
const SUGGESTIONS = 6;

/**
 * Sugestões para «Quem é este número?»: mesmo telefone/e-mail (inclusive sem o 9) e nome parecido com o do perfil.
 * Puro sobre o diretório.
 */
export function identityCandidatesIn(dir: Directory, channel: ConversationChannel, address: string, displayName?: string): IdentityCandidate[] {
  const clientById = new Map(dir.clients.map((c) => [c.id, c]));
  const sameReason = channel === "email" ? "mesmo e-mail" : "mesmo telefone";
  const exact: IdentityCandidate[] = [];
  const similar: IdentityCandidate[] = [];
  for (const c of dir.contacts) {
    const values = channel === "email" ? [c.email] : [c.whatsapp, c.phone];
    const same = matches(channel, address, values);
    if (!same && !similarName(c.name, displayName)) continue;
    const client = clientById.get(c.clientId);
    if (!client) continue;
    (same ? exact : similar).push({
      kind: "contato",
      id: c.id,
      clientId: c.clientId,
      name: c.name,
      company: client.tradeName,
      reason: same ? sameReason : "nome parecido",
      phoneWithoutNine: same && channel === "whatsapp" ? values.some((v) => samePhoneNumber(v, address) && withoutNine(v)) : undefined,
    });
  }
  // Cliente cujo contato já apareceu pelo mesmo número não se repete: escolher o contato já vincula o cliente.
  const viaContact = new Set(exact.map((x) => x.clientId));
  for (const c of dir.clients) {
    if (viaContact.has(c.id) || !matches(channel, address, channel === "email" ? [c.email] : [c.whatsapp, c.phone])) continue;
    exact.push({ kind: "cliente", id: c.id, clientId: c.id, name: c.tradeName, reason: sameReason });
  }
  for (const l of dir.leads) {
    if (l.status === "desqualificado" || l.duplicateOfId) continue;
    const same = matches(channel, address, [channel === "email" ? l.email : l.phone]);
    if (!same && !similarName(l.name, displayName)) continue;
    (same ? exact : similar).push({ kind: "lead", id: l.id, clientId: l.clientId, name: l.name, company: l.company, reason: same ? sameReason : "nome parecido" });
  }
  // Mesmo número: todos, em ordem de empresa e leads por último (o número pode ser de muitos clientes, ex.: o contador
  // de vários); nome parecido só completa até SUGGESTIONS.
  const label = (x: IdentityCandidate) => x.company ?? x.name;
  exact.sort((a, b) => Number(a.kind === "lead") - Number(b.kind === "lead") || label(a).localeCompare(label(b), "pt-BR"));
  return [...exact, ...similar.slice(0, Math.max(0, SUGGESTIONS - exact.length))];
}

export async function identityCandidates(channel: ConversationChannel, address: string, displayName?: string): Promise<IdentityCandidate[]> {
  return identityCandidatesIn(await loadDirectory(), channel, address, displayName);
}
