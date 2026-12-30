import "server-only";
/**
 * Emissão do boleto no banco a partir da cobrança já gravada (Bradesco 2b-2c; regras puras em
 * src/domain/billing-emission.ts). Sem provedor de cobrança conectado nada daqui fala com o banco: a varredura é
 * ignorada e a ação recusa.
 *
 * - `emitBillingAtBank`: reserva a cobrança numa transação (uma emissão por vez), chama `createCharge` do provedor
 *   FORA da transação e grava o resultado numa segunda transação, que relê a cobrança — cancelada ou paga durante a
 *   emissão vira pendência "pedir a baixa do boleto no banco". Recusa (nada registrado) fica em `emissionError`;
 *   dúvida (não se sabe se registrou) trava a cobrança até alguém conferir no Net Empresa.
 * - `runBankEmissions` (varredura `emissao_boletos`): reservas velhas viram dúvida; cobranças "emissao_agendada" que
 *   entraram na janela (vencimento − N dias) vão ao banco, as mais urgentes primeiro, até o prazo da rodada; as que
 *   venceram sem boleto voltam para "aguardando emissão manual". Muitas recusas (ou muitas vencidas sem boleto) na
 *   mesma rodada viram um aviso só por pessoa, com a quantidade e o total.
 * - `releaseBankEmission`: depois de conferir no Net Empresa que o boleto NÃO existe, libera nova emissão.
 * - `scheduleBankEmission`: a cobrança "aguardando emissão manual" (criada antes de o banco estar conectado, por
 *   exemplo) volta para a emissão automática, depois de conferir no Net Empresa que não há boleto dela.
 * - `adoptBankBoleto` (2b-2c-2d): o boleto EXISTE — o Financeiro informa o nosso número achado no Net Empresa e o
 *   INTEROS consulta e confere no banco antes de ligá-lo à cobrança.
 * - Boleto a conferir (2b-2c-2d-2): `recheckBankBoleto` refaz a conferência no banco (passou → liberado para envio);
 *   `writeOffBankBoleto` baixa o boleto no banco — na cobrança em aberto ela fica esperando «Emitir no banco», sem
 *   nova emissão automática (decisão do titular em 10/12/2026, D-c).
 * - Boleto baixado pelo banco (2b-2d-3): `dropWrittenOffBoleto` tira da cobrança em aberto o boleto que a consulta
 *   mostra baixado (o prazo para pagar terminou, ou outra baixa) — o INTEROS para de enviá-lo e o portal mostra
 *   «Solicitar 2ª via» (decisão do titular em 11/12/2026); `rememberBankCheck` guarda a data da consulta e a
 *   data-limite para pagamento que ela informa.
 */
import { docdb, FieldValue } from "@/server/docdb";
import { col, getById, list, ORG_ID, txGetOwn, updateMany, type WhereClause } from "@/server/db";
import { emitEvent } from "@/server/events";
import { notify } from "@/server/notifications";
import { getDepartmentManager } from "@/server/workflow/service";
import { billingProviderConnected, ChargeUncertainError, getBillingProvider, type ChargeDetail, type ChargeResult, type FoundCharge } from "@/server/integrations/billing-provider";
import {
  billingHasBoleto,
  claimIsFresh,
  claimIsStale,
  DEFAULT_EMISSION_LEAD_DAYS,
  EMISSION_IN_PROGRESS,
  emissionBlocker,
  emissionDateKey,
  messageKey,
  normalizeEmissionLeadDays,
  retryDue,
  scheduleBlocker,
  type EmissionMode,
} from "@/domain/billing-emission";
import { COLLECTIONS, type Billing, type BillingChargeStatus, type BillingWrittenOffBoleto, type Client, type Contract, type UserRef } from "@/domain/types";
import { dateKey, formatCurrency, formatDate, formatDateKey, formatNumber } from "@/lib/format";
import { inPool } from "@/lib/pool";
import { billingLabel } from "./billing-message";
import { ONE_BY_ONE_MAX, round2, SYSTEM_ACTOR } from "./billing";
import { billingNumber, billingOrigin, isStandaloneBilling } from "@/domain/standalone-billing";

const BILLING = COLLECTIONS.billing;
/**
 * A rodada recebe o prazo (`deadline`: 45 s depois do início das varreduras; 240 s na rota do banco e nas telas). Uma
 * emissão leva ~35 s no pior caso comum (token 15 s + registro 20 s; uma recusa de acesso refaz o pedido e pode passar
 * disso), então a última começa 25 s antes do prazo. As rotas do cron e as telas do Financeiro que rodam a varredura têm
 * 300 s: a emissão que começou termina — cortada no meio, viraria dúvida.
 */
const LAST_START_BEFORE_DEADLINE_MS = 25_000;
/** Emissões simultâneas na varredura (gentil com o banco). */
const SWEEP_CONCURRENCY = 3;
/** Vencidas sem boleto tratadas ao mesmo tempo (só banco de dados). */
const EXPIRE_CONCURRENCY = 4;
/** Campos da tentativa que somem quando o banco responde (com sucesso ou com os dados a conferir). */
const ATTEMPT_FIELDS = ["emissionClaimedAt", "emissionError", "emissionErrorAt", "emissionUncertain", "emissionUncertainAt"] as const;

/**
 * Situação de uma cobrança nova: nada vai ao provedor na geração. Com ele conectado, a cobrança nasce
 * "emissao_agendada" (o boleto vai ao banco N dias antes do vencimento); sem ele, "aguardando emissão manual".
 */
export function initialChargeStatus(): BillingChargeStatus {
  return billingProviderConnected() ? "emissao_agendada" : "aguardando_emissao_manual";
}

/** Dias antes do vencimento em que o boleto vai ao banco (do provedor; sem ele ou com erro, 20). */
export async function getEmissionLeadDays(): Promise<number> {
  const provider = getBillingProvider();
  if (!provider.emissionLeadDays) return DEFAULT_EMISSION_LEAD_DAYS;
  try {
    return normalizeEmissionLeadDays(await provider.emissionLeadDays());
  } catch {
    return DEFAULT_EMISSION_LEAD_DAYS;
  }
}

/** O que impede o provedor conectado de ser chamado agora (`BillingProvider.blocker`); null = nada. */
export async function providerBlocker(now: Date): Promise<string | null> {
  const provider = getBillingProvider();
  return provider.blocker ? provider.blocker(now) : null;
}

export type EmissionOutcome =
  /** Boleto registrado e conferido. */
  | { kind: "emitido"; billingId: string; message: string; warnings: string[] }
  /** O banco registrou, mas há o que conferir antes de enviar (diferenças, ou cobrança cancelada/paga no meio). */
  | { kind: "a_conferir"; billingId: string; message: string; problems: string[] }
  /** O banco recusou: nada foi registrado. */
  | { kind: "recusado"; billingId: string; message: string }
  /** Não se sabe se registrou: travada até conferir no Net Empresa. */
  | { kind: "duvida"; billingId: string; message: string }
  /** Não foi ao banco (não pode emitir agora, ou outra emissão em andamento). */
  | { kind: "bloqueado"; billingId: string; message: string };

const toBilling = (id: string, data: unknown) => ({ ...(data as Omit<Billing, "id">), id }) as Billing;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 1000);

/** FieldValue.delete() para cada campo presente. */
function deletes(current: Billing, keys: readonly string[]): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {};
  for (const k of keys) if ((current as unknown as Record<string, unknown>)[k] !== undefined) out[k] = FieldValue.delete();
  return out;
}

