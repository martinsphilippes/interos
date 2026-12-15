/**
 * Eventos ERP → INTEROS (webhook `POST /api/webhooks/erp`, contrato v2 §eventos de saída). Módulo puro: leitura e
 * validação do envelope, rótulos e textos para o histórico do cliente e para a administração.
 *
 * Envelope (ordem exata das chaves no ERP): `{ type, companyId, at, data, eventId }`, com `eventId =
 * "<type>:<companyId>:<at>"` estável entre as novas tentativas do ERP (a mesma entrega pode chegar mais de uma vez).
 * A assinatura `X-ERP-Signature: t=<unix>,v1=<hex>` (HMAC-SHA256 de `${t}.${corpo bruto}`) é conferida antes daqui.
 */

import { dateKey } from "@/lib/format";

/** Endereço do webhook no INTEROS (o ERP o recebe em INTEROS_EVENTS_URL). */
export const ERP_EVENTS_WEBHOOK_PATH = "/api/webhooks/erp";

export const ERP_EVENT_TYPES = ["license.applied", "license.rejected", "license.transition", "upsell.requested", "limit.reached", "sync.stale"] as const;
export type ErpEventType = (typeof ERP_EVENT_TYPES)[number];

export const ERP_EVENT_LABELS: Record<ErpEventType, string> = {
  "license.applied": "Licença aplicada",
  "license.rejected": "Licença recusada",
  "license.transition": "Mudança automática de módulos",
  "upsell.requested": "Pedido de módulo no ERP",
  "limit.reached": "Limite do contrato atingido",
  "sync.stale": "ERP sem licença nova há dias",
};

export const ERP_LIMIT_LABELS: Record<string, string> = {
  users: "usuários",
  devices: "dispositivos (terminais)",
  branches: "filiais",
  fiscalDocumentsPerMonth: "documentos fiscais no mês",
};

/** Situação do registro de um evento recebido. */
export type ErpInboundStatus = "processando" | "processado" | "ignorado" | "falhou";

export const ERP_INBOUND_STATUS_LABELS: Record<ErpInboundStatus, string> = {
  processando: "Processando",
  processado: "Processado",
  ignorado: "Ignorado",
  falhou: "Falhou",
};

export interface ErpInboundEvent {
  /** Tipo informado pelo ERP (pode ser um tipo novo que o INTEROS ainda não trata). */
  type: string;
  known: boolean;
  erpCompanyId: string;
  /** Instante do evento no ERP (ISO). */
  at: string;
  eventId: string;
  data: Record<string, unknown>;
}

const ERP_ID = /^[A-Za-z0-9_-]{1,64}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Valida o envelope. Tipo desconhecido é aceito (registrado e ignorado) para não fazer o ERP repetir à toa. */
export function parseErpEvent(raw: unknown): { ok: true; event: ErpInboundEvent } | { ok: false; error: string } {
  if (!isRecord(raw)) return { ok: false, error: "Corpo do evento não é um objeto." };
  const { type, companyId, at, eventId, data } = raw;
  if (typeof type !== "string" || !/^[a-z][a-z0-9_.-]{1,60}$/.test(type)) return { ok: false, error: "Tipo do evento inválido." };
  if (typeof companyId !== "string" || !ERP_ID.test(companyId)) return { ok: false, error: "Empresa do evento inválida." };
  if (typeof at !== "string" || Number.isNaN(Date.parse(at))) return { ok: false, error: "Data do evento inválida." };
  if (typeof eventId !== "string" || eventId.length < 8 || eventId.length > 200) return { ok: false, error: "Identificador do evento inválido." };
  if (data !== undefined && data !== null && !isRecord(data)) return { ok: false, error: "Dados do evento inválidos." };
  return { ok: true, event: { type, known: (ERP_EVENT_TYPES as readonly string[]).includes(type), erpCompanyId: companyId, at, eventId, data: isRecord(data) ? data : {} } };
}

/** `a` é do mesmo instante que `b` ou depois. Datas do ERP comparam pelo tempo, não pelo texto ("Z", milissegundos, fuso). */
export function atOrAfter(a: string, b: string): boolean {
  return Date.parse(a) >= Date.parse(b);
}

/**
 * Folga para a diferença de relógio entre o ERP e o INTEROS, a mesma da assinatura (±5 min): na criação pelo INTEROS,
 * o vínculo é gravado segundos depois de o ERP criar a empresa, e o primeiro aviso pode vir carimbado antes disso.
 */
