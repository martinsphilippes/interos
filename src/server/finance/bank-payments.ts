import "server-only";
/**
 * Baixa automática dos pagamentos informados pelo banco (Bradesco 2b-2c-2, docs/integracao-bradesco.md). Só age com o
 * provedor de cobrança conectado — nunca inventa pagamento.
 *
 * - `reconcileBankPayments` (varredura `conciliacao_bancaria`, de hora em hora no horário comercial): lê a lista de
 *   pagos do provedor (`listPayments`) em fatias de até 10 dias, até ontem, e dá a baixa de tudo o que veio. O que já
 *   foi lido por inteiro fica marcado (bank-payments-state.ts): a rodada seguinte continua dali, relendo os últimos 7
 *   dias; a marca só avança depois da fatia completa e sem erro, então a rodada que para no meio não perde pagamento.
 *   A consulta uma a uma (`getChargeDetail`) é a reserva: todos os boletos em aberto quando a lista falha (ou não
 *   existe); com ela, só o emitido antes do que a lista alcança e o vencido que o banco pode ter baixado (2b-2d-3: sem
 *   a data-limite para pagamento conhecida ou com ela passada): baixado → sai da cobrança (`dropWrittenOffBoleto`);
 *   em aberto → a data-limite fica guardada e ele só volta a ser consultado depois dela. Cada boleto é consultado no
 *   máximo uma vez por dia, os que estão há mais tempo sem conferir primeiro.
 * - `watchBankPayments` (conferência rápida, a cada 5 minutos pelo agendador da Central — 2b-2c-2e): a lista de pagos
 *   só mostra o pagamento no dia útil seguinte, mas a consulta mostra o Pix do boleto pago em até 20 minutos. Consulta
 *   um a um os boletos em aberto — os que vencem perto de hoje a cada rodada, os demais a cada 15 minutos
 *   (`pickPaymentChecks`, pela mesma marca `boleto.checkedAt`: o que ela já consultou hoje a reserva da conciliação não
 *   consulta de novo), no máximo 25 por rodada e dentro do prazo da rodada — e dá a baixa pelo mesmo caminho.
 * - `checkBankPayment` («Conferir pagamento», 2b-2c-2b): consulta na hora o boleto de uma cobrança e, se pago, dá a
 *   baixa pelo mesmo caminho; boleto baixado pelo banco numa cobrança em aberto sai dela (2b-2d-3).
 * - `adoptBankBoletoAndCheck` («Achei o boleto no banco», 2b-2c-2d): liga à cobrança com a emissão em dúvida o boleto
 *   achado no Net Empresa e, se ele já foi pago, dá a baixa pelo mesmo caminho.
 * - `recheckBankBoletoAndCheck` («Conferir de novo», 2b-2c-2d-2): refaz a conferência do boleto a conferir e, se ele já
 *   foi pago, dá a baixa pelo mesmo caminho.
 * - `applyBankPayment`: um pagamento do banco numa cobrança do INTEROS (caminho único da conciliação e do
 *   «Conferir pagamento»):
 *   - em aberto/vencida → `registerPayment` (origem "conciliacao", deduplicado em `payment_events`; o id do pagamento é
 *     o mesmo na lista e na consulta) com o valor da regra D-a (`decidePaidAmount`): fora da faixa que o boleto aceita,
 *     a baixa vai pelo valor da cobrança e o Financeiro recebe um aviso com os dois valores;
 *   - cancelada no INTEROS → nada muda na cobrança; o Financeiro recebe um aviso, uma vez, para decidir se devolve o
 *     dinheiro ou reativa a cobrança (D-b);
 *   - já paga com o mesmo pagamento → nada; paga por outro caminho (registro manual ou outro boleto) → aviso de
 *     possível pagamento em dobro, uma vez.
 * Decisões do titular em 10/12/2026 (D-a e D-b).
 */
import { createIfAbsent, getById, list, listLatest, orgQuery, updateMany, type WhereClause } from "@/server/db";
import { emitEvent } from "@/server/events";
import { billingProviderConnected, getBillingProvider, type BillingProvider, type ChargeDetail, type ProviderPayment, type ProviderPaymentList } from "@/server/integrations/billing-provider";
import { decidePaidAmount, extendCoverage, PAYMENT_WATCH, paymentsSlices, paymentsWindowStart, pickPaymentChecks, splitSlice, type LateCharges, type PaidAmountDecision, type PaymentsSlice } from "@/domain/bank-payment";
import { needsWriteOffCheck } from "@/domain/billing-emission";
import { COLLECTIONS, type Billing, type Contract, type PaymentEvent, type UserRef } from "@/domain/types";
import { dateKey, formatCurrency, formatDate, formatDateKey } from "@/lib/format";
import { inPoolBy } from "@/lib/pool";
import { adoptBankBoleto, dropWrittenOffBoleto, HAS_BANK_BOLETO, notifyFinance, recheckBankBoleto, rememberBankCheck } from "./bank-emission";
import { forgetPaidListCoverage, notifyBankPaymentsFailure, readBankPaymentsState, saveBankPaymentsFailure, saveBankPaymentsState } from "./bank-payments-state";
import { SYSTEM_ACTOR } from "./billing";
import { billingLabel } from "./billing-message";
import { PAYMENT_METHODS } from "./schemas";
import { getPaymentSettings, loadBilling, paymentEventDocId, registerPayment } from "./service";
import { billingNumber, isStandaloneBilling } from "@/domain/standalone-billing";

/** Folga antes do prazo da rodada para não começar uma consulta que não termina a tempo. */
const DEADLINE_MARGIN_MS = 10_000;
/** Baixas e consultas ao mesmo tempo (gentil com o banco); cobranças do mesmo cliente vão sempre uma depois da outra. */
const CONCURRENCY = 4;
/** Espera mínima pela resposta da lista de pagos (o cliente do banco desiste de cada página em 20 s). */
const MIN_LIST_WAIT_MS = 20_000;

export type BankPaymentOutcome =
  | { kind: "baixada"; amount: number; paidAt: string; divergence?: PaidAmountDecision["divergence"] }
  | { kind: "ja_processada" }
  | { kind: "parcial" }
  | { kind: "cancelada"; alerted: boolean }
  | { kind: "paga_antes"; alerted: boolean };

