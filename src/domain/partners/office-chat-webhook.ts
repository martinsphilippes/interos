/**
 * ConnectInter (seção 8.9): os avisos do WhatsApp traduzidos para o que o portal entende. Puro: sem banco e sem rede.
 *
 * O que não é reconhecido não some: vira uma linha na conversa dizendo o que chegou. Nada aqui lança: aviso com
 * formato estranho devolve lista vazia. Conversa de grupo fica de fora.
 */
import { digitsOnly } from "../phone";
import { clip } from "@/lib/text";
import { phoneKey, type ChatBilling, type ChatMessageKind, type ChatMessageState, type ChatSide, type ContactRef } from "./office-chat";

export interface ReadContent {
  kind: ChatMessageKind;
  text: string;
  file?: { mediaId: string; mime?: string; name?: string; voice?: true };
  /** Botão ou opção do menu que a pessoa tocou. */
  choice?: string;
}

export interface ReadMessage extends ReadContent {
  wamid: string;
  at: string;
  from: ChatSide;
  quote?: string;
  forwarded?: true;
  /** Só no histórico: até onde a mensagem do escritório chegou. */
  state?: ChatMessageState;
}

export type ChatEvent =
  | { type: "mensagem"; contact: ContactRef; message: ReadMessage; history?: true }
  | { type: "reacao"; contact: ContactRef; from: ChatSide; wamid: string; emoji: string | null; at: string }
  | { type: "editada"; contact: ContactRef; from: ChatSide; wamid: string; text: string; at: string }
  | { type: "apagada"; contact: ContactRef; from: ChatSide; wamid: string; at: string }
  /** `ref` é o id que o portal mandou junto; `wamid`, o que o WhatsApp deu. */
  | { type: "situacao"; contact: ContactRef; wamid: string; ref?: string; state: ChatMessageState; at: string; code?: number; detail?: string; billing?: ChatBilling }
  /** A mesma pessoa com outro telefone ou outro código. */
  | { type: "troca"; contact: ContactRef; to: ContactRef }
  | { type: "agenda"; entries: { contact: ContactRef; name?: string }[] }
  | { type: "historico"; progress?: number; threads: { contact: ContactRef; messages: ReadMessage[] }[] }
  | { type: "historico-recusado" }
  /** `conferir`: algo mudou na conta; a situação de verdade se pergunta à Meta. `whole`: a conta acabou, com todos os números. */
  | { type: "conta"; wabaId: string; state: "caiu" | "voltou" | "conferir"; at: string; reason?: string; appId?: string; phone?: string; whole?: true }
  | { type: "modelo"; wabaId: string; templateId: string; name?: string; language?: string; status?: string; category?: string; reason?: string };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x): x is Obj => Boolean(x) && typeof x === "object" && !Array.isArray(x)) : []);
const str = (v: unknown, max = 500): string => (typeof v === "string" ? clip(v, max).trim() : typeof v === "number" ? String(v) : "");
/** Só entra o campo que tem valor: `undefined` não vai para o banco. */
const given = <K extends string>(key: K, value: string): { [P in K]?: string } => (value ? ({ [key]: value } as { [P in K]?: string }) : {});

/** O WhatsApp aceita até 65.536 letras de quem escreve. */
const TEXT_MAX = 65_536;

/** Segundos desde 1970. O relógio do celular pode estar errado: nada chega "do futuro". */
function timeOf(v: unknown, receivedAt: string): string {
  const s = str(v);
  const ms = /^\d{9,11}$/.test(s) ? Number(s) * 1000 : NaN;
  return Number.isNaN(ms) || ms > Date.parse(receivedAt) ? receivedAt : new Date(ms).toISOString();
}

// ---------------------------------------------------------------------------
// Conteúdo
// ---------------------------------------------------------------------------

const MEDIA: Record<string, ChatMessageKind> = { image: "imagem", audio: "audio", video: "video", document: "documento", sticker: "figurinha" };
const ON_PHONE = "Mensagem que só abre no celular.";

