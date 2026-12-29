/**
 * Portal do Contador — ConnectInter: o que as telas de ajustes e de modelos leem (seção 8.9). A chave da conta e o código
 * do número ficam no servidor: a tela só sabe que existem.
 */
import { COLLECTIONS } from "@/domain/types";
import { addMonths, monthOf } from "@/domain/partners/bank-calendar";
import {
  DEFAULT_CLOSED_TEXT,
  DEFAULT_HOURS,
  DEFAULT_MENU_DEPARTMENTS,
  DEFAULT_MENU_TEXT,
  WAIT_BUCKETS,
  WARN_MINUTES_DEFAULT,
  channelLabel,
  chatName,
  phoneText,
  usageCost,
  type Chat,
  type ChannelHealth,
  type ChannelStatus,
  type ChatChannel,
  type ChatSettings,
  type ChatUsage,
  type DayHours,
  type QuickReply,
  type SyncState,
  type WaitBucket,
} from "@/domain/partners/office-chat";
import type { ChatTemplate, ChatTemplateCategory, ChatTemplateStatus, StandardTemplate, TemplateField } from "@/domain/partners/office-chat-templates";
import type { OfficeDepartment } from "@/domain/partners/office-clients";
import { dateKey } from "@/lib/format";
import { chatApp } from "../integrations/chat-app";
import { GRAPH_VERSION } from "../integrations/meta-graph";
import { officeNumbers } from "./chat";
import { fieldsOwn, getOwn, listOwn, type PortalScope } from "./scope";

// ---------------------------------------------------------------------------
// Números
// ---------------------------------------------------------------------------

export interface ChannelView {
  id: string;
  /** Nome dado pelo escritório, ou o telefone. */
  label: string;
  ownLabel?: string;
  phone: string;
  /** Nome que o cliente vê no WhatsApp. */
  name: string;
  status: ChannelStatus;
  statusAt: string;
  reason?: string;
  /** Continua no celular, pelo aplicativo WhatsApp Business. */
  onApp?: boolean;
  /** Dá para ligar sem abrir a janela da Meta outra vez. */
  authorized: boolean;
  /** Pede o código da confirmação em duas etapas. */
  needsPin?: boolean;
  contacts?: SyncState;
  history?: { state: SyncState; progress: number };
  health?: ChannelHealth;
  connectedByName: string;
  connectedAt: string;
}

export const channelView = (c: ChatChannel): ChannelView => ({
  id: c.id,
  label: channelLabel(c),
  ownLabel: c.label,
  phone: phoneText(c.phone),
  name: c.name,
  status: c.status,
  statusAt: c.statusAt,
  reason: c.statusReason,
  onApp: c.onApp,
  authorized: Boolean(c.tokenSealed),
  needsPin: c.needsPin,
  contacts: c.contactSync,
  history: c.historySync ? { state: c.historySync, progress: c.historyProgress ?? 0 } : undefined,
  health: c.health,
  connectedByName: c.connectedByName,
  connectedAt: c.connectedAt,
});

// ---------------------------------------------------------------------------
// Uso do mês
// ---------------------------------------------------------------------------

export interface MonthUse {
  month: string;
  received: number;
  sent: number;
  billed: NonNullable<ChatUsage["billed"]>;
  reais: number;
  /** Conversas pelo tempo até a primeira resposta. */
  waits: Record<WaitBucket, number>;
}

const monthUse = (month: string, usage: ChatUsage | undefined): MonthUse => ({
  month,
  received: usage?.received ?? 0,
  sent: usage?.sent ?? 0,
  billed: usage?.billed ?? {},
  reais: usageCost(usage?.billed),
  waits: Object.fromEntries(WAIT_BUCKETS.map((b) => [b, usage?.waits?.[b] ?? 0])) as Record<WaitBucket, number>,
});

/** Meses de uso mostrados: o corrente e os cinco anteriores. */
const USE_MONTHS = 6;

// ---------------------------------------------------------------------------
// Ajustes
// ---------------------------------------------------------------------------

export interface ChatSettingsView {
  sign: boolean;
  showRead: boolean;
  hours: DayHours[];
  closedOn: boolean;
  closedText: string;
  menuOn: boolean;
  menuText: string;
  menuDepartments: OfficeDepartment[];
  warnMinutes: number;
}

