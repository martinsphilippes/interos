/**
 * Pagamentos informados pelo banco (Bradesco 2b-2c-2, docs/integracao-bradesco.md): regras puras da baixa automática
 * — o valor da baixa, a faixa de valores que o boleto aceita, a janela da lista de pagos e quais boletos a conferência
 * rápida (a cada 5 minutos) consulta em cada rodada. Sem rede e sem banco de dados.
 *
 * Decisão do titular em 10/12/2026 (D-a): o boleto do INTEROS não aceita pagamento parcial (`cindcdPgtoParcial` "N"),
 * então, com o boleto pago, um valor muito diferente do valor do boleto é leitura a conferir, nunca pagamento parcial.
 * A cobrança é baixada pelo valor da cobrança (o cliente não é cobrado de novo) e o Financeiro recebe um aviso com os
 * dois valores. O achado que motivou: no exemplo pago do simulador do Bradesco, título de R$ 150,00 e valor pago lido
 * como R$ 1,50 — exemplo incoerente ou outra escala do campo, só o primeiro boleto real pago confirma.
 */
import { addDaysKey, daysBetween } from "./readjustment";

/** Multa (% sobre o valor) e juros (% ao mês, cobrados por dia: valor × % ÷ 30) que o boleto cobra depois do vencimento. */
export interface LateCharges {
  finePct: number;
  interestMonthPct: number;
}

/** Até quantos dias atrás a lista de pagos alcança (a do Bradesco: 60). */
export const PAYMENTS_LOOKBACK_DAYS = 60;

/**
 * A lista de pagos olha sempre, no mínimo, os últimos dias: o banco mostra o pagamento com um dia útil de atraso, e há
 * fins de semana, feriados e rodadas perdidas. Também acha o pagamento de uma cobrança já cancelada (D-b).
 */
export const PAYMENTS_RECENT_DAYS = 7;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * O maior valor que o boleto aceita pago em `paidAt`: o valor, mais a multa e os juros de cada dia desde o vencimento.
 * Conta desde o próprio vencimento (o banco só começa depois dos dias de carência): a folga é a favor de não acusar
 * diferença. Datas `AAAA-MM-DD`.
 */
export function expectedPaidMax(input: { amount: number; dueDate: string; paidAt: string; charges: LateCharges }): number {
  const late = Math.max(0, daysBetween(input.dueDate.slice(0, 10), input.paidAt.slice(0, 10)));
  if (late === 0) return round2(input.amount);
  const fine = input.amount * (Math.max(0, input.charges.finePct) / 100);
  const interest = input.amount * (Math.max(0, input.charges.interestMonthPct) / 100 / 30) * late;
  return round2(input.amount + fine + interest);
}

export interface PaidAmountDecision {
  /** Valor da baixa. */
  amount: number;
  /** O banco informou um valor fora da faixa: a baixa vai pelo valor da cobrança e o Financeiro é avisado (D-a). */
  divergence?: { reported: number; min: number; max?: number };
}

/**
 * Valor da baixa de um boleto pago (D-a):
 * - sem o valor pago (ou zero), o valor da cobrança;
 * - dentro da faixa — do valor da cobrança menos a tolerância (`financeiro_baixa`) até o maior valor aceito
 *   (`expectedPaidMax`) mais a tolerância —, o valor pago (com multa e juros, quando houve atraso);
 * - fora dela, o valor da cobrança, com a diferença para o aviso.
 * A faixa sai sempre do valor da cobrança no INTEROS, nunca do valor do título informado pelo banco (que pode estar na
 * mesma escala errada). Sem a multa e os juros do provedor, não há limite de cima.
 */
export function decidePaidAmount(input: { billingAmount: number; dueDate: string; paidAt: string; reported?: number; charges?: LateCharges; tolerance: number }): PaidAmountDecision {
  const amount = round2(input.billingAmount);
  if (input.reported === undefined || !(input.reported > 0)) return { amount };
  const reported = round2(input.reported);
  const tolerance = Math.max(0, input.tolerance);
  const min = round2(amount - tolerance);
  const max = input.charges ? round2(expectedPaidMax({ amount, dueDate: input.dueDate, paidAt: input.paidAt, charges: input.charges }) + tolerance) : undefined;
  if (reported < min || (max !== undefined && reported > max)) return { amount, divergence: { reported, min, ...(max !== undefined ? { max } : {}) } };
  return { amount: reported };
}

/**
 * Início da janela da lista de pagos (`AAAA-MM-DD`): o dia da emissão do boleto em aberto mais antigo, no mínimo os
 * últimos `PAYMENTS_RECENT_DAYS` dias e no máximo `PAYMENTS_LOOKBACK_DAYS` atrás. O boleto em aberto emitido antes
 * disso é consultado um a um.
 */
export function paymentsWindowStart(today: string, oldestOpenEmission?: string): string {
  const floor = addDaysKey(today, -PAYMENTS_LOOKBACK_DAYS);
  const recent = addDaysKey(today, -PAYMENTS_RECENT_DAYS);
  const oldest = oldestOpenEmission?.slice(0, 10);
  const start = oldest && oldest < recent ? oldest : recent;
  return start < floor ? floor : start;
}