/** Relê a cobrança numa transação e grava o patch que `decide` devolver (null = nada a gravar). */
async function patchInTx<R>(billingId: string, decide: (current: Billing) => { patch: Record<string, unknown> | null; result: R }): Promise<R | null> {
  const ref = col(BILLING).doc(billingId);
  return docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, ref);
    if (!snap) return null;
    const { patch, result } = decide(toBilling(billingId, snap.data()));
    if (patch) tx.update(ref, patch);
    return result;
  });
}

/** " do contrato CT-2026-0001" ou, sem contrato, " (cobrança avulsa AV-2026-0001)"; "" quando o contrato não foi achado. */
const ofBilling = (b: Billing, contract: Contract | null) => (contract ? ` do contrato ${contract.number}` : isStandaloneBilling(b) ? ` (${billingOrigin(b, contract)})` : "");
const dotNumber = (b: Billing, contract: Contract | null) => (contract || isStandaloneBilling(b) ? ` · ${billingNumber(b, contract)}` : "");

/** "Mensalidade 3 do contrato CT-2026-0001 · vence 10/01/2027 · R$ 290,00" — para achar o boleto no Net Empresa. */
function billingRef(b: Billing, contract: Contract | null): string {
  return `${billingLabel(b)}${ofBilling(b, contract)} · vence ${formatDate(b.dueDate)} · ${formatCurrency(b.amount)}`;
}

function staleMessage(b: Billing, contract: Contract | null): string {
  return `A tentativa de registrar o boleto no banco parou no meio: não dá para saber se ele foi registrado. Confira no Net Empresa (${billingRef(b, contract)}) antes de emitir de novo.`;
}

/** Patch da reserva velha: vira dúvida (em qualquer situação da cobrança — cancelada no meio também pode ter boleto). */
function stalePatch(current: Billing, message: string, at: string): Record<string, unknown> {
  return {
    emissionUncertain: true,
    emissionUncertainAt: at,
    emissionError: message,
    emissionErrorAt: at,
    ...(current.status === "aberta" || current.status === "vencida" ? { chargeStatus: "desconhecido" } : {}),
    emissionClaimedAt: FieldValue.delete(),
    updatedAt: at,
  };
}

/** Aviso ao gestor do Financeiro e ao responsável financeiro do contrato (também usado pela baixa automática). */
export async function notifyFinance(billing: Billing, contract: Contract | null, input: { title: string; body: string; key: string; kind?: "atencao" | "critica" }): Promise<void> {
  const manager = await getDepartmentManager("financeiro");
  const userIds = [manager?.id, contract?.ownerId].filter((id): id is string => Boolean(id));
  if (userIds.length === 0) return;
  await notify({ userIds, kind: input.kind ?? "atencao", title: input.title, body: input.body, href: `/financeiro/cobrancas?cliente=${billing.clientId}`, entity: { type: "billing", id: billing.id }, key: input.key });
}

/** Um aviso por pessoa com o que é dela: o gestor do Financeiro recebe de tudo; os demais (`othersOf`), só do seu. */
export async function notifyFinanceGroup<T>(items: readonly T[], othersOf: (item: T) => (string | undefined)[], notice: (own: T[]) => { title: string; body: string; href: string }): Promise<void> {
  const manager = await getDepartmentManager("financeiro");
  const byUser = new Map<string, T[]>();
  for (const item of items) {
    for (const id of new Set([manager?.id, ...othersOf(item)])) {
      if (!id) continue;
      const own = byUser.get(id);
      if (own) own.push(item);
      else byUser.set(id, [item]);
    }
  }
  for (const [userId, own] of byUser) await notify({ userIds: [userId], kind: "atencao", ...notice(own) });
}

/** Aviso de uma cobrança que a varredura junta para mandar no fim da rodada. */
interface BillingNotice {
  billing: Billing;
  contract: Contract | null;
  title: string;
  body: string;
  key: string;
  /** Motivo do banco (recusa). */
  reason?: string;
}

/** Poucos avisos vão um a um; acima de `ONE_BY_ONE_MAX`, um por pessoa, com a quantidade e o total. */
async function sendNotices(notices: BillingNotice[], group: (own: BillingNotice[], total: string) => { title: string; body: string; href: string }): Promise<void> {
  if (notices.length <= ONE_BY_ONE_MAX) {
    for (const n of notices) await notifyFinance(n.billing, n.contract, { title: n.title, body: n.body, key: n.key });
    return;
  }
  await notifyFinanceGroup(notices, (n) => [n.contract?.ownerId], (own) => group(own, formatCurrency(round2(own.reduce((sum, n) => sum + n.billing.amount, 0)))));
}

/** "motivo A (30) · motivo B (7)": os três motivos mais frequentes. */
function topReasons(notices: BillingNotice[]): string {
  const count = new Map<string, number>();
  for (const n of notices) if (n.reason) count.set(n.reason, (count.get(n.reason) ?? 0) + 1);
  return [...count]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([reason, n]) => `${reason.slice(0, 200)} (${n})`)
    .join(" · ");
}

async function recordDoubt(billing: Billing, contract: Contract | null, message: string, actor: UserRef): Promise<void> {
  await emitEvent({
    type: "note.added",
    actor,
    clientId: billing.clientId,
    entity: { type: "billing", id: billing.id },
    title: `Emissão do boleto em dúvida: ${billingLabel(billing)}${ofBilling(billing, contract)}`,
    description: message,
    department: "financeiro",
    payload: { billingId: billing.id, contractId: billing.contractId, emission: "duvida" },
    timeline: false,
  });
  await notifyFinance(billing, contract, { title: `Boleto em dúvida: ${billingLabel(billing)}${dotNumber(billing, contract)}`, body: message, key: `emissao_duvida_${billing.id}_${messageKey(message)}`, kind: "critica" });
}

/**
 * Registra no banco o boleto da cobrança. `automatica` (varredura): só cobranças "emissao_agendada"; `manual` (botão
 * «Emitir no banco»): também as antigas "aguardando emissão manual", com `confirmedNoBoleto` (conferiu no Net Empresa
 * que não há boleto). Nunca lança pelo resultado do banco: devolve o desfecho (erro de banco de dados propaga — a
 * reserva fica e vira dúvida depois de 5 minutos, nunca boleto em dobro). Com `onRefusal`, o aviso da recusa automática
 * não sai daqui: quem chamou junta os da rodada.
 */
