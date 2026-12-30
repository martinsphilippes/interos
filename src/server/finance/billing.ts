import "server-only";
/**
 * Regras de cobrança: plano de parcelas de um contrato, critérios do gate de liberação, aging de
 * contas a receber e a marcação das vencidas (na leitura, quando são poucas, e na varredura `cobrancas_vencidas`).
 */
import { getManyByIds, list, nowIso, updateMany, type ListOptions } from "@/server/db";
import { emitEvent } from "@/server/events";
import { dateKey, formatCurrency, formatDate } from "@/lib/format";
import { inPoolBy } from "@/lib/pool";
import { COLLECTIONS, type Billing, type Client, type Contract, type UserRef } from "@/domain/types";
import { splitInstallments } from "@/domain/sale-closing";
import { unpaidSince } from "@/domain/bank-payment";
import type { FinanceGateSettings, ReleaseCheck, ReleaseGate } from "./schemas";

export const SYSTEM_ACTOR: UserRef = { id: "system", name: "INTEROS (automação)" };

const TYPE_LABEL: Record<Billing["type"], string> = { setup: "Adesão", mensalidade: "Mensalidade", hardware: "Hardware", servico: "Serviço" };

// ---------------------------------------------------------------------------
// Datas
// ---------------------------------------------------------------------------

/** Hoje (AAAA-MM-DD) no fuso da operação. */
export function todayKey(): string {
  return dateKey(new Date());
}

/** ISO de uma data AAAA-MM-DD às 12:00 UTC (09:00 em São Paulo), padrão dos vencimentos. */
export function dueIso(key: string): string {
  return `${key.slice(0, 10)}T12:00:00.000Z`;
}

/** Dia `day` do mês `offset` meses depois de AAAA-MM (limitado ao último dia do mês). */
export function dayInMonth(yearMonth: string, offset: number, day: number): string {
  const [y, m] = yearMonth.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + offset, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const d = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day, last), 12));
  return d.toISOString();
}

/** Diferença em dias corridos entre duas chaves AAAA-MM-DD (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b.slice(0, 10)}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
}

/** Primeiro vencimento padrão: próximo dia `billingDay` que esteja a pelo menos 3 dias de hoje. */
export function defaultFirstDueDate(billingDay: number): string {
  const today = todayKey();
  for (let offset = 0; offset < 3; offset++) {
    const candidate = dayInMonth(today.slice(0, 7), offset, billingDay);
    if (daysBetween(today, dateKey(candidate)) >= 3) return candidate;
  }
  return dayInMonth(today.slice(0, 7), 1, billingDay);
}

// ---------------------------------------------------------------------------
// Plano de cobranças
// ---------------------------------------------------------------------------

export type BillingDraft = Pick<Billing, "clientId" | "contractId" | "type" | "competence" | "installment" | "amount" | "dueDate" | "status" | "method">;

/**
 * Cobranças de um contrato: adesão e hardware no primeiro vencimento; mensalidades do prazo
 * (recorrência mensal = 1 por mês; anual = 1 por ano no valor de 12 meses; único = nenhuma).
 * Forma de pagamento: a combinada na venda (`contract.paymentMethod`), boleto para contratos antigos.
 * Adesão parcelada (`contract.setupInstallments` > 1): N cobranças "setup" (parcela 1..N), a 1ª no primeiro
 * vencimento e as demais no dia de vencimento dos meses seguintes; centavos exatos (a última leva o resto).
 */