export interface BankPaymentInput extends ProviderPayment {
  charges?: LateCharges;
}

/** Id do evento da conciliação: o mesmo na lista e na consulta (a mesma baixa não se repete). */
const conciliationEventId = (b: Billing, p: ProviderPayment) => `conc_${b.externalId ?? p.externalId}_${p.externalPaymentId}`;

const where = (b: Billing, contract: Contract | null) => `${billingLabel(b)}${contract || isStandaloneBilling(b) ? ` · ${billingNumber(b, contract)}` : ""}`;

/** Data do pagamento informada pelo provedor: `AAAA-MM-DD` fica como está; data e hora vira o dia no fuso da operação. */
const dateKeyOf = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : dateKey(value));

/**
 * Reserva um aviso de exceção (cobrança cancelada, pagamento em dobro) em `payment_events`: devolve true só na primeira
 * vez — a lista de pagos mostra o mesmo pagamento por até 60 dias, e o aviso não se repete.
 */
async function claimNotice(provider: string, eventId: string, b: Billing, p: ProviderPayment, paidAt: string, message: string): Promise<boolean> {
  const r = await createIfAbsent<PaymentEvent>(COLLECTIONS.paymentEvents, paymentEventDocId(provider, eventId), {
    provider,
    eventId,
    source: "conciliacao",
    billingId: b.id,
    externalId: p.externalId,
    externalPaymentId: p.externalPaymentId,
    ...(p.paidAmount !== undefined ? { paidAmount: p.paidAmount } : {}),
    paidAt,
    receivedAt: new Date().toISOString(),
    result: "ignorado",
    message,
    createdBy: SYSTEM_ACTOR.id,
  });
  return r.created;
}

async function noteOnBilling(b: Billing, contract: Contract | null, title: string, description: string, payload: Record<string, unknown>, actor: UserRef): Promise<void> {
  await emitEvent({
    type: "note.added",
    actor,
    clientId: b.clientId,
    entity: { type: "billing", id: b.id },
    title,
    description,
    department: "financeiro",
    payload: { billingId: b.id, contractId: b.contractId, ...payload },
    timeline: false,
  });
}

/**
 * Aplica um pagamento informado pelo provedor a uma cobrança do INTEROS (regras D-a e D-b, no topo do arquivo). `b`
 * pode estar um pouco desatualizada: `registerPayment` relê a cobrança na transação.
 */
export async function applyBankPayment(b: Billing, p: BankPaymentInput, ctx: { provider: string; tolerance: number; now: Date; actor?: UserRef }): Promise<BankPaymentOutcome> {
  const actor = ctx.actor ?? SYSTEM_ACTOR;
  const paidAt = p.paidAt ? dateKeyOf(p.paidAt) : dateKey(ctx.now);
  const eventId = conciliationEventId(b, p);
  const paidText = `${p.paidAmount !== undefined ? `${formatCurrency(p.paidAmount)} ` : ""}em ${formatDateKey(paidAt)}`;

  if (b.status === "cancelada") {
    const contract = await getById<Contract>(COLLECTIONS.contracts, b.contractId);
    const message = `O cliente pagou ${paidText} o boleto (nosso número ${p.externalId}) desta cobrança, que está cancelada no INTEROS${b.cancelledAt ? ` desde ${formatDate(b.cancelledAt)}` : ""}. A cobrança continua cancelada: decida se devolve o dinheiro ao cliente ou reativa a cobrança.`;
    const first = await claimNotice(ctx.provider, `${eventId}_cancelada`, b, p, paidAt, message);
    if (first) {
      await noteOnBilling(b, contract, `Pagamento de cobrança cancelada: ${where(b, contract)}`, message, { bankPayment: "cobranca_cancelada", externalPaymentId: p.externalPaymentId }, actor);
      await notifyFinance(b, contract, { title: `Pagamento de cobrança cancelada: ${where(b, contract)}`, body: message, key: `pagamento_cancelada_${b.id}_${p.externalPaymentId}`, kind: "critica" });
    }
    return { kind: "cancelada", alerted: first };
  }

  if (b.status === "paga") {
    if (b.externalPaymentId === p.externalPaymentId) return { kind: "ja_processada" };
    const contract = await getById<Contract>(COLLECTIONS.contracts, b.contractId);
    const before = `${b.paidAmount !== undefined ? `${formatCurrency(b.paidAmount)} ` : ""}${b.paidAt ? `em ${formatDate(b.paidAt)}` : ""}`.trim();
    const how = b.paymentSource === "manual" ? `registro manual${b.method ? ` (${b.method})` : ""}` : `outro pagamento${b.externalPaymentId ? ` (${b.externalPaymentId})` : ""}`;
    const message = `O banco informou o pagamento do boleto (nosso número ${p.externalId}): ${paidText}. A cobrança já estava paga por ${how}${before ? `, ${before}` : ""}. Se foram dois pagamentos, devolva um ao cliente.`;
    const first = await claimNotice(ctx.provider, `${eventId}_dobro`, b, p, paidAt, message);
    if (first) {
      await noteOnBilling(b, contract, `Possível pagamento em dobro: ${where(b, contract)}`, message, { bankPayment: "pagamento_em_dobro", externalPaymentId: p.externalPaymentId }, actor);
      await notifyFinance(b, contract, { title: `Possível pagamento em dobro: ${where(b, contract)}`, body: message, key: `pagamento_dobro_${b.id}_${p.externalPaymentId}` });
    }
    return { kind: "paga_antes", alerted: first };
  }

  // Em aberto ou vencida: baixa pela regra do valor pago (D-a).
  const decision = decidePaidAmount({ billingAmount: b.amount, dueDate: dateKey(b.dueDate), paidAt, reported: p.paidAmount, charges: p.charges, tolerance: ctx.tolerance });
  const method = (PAYMENT_METHODS as readonly string[]).includes(b.method ?? "") ? (b.method as (typeof PAYMENT_METHODS)[number]) : "boleto";
  const r = await registerPayment(
    { billingId: b.id, paidAt, amount: decision.amount, method, source: "conciliacao", externalPaymentId: p.externalPaymentId, providerEventId: eventId, provider: ctx.provider },
    actor,
  );
  if (r.alreadyProcessed) return { kind: "ja_processada" };
  if (r.partial) return { kind: "parcial" };
  if (decision.divergence) {
    const d = decision.divergence;
    const contract = await getById<Contract>(COLLECTIONS.contracts, b.contractId);
    const range = d.max !== undefined ? `de ${formatCurrency(d.min)} a ${formatCurrency(d.max)}` : `a partir de ${formatCurrency(d.min)}`;
    const message = `O banco informou ${formatCurrency(d.reported)} pagos em ${formatDateKey(paidAt)} pelo boleto de ${formatCurrency(b.amount)} (nosso número ${p.externalId}), fora da faixa que o boleto aceita (${range}). O boleto não aceita pagamento parcial: a cobrança foi baixada pelo valor da cobrança, ${formatCurrency(decision.amount)}. Confira o valor recebido no Net Empresa.`;
    await noteOnBilling(b, contract, `Valor pago diferente do boleto: ${where(b, contract)}`, message, { bankPayment: "valor_divergente", reportedAmount: d.reported, registeredAmount: decision.amount, externalPaymentId: p.externalPaymentId }, actor);
    await notifyFinance(b, contract, { title: `Valor pago diferente do boleto: ${where(b, contract)}`, body: message, key: `pagamento_divergente_${b.id}_${p.externalPaymentId}` });
  }
  return { kind: "baixada", amount: decision.amount, paidAt, ...(decision.divergence ? { divergence: decision.divergence } : {}) };
}