/** O que a mensagem diz. null = não é mensagem para mostrar. */
export function readContent(m: Obj): ReadContent | null {
  const type = str(m.type);
  const body = obj(m[type]);
  const kind = MEDIA[type];
  if (kind) {
    const mediaId = str(body.id);
    if (!mediaId) return { kind: "outro", text: ON_PHONE };
    return { kind, text: str(body.caption, TEXT_MAX), file: { mediaId, ...given("mime", str(body.mime_type)), ...given("name", str(body.filename, 240)), ...(body.voice === true ? { voice: true as const } : {}) } };
  }
  switch (type) {
    case "text":
      return str(body.body, TEXT_MAX) ? { kind: "texto", text: str(body.body, TEXT_MAX) } : null;
    case "button":
      return { kind: "texto", text: str(body.text, TEXT_MAX) || ON_PHONE, ...given("choice", str(body.payload)) };
    case "interactive": {
      const reply = obj(body.button_reply ?? body.list_reply);
      return str(reply.title) ? { kind: "texto", text: str(reply.title), ...given("choice", str(reply.id)) } : { kind: "outro", text: ON_PHONE };
    }
    case "location": {
      const place = [str(body.name), str(body.address)].filter(Boolean).join(", ");
      const where = `https://maps.google.com/?q=${Number(body.latitude)},${Number(body.longitude)}`;
      return Number.isFinite(Number(body.latitude)) && Number.isFinite(Number(body.longitude)) ? { kind: "outro", text: `Localização${place ? `: ${place}` : ""}\n${where}` } : { kind: "outro", text: ON_PHONE };
    }
    case "contacts": {
      const people = list(m.contacts).map((c) => [str(obj(c.name).formatted_name), ...list(c.phones).map((p) => str(p.phone) || str(p.wa_id))].filter(Boolean).join(", "));
      return { kind: "outro", text: people.some(Boolean) ? `Contato: ${people.filter(Boolean).join("; ")}` : ON_PHONE };
    }
    // No histórico, o arquivo vem num aviso à parte, e só o dos últimos 14 dias: esta linha é trocada quando ele chega.
    case "media_placeholder":
      return { kind: "outro", text: "Foto, áudio ou arquivo que ficou só no celular." };
    case "":
    case "system":
    case "reaction":
    case "request_welcome":
      return null;
    default:
      return { kind: "outro", text: ON_PHONE };
  }
}

// ---------------------------------------------------------------------------
// Quem
// ---------------------------------------------------------------------------

const samePhone = (a: string, b: string): boolean => Boolean(a && b) && phoneKey(a) === phoneKey(b);

/** O contato pelo telefone e pelo código. O perfil só completa quando é da mesma pessoa: um aviso pode trazer várias. */
function contactOf(phone: string, userId: string, profiles: readonly Obj[]): ContactRef | null {
  const known = phone || userId;
  const mine = (p: Obj) => samePhone(phone, digitsOnly(str(p.wa_id))) || (Boolean(userId) && str(p.user_id) === userId);
  const p = profiles.find((x) => (known ? mine(x) : profiles.length === 1)) ?? {};
  const ref: ContactRef = {
    ...given("phone", phone || digitsOnly(str(p.wa_id))),
    ...given("userId", userId || str(p.user_id)),
    ...given("profileName", str(obj(p.profile).name, 120)),
    ...given("username", str(obj(p.profile).username, 60)),
  };
  return ref.phone || ref.userId ? ref : null;
}

// ---------------------------------------------------------------------------
// Mensagens
// ---------------------------------------------------------------------------

interface Ctx {
  /** Número do escritório, só dígitos. */
  own: string;
  receivedAt: string;
}

function readMessage(m: Obj, from: ChatSide, ctx: Ctx): ReadMessage | null {
  const content = readContent(m);
  const wamid = str(m.id);
  if (!content || !wamid) return null;
  const context = obj(m.context);
  const forwarded = context.forwarded === true || context.frequently_forwarded === true;
  return { ...content, wamid, at: timeOf(m.timestamp, ctx.receivedAt), from, ...given("quote", str(context.id)), ...(forwarded ? { forwarded: true as const } : {}) };
}

