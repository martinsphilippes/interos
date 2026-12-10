import "server-only";
/**
 * Baixa automática dos pagamentos informados pelo banco (Bradesco 2b-2c-2, docs/integracao-bradesco.md). Só age com o
 * provedor de cobrança conectado — nunca inventa pagamento.
 *
 * - `reconcileBankPayments` (varredura `conciliacao_bancaria`, diária): com a lista de pagos do provedor
 *   (`listPayments`), uma chamada traz os pagamentos desde a emissão do boleto em aberto mais antigo (no mínimo os
 *   últimos 7 dias, no máximo 60); o boleto em aberto emitido antes disso — ou todos, sem a lista ou quando ela falha —
 *   é consultado um a um (`getChargeDetail`).
 * - `applyBankPayment`: um pagamento do banco numa cobrança do INTEROS (caminho único da conciliação e, depois, do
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
import { createIfAbsent, list } from "@/server/db";
import { emitEvent } from "@/server/events";
import { billingProviderConnected, getBillingProvider, type ChargeDetail, type ProviderPayment } from "@/server/integrations/billing-provider";
import { decidePaidAmount, paymentsWindowStart, type LateCharges, type PaidAmountDecision } from "@/domain/bank-payment";
import { COLLECTIONS, type Billing, type Contract, type PaymentEvent, type UserRef } from "@/domain/types";
import { dateKey, formatCurrency, formatDate, formatDateKey } from "@/lib/format";
import { notifyFinance } from "./bank-emission";
import { SYSTEM_ACTOR } from "./billing";
import { billingLabel } from "./billing-message";
import { PAYMENT_METHODS } from "./schemas";
import { getPaymentSettings, loadContract, paymentEventDocId, registerPayment } from "./service";

/** Folga antes do prazo da rodada para não começar uma consulta que não termina a tempo. */
const DEADLINE_MARGIN_MS = 10_000;

export type BankPaymentOutcome =
  | { kind: "baixada"; amount: number; divergence?: PaidAmountDecision["divergence"] }
  | { kind: "ja_processada" }
  | { kind: "parcial" }
  | { kind: "cancelada"; alerted: boolean }
  | { kind: "paga_antes"; alerted: boolean };

export interface BankPaymentInput extends ProviderPayment {
  charges?: LateCharges;
}

/** Id do evento da conciliação: o mesmo na lista e na consulta (a mesma baixa não se repete). */
const conciliationEventId = (b: Billing, p: ProviderPayment) => `conc_${b.externalId ?? p.externalId}_${p.externalPaymentId}`;

const where = (b: Billing, contract: Contract | null) => `${billingLabel(b)}${contract ? ` · ${contract.number}` : ""}`;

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
    const contract = await loadContract(b.contractId).catch(() => null);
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
    const contract = await loadContract(b.contractId).catch(() => null);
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
    const contract = await loadContract(b.contractId).catch(() => null);
    const range = d.max !== undefined ? `de ${formatCurrency(d.min)} a ${formatCurrency(d.max)}` : `a partir de ${formatCurrency(d.min)}`;
    const message = `O banco informou ${formatCurrency(d.reported)} pagos em ${formatDateKey(paidAt)} pelo boleto de ${formatCurrency(b.amount)} (nosso número ${p.externalId}), fora da faixa que o boleto aceita (${range}). O boleto não aceita pagamento parcial: a cobrança foi baixada pelo valor da cobrança, ${formatCurrency(decision.amount)}. Confira o valor recebido no Net Empresa.`;
    await noteOnBilling(b, contract, `Valor pago diferente do boleto: ${where(b, contract)}`, message, { bankPayment: "valor_divergente", reportedAmount: d.reported, registeredAmount: decision.amount, externalPaymentId: p.externalPaymentId }, actor);
    await notifyFinance(b, contract, { title: `Valor pago diferente do boleto: ${where(b, contract)}`, body: message, key: `pagamento_divergente_${b.id}_${p.externalPaymentId}` });
  }
  return { kind: "baixada", amount: decision.amount, ...(decision.divergence ? { divergence: decision.divergence } : {}) };
}

