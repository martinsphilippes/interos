import "server-only";
/**
 * Registro de comunicações (WhatsApp, ligação, e-mail) com o status honesto de cada envio:
 * - "manual": o contato foi feito fora do sistema (wa.me, tel:, mailto:) e registrado pelo usuário;
 * - "enviada"/"falha": o INTEROS chamou o provedor real;
 * - "nao_enviada": nada saiu e ninguém enviou (opt-out do cliente ou canal não conectado em uma automação).
 *
 * `sendOrRecord` é o helper ÚNICO de "envia pelo provedor ou registra manualmente": Financeiro (cobrança e
 * régua), Central de Vendas, Caixa de Entrada do Marketing e Suporte passam por aqui. Ele respeita o opt-out
 * do cliente (`Client.communicationOptOut`) e aceita um id determinístico para idempotência (régua).
 */
import { create, createIfAbsent, getById, list, listLatest, nowIso, update } from "@/server/db";
import { COLLECTIONS, type Client, type Communication, type Conversation, type UserRef } from "@/domain/types";
import { mailtoHref, whatsappHref } from "@/components/clients/contact-links";
import { whatsappWindow } from "@/domain/conversations";
import { contactKeyOf, isWhatsappUserId } from "@/domain/phone";
import { whatsappErrorText } from "@/domain/whatsapp-errors";
import { attachedLine } from "@/domain/sent-attachment";
import { hasPortalMask } from "@/domain/portal";
import { seal } from "./vault";
import { WHATSAPP_WINDOW_CLOSED } from "@/domain/whatsapp-health";
import { sendEmail, type EmailAttachment } from "./providers";
import { sendWhatsappMedia, sendWhatsappTemplate, sendWhatsappText, type OutboundWhatsappMedia, type OutboundWhatsappTemplate } from "./whatsapp-cloud";
import { canSendWhatsapp, getWhatsappCredentials, isWhatsappConnected, noteWhatsappRefusal, whatsappStop } from "./whatsapp-credentials";
import { isConnected } from "./status";

export type CommunicationInput = Omit<Communication, "id" | "organizationId" | "createdAt" | "updatedAt" | "status" | "provider"> & {
  status: Communication["status"];
  provider: Communication["provider"];
};

export async function recordCommunication(input: CommunicationInput): Promise<Communication> {
  return create<Communication>(COLLECTIONS.communications, input as unknown as Omit<Communication, "id" | "organizationId" | "createdAt" | "updatedAt">);
}

/** Status/provider de uma comunicação feita fora do sistema. */
export const MANUAL = { status: "manual", provider: "manual" } as const satisfies { status: Communication["status"]; provider: Communication["provider"] };

/** Rótulo de exibição do status (inclui os valores estendidos). */
export function communicationStatusLabel(status: string | undefined): string {
  switch (status) {
    case "manual":
      return "Registro manual";
    case "simulada":
      return "Registro manual (legado)";
    case "enviada":
      return "Enviada";
    case "entregue":
      return "Entregue";
    case "lida":
      return "Lida";
    case "falha":
      return "Falha no envio";
    case "recebida":
      return "Recebida";
    case "nao_enviada":
      return "Não enviada";
    default:
      return status ?? "—";
  }
}

// ---------------------------------------------------------------------------
// sendOrRecord: envia pelo provedor quando o canal está conectado; senão registra
// ---------------------------------------------------------------------------

export type SendChannel = "whatsapp" | "email" | "instagram" | "messenger" | "telegram" | "chat";
export type SendDelivery = "enviada" | "falha" | "manual" | "nao_enviada";

