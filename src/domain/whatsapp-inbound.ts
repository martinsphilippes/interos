/**
 * Tradução dos avisos da Meta (webhook do WhatsApp) para o que a Central entende. Puro: sem banco e sem rede.
 *
 * Nada do que o cliente manda some em silêncio: tipo desconhecido vira um texto que diz o que chegou e o que fazer.
 * Reação (emoji numa mensagem) não é mensagem e fica de fora. Avisos do próprio WhatsApp (número trocado, conversa
 * aberta sem escrever) entram como `notice`: aparecem na conversa, mas não chamam o atendente nem abrem atendimento.
 *
 * Quem usa nome de usuário pode esconder o telefone: a Meta manda só o código da pessoa, e é ele que vai em `from`.
 */
import { isWhatsappUserId } from "./phone";
import type { CommunicationMedia, WhatsappMediaKind } from "./types";
import { mediaLabel } from "./whatsapp-media";
import { safeFileName } from "./stored-files";

export interface WhatsappInboundItem {
  /** Telefone de quem escreveu ou, sem ele, o código da pessoa. */
  from: string;
  /** Código da pessoa: vem mesmo com o telefone à mostra. */
  userId?: string;
  /** Nome de usuário, sem o "@". */
  username?: string;
  /** Aviso de que a pessoa trocou de número: o código novo dela. */
  newUserId?: string;
  body: string;
  externalId?: string;
  displayName?: string;
  /** Quando a Meta diz que a mensagem foi enviada (ISO). */
  at?: string;
  media?: CommunicationMedia;
  /** Id (wamid) da mensagem que o cliente citou. */
  replyToExternalId?: string;
  /** Aviso do WhatsApp, não mensagem do cliente. */
  notice?: boolean;
}

export interface WhatsappStatusItem {
  id: string;
  status: string;
  timestamp?: string;
  errors?: { code?: number; title?: string; message?: string }[];
  /** Código de quem recebeu: vem mesmo quando a mensagem foi para o telefone. */
  userId?: string;
}

export interface WhatsappWebhook {
  messages: WhatsappInboundItem[];
  statuses: WhatsappStatusItem[];
  /** Mensagens que vieram sem telefone e sem código (ids da Meta): não há conversa onde pôr. */
  noSender: (string | undefined)[];
  /** Avisos de outro número (phone_number_id diferente do configurado): quantos e de qual id. */
  otherNumber: { phoneNumberId: string; count: number }[];
}

interface MediaPayload {
  id?: string;
  mime_type?: string;
  caption?: string;
  filename?: string;
}

export interface MetaMessage {
  from?: string;
  from_user_id?: string;
  id?: string;
  timestamp?: string;
  type?: string;
  context?: { id?: string };
  text?: { body?: string };
  image?: MediaPayload;
  audio?: MediaPayload;
  video?: MediaPayload;
  document?: MediaPayload;
  sticker?: MediaPayload;
  location?: { latitude?: number; longitude?: number; name?: string; address?: string };
  contacts?: { name?: { formatted_name?: string }; phones?: { phone?: string; wa_id?: string }[] }[];
  button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string; description?: string } };
  system?: { type?: string; body?: string; user_id?: string; previous_user_id?: string };
}

interface MetaPayload {
  from?: unknown;
  body?: unknown;
  id?: unknown;
  entry?: {
    changes?: {
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: { wa_id?: string; user_id?: string; profile?: { name?: string; username?: string } }[];
        messages?: MetaMessage[];
        statuses?: (Partial<Omit<WhatsappStatusItem, "userId">> & { recipient_user_id?: string })[];
      };
    }[];
  }[];
}

type Content = Pick<WhatsappInboundItem, "body" | "media" | "notice">;

function mediaContent(kind: WhatsappMediaKind, payload: MediaPayload | undefined): Content | null {
  if (!payload?.id) return null;
  const media: CommunicationMedia = {
    kind,
    status: "pendente",
    providerId: payload.id,
    ...(payload.mime_type ? { mimeType: payload.mime_type } : {}),
    ...(payload.filename?.trim() ? { name: safeFileName(payload.filename) } : {}),
  };
  return { body: payload.caption?.trim() || mediaLabel(media), media };
}

function locationText(l: NonNullable<MetaMessage["location"]>): string {
  const place = [l.name, l.address].map((t) => t?.trim()).filter(Boolean);
  return `${["📍 Localização", ...place].join(" — ")} https://maps.google.com/?q=${l.latitude},${l.longitude}`;
}

function contactsText(contacts: NonNullable<MetaMessage["contacts"]>): string {
  return contacts
    .map((c) => {
      const phones = (c.phones ?? []).map((p) => p.phone ?? p.wa_id).filter(Boolean).join(", ");
      return ["👤 Contato", c.name?.formatted_name?.trim(), phones].filter(Boolean).join(" — ");
    })
    .join("\n");
}