export interface BankReconciliationResult {
  /** Varredura ignorada (provedor não conectado). */
  skipped: boolean;
  reason?: string;
  /** Período de pagamento pedido na lista de pagos (quando o provedor tem a lista). */
  range?: { from: string; to: string };
  /** Pagamentos na lista. */
  listed: number;
  /** A lista parou antes do fim: o resto fica para a próxima varredura. */
  incomplete: boolean;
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
  /** Consultas que ficaram para a próxima rodada (prazo da rodada). */
  leftForNextRun: number;
  errors: string[];
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Dia da emissão do boleto (`AAAA-MM-DD`): o registrado na cobrança ou, sem ele, o da criação da cobrança. */
const emissionDay = (b: Billing) => dateKey(b.boleto?.emitidoEm ?? b.createdAt);

/**
 * Conciliação diária (varredura `conciliacao_bancaria`): dá baixa nas cobranças pagas no provedor (ver o topo do
 * arquivo). Só as cobranças emitidas no provedor em uso (`provider` + `externalId`).
 */
export async function reconcileBankPayments(now: Date = new Date(), options: { deadline?: number } = {}): Promise<BankReconciliationResult> {
  const result: BankReconciliationResult = { skipped: false, listed: 0, incomplete: false, checked: 0, paid: 0, divergent: 0, alreadyProcessed: 0, partial: 0, cancelledPaid: 0, paidElsewhere: 0, unmatched: 0, leftForNextRun: 0, errors: [] };
  if (!billingProviderConnected()) return { ...result, skipped: true, reason: "provedor de cobrança não conectado" };
  const provider = getBillingProvider();
  const { toleranciaValor: tolerance } = await getPaymentSettings();
  const ctx = { provider: provider.name, tolerance, now };
  const today = dateKey(now);
  const emitted = (await list<Billing>(COLLECTIONS.billing)).filter((b) => b.externalId && b.provider === provider.name);
  const open = emitted.filter((b) => b.status === "aberta" || b.status === "vencida");
  const byExternalId = new Map(emitted.map((b) => [b.externalId!, b]));
  const done = new Set<string>();

  const tally = (outcome: BankPaymentOutcome) => {
    if (outcome.kind === "baixada") {
      result.paid += 1;
      if (outcome.divergence) result.divergent += 1;
    } else if (outcome.kind === "ja_processada") result.alreadyProcessed += 1;
    else if (outcome.kind === "parcial") result.partial += 1;
    else if (outcome.kind === "cancelada") result.cancelledPaid += 1;
    else result.paidElsewhere += 1;
  };

  // 1. Lista de pagos: uma chamada para o período todo.
  let listedFrom: string | null = null;
  if (provider.listPayments) {
    const oldest = open.map(emissionDay).sort()[0];
    const range = { from: paymentsWindowStart(today, oldest), to: today };
    result.range = range;
    try {
      const listed = await provider.listPayments(range, now);
      result.listed = listed.payments.length;
      result.incomplete = !listed.complete;
      for (const p of listed.payments) {
        const b = byExternalId.get(p.externalId);
        if (!b) {
          result.unmatched += 1;
          continue;
        }
        try {
          tally(await applyBankPayment(b, { ...p, charges: listed.charges }, ctx));
          done.add(b.id);
        } catch (error) {
          result.errors.push(`${b.id}: ${message(error)}`);
        }
      }
      listedFrom = range.from;
    } catch (error) {
      result.errors.push(`lista de pagos: ${message(error)}`);
    }
  }

  // 2. Consulta uma a uma: sem a lista (ou se ela falhou), todas as em aberto; com ela, só as emitidas antes da janela.
  const toConsult = open.filter((b) => !done.has(b.id) && (listedFrom === null || emissionDay(b) < listedFrom));
  for (const [i, b] of toConsult.entries()) {
    if (options.deadline !== undefined && Date.now() > options.deadline - DEADLINE_MARGIN_MS) {
      result.leftForNextRun = toConsult.length - i;
      break;
    }
    result.checked += 1;
    try {
      const detail: ChargeDetail = provider.getChargeDetail ? await provider.getChargeDetail(b) : { status: await provider.getChargeStatus(b) };
      if (detail.status !== "pago") continue;
      const payment: BankPaymentInput = {
        externalId: b.externalId!,
        externalPaymentId: detail.externalPaymentId ?? b.externalId!,
        ...(detail.paidAmount !== undefined ? { paidAmount: detail.paidAmount } : {}),
        ...(detail.paidAt ? { paidAt: detail.paidAt } : {}),
        ...(detail.charges ? { charges: detail.charges } : {}),
      };
      tally(await applyBankPayment(b, payment, ctx));
    } catch (error) {
      result.errors.push(`${b.id}: ${message(error)}`);
    }
  }
  return result;
}