export interface SendOrRecordInput {
  channel: SendChannel;
  /** Telefone (WhatsApp) ou e-mail do destinatário. */
  to?: string;
  /** Assunto do e-mail (padrão "Intercert"). */
  subject?: string;
  text: string;
  /**
   * Texto GRAVADO na comunicação quando difere do enviado (ex.: o link do portal do cliente, que contém o token, sai
   * mascarado do registro). Padrão: o próprio `text`. Com o link mascarado, o texto enviado fica também cifrado
   * (`sealedBody`), para o chat da Central mostrar o link a quem pode.
   */
  recordText?: string;
  clientId?: string;
  contactId?: string;
  templateKey?: string;
  entity?: { type: string; id: string };
  actor: UserRef;
  /** Id determinístico da comunicação: se já existir, nada é enviado nem regravado (idempotência da régua). */
  id?: string;
  /**
   * Canal não conectado (ou destinatário ausente): "manual" (padrão — o usuário envia pelo wa.me/mailto e o
   * registro fica manual) ou "nao_enviada" (automação: fica registrado que nada saiu, para o Financeiro tratar).
   */
  whenNotConnected?: "manual" | "nao_enviada";
  /** Respeitar `Client.communicationOptOut` (padrão true). */
  respectOptOut?: boolean;
  /** Campos extras da comunicação (ex.: durationSeconds). */
  extra?: Partial<Pick<Communication, "durationSeconds" | "recordingUrl" | "media">>;
  /** Conversa da Central de Atendimento (a mensagem aparece nela). */
  conversationId?: string;
  /**
   * O usuário envia pelo próprio aparelho (wa.me/mailto) mesmo com o canal conectado — ex.: WhatsApp fora da janela de
   * 24 h sem modelo aprovado. Fica como registro manual.
   */
  forceManual?: boolean;
  /**
   * WhatsApp conectado: envia este modelo aprovado em vez de texto livre (fora da janela de 24 h é a única forma que a
   * Meta aceita). `text` deve ser o modelo já preenchido — é o que fica gravado e o que vai no wa.me sem conexão. Com
   * documento no cabeçalho, o registro ganha a linha "Anexo: <arquivo>" e o arquivo enviado fica guardado.
   */
  whatsappTemplate?: OutboundWhatsappTemplate;
  /** WhatsApp conectado: arquivo a enviar (`text` é o que fica gravado: a legenda ou o rótulo do arquivo). */
  whatsappMedia?: OutboundWhatsappMedia;
  /** WhatsApp: wamid da mensagem citada. */
  replyToExternalId?: string;
  /** Instagram/Messenger entre 24 h e 7 dias da última mensagem do cliente: etiqueta de atendimento humano. */
  metaHumanAgentTag?: boolean;
  /** E-mail: Message-ID da mensagem do cliente que esta responde (o cliente de e-mail encadeia na mesma conversa). */
  inReplyTo?: string;
  /**
   * E-mail enviado pelo INTEROS: arquivos anexos (ex.: o PDF do boleto da cobrança). O envio manual (mailto) não leva
   * anexo; quando o provedor é chamado, o registro ganha a linha "Anexo: <arquivos>".
   */
  attachments?: EmailAttachment[];
}

export interface SendOrRecordResult {
  communication: Communication;
  /** false quando o `id` já existia (nada foi enviado nem gravado). */
  created: boolean;
  delivery: SendDelivery;
  provider: "meta" | "resend" | "manual" | "telegram" | "interos";
  externalId?: string;
  error?: string;
  /** Falha: o código do erro no provedor (só do envio feito agora). */
  errorCode?: number;
  /** Falha sem resposta do provedor: não dá para saber se a mensagem saiu. */
  unanswered?: boolean;
  /** Falha antes de a mensagem ir (rede, provedor fora do ar): nada saiu, tentar de novo é seguro. */
  retryable?: boolean;
  /** Link para o usuário enviar pelo próprio aparelho (wa.me com texto / mailto), quando faz sentido. */
  manualUrl: string | null;
  /** O INTEROS envia por este canal, para este destinatário, agora. */
  connected: boolean;
  optedOut: boolean;
}

const CHANNEL_LABEL: Record<SendChannel, string> = { whatsapp: "WhatsApp", email: "e-mail", instagram: "Instagram", messenger: "Messenger", telegram: "Telegram", chat: "chat do site" };

/** URL de envio manual: wa.me com o texto pronto ou mailto com assunto e corpo. */
export function manualSendUrl(channel: SendChannel, to: string | undefined, subject: string, text: string): string | null {
  if (!to) return null;
  // Instagram, Messenger, Telegram e chat: sem link de envio pelo aparelho (o endereço é um id do provedor).
  if (channel !== "whatsapp" && channel !== "email") return null;
  if (channel === "whatsapp") {
    const base = whatsappHref(to);
    return base ? `${base}?text=${encodeURIComponent(text)}` : null;
  }
  return mailtoHref([to], subject, text);
}

