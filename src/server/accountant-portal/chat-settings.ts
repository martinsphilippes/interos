/**
 * Portal do Contador — ConnectInter: o que as telas de ajustes e de modelos leem (seção 8.9). A chave da conta e o código
 * do número ficam no servidor: a tela só sabe que existem.
 */
import { COLLECTIONS } from "@/domain/types";
import { addMonths, monthOf } from "@/domain/partners/bank-calendar";
import {
  DEFAULT_HOURS,
  DEFAULT_MENU_DEPARTMENTS,
  WAIT_BUCKETS,
  WARN_MINUTES_DEFAULT,
  channelLabel,
  chatName,
  phoneText,
  signsByDefault,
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
import { currentStandard, missingStandards, type ChatTemplate, type ChatTemplateCategory, type ChatTemplateStatus, type StandardTemplate, type TemplateField } from "@/domain/partners/office-chat-templates";
import type { OfficeDepartment } from "@/domain/partners/office-clients";
import { dateKey } from "@/lib/format";
import { knownNumbers, officeNumbers } from "./chat";
import { fieldsOwn, getOwn, listOfficePeople, listOwn, type PortalScope } from "./scope";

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
  /** Dá para ligar sem passar pela página da Meta outra vez. */
  authorized: boolean;
  /** Pede o código da confirmação em duas etapas. */
  needsPin?: boolean;
  contacts?: SyncState;
  history?: { state: SyncState; progress: number };
  health?: ChannelHealth;
  /** Quem ligou e quando. Ausentes: só foi achado na conta, e nunca ligado. */
  connectedByName?: string;
  connectedAt?: string;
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

/**
 * O que acontece ao ligar um número. codigo: ele já tem confirmação em duas etapas, e só o escritório sabe o código ·
 * autorizar: falta passar pela página da Meta outra vez.
 */
export type ConnectReply = { state: "ligado"; /** Dos modelos prontos, quantos a conta ainda não tem. */ templates: number } | { state: "codigo" | "autorizar"; message: string };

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

/** Meses de uso mostrados: o corrente e até cinco anteriores. */
const USE_MONTHS = 6;

/** Do mês corrente até o primeiro com uso: antes dele o número nem estava ligado. */
function useOf(months: readonly string[], usageIn: (month: string) => ChatUsage | undefined): MonthUse[] {
  const first = months.findLastIndex((m) => usageIn(m));
  return months.slice(0, Math.max(first, 0) + 1).map((m) => monthUse(m, usageIn(m)));
}

// ---------------------------------------------------------------------------
// Ajustes
// ---------------------------------------------------------------------------

export interface ChatSettingsView {
  /** O que vale agora: enquanto o escritório não escolhe, depende de quantas pessoas atendem. */
  sign: boolean;
  showRead: boolean;
  hours: DayHours[];
  closedOn: boolean;
  /** Os textos que o escritório escreveu; ausentes, vale o automático. */
  closedText?: string;
  menuOn: boolean;
  menuText?: string;
  menuDepartments: OfficeDepartment[];
  warnMinutes: number;
}

export interface SettingsHome {
  /** Quantos números o escritório pode ter ligados. */
  limit: number;
  /** Os do escritório, e os só achados na conta da Meta que ainda dá para ligar. */
  channels: ChannelView[];
  /** Uso de cada número que já foi ligado, do mês corrente para trás. */
  use: Record<string, MonthUse[]>;
  quickReplies: QuickReply[];
  settings: ChatSettingsView;
  /** Conversas pessoais de quem usa o celular do escritório: nada delas é guardado. */
  personal: { id: string; name: string; phone?: string }[];
}

export async function getSettingsHome(scope: PortalScope, limit: number): Promise<SettingsHome> {
  const month = monthOf(dateKey(new Date()));
  const months = Array.from({ length: USE_MONTHS }, (_, i) => addMonths(month, -i));
  const [known, usage, settings, team, personal] = await Promise.all([
    knownNumbers(scope),
    listOwn<ChatUsage>(COLLECTIONS.partnerChatUsage, scope, [["month", "in", months]]),
    getOwn<ChatSettings>(COLLECTIONS.partnerChatSettings, scope, scope.officeId),
    listOfficePeople(scope, ["ativo"]),
    fieldsOwn<Chat, "phone" | "username" | "name" | "savedName" | "profileName">(COLLECTIONS.partnerChats, scope, [["personal", "==", true]], ["phone", "username", "name", "savedName", "profileName"]),
  ]);
  const used = new Map(usage.map((u) => [`${u.channelId}|${u.month}`, u]));
  return {
    limit,
    channels: known.filter((c) => c.connectedAt || c.tokenSealed).map(channelView),
    use: Object.fromEntries(known.filter((c) => c.connectedAt).map((c) => [c.id, useOf(months, (m) => used.get(`${c.id}|${m}`))])),
    quickReplies: settings?.quickReplies ?? [],
    settings: {
      sign: settings?.sign ?? signsByDefault(team.filter((p) => p.membership.role !== "consulta").length),
      showRead: Boolean(settings?.showRead),
      hours: settings?.hours ?? DEFAULT_HOURS,
      closedOn: Boolean(settings?.closedOn),
      closedText: settings?.closedText,
      menuOn: Boolean(settings?.menuOn),
      menuText: settings?.menuText,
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
  /** Dos modelos prontos, os que faltam ou que a Meta recusou. */
  missing: StandardTemplate[];
  /** Há um número ligado para falar com a Meta. */
  ready: boolean;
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

/** Modelo pronto que não serve mais e já tem outro no lugar: na lista, só confundiria. */
const replaced = (rows: readonly ChatTemplate[], t: ChatTemplate): boolean => {
  const current = t.standard && (t.status === "recusado" || t.status === "desligado") && currentStandard(rows, t.standard);
  return Boolean(current) && current !== t;
};

/** Os modelos de cada conta da Meta em que o escritório tem número ligado. */
export async function getTemplateAccounts(scope: PortalScope): Promise<TemplateAccount[]> {
  const [channels, templates] = await Promise.all([officeNumbers(scope), listOwn<ChatTemplate>(COLLECTIONS.partnerChatTemplates, scope)]);
  const live = channels.filter((c) => c.status !== "desligado");
  return [...new Set(live.map((c) => c.wabaId))].map((account) => {
    const own = live.filter((c) => c.wabaId === account);
    const rows = templates.filter((t) => t.wabaId === account);
    const ready = own.find((c) => c.status === "ativo");
    return {
      channelId: (ready ?? own[0]).id,
      ready: Boolean(ready),
      labels: own.map(channelLabel),
      missing: missingStandards(rows),
      templates: rows
        .filter((t) => !replaced(rows, t))
        .map(templateView)
        .sort((a, b) => Number(!a.standard) - Number(!b.standard) || a.title.localeCompare(b.title, "pt-BR")),
      syncedAt: rows.map((t) => t.syncedAt).sort().at(-1),
    };
  });
}