export interface SettingsHome {
  /** O que a janela da Meta precisa: identificadores públicos, nunca o segredo. */
  meta: { appId: string; configId: string; version: string } | null;
  /** Quantos números o escritório pode ligar. */
  limit: number;
  channels: ChannelView[];
  /** Uso de cada número, do mês corrente para trás. */
  use: Record<string, MonthUse[]>;
  quickReplies: QuickReply[];
  settings: ChatSettingsView;
  /** Conversas pessoais de quem usa o celular do escritório: nada delas é guardado. */
  personal: { id: string; name: string; phone?: string }[];
}

export async function getSettingsHome(scope: PortalScope, limit: number): Promise<SettingsHome> {
  const month = monthOf(dateKey(new Date()));
  const months = Array.from({ length: USE_MONTHS }, (_, i) => addMonths(month, -i));
  const [channels, usage, settings, personal] = await Promise.all([
    officeNumbers(scope),
    listOwn<ChatUsage>(COLLECTIONS.partnerChatUsage, scope, [["month", "in", months]]),
    getOwn<ChatSettings>(COLLECTIONS.partnerChatSettings, scope, scope.officeId),
    fieldsOwn<Chat, "phone" | "username" | "name" | "savedName" | "profileName">(COLLECTIONS.partnerChats, scope, [["personal", "==", true]], ["phone", "username", "name", "savedName", "profileName"]),
  ]);
  const app = chatApp();
  const used = new Map(usage.map((u) => [`${u.channelId}|${u.month}`, u]));
  return {
    meta: app && { appId: app.appId, configId: app.configId, version: GRAPH_VERSION },
    limit,
    channels: channels.map(channelView),
    use: Object.fromEntries(channels.map((c) => [c.id, months.map((m) => monthUse(m, used.get(`${c.id}|${m}`)))])),
    quickReplies: settings?.quickReplies ?? [],
    settings: {
      sign: Boolean(settings?.sign),
      showRead: Boolean(settings?.showRead),
      hours: settings?.hours ?? DEFAULT_HOURS,
      closedOn: Boolean(settings?.closedOn),
      closedText: settings?.closedText ?? DEFAULT_CLOSED_TEXT,
      menuOn: Boolean(settings?.menuOn),
      menuText: settings?.menuText ?? DEFAULT_MENU_TEXT,
      menuDepartments: settings?.menuDepartments ?? DEFAULT_MENU_DEPARTMENTS,
      warnMinutes: settings?.warnMinutes ?? WARN_MINUTES_DEFAULT,
    },
    personal: personal.map((c) => ({ id: c.id, name: chatName(c), phone: phoneText(c.phone) || undefined })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
  };
}

// ---------------------------------------------------------------------------
// Modelos
// ---------------------------------------------------------------------------

export interface TemplateView {
  id: string;
  title: string;
  body: string;
  footer?: string;
  fields: TemplateField[];
  header?: ChatTemplate["header"];
  category: ChatTemplateCategory;
  status: ChatTemplateStatus;
  reason?: string;
  standard?: StandardTemplate;
  createdByName?: string;
}

export interface TemplateAccount {
  /** Um número ligado da conta: é por ele que se cria e atualiza. */
  channelId: string;
  /** Os números que usam estes modelos. */
  labels: string[];
  templates: TemplateView[];
  syncedAt?: string;
}

const templateView = (t: ChatTemplate): TemplateView => ({
  id: t.id,
  title: t.title,
  body: t.body,
  footer: t.footer,
  fields: t.fields,
  header: t.header,
  category: t.category,
  status: t.status,
  reason: t.reason,
  standard: t.standard,
  createdByName: t.createdByName,
});

/** Os modelos de cada conta da Meta em que o escritório tem número ligado. */
export async function getTemplateAccounts(scope: PortalScope): Promise<TemplateAccount[]> {
  const [channels, templates] = await Promise.all([officeNumbers(scope), listOwn<ChatTemplate>(COLLECTIONS.partnerChatTemplates, scope)]);
  const live = channels.filter((c) => c.status !== "desligado");
  return [...new Set(live.map((c) => c.wabaId))].map((account) => {
    const own = live.filter((c) => c.wabaId === account);
    const rows = templates.filter((t) => t.wabaId === account);
    return {
      channelId: (own.find((c) => c.status === "ativo") ?? own[0]).id,
      labels: own.map(channelLabel),
      templates: rows.map(templateView).sort((a, b) => Number(!a.standard) - Number(!b.standard) || a.title.localeCompare(b.title, "pt-BR")),
      syncedAt: rows.map((t) => t.syncedAt).sort().at(-1),
    };
  });
}