/** Pagamento do provedor a partir da consulta de uma cobrança: o id do pagamento é o mesmo da lista de pagos. */
function paymentFromDetail(b: Billing, detail: ChargeDetail): BankPaymentInput {
  return {
    externalId: b.externalId!,
    externalPaymentId: detail.externalPaymentId ?? b.externalId!,
    ...(detail.paidAmount !== undefined ? { paidAmount: detail.paidAmount } : {}),
    ...(detail.paidAt ? { paidAt: detail.paidAt } : {}),
    ...(detail.charges ? { charges: detail.charges } : {}),
  };
}

export interface BankCheckResult {
  /**
   * Desfecho da baixa (boleto pago) ou o que o banco disse: ainda não pago, baixado no banco, situação a verificar.
   * "boleto_baixado": o banco baixou o boleto da cobrança em aberto e ele saiu dela (2b-2d-3).
   */
  kind: BankPaymentOutcome["kind"] | "nao_pago" | "baixado_no_banco" | "boleto_baixado" | "verificar";
  /** Texto para quem clicou. */
  message: string;
  /** Baixada pelo valor da cobrança porque o valor do banco ficou fora da faixa do boleto (D-a): pede conferência. */
  divergent?: boolean;
  /** Situação como o banco descreve (ex.: "A VENCER / VENCIDO"). */
  providerStatus?: string;
}

const notified = (alerted: boolean) => (alerted ? "o Financeiro foi avisado" : "o Financeiro já tinha sido avisado");

/**
 * Quando o banco ainda não confirma: o Pix do boleto aparece na consulta em até 20 minutos e o código de barras no dia
 * útil seguinte (manual do Bradesco); a conferência rápida (`watchBankPayments`) consulta de novo sozinha — a cada 5
 * minutos perto do vencimento, a cada 15 nos demais.
 */
export const NOT_YET_PAID_HINT =
  "Pagamento por Pix aparece no banco em até 20 minutos; pelo código de barras, no dia útil seguinte. O INTEROS confere sozinho a cada 5 a 15 minutos e dá a baixa assim que o banco confirmar.";

function checkMessage(outcome: BankPaymentOutcome): string {
  switch (outcome.kind) {
    case "baixada":
      return outcome.divergence
        ? `O banco confirma o pagamento, mas informou ${formatCurrency(outcome.divergence.reported)}, fora da faixa que o boleto aceita. A cobrança foi baixada pelo valor da cobrança, ${formatCurrency(outcome.amount)}, e o Financeiro foi avisado para conferir no Net Empresa.`
        : `Pagamento confirmado pelo banco: ${formatCurrency(outcome.amount)} em ${formatDateKey(outcome.paidAt)}. A cobrança foi baixada.`;
    case "ja_processada":
      return "O banco confirma o pagamento, que já estava registrado no INTEROS.";
    case "parcial":
      return "O banco informou um valor menor que o da cobrança: ficou registrado como pagamento parcial, com pendência.";
    case "cancelada":
      return `O banco confirma o pagamento, mas a cobrança está cancelada no INTEROS: ela continua cancelada e ${notified(outcome.alerted)} para decidir entre devolver o dinheiro e reativar a cobrança.`;
    case "paga_antes":
      return `O banco confirma o pagamento do boleto, mas a cobrança já estava paga por outro caminho (possível pagamento em dobro): ${notified(outcome.alerted)}.`;
  }
}

/**
 * «Conferir pagamento» (2b-2c-2b): consulta agora, no provedor de cobrança, o boleto de uma cobrança emitida nele; se
 * está pago, dá a baixa pelo mesmo caminho da conciliação (`applyBankPayment`: regras D-a e D-b, sem baixa em dobro).
 * Baixado pelo banco numa cobrança em aberto: o boleto sai da cobrança (`dropWrittenOffBoleto`, 2b-2d-3). Fora isso,
 * nada muda na cobrança (só a data da consulta e a data-limite para pagamento ficam guardadas): devolve o que o banco
 * disse.
 */
