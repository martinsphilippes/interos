/**
 * Conferência do histórico de licença do ERP com o que o INTEROS enviou (auditoria; passo 5 da rodada final com o ERP,
 * §11.5 do roteiro dele). O ERP não tem tela desse histórico e a credencial de licenças só existe no INTEROS: a lista
 * sai daqui.
 *
 * - Retrato recebido pelo ERP (`kind: "snapshot"`; linhas antigas vêm sem `kind`): casa pelo Event-Id com a alteração
 *   do INTEROS que o enviou (o Event-Id é o id da alteração) e confere a versão e a situação (applied = aplicada,
 *   rejected = recusada, stale = conflito de versão).
 * - Envio do INTEROS sem linha no ERP também aparece: o ERP nunca registrou, ou o envio ainda não chegou.
 * - Transição local (`kind: "transition"`: fim de teste, agendamento, vigência) repete a versão aplicada, sem Event-Id.
 *   Casa com o aviso `license.transition` recebido pela instância: mesma versão e a hora mais próxima, até 10 minutos
 *   (duas transições podem repetir a versão, como no D+1 e no D+2 da rodada).
 *
 * Puro: o servidor lê o ERP e o banco e entrega as três listas.
 */
import { formatDate } from "@/lib/format";
import { transitionDescription } from "./events";
import { ERP_CHANGE_STATUS_LABELS, type ErpChangeRequest, type ErpChangeStatus } from "./types";

/** Linha de `GET …/license/history` como o ERP manda (campos abertos: o formato pode crescer). */
export interface ErpHistoryEntry {
  kind?: string;
  licenseVersion?: number;
  status?: string;
  source?: string;
  at?: string;
  eventId?: string | null;
  [key: string]: unknown;
}

/** Aviso `license.transition` recebido pela instância (registro em erp_events). */
export interface ErpReceivedTransition {
  id: string;
  /** Hora do aviso no ERP. */
  at: string;
  /** Hora em que a instância recebeu. */
  receivedAt: string;
  licenseVersion: number | null;
}

export type ErpHistoryCheck = "confere" | "diverge" | "so_no_erp" | "so_no_interos" | "aviso_recebido" | "aviso_nao_recebido";

export const ERP_HISTORY_CHECK_LABELS: Record<ErpHistoryCheck, string> = {
  confere: "Confere",
  diverge: "Diverge",
  so_no_erp: "Só no ERP",
  so_no_interos: "Só no INTEROS",
  aviso_recebido: "Aviso recebido",
  aviso_nao_recebido: "Aviso não recebido",
};

/** O que pede atenção na conferência. */
export const ERP_HISTORY_CHECK_OK: Record<ErpHistoryCheck, boolean> = {
  confere: true,
  diverge: false,
  so_no_erp: false,
  so_no_interos: false,
  aviso_recebido: true,
  aviso_nao_recebido: false,
};

export interface ErpHistoryCheckRow {
  /** snapshot = versão recebida pelo ERP; transition = mudança automática na data; interos = envio sem linha no ERP. */
  kind: "snapshot" | "transition" | "interos";
  at: string | null;
  licenseVersion: number | null;
  /** Situação no ERP (applied, rejected, stale) e origem (push, local), como vieram. */
  erpStatus: string | null;
  source: string | null;
  eventId: string | null;
  check: ErpHistoryCheck;
  /** O que diverge, ou o que a transição mudou. */
  detail: string | null;
  changeId: string | null;
  interosStatus: ErpChangeStatus | null;
  /** Hora em que a instância recebeu o aviso da transição. */
  receivedAt: string | null;
}

export interface ErpHistoryCheckSummary {
  snapshots: number;
  confere: number;
  diverge: number;
  soNoErp: number;
  soNoInteros: number;
  transitions: number;
  avisosRecebidos: number;
  /** Nada pede atenção. */
  ok: boolean;
}