export function buildBillingPlan(contract: Contract, firstDueDate: string): BillingDraft[] {
  const drafts: BillingDraft[] = [];
  const firstKey = dateKey(firstDueDate);
  const base = { clientId: contract.clientId, contractId: contract.id, status: "aberta" as const, method: contract.paymentMethod ?? "boleto" };
  if (contract.setupTotal > 0) {
    const parts = splitInstallments(round2(contract.setupTotal), contract.setupInstallments ?? 1);
    if (parts.length === 1) drafts.push({ ...base, type: "setup", competence: firstKey.slice(0, 7), amount: round2(contract.setupTotal), dueDate: firstDueDate });
    else
      parts.forEach((amount, i) => {
        const dueDate = i === 0 ? firstDueDate : dayInMonth(firstKey.slice(0, 7), i, contract.billingDay);
        drafts.push({ ...base, type: "setup", competence: dateKey(dueDate).slice(0, 7), installment: i + 1, amount, dueDate });
      });
  }
  if (contract.hardwareTotal > 0) drafts.push({ ...base, type: "hardware", competence: firstKey.slice(0, 7), amount: round2(contract.hardwareTotal), dueDate: firstDueDate });
  if (contract.monthlyTotal > 0 && contract.recurrence !== "unico") {
    const step = contract.recurrence === "anual" ? 12 : 1;
    const count = contract.recurrence === "anual" ? Math.max(1, Math.ceil(contract.termMonths / 12)) : contract.termMonths;
    const amount = round2(contract.monthlyTotal * step);
    for (let i = 0; i < count; i++) {
      // A 1ª parcela vence junto com a adesão; as demais no dia de vencimento dos meses seguintes.
      const dueDate = i === 0 ? firstDueDate : dayInMonth(firstKey.slice(0, 7), i * step, contract.billingDay);
      drafts.push({ ...base, type: "mensalidade", competence: dateKey(dueDate).slice(0, 7), installment: i + 1, amount, dueDate });
    }
  }
  return drafts;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Cobrança recorrente: extensão do plano (D24b) e estado derivado "vencido"
// ---------------------------------------------------------------------------

/** Id determinístico de uma cobrança gerada pelo plano/extensão: bill_<contrato>_m<n> (mensalidade), _s<n> (adesão), _h<n> (hardware). */
export function billingDocId(contractId: string, type: Billing["type"], n: number, attempt = 1): string {
  const prefix = type === "mensalidade" ? "m" : type === "setup" ? "s" : type === "hardware" ? "h" : "v";
  return `bill_${contractId}_${prefix}${n}${attempt > 1 ? `_r${attempt}` : ""}`;
}

/** Passo (meses) entre mensalidades e valor de cada uma conforme a recorrência do contrato. */
export function recurringStep(contract: Pick<Contract, "recurrence" | "monthlyTotal">): { step: number; amount: number } {
  const step = contract.recurrence === "anual" ? 12 : 1;
  return { step, amount: round2(contract.monthlyTotal * step) };
}

/** Maior parcela de mensalidade existente (não cancelada) e a cobrança correspondente. */
export function lastRecurringBilling(billings: Billing[]): { installment: number; billing?: Billing } {
  const recurring = billings.filter((b) => b.type === "mensalidade" && b.status !== "cancelada");
  const installment = recurring.reduce((max, b) => Math.max(max, b.installment ?? 0), 0);
  return { installment, billing: recurring.find((b) => (b.installment ?? 0) === installment) };
}

export interface ExtendBillingPlanInput {
  /** Primeira parcela a gerar (normalmente a maior existente + 1). */
  fromInstallment: number;
  months: number;
  /** Vencimento da parcela `fromInstallment` (ISO); as seguintes caem no dia de vencimento dos meses seguintes. */
  firstDueDate: string;
  /** Valor de cada mensalidade (padrão: mensalidade atual do contrato × passo da recorrência). */
  monthlyAmount?: number;
}

/**
 * Extensão do plano de cobranças (puro): `months` mensalidades a partir de `fromInstallment`, mantendo a numeração
 * (`installment`) e a competência pelo vencimento. Recorrência anual gera 1 parcela por ano no valor de 12 meses.
 */
export function extendBillingPlan(contract: Contract, input: ExtendBillingPlanInput): BillingDraft[] {
  if (contract.recurrence === "unico" || input.months <= 0) return [];
  const { step, amount: defaultAmount } = recurringStep(contract);
  const amount = round2(input.monthlyAmount ?? defaultAmount);
  if (amount <= 0) return [];
  const firstKey = dateKey(input.firstDueDate);
  const base = { clientId: contract.clientId, contractId: contract.id, status: "aberta" as const, method: contract.paymentMethod ?? "boleto" };
  const drafts: BillingDraft[] = [];
  for (let i = 0; i < input.months; i++) {
    const dueDate = i === 0 ? dueIso(firstKey) : dayInMonth(firstKey.slice(0, 7), i * step, contract.billingDay);
    drafts.push({ ...base, type: "mensalidade", competence: dateKey(dueDate).slice(0, 7), installment: input.fromInstallment + i, amount, dueDate });
  }
  return drafts;
}

/** Vencimento da parcela `n` a partir da última mensalidade existente (mesmo dia de vencimento, meses seguintes). */
export function nextRecurringDueDate(contract: Pick<Contract, "billingDay" | "recurrence">, last: Billing, n: number): string {
  const step = contract.recurrence === "anual" ? 12 : 1;
  return dayInMonth(dateKey(last.dueDate).slice(0, 7), (n - (last.installment ?? 0)) * step, contract.billingDay);
}

/** Contrato com prazo indeterminado (sem prazo) ou com renovação automática: a cobrança segue o horizonte rolante. */
export function hasRollingBilling(contract: Pick<Contract, "autoRenew" | "termMonths">): boolean {
  return Boolean(contract.autoRenew) || !(contract.termMonths > 0);
}

/**
 * Mensalidades que faltam gerar (D24b): para contratos com horizonte rolante, até cobrir `today + horizonMonths`;
 * para contratos com prazo fixo, até completar o prazo (`termMonths`). Nunca refaz parcelas abaixo da maior
 * existente (buracos vêm de cancelamentos deliberados). Devolve os números das parcelas a criar.
 */
export function pendingRecurringInstallments(contract: Contract, billings: Billing[], options: { horizonMonths: number; today?: string; months?: number }): number[] {
  if (contract.recurrence === "unico" || contract.monthlyTotal <= 0) return [];
  const { installment: max, billing: last } = lastRecurringBilling(billings);
  if (!last || max <= 0) return [];
  const step = contract.recurrence === "anual" ? 12 : 1;
  let target = max;
  if (options.months !== undefined) target = max + Math.max(0, Math.floor(options.months / step));
  else if (hasRollingBilling(contract)) {
    const today = options.today ?? todayKey();
    const horizonEnd = dayInMonth(today.slice(0, 7), options.horizonMonths, 28);
    let n = max;
    while (n - max < 60) {
      const due = nextRecurringDueDate(contract, last, n + 1);
      if (due > horizonEnd) break;
      n += 1;
    }
    target = n;
  } else {
    const term = contract.recurrence === "anual" ? Math.max(1, Math.ceil(contract.termMonths / 12)) : contract.termMonths;
    target = Math.max(max, term);
  }
  const out: number[] = [];
  for (let n = max + 1; n <= target; n++) out.push(n);
  return out;
}

/** Contrato liberado cuja vigência terminou (estado DERIVADO: nada muda no banco). Fica fora do MRR e ganha o badge "Vencido". */
export function isContractExpired(contract: Pick<Contract, "status" | "endDate">, today = todayKey()): boolean {
  return contract.status === "liberado" && Boolean(contract.endDate) && dateKey(contract.endDate) < today;
}

// ---------------------------------------------------------------------------
// Gate de liberação
// ---------------------------------------------------------------------------

/** Cobrança que o gate exige paga, conforme a configuração (null quando nenhuma é exigida). */
export function requiredPaymentBilling(billings: Billing[], requirement: FinanceGateSettings["exigePagamento"]): Billing | null {
  const active = billings.filter((b) => b.status !== "cancelada").sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (a.installment ?? 0) - (b.installment ?? 0));
  if (requirement === "nenhum" || active.length === 0) return null;
  if (requirement === "setup") return active.find((b) => b.type === "setup") ?? active[0];
  return active.find((b) => b.type === "mensalidade" && b.installment === 1) ?? active.find((b) => b.type === "mensalidade") ?? active[0];
}