/** O INTEROS envia agora? `stop`: por que o WhatsApp ligado não envia. */
export interface SendRoute {
  connected: boolean;
  stop?: string;
}

/**
 * A mensagem chega a este número pela Meta agora? O modelo sai a qualquer hora; o texto livre, só até 24 h depois da
 * última mensagem do cliente. Fora disso, ou com o canal parado, quem envia é a pessoa, pelo próprio aparelho.
 */
export async function whatsappRoute(number: string | undefined, { template = false }: { template?: boolean } = {}): Promise<SendRoute> {
  const c = await getWhatsappCredentials();
  const key = contactKeyOf("whatsapp", number ?? "");
  if (template || !key || !canSendWhatsapp(c)) return { connected: canSendWhatsapp(c, template), stop: whatsappStop(c, template) };
  const last = (await listLatest<Conversation>(COLLECTIONS.conversations, "contactKey", [key], "lastInboundAt", 1, [["channel", "==", "whatsapp"]])).get(key)?.[0];
  return whatsappWindow(last?.lastInboundAt).open ? { connected: true } : { connected: false, stop: WHATSAPP_WINDOW_CLOSED };
}

export async function sendOrRecord(input: SendOrRecordInput): Promise<SendOrRecordResult> {
  const channel = input.channel;
  const subject = input.subject?.trim() || "Intercert";
  const since = nowIso();
  const { connected, stop }: SendRoute = channel === "whatsapp" ? await whatsappRoute(input.to, { template: Boolean(input.whatsappTemplate) }) : { connected: await channelConnected(channel) };
  const client = input.respectOptOut !== false && input.clientId ? await getById<Client>(COLLECTIONS.clients, input.clientId) : null;
  const optedOut = channel === "whatsapp" || channel === "email" ? Boolean(client?.communicationOptOut?.[channel]) : false;
  const manualUrl = optedOut ? null : manualSendUrl(channel, input.to, subject, input.text);
  // Anexos só saem pelo provedor de e-mail: o registro diz o que foi junto (o envio manual não leva anexo).
  const viaProvider = connected && Boolean(input.to) && !input.forceManual && !optedOut;
  const attachments = channel === "email" && viaProvider ? (input.attachments ?? []) : [];
  const attached = [...attachments.map((a) => a.filename), ...(channel === "whatsapp" && viaProvider && input.whatsappTemplate?.document ? [input.whatsappTemplate.document.filename] : [])];
  const recordBody = input.recordText ?? input.text;

  const base: Omit<CommunicationInput, "status" | "provider"> = {
    clientId: input.clientId,
    contactId: input.contactId,
    channel,
    direction: "saida",
    userId: input.actor.id,
    entityType: input.entity?.type,
    entityId: input.entity?.id,
    body: attached.length > 0 ? `${recordBody}${attachedLine(attached)}` : recordBody,
    sealedBody: hasPortalMask(recordBody) && !hasPortalMask(input.text) ? sealText(input.text) : undefined,
    templateKey: input.templateKey,
    createdBy: input.actor.id,
    conversationId: input.conversationId,
    address: input.to,
    replyToExternalId: input.replyToExternalId,
    ...(input.extra ?? {}),
  };

  // Idempotência: reserva o id antes de enviar (duas execuções concorrentes: só uma envia).
  let placeholder: Communication | null = null;
  if (input.id) {
    const claim = await createIfAbsent<Communication>(COLLECTIONS.communications, input.id, { ...base, status: "nao_enviada", provider: "manual", error: "Em processamento" } as CommunicationInput);
    if (!claim.created) {
      const existing = claim.doc;
      return { communication: existing, created: false, delivery: deliveryOf(existing), provider: (existing.provider as SendOrRecordResult["provider"]) ?? "manual", externalId: existing.externalId, error: existing.error, manualUrl, connected, optedOut };
    }
    placeholder = claim.doc;
  }

  let outcome: { status: Communication["status"]; provider: SendOrRecordResult["provider"]; externalId?: string; error?: string; errorCode?: number; unanswered?: boolean; retryable?: boolean; delivery: SendDelivery };
  if (optedOut) {
    outcome = { status: "nao_enviada", provider: "manual", error: `Cliente optou por não receber ${CHANNEL_LABEL[channel]}`, delivery: "nao_enviada" };
  } else if (connected && input.to && !input.forceManual) {
    const r = await deliver(channel, input.to, { ...input, attachments }, subject);
    const provider = PROVIDER[channel];
    if (channel === "whatsapp" && !r.ok) await noteWhatsappRefusal(r.code, { since, template: Boolean(input.whatsappTemplate) });
    outcome = r.ok ? { status: "enviada", provider, externalId: r.externalId, delivery: "enviada" } : { status: "falha", provider, error: r.error, errorCode: r.code, unanswered: r.unanswered, retryable: r.retryable, delivery: "falha" };
  } else if (input.whenNotConnected === "nao_enviada") {
    outcome = { status: "nao_enviada", provider: "manual", error: !input.to ? `Destinatário sem ${channel === "whatsapp" ? "telefone" : channel === "email" ? "e-mail" : "endereço"} cadastrado` : (stop ?? `${CHANNEL_LABEL[channel]} não conectado`), delivery: "nao_enviada" };
  } else {
    outcome = { ...MANUAL, delivery: "manual" };
  }

  const data: Partial<Communication> = { status: outcome.status, provider: outcome.provider, externalId: outcome.externalId, error: outcome.error };
  let communication: Communication;
  if (placeholder) {
    await update<Communication>(COLLECTIONS.communications, placeholder.id, { ...data, error: outcome.error ?? undefined });
    if (!outcome.error) await clearCommunicationError(placeholder.id);
    communication = { ...placeholder, ...data, error: outcome.error };
  } else {
    communication = await recordCommunication({ ...base, ...data } as CommunicationInput);
  }
  if (outcome.delivery === "enviada" && input.whatsappTemplate?.document) {
    const media = await (await import("@/server/conversations/media")).storeSentDocument(communication.id, input.whatsappTemplate.document);
    if (media) communication = { ...communication, media };
  }
  return { communication, created: true, delivery: outcome.delivery, provider: outcome.provider, externalId: outcome.externalId, error: outcome.error, errorCode: outcome.errorCode, unanswered: outcome.unanswered, retryable: outcome.retryable, manualUrl, connected, optedOut };
}