/** Mensagem nova, reação, edição, mensagem apagada ou contato que trocou de número. */
function fromMessage(m: Obj, contact: ContactRef, from: ChatSide, ctx: Ctx, history = false): ChatEvent | null {
  const at = timeOf(m.timestamp, ctx.receivedAt);
  if (m.type === "reaction") {
    const r = obj(m.reaction);
    return str(r.message_id) ? { type: "reacao", contact, from, wamid: str(r.message_id), emoji: str(r.emoji, 16) || null, at } : null;
  }
  if (m.type === "edit") {
    const e = obj(m.edit);
    const [next, wamid] = [obj(e.message), str(e.original_message_id)];
    // Do que tem arquivo só a legenda muda, e ele pode não vir de novo.
    const text = MEDIA[str(next.type)] ? str(obj(next[str(next.type)]).caption, TEXT_MAX) : readContent(next)?.text;
    return wamid && text !== undefined ? { type: "editada", contact, from, wamid, text, at } : null;
  }
  if (m.type === "revoke") {
    const wamid = str(obj(m.revoke).original_message_id);
    return wamid ? { type: "apagada", contact, from, wamid, at } : null;
  }
  const message = readMessage(m, from, ctx);
  return message && { type: "mensagem", contact, message, ...(history ? { history: true as const } : {}) };
}

function readMessages(value: Obj, ctx: Ctx): ChatEvent[] {
  const profiles = list(value.contacts);
  return list(value.messages).flatMap((m): ChatEvent[] => {
    if (m.group_id) return [];
    const sender = digitsOnly(str(m.from));
    if (m.type === "system") return systemEvent(obj(m.system), sender);
    const contact = contactOf(sender, str(m.from_user_id), profiles);
    const event = contact && fromMessage(m, contact, "cliente", ctx);
    return event ? [event] : [];
  });
}

/** Trocou de número. O código também muda, e às vezes é só ele que a Meta conta. */
function systemEvent(s: Obj, sender: string): ChatEvent[] {
  const contact: ContactRef = { ...given("phone", sender), ...given("userId", str(s.previous_user_id)) };
  const to: ContactRef = { ...given("phone", digitsOnly(str(s.wa_id))), ...given("userId", str(s.user_id)) };
  const told = str(s.type) === "user_changed_number" ? to.phone && (contact.phone || contact.userId) : str(s.type) === "user_changed_user_id" && to.userId && contact.userId;
  return told ? [{ type: "troca", contact, to }] : [];
}

/** O que saiu pelo celular. Nas apagadas e editadas a Meta inverte `from` e `to`: o contato é quem não é o escritório. */
function readEchoes(value: Obj, ctx: Ctx): ChatEvent[] {
  const profiles = list(value.contacts);
  return list(value.message_echoes).flatMap((m): ChatEvent[] => {
    if (m.group_id) return [];
    const [from, to] = [digitsOnly(str(m.from)), digitsOnly(str(m.to))];
    const contact = contactOf([to, from].find((n) => n && !samePhone(n, ctx.own)) ?? "", str(m.to_user_id), profiles);
    const event = contact && fromMessage(m, contact, "escritorio", ctx);
    return event ? [event] : [];
  });
}

const STATUS: Record<string, ChatMessageState> = { sent: "enviada", delivered: "entregue", read: "lida", played: "lida", failed: "falhou", error: "falhou", pending: "enviada" };
const CATEGORY: Record<string, ChatBilling> = { service: "servico", utility: "utilidade", marketing: "divulgacao", marketing_lite: "divulgacao", authentication: "autenticacao", authentication_international: "autenticacao" };

/** Pelo tipo e pela categoria: a Meta avisou que o `billable` vai sair. */
function billingOf(v: unknown): ChatBilling | undefined {
  const p = obj(v);
  const type = str(p.type);
  if (type ? type.startsWith("free") : p.billable === false) return "gratis";
  return CATEGORY[str(p.category)];
}

function readStatuses(value: Obj, ctx: Ctx): ChatEvent[] {
  const profiles = list(value.contacts);
  return list(value.statuses).flatMap((s): ChatEvent[] => {
    const state = STATUS[str(s.status)];
    const wamid = str(s.id);
    const contact = contactOf(digitsOnly(str(s.recipient_id)), str(s.recipient_user_id), profiles);
    if (!state || !wamid || !contact || s.recipient_type === "group") return [];
    const error = list(s.errors)[0];
    const billing = billingOf(s.pricing);
    return [
      {
        type: "situacao",
        contact,
        wamid,
        state,
        at: timeOf(s.timestamp, ctx.receivedAt),
        ...given("ref", str(s.biz_opaque_callback_data)),
        ...(error ? { code: Number(error.code) || 0, ...given("detail", str(obj(error.error_data).details) || str(error.title)) } : {}),
        ...(billing ? { billing } : {}),
      },
    ];
  });
}

