import "server-only";
/**
 * Portal do Contador — ConnectInter (seção 8.9): ligar, desligar e acompanhar os números do escritório. O responsável
 * autoriza na página da Meta, e a chave da conta fica cifrada aqui até ele desligar. Um número ligado é de um escritório só.
 */
import { randomInt } from "node:crypto";
import { COLLECTIONS } from "@/domain/types";
import { CHANNEL_LABEL_MAX, CHAT_NUMBERS_DEFAULT, channelId, channelLabel, phoneKey, type ChatChannel, type ChatUsage, type SyncState } from "@/domain/partners/office-chat";
import type { ChatEvent } from "@/domain/partners/office-chat-webhook";
import type { PartnerOffice } from "@/domain/partners/types";
import { dateKey } from "@/lib/format";
import { BusinessError } from "../../auth/error-classes";
import { ORG_ID, getById, list, newId, orgQuery, stripUndefined } from "../../db";
import { FieldValue, docdb, type Transaction } from "../../docdb";
import { emitEvent } from "../../events";
import { chatApp } from "../../integrations/chat-app";
import {
  accountNumbers,
  accountOf,
  exchangeCode,
  numberHealth,
  readGrant,
  registerNumber,
  requestSync,
  subscribeAccount,
  unsubscribeAccount,
  type FoundNumber,
} from "../../integrations/meta-connect";
import { seal, unseal } from "../../integrations/vault";
import { noticeOffice } from "../notices";
import type { PartnerActor } from "../service";
import { channelRef, entityOf } from "./store";

export const CHANNEL_NOT_FOUND = "Número não encontrado. Recarregue a página.";
export const NOT_CONFIGURED = "O ConnectInter ainda não foi configurado. Fale com a Intercert.";
const SETTINGS = "/portal-contador/conversas/ajustes";
/** Contas que o responsável pode ter marcado na página da Meta. */
const MAX_ACCOUNTS = 10;

export async function auditChat(officeId: string, actor: PartnerActor, title: string, payload: Record<string, unknown>): Promise<void> {
  await emitEvent({ type: "partner.chat_changed", actor: { id: actor.id, name: actor.name }, entity: { type: "partner_office", id: officeId }, title, payload: { officeId, actorKind: actor.kind, ...payload } });
}

export const officeChannels = (officeId: string): Promise<ChatChannel[]> => list<ChatChannel>(COLLECTIONS.partnerChatChannels, { where: [["officeId", "==", officeId]] });
export async function ownChannel(officeId: string, id: string): Promise<ChatChannel> {
  const channel = await getById<ChatChannel>(COLLECTIONS.partnerChatChannels, id);
  if (channel?.officeId !== officeId) throw new BusinessError(CHANNEL_NOT_FOUND);
  return channel;
}

/** O número, se dá para mandar por ele. */
export async function readyChannel(officeId: string, id: string): Promise<ChatChannel> {
  const channel = await ownChannel(officeId, id);
  if (channel.status !== "ativo") throw new BusinessError("Este número não está ligado. O responsável pode ligar de novo em Ajustes.");
  return channel;
}

/** Os números do escritório e as quantidades do mês, para a Administração. Nunca contato nem texto. */
export async function chatUsage(office: Pick<PartnerOffice, "id" | "chatNumbers">, now: Date = new Date()): Promise<{ limit: number; on: number; down: number; received: number; sent: number }> {
  const [channels, usage] = await Promise.all([
    officeChannels(office.id),
    list<ChatUsage>(COLLECTIONS.partnerChatUsage, { where: [["officeId", "==", office.id], ["month", "==", dateKey(now).slice(0, 7)]] }),
  ]);
  const count = (status: ChatChannel["status"]) => channels.filter((c) => c.status === status).length;
  const total = (key: "received" | "sent") => usage.reduce((sum, u) => sum + (u[key] ?? 0), 0);
  return { limit: office.chatNumbers ?? CHAT_NUMBERS_DEFAULT, on: count("ativo"), down: count("caiu"), received: total("received"), sent: total("sent") };
}