export const ERP_EVENT_CLOCK_SKEW_MS = 5 * 60_000;

/**
 * Aviso de antes do vínculo ativo: entrega atrasada (o ERP repete por horas) de quando a empresa ainda não era deste
 * cliente, antes de vincular ou num vínculo anterior, já encerrado. Vínculo sem data válida: o aviso segue normalmente.
 */
export function isBeforeLink(eventAt: string, linkedAt: string): boolean {
  const at = Date.parse(eventAt);
  const linked = Date.parse(linkedAt);
  if (Number.isNaN(at) || Number.isNaN(linked)) return false;
  return at < linked - ERP_EVENT_CLOCK_SKEW_MS;
}

const num =(v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Versão da licença citada pelo evento (aplicada/recusada/transição). */
export function eventLicenseVersion(event: Pick<ErpInboundEvent, "data">): number | null {
  const v = num(event.data.licenseVersion);
  return v !== null && Number.isInteger(v) && v > 0 ? v : null;
}

/** Itens recusados (código e mensagem do ERP). */
export function rejectedItemsOf(event: Pick<ErpInboundEvent, "data">): { code: string; message: string }[] {
  const items = Array.isArray(event.data.rejectedItems) ? event.data.rejectedItems : [];
  return items.filter(isRecord).map((i) => ({ code: text(i.code) ?? "?", message: text(i.message) ?? text(i.reason) ?? "recusado" }));
}

/** Pedido de módulo feito por alguém da empresa no ERP ("Solicitar contratação"). */
export function moduleRequestOf(event: Pick<ErpInboundEvent, "data">): { requestId: string | null; code: string | null; module: string | null; name: string | null } {
  return { requestId: text(event.data.requestId), code: text(event.data.code), module: text(event.data.module), name: text(event.data.name) };
}

/** Limite atingido: tipo, uso e limite (e o mês, para documentos fiscais). */
export function limitOf(event: Pick<ErpInboundEvent, "data">): { kind: string; label: string; used: number | null; limit: number | null; month: string | null; blocking: boolean } {
  const kind = text(event.data.kind) ?? "desconhecido";
  return { kind, label: ERP_LIMIT_LABELS[kind] ?? kind, used: num(event.data.used), limit: num(event.data.limit), month: text(event.data.month), blocking: event.data.blocking !== false && kind !== "fiscalDocumentsPerMonth" };
}

/** Ação do ERP → [antes, depois]: o ERP só manda a mudança quando o estado do módulo de fato vira. */
const TRANSITION_ACTIONS: Record<string, [string, string]> = { enable: ["desligado", "ligado"], disable: ["ligado", "desligado"] };

/**
 * Mudanças de uma transição automática (fim de teste, ativação ou suspensão agendada, fim de vigência). O ERP manda as
 * mudanças do próprio runtime (`{ module, action: "enable" | "disable" }`, chave interna do módulo no ERP); aceita
 * também `{ code, from, to }` se o formato evoluir.
 */
export function transitionChangesOf(event: Pick<ErpInboundEvent, "data">): { code: string; from: string | null; to: string | null }[] {
  const changes = Array.isArray(event.data.changes) ? event.data.changes : [];
  return changes.filter(isRecord).map((c) => {
    const action = text(c.action);
    const known = action ? TRANSITION_ACTIONS[action] : undefined;
    return { code: text(c.code) ?? text(c.unit) ?? text(c.module) ?? "?", from: text(c.from) ?? known?.[0] ?? null, to: text(c.to) ?? known?.[1] ?? action };
  });
}

/** Mudanças no formato "de → para" do histórico do cliente (`payload.changes`), como nas alterações feitas pelo INTEROS. */
export function transitionChangeMap(changes: { code: string; from: string | null; to: string | null }[]): Record<string, { from: string; to: string }> {
  return Object.fromEntries(changes.map((c) => [c.code, { from: c.from ?? "—", to: c.to ?? "—" }]));
}

const COMPANY_STATE_LABELS: Record<string, string> = {
  active: "ativa",
  trial: "em teste",
  suspended: "suspensa",
  read_only: "somente leitura",
  expired: "expirada",
  inactive: "inativa",
  cancelled: "cancelada",
};

/** Situação da empresa informada pelo ERP numa transição, em português (valor desconhecido segue como veio). */
export function companyStateLabel(state: string | null): string | null {
  return state ? COMPANY_STATE_LABELS[state] ?? state : null;
}

const UNIT_STATE_LABELS: Record<string, string> = {
  active: "ativo",
  trial: "em teste",
  activation_scheduled: "ativação agendada",
  suspension_scheduled: "desligamento agendado",
  suspended: "suspenso",
  inactive: "desligado",
  expired: "expirado",
  read_only: "somente leitura",
};

/** Unidade cujo estado, aviso ou acesso mudou numa transição (`units`, ERP desde 12/12/2026). */
export interface ErpTransitionUnit {
  /** Código comercial da unidade (07.01); a chave interna do ERP quando o código não vier. */
  code: string;
  module: string | null;
  on: boolean | null;
  state: string | null;
  notice: string | null;
}

/**
 * Unidades da transição, já com o estado novo. Vêm também quando nada liga nem desliga: o teste que vence e entra na
 * carência continua ligado, e só o aviso muda ("Teste vencido em …: carência até …").
 */
export function transitionUnitsOf(event: Pick<ErpInboundEvent, "data">): ErpTransitionUnit[] {
  const units = Array.isArray(event.data.units) ? event.data.units : [];
  return units.filter(isRecord).map((u) => ({
    code: text(u.code) ?? text(u.unit) ?? text(u.module) ?? "?",
    module: text(u.module),
    on: typeof u.on === "boolean" ? u.on : null,
    state: text(u.state),
    notice: text(u.notice),
  }));
}

/** Aviso da empresa na transição (vigência ou teste da empresa vencidos, na carência). */
export function transitionCompanyNoticeOf(event: Pick<ErpInboundEvent, "data">): string | null {
  return text(event.data.companyNotice);
}

const SUMMARY_MAX = 8;
const NOTICES_MAX = 4;

/**
 * Texto da linha "Mudança automática de módulos no ERP" no histórico do cliente, em partes separadas por " · ":
 * o que ligou ou desligou; os avisos das unidades (mesmo aviso em várias unidades vira uma parte só); a unidade que
 * mudou sem ligar, sem desligar e sem aviso, com o estado novo; o aviso e a situação da empresa. Com `changes` vazio
 * (teste vencido na carência), o aviso da unidade é o conteúdo da linha. null quando o ERP não mandou nada disso.
 */
export function transitionDescription(event: Pick<ErpInboundEvent, "data">): string | null {
  const changes = transitionChangesOf(event);
  const units = transitionUnitsOf(event);
  const companyNotice = transitionCompanyNoticeOf(event);
  const companyState = text(event.data.companyState);
  const parts: string[] = [];

  const summary = changes.slice(0, SUMMARY_MAX).map((c) => `${c.code}${c.to ? ` ${c.to}` : ""}`);
  if (summary.length) parts.push(`${summary.join(", ")}${changes.length > summary.length ? "…" : ""}`);

  const byNotice = new Map<string, string[]>();
  for (const u of units) if (u.notice) byNotice.set(u.notice, [...(byNotice.get(u.notice) ?? []), u.code]);
  const notices = [...byNotice].map(([notice, codes]) => `${codes.join(", ")}: ${notice}`);
  parts.push(...notices.slice(0, NOTICES_MAX));
  if (notices.length > NOTICES_MAX) parts.push(`mais ${notices.length - NOTICES_MAX} aviso(s)`);

  const changed = new Set(changes.map((c) => c.code));
  const silent = units.filter((u) => !u.notice && !changed.has(u.code) && u.state);
  if (silent.length) parts.push(silent.slice(0, SUMMARY_MAX).map((u) => `${u.code} ${UNIT_STATE_LABELS[u.state as string] ?? u.state}`).join(", ") + (silent.length > SUMMARY_MAX ? "…" : ""));

  if (companyNotice) parts.push(`aviso da empresa: ${companyNotice}`);
  if (companyState) parts.push(`situação da empresa: ${companyStateLabel(companyState)}`);
  return parts.length ? parts.join(" · ") : null;
}

/**
 * Mês de referência (AAAA-MM) de um instante em São Paulo, para não repetir a mesma tarefa de limite no mês. O ERP
 * manda o instante em UTC: depois das 21h do último dia, o texto já seria o mês seguinte.
 */
export function monthOf(iso: string): string {
  return dateKey(iso).slice(0, 7);
}