// ---------------------------------------------------------------------------
// Conferência rápida (a cada 5 minutos): quais boletos consultar agora
// ---------------------------------------------------------------------------

/**
 * Ritmo da conferência rápida dos pagamentos (`watchBankPayments`, chamada a cada 5 minutos pelo agendador da Central —
 * o pg_cron do Supabase). Motivo: o Pix do boleto aparece como pago na consulta do Bradesco em até 20 minutos, mas a
 * lista de pagos só no dia útil seguinte, e a conciliação completa roda uma vez por dia.
 * - "perto do vencimento" (de `hotAfterDays` dias atrás até `hotBeforeDays` dias à frente), quando o cliente costuma
 *   pagar: consultado a cada rodada (`hotEveryMs`);
 * - os demais boletos em aberto: a cada `warmEveryMs` (15 minutos) — o cliente também paga logo que recebe o boleto,
 *   muito antes do vencimento (o primeiro Pix pago, em 29/12/2026, veio 12 dias antes);
 * - `slackMs`: folga para a rodada seguinte não pular o boleto por segundos de diferença no relógio;
 * - no máximo `max` consultas por rodada (os perto do vencimento primeiro, mas os demais ficam com pelo menos
 *   `warmShare` das vagas): o resto fica para a próxima, e quem espera há mais tempo passa na frente.
 */
export interface PaymentWatchOptions {
  max: number;
  hotEveryMs: number;
  warmEveryMs: number;
  hotBeforeDays: number;
  hotAfterDays: number;
  slackMs: number;
  /** Fração mínima das vagas da rodada para os boletos longe do vencimento, quando há algum esperando. */
  warmShare: number;
}

export const PAYMENT_WATCH: PaymentWatchOptions = {
  max: 25,
  hotEveryMs: 5 * 60_000,
  warmEveryMs: 15 * 60_000,
  hotBeforeDays: 7,
  hotAfterDays: 10,
  slackMs: 60_000,
  warmShare: 0.2,
};

/** Um boleto em aberto para a conferência rápida: a cobrança e o vencimento (`AAAA-MM-DD`). */
export interface PaymentWatchItem {
  id: string;
  dueKey: string;
}

/** O boleto vence perto de hoje (`AAAA-MM-DD`): é consultado a cada rodada. */
export function isNearDue(dueKey: string, today: string, opts: Pick<PaymentWatchOptions, "hotBeforeDays" | "hotAfterDays"> = PAYMENT_WATCH): boolean {
  return dueKey >= addDaysKey(today, -opts.hotAfterDays) && dueKey <= addDaysKey(today, opts.hotBeforeDays);
}

/** Escolha de uma rodada: os boletos a consultar agora (em ordem) e quantos estavam vencidos para consulta. */
export interface PaymentWatchPick {
  /** Ids das cobranças a consultar, em ordem (os perto do vencimento primeiro). */
  ids: string[];
  /** Quantos estavam no prazo de consulta (os que passaram de `ids.length` ficam para a próxima rodada). */
  due: number;
}

/**
 * Os boletos a consultar nesta rodada: os que nunca foram consultados e os que passaram do próprio intervalo desde a
 * última consulta (`lastChecked`, ISO). Em cada grupo — perto do vencimento e os demais — vai primeiro quem nunca foi
 * consultado e depois quem está há mais tempo além do intervalo; empate pelo vencimento mais antigo.
 * Divisão das vagas (`opts.max`): os perto do vencimento têm a preferência, mas os demais ficam com pelo menos
 * `opts.warmShare` das vagas quando há algum esperando — um lote grande de boletos recém-emitidos (20 dias antes do
 * vencimento) não tira a vez dos que vencem agora, e um vencimento cheio não deixa os demais sem consulta.
 */
export function pickPaymentChecks(items: PaymentWatchItem[], lastChecked: Record<string, string | undefined>, now: Date, today: string, opts: PaymentWatchOptions = PAYMENT_WATCH): PaymentWatchPick {
  const t = now.getTime();
  type Due = { id: string; dueKey: string; late: number };
  const hot: Due[] = [];
  const warm: Due[] = [];
  for (const item of items) {
    const near = isNearDue(item.dueKey, today, opts);
    const interval = near ? opts.hotEveryMs : opts.warmEveryMs;
    const last = lastChecked[item.id] ? new Date(lastChecked[item.id]!).getTime() : NaN;
    const late = Number.isNaN(last) ? Number.POSITIVE_INFINITY : t - last - interval;
    if (late >= -opts.slackMs) (near ? hot : warm).push({ ...item, late });
  }
  const order = (a: Due, b: Due) => (b.late !== a.late ? (b.late > a.late ? 1 : -1) : a.dueKey !== b.dueKey ? a.dueKey.localeCompare(b.dueKey) : a.id.localeCompare(b.id));
  hot.sort(order);
  warm.sort(order);
  const max = Math.max(0, opts.max);
  const warmReserved = Math.min(warm.length, Math.ceil(max * opts.warmShare));
  const hotTaken = Math.min(hot.length, max - warmReserved);
  const warmTaken = Math.min(warm.length, max - hotTaken);
  return { ids: [...hot.slice(0, hotTaken), ...warm.slice(0, warmTaken)].map((d) => d.id), due: hot.length + warm.length };
}