const writeChannel = (tx: Transaction, { id, ...data }: ChatChannel, at: string) => tx.set(channelRef(id), stripUndefined({ ...data, pulse: newId(COLLECTIONS.partnerChatChannels), updatedAt: at }));
async function lockChannel(tx: Transaction, id: string): Promise<ChatChannel | null> {
  const snap = await tx.get(channelRef(id));
  return snap.exists ? entityOf<ChatChannel>(snap) : null;
}

// ---------------------------------------------------------------------------
// Ligar
// ---------------------------------------------------------------------------

/** O que a página da Meta devolve. */
export interface Authorization {
  /** Vale uma vez, por poucos minutos. */
  code: string;
  /** O endereço de volta, igual ao da ida: a Meta confere. */
  redirectUri: string;
}

/** Os números que a autorização alcança, guardados e ainda desligados. Os que já estavam ligados ganham a chave nova. */
export async function findNumbers(officeId: string, { code, redirectUri }: Authorization, actor: PartnerActor, now: Date = new Date()): Promise<ChatChannel[]> {
  const app = chatApp();
  if (!app) throw new BusinessError(NOT_CONFIGURED);
  const key = await exchangeCode(app, code, redirectUri);
  if (!key.ok) throw new BusinessError(key.error);
  const grant = await readGrant(app, key.token);
  if (!grant.ok) throw new BusinessError(grant.error);
  const { accounts, expiresAt } = grant;
  if (expiresAt) console.warn(`[connectinter] a chave de um escritório vence em ${expiresAt}: a configuração do Login do Facebook para Empresas deveria emitir chaves sem validade`);
  const read = await Promise.all(accounts.slice(0, MAX_ACCOUNTS).map((account) => accountNumbers(key.token, account)));
  const found = read.flatMap((r) => (r.ok ? r.numbers : []));
  if (!found.length) {
    const refused = read.find((r) => !r.ok);
    throw new BusinessError(refused && !refused.ok ? refused.error : "A Meta não informou nenhum número de WhatsApp. Clique em Ligar um número e, na página dela, vá até o fim.");
  }
  return saveFound(officeId, found, { tokenSealed: seal(key.token), accessUntil: expiresAt }, actor, now.toISOString());
}

const saveFound = (officeId: string, found: readonly FoundNumber[], key: Pick<ChatChannel, "tokenSealed" | "accessUntil">, actor: PartnerActor, at: string): Promise<ChatChannel[]> =>
  docdb.runTransaction(async (tx) => {
    const snaps = await tx.getAll(...found.map((n) => channelRef(channelId(officeId, n.id))));
    const channels = found.map((n, i): ChatChannel => {
      const fresh = { id: channelId(officeId, n.id), organizationId: ORG_ID, officeId, numberId: n.id, status: "desligado" as const, statusAt: at, createdAt: at, updatedAt: at, createdBy: actor.id };
      const before = snaps[i].exists ? entityOf<ChatChannel>(snaps[i]) : fresh;
      // Autorizado de novo, o que estava parado pode pedir outra vez os contatos e as conversas do celular.
      const again = before.status === "ativo" ? {} : { contactSync: undefined, historySync: undefined, historyProgress: undefined };
      return { ...before, ...again, ...key, wabaId: n.wabaId, phone: n.phone, name: n.name, onApp: n.onApp || undefined, needsPin: undefined };
    });
    for (const c of channels) writeChannel(tx, c, at);
    return channels;
  });

/** Vaga no escritório e número livre, com a trava dos dois: dois cliques ao mesmo tempo não passam do limite. */
async function holdSlot(tx: Transaction, office: Pick<PartnerOffice, "id" | "chatNumbers">, channel: Pick<ChatChannel, "id" | "numberId">): Promise<ChatChannel> {
  const [snap] = await tx.getAll(channelRef(channel.id), channelRef(`numero ${channel.numberId}`), channelRef(`escritorio ${office.id}`));
  if (!snap.exists) throw new BusinessError(CHANNEL_NOT_FOUND);
  const live = async (field: "numberId" | "officeId", value: string) => (await tx.getUnlocked(orgQuery(COLLECTIONS.partnerChatChannels, [[field, "==", value], ["status", "!=", "desligado"]]).select("officeId"))).docs.filter((d) => d.id !== channel.id);
  if ((await live("numberId", channel.numberId)).length) throw new BusinessError("Este número está ligado em outro escritório. Ele precisa ser desligado lá antes.");
  const limit = office.chatNumbers ?? CHAT_NUMBERS_DEFAULT;
  if ((await live("officeId", office.id)).length >= limit) {
    const full = limit === 1 ? "O escritório pode ligar um número, e já tem um ligado." : `O escritório pode ligar ${limit} números, e os ${limit} já estão ligados.`;
    throw new BusinessError(`${full} Desligue um deles ou peça mais números à Intercert.`);
  }
  return entityOf<ChatChannel>(snap);
}