export async function checkBankPayment(billingId: string, actor: UserRef, now: Date = new Date()): Promise<BankCheckResult> {
  if (!billingProviderConnected()) throw new Error("O banco não está conectado ao INTEROS: confira o pagamento no Net Empresa");
  const provider = getBillingProvider();
  const b = await loadBilling(billingId);
  if (!b.externalId || b.provider !== provider.name) throw new Error("Esta cobrança não tem boleto emitido pelo INTEROS no banco: confira o pagamento no Net Empresa e use «Registrar pagamento»");
  const detail: ChargeDetail = provider.getChargeDetail ? await provider.getChargeDetail(b) : { status: await provider.getChargeStatus(b) };
  const providerStatus = detail.providerStatus ? { providerStatus: detail.providerStatus } : {};
  const situation = detail.providerStatus ? ` (situação no banco: ${detail.providerStatus})` : "";
  if (detail.status === "pago") {
    const { toleranciaValor: tolerance } = await getPaymentSettings();
    const outcome = await applyBankPayment(b, paymentFromDetail(b, detail), { provider: provider.name, tolerance, now, actor });
    return { kind: outcome.kind, message: checkMessage(outcome), ...(outcome.kind === "baixada" && outcome.divergence ? { divergent: true } : {}), ...providerStatus };
  }
  if (detail.status === "cancelado") {
    const dropped = await dropWrittenOffBoleto(b.id, b.externalId, detail, actor, now);
    if (dropped) return { kind: "boleto_baixado", message: dropped.message, ...providerStatus };
    return { kind: "baixado_no_banco", message: `O boleto está baixado no banco${situation} e não recebe mais pagamento. Se o cliente pagou de outro jeito, use «Registrar pagamento».`, ...providerStatus };
  }
  await rememberBankCheck(b, detail.paymentDeadline, now);
  if (detail.status === "pendente" || detail.status === "vencido") {
    return { kind: "nao_pago", message: `O banco ainda não confirma o pagamento deste boleto${situation}. ${NOT_YET_PAID_HINT}`, ...providerStatus };
  }
  return { kind: "verificar", message: `O banco informou uma situação que o INTEROS não sabe ler${situation}: confira o boleto no Net Empresa.`, ...providerStatus };
}

/** O boleto consultado já está pago, mas a baixa não saiu na hora (o erro fica no log). */
const SETTLE_LATER = "O banco mostra o boleto pago, mas a baixa não saiu agora: use «Conferir pagamento no banco» ou aguarde a conciliação automática.";

/**
 * Baixa da cobrança pelo pagamento que a consulta do boleto mostrou (`applyBankPayment`: regras D-a e D-b; o id do
 * pagamento é o da lista de pagos, sem baixa em dobro). null = a baixa falhou agora: o que já foi gravado na cobrança
 * fica, e a conciliação (ou «Conferir pagamento») tenta de novo.
 */
async function settleFoundPayment(billing: Billing, detail: ChargeDetail, actor: UserRef, now: Date, logLabel: string): Promise<BankPaymentOutcome | null> {
  try {
    const { toleranciaValor: tolerance } = await getPaymentSettings();
    return await applyBankPayment(billing, paymentFromDetail(billing, detail), { provider: getBillingProvider().name, tolerance, now, actor });
  } catch (error) {
    console.error(`[financeiro] ${logLabel}`, billing.id, error);
    // O pagamento pode ser de um dia que a lista de pagos já leu, quando o boleto ainda não era desta cobrança: relê.
    await forgetPaidListCoverage(getBillingProvider().name).catch((e) => console.error("[financeiro] marca da lista de pagos", e));
    return null;
  }
}

const divergentOf = (outcome: BankPaymentOutcome) => (outcome.kind === "baixada" && outcome.divergence ? { divergent: true } : {});

export interface AdoptBoletoResult {
  /** "ligado": boleto ligado, sem pagamento no banco; com o boleto já pago, o desfecho da baixa. */
  kind: "ligado" | BankPaymentOutcome["kind"];
  /** Texto para quem informou o nosso número. */
  message: string;
  /** Avisos do boleto ligado (ex.: a consulta não trouxe o Pix copia e cola). */
  warnings: string[];
  /** Baixada pelo valor da cobrança porque o valor do banco ficou fora da faixa do boleto (D-a): pede conferência. */
  divergent?: boolean;
}

/**
 * «Achei o boleto no banco» (2b-2c-2d): liga à cobrança com a emissão em dúvida o boleto achado no Net Empresa
 * (`adoptBankBoleto`: consultado e conferido no banco) e, se a consulta já mostra o boleto pago, dá a baixa na hora pelo
 * caminho da conciliação (`applyBankPayment`: regras D-a e D-b; o id do pagamento é o da lista de pagos, sem baixa em
 * dobro). Pagamento em processamento fica para a conciliação automática, como qualquer boleto em aberto.
 */
export async function adoptBankBoletoAndCheck(billingId: string, nossoNumero: string, actor: UserRef, now: Date = new Date()): Promise<AdoptBoletoResult> {
  const { billing, found } = await adoptBankBoleto(billingId, nossoNumero, actor, now);
  const warnings = found.charge.warnings ?? [];
  const linked = `Boleto ligado à cobrança: nosso número ${billing.externalId}, conferido no banco (seu número, valor, vencimento e conta).`;
  if (found.detail.status !== "pago") {
    const situation = found.detail.providerStatus ? ` Situação no banco: ${found.detail.providerStatus}.` : "";
    return { kind: "ligado", message: `${linked} A dúvida da emissão acabou.${situation}`, warnings };
  }
  // O boleto já está ligado: a falha da baixa não desfaz isso.
  const outcome = await settleFoundPayment(billing, found.detail, actor, now, "baixa do boleto ligado");
  if (!outcome) return { kind: "ligado", message: `${linked} ${SETTLE_LATER}`, warnings };
  return { kind: outcome.kind, message: `${linked} ${checkMessage(outcome)}`, warnings, ...divergentOf(outcome) };
}

export interface RecheckBoletoResult {
  /**
   * "liberado": passou na conferência — o boleto está pronto para envio; "a_conferir": continua com diferenças e não
   * vai ao cliente; com o boleto já pago, o desfecho da baixa.
   */
  kind: "liberado" | "a_conferir" | BankPaymentOutcome["kind"];
  /** Texto para quem conferiu. */
  message: string;
  /** As diferenças que continuam (a conferir) ou os avisos do boleto liberado (ex.: a consulta não trouxe o Pix). */
  details: string[];
  /** Baixada pelo valor da cobrança porque o valor do banco ficou fora da faixa do boleto (D-a): pede conferência. */
  divergent?: boolean;
}

/**
 * «Conferir de novo» (boleto a conferir, 2b-2c-2d-2): refaz no banco a conferência do boleto da cobrança
 * (`recheckBankBoleto`) e, se a consulta mostra o boleto pago, dá a baixa na hora pelo caminho da conciliação — com ou
 * sem diferenças: o boleto foi registrado pelo INTEROS para esta cobrança e a conciliação automática também o baixaria.
 */