/** Conteúdo de uma mensagem da Meta. null = não é mensagem (reação). */
export function whatsappContent(m: MetaMessage): Content | null {
  switch (m.type) {
    case "reaction":
      return null;
    case "system":
      // O texto da Meta traz os códigos, que não dizem nada a quem atende.
      if (m.system?.type === "user_changed_user_id") return { body: "O contato trocou de número, e o WhatsApp não informou o novo.", notice: true };
      return { body: m.system?.body?.trim() || "O WhatsApp avisou uma mudança na conta deste contato.", notice: true };
    case "request_welcome":
      return { body: "O cliente abriu a conversa, sem escrever.", notice: true };
    case "image":
    case "audio":
    case "video":
    case "document":
    case "sticker": {
      const content = mediaContent(m.type, m[m.type]);
      if (content) return content;
      break;
    }
    case "location":
      if (m.location?.latitude !== undefined && m.location.longitude !== undefined) return { body: locationText(m.location) };
      break;
    case "contacts":
      if (m.contacts?.length) return { body: contactsText(m.contacts) };
      break;
    case "button":
      if (m.button?.text?.trim()) return { body: m.button.text };
      break;
    case "interactive": {
      const title = m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
      if (title?.trim()) return { body: title };
      break;
    }
    default:
      if (m.text?.body?.trim()) return { body: m.text.body };
      if (!m.type || m.type === "text") return null;
  }
  return { body: `[Mensagem do tipo «${m.type}» não pode ser exibida aqui — peça ao cliente para enviar por texto]` };
}

/**
 * O WhatsApp manda o número sempre com o DDI, sem "+". Os brasileiros têm 12 ou 13 dígitos; um estrangeiro com até 11
 * (ex.: EUA) seria lido como DDD + número do Brasil, e a resposta sairia para outra pessoa: ele ganha o "+".
 */
function senderNumber(waId: string): string {
  return /^\d{1,11}$/.test(waId) ? `+${waId}` : waId;
}

const userIdOf = (value: string | undefined): string | undefined => (isWhatsappUserId(value) ? value : undefined);

function isoOf(timestamp: string | undefined): string | undefined {
  return timestamp && /^\d+$/.test(timestamp) ? new Date(Number(timestamp) * 1000).toISOString() : undefined;
}

/**
 * Lê o corpo do webhook: formato da Meta ou o simplificado de testes ({ from, body, id? }). `phoneNumberId` (o número
 * configurado) filtra os avisos: a mesma conta pode ter outros números, e o que é deles não entra na Central.
 */
export function parseWhatsappWebhook(payload: unknown, phoneNumberId?: string): WhatsappWebhook {
  const out: WhatsappWebhook = { messages: [], statuses: [], noSender: [], otherNumber: [] };
  const p = (payload && typeof payload === "object" ? payload : {}) as MetaPayload;
  if (typeof p.from === "string" && typeof p.body === "string" && p.body) out.messages.push({ from: p.from, body: p.body, externalId: typeof p.id === "string" ? p.id : undefined });
  const mine = phoneNumberId?.trim();
  const others = new Map<string, number>();
  for (const entry of Array.isArray(p.entry) ? p.entry : []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      if (!value) continue;
      const from = value.metadata?.phone_number_id;
      if (mine && from && from !== mine) {
        const count = (value.messages?.length ?? 0) + (value.statuses?.length ?? 0);
        if (count > 0) others.set(from, (others.get(from) ?? 0) + count);
        continue;
      }
      for (const m of value.messages ?? []) {
        const content = whatsappContent(m);
        if (!content) continue;
        const userId = userIdOf(m.from_user_id) ?? userIdOf(m.system?.previous_user_id);
        const from = m.from ? senderNumber(m.from) : userId;
        if (!from) {
          out.noSender.push(m.id);
          continue;
        }
        const profile = (value.contacts ?? []).find((c) => (m.from ? c.wa_id === m.from : c.user_id === userId))?.profile;
        out.messages.push({
          from,
          userId,
          username: profile?.username?.trim() || undefined,
          newUserId: m.system?.type === "user_changed_user_id" ? userIdOf(m.system.user_id) : undefined,
          ...content,
          externalId: m.id,
          displayName: profile?.name || undefined,
          at: isoOf(m.timestamp),
          replyToExternalId: m.context?.id || undefined,
        });
      }
      for (const s of value.statuses ?? []) {
        if (s.id && s.status) out.statuses.push({ id: s.id, status: s.status, timestamp: s.timestamp, errors: s.errors, userId: userIdOf(s.recipient_user_id) });
      }
    }
  }
  out.otherNumber = Array.from(others, ([id, count]) => ({ phoneNumberId: id, count }));
  return out;
}