export async function emitBillingAtBank(billingId: string, actor: UserRef, options: { mode: EmissionMode; now?: Date; confirmedNoBoleto?: boolean; onRefusal?: (notice: BillingNotice) => void }): Promise<EmissionOutcome> {
  const blocked = (message: string): EmissionOutcome => ({ kind: "bloqueado", billingId, message });
  if (!billingProviderConnected()) return blocked("Nenhum provedor de cobrança conectado: emita o boleto no banco e registre-o com «Registrar boleto»");
  const now = options.now ?? new Date();
  // Falta algo para falar com o banco (no Bradesco: certificado de produção, dados do contrato de cobrança): recusa
  // antes de reservar a cobrança e sem chamar o banco.
  const notReady = await providerBlocker(now);
  if (notReady) return blocked(notReady);
  const at = now.toISOString();
  const nowMs = now.getTime();
  const billing = await getById<Billing>(BILLING, billingId);
  if (!billing) return blocked("Cobrança não encontrada");
  const [client, contract] = await Promise.all([getById<Client>(COLLECTIONS.clients, billing.clientId), getById<Contract>(COLLECTIONS.contracts, billing.contractId)]);
  if (!client) return blocked("Cliente da cobrança não encontrado");

  // 1. Reserva (transação): uma emissão por vez; reserva velha vira dúvida.
  type Claim = { ok: true; current: Billing } | { ok: false; stale: boolean; message: string; current: Billing };
  const claim = await patchInTx<Claim>(billingId, (current) => {
    if (claimIsStale(current.emissionClaimedAt, nowMs)) {
      const message = staleMessage(current, contract);
      return { patch: stalePatch(current, message, at), result: { ok: false, stale: true, message, current } };
    }
    const blocker = emissionBlocker(current, { today: dateKey(now), dueKey: dateKey(current.dueDate), nowMs, mode: options.mode, confirmedNoBoleto: options.confirmedNoBoleto });
    if (blocker) return { patch: null, result: { ok: false, stale: false, message: blocker, current } };
    return { patch: { emissionClaimedAt: at, updatedAt: at }, result: { ok: true, current } };
  });
  if (!claim) return blocked("Cobrança não encontrada");
  if (!claim.ok) {
    if (claim.stale) {
      await recordDoubt(claim.current, contract, claim.message, actor);
      return { kind: "duvida", billingId, message: claim.message };
    }
    return blocked(claim.message);
  }

  // 2. Banco (fora da transação).
  let charge: ChargeResult;
  try {
    charge = await getBillingProvider().createCharge(claim.current, client);
  } catch (error) {
    const message = errorText(error);
    if (error instanceof ChargeUncertainError) {
      await patchInTx(billingId, (current) => ({
        patch: {
          emissionUncertain: true,
          emissionUncertainAt: at,
          emissionError: message,
          emissionErrorAt: at,
          ...(current.status === "aberta" || current.status === "vencida" ? { chargeStatus: "desconhecido" } : {}),
          ...deletes(current, ["emissionClaimedAt"]),
          updatedAt: new Date().toISOString(),
        },
        result: true,
      }));
      await recordDoubt(claim.current, contract, message, actor);
      return { kind: "duvida", billingId, message };
    }
    // Recusa: nada foi registrado no banco. Aviso uma vez por mensagem (a varredura tenta de novo no dia seguinte).
    const previous = claim.current.emissionError;
    await patchInTx(billingId, (current) => ({ patch: { emissionError: message, emissionErrorAt: at, ...deletes(current, ["emissionClaimedAt"]), updatedAt: new Date().toISOString() }, result: true }));
    if (previous !== message) {
      await emitEvent({
        type: "note.added",
        actor,
        clientId: billing.clientId,
        entity: { type: "billing", id: billingId },
        title: `O boleto não foi emitido: ${billingLabel(billing)}${ofBilling(billing, contract)}`,
        description: `${message}${options.mode === "automatica" ? " · a emissão automática tenta de novo amanhã; corrigido o motivo, «Emitir no banco» tenta na hora" : ""}`,
        department: "financeiro",
        payload: { billingId, contractId: billing.contractId, emission: "recusado", mode: options.mode },
        timeline: false,
      });
      if (options.mode === "automatica") {
        const notice: BillingNotice = { billing, contract, title: `Banco recusou o boleto: ${billingLabel(billing)}${dotNumber(billing, contract)}`, body: message, key: `emissao_recusa_${billingId}_${messageKey(message)}`, reason: message };
        if (options.onRefusal) options.onRefusal(notice);
        else await notifyFinance(billing, contract, notice);
      }
    }
    return { kind: "recusado", billingId, message: `O boleto não foi emitido: ${message}` };
  }

  // 3. Resultado (transação): relê a cobrança — cancelada ou paga no meio da emissão pede a baixa do boleto no banco.
  const written = await patchInTx(billingId, (current) => {
    const interrupted = current.status === "cancelada" || current.status === "paga" ? current.status : null;
    const problems = [...(charge.problems ?? [])];
    if (interrupted) {
      problems.push(
        `A cobrança foi ${interrupted} enquanto o boleto era registrado no banco: peça a baixa do boleto${charge.externalId ? ` (nosso número ${charge.externalId})` : ""} — «Baixar boleto no banco», no menu da cobrança — para o cliente não pagar de novo.`,
      );
    }
    const chargeStatus: BillingChargeStatus | undefined = interrupted ? current.chargeStatus : problems.length > 0 ? "desconhecido" : current.status === "vencida" && charge.status === "pendente" ? "vencido" : charge.status;
    const set: Record<string, unknown> = {
      provider: charge.provider,
      externalId: charge.externalId,
      chargeStatus,
      paymentUrl: charge.paymentUrl,
      boleto: charge.boleto,
      pix: charge.pix,
      emissionProblems: problems.length > 0 ? problems : undefined,
      emissionWarnings: charge.warnings && charge.warnings.length > 0 ? charge.warnings : undefined,
    };
    const patch: Record<string, unknown> = { ...deletes(current, ATTEMPT_FIELDS), updatedAt: new Date().toISOString() };
    for (const [k, v] of Object.entries(set)) {
      if (v !== undefined) patch[k] = v;
      else if ((current as unknown as Record<string, unknown>)[k] !== undefined && (k === "emissionProblems" || k === "emissionWarnings")) patch[k] = FieldValue.delete();
    }
    return { patch, result: { problems, interrupted } };
  });
  const problems = written?.problems ?? charge.problems ?? [];
  const warnings = charge.warnings ?? [];
  const where = `${billingLabel(billing)}${ofBilling(billing, contract)}`;
  if (problems.length > 0) {
    const body = `${problems.join(" · ")}${charge.instructions ? ` · ${charge.instructions}` : ""}`;
    await emitEvent({
      type: "note.added",
      actor,
      clientId: billing.clientId,
      entity: { type: "billing", id: billingId },
      title: `Boleto registrado no banco, mas a conferir: ${where}`,
      description: body,
      department: "financeiro",
      payload: { billingId, contractId: billing.contractId, emission: "a_conferir", provider: charge.provider, externalId: charge.externalId ?? null, mode: options.mode },
      timeline: false,
    });
    await notifyFinance(billing, contract, { title: `Boleto a conferir: ${billingLabel(billing)}${dotNumber(billing, contract)}`, body, key: `emissao_conferir_${billingId}_${messageKey(body)}`, kind: "critica" });
    return { kind: "a_conferir", billingId, message: "O banco registrou o boleto, mas há o que conferir antes de enviar ao cliente", problems };
  }
  await emitEvent({
    type: "billing.updated",
    actor,
    clientId: billing.clientId,
    entity: { type: "billing", id: billingId },
    title: `Boleto registrado no banco: ${billingLabel(billing)} de ${formatCurrency(billing.amount)}`,
    description: [
      charge.boleto?.banco ? `banco ${charge.boleto.banco}` : null,
      charge.boleto?.nossoNumero ? `nosso número ${charge.boleto.nossoNumero}` : null,
      contract ? `contrato ${contract.number}` : null,
      `vence ${formatDate(billing.dueDate)}`,
      charge.pix?.copiaECola ? "com PIX" : null,
      options.mode === "automatica" ? "emissão automática" : "«Emitir no banco»",
      ...warnings,
    ]
      .filter(Boolean)
      .join(" · "),
    department: "financeiro",
    payload: { billingId, contractId: billing.contractId, emission: "emitido", provider: charge.provider, externalId: charge.externalId ?? null, mode: options.mode },
  });
  return { kind: "emitido", billingId, message: `Boleto registrado no banco${charge.boleto?.nossoNumero ? ` (nosso número ${charge.boleto.nossoNumero})` : ""}`, warnings };
}