export function allSigned(contract: Pick<Contract, "signers">): boolean {
  return contract.signers.length > 0 && contract.signers.every((s) => s.status === "assinado");
}

/** Avalia os critérios configuráveis do gate financeiro para o botão "Liberar para implantação". */
export function evaluateReleaseGate(contract: Contract, billings: Billing[], settings: FinanceGateSettings): ReleaseGate {
  const active = billings.filter((b) => b.status !== "cancelada");
  const checks: ReleaseCheck[] = [];
  checks.push({ key: "cobrancas", label: "Cobranças geradas", ok: active.length > 0, detail: active.length > 0 ? `${active.length} cobrança(s)` : "Gere as cobranças do contrato" });
  if (settings.exigeContratoAssinado) {
    const signed = contract.signers.filter((s) => s.status === "assinado").length;
    checks.push({ key: "assinatura", label: "Contrato assinado por todos", ok: allSigned(contract), detail: `${signed}/${contract.signers.length} assinatura(s)` });
  }
  if (settings.exigePagamento !== "nenhum") {
    const required = requiredPaymentBilling(billings, settings.exigePagamento);
    const label = settings.exigePagamento === "setup" ? "Adesão paga" : "Primeira mensalidade paga";
    checks.push({
      key: "pagamento",
      label,
      ok: required?.status === "paga",
      detail: required ? `${TYPE_LABEL[required.type]}${required.installment ? ` ${required.installment}` : ""} · ${formatCurrency(required.amount)} · vence ${formatDate(required.dueDate)}` : "Nenhuma cobrança gerada",
    });
  }
  checks.push({ key: "pendencia", label: "Sem pendência financeira", ok: contract.status !== "pendencia", detail: contract.pendingReason });
  const releasable = contract.status !== "liberado" && contract.status !== "cancelado";
  return { ok: releasable && checks.every((c) => c.ok), checks, settings };
}