/** Situação do ERP → situação da alteração no INTEROS. */
const STATUS_BY_ERP: Record<string, ErpChangeStatus> = { applied: "aplicada", rejected: "recusada", stale: "conflito" };
const ERP_STATUS_LABELS: Record<string, string> = { applied: "aplicada", rejected: "recusada", stale: "versão antiga" };
const SOURCE_LABELS: Record<string, string> = { push: "envio", local: "transição no ERP" };
/** Alterações que chegaram, ou podem ter chegado, ao ERP. As outras nunca foram enviadas. */
const SENT: ReadonlySet<ErpChangeStatus> = new Set<ErpChangeStatus>(["enviando", "falhou", "aplicada", "recusada", "conflito"]);
/** O ERP devolve no máximo as 100 versões mais recentes. */
const ERP_HISTORY_LIMIT = 100;
const TRANSITION_MATCH_MS = 10 * 60_000;

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function ms(iso: string | null): number {
  const t = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(t) ? t : Number.NaN;
}

export function erpHistoryStatusLabel(status: string | null): string {
  return status ? (ERP_STATUS_LABELS[status] ?? status) : "—";
}

export function erpHistorySourceLabel(source: string | null): string {
  return source ? (SOURCE_LABELS[source] ?? source) : "—";
}

export function checkLicenseHistory(
  history: readonly ErpHistoryEntry[],
  changes: readonly ErpChangeRequest[],
  received: readonly ErpReceivedTransition[],
): { rows: ErpHistoryCheckRow[]; summary: ErpHistoryCheckSummary } {
  const licenseChanges = changes.filter((c) => c.kind === "licenca" && c.licenseVersion !== null);
  const byId = new Map(licenseChanges.map((c) => [c.id, c]));
  const matched = new Set<string>();
  const usedEvents = new Set<string>();
  const rows: ErpHistoryCheckRow[] = [];
  const snapshotVersions: number[] = [];

  for (const h of history) {
    const version = typeof h.licenseVersion === "number" ? h.licenseVersion : null;
    const at = str(h.at);
    const erpStatus = str(h.status);
    const source = str(h.source);

    if (h.kind === "transition") {
      const t = ms(at);
      let best: ErpReceivedTransition | null = null;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (const e of received) {
        if (usedEvents.has(e.id) || e.licenseVersion !== version) continue;
        const distance = Math.abs(ms(e.at) - t);
        if (distance <= TRANSITION_MATCH_MS && distance < bestDistance) {
          best = e;
          bestDistance = distance;
        }
      }
      if (best) usedEvents.add(best.id);
      rows.push({
        kind: "transition",
        at,
        licenseVersion: version,
        erpStatus,
        source,
        eventId: null,
        check: best ? "aviso_recebido" : "aviso_nao_recebido",
        detail: transitionDescription({ data: h }),
        changeId: null,
        interosStatus: null,
        receivedAt: best?.receivedAt ?? null,
      });
      continue;
    }

    if (version !== null) snapshotVersions.push(version);
    const eventId = str(h.eventId);
    const change = eventId ? byId.get(eventId) : undefined;
    if (!change) {
      rows.push({
        kind: "snapshot",
        at,
        licenseVersion: version,
        erpStatus,
        source,
        eventId,
        check: "so_no_erp",
        detail: eventId ? "Nenhuma alteração do INTEROS com este Event-Id neste ambiente." : "Versão sem Event-Id.",
        changeId: null,
        interosStatus: null,
        receivedAt: null,
      });
      continue;
    }
    matched.add(change.id);
    const problems: string[] = [];
    if (change.licenseVersion !== version) problems.push(`no INTEROS é a versão ${change.licenseVersion}`);
    if ((erpStatus ? STATUS_BY_ERP[erpStatus] : undefined) !== change.status) problems.push(`no INTEROS: ${ERP_CHANGE_STATUS_LABELS[change.status]}`);
    rows.push({
      kind: "snapshot",
      at,
      licenseVersion: version,
      erpStatus,
      source,
      eventId,
      check: problems.length ? "diverge" : "confere",
      detail: problems.length ? problems.join("; ") : null,
      changeId: change.id,
      interosStatus: change.status,
      receivedAt: null,
    });
  }

  // Com o histórico cortado pelo limite do ERP, envio mais antigo que a menor versão devolvida não é cobrado.
  const oldest = snapshotVersions.length >= ERP_HISTORY_LIMIT ? Math.min(...snapshotVersions) : Number.NEGATIVE_INFINITY;
  for (const c of licenseChanges) {
    if (matched.has(c.id) || !SENT.has(c.status) || (c.licenseVersion as number) < oldest) continue;
    const answered = c.status === "aplicada" || c.status === "recusada" || c.status === "conflito";
    rows.push({
      kind: "interos",
      at: c.result?.at ?? c.lastAttemptAt ?? c.requestedAt,
      licenseVersion: c.licenseVersion,
      erpStatus: null,
      source: null,
      eventId: c.id,
      check: "so_no_interos",
      detail: answered
        ? `O INTEROS registrou a resposta do ERP (${ERP_CHANGE_STATUS_LABELS[c.status]}), mas o histórico do ERP não tem esta versão.`
        : "Envio ainda não confirmado: pode não ter chegado ao ERP (a nova tentativa usa o mesmo Event-Id).",
      changeId: c.id,
      interosStatus: c.status,
      receivedAt: null,
    });
  }

  rows.sort((a, b) => (ms(b.at) || 0) - (ms(a.at) || 0) || (b.licenseVersion ?? 0) - (a.licenseVersion ?? 0));
  const count = (check: ErpHistoryCheck) => rows.filter((r) => r.check === check).length;
  const summary: ErpHistoryCheckSummary = {
    snapshots: rows.filter((r) => r.kind === "snapshot").length,
    confere: count("confere"),
    diverge: count("diverge"),
    soNoErp: count("so_no_erp"),
    soNoInteros: count("so_no_interos"),
    transitions: rows.filter((r) => r.kind === "transition").length,
    avisosRecebidos: count("aviso_recebido"),
    ok: rows.every((r) => ERP_HISTORY_CHECK_OK[r.check]),
  };
  return { rows, summary };
}