// ---------------------------------------------------------------------------
// O que vem do celular ao ligar o número
// ---------------------------------------------------------------------------

/** O responsável não quis trazer as conversas antigas. */
const HISTORY_REFUSED = 2593109;
/** Código da pessoa na Meta: "BR.13491208655302741918". */
const USER_ID = /^[A-Z]{2}\.[A-Za-z0-9.]+$/;

function readHistory(value: Obj, ctx: Ctx): ChatEvent[] {
  const blocks = list(value.history);
  const refused = [...list(value.errors), ...blocks.flatMap((b) => list(b.errors))].some((e) => Number(e.code) === HISTORY_REFUSED);
  if (refused) return [{ type: "historico-recusado" }];
  const out = blocks.map((block): ChatEvent => {
    const threads = list(block.threads).flatMap((t) => {
      const id = str(t.id);
      const context = obj(t.context);
      const userId = USER_ID.test(id) ? id : str(context.user_id);
      const contact = contactOf(digitsOnly(str(context.wa_id)) || (USER_ID.test(id) ? "" : digitsOnly(id)), userId, []);
      if (!contact) return [];
      const messages = list(t.messages).flatMap((m) => {
        const own = samePhone(digitsOnly(str(m.from)), ctx.own);
        const read = readMessage(m, own ? "escritorio" : "cliente", ctx);
        const state = own ? STATUS[str(obj(m.history_context).status).toLowerCase()] : undefined;
        return read ? [{ ...read, ...(state ? { state } : {}) }] : [];
      });
      return messages.length ? [{ contact: { ...contact, ...given("username", str(context.username, 60)) }, messages }] : [];
    });
    const progress = Number(obj(block.metadata).progress);
    return { type: "historico", threads, ...(Number.isFinite(progress) ? { progress: Math.min(100, Math.max(0, Math.round(progress))) } : {}) };
  });
  // Os arquivos dos últimos dias vêm em avisos à parte, uma mensagem em cada.
  const profiles = list(value.contacts);
  for (const m of list(value.messages)) {
    const from = digitsOnly(str(m.from));
    const own = samePhone(from, ctx.own);
    const contact = contactOf(own ? digitsOnly(str(m.to)) : from, own ? "" : str(m.from_user_id), profiles);
    const event = contact && fromMessage(m, contact, own ? "escritorio" : "cliente", ctx, true);
    if (event) out.push(event);
  }
  return out;
}

/** A agenda do celular dá nome a quem só aparece como número. Contato apagado lá continua com o nome daqui. */
function readContacts(value: Obj): ChatEvent[] {
  const entries = list(value.state_sync).flatMap((s) => {
    const c = obj(s.contact);
    const contact = contactOf(digitsOnly(str(c.phone_number)), str(c.user_id), []);
    const name = str(c.full_name, 120) || str(c.first_name, 120);
    return contact && s.action !== "remove" && name ? [{ contact: { ...contact, ...given("username", str(c.username, 60)) }, name }] : [];
  });
  return entries.length ? [{ type: "agenda", entries }] : [];
}

// ---------------------------------------------------------------------------
// Conta e modelos
// ---------------------------------------------------------------------------

const DISCONNECTED: Record<string, string> = {
  ACCOUNT_DISCONNECTED: "O número foi desconectado no aplicativo do celular.",
  BUSINESS_DOWNGRADE: "O número passou para o WhatsApp comum. Só o WhatsApp Business funciona aqui.",
  CHANGE_NUMBER: "O número do aplicativo foi trocado.",
  COMPANION_INACTIVITY: "O WhatsApp desconectou por falta de uso.",
  PRIMARY_INACTIVITY: "O WhatsApp Business do celular ficou muitos dias sem ser aberto.",
  USER_RE_REGISTERED: "O número foi registrado de novo em outro celular.",
};