/** Cofre sem chave não segura a mensagem: o registro fica só com o link mascarado. */
function sealText(text: string): string | undefined {
  try {
    return seal(text);
  } catch (error) {
    console.error("[comunicacoes] link enviado não foi guardado", error);
    return undefined;
  }
}

const PROVIDER: Record<SendChannel, SendOrRecordResult["provider"]> = { whatsapp: "meta", email: "resend", instagram: "meta", messenger: "meta", telegram: "telegram", chat: "interos" };

/** O canal está conectado agora (e-mail por variável; WhatsApp, Meta e Telegram pela tela; o chat do site é do INTEROS). */
export async function channelConnected(channel: SendChannel): Promise<boolean> {
  if (channel === "whatsapp" || channel === "email") return channel === "whatsapp" ? isWhatsappConnected() : isConnected("email");
  if (channel === "chat") return true;
  if (channel === "telegram") return (await import("./telegram")).telegramConnected();
  return (await import("./meta-social")).metaConnected(channel);
}

async function deliver(channel: SendChannel, to: string, input: SendOrRecordInput, subject: string): Promise<{ ok: true; externalId?: string } | { ok: false; error: string; code?: number; unanswered?: boolean; retryable?: boolean }> {
  switch (channel) {
    case "whatsapp": {
      const recipient = isWhatsappUserId(to) ? { userId: to } : to;
      if (input.whatsappTemplate) return sendWhatsappTemplate(recipient, input.whatsappTemplate);
      if (input.whatsappMedia) return sendWhatsappMedia(recipient, input.whatsappMedia, input.replyToExternalId);
      return sendWhatsappText(recipient, input.text, input.replyToExternalId);
    }
    case "email":
      return sendEmail({ to, subject, text: input.text, inReplyTo: input.inReplyTo, ...(input.attachments?.length ? { attachments: input.attachments } : {}) });
    case "instagram":
    case "messenger":
      return (await import("./meta-social")).sendMetaMessage(channel, to, input.text, Boolean(input.metaHumanAgentTag));
    case "telegram":
      return (await import("./telegram")).sendTelegramMessage(to, input.text);
    case "chat":
      // O visitante busca as respostas na janela do chat: gravar já é entregar.
      return { ok: true };
  }
}