export async function recheckBankBoletoAndCheck(billingId: string, actor: UserRef, now: Date = new Date()): Promise<RecheckBoletoResult> {
  const { billing, found, released } = await recheckBankBoleto(billingId, actor, now);
  const nosso = billing.externalId ?? found.charge.externalId;
  const pending = released ? "liberado" : "a_conferir";
  if (found.detail.status !== "pago") {
    const situation = found.detail.providerStatus ? ` Situação no banco: ${found.detail.providerStatus}.` : "";
    if (released) return { kind: pending, message: `Boleto conferido de novo no banco: as diferenças sumiram e ele está liberado para envio (nosso número ${nosso}).${situation}`, details: found.charge.warnings ?? [] };
    const next = found.detail.status === "cancelado" ? "Use «Baixar no banco» para tirá-lo da cobrança e depois «Emitir no banco»." : "Se ele não for corrigido no banco, use «Baixar no banco» e depois «Emitir no banco».";
    return { kind: pending, message: `O boleto (nosso número ${nosso}) continua com diferenças e não vai ao cliente. ${next}${situation}`, details: found.problems };
  }
  const head = released ? `Boleto conferido de novo no banco (nosso número ${nosso}).` : `O boleto (nosso número ${nosso}) tem diferenças, mas o banco já recebeu o pagamento.`;
  const details = released ? (found.charge.warnings ?? []) : [];
  const outcome = await settleFoundPayment(billing, found.detail, actor, now, "baixa do boleto conferido de novo");
  if (!outcome) return { kind: pending, message: `${head} ${SETTLE_LATER}`, details: released ? details : found.problems };
  return { kind: outcome.kind, message: `${head} ${checkMessage(outcome)}`, details, ...divergentOf(outcome) };
}

// ---------------------------------------------------------------------------
// Conciliação (varredura `conciliacao_bancaria`)
// ---------------------------------------------------------------------------

export interface BankReconciliationResult {
  /** Varredura ignorada (provedor não conectado, ou falta algo para falar com ele). */
  skipped: boolean;
  reason?: string;
  /** Período de pagamento lido na lista de pagos nesta rodada (quando o provedor tem a lista). */
  range?: { from: string; to: string };
  /** Pagamentos na lista. */
  listed: number;
  /** A leitura da lista parou antes do fim: o resto fica para a próxima rodada. */
  incomplete: boolean;
  /** Por que a lista de pagos falhou: os boletos em aberto passam a ser consultados um a um. */
  listError?: string;
  /** Cobranças consultadas uma a uma. */
  checked: number;
  paid: number;
  /** Baixadas pelo valor da cobrança porque o banco informou um valor fora da faixa (D-a), com aviso. */
  divergent: number;
  alreadyProcessed: number;
  partial: number;
  /** Pagamentos de cobranças canceladas no INTEROS (D-b): só aviso. */
  cancelledPaid: number;
  /** Cobranças já pagas por outro caminho: aviso de possível pagamento em dobro. */
  paidElsewhere: number;
  /** Boletos pagos que não são de cobranças do INTEROS (emitidos fora dele). */
  unmatched: number;
  /** Boletos que o banco baixou (ex.: o prazo para pagar terminou) e saíram da cobrança em aberto (2b-2d-3). */
  writtenOff: number;
  /** Baixas e consultas que ficaram para a próxima rodada (prazo da rodada). */
  leftForNextRun: number;
  errors: string[];
}

const BILLING = COLLECTIONS.billing;
/** Consultas sem nenhuma resposta até a rodada desistir: é o banco (ou o acesso a ele) que está fora, não o boleto. */
const GIVE_UP_AFTER = 8;
/** O que acontece com as baixas enquanto a conferência falha (aviso das 24 h). */
const NOTHING_CHECKED = "Enquanto isso, nenhum pagamento é conferido: confira no Net Empresa e use «Registrar pagamento».";
const CHECKED_ONE_BY_ONE = "Enquanto isso, o INTEROS consulta os boletos em aberto um a um, cada um uma vez por dia: a baixa sai, mas demora mais.";
const OTHERS_SETTLED = "Os outros pagamentos continuam sendo baixados.";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Falha que vale para todas as consultas (rede, banco fora do ar, TLS, certificado, credencial, configuração): a rodada
 * da conferência rápida para na primeira. A recusa de um título só (resposta do banco) não para.
 */
const SYSTEMIC_BANK_ERRORS = new Set(["rede", "tls_servidor", "certificado", "credenciais", "acesso", "configuracao"]);
function isSystemicBankError(error: unknown): boolean {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && SYSTEMIC_BANK_ERRORS.has(code);
}

/** Contagem dos desfechos da baixa (conciliação diária e conferência rápida). */
type OutcomeTally = Pick<BankReconciliationResult, "paid" | "divergent" | "alreadyProcessed" | "partial" | "cancelledPaid" | "paidElsewhere">;

function tallyOutcome(t: OutcomeTally, outcome: BankPaymentOutcome): void {
  if (outcome.kind === "baixada") {
    t.paid += 1;
    if (outcome.divergence) t.divergent += 1;
  } else if (outcome.kind === "ja_processada") t.alreadyProcessed += 1;
  else if (outcome.kind === "parcial") t.partial += 1;
  else if (outcome.kind === "cancelada") t.cancelledPaid += 1;
  else t.paidElsewhere += 1;
}

/** Dia da emissão do boleto (`AAAA-MM-DD`): o registrado na cobrança ou, sem ele, o da criação da cobrança. */
const emissionDay = (b: Billing) => dateKey(b.boleto?.emitidoEm ?? b.createdAt);

/** Fila da consulta uma a uma: nunca conferido ou há mais tempo sem conferir primeiro; depois, o vencimento mais antigo. */
const byLastCheck = (a: Billing, b: Billing) => (a.boleto?.checkedAt ?? "").localeCompare(b.boleto?.checkedAt ?? "") || a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id);

