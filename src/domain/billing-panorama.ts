/**
 * Panorama das cobranças (novo padrão dos painéis, 30/12/2026): os números do topo da tela Cobranças, da Contas a
 * Receber e de Contratos saem daqui, com as mesmas palavras e as mesmas contas.
 *
 * - **Vencido**: passou do vencimento e não foi pago (status "vencida").
 * - **Vence até dd/mm**: em aberto e vence em até 30 dias (inclui hoje).
 * - **Programado**: em aberto e vence depois de 30 dias (as mensalidades que a cobrança recorrente já gerou).
 * - **Recebido em (mês)**: pago no mês corrente, pela data do pagamento.
 * - **Precisa de atenção**: o que pede alguém — sem boleto e vencendo em até 30 dias, problema na emissão no banco ou
 *   boleto vivo no banco de cobrança paga/cancelada.
 *
 * A situação de cada cobrança (a etiqueta da lista e a cor da linha do tempo) é uma só: recebido, vencido, boleto no
 * banco, agendado (sem boleto ainda e sem problema: vai ao banco sozinho N dias antes), a emitir (emissão manual,
 * longe do vencimento) ou sem boleto (precisa de ação). "Programado" é só o prazo (depois de 30 dias), nos cartões e
 * na aba — palavras diferentes para coisas diferentes.
 *
 * Módulo puro (sem banco de dados): pode ser usado por Client Components e testado direto.
 */
import type { Billing } from "./types";
import { bankEmissionState, billingHasBoleto, emissionDateKey, type BankEmissionView } from "./billing-emission";
import { addDaysKey, daysBetween } from "./readjustment";
import { dateKey } from "@/lib/format";

/** Fronteira entre "Vence até" e "Programado" (a mesma das faixas da Contas a Receber). */
export const SOON_DAYS = 30;

export type BillingSituation = "recebido" | "vencido" | "no_banco" | "agendado" | "a_emitir" | "sem_boleto" | "cancelada";

/**
 * Partes da linha do tempo, na ordem das barras (vencido fica numa linha própria). "aberto" só aparece para quem não vê
 * a situação do boleto (sem a seção Boleto / PIX): as partes do boleto viram uma só.
 */
export const TIMELINE_PARTS = ["recebido", "no_banco", "agendado", "a_emitir", "sem_boleto", "aberto", "vencido"] as const;
export type TimelinePart = (typeof TIMELINE_PARTS)[number];

export const SITUATION_LABELS: Record<BillingSituation | "aberto", string> = {
  recebido: "Recebido",
  vencido: "Vencido",
  no_banco: "Boleto no banco",
  agendado: "Boleto agendado",
  a_emitir: "A emitir",
  sem_boleto: "Sem boleto",
  aberto: "Em aberto",
  cancelada: "Cancelada",
};

export type PanoramaBilling = Pick<Billing, "id" | "status" | "amount" | "dueDate"> &
  Partial<Pick<Billing, "paidAmount" | "paidAt">> &
  Omit<BankEmissionView, "status">;

export interface AmountCount {
  amount: number;
  count: number;
}

/** Chave AAAA-MM-DD do vencimento (fuso da operação). */
export function dueKeyOf(b: Pick<Billing, "dueDate">): string {
  return dateKey(b.dueDate);
}

/** Situação da cobrança para a etiqueta da lista e a linha do tempo. */
export function billingSituation(b: PanoramaBilling, today: string): BillingSituation {
  if (b.status === "paga") return "recebido";
  if (b.status === "cancelada") return "cancelada";
  if (b.status === "vencida") return "vencido";
  if (billingHasBoleto(b)) return "no_banco";
  const bank = bankEmissionState(b);
  if (bank === "agendada" || bank === "emitindo") return "agendado";
  return daysBetween(today, dueKeyOf(b)) <= SOON_DAYS ? "sem_boleto" : "a_emitir";
}

/** Quanto a cobrança vale nas somas das telas: paga, o valor pago; cancelada, nada; as outras, o valor. */
export function billingValue(b: Pick<Billing, "status" | "amount"> & Partial<Pick<Billing, "paidAmount">>): number {
  if (b.status === "cancelada") return 0;
  return b.status === "paga" ? (b.paidAmount ?? b.amount) : b.amount;
}