function when(iso: string | null): string {
  return iso ? formatDate(iso, "dd/MM/yyyy HH:mm:ss") : "—";
}

/** Lista em texto (horário de Brasília), para mandar ao ERP: uma linha por registro, do mais recente ao mais antigo. */
export function licenseHistoryText(input: { companyName: string; erpCompanyId: string; readAt: string; rows: readonly ErpHistoryCheckRow[]; summary: ErpHistoryCheckSummary }): string {
  const s = input.summary;
  const lines = [
    `Histórico de licença no ERP: ${input.companyName} (${input.erpCompanyId}), lido pelo INTEROS em ${when(input.readAt)} (horário de Brasília).`,
    `${s.snapshots} versão(ões) recebida(s): ${s.confere} confere(m), ${s.diverge} diverge(m), ${s.soNoErp} só no ERP · ${s.soNoInteros} envio(s) do INTEROS sem linha no ERP · ${s.transitions} transição(ões), ${s.avisosRecebidos} com o aviso recebido.`,
    "",
  ];
  for (const r of input.rows) {
    const what = r.kind === "transition" ? `transição (versão ${r.licenseVersion ?? "—"})` : r.kind === "interos" ? `envio do INTEROS, versão ${r.licenseVersion ?? "—"}` : `versão ${r.licenseVersion ?? "—"}`;
    const erp = r.kind === "interos" ? "sem linha no ERP" : `${erpHistoryStatusLabel(r.erpStatus)} (${erpHistorySourceLabel(r.source)})`;
    const parts = [when(r.at), what, erp];
    if (r.eventId) parts.push(`Event-Id ${r.eventId}`);
    parts.push(r.kind === "transition" && r.receivedAt ? `aviso recebido em ${when(r.receivedAt)}` : ERP_HISTORY_CHECK_LABELS[r.check].toLowerCase());
    if (r.detail) parts.push(r.detail);
    lines.push(parts.join(" · "));
  }
  return lines.join("\n");
}