/** Cobranças em aberto com boleto emitido no provedor. */
async function openBankBillings(provider: string): Promise<Billing[]> {
  const read = (status: Billing["status"]) => list<Billing>(BILLING, { where: [["provider", "==", provider], ["status", "==", status]] });
  return (await Promise.all([read("aberta"), read("vencida")])).flat().filter((b) => b.externalId);
}

/**
 * Acha a cobrança de cada boleto pago da lista: entre as em aberto (já lidas); depois, a paga ou cancelada com o mesmo
 * boleto; por último, a cobrança de que o boleto saiu porque o banco o baixou (2b-2d-3). Lê só o que a lista pede.
 */
function billingFinder(provider: string, open: Billing[]): (externalIds: string[]) => Promise<Map<string, Billing>> {
  const openByBoleto = new Map(open.map((b) => [b.externalId!, b]));
  const ofProvider: WhereClause[] = [["provider", "==", provider]];
  let writtenOff: Map<string, Billing> | undefined;
  return async (externalIds) => {
    const found = new Map<string, Billing>();
    for (const id of externalIds) if (openByBoleto.has(id)) found.set(id, openByBoleto.get(id)!);
    const missing = () => externalIds.filter((id) => !found.has(id));
    for (const [id, [b]] of await listLatest<Billing>(BILLING, "externalId", missing(), "createdAt", 1, ofProvider)) found.set(id, b);
    const rest = missing();
    if (rest.length > 0) {
      if (!writtenOff) {
        writtenOff = new Map();
        const snap = await orgQuery(BILLING).where("writtenOffBoletos", ">", []).get();
        for (const doc of snap.docs) {
          const b = { ...(doc.data() as Omit<Billing, "id">), id: doc.id } as Billing;
          for (const w of b.writtenOffBoletos ?? []) if (w.provider === provider) writtenOff.set(w.externalId, b);
        }
      }
      for (const id of rest) if (writtenOff.has(id)) found.set(id, writtenOff.get(id)!);
    }
    return found;
  };
}

/** Espera `work` por no máximo `ms`: um banco lento não pode levar o tempo da rodada inteira. */
async function withinTime<T>(work: Promise<T>, ms: number): Promise<T> {
  if (!Number.isFinite(ms)) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  work.catch(() => undefined); // a resposta que chegar depois do prazo não vira erro sem dono
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("o banco não terminou a lista dentro do tempo da rodada")), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

interface PaidListPart extends ProviderPaymentList {
  slice: PaymentsSlice;
}

/**
 * Lê a lista de pagos fatia a fatia, tirando cada uma de `queue` na hora do pedido (o que sobrar em `queue` não foi
 * lido). A fatia que o banco não entrega inteira volta dividida ao meio; o pagamento que já veio não se repete. Lança o
 * motivo quando o banco não responde. Cada pedido pode usar dois terços do tempo que resta: o último terço fica para a
 * consulta uma a uma, se a lista falhar.
 */
async function* readPaidList(provider: BillingProvider, queue: PaymentsSlice[], now: Date, timeLeft: () => number): AsyncGenerator<PaidListPart> {
  const seen = new Set<string>();
  // A primeira fatia é pedida mesmo sem tempo: toda rodada mostra se o banco responde.
  for (let first = true; queue.length > 0 && (first || timeLeft() > 0); first = false) {
    const slice = queue.shift()!;
    const listed = await withinTime(provider.listPayments!({ from: slice.from, to: slice.to }, now), Math.max(MIN_LIST_WAIT_MS, (timeLeft() * 2) / 3));
    const halves = listed.complete ? [] : splitSlice(slice);
    if (halves) queue.unshift(...halves);
    const payments = listed.payments.filter((p) => {
      const key = `${p.externalId}|${p.externalPaymentId}`;
      return !seen.has(key) && seen.add(key);
    });
    yield { ...listed, payments, slice };
    if (!halves) throw new Error(`o dia ${formatDateKey(slice.from)} tem mais pagamentos do que a lista do banco entrega`);
  }
}

/**
 * Conciliação bancária (varredura `conciliacao_bancaria`): dá baixa nas cobranças pagas no provedor e tira da cobrança o
 * boleto que o banco baixou (ver o topo do arquivo). Só as cobranças emitidas no provedor em uso (`provider` +
 * `externalId`); o pagamento de um boleto que já saiu da cobrança (`writtenOffBoletos`) ainda a acha. Pode parar no meio
 * (prazo, queda) e rodar de novo: a baixa repetida é reconhecida pelo id do pagamento.
 */