/** Problemas da emissão no banco que pedem alguém (o badge do boleto diz qual e o menu da cobrança resolve). */
const BANK_ISSUES = new Set(["recusada", "em_duvida", "a_conferir", "baixado_pelo_banco"]);

/** O que pede ação: sem boleto vencendo em até 30 dias (ou já vencida sem boleto), problema no banco, boleto a baixar. */
export function needsAttention(b: PanoramaBilling, today: string): boolean {
  const bank = bankEmissionState(b);
  if (bank === "a_baixar") return true;
  if (b.status !== "aberta" && b.status !== "vencida") return false;
  if (bank && BANK_ISSUES.has(bank)) return true;
  if (billingHasBoleto(b) || bank === "agendada" || bank === "emitindo") return false;
  return b.status === "vencida" || daysBetween(today, dueKeyOf(b)) <= SOON_DAYS;
}

// ---------------------------------------------------------------------------
// Abas da lista
// ---------------------------------------------------------------------------

export const BILLING_TABS = ["atencao", "vence", "programadas", "vencidas", "pagas", "todas"] as const;
export type BillingTab = (typeof BILLING_TABS)[number];
export const DEFAULT_BILLING_TAB: BillingTab = "vence";

export function isBillingTab(value: unknown): value is BillingTab {
  return typeof value === "string" && (BILLING_TABS as readonly string[]).includes(value);
}

/** A cobrança entra na aba? */
export function inBillingTab(b: PanoramaBilling, tab: BillingTab, today: string): boolean {
  switch (tab) {
    case "atencao":
      return needsAttention(b, today);
    case "vence":
      return b.status === "aberta" && daysBetween(today, dueKeyOf(b)) <= SOON_DAYS;
    case "programadas":
      return b.status === "aberta" && daysBetween(today, dueKeyOf(b)) > SOON_DAYS;
    case "vencidas":
      return b.status === "vencida";
    case "pagas":
      return b.status === "paga";
    case "todas":
      return true;
  }
}

/** Quantas cobranças em cada aba. */
export function countByTab(billings: readonly PanoramaBilling[], today: string): Record<BillingTab, number> {
  const out = Object.fromEntries(BILLING_TABS.map((t) => [t, 0])) as Record<BillingTab, number>;
  for (const b of billings) for (const t of BILLING_TABS) if (inBillingTab(b, t, today)) out[t] += 1;
  return out;
}

// ---------------------------------------------------------------------------
// Panorama
// ---------------------------------------------------------------------------

export interface TimelineRow {
  /** "vencidas", "2027-01" ou, para os meses agrupados no fim, "2027-04_2027-12". */
  key: string;
  /** Meses AAAA-MM da linha (vazio na linha das vencidas). */
  months: string[];
  total: number;
  count: number;
  parts: Record<TimelinePart, AmountCount>;
  /** Agendadas (emissão automática): a primeira data em que vão ao banco (vencimento − prazo), se ainda não chegou. */
  bankFrom?: string;
  /** A emitir (emissão manual, longe do vencimento). */
  manual: number;
}

export interface BillingPanorama {
  today: string;
  /** Último dia do "Vence até" (hoje + 30). */
  until: string;
  overdue: AmountCount;
  /** `scheduled`: agendadas (vão ao banco sozinhas); `withoutBoleto`: sem boleto (precisam de ação). */
  dueSoon: AmountCount & { withBoleto: number; scheduled: number; withoutBoleto: number };
  scheduled: AmountCount & { firstMonth?: string; lastMonth?: string };
  /** Pago no mês corrente (AAAA-MM), pela data do pagamento. */
  received: AmountCount & { month: string };
  /**
   * O que pede ação: `missing` = em aberto sem boleto vencendo em até 30 dias; `missingOverdue` = vencidas sem boleto;
   * `bankIssues` = problema na emissão; `toWriteOff` = boleto vivo de cobrança paga/cancelada. `dueDates`: os próximos
   * vencimentos (de hoje em diante) das em aberto.
   */
  attention: AmountCount & { dueDates: string[]; missing: number; missingOverdue: number; bankIssues: number; toWriteOff: number };
  timeline: TimelineRow[];
}