/**
 * Status do contrato derivado do seu estado (usado ao resolver pendência e após pagamentos).
 * Liberado e cancelado são terminais e não mudam aqui.
 */
export function deriveContractStatus(contract: Contract, billings: Billing[], settings: FinanceGateSettings): Contract["status"] {
  if (contract.status === "liberado" || contract.status === "cancelado") return contract.status;
  if (!contract.signatureEnvelopeId) return "aguardando_contrato";
  if (!allSigned(contract)) return "aguardando_assinatura";
  const active = billings.filter((b) => b.status !== "cancelada");
  if (active.length === 0) return "assinado";
  const required = requiredPaymentBilling(billings, settings.exigePagamento === "nenhum" ? "setup" : settings.exigePagamento);
  return required?.status === "paga" ? "pago" : "aguardando_pagamento";
}

// ---------------------------------------------------------------------------
// Vencidas
// ---------------------------------------------------------------------------

/**
 * Até quantas cobranças da mesma rodada são avisadas uma a uma; acima disso (o vencimento do mês), um aviso só, com a
 * quantidade e o total. Vale para vencidas, recusas do banco e vencidas sem boleto.
 */
export const ONE_BY_ONE_MAX = 5;
/** Lote da troca de status: o prazo é conferido entre um lote e outro, e todo lote trocado emite os seus eventos. */
const OVERDUE_BATCH = 25;
/** Eventos ao mesmo tempo (cada um calcula a saúde do cliente e roda as automações). */
const OVERDUE_CONCURRENCY = 4;

/** Cobrança em aberto com vencimento anterior a hoje (fuso da operação). */
export function isPastDue(billing: Pick<Billing, "status" | "dueDate">, today = todayKey()): boolean {
  return billing.status === "aberta" && dateKey(billing.dueDate) < today;
}

/**
 * Vencida que já pode ser marcada e avisada. A de boleto do banco espera o dia em que o pagamento feito no vencimento
 * aparece (`unpaidSince`); até lá, só as telas a mostram vencida.
 */
export function isUnpaid(billing: Pick<Billing, "status" | "dueDate" | "externalId">, today = todayKey()): boolean {
  return isPastDue(billing, today) && (!billing.externalId || unpaidSince(dateKey(billing.dueDate)) <= today);
}

/**
 * Marca como vencidas as cobranças em aberto `due` e emite `payment.overdue` uma única vez por cobrança: a troca do lote
 * confere o status de cada uma travada, então duas rodadas ao mesmo tempo não duplicam o evento. Com mais de
 * `ONE_BY_ONE_MAX`, os eventos saem com `groupedNotice` (sem o aviso individual, ver `onPaymentOverdue`) e quem chama
 * manda o aviso agrupado do que passou por `onMarked`. Devolve quantas ficaram para depois do prazo.
 */
export async function markOverdue(due: Billing[], options: { deadline?: number; onMarked?: (marked: Billing[]) => void; onError?: (billing: Billing, error: unknown) => void } = {}): Promise<number> {
  const grouped = due.length > ONE_BY_ONE_MAX;
  for (let i = 0; i < due.length; i += OVERDUE_BATCH) {
    if (options.deadline !== undefined && Date.now() >= options.deadline) return due.length - i;
    const batch = due.slice(i, i + OVERDUE_BATCH);
    const changed = new Set(await updateMany(COLLECTIONS.billing, batch.map((b) => b.id), [["status", "==", "aberta"]], { status: "vencida", updatedAt: nowIso() }));
    const marked = batch.filter((b) => changed.has(b.id));
    options.onMarked?.(marked);
    const clients = await getManyByIds<Client>(COLLECTIONS.clients, marked.map((b) => b.clientId));
    await inPoolBy(marked, OVERDUE_CONCURRENCY, (b) => b.clientId, async (b) => {
      try {
        await emitEvent({
          type: "payment.overdue",
          actor: SYSTEM_ACTOR,
          clientId: b.clientId,
          entity: { type: "billing", id: b.id },
          title: `Cobrança vencida: ${TYPE_LABEL[b.type]}${b.installment ? ` ${b.installment}` : ""} de ${formatCurrency(b.amount)}`,
          description: `${clients.get(b.clientId)?.tradeName ?? "Cliente"} · vencimento ${formatDate(b.dueDate)}`,
          department: "financeiro",
          payload: { billingId: b.id, contractId: b.contractId, clientId: b.clientId, type: b.type, installment: b.installment ?? null, amount: b.amount, dueDate: b.dueDate, ...(grouped ? { groupedNotice: true } : {}) },
        });
      } catch (error) {
        if (!options.onError) throw error;
        options.onError(b, error);
      }
    });
  }
  return 0;
}