export async function reconcileBankPayments(now: Date = new Date(), options: { deadline?: number } = {}): Promise<BankReconciliationResult> {
  const result: BankReconciliationResult = { skipped: false, listed: 0, incomplete: false, checked: 0, paid: 0, divergent: 0, alreadyProcessed: 0, partial: 0, cancelledPaid: 0, paidElsewhere: 0, unmatched: 0, writtenOff: 0, leftForNextRun: 0, errors: [] };
  if (!billingProviderConnected()) return { ...result, skipped: true, reason: "provedor de cobrança não conectado" };
  const provider = getBillingProvider();
  const [open, stored] = await Promise.all([openBankBillings(provider.name), readBankPaymentsState(provider.name)]);
  let state = stored;
  const failed = async (error: string, effect: string) => {
    state = await saveBankPaymentsFailure(provider.name, state, error, now);
    if (open.length > 0) await notifyBankPaymentsFailure(state, effect, now);
  };
  // Falta algo para falar com o banco (no Bradesco: certificado de produção, dados do contrato de cobrança).
  const notReady = provider.blocker ? await provider.blocker(now) : null;
  if (notReady) {
    await failed(notReady, NOTHING_CHECKED);
    return { ...result, skipped: true, reason: notReady };
  }

  const { toleranciaValor: tolerance } = await getPaymentSettings();
  const ctx = { provider: provider.name, tolerance, now };
  const today = dateKey(now);
  const timeLeft = () => (options.deadline === undefined ? Infinity : options.deadline - DEADLINE_MARGIN_MS - Date.now());
  const hasTime = () => timeLeft() >= 0;
  /** Cobranças já tratadas nesta rodada. */
  const done = new Set<string>();
  let settleError: string | undefined;
  const settle = async (b: Billing, p: BankPaymentInput) => {
    try {
      const outcome = await applyBankPayment(b, p, ctx);
      done.add(b.id);
      if (outcome.kind === "baixada") {
        result.paid += 1;
        if (outcome.divergence) result.divergent += 1;
      } else if (outcome.kind === "ja_processada") result.alreadyProcessed += 1;
      else if (outcome.kind === "parcial") result.partial += 1;
      else if (outcome.kind === "cancelada") result.cancelledPaid += 1;
      else result.paidElsewhere += 1;
    } catch (error) {
      settleError ??= message(error);
      result.errors.push(`${b.id}: ${message(error)}`);
    }
  };

  // 1. Lista de pagos, fatia a fatia. A marca do que já foi lido só avança com a fatia completa e todas as baixas feitas:
  //    depois de um erro ela para (as fatias seguintes ainda são lidas), e a próxima rodada relê a partir dali.
  const oldest = open.map(emissionDay).sort()[0];
  if (provider.listPayments) {
    const findBillings = billingFinder(provider.name, open);
    const queue = paymentsSlices({ today, oldestOpenEmission: oldest, coverage: state.coverage });
    try {
      for await (const { slice, payments, charges, complete } of readPaidList(provider, queue, now, timeLeft)) {
        const { range } = result;
        result.range = { from: range && range.from < slice.from ? range.from : slice.from, to: range && range.to > slice.to ? range.to : slice.to };
        result.listed += payments.length;
        const billings = await findBillings(payments.map((p) => p.externalId));
        const work: { b: Billing; p: ProviderPayment }[] = [];
        for (const p of payments) {
          const b = billings.get(p.externalId);
          if (!b) result.unmatched += 1;
          else if (b.status === "paga" && b.externalPaymentId === p.externalPaymentId) result.alreadyProcessed += 1;
          else work.push({ b, p });
        }
        const left = await inPoolBy(work, CONCURRENCY, ({ b }) => b.clientId, ({ b, p }) => settle(b, { ...p, charges }), hasTime);
        if (left > 0) {
          result.leftForNextRun += left;
          result.incomplete = true;
          break;
        }
        if (!complete || settleError) continue;
        const coverage = extendCoverage(state.coverage, slice);
        if (coverage.since === state.coverage?.since && coverage.until === state.coverage.until) continue;
        state = { ...state, coverage };
        await saveBankPaymentsState(provider.name, state);
      }
      if (queue.length > 0) result.incomplete = true;
    } catch (error) {
      result.incomplete = true;
      result.listError = message(error);
      result.errors.push(`lista de pagos: ${result.listError}`);
    }
  }

  // 2. Consulta uma a uma: sem a lista (ou se ela falhou), todas as em aberto; com ela, as emitidas antes do que ela
  //    alcança e as vencidas que o banco pode ter baixado (2b-2d-3). Cada boleto, uma vez por dia no máximo.
  const oneByOne = !provider.listPayments || result.listError !== undefined;
  const reach = paymentsWindowStart(today, oldest);
  const since = state.coverage && state.coverage.since < reach ? state.coverage.since : reach;
  const mayBeWrittenOff = (b: Billing) => needsWriteOffCheck({ dueKey: dateKey(b.dueDate), paymentDeadline: b.boleto?.paymentDeadline }, today);
  const toConsult = open.filter((b) => !done.has(b.id) && dateKey(b.boleto?.checkedAt) !== today && (oneByOne || emissionDay(b) < since || mayBeWrittenOff(b))).sort(byLastCheck);
  let answered = 0;
  const unanswered: string[] = [];
  let consultError: string | undefined;
  result.leftForNextRun += await inPoolBy(
    toConsult,
    CONCURRENCY,
    (b) => b.clientId,
    async (b) => {
      result.checked += 1;
      let detail: ChargeDetail;
      try {
        detail = provider.getChargeDetail ? await provider.getChargeDetail(b) : { status: await provider.getChargeStatus(b) };
        answered += 1;
      } catch (error) {
        unanswered.push(b.id);
        consultError ??= message(error);
        result.errors.push(`${b.id}: ${message(error)}`);
        return;
      }
      if (detail.status === "pago") return settle(b, paymentFromDetail(b, detail));
      try {
        if (detail.status !== "cancelado") await rememberBankCheck(b, detail.paymentDeadline, now);
        else if (await dropWrittenOffBoleto(b.id, b.externalId!, detail, SYSTEM_ACTOR, now)) result.writtenOff += 1;
      } catch (error) {
        result.errors.push(`${b.id}: ${message(error)}`);
      }
    },
    () => hasTime() && (answered > 0 || unanswered.length < GIVE_UP_AFTER),
  );
  // O boleto sem resposta espera até amanhã, para não segurar a fila — menos quando nenhum teve resposta (banco fora).
  if (answered > 0 && unanswered.length > 0) await updateMany(BILLING, unanswered, [HAS_BANK_BOLETO], { "boleto.checkedAt": now.toISOString() });

  // 3. Desde quando falha, para o aviso das 24 h. Parar pelo prazo não é falha: a próxima rodada continua.
  if (result.listError) await failed(result.listError, consultError && answered === 0 ? NOTHING_CHECKED : CHECKED_ONE_BY_ONE);
  else if (settleError) await failed(`um pagamento informado pelo banco não pôde ser baixado (${settleError})`, OTHERS_SETTLED);
  else if (consultError && answered === 0 && !provider.listPayments) await failed(consultError, NOTHING_CHECKED);
  else if (!result.incomplete && state.failingSince) await saveBankPaymentsState(provider.name, { ...state, failingSince: null, lastError: null });
  return result;
}

// ---------------------------------------------------------------------------
// Conferência rápida (a cada 5 minutos, pelo agendador da Central) — 2b-2c-2e
// ---------------------------------------------------------------------------

/** Tempo da rodada para começar consultas novas (a rota do agendador tem 5 minutos para todos os passos). */
const WATCH_BUDGET_MS = 25_000;

export interface BankWatchResult extends OutcomeTally {
  /** Rodada ignorada (provedor não conectado ou faltando algo para falar com o banco). */
  skipped: boolean;
  reason?: string;
  /** Boletos em aberto no provedor. */
  open: number;
  /** Boletos consultados nesta rodada. */
  checked: number;
  /** Boletos que o banco baixou e saíram da cobrança em aberto (2b-2d-3). */
  writtenOff: number;
  /** No prazo de consulta, mas ficaram para a próxima rodada (limite de vagas ou de tempo, ou a rodada parou). */
  leftForNextRun: number;
  errors: string[];
}