export interface PanoramaOptions {
  today: string;
  /** Dias antes do vencimento em que o boleto vai ao banco; sem provedor conectado, null (emissão manual). */
  leadDays: number | null;
  /** Meses com linha própria na linha do tempo; os seguintes viram uma linha só. */
  monthRows?: number;
}

const cents = (n: number) => Math.round(n * 100) / 100;
const empty = (): AmountCount => ({ amount: 0, count: 0 });
const add = (into: AmountCount, amount: number) => {
  into.amount += amount;
  into.count += 1;
};

function emptyParts(): Record<TimelinePart, AmountCount> {
  return Object.fromEntries(TIMELINE_PARTS.map((p) => [p, empty()])) as Record<TimelinePart, AmountCount>;
}

/** Números do topo das telas e a linha do tempo, de todas as cobranças recebidas (quem chama aplica o escopo). */
export function billingPanorama(billings: readonly PanoramaBilling[], { today, leadDays, monthRows = 4 }: PanoramaOptions): BillingPanorama {
  const until = addDaysKey(today, SOON_DAYS);
  const month = today.slice(0, 7);
  const overdue = empty();
  const dueSoon = { ...empty(), withBoleto: 0, scheduled: 0, withoutBoleto: 0 };
  const scheduled: BillingPanorama["scheduled"] = empty();
  const received = { ...empty(), month };
  const attention = { ...empty(), dueDates: [] as string[], missing: 0, missingOverdue: 0, bankIssues: 0, toWriteOff: 0 };
  const dueDates = new Set<string>();
  const overdueRow = emptyParts();
  const byMonth = new Map<string, { parts: Record<TimelinePart, AmountCount>; bankFrom?: string; manual: number }>();

  for (const b of billings) {
    const due = dueKeyOf(b);
    const days = daysBetween(today, due);
    const situation = billingSituation(b, today);
    if (b.status === "paga" && b.paidAt && dateKey(b.paidAt).slice(0, 7) === month) add(received, b.paidAmount ?? b.amount);
    if (needsAttention(b, today)) {
      add(attention, billingValue(b));
      const bank = bankEmissionState(b);
      if (bank === "a_baixar") attention.toWriteOff += 1;
      else if (bank && BANK_ISSUES.has(bank)) attention.bankIssues += 1;
      else if (b.status === "vencida") attention.missingOverdue += 1;
      else attention.missing += 1;
      if (b.status === "aberta" && due >= today) dueDates.add(due);
    }
    if (b.status === "vencida") {
      add(overdue, b.amount);
      add(overdueRow.vencido, b.amount);
      continue;
    }
    if (b.status === "aberta") {
      if (days <= SOON_DAYS) {
        add(dueSoon, b.amount);
        if (situation === "no_banco") dueSoon.withBoleto += 1;
        else if (situation === "agendado") dueSoon.scheduled += 1;
        else dueSoon.withoutBoleto += 1;
      } else {
        add(scheduled, b.amount);
        const m = due.slice(0, 7);
        if (!scheduled.firstMonth || m < scheduled.firstMonth) scheduled.firstMonth = m;
        if (!scheduled.lastMonth || m > scheduled.lastMonth) scheduled.lastMonth = m;
      }
    }
    if (b.status !== "aberta" && b.status !== "paga") continue;
    // Linha do tempo: do mês corrente em diante (aberta de mês passado, antes de virar vencida, conta no mês corrente).
    const dueMonth = due.slice(0, 7);
    if (b.status === "paga" && dueMonth < month) continue;
    const key = dueMonth < month ? month : dueMonth;
    const row = byMonth.get(key) ?? { parts: emptyParts(), manual: 0 };
    if (situation === "cancelada") continue;
    add(row.parts[situation], billingValue(b));
    if (situation === "agendado" && leadDays !== null) {
      const goes = emissionDateKey(due, leadDays);
      if (goes > today && (!row.bankFrom || goes < row.bankFrom)) row.bankFrom = goes;
    } else if (situation === "a_emitir") row.manual += 1;
    byMonth.set(key, row);
  }

  const total = (parts: Record<TimelinePart, AmountCount>) => TIMELINE_PARTS.reduce((s, p) => s + parts[p].amount, 0);
  const count = (parts: Record<TimelinePart, AmountCount>) => TIMELINE_PARTS.reduce((s, p) => s + parts[p].count, 0);
  const round = (parts: Record<TimelinePart, AmountCount>) => Object.fromEntries(TIMELINE_PARTS.map((p) => [p, { amount: cents(parts[p].amount), count: parts[p].count }])) as Record<TimelinePart, AmountCount>;

  const timeline: TimelineRow[] = [];
  if (overdue.count > 0) timeline.push({ key: "vencidas", months: [], total: cents(total(overdueRow)), count: count(overdueRow), parts: round(overdueRow), manual: 0 });
  const months = Array.from(byMonth.keys()).sort();
  const own = months.slice(0, monthRows);
  for (const m of own) {
    const row = byMonth.get(m)!;
    timeline.push({ key: m, months: [m], total: cents(total(row.parts)), count: count(row.parts), parts: round(row.parts), ...(row.bankFrom ? { bankFrom: row.bankFrom } : {}), manual: row.manual });
  }
  const rest = months.slice(monthRows);
  if (rest.length > 0) {
    const parts = emptyParts();
    let bankFrom: string | undefined;
    let manual = 0;
    for (const m of rest) {
      const row = byMonth.get(m)!;
      for (const p of TIMELINE_PARTS) {
        parts[p].amount += row.parts[p].amount;
        parts[p].count += row.parts[p].count;
      }
      if (row.bankFrom && (!bankFrom || row.bankFrom < bankFrom)) bankFrom = row.bankFrom;
      manual += row.manual;
    }
    const key = rest.length === 1 ? rest[0] : `${rest[0]}_${rest[rest.length - 1]}`;
    timeline.push({ key, months: rest, total: cents(total(parts)), count: count(parts), parts: round(parts), ...(bankFrom ? { bankFrom } : {}), manual });
  }

  attention.dueDates = Array.from(dueDates).sort();
  return {
    today,
    until,
    overdue: { amount: cents(overdue.amount), count: overdue.count },
    dueSoon: { ...dueSoon, amount: cents(dueSoon.amount) },
    scheduled: { ...scheduled, amount: cents(scheduled.amount) },
    received: { ...received, amount: cents(received.amount) },
    attention: { ...attention, amount: cents(attention.amount) },
    timeline,
  };
}