/**
 * Devolve a lista com as cobranças que já passaram do vencimento como vencidas. Poucas, são gravadas na hora; muitas
 * (acima de `ONE_BY_ONE_MAX`), só na leitura: a tela não espera centenas de gravações, que são da varredura.
 */
export async function sweepOverdue(billings: Billing[]): Promise<Billing[]> {
  const today = todayKey();
  const due = billings.filter((b) => isPastDue(b, today));
  if (due.length === 0) return billings;
  const unpaid = due.filter((b) => isUnpaid(b, today));
  if (unpaid.length <= ONE_BY_ONE_MAX) await markOverdue(unpaid);
  return billings.map((b) => (isPastDue(b, today) ? { ...b, status: "vencida" as const } : b));
}

/** Lista cobranças já com a varredura de vencidas aplicada. */
export async function listBillingsSwept(options: ListOptions = {}): Promise<Billing[]> {
  return sweepOverdue(await list<Billing>(COLLECTIONS.billing, options));
}

// ---------------------------------------------------------------------------
// Aging
// ---------------------------------------------------------------------------

export const AGING_BUCKETS = [
  { key: "a_vencer_0_7", label: "A vencer 0–7 dias", overdue: false },
  { key: "a_vencer_8_30", label: "A vencer 8–30 dias", overdue: false },
  { key: "a_vencer_31", label: "A vencer 31+ dias", overdue: false },
  { key: "vencida_1_15", label: "Vencidas 1–15 dias", overdue: true },
  { key: "vencida_16_30", label: "Vencidas 16–30 dias", overdue: true },
  { key: "vencida_31_60", label: "Vencidas 31–60 dias", overdue: true },
  { key: "vencida_60", label: "Vencidas 60+ dias", overdue: true },
] as const;
export type AgingBucketKey = (typeof AGING_BUCKETS)[number]["key"];

/** Faixa de aging de uma cobrança em aberto/vencida (dias em relação a hoje). */
export function agingBucket(billing: Pick<Billing, "dueDate">, today = todayKey()): AgingBucketKey {
  const days = daysBetween(today, dateKey(billing.dueDate));
  if (days >= 0) return days <= 7 ? "a_vencer_0_7" : days <= 30 ? "a_vencer_8_30" : "a_vencer_31";
  const late = -days;
  if (late <= 15) return "vencida_1_15";
  if (late <= 30) return "vencida_16_30";
  if (late <= 60) return "vencida_31_60";
  return "vencida_60";
}

/** Até quantos dias à frente o "a receber" conta como do curto prazo (a mesma fronteira das faixas acima). */
export const RECEIVABLE_SOON_DAYS = 30;

/**
 * "A receber" separado pelo prazo, com as mesmas faixas da Contas a Receber: `soon` = o que vence em até 30 dias (e o
 * que já venceu, se vier na lista); `later` = o que vence depois (as mensalidades que a cobrança recorrente já gerou
 * para os próximos meses), com as quantidades. Soma as cobranças recebidas como estão: quem chama escolhe quais (a
 * tela de Contratos passa só as em aberto — "Vence até" e "Programado" —, porque as vencidas têm cartão próprio).
 */
export function splitReceivable(billings: Pick<Billing, "dueDate" | "amount">[], today = todayKey()): { soon: number; later: number; soonCount: number; laterCount: number } {
  let soon = 0;
  let later = 0;
  let soonCount = 0;
  let laterCount = 0;
  for (const b of billings) {
    if (agingBucket(b, today) === "a_vencer_31") {
      later += b.amount;
      laterCount += 1;
    } else {
      soon += b.amount;
      soonCount += 1;
    }
  }
  const cents = (n: number) => Math.round(n * 100) / 100;
  return { soon: cents(soon), later: cents(later), soonCount, laterCount };
}