// ---------------------------------------------------------------------------
// Varredura `emissao_boletos`
// ---------------------------------------------------------------------------

export interface BankEmissionRunResult {
  skipped: boolean;
  reason?: string;
  leadDays: number;
  /** Agendadas, ainda fora da janela. */
  scheduled: number;
  /** Na janela nesta rodada. */
  due: number;
  emitted: number;
  toReview: number;
  refused: number;
  uncertain: number;
  /** Recusadas hoje: tentam de novo amanhã. */
  waitingRetry: number;
  /** Venceram sem boleto: voltaram para "aguardando emissão manual". */
  expired: number;
  /** Reservas velhas (tentativa que morreu no meio) que viraram dúvida. */
  staleClaims: number;
  /** Emissão em andamento por outra rodada ou pelo botão. */
  inProgress: number;
  /** Ficaram para a próxima rodada (prazo da rodada). */
  leftForNextRun: number;
  /** A emissão não rodou: falta algo para falar com o banco (ex.: o certificado de produção). */
  notReady?: string;
  errors: string[];
}

export async function runBankEmissions(now: Date = new Date(), options: { deadline?: number } = {}): Promise<BankEmissionRunResult> {
  const result: BankEmissionRunResult = { skipped: false, leadDays: DEFAULT_EMISSION_LEAD_DAYS, scheduled: 0, due: 0, emitted: 0, toReview: 0, refused: 0, uncertain: 0, waitingRetry: 0, expired: 0, staleClaims: 0, inProgress: 0, leftForNextRun: 0, errors: [] };
  if (!billingProviderConnected()) return { ...result, skipped: true, reason: "provedor de cobrança não conectado" };
  result.leadDays = await getEmissionLeadDays();
  const today = dateKey(now);
  const nowMs = now.getTime();
  const at = now.toISOString();

  // 1. Reservas velhas: a tentativa morreu no meio e pode ter registrado o boleto — dúvida, em qualquer situação.
  const claimed = await col(BILLING).where("organizationId", "==", ORG_ID).where("emissionClaimedAt", ">", "").get();
  for (const b of claimed.docs.map((d) => toBilling(d.id, d.data()))) {
    if (!claimIsStale(b.emissionClaimedAt, nowMs)) continue;
    try {
      const contract = await getById<Contract>(COLLECTIONS.contracts, b.contractId);
      const message = staleMessage(b, contract);
      const marked = await patchInTx(b.id, (current) => (claimIsStale(current.emissionClaimedAt, nowMs) ? { patch: stalePatch(current, message, at), result: true } : { patch: null, result: false }));
      if (marked) {
        result.staleClaims += 1;
        await recordDoubt(b, contract, message, SYSTEM_ACTOR);
      }
    } catch (error) {
      result.errors.push(`${b.id}: ${errorText(error)}`);
    }
  }

  // 2. Agendadas: janela, vencidas sem boleto, recusas de hoje.
  const candidates: { billing: Billing; dueKey: string }[] = [];
  const pastDue: Billing[] = [];
  for (const b of await list<Billing>(BILLING, { where: [["chargeStatus", "==", "emissao_agendada"]] })) {
    if (b.status !== "aberta" && b.status !== "vencida") continue;
    if (billingHasBoleto(b)) continue;
    if (b.emissionUncertain) {
      result.uncertain += 1;
      continue;
    }
    if (b.emissionClaimedAt) {
      if (claimIsFresh(b.emissionClaimedAt, nowMs)) result.inProgress += 1;
      continue;
    }
    const dueKey = dateKey(b.dueDate);
    if (dueKey < today) {
      pastDue.push(b);
      continue;
    }
    if (emissionDateKey(dueKey, result.leadDays) > today) {
      result.scheduled += 1;
      continue;
    }
    if (!retryDue(b, today, dateKey)) {
      result.waitingRetry += 1;
      continue;
    }
    candidates.push({ billing: b, dueKey });
  }

  const expired: BillingNotice[] = [];
  await inPool(
    pastDue,
    EXPIRE_CONCURRENCY,
    async (b) => {
      try {
        const marked = await patchInTx(b.id, (current) =>
          current.chargeStatus === "emissao_agendada" && !current.emissionClaimedAt && !billingHasBoleto(current) ? { patch: { chargeStatus: "aguardando_emissao_manual", updatedAt: at }, result: true } : { patch: null, result: false },
        );
        if (!marked) return;
        result.expired += 1;
        const contract = await getById<Contract>(COLLECTIONS.contracts, b.contractId);
        const body = `A cobrança venceu em ${formatDate(b.dueDate)} sem o boleto registrado no banco${b.emissionError ? ` (última recusa do banco: ${b.emissionError})` : ""}. Combine o pagamento com o cliente; se emitir um boleto à mão no Net Empresa, registre-o com «Registrar boleto».`;
        expired.push({ billing: b, contract, title: `Venceu sem boleto: ${billingLabel(b)}${dotNumber(b, contract)}`, body, key: `emissao_vencida_${b.id}` });
        await emitEvent({
          type: "note.added",
          actor: SYSTEM_ACTOR,
          clientId: b.clientId,
          entity: { type: "billing", id: b.id },
          title: `Venceu sem boleto no banco: ${billingLabel(b)}${ofBilling(b, contract)}`,
          description: body,
          department: "financeiro",
          payload: { billingId: b.id, contractId: b.contractId, emission: "vencida_sem_boleto" },
          timeline: false,
        });
      } catch (error) {
        result.errors.push(`${b.id}: ${errorText(error)}`);
      }
    },
    () => options.deadline === undefined || Date.now() < options.deadline,
  );
  // O aviso que falha não segura a emissão das outras.
  const send = (...args: Parameters<typeof sendNotices>) => sendNotices(...args).catch((error: unknown) => void result.errors.push(`aviso: ${errorText(error)}`));
  await send(expired, (own, total) => ({
    title: `${formatNumber(own.length)} ${own.length === 1 ? "cobrança venceu" : "cobranças venceram"} sem boleto`,
    body: `Total de ${total}, sem o boleto registrado no banco. Combine o pagamento com os clientes; se emitir um boleto à mão no Net Empresa, registre-o com «Registrar boleto». A lista está em Cobranças, nos filtros Vencida e Sem boleto.`,
    href: "/financeiro/cobrancas?status=vencida&boleto=sem_boleto",
  }));

  // 3. Emissão: mais urgentes primeiro, sem começar uma tentativa que não cabe no prazo da rodada. Faltando algo para
  //    falar com o banco (certificado, contrato de cobrança), nenhuma vai: ficam para a próxima rodada, com o motivo.
  candidates.sort((x, y) => x.dueKey.localeCompare(y.dueKey) || x.billing.id.localeCompare(y.billing.id));
  result.due = candidates.length;
  if (candidates.length > 0) {
    const notReady = await providerBlocker(now);
    if (notReady) {
      result.notReady = notReady;
      result.leftForNextRun = candidates.length;
      return result;
    }
  }
  const canStart = () => options.deadline === undefined || Date.now() <= options.deadline - LAST_START_BEFORE_DEADLINE_MS;
  const refusals: BillingNotice[] = [];
  result.leftForNextRun = await inPool(
    candidates,
    SWEEP_CONCURRENCY,
    async ({ billing }) => {
      try {
        const out = await emitBillingAtBank(billing.id, SYSTEM_ACTOR, { mode: "automatica", onRefusal: (notice) => refusals.push(notice) });
        if (out.kind === "emitido") result.emitted += 1;
        else if (out.kind === "a_conferir") result.toReview += 1;
        else if (out.kind === "recusado") result.refused += 1;
        else if (out.kind === "duvida") result.uncertain += 1;
        else if (out.message === EMISSION_IN_PROGRESS) result.inProgress += 1;
      } catch (error) {
        result.errors.push(`${billing.id}: ${errorText(error)}`);
      }
    },
    canStart,
  );
  await send(refusals, (own, total) => ({
    title: `${formatNumber(own.length)} ${own.length === 1 ? "boleto recusado" : "boletos recusados"} pelo banco`,
    body: `Total de ${total}. ${topReasons(own)}. A emissão automática tenta de novo amanhã; corrigido o motivo, «Emitir no banco» tenta na hora. A lista está em Cobranças.`,
    href: "/financeiro/cobrancas?boleto=recusado",
  }));
  return result;
}