export interface TurnOnOptions {
  /** Trazer as conversas dos últimos seis meses, além dos contatos. Só de número que está no celular. */
  history: boolean;
  /** Código da confirmação em duas etapas, quando o número já tinha um. */
  pin?: string;
}
/**
 * codigo: o número já tem confirmação em duas etapas, e só o escritório sabe o código · autorizar: a chave não vale mais,
 * e o responsável precisa passar pela página da Meta outra vez.
 */
export type TurnOnResult = { state: "ligado" } | { state: "codigo" | "autorizar"; message: string };

const EXPIRED: TurnOnResult = { state: "autorizar", message: "O acesso a este número não vale mais. Autorize de novo na Meta." };
/** O que a Meta recusou ao ligar: o que se resolve autorizando de novo não é erro, é o próximo passo. */
function notYet(refusal: { error: string; lost: boolean }): TurnOnResult {
  if (refusal.lost) return EXPIRED;
  throw new BusinessError(refusal.error);
}

const newPin = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

/** Liga um número já achado. Pode ser repetido até dar certo, sem passar pela página da Meta outra vez. */
export async function turnOn(officeId: string, id: string, options: TurnOnOptions, actor: PartnerActor, now: Date = new Date()): Promise<TurnOnResult> {
  const [office, channel] = await Promise.all([getById<PartnerOffice>(COLLECTIONS.partnerOffices, officeId), ownChannel(officeId, id)]);
  if (!office) throw new BusinessError(CHANNEL_NOT_FOUND);
  if (channel.status === "ativo") return { state: "ligado" };
  await docdb.runTransaction((tx) => holdSlot(tx, office, channel));
  const token = unseal(channel.tokenSealed);
  if (!token) return EXPIRED;

  const account = await accountNumbers(token, channel.wabaId);
  if (!account.ok) return notYet(account);
  const number = account.numbers.find((n) => n.id === channel.numberId);
  if (!number) return { state: "autorizar", message: "Este número saiu da conta autorizada. Autorize de novo na Meta, na conta em que ele está." };
  const subscribed = await subscribeAccount(token, channel.wabaId);
  if (!subscribed.ok) return notYet(subscribed);

  let pin: string | undefined;
  if (!number.registered) {
    pin = options.pin ?? unseal(channel.pinSealed) ?? newPin();
    // Guardado antes de pedir: se a resposta se perder, não se perde o código que a Meta passou a exigir.
    if (!options.pin) await channelRef(id).update({ pinSealed: seal(pin) });
    const registered = await registerNumber(token, channel.numberId, pin);
    if (!registered.ok && "wrongPin" in registered) {
      await channelRef(id).update({ needsPin: true, pinSealed: FieldValue.delete() });
      return { state: "codigo", message: options.pin ? registered.error : "Este número já tem a confirmação em duas etapas. Digite o código de seis números que você criou." };
    }
    if (!registered.ok) return notYet(registered);
  }

  const at = now.toISOString();
  // A Meta atende cada pedido uma vez por autorização: o número que caiu e voltou não perde o que já veio.
  const asks = (was: SyncState | undefined) => number.onApp && (!was || was === "falhou");
  const contacts = asks(channel.contactSync);
  const history = options.history && asks(channel.historySync);
  const first = await docdb.runTransaction(async (tx) => {
    const current = await holdSlot(tx, office, channel);
    // Outro clique ligou enquanto a Meta respondia a este: o que veio dela já está pedido.
    if (current.status === "ativo") return false;
    writeChannel(
      tx,
      {
        ...current,
        status: "ativo",
        statusAt: at,
        statusReason: undefined,
        needsPin: undefined,
        ...(pin ? { pinSealed: seal(pin) } : {}),
        onApp: number.onApp || undefined,
        ...(contacts ? { contactSync: "pedida" as const } : {}),
        ...(history ? { historySync: "pedida" as const, historyProgress: undefined } : {}),
        connectedAt: at,
        connectedByName: actor.name,
        // Caiu e voltou: o que chegou ao celular enquanto isso ainda é para responder, e não histórico.
        since: current.status === "caiu" ? (current.since ?? current.connectedAt ?? at) : at,
      },
      at,
    );
    return true;
  });
  if (!first) return { state: "ligado" };
  if (contacts) await askSync(id, token, channel.numberId, "contactSync");
  if (history) await askSync(id, token, channel.numberId, "historySync");
  await checkChannel(id, now);
  await auditChat(officeId, actor, "Escritório ligou um número no ConnectInter", { action: "ligar", onApp: number.onApp });
  return { state: "ligado" };
}

