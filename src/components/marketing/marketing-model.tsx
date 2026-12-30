/**
 * Tipos, rótulos e helpers PUROS do módulo de Marketing, compartilhados entre servidor (queries) e
 * Client Components. Sem acesso ao banco e sem React aqui.
 */
import type { Campaign, Communication, Lead, LeadStatus, LeadTemperature, Prospect, ProspectList } from "@/domain/types";
import type { DepartmentKey } from "@/domain/constants";
import { dateKey, formatDateKey } from "@/lib/format";
import { segmentLabel } from "@/server/clients/schemas";
import { periodFromKey, shortPeriodLabel } from "@/server/kpis/period";
import { monthName } from "@/server/kpis/period-text";
import type { LeadScoreResult, MqlGateResult } from "@/server/marketing/scoring";

// ---------------------------------------------------------------------------
// Rótulos
// ---------------------------------------------------------------------------

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  novo: "Novo",
  em_contato: "Em contato",
  qualificado: "Qualificado (MQL)",
  convertido: "Convertido",
  desqualificado: "Desqualificado",
};
/** Colunas do funil no kanban; "desqualificado" fica separado no fim. */
export const LEAD_FUNNEL: LeadStatus[] = ["novo", "em_contato", "qualificado", "convertido"];
export const LEAD_STATUSES: LeadStatus[] = [...LEAD_FUNNEL, "desqualificado"];

export const TEMPERATURE_LABELS: Record<LeadTemperature, string> = { quente: "Quente", morno: "Morno", frio: "Frio" };
export const TEMPERATURES: LeadTemperature[] = ["quente", "morno", "frio"];
/** Cores de série (tema escuro: laranja, âmbar, azul) para gráficos de temperatura. */
export const TEMPERATURE_COLORS: Record<LeadTemperature, string> = { quente: "var(--color-brand)", morno: "var(--color-warning)", frio: "var(--color-info)" };

export const CAMPAIGN_STATUS_LABELS: Record<Campaign["status"], string> = { planejada: "Planejada", ativa: "Ativa", pausada: "Pausada", encerrada: "Encerrada" };
export const CAMPAIGN_CHANNELS: { value: string; label: string }[] = [
  { value: "anuncio", label: "Anúncios (Meta)" },
  { value: "google_ads", label: "Google Ads" },
  { value: "instagram", label: "Instagram" },
  { value: "tiktok", label: "TikTok" },
  { value: "site", label: "Site" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "email", label: "E-mail marketing" },
  { value: "indicacao", label: "Indicação" },
  { value: "contador", label: "Contadores parceiros" },
  { value: "parceiro", label: "Parceiros" },
  { value: "evento", label: "Evento / feira" },
  { value: "outro", label: "Outro" },
];
export function campaignChannelLabel(value: string | undefined): string {
  return CAMPAIGN_CHANNELS.find((c) => c.value === value)?.label ?? value ?? "—";
}

export const PROSPECT_STATUS_LABELS: Record<Prospect["status"], string> = {
  novo: "Novo",
  tentativa: "Em tentativa",
  contatado: "Contatado",
  respondeu: "Interessado",
  convertido: "Convertido",
  descartado: "Descartado",
};
export const PROSPECT_LIST_STATUS_LABELS: Record<ProspectList["status"], string> = { ativa: "Ativa", pausada: "Pausada", encerrada: "Encerrada" };

/**
 * Segmento da lista de prospecção para exibir: o código do cadastro de clientes vira o rótulo ("farmacia" →
 * "Farmácia", "supermercado" → "Supermercado"); texto livre digitado na lista fica como está, com inicial maiúscula.
 */
export function prospectSegmentLabel(value: string | undefined | null): string | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  const known = segmentLabel(raw);
  return known !== raw ? known : raw.charAt(0).toLocaleUpperCase("pt-BR") + raw.slice(1);
}

export const CONTACT_CHANNEL_LABELS = { ligacao: "Ligação", whatsapp: "WhatsApp", email: "E-mail" } as const;
export type ContactChannel = keyof typeof CONTACT_CHANNEL_LABELS;
export const ATTEMPT_RESULT_LABELS = { sem_resposta: "Sem resposta", respondeu: "Respondeu", interessado: "Interessado", descartado: "Descartado" } as const;
export type AttemptResult = keyof typeof ATTEMPT_RESULT_LABELS;

export const COMMUNICATION_CHANNEL_LABELS: Record<Communication["channel"], string> = { whatsapp: "WhatsApp", email: "E-mail", voip: "Ligação", interno: "Interno", instagram: "Instagram", messenger: "Messenger", telegram: "Telegram", chat: "Chat do site" };

// ---------------------------------------------------------------------------
// Período
// ---------------------------------------------------------------------------