// ---------------------------------------------------------------------------
// Dúvida resolvida: o boleto NÃO existe no banco
// ---------------------------------------------------------------------------

/**
 * Libera nova emissão de uma cobrança em dúvida, depois de conferir no Net Empresa que o boleto NÃO existe (se
 * existir, o caminho é «Achei o boleto no banco», `adoptBankBoleto`). Volta para "emissao_agendada" (ou "aguardando
 * emissão manual", se o vencimento já passou).
 */
export async function releaseBankEmission(billingId: string, actor: UserRef, now: Date = new Date()): Promise<Billing> {
  const at = now.toISOString();
  const today = dateKey(now);
  type Release = { error: string } | { before: Billing; chargeStatus: BillingChargeStatus };
  const out = await patchInTx<Release>(billingId, (current) => {
    if (current.status !== "aberta" && current.status !== "vencida") return { patch: null, result: { error: "Só cobranças em aberto voltam para a emissão no banco" } };
    if (claimIsFresh(current.emissionClaimedAt, now.getTime())) return { patch: null, result: { error: EMISSION_IN_PROGRESS } };
    if (!current.emissionUncertain && !current.emissionClaimedAt) return { patch: null, result: { error: "Esta cobrança não está com a emissão em dúvida" } };
    if (billingHasBoleto(current)) return { patch: null, result: { error: "Esta cobrança já tem boleto" } };
    const chargeStatus: BillingChargeStatus = dateKey(current.dueDate) >= today ? "emissao_agendada" : "aguardando_emissao_manual";
    return { patch: { ...deletes(current, ATTEMPT_FIELDS), chargeStatus, updatedAt: at }, result: { before: current, chargeStatus } };
  });
  if (!out) throw new Error("Cobrança não encontrada");
  if ("error" in out) throw new Error(out.error);
  const contract = await getById<Contract>(COLLECTIONS.contracts, out.before.contractId);
  await emitEvent({
    type: "billing.updated",
    actor,
    clientId: out.before.clientId,
    entity: { type: "billing", id: billingId },
    title: `Emissão no banco liberada: ${billingLabel(out.before)}${ofBilling(out.before, contract)}`,
    description: `${actor.name} conferiu no Net Empresa que o boleto não existe · ${out.chargeStatus === "emissao_agendada" ? "volta para a emissão automática" : "o vencimento passou: registre o boleto à mão"}`,
    department: "financeiro",
    payload: { billingId, contractId: out.before.contractId, emission: "liberada", previousError: out.before.emissionError ?? null },
    timeline: false,
  });
  return { ...out.before, chargeStatus: out.chargeStatus, emissionUncertain: undefined, emissionUncertainAt: undefined, emissionError: undefined, emissionErrorAt: undefined, emissionClaimedAt: undefined };
}

// ---------------------------------------------------------------------------
// Voltar para a emissão automática (cobrança "aguardando emissão manual")
// ---------------------------------------------------------------------------

/**
 * A cobrança "aguardando emissão manual" volta para "emissao_agendada", depois de conferir no Net Empresa que não há
 * boleto dela: a varredura `emissao_boletos` a registra no banco N dias antes do vencimento (ou na próxima rodada, se já
 * estiver nesse prazo). Só com o banco conectado; nada vai ao banco aqui. Devolve o dia (AAAA-MM-DD) a partir do qual a
 * rotina a emite.
 */
export async function scheduleBankEmission(billingId: string, actor: UserRef, opts: { confirmedNoBoleto: boolean }, now: Date = new Date()): Promise<{ billing: Billing; emitFrom: string }> {
  if (!billingProviderConnected()) throw new Error("Nenhum banco conectado para emitir boletos: a cobrança continua para emissão manual");
  const at = now.toISOString();
  const today = dateKey(now);
  type Out = { error: string } | { before: Billing };
  const out = await patchInTx<Out>(billingId, (current) => {
    const problem = scheduleBlocker(current, { today, dueKey: dateKey(current.dueDate), confirmedNoBoleto: opts.confirmedNoBoleto });
    if (problem) return { patch: null, result: { error: problem } };
    return { patch: { chargeStatus: "emissao_agendada", updatedAt: at }, result: { before: current } };
  });
  if (!out) throw new Error("Cobrança não encontrada");
  if ("error" in out) throw new Error(out.error);
  const scheduled = emissionDateKey(dateKey(out.before.dueDate), await getEmissionLeadDays());
  const emitFrom = scheduled > today ? scheduled : today;
  const contract = await getById<Contract>(COLLECTIONS.contracts, out.before.contractId);
  await emitEvent({
    type: "billing.updated",
    actor,
    clientId: out.before.clientId,
    entity: { type: "billing", id: billingId },
    title: `Emissão automática do boleto: ${billingLabel(out.before)}${ofBilling(out.before, contract)}`,
    description: `${actor.name} conferiu no Net Empresa que não há boleto · volta para a emissão automática: ${emitFrom > today ? `o boleto vai ao banco em ${formatDateKey(emitFrom)}` : "o boleto vai ao banco na próxima rodada da rotina"}`,
    department: "financeiro",
    payload: { billingId, contractId: out.before.contractId, emission: "agendada", emitFrom },
    timeline: false,
  });
  return { billing: { ...out.before, chargeStatus: "emissao_agendada", updatedAt: at }, emitFrom };
}

// ---------------------------------------------------------------------------
// Dúvida resolvida: o boleto EXISTE no banco (2b-2c-2d)
// ---------------------------------------------------------------------------

/**
 * Patch que grava na cobrança o boleto conferido no banco (`findCharge`) e encerra a emissão: tentativa, dúvida e
 * diferenças somem; os avisos do boleto (ex.: sem Pix na consulta) ficam. `emitidoEm` troca a data de emissão.
 */
function foundBoletoPatch(current: Billing, found: FoundCharge, at: string, emitidoEm?: string): Record<string, unknown> {
  const { charge } = found;
  const chargeStatus: BillingChargeStatus = current.status === "vencida" && charge.status === "pendente" ? "vencido" : charge.status;
  const boleto = charge.boleto && emitidoEm ? { ...charge.boleto, emitidoEm } : charge.boleto;
  const set: Record<string, unknown> = {
    provider: charge.provider,
    externalId: charge.externalId,
    chargeStatus,
    boleto,
    pix: charge.pix,
    paymentUrl: charge.paymentUrl,
    emissionWarnings: charge.warnings && charge.warnings.length > 0 ? charge.warnings : undefined,
  };
  const patch: Record<string, unknown> = { ...deletes(current, [...ATTEMPT_FIELDS, "emissionProblems", "emissionWarnings"]), updatedAt: at };
  for (const [k, v] of Object.entries(set)) if (v !== undefined) patch[k] = v;
  return patch;
}