/** Pede à Meta o que está no celular. Os avisos começam a chegar logo em seguida: só se grava o que não deu certo, e se nada veio. */
async function askSync(id: string, token: string, numberId: string, field: "contactSync" | "historySync"): Promise<void> {
  if (await requestSync(token, numberId, field === "contactSync" ? "smb_app_state_sync" : "history")) return;
  await docdb.runTransaction(async (tx) => {
    const channel = await lockChannel(tx, id);
    if (channel?.[field] === "pedida") writeChannel(tx, { ...channel, [field]: "falhou" }, new Date().toISOString());
  });
}

// ---------------------------------------------------------------------------
// Desligar
// ---------------------------------------------------------------------------

/**
 * Desliga o número e esquece a chave da conta. As conversas ficam. O que só foi achado na conta sai da lista. `pin`: o
 * número que foi registrado por aqui leva o código que a Meta pede para usá-lo em outro lugar.
 */
export async function turnOff(officeId: string, id: string, actor: PartnerActor, now: Date = new Date()): Promise<{ pin?: string }> {
  const at = now.toISOString();
  const done = await docdb.runTransaction(async (tx) => {
    const channel = await lockChannel(tx, id);
    if (channel?.officeId !== officeId) throw new BusinessError(CHANNEL_NOT_FOUND);
    if (channel.status === "desligado" && !channel.tokenSealed) return null;
    const account = (await tx.getUnlocked(orgQuery(COLLECTIONS.partnerChatChannels, [["wabaId", "==", channel.wabaId]]))).docs.map((d) => entityOf<ChatChannel>(d)).filter((c) => c.id !== id);
    const last = !account.some((c) => c.status !== "desligado");
    const off = (c: ChatChannel): ChatChannel => ({ ...c, tokenSealed: undefined, accessUntil: undefined, pinSealed: undefined, needsPin: undefined });
    writeChannel(tx, { ...off(channel), status: "desligado", statusAt: at, statusReason: undefined, health: undefined, checkedAt: undefined, contactSync: undefined, historySync: undefined, historyProgress: undefined }, at);
    // Era o último ligado da conta: a chave guardada nos que só foram achados também sai.
    if (last && channel.status !== "desligado") for (const c of account) if (c.officeId === officeId && c.tokenSealed) writeChannel(tx, off(c), at);
    return { channel, last };
  });
  if (!done) return {};
  const token = unseal(done.channel.tokenSealed);
  if (token && done.last) await unsubscribeAccount(token, done.channel.wabaId);
  if (done.channel.status === "desligado") return {};
  await auditChat(officeId, actor, "Escritório desligou um número no ConnectInter", { action: "desligar" });
  return { pin: unseal(done.channel.pinSealed) ?? undefined };
}