function readAccount(entryId: string, value: Obj, at: string): ChatEvent[] {
  const event = str(value.event);
  const waba = obj(value.waba_info);
  const wabaId = str(waba.waba_id) || entryId;
  const down = (reason: string, whole = false): ChatEvent[] => [
    { type: "conta", wabaId, state: "caiu", at, reason, ...given("appId", str(waba.partner_app_id)), ...given("phone", digitsOnly(str(value.phone_number))), ...(whole ? { whole: true as const } : {}) },
  ];
  switch (event) {
    case "PARTNER_REMOVED":
      return down(DISCONNECTED[str(obj(value.disconnection_info).reason)] ?? "O acesso ao número foi retirado na Meta.");
    case "PARTNER_APP_UNINSTALLED":
      return down("O acesso ao número foi retirado na Meta.");
    case "ACCOUNT_OFFBOARDED":
      return down("O número foi desconectado no aplicativo do celular.");
    case "ACCOUNT_DELETED":
      return down("A conta do WhatsApp Business foi apagada na Meta.", true);
    case "DISABLED_UPDATE":
      return str(obj(value.ban_info).waba_ban_state) === "DISABLE" ? down("A Meta bloqueou a conta do WhatsApp Business. Veja o motivo no Gerenciador do WhatsApp.", true) : [{ type: "conta", wabaId, state: "conferir", at }];
    case "ACCOUNT_RECONNECTED":
      return [{ type: "conta", wabaId, state: "voltou", at }];
    case "ACCOUNT_RESTRICTION":
    case "ACCOUNT_VIOLATION":
      return [{ type: "conta", wabaId, state: "conferir", at }];
    default:
      return [];
  }
}

function readTemplate(entryId: string, field: string, value: Obj): ChatEvent[] {
  const templateId = str(value.message_template_id);
  if (!templateId) return [];
  const base = { type: "modelo" as const, wabaId: entryId, templateId, ...given("name", str(value.message_template_name)), ...given("language", str(value.message_template_language)) };
  if (field === "template_category_update") return [{ ...base, ...given("category", str(value.new_category)) }];
  const info = obj(value.rejection_info);
  const reason = [str(info.reason), str(info.recommendation)].filter(Boolean).join(" ") || str(value.reason).replace(/^NONE$/, "");
  return [{ ...base, ...given("status", str(value.event)), ...given("category", str(value.message_template_category)), ...given("reason", reason) }];
}

// ---------------------------------------------------------------------------
// Entrada
// ---------------------------------------------------------------------------

/** Uma mudança como a Meta manda, com a conta (`entry.id`) de onde veio. */
export interface RawChange {
  entryId: string;
  field: string;
  value: unknown;
  /** Quando aconteceu, em segundos. Só nas da conta, que não dizem a hora no próprio conteúdo. */
  time?: number;
}

/** Campos que o aplicativo assina na Meta. Os outros são descartados na chegada. */
export const CHAT_WEBHOOK_FIELDS = [
  "messages",
  "smb_message_echoes",
  "smb_app_state_sync",
  "history",
  "account_update",
  "message_template_status_update",
  "template_category_update",
  "phone_number_quality_update",
  "business_capability_update",
] as const;

/** As mudanças de um aviso, uma a uma. */
export function splitWebhook(payload: unknown): RawChange[] {
  return list(obj(payload).entry).flatMap((entry) =>
    list(entry.changes).flatMap((c): RawChange[] => {
      const field = str(c.field);
      if (!(CHAT_WEBHOOK_FIELDS as readonly string[]).includes(field)) return [];
      return [{ entryId: str(entry.id), field, value: c.value, ...(field === "account_update" && typeof entry.time === "number" ? { time: entry.time } : {}) }];
    }),
  );
}

/** O número de que a mudança fala, na Meta; vazio nas que são da conta inteira. */
export const numberOf = (change: Pick<RawChange, "value">): string => str(obj(obj(change.value).metadata).phone_number_id);

export function readChange(change: RawChange, receivedAt: string): ChatEvent[] {
  const value = obj(change.value);
  switch (change.field) {
    case "account_update":
      return readAccount(change.entryId, value, timeOf(change.time, receivedAt));
    case "message_template_status_update":
    case "template_category_update":
      return readTemplate(change.entryId, change.field, value);
    case "phone_number_quality_update":
    case "business_capability_update":
      return [{ type: "conta", wabaId: change.entryId, state: "conferir", at: receivedAt }];
  }
  if (!numberOf(change)) return [];
  const ctx: Ctx = { own: digitsOnly(str(obj(value.metadata).display_phone_number)), receivedAt };
  switch (change.field) {
    case "messages":
      return [...readMessages(value, ctx), ...readStatuses(value, ctx)];
    case "smb_message_echoes":
      return readEchoes(value, ctx);
    case "history":
      return readHistory(value, ctx);
    case "smb_app_state_sync":
      return readContacts(value);
    default:
      return [];
  }
}