export interface AdoptedBoleto {
  /** A cobrança já ligada ao boleto. */
  billing: Billing;
  /** O que o banco disse do boleto (a situação e, quando pago, o pagamento). */
  found: FoundCharge;
}

/** Por que a cobrança não recebe o boleto achado no banco (null = pode receber). */
function adoptBlocker(b: Billing, nowMs: number): string | null {
  if (b.status !== "aberta" && b.status !== "vencida") return "Só a cobrança em aberto recebe o boleto achado no banco: com ela cancelada ou paga, peça a baixa do boleto no Net Empresa";
  if (claimIsFresh(b.emissionClaimedAt, nowMs)) return EMISSION_IN_PROGRESS;
  if (!b.emissionUncertain && !b.emissionClaimedAt) return "Esta cobrança não está com a emissão em dúvida";
  if (billingHasBoleto(b)) return "Esta cobrança já tem boleto";
  return null;
}

/**
 * «Achei o boleto no banco»: na cobrança com a emissão em dúvida, o Financeiro informa o nosso número do boleto que
 * achou no Net Empresa (pelo seu número). O provedor consulta e confere com a cobrança (`findCharge`: seu número,
 * valor, vencimento, conta); conferido, o boleto é ligado à cobrança como se a emissão tivesse respondido (provedor,
 * nosso número, linha digitável, Pix) e a dúvida acaba. Sem conferir, nada muda: recusa com o que não bate. Nosso
 * número já ligado a outra cobrança também é recusado (a baixa pelo banco não saberia qual cobrança pagar). A baixa do
 * boleto que já foi pago fica com quem chama (`adoptBankBoletoAndCheck`, em bank-payments.ts).
 */
export async function adoptBankBoleto(billingId: string, nossoNumero: string, actor: UserRef, now: Date = new Date()): Promise<AdoptedBoleto> {
  if (!billingProviderConnected()) throw new Error("O banco não está conectado ao INTEROS: registre o boleto achado com «Registrar boleto»");
  const provider = getBillingProvider();
  if (!provider.findCharge) throw new Error("O provedor de cobrança não procura boleto pelo nosso número: registre o boleto achado com «Registrar boleto»");
  const billing = await getById<Billing>(BILLING, billingId);
  if (!billing) throw new Error("Cobrança não encontrada");
  const blocked = adoptBlocker(billing, now.getTime());
  if (blocked) throw new Error(blocked);
  const found = await provider.findCharge(billing, nossoNumero);
  const externalId = found.charge.externalId;
  if (found.problems.length > 0 || !externalId) {
    // Boleto baixado no banco não serve mais: quem resolve a dúvida emite outro.
    const next = found.detail.status === "cancelado" ? " Para emitir outro, use «Liberar nova emissão»." : "";
    throw new Error(`O boleto não foi ligado à cobrança: ${found.problems.length > 0 ? found.problems.join(" · ") : "o banco não devolveu o nosso número"}.${next}`);
  }
  const taken = (await list<Billing>(BILLING, { where: [["externalId", "==", externalId]] })).find((b) => b.id !== billingId);
  if (taken) throw new Error(`Este boleto (nosso número ${externalId}) já está ligado a outra cobrança (${billingLabel(taken)}): confira o nosso número no Net Empresa`);
  const at = now.toISOString();
  type Adopt = { error: string } | { before: Billing };
  const out = await patchInTx<Adopt>(billingId, (current) => {
    const error = adoptBlocker(current, now.getTime());
    if (error) return { patch: null, result: { error } };
    // O boleto foi registrado na tentativa que ficou em dúvida: a emissão é a daquela hora, não a de agora.
    return { patch: foundBoletoPatch(current, found, at, current.emissionUncertainAt ?? current.emissionClaimedAt), result: { before: current } };
  });
  if (!out) throw new Error("Cobrança não encontrada");
  if ("error" in out) throw new Error(out.error);
  const contract = await getById<Contract>(COLLECTIONS.contracts, out.before.contractId);
  await emitEvent({
    type: "billing.updated",
    actor,
    clientId: out.before.clientId,
    entity: { type: "billing", id: billingId },
    title: `Boleto achado no banco ligado à cobrança: ${billingLabel(out.before)}${ofBilling(out.before, contract)}`,
    description: [
      `${actor.name} informou o nosso número ${externalId}, achado no Net Empresa`,
      "conferido no banco: seu número, valor, vencimento e conta",
      found.detail.providerStatus ? `situação no banco: ${found.detail.providerStatus}` : null,
      ...(found.charge.warnings ?? []),
    ]
      .filter(Boolean)
      .join(" · "),
    department: "financeiro",
    payload: { billingId, contractId: out.before.contractId, emission: "ligado", provider: found.charge.provider, externalId, previousError: out.before.emissionError ?? null },
    timeline: false,
  });
  const after = await getById<Billing>(BILLING, billingId);
  if (!after) throw new Error("Cobrança não encontrada");
  return { billing: after, found };
}

// ---------------------------------------------------------------------------
// Boleto a conferir (2b-2c-2d-2): conferir de novo ou baixar no banco
// ---------------------------------------------------------------------------

const isOpen = (b: Pick<Billing, "status">) => b.status === "aberta" || b.status === "vencida";

/** Próximo passo da cobrança vencida que ficou sem boleto: o banco não registra boleto vencido. */
const OVERDUE_WITHOUT_BOLETO =
  "o vencimento já passou (o banco não registra boleto vencido): combine o pagamento com o cliente ou emita um boleto novo no Net Empresa e use «Registrar boleto»";

/**
 * Por que o boleto da cobrança não pode ser conferido de novo nem baixado por aqui (null = pode): é preciso o boleto
 * registrado pelo INTEROS no provedor em uso com diferenças a conferir (`emissionProblems`) — inclusive o da cobrança
 * cancelada ou paga no meio da emissão — e nenhuma emissão em andamento.
 */
function reviewBlocker(b: Billing, providerName: string, nowMs: number): string | null {
  if (!b.emissionProblems || b.emissionProblems.length === 0) return "Esta cobrança não tem boleto a conferir";
  if (!b.externalId || b.provider !== providerName) return "Esta cobrança não tem boleto emitido pelo INTEROS no banco";
  if (claimIsFresh(b.emissionClaimedAt, nowMs)) return EMISSION_IN_PROGRESS;
  return null;
}

const sameList = (a: readonly string[] | undefined, b: readonly string[]) => JSON.stringify(a ?? []) === JSON.stringify(b);

export interface RecheckedBoleto {
  billing: Billing;
  /** O que o banco disse do boleto (a situação, as diferenças de agora e, quando pago, o pagamento). */
  found: FoundCharge;
  /** Passou na conferência: os dados do boleto foram gravados e as diferenças sumiram (liberado para envio). */
  released: boolean;
}

/**
 * «Conferir de novo no banco» (boleto a conferir): consulta o boleto da cobrança pelo nosso número dela e refaz a
 * conferência (`findCharge`: seu número, valor, vencimento, conta e Pix). Passou → os dados do boleto são gravados e
 * as diferenças somem: o boleto fica liberado para envio. Não passou → a cobrança continua a conferir, com as
 * diferenças de agora. Só a cobrança em aberto — a cancelada ou paga no meio da emissão só tem a baixa. A baixa do
 * boleto já pago fica com quem chama (`recheckBankBoletoAndCheck`, em bank-payments.ts).
 */