export async function labelChannel(officeId: string, id: string, label: string): Promise<void> {
  const clean = label.replace(/\s+/g, " ").trim();
  if (clean.length > CHANNEL_LABEL_MAX) throw new BusinessError(`O nome pode ter até ${CHANNEL_LABEL_MAX} letras.`);
  await docdb.runTransaction(async (tx) => {
    const channel = await lockChannel(tx, id);
    if (channel?.officeId !== officeId) throw new BusinessError(CHANNEL_NOT_FOUND);
    writeChannel(tx, { ...channel, label: clean || undefined }, new Date().toISOString());
  });
}

// ---------------------------------------------------------------------------
// Como está
// ---------------------------------------------------------------------------

/** Pergunta à Meta como está o número. O que tinha caído volta sozinho, se a Meta diz que ele já pode mandar. */
export async function checkChannel(id: string, now: Date = new Date()): Promise<void> {
  const channel = await getById<ChatChannel>(COLLECTIONS.partnerChatChannels, id);
  if (!channel || channel.status === "desligado") return;
  await channelRef(id).update({ checkedAt: now.toISOString() });
  const check = await numberHealth(accountOf(channel), now);
  if (!check.ok) {
    if (check.lost) await dropChannel(id, check.error, now);
    return;
  }
  const at = now.toISOString();
  await docdb.runTransaction(async (tx) => {
    const current = await lockChannel(tx, id);
    if (!current || current.status === "desligado") return;
    const returned = current.status === "caiu" && check.health.sends !== "nao" ? { status: "ativo" as const, statusAt: at, statusReason: undefined } : {};
    writeChannel(tx, { ...current, ...returned, health: check.health, name: check.name ?? current.name, phone: check.phone ?? current.phone, onApp: check.onApp || undefined }, at);
  });
}

/**
 * O número parou: a equipe fica sabendo na hora, no sino e no e-mail do escritório. Repetir não avisa duas vezes, e avisa se
 * da outra vez não deu tempo.
 */
export async function dropChannel(id: string, why: string, now: Date = new Date()): Promise<void> {
  const at = now.toISOString();
  const channel = await docdb.runTransaction(async (tx) => {
    const current = await lockChannel(tx, id);
    if (!current || current.status === "desligado") return null;
    if (current.status === "caiu") return current;
    const dropped: ChatChannel = { ...current, status: "caiu", statusAt: at, statusReason: why };
    writeChannel(tx, dropped, at);
    return dropped;
  });
  if (!channel) return;
  const reason = channel.statusReason ?? why;
  const title = `O WhatsApp ${channelLabel(channel)} parou`;
  await noticeOffice({
    officeId: channel.officeId,
    kind: "whatsapp_caiu",
    title,
    body: reason,
    href: SETTINGS,
    entity: { type: "partner_chat_channel", id },
    eventKey: `chat_caiu_${id}_${channel.statusAt}`,
    email: { subject: `${title} no ConnectInter`, text: `${reason}\n\nEnquanto isso, as mensagens não chegam nem saem pelo portal. No celular, o WhatsApp continua funcionando. Para voltar, o responsável liga o número de novo em Ajustes.` },
  });
}

/**
 * Aviso da Meta sobre a conta. A conta pode ter mais de um número, e o aviso nem sempre diz de qual está falando; ele também
 * pode chegar atrasado, com o número já ligado de novo. Na dúvida, pergunta à Meta como está cada um.
 */
export async function accountChanged(e: Extract<ChatEvent, { type: "conta" }>, now: Date = new Date()): Promise<void> {
  // Outro aplicativo que o escritório usa na mesma conta: não é com a gente.
  if (e.appId && e.appId !== chatApp()?.appId) return;
  const channels = await list<ChatChannel>(COLLECTIONS.partnerChatChannels, { where: [["wabaId", "==", e.wabaId], ["status", "!=", "desligado"]] });
  const { phone } = e;
  const own = phone ? channels.filter((c) => phoneKey(c.phone) === phoneKey(phone)) : [];
  const about = own.length ? own : channels;
  for (const c of about) {
    const sure = e.state === "caiu" && (e.whole || about.length === 1) && e.at >= c.statusAt;
    await (sure ? dropChannel(c.id, e.reason ?? "A Meta desligou o número.", now) : checkChannel(c.id, now));
  }
}