/** Resumo de uma rodada (passo "pagamentos no banco" do agendador da Central). */
export function watchSummary(r: BankWatchResult): string {
  if (r.skipped) return `ignorada: ${r.reason}`;
  if (r.checked === 0 && r.leftForNextRun === 0) return `nada a consultar agora (${r.open} boleto(s) em aberto no banco)`;
  return [
    `${r.checked} de ${r.open} boleto(s) em aberto consultado(s)`,
    `${r.paid} baixada(s)`,
    r.divergent ? `${r.divergent} pelo valor da cobrança (valor do banco fora da faixa)` : null,
    r.alreadyProcessed ? `${r.alreadyProcessed} já processada(s)` : null,
    r.partial ? `${r.partial} parcial(is)` : null,
    r.cancelledPaid ? `${r.cancelledPaid} de cobrança cancelada (aviso)` : null,
    r.paidElsewhere ? `${r.paidElsewhere} já paga(s) por outro caminho (aviso)` : null,
    r.writtenOff ? `${r.writtenOff} boleto(s) baixado(s) pelo banco saíram da cobrança (aviso)` : null,
    r.leftForNextRun ? `${r.leftForNextRun} para a próxima rodada` : null,
    r.errors.length ? `${r.errors.length} erro(s)` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Conferência rápida dos pagamentos (2b-2c-2e): chamada a cada 5 minutos pelo agendador da Central (pg_cron do
 * Supabase → /api/cron/central). Consulta no banco, um a um, os boletos em aberto escolhidos por `pickPaymentChecks`
 * (os que vencem perto de hoje a cada rodada; os demais a cada 15 minutos; no máximo 25 por rodada) e, pago, dá a baixa pelo
 * caminho único da conciliação (`applyBankPayment`: regras D-a e D-b, sem baixa em dobro); baixado pelo banco, o boleto
 * sai da cobrança (`dropWrittenOffBoleto`); em aberto, só a data-limite para pagamento fica guardada (quando muda).
 * A conciliação (`reconcileBankPayments`, de hora em hora, com a lista de pagos) continua: ela pega o que esta rodada
 * não alcançou.
 */
export async function watchBankPayments(now: Date = new Date(), options: { budgetMs?: number; max?: number } = {}): Promise<BankWatchResult> {
  const result: BankWatchResult = { skipped: false, open: 0, checked: 0, paid: 0, divergent: 0, alreadyProcessed: 0, partial: 0, cancelledPaid: 0, paidElsewhere: 0, writtenOff: 0, leftForNextRun: 0, errors: [] };
  if (!billingProviderConnected()) return { ...result, skipped: true, reason: "provedor de cobrança não conectado" };
  const provider = getBillingProvider();
  const notReady = provider.blocker ? await provider.blocker(now) : null;
  if (notReady) return { ...result, skipped: true, reason: notReady };

  const started = Date.now();
  const budget = options.budgetMs ?? WATCH_BUDGET_MS;
  // Só o boleto que está na cobrança (o "a conferir", sem os dados do boleto, não vai ao cliente: fica com a
  // conciliação) — é nele que a marca da consulta grava.
  const open = (await openBankBillings(provider.name)).filter((b) => b.boleto?.nossoNumero);
  result.open = open.length;
  // A última consulta de cada boleto é a mesma marca da conciliação (`boleto.checkedAt`): o que esta rodada consultou
  // hoje a consulta de reserva da conciliação não repete, e o «Conferir pagamento» também conta.
  const lastChecked: Record<string, string | undefined> = {};
  for (const b of open) lastChecked[b.id] = b.boleto?.checkedAt;
  const pick = pickPaymentChecks(
    open.map((b) => ({ id: b.id, dueKey: dateKey(b.dueDate) })),
    lastChecked,
    now,
    dateKey(now),
    options.max !== undefined ? { ...PAYMENT_WATCH, max: options.max } : PAYMENT_WATCH,
  );

  if (pick.ids.length > 0) {
    const byId = new Map(open.map((b) => [b.id, b]));
    const { toleranciaValor: tolerance } = await getPaymentSettings();
    const ctx = { provider: provider.name, tolerance, now };
    for (const id of pick.ids) {
      if (Date.now() - started > budget) break;
      const b = byId.get(id)!;
      result.checked += 1;
      try {
        const detail: ChargeDetail = provider.getChargeDetail ? await provider.getChargeDetail(b) : { status: await provider.getChargeStatus(b) };
        if (detail.status === "pago") tallyOutcome(result, await applyBankPayment(b, paymentFromDetail(b, detail), ctx));
        else if (detail.status === "cancelado") {
          if (await dropWrittenOffBoleto(b.id, b.externalId!, detail, SYSTEM_ACTOR, now)) result.writtenOff += 1;
        }
        // Consultado agora (e a data-limite para pagamento, quando muda). Pago ou baixado, a cobrança já saiu da fila;
        // a marca só grava no mesmo boleto que ainda está na cobrança.
        if (detail.status !== "cancelado") await rememberBankCheck(b, detail.paymentDeadline, now);
      } catch (error) {
        result.errors.push(`${b.id}: ${message(error)}`);
        // Banco fora do ar, rede, certificado ou credencial: as outras consultas falhariam igual — para a rodada, sem
        // marcar o boleto como consultado (a consulta de reserva da conciliação continua valendo para ele hoje).
        if (isSystemicBankError(error)) break;
        // Recusa só deste boleto: conta como consultado e volta à fila no próprio intervalo, sem passar na frente.
        await rememberBankCheck(b, undefined, now).catch(() => undefined);
      }
    }
  }
  // Os que estavam no prazo de consulta e não couberam nesta rodada (limite de vagas ou de tempo, ou a rodada parou).
  result.leftForNextRun = Math.max(0, pick.due - result.checked);
  if (result.errors.length) console.error(`[financeiro] conferência rápida dos pagamentos: ${result.errors.length} erro(s)`, result.errors.slice(0, 5));
  return result;
}