export async function recheckBankBoleto(billingId: string, actor: UserRef, now: Date = new Date()): Promise<RecheckedBoleto> {
  if (!billingProviderConnected()) throw new Error("O banco não está conectado ao INTEROS: confira o boleto no Net Empresa");
  const provider = getBillingProvider();
  if (!provider.findCharge) throw new Error("O provedor de cobrança não consulta o boleto para conferir: confira no Net Empresa");
  const billing = await getById<Billing>(BILLING, billingId);
  if (!billing) throw new Error("Cobrança não encontrada");
  const blocker = (b: Billing) => reviewBlocker(b, provider.name, now.getTime()) ?? (isOpen(b) ? null : `A cobrança está ${b.status}: o boleto não vai ao cliente — use «Baixar boleto no banco»`);
  const blocked = blocker(billing);
  if (blocked) throw new Error(blocked);
  const externalId = billing.externalId!;
  const found = await provider.findCharge(billing, externalId);
  const at = now.toISOString();
  const changed = (current: Billing) => (current.externalId !== externalId ? "O boleto desta cobrança mudou durante a conferência: recarregue a tela" : null);

  if (found.problems.length > 0) {
    // Continua a conferir, com as diferenças de agora (as da emissão podem ter mudado).
    await patchInTx(billingId, (current) =>
      blocker(current) || changed(current) || sameList(current.emissionProblems, found.problems) ? { patch: null, result: null } : { patch: { emissionProblems: found.problems, updatedAt: at }, result: null },
    );
    return { billing: (await getById<Billing>(BILLING, billingId)) ?? billing, found, released: false };
  }

  type Recheck = { error: string } | { before: Billing };
  const out = await patchInTx<Recheck>(billingId, (current) => {
    const error = blocker(current) ?? changed(current);
    if (error) return { patch: null, result: { error } };
    return { patch: foundBoletoPatch(current, found, at), result: { before: current } };
  });
  if (!out) throw new Error("Cobrança não encontrada");
  if ("error" in out) throw new Error(out.error);
  const contract = await getById<Contract>(COLLECTIONS.contracts, out.before.contractId);
  await emitEvent({
    type: "billing.updated",
    actor,
    clientId: out.before.clientId,
    entity: { type: "billing", id: billingId },
    title: `Boleto conferido de novo no banco e liberado: ${billingLabel(out.before)}${ofBilling(out.before, contract)}`,
    description: [
      `${actor.name} conferiu de novo o boleto (nosso número ${externalId}) no banco`,
      "seu número, valor, vencimento e conta conferem",
      `diferenças da emissão: ${(out.before.emissionProblems ?? []).join(" · ")}`,
      found.detail.providerStatus ? `situação no banco: ${found.detail.providerStatus}` : null,
      ...(found.charge.warnings ?? []),
    ]
      .filter(Boolean)
      .join(" · "),
    department: "financeiro",
    payload: { billingId, contractId: out.before.contractId, emission: "conferido", provider: found.charge.provider, externalId, previousProblems: out.before.emissionProblems ?? [] },
    timeline: false,
  });
  const after = await getById<Billing>(BILLING, billingId);
  if (!after) throw new Error("Cobrança não encontrada");
  return { billing: after, found, released: true };
}

export interface WrittenOffBoleto {
  billing: Billing;
  /**
   * "baixado": o banco baixou o boleto (ou ele já estava baixado). "ja_pago": a cobrança está cancelada ou paga e o
   * boleto já foi pago — não há o que baixar; a conciliação automática trata o pagamento (D-b ou pagamento em dobro).
   */
  kind: "baixado" | "ja_pago";
  /** Nosso número do boleto. */
  externalId: string;
  /** A cobrança estava em aberto: ficou sem boleto, esperando «Emitir no banco» (D-c). */
  reopened: boolean;
  /** Pede atenção de quem baixou: o boleto já estava pago, ou o vencimento passou e «Emitir no banco» não serve. */
  attention: boolean;
  /** Texto para quem pediu a baixa. */
  message: string;
}

/**
 * «Baixar boleto no banco»: pede ao provedor a baixa do boleto a conferir (`cancelCharge`; no Bradesco, a baixa 57
 * conferida pela consulta) — também o da cobrança cancelada ou paga no meio da emissão. O banco não baixou → recusa
 * com o motivo e nada muda. Baixado: na cobrança em aberto, o boleto sai dela (provedor, nosso número e dados do
 * boleto) e ela fica "aguardando emissão manual" — o Financeiro corrige a causa e usa «Emitir no banco»; o INTEROS não
 * emite outro sozinho (decisão do titular em 10/12/2026, D-c). Na cancelada ou paga só as diferenças somem (o nosso
 * número fica: a conciliação acha a cobrança por ele). Boleto já pago (ou com pagamento em processamento): na cobrança
 * em aberto, recusa e aponta «Conferir de novo», que dá a baixa; na cancelada ou paga não há o que baixar — as
 * diferenças somem e a conciliação automática trata o pagamento (D-b ou aviso de pagamento em dobro).
 */
export async function writeOffBankBoleto(billingId: string, actor: UserRef, now: Date = new Date()): Promise<WrittenOffBoleto> {
  if (!billingProviderConnected()) throw new Error("O banco não está conectado ao INTEROS: peça a baixa do boleto no Net Empresa");
  const provider = getBillingProvider();
  const billing = await getById<Billing>(BILLING, billingId);
  if (!billing) throw new Error("Cobrança não encontrada");
  const blocked = reviewBlocker(billing, provider.name, now.getTime());
  if (blocked) throw new Error(blocked);
  const externalId = billing.externalId!;
  const r = await provider.cancelCharge(billing);
  const paidAlready = Boolean(r.alreadyPaid);
  const bankSays = r.message ?? (paidAlready ? "o banco diz que o cliente já pagou este boleto" : "sem detalhe");
  if (paidAlready && isOpen(billing)) throw new Error(`O boleto não foi baixado: ${bankSays}. Use «Conferir de novo» para dar a baixa na cobrança pelo pagamento do banco.`);
  if (!r.ok && !paidAlready) throw new Error(`O banco não baixou o boleto (nosso número ${externalId}): ${bankSays}. Tente de novo ou peça a baixa no Net Empresa.`);
  const at = now.toISOString();
  type WriteOff = { error: string } | { before: Billing; reopened: boolean };
  const out = await patchInTx<WriteOff>(billingId, (current) => {
    if (current.externalId !== externalId) return { patch: null, result: { error: "O boleto desta cobrança mudou durante a baixa: recarregue a tela" } };
    if (paidAlready || !isOpen(current)) return { patch: { ...deletes(current, ["emissionProblems", "emissionWarnings"]), updatedAt: at }, result: { before: current, reopened: false } };
    return {
      patch: { ...deletes(current, ["provider", "externalId", "boleto", "pix", "paymentUrl", "emissionProblems", "emissionWarnings", ...ATTEMPT_FIELDS]), chargeStatus: "aguardando_emissao_manual", updatedAt: at },
      result: { before: current, reopened: true },
    };
  });
  if (!out) throw new Error("Cobrança não encontrada");
  if ("error" in out) throw new Error(out.error);
  const { before, reopened } = out;
  const contract = await getById<Contract>(COLLECTIONS.contracts, before.contractId);
  const where = `${billingLabel(before)}${ofBilling(before, contract)}`;
  // Com o vencimento passado o banco não registra boleto novo: «Emitir no banco» não serve mais.
  const overdue = reopened && dateKey(before.dueDate) < dateKey(now);
  const message = paidAlready
    ? `O boleto (nosso número ${externalId}) não precisa de baixa: ${bankSays}. A cobrança continua ${before.status}; a conciliação automática trata o pagamento e avisa o Financeiro.`
    : `Boleto baixado no banco (nosso número ${externalId}): o cliente não pode mais pagá-lo. ${
        !reopened
          ? `A cobrança continua ${before.status}.`
          : overdue
            ? `A cobrança ficou sem boleto e ${OVERDUE_WITHOUT_BOLETO}.`
            : "A cobrança ficou sem boleto: corrija a causa das diferenças e use «Emitir no banco»."
      }`;
  await emitEvent({
    type: "billing.updated",
    actor,
    clientId: before.clientId,
    entity: { type: "billing", id: billingId },
    title: paidAlready ? `Boleto a baixar já pago no banco: ${where}` : `Boleto baixado no banco: ${where}`,
    description: [`${actor.name} pediu a baixa do boleto (nosso número ${externalId})`, bankSays, `diferenças: ${(before.emissionProblems ?? []).join(" · ")}`, message]
      .filter(Boolean)
      .join(" · "),
    department: "financeiro",
    payload: { billingId, contractId: before.contractId, emission: paidAlready ? "ja_pago" : "baixado", provider: before.provider ?? null, externalId, problems: before.emissionProblems ?? [], reopened },
    timeline: false,
  });
  const after = await getById<Billing>(BILLING, billingId);
  if (!after) throw new Error("Cobrança não encontrada");
  return { billing: after, kind: paidAlready ? "ja_pago" : "baixado", externalId, reopened, attention: paidAlready || overdue, message };
}