/** Panorama sem valores (quem não vê valores): quantidades, datas e situações ficam; quantias saem. */
export function redactPanorama(p: BillingPanorama): BillingPanorama {
  const zero = <T extends AmountCount>(x: T): T => ({ ...x, amount: 0 });
  return {
    ...p,
    overdue: zero(p.overdue),
    dueSoon: zero(p.dueSoon),
    scheduled: zero(p.scheduled),
    received: zero(p.received),
    attention: zero(p.attention),
    timeline: p.timeline.map((r) => ({ ...r, total: 0, parts: Object.fromEntries(TIMELINE_PARTS.map((k) => [k, zero(r.parts[k])])) as Record<TimelinePart, AmountCount> })),
  };
}

/**
 * Panorama sem a situação do boleto (quem não tem a seção Boleto / PIX): sem a atenção (ela diz quais não têm
 * boleto), sem a divisão do "Vence até" por boleto e, na linha do tempo, boleto no banco, agendado, a emitir e sem
 * boleto viram uma parte só, "Em aberto".
 */
export function hideBoletoInfo(p: BillingPanorama): BillingPanorama {
  const merged = ["no_banco", "agendado", "a_emitir", "sem_boleto"] as const;
  return {
    ...p,
    dueSoon: { ...p.dueSoon, withBoleto: 0, scheduled: 0, withoutBoleto: 0 },
    attention: { amount: 0, count: 0, dueDates: [], missing: 0, missingOverdue: 0, bankIssues: 0, toWriteOff: 0 },
    timeline: p.timeline.map((r) => {
      const parts = { ...r.parts };
      const open = merged.reduce((acc, k) => ({ amount: acc.amount + parts[k].amount, count: acc.count + parts[k].count }), { amount: 0, count: 0 });
      for (const k of merged) parts[k] = { amount: 0, count: 0 };
      parts.aberto = { amount: Math.round(open.amount * 100) / 100, count: open.count };
      const { bankFrom: _bankFrom, ...rest } = r;
      void _bankFrom;
      return { ...rest, parts, manual: 0 };
    }),
  };
}