async function clearCommunicationError(id: string): Promise<void> {
  const { FieldValue } = await import("@/server/docdb");
  const { col } = await import("@/server/db");
  await col(COLLECTIONS.communications).doc(id).update({ error: FieldValue.delete() });
}

function deliveryOf(c: Communication): SendDelivery {
  if (c.status === "enviada" || c.status === "entregue" || c.status === "lida") return "enviada";
  if (c.status === "falha") return "falha";
  if (c.status === "nao_enviada") return "nao_enviada";
  return "manual";
}

// ---------------------------------------------------------------------------
// Status de entrega vindos do webhook da Meta (statuses[])
// ---------------------------------------------------------------------------

export interface WhatsappStatusUpdate {
  /** Id da mensagem na Meta (o mesmo gravado em Communication.externalId). */
  id: string;
  status: string;
  timestamp?: string;
  errors?: { code?: number; title?: string; message?: string }[];
  /** Código de quem recebeu, mesmo quando a mensagem foi para o telefone. */
  userId?: string;
}

const META_STATUS: Record<string, Communication["status"]> = { sent: "enviada", delivered: "entregue", read: "lida", failed: "falha" };
const STATUS_RANK: Partial<Record<Communication["status"], number>> = { enviada: 1, entregue: 2, lida: 3, falha: 4 };

/** Comunicação que mudou de situação com o aviso da Meta (quem guarda a situação do envio acompanha por ela). */
export interface CommunicationStatusChange {
  communicationId: string;
  entityType?: string;
  entityId?: string;
  status: Communication["status"];
  at: string;
  error?: string;
  /** Código do erro na Meta (falha). */
  errorCode?: number;
}

/**
 * Atualiza `communications.status` pelo id da mensagem no provedor (sent → enviada, delivered → entregue,
 * read → lida, failed → falha). Idempotente: um status mais antigo nunca sobrescreve um mais novo.
 *
 * O aviso também diz o código de quem recebeu, que fica na mensagem ao lado do telefone: se depois a pessoa escrever sem
 * mostrar o número, é por esse par que ela é reconhecida (conversations/inbound.ts).
 */
export async function applyWhatsappStatuses(updates: WhatsappStatusUpdate[]): Promise<{ matched: number; updated: number; ignored: number; changes: CommunicationStatusChange[] }> {
  let matched = 0;
  let updated = 0;
  let ignored = 0;
  const changes: CommunicationStatusChange[] = [];
  for (const u of updates) {
    const next = META_STATUS[u.status];
    if (!u.id || !next) {
      ignored += 1;
      continue;
    }
    const docs = await list<Communication>(COLLECTIONS.communications, { where: [["externalId", "==", u.id]] });
    if (docs.length === 0) {
      ignored += 1;
      continue;
    }
    matched += docs.length;
    const at = u.timestamp && /^\d+$/.test(u.timestamp) ? new Date(Number(u.timestamp) * 1000).toISOString() : nowIso();
    for (const c of docs) {
      const learned: Partial<Communication> = u.userId && u.userId !== c.whatsappUserId ? { whatsappUserId: u.userId } : {};
      if ((STATUS_RANK[c.status] ?? 0) >= (STATUS_RANK[next] ?? 0) && c.status !== "falha") {
        if (learned.whatsappUserId) await update<Communication>(COLLECTIONS.communications, c.id, learned);
        continue;
      }
      const error = next === "falha" ? whatsappErrorText(u.errors?.[0] && { code: u.errors[0].code, message: u.errors[0].message ?? u.errors[0].title }) : undefined;
      await update<Communication>(COLLECTIONS.communications, c.id, { status: next, statusUpdatedAt: at, error, ...learned });
      // Falta de cartão, por exemplo, só aparece aqui: a Meta aceita o pedido e recusa depois.
      if (next === "falha") await noteWhatsappRefusal(u.errors?.[0]?.code, { since: c.createdAt, template: Boolean(c.templateKey?.startsWith("modelo:")) });
      updated += 1;
      changes.push({ communicationId: c.id, entityType: c.entityType, entityId: c.entityId, status: next, at, error, errorCode: next === "falha" ? u.errors?.[0]?.code : undefined });
    }
  }
  return { matched, updated, ignored, changes };
}