export type PeriodKey = "mes" | "30d" | "90d" | "ano";
export const PERIOD_OPTIONS: { value: PeriodKey; label: string }[] = [
  { value: "mes", label: "Mês atual" },
  { value: "30d", label: "Últimos 30 dias" },
  { value: "90d", label: "Últimos 90 dias" },
  { value: "ano", label: "Ano atual" },
];

/**
 * Período padrão da Visão Geral de Marketing (sem `?periodo=`): últimos 30 dias, janela móvel. Com "Mês atual" como
 * padrão, todo dia 1 a tela abria com o período 01/MM a 01/MM: zero leads, gráficos vazios e "-100%" em vermelho
 * contra um único dia anterior, até o primeiro lead do mês chegar. A janela móvel compara 30 dias com os 30 anteriores
 * em qualquer dia do mês; "Mês atual" continua disponível no seletor (?periodo=mes).
 */
export const DEFAULT_OVERVIEW_PERIOD: PeriodKey = "30d";

/** `fallback` é o período quando o valor está ausente ou é inválido ("mes" para filtros explícitos e chamadores antigos). */
export function parsePeriod(value: string | undefined | null, fallback: PeriodKey = "mes"): PeriodKey {
  return PERIOD_OPTIONS.some((p) => p.value === value) ? (value as PeriodKey) : fallback;
}

export interface PeriodRange {
  key: PeriodKey;
  label: string;
  /** Datas AAAA-MM-DD (fuso de São Paulo), inclusivas. */
  startKey: string;
  endKey: string;
  /** Agrupamento dos gráficos de evolução. */
  bucket: "dia" | "semana";
}

export function periodRange(key: PeriodKey, now: Date = new Date()): PeriodRange {
  const endKey = dateKey(now);
  const [y, m] = endKey.split("-");
  const daysBack = (n: number) => dateKey(new Date(now.getTime() - n * 86_400_000));
  const label = PERIOD_OPTIONS.find((p) => p.value === key)?.label ?? "";
  switch (key) {
    case "30d":
      return { key, label, startKey: daysBack(29), endKey, bucket: "dia" };
    case "90d":
      return { key, label, startKey: daysBack(89), endKey, bucket: "semana" };
    case "ano":
      return { key, label, startKey: `${y}-01-01`, endKey, bucket: "semana" };
    default:
      return { key: "mes", label, startKey: `${y}-${m}-01`, endKey, bucket: "dia" };
  }
}

export function inPeriod(iso: string | undefined | null, range: Pick<PeriodRange, "startKey" | "endKey">): boolean {
  if (!iso) return false;
  const key = dateKey(iso);
  return key >= range.startKey && key <= range.endKey;
}

const DAY_MS = 86_400_000;
const pad2 = (n: number) => String(n).padStart(2, "0");

function shiftKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Último dia (1–31) do mês `month` (1–12) de `year`. */
function lastDayOf(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Período de comparação dos indicadores da Visão Geral (regra "comparar só o comparável"). "Mês atual" e "Ano atual"
 * terminam hoje: comparam com o mesmo trecho do mês/ano anterior (1 a 15/dez contra 1 a 15/nov; 1/jan a 15/dez contra
 * 1/jan a 15/dez do ano anterior), e não com os N dias imediatamente antes (16 a 30/nov). As janelas móveis comparam
 * com os mesmos N dias imediatamente antes.
 */
export function previousPeriodRange(range: Pick<PeriodRange, "key" | "startKey" | "endKey">): { startKey: string; endKey: string } {
  const [y, m, d] = range.endKey.split("-").map(Number);
  if (range.key === "mes") {
    const py = m === 1 ? y - 1 : y;
    const pm = m === 1 ? 12 : m - 1;
    return { startKey: `${py}-${pad2(pm)}-01`, endKey: `${py}-${pad2(pm)}-${pad2(Math.min(d, lastDayOf(py, pm)))}` };
  }
  if (range.key === "ano") return { startKey: `${y - 1}-01-01`, endKey: `${y - 1}-${pad2(m)}-${pad2(Math.min(d, lastDayOf(y - 1, m)))}` };
  const days = Math.round((Date.parse(`${range.endKey}T00:00:00Z`) - Date.parse(`${range.startKey}T00:00:00Z`)) / DAY_MS) + 1;
  const prevEnd = shiftKey(range.startKey, -1);
  return { startKey: shiftKey(prevEnd, -(days - 1)), endKey: prevEnd };
}

/** Rótulo curto do período de comparação, para "vs. …": "1 a 15/nov", "02/10 a 31/10", "2025 até 15/12". */
export function previousRangeLabel(range: Pick<PeriodRange, "key">, previous: { startKey: string; endKey: string }): string {
  if (range.key === "ano") return `${previous.startKey.slice(0, 4)} até ${formatDateKey(previous.endKey, "dd/MM")}`;
  const period = periodFromKey(`${previous.startKey}_${previous.endKey}`);
  return period ? shortPeriodLabel(period) : `${formatDateKey(previous.startKey, "dd/MM")} a ${formatDateKey(previous.endKey, "dd/MM")}`;
}

/** Janela do período em texto corrido, para os cartões: "em dezembro", "nos últimos 30 dias", "em 2026". */
export function rangePhrase(range: Pick<PeriodRange, "key" | "endKey">, now: Date = new Date()): string {
  switch (range.key) {
    case "30d":
      return "nos últimos 30 dias";
    case "90d":
      return "nos últimos 90 dias";
    case "ano":
      return `em ${range.endKey.slice(0, 4)}`;
    default:
      return `em ${monthName(range.endKey.slice(0, 7), now)}`;
  }
}

/**
 * Investimento por lead: investimento das campanhas no período ÷ todos os leads captados no período (de qualquer
 * origem, com os marcados como duplicados), a regra do indicador "Custo por lead (CPL)" do motor (chave `cpl` em
 * src/server/kpis/formulas.ts). Os leads sem campanha (orgânicos, indicação, cadastro manual) também entram no divisor:
 * enquanto o negócio não decide outra regra, a Visão Geral e o motor usam uma só. `value` é null sem investimento ou
 * sem lead captado.
 */
export function costPerLead(spend: number, capturedLeads: number): { value: number | null; leads: number; spend: number } {
  return { value: spend > 0 && capturedLeads > 0 ? spend / capturedLeads : null, leads: capturedLeads, spend };
}

// ---------------------------------------------------------------------------
// Filtros de leads (URL)
// ---------------------------------------------------------------------------

export type LeadSort = "score" | "data";
export type LeadView = "lista" | "kanban";

export interface LeadFilters {
  q?: string;
  status?: LeadStatus[];
  temperature?: LeadTemperature;
  origin?: string;
  /** Id da campanha, ou "qualquer" (lead de alguma campanha) ou "ativas" (de campanha ativa). */
  campaignId?: string;
  /** Id do responsável ou "nenhum" (sem responsável). */
  ownerId?: string;
  period?: PeriodKey;
  /** Data usada pelo filtro de período: criação (padrão) ou qualificação (MQLs). */
  dateField?: "criacao" | "qualificacao";
  noContact?: boolean;
  possibleDuplicate?: boolean;
  /** Próxima ação vencida ou sem responsável (tabela "precisam de ação"). */
  needsAction?: boolean;
  sort?: LeadSort;
  view?: LeadView;
}

type RawParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseLeadFilters(params: RawParams): LeadFilters {
  const status = first(params.status)
    ?.split(",")
    .filter((s): s is LeadStatus => (LEAD_STATUSES as string[]).includes(s));
  const temperature = first(params.temperatura);
  const period = first(params.periodo);
  return {
    q: first(params.q)?.trim() || undefined,
    status: status && status.length > 0 ? status : undefined,
    temperature: TEMPERATURES.includes(temperature as LeadTemperature) ? (temperature as LeadTemperature) : undefined,
    origin: first(params.origem) || undefined,
    campaignId: first(params.campanha) || undefined,
    ownerId: first(params.responsavel) || undefined,
    period: period ? parsePeriod(period) : undefined,
    dateField: first(params.data) === "qualificacao" ? "qualificacao" : undefined,
    noContact: first(params.semContato) === "1" || undefined,
    possibleDuplicate: first(params.duplicidade) === "1" || undefined,
    needsAction: first(params.acao) === "1" || undefined,
    sort: first(params.ordenar) === "data" ? "data" : undefined,
    view: first(params.view) === "kanban" ? "kanban" : undefined,
  };
}

/** Serializa filtros para a URL de /marketing/leads (drill-down dos indicadores). */
export function leadsHref(filters: LeadFilters): string {
  const p = new URLSearchParams();
  if (filters.q) p.set("q", filters.q);
  if (filters.status?.length) p.set("status", filters.status.join(","));
  if (filters.temperature) p.set("temperatura", filters.temperature);
  if (filters.origin) p.set("origem", filters.origin);
  if (filters.campaignId) p.set("campanha", filters.campaignId);
  if (filters.ownerId) p.set("responsavel", filters.ownerId);
  if (filters.period) p.set("periodo", filters.period);
  if (filters.dateField === "qualificacao") p.set("data", "qualificacao");
  if (filters.noContact) p.set("semContato", "1");
  if (filters.possibleDuplicate) p.set("duplicidade", "1");
  if (filters.needsAction) p.set("acao", "1");
  if (filters.sort === "data") p.set("ordenar", "data");
  if (filters.view === "kanban") p.set("view", "kanban");
  const qs = p.toString();
  return qs ? `/marketing/leads?${qs}` : "/marketing/leads";
}

// ---------------------------------------------------------------------------
// Tipos de visão (servidor → cliente)
// ---------------------------------------------------------------------------

export interface UserOption {
  id: string;
  name: string;
  avatarUrl?: string;
  departmentId?: DepartmentKey;
}

export interface MarketingOptions {
  users: UserOption[];
  sellers: UserOption[];
  sources: { key: string; name: string }[];
  campaigns: { id: string; name: string; status: Campaign["status"] }[];
  products: { id: string; name: string; category: string }[];
}

/** Valores especiais do filtro de campanha (?campanha=): leads de alguma campanha e de campanhas ativas (cartões de Campanhas). */
export const ANY_CAMPAIGN = "qualquer";
export const ACTIVE_CAMPAIGNS = "ativas";

export interface LeadListItem extends Lead {
  ownerName?: string;
  campaignName?: string;
  /** Situação da campanha do lead (filtro "Campanhas ativas"). */
  campaignStatus?: Campaign["status"];
  originName: string;
  possibleDuplicate: boolean;
  /** Nunca contatado e criado há mais de 24h. */
  noContact: boolean;
  /** Próxima ação vencida. */
  overdue: boolean;
}

export interface LeadListResult {
  items: LeadListItem[];
  total: number;
  countsByStatus: Record<LeadStatus, number>;
}

export interface LeadTimelineItem {
  id: string;
  type: string;
  title: string;
  description?: string;
  actorName: string;
  occurredAt: string;
}

export interface LeadDetail {
  lead: LeadListItem;
  score: LeadScoreResult;
  gate: MqlGateResult;
  duplicates: { id: string; name: string; company?: string; status: LeadStatus; reasons: string[] }[];
  duplicateOf?: { id: string; name: string; company?: string };
  client?: { id: string; tradeName: string; status: string };
  opportunity?: { id: string; title: string; stage: string; ownerName?: string };
  history: LeadTimelineItem[];
}

export interface OverviewStat {
  value: number;
  href: string;
}

export interface MarketingOverview {
  range: PeriodRange;
  leads: OverviewStat;
  mqls: OverviewStat;
  disqualified: OverviewStat;
  /** Frações 0–1 (null quando não há base). */
  leadToMql: number | null;
  leadToMqlHref: string;
  mqlToOpportunity: number | null;
  mqlToOpportunityHref: string;
  investment: number;
  cpl: number | null;
  noContact24h: OverviewStat;
  byOrigin: { key: string; name: string; leads: number; href: string }[];
  byCampaign: { id: string; name: string; leads: number; href: string }[];
  byTemperature: { key: LeadTemperature; name: string; leads: number; href: string }[];
  evolution: { key: string; label: string; leads: number; mqls: number }[];
  needsAction: (LeadListItem & { reasons: string[] })[];
}

export interface CampaignRow extends Campaign {
  ownerName?: string;
  leads: number;
  mqls: number;
  cpl: number | null;
  conversion: number | null;
}

export interface ProspectListRow extends ProspectList {
  ownerName?: string;
  campaignName?: string;
  /** worked = contatos com ao menos uma tentativa; meetings = interessados com ação agendada ou oportunidade. */
  computed: ProspectList["totals"] & { pending: number; converted: number; worked: number; interested: number; meetings: number };
  /** Dono da lista + responsáveis pelos contatos. */
  responsibleNames: string[];
}

export interface ProspectRowItem extends Prospect {
  ownerName?: string;
  overdue: boolean;
}

export interface ProspectListDetail {
  list: ProspectListRow;
  prospects: ProspectRowItem[];
  dashboard: { contacts: number; attempts: number; reached: number; responses: number; opportunities: number; leads: number; conversion: number | null; responseRate: number | null };
  byOwner: { ownerId: string; ownerName: string; contacts: number; attempts: number; responses: number; conversions: number; conversion: number | null }[];
}

export interface InboxMessage {
  id: string;
  channel: Communication["channel"];
  body?: string;
  receivedAt: string;
  clientId?: string;
  clientName?: string;
  leadId?: string;
  leadName?: string;
  from?: string;
  assigneeId?: string;
  assigneeName?: string;
  replied: boolean;
  /** Conversa da Central a que a mensagem pertence (situação, fila e responsável de lá). */
  conversation?: { id: string; number: string; open: boolean; statusLabel: string; queueName?: string; assigneeId?: string; assigneeName?: string };
}

export interface InboxData {
  messages: InboxMessage[];
  newLeads: LeadListItem[];
}