// ---------------------------------------------------------------------------
// Boleto baixado pelo banco (2b-2d-3): o prazo para pagar terminou
// ---------------------------------------------------------------------------

/** A cobrança ainda tem o boleto do banco (condição para gravar nele sem recriar o que saiu da cobrança). */
export const HAS_BANK_BOLETO: WhereClause = ["boleto.nossoNumero", "!=", ""];

/**
 * Guarda no boleto da cobrança que ele foi consultado no banco agora (a conciliação consulta cada um no máximo uma vez
 * por dia) e a data-limite para pagamento que a consulta informou (o boleto vencido só volta a ser consultado depois
 * dela). Só no mesmo boleto (nosso número), sem reler nem travar a cobrança.
 */
export async function rememberBankCheck(b: Pick<Billing, "id" | "externalId" | "boleto">, paymentDeadline: string | undefined, now: Date = new Date()): Promise<void> {
  const at = now.toISOString();
  const news = paymentDeadline && paymentDeadline !== b.boleto?.paymentDeadline ? { "boleto.paymentDeadline": paymentDeadline, updatedAt: at } : {};
  await updateMany(BILLING, [b.id], [["externalId", "==", b.externalId], HAS_BANK_BOLETO], { "boleto.checkedAt": at, ...news });
}

export interface DroppedBoleto {
  /** A cobrança como estava (ainda com o boleto). */
  before: Billing;
  /** Nosso número do boleto baixado. */
  externalId: string;
  /** O que aconteceu e o próximo passo (para quem conferiu e para o aviso ao Financeiro). */
  message: string;
}

/**
 * Boleto baixado pelo banco (2b-2d-3; decisão do titular em 11/12/2026): a consulta mostra baixado o boleto da cobrança
 * em aberto — o prazo para pagar terminou (baixa por decurso de prazo) ou houve outra baixa (pedido no Net Empresa,
 * medida judicial, registro duplicado). O cliente não pode mais pagá-lo, então ele sai da cobrança (provedor, nosso
 * número, boleto, Pix e link de pagamento) e vai para o histórico `writtenOffBoletos` — a conciliação ainda acha a
 * cobrança pelo nosso número. Sem boleto, o INTEROS não o envia mais (mensagens, régua e PDF) e o Portal do Cliente
 * mostra «Solicitar 2ª via». A cobrança fica "aguardando emissão manual": o INTEROS não emite outro sozinho (D-c). O
 * Financeiro recebe um aviso, uma vez. null = nada mudou (a cobrança não está mais em aberto ou já tem outro boleto).
 */
export async function dropWrittenOffBoleto(billingId: string, externalId: string, detail: ChargeDetail, actor: UserRef, now: Date = new Date()): Promise<DroppedBoleto | null> {
  const at = now.toISOString();
  type Drop = { before: Billing; entry: BillingWrittenOffBoleto };
  const out = await patchInTx<Drop | null>(billingId, (current) => {
    if (!isOpen(current) || !current.provider || current.externalId !== externalId) return { patch: null, result: null };
    const paymentDeadline = detail.paymentDeadline ?? current.boleto?.paymentDeadline;
    const entry: BillingWrittenOffBoleto = {
      provider: current.provider,
      externalId,
      ...(detail.providerStatus ? { bankStatus: detail.providerStatus } : {}),
      ...(detail.writtenOffAt ? { writtenOffAt: detail.writtenOffAt } : {}),
      ...(paymentDeadline ? { paymentDeadline } : {}),
      removedAt: at,
    };
    return {
      patch: {
        ...deletes(current, ["provider", "externalId", "boleto", "pix", "paymentUrl", "emissionProblems", "emissionWarnings", ...ATTEMPT_FIELDS]),
        chargeStatus: "aguardando_emissao_manual",
        writtenOffBoletos: [...(current.writtenOffBoletos ?? []), entry],
        updatedAt: at,
      },
      result: { before: current, entry },
    };
  });
  if (!out) return null;
  const { before, entry } = out;
  const contract = await getById<Contract>(COLLECTIONS.contracts, before.contractId);
  const where = `${billingLabel(before)}${ofBilling(before, contract)}`;
  const facts = [entry.bankStatus ? `situação no banco: ${entry.bankStatus}` : null, entry.paymentDeadline ? `prazo para pagar até ${formatDateKey(entry.paymentDeadline)}` : null].filter(Boolean).join(", ");
  const next = dateKey(before.dueDate) < dateKey(now) ? `Para cobrar: ${OVERDUE_WITHOUT_BOLETO}.` : "Para cobrar, use «Emitir no banco» ou registre um boleto emitido no Net Empresa com «Registrar boleto».";
  const message = `O banco baixou o boleto desta cobrança (nosso número ${externalId}${facts ? `; ${facts}` : ""}) e o cliente não pode mais pagá-lo. O boleto saiu da cobrança: o INTEROS não o envia mais e o Portal do Cliente mostra «Solicitar 2ª via». ${next}`;
  await emitEvent({
    type: "billing.updated",
    actor,
    clientId: before.clientId,
    entity: { type: "billing", id: billingId },
    title: `Boleto baixado pelo banco: ${where}`,
    description: message,
    department: "financeiro",
    payload: {
      billingId,
      contractId: before.contractId,
      emission: "baixado_pelo_banco",
      provider: entry.provider,
      externalId,
      bankStatus: entry.bankStatus ?? null,
      writtenOffAt: entry.writtenOffAt ?? null,
      paymentDeadline: entry.paymentDeadline ?? null,
    },
    timeline: false,
  });
  await notifyFinance(before, contract, { title: `Boleto baixado pelo banco: ${billingLabel(before)}${dotNumber(before, contract)}`, body: message, key: `boleto_baixado_banco_${billingId}_${externalId}` });
  return { before, externalId, message };
}
