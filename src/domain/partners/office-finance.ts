/**
 * Portal do Contador — Financeiro do escritório (seção 8.6 da especificação): receitas, despesas e caixa do próprio
 * escritório. Os honorários dos clientes estão em office-fees.ts e a cobrança em office-charges.ts. Puro.
 *
 * - Lançamento: uma conta a receber ou a pagar. O previsto é `amount`, no vencimento; o realizado é `paidAmount`, no dia
 *   da baixa. Saldo só soma o realizado.
 * - Repetição (`FinanceRule`): o que volta de tempos em tempos e o honorário de cada cliente. Tudo o que muda nela (valor,
 *   dia, 13º, texto, cliente) tem data de início: vale daí em diante, e o que veio antes fica como era.
 * - O planejador (`planEntries`) compara o que as repetições pedem com o que existe e devolve o que criar, atualizar ou
 *   retirar. Lançamento pago, cancelado, cobrado ou alterado à mão nunca muda sozinho.
 */
import { formatCurrency } from "@/lib/format";
import type { PixKeyType } from "../banking";
import type { BaseEntity } from "../types";
import { addDays, addMonths, dayKeyOf, daysBetween, daysInMonth, isDayKey, isMonthKey, monthOf, toBusinessDay } from "./bank-calendar";
import { plain } from "./office-clients";
import { brDate, competenceLabel } from "./office-tasks";

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export const ENTRY_KINDS = ["receber", "pagar"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];
export const ENTRY_KIND_LABELS: Record<EntryKind, string> = { receber: "Receita", pagar: "Despesa" };

const CATEGORIES = [
  { key: "honorarios", kind: "receber", label: "Honorários" },
  { key: "servicos", kind: "receber", label: "Serviços avulsos" },
  { key: "comissoes", kind: "receber", label: "Comissões e indicações" },
  { key: "reembolsos", kind: "receber", label: "Reembolso de clientes" },
  { key: "outras_receitas", kind: "receber", label: "Outras receitas" },
  { key: "aportes", kind: "receber", label: "Aporte dos sócios", outside: true },
  { key: "emprestimos", kind: "receber", label: "Empréstimo recebido", outside: true },
  { key: "pessoal", kind: "pagar", label: "Salários e encargos" },
  { key: "pro_labore", kind: "pagar", label: "Pró-labore" },
  { key: "aluguel", kind: "pagar", label: "Aluguel e condomínio" },
  { key: "contas", kind: "pagar", label: "Água, luz e internet" },
  { key: "sistemas", kind: "pagar", label: "Sistemas e licenças" },
  { key: "impostos", kind: "pagar", label: "Impostos e taxas" },
  { key: "terceiros", kind: "pagar", label: "Serviços de terceiros" },
  { key: "material", kind: "pagar", label: "Material e equipamentos" },
  { key: "marketing", kind: "pagar", label: "Marketing" },
  { key: "bancos", kind: "pagar", label: "Tarifas e juros" },
  { key: "por_cliente", kind: "pagar", label: "Pago por conta de cliente" },
  { key: "outras_despesas", kind: "pagar", label: "Outras despesas" },
  { key: "lucros", kind: "pagar", label: "Distribuição de lucros", outside: true },
  { key: "amortizacoes", kind: "pagar", label: "Pagamento de empréstimo", outside: true },
] as const;
export type FinanceCategory = (typeof CATEGORIES)[number]["key"];
export interface FinanceCategoryDef {
  key: FinanceCategory;
  kind: EntryKind;
  label: string;
  /** Mexe no caixa, mas não é receita nem despesa do escritório: fica fora do lucro. */
  outside?: boolean;
}
export const FINANCE_CATEGORIES: readonly FinanceCategoryDef[] = CATEGORIES;
export const FINANCE_CATEGORY_KEYS = CATEGORIES.map((c) => c.key) as [FinanceCategory, ...FinanceCategory[]];
const CATEGORY = new Map(FINANCE_CATEGORIES.map((c) => [c.key, c]));
export const categoryLabel = (key: FinanceCategory): string => CATEGORY.get(key)?.label ?? key;
export const isOutside = (key: FinanceCategory): boolean => CATEGORY.get(key)?.outside === true;
export const categoriesOf = (kind: EntryKind): FinanceCategoryDef[] => FINANCE_CATEGORIES.filter((c) => c.kind === kind);

/** Começos de palavra que dizem a categoria. Na dúvida entre duas, vale a primeira da lista. */
const CATEGORY_WORDS: readonly (readonly [FinanceCategory, readonly string[]])[] = [
  ["honorarios", ["honorari"]],
  ["comissoes", ["comiss", "indicac"]],
  ["reembolsos", ["reembols", "ressarc"]],
  ["aportes", ["aporte"]],
  ["emprestimos", ["emprestimo", "financiament"]],
  ["servicos", ["abertura", "alteracao", "encerramento", "irpf", "declarac", "regulariz", "consultori", "parcelament", "certida", "servic"]],
  ["pro_labore", ["labore", "prolabore"]],
  ["lucros", ["lucro", "dividend"]],
  ["amortizacoes", ["emprestimo", "financiament", "consorcio"]],
  ["pessoal", ["salari", "folha", "ferias", "rescis", "fgts", "inss", "vale", "beneficio", "estagi", "decimo"]],
  ["aluguel", ["alugue", "condomini", "iptu"]],
  ["contas", ["luz", "energia", "agua", "internet", "telefon", "celular"]],
  ["sistemas", ["sistema", "software", "licenc", "assinatura", "hospedagem", "certificado"]],
  ["impostos", ["impost", "das", "darf", "iss", "irpj", "csll", "pis", "cofins", "simples", "taxa", "crc", "anuidade", "alvara"]],
  ["terceiros", ["limpeza", "faxina", "advogad", "consultori", "motoboy", "manutenc", "conserto", "servic"]],
  ["material", ["material", "papel", "toner", "impressora", "computador", "notebook", "moveis", "cadeira"]],
  ["marketing", ["marketing", "anuncio", "propaganda", "trafego", "brinde", "site"]],
  ["bancos", ["tarifa", "juros", "iof", "banco", "bancari"]],
];
/** Categoria sugerida pela descrição; undefined = nada reconhecido. */
export function guessCategory(kind: EntryKind, description: string): FinanceCategory | undefined {
  const words = description
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    // "DAS" é a guia; "das" no meio da frase é preposição.
    .replace(/(\S\s+)das\b/g, "$1")
    .toLowerCase()
    .split(/[^a-z]+/);
  // Sigla e palavra curta só valem inteiras: "das" não é o começo de "dashboard".
  return CATEGORY_WORDS.find(([key, stems]) => CATEGORY.get(key)!.kind === kind && stems.some((s) => words.some((w) => (s.length > 4 ? w.startsWith(s) : w === s))))?.[0];
}

export const PAYMENT_METHODS = ["pix", "boleto", "transferencia", "debito", "cartao", "dinheiro", "outro"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  pix: "Pix",
  boleto: "Boleto",
  transferencia: "Transferência",
  debito: "Débito automático",
  cartao: "Cartão",
  dinheiro: "Dinheiro",
  outro: "Outra forma",
};

export const FREQUENCIES = ["diaria", "semanal", "quinzenal", "mensal", "bimestral", "trimestral", "semestral", "anual"] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export const FREQUENCY_LABELS: Record<Frequency, string> = {
  diaria: "Todo dia",
  semanal: "Toda semana",
  quinzenal: "A cada 15 dias",
  mensal: "Todo mês",
  bimestral: "A cada 2 meses",
  trimestral: "A cada 3 meses",
  semestral: "A cada 6 meses",
  anual: "Todo ano",
};
const DAY_STEP: Partial<Record<Frequency, number>> = { diaria: 1, semanal: 7, quinzenal: 15 };
const MONTH_STEP: Record<Frequency, number> = { diaria: 0, semanal: 0, quinzenal: 0, mensal: 1, bimestral: 2, trimestral: 3, semestral: 6, anual: 12 };
/** Conta por mês (o dia do vencimento é fixo) ou por dias corridos. */
export const isMonthly = (f: Frequency): boolean => !DAY_STEP[f];

/** Texto, categoria, cliente e forma de pagamento de uma repetição. */
export interface RuleIdentity {
  description: string;
  category: FinanceCategory;
  clientId?: string;
  method?: PaymentMethod;
}
const IDENTITY = ["description", "category", "clientId", "method"] as const;
const identityOf = ({ description, category, clientId, method }: RuleIdentity): RuleIdentity => ({ description, category, clientId, method });

/** O que vale a partir de uma data. Valor zero = nada a cobrar daí em diante. */
export interface RuleTerm {
  /** Nas mensais ou mais longas, o primeiro dia do mês. */
  from: string;
  amount: number;
  /** Dia do vencimento (só mensal ou mais longa); ausente = o do primeiro. */
  day?: number;
  /** Honorário: mês (1 a 12) em que vence também o 13º. */
  thirteenth?: number;
  /** Texto, categoria, cliente e forma, se mudaram: sempre os quatro. Ausente = os do começo da repetição. */
  as?: RuleIdentity;
}

/** Texto, categoria, cliente e forma são os do começo; o que mudou depois está em `terms`. */
export interface FinanceRule extends BaseEntity, RuleIdentity {
  officeId: string;
  kind: EntryKind;
  frequency: Frequency;
  /** Primeiro vencimento. */
  start: string;
  /** Depois deste dia não vence mais nada; ausente = sem fim. */
  until?: string;
  /** Em ordem de data. */
  terms: RuleTerm[];
  /** Honorário mensal do cliente: um por cliente, com id próprio (office-fees.ts). */
  fee?: boolean;
  updatedBy?: string;
}

export const ENTRY_STATUSES = ["aberto", "pago", "cancelado"] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

export interface EntryLog {
  at: string;
  byName: string;
  text: string;
}

export interface FinanceEntry extends BaseEntity {
  officeId: string;
  kind: EntryKind;
  /** Quando há cliente, ele lê este texto na cobrança e no app. */
  description: string;
  category: FinanceCategory;
  /** Cliente do escritório (`OfficeClient.id`). */
  clientId?: string;
  /** Previsto. */
  amount: number;
  dueDate: string;
  /** aaaa-mm do vencimento: consulta por igualdade. */
  dueMonth: string;
  /** Honorário: mês a que se refere (aaaa-mm), ou o ano do 13º (aaaa). */
  competence?: string;
  status: EntryStatus;
  /** Em aberto: consulta por igualdade. */
  open: boolean;
  /** Baixa: o que entrou ou saiu de verdade, e quando. */
  paidOn?: string;
  /** aaaa-mm da baixa: consulta por igualdade. */
  paidMonth?: string;
  paidAmount?: number;
  method?: PaymentMethod;
  /** Nº do documento (nota, boleto). */
  document?: string;
  /** Só o escritório lê. */
  note?: string;
  closedAt?: string;
  closedByName?: string;
  cancelReason?: string;
  ruleId?: string;
  /** Mês em que a repetição o previu: não muda com o vencimento, e impede que nasça outro no lugar. */
  slotMonth?: string;
  installment?: { group: string; n: number; of: number };
  /** Baixa parcial: o lançamento com o que faltou, e o de onde ele veio. */
  restId?: string;
  restOf?: string;
  /** Alguém mudou só este: a repetição não altera nem retira mais. */
  touched?: boolean;
  /** O cliente avisou, pelo app, que pagou. `denied` = o escritório conferiu e não achou. */
  told?: { at: string; byName: string; denied?: boolean };
  /** Última cobrança mandada ao cliente. */
  charged?: { at: string; byName: string; times: number };
  log: EntryLog[];
  updatedBy?: string;
}
export type FinanceEntryData = Omit<FinanceEntry, keyof BaseEntity> & { id: string };

/** A descrição com o número da parcela, como o cliente a lê. */
export const entryTitle = ({ description, installment }: Pick<FinanceEntry, "description" | "installment">): string => (installment ? `${description} (${installment.n}/${installment.of})` : description);

/** O honorário que vence neste mês é do mês anterior (o mais comum) ou do próprio mês. */
export const FEE_COMPETENCES = ["anterior", "atual"] as const;
export type FeeCompetence = (typeof FEE_COMPETENCES)[number];

export const MAX_AMOUNT = 999_999_999.99;
export const MAX_DESCRIPTION = 255;
export const MAX_DOCUMENT = 50;
export const MAX_NOTE = 1000;
export const MIN_INSTALLMENTS = 2;
export const MAX_INSTALLMENTS = 60;
export const MAX_RULES = 300;
export const MAX_BULK_ENTRIES = 200;
/** Repetição que já vinha de antes: até quantos meses para trás ela pode começar. */
export const MAX_BACK_MONTHS = 12;
const MAX_LOG = 40;

const cents = (v: number) => Math.round(v * 100);
/** Soma em centavos: sem os restos da conta com decimais. */
export const sumAmounts = (values: Iterable<number>): number => {
  let total = 0;
  for (const v of values) total += cents(v);
  return total / 100;
};
export const lastDayOf = (month: string): string => dayIn(month, 31);
/** O dia no mês; mês sem ele usa o último. */
export const dayIn = (month: string, day: number): string => {
  const [year, m] = [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
  return dayKeyOf(year, m, Math.min(day, daysInMonth(year, m)));
};
const dayNumber = (key: string) => Number(key.slice(8, 10));

// ---------------------------------------------------------------------------
// Repetição
// ---------------------------------------------------------------------------

/** A i-ésima data de uma série (0 = a primeira). */
export const seriesDate = (first: string, every: Frequency, i: number): string =>
  isMonthly(every) ? dayIn(addMonths(monthOf(first), i * MONTH_STEP[every]), dayNumber(first)) : addDays(first, i * DAY_STEP[every]!);

export interface RuleOccurrence {
  /** O que a identifica na repetição: aaaa-mm (mensal ou mais longa), aaaa-mm-dd (por dias) ou aaaa-13 (13º honorário). */
  key: string;
  dueDate: string;
  amount: number;
  /** Texto, categoria, cliente e forma dela; ausente = os da repetição. */
  as?: RuleIdentity;
}
export type RuleSchedule = Pick<FinanceRule, "frequency" | "start" | "until" | "terms">;

/** Condição que vale numa data (a última que já começou). */
export function termAt(terms: readonly RuleTerm[], date: string): RuleTerm | undefined {
  let found: RuleTerm | undefined;
  for (const t of terms) if (t.from <= date) found = t;
  return found;
}

/** Mês em que vence o 13º do ano: o primeiro que o pede. Trocar o mês depois dele não faz nascer outro no mesmo ano. */
function thirteenthMonth(rule: RuleSchedule, year: string): string | undefined {
  for (let n = 1; n <= 12; n++) {
    const month = `${year}-${String(n).padStart(2, "0")}`;
    const term = month < monthOf(rule.start) ? undefined : termAt(rule.terms, lastDayOf(month));
    if (term?.amount && term.thirteenth === n) return month;
  }
  return undefined;
}

/** O que a repetição faz vencer entre duas datas (inclusive). */
export function occurrencesOf(rule: RuleSchedule, from: string, to: string): RuleOccurrence[] {
  const out: RuleOccurrence[] = [];
  const last = rule.until && rule.until < to ? rule.until : to;
  const step = DAY_STEP[rule.frequency];
  if (step) {
    const skip = Math.max(0, Math.ceil(daysBetween(rule.start, from) / step));
    for (let date = addDays(rule.start, skip * step); date <= last; date = addDays(date, step)) {
      const term = termAt(rule.terms, date);
      if (term?.amount) out.push({ key: date, dueDate: date, amount: term.amount, as: term.as });
    }
    return out;
  }
  const first = monthOf(rule.start);
  const begin = monthOf(from) > first ? monthOf(from) : first;
  const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  for (let month = begin; month <= monthOf(last); month = addMonths(month, 1)) {
    if ((index(month) - index(first)) % MONTH_STEP[rule.frequency]) continue;
    const term = termAt(rule.terms, lastDayOf(month));
    if (!term?.amount) continue;
    const dueDate = dayIn(month, term.day ?? dayNumber(rule.start));
    if (dueDate < from || dueDate > last) continue;
    const occ = { dueDate, amount: term.amount, as: term.as };
    out.push({ key: month, ...occ });
    const year = month.slice(0, 4);
    if (term.thirteenth === Number(month.slice(5, 7)) && thirteenthMonth(rule, year) === month) out.push({ key: `${year}-13`, ...occ });
  }
  return out;
}

/** A ocorrência de uma chave, se a repetição ainda a pede. */
export function occurrenceOf(rule: RuleSchedule, key: string): RuleOccurrence | undefined {
  if (isDayKey(key)) return isMonthly(rule.frequency) ? undefined : occurrencesOf(rule, key, key)[0];
  const month = is13th(key) ? thirteenthMonth(rule, key.slice(0, 4)) : key;
  return month && isMonthKey(month) ? occurrencesOf(rule, `${month}-01`, lastDayOf(month)).find((o) => o.key === key) : undefined;
}

export const entryId = (ruleId: string, key: string): string => `${ruleId}__${key}`;
/** Repetição e chave de um id gerado por repetição (`<ruleId>__<chave>`); null = não tem esse formato. */
export function splitEntryId(id: string): { ruleId: string; key: string } | null {
  const at = id.lastIndexOf("__");
  const key = id.slice(at + 2);
  return at > 0 && (isDayKey(key) || /^\d{4}-(0[1-9]|1[0-3])$/.test(key)) ? { ruleId: id.slice(0, at), key } : null;
}
/** 13º honorário do ano. "2027-01-13" é o dia 13 de uma conta diária. */
export const is13th = (key: string): boolean => /^\d{4}-13$/.test(key);
/** Primeiro dia a que a mudança de uma ocorrência em diante se aplica. */
export const beginOf = (key: string): string => (isDayKey(key) ? key : `${key}-01`);
/** Dia da repetição que o lançamento ocupa, mesmo que o vencimento tenha mudado. */
export const slotOf = (e: Pick<FinanceEntry, "id" | "slotMonth">): string => {
  const key = splitEntryId(e.id)?.key ?? "";
  return isDayKey(key) ? key : `${e.slotMonth}-01`;
};

/**
 * Gravados: até o fim do mês que vem. Dali em diante os lançamentos são previsão calculada na hora (`projectedEntries`),
 * com os mesmos ids; mexer num deles o grava.
 */
export const plannedUntil = (today: string): string => lastDayOf(addMonths(monthOf(today), 1));

/**
 * De quando a geração retoma: do dia seguinte ao último coberto, mesmo que já tenha passado (o que venceu é devido), mas
 * no máximo do mês passado, para o módulo religado meses depois não despejar o atraso todo de uma vez.
 */
export function resumeFrom(today: string, through: string): string {
  const floor = `${addMonths(monthOf(today), -1)}-01`;
  const next = addDays(through, 1);
  const from = next > floor ? next : floor;
  return from < today ? from : today;
}

/** Primeiro dia que a geração ainda não gravou: dali em diante a tela mostra a previsão das repetições. */
export function forecastFrom(today: string, through: string): string {
  const resume = resumeFrom(today, through);
  return resume > through ? resume : addDays(through, 1);
}

/** Texto e competência do honorário. */
function feeTexts(key: string, mode: FeeCompetence): Pick<FinanceEntry, "competence" | "description"> {
  if (is13th(key)) return { competence: key.slice(0, 4), description: `13º honorário de ${key.slice(0, 4)}` };
  const competence = mode === "anterior" ? addMonths(key, -1) : key;
  return { competence, description: `Honorários de ${competenceLabel(competence)}` };
}

type EntryShape = Pick<FinanceEntry, "kind" | "category" | "clientId" | "method" | "amount" | "dueDate" | "dueMonth" | "competence" | "description">;
/** O que o lançamento herda da repetição. */
function shapeOf(rule: FinanceRule, occ: RuleOccurrence, mode: FeeCompetence): EntryShape {
  const { description, category, clientId, method } = occ.as ?? rule;
  return { kind: rule.kind, category, clientId, method, amount: occ.amount, dueDate: occ.dueDate, dueMonth: monthOf(occ.dueDate), ...(rule.fee ? feeTexts(occ.key, mode) : { competence: undefined, description }) };
}
/** Como fica o lançamento que acompanha a repetição. O vencimento não volta para o passado: a conta do dia 10 não vira atrasada porque o dia passou a ser 5. */
const followed = (e: FinanceEntry, rule: FinanceRule, occ: RuleOccurrence, today: string, mode: FeeCompetence): EntryShape =>
  shapeOf(rule, occ.dueDate < today && occ.dueDate < e.dueDate ? { ...occ, dueDate: e.dueDate } : occ, mode);
const differs = (e: FinanceEntry, shape: EntryShape): boolean => (Object.keys(shape) as (keyof EntryShape)[]).some((k) => shape[k] !== e[k]);

/** O cliente da ocorrência está ativo, ou ela não tem cliente. */
export function occurrenceRuns(rule: FinanceRule, occ: RuleOccurrence, activeClients: ReadonlySet<string>): boolean {
  const { clientId } = occ.as ?? rule;
  return !clientId || activeClients.has(clientId);
}

/** Lançamento novo de uma repetição. */
export const draftEntry = (rule: FinanceRule, occ: RuleOccurrence, mode: FeeCompetence): FinanceEntryData => ({
  id: entryId(rule.id, occ.key),
  officeId: rule.officeId,
  ruleId: rule.id,
  slotMonth: monthOf(occ.dueDate),
  ...shapeOf(rule, occ, mode),
  status: "aberto",
  open: true,
  log: [],
});

/** Ninguém mexeu, cobrou nem anotou nada nele: a repetição pode retirar. */
export const isUntouched = (e: Pick<FinanceEntry, "open" | "touched" | "note" | "document" | "charged" | "told">): boolean => e.open && !e.touched && !e.note && !e.document && !e.charged && !e.told;

export interface EntryPlan {
  create: FinanceEntryData[];
  /** Já com a mudança aplicada. */
  update: FinanceEntry[];
  remove: string[];
  /** Quantos a mudança de agora (`since`) alcançaria, e ficam como estão: alguém já mudou, cobrou ou anotou. */
  kept: number;
}
export const EMPTY_PLAN: EntryPlan = { create: [], update: [], remove: [], kept: 0 };
/** O que decide, hoje, se a repetição pede ou não um lançamento. */
interface PlanContext {
  today: string;
  activeClients: ReadonlySet<string>;
  feeCompetence: FeeCompetence;
}
export interface EntryPlanInput extends PlanContext {
  rules: readonly FinanceRule[];
  /** Das repetições dadas: todos os em aberto e, de qualquer situação, os previstos (`slotMonth`) para o período. */
  entries: readonly FinanceEntry[];
  /** Último dia que a geração do escritório já cobriu. */
  through: string;
  /** Repetição mudada agora: desde quando a mudança vale. Cria e retira a partir daí, mesmo o que já venceu. */
  since?: ReadonlyMap<string, string>;
}

/**
 * - falta → criar, inclusive o que venceu enquanto a geração não rodou;
 * - em aberto e ninguém mexeu → acompanhar a repetição (valor, dia, texto, cliente), pelo que ela diz da data dele;
 * - em aberto, ninguém tocou e a repetição não pede mais (encerrada, cliente inativo) → retirar o que ainda vai vencer. O
 *   que já venceu fica: é dívida;
 * - pago, cancelado, alterado à mão, cobrado ou avisado como pago (o cliente tem o valor na mão) → nunca muda.
 */
export function planEntries({ today, rules, activeClients, entries, through, since, feeCompetence }: EntryPlanInput): EntryPlan {
  const plan: EntryPlan = { create: [], update: [], remove: [], kept: 0 };
  const known = new Set(entries.map((e) => e.id));
  const byId = new Map(rules.map((r) => [r.id, r]));
  const [resume, end] = [resumeFrom(today, through), plannedUntil(today)];
  for (const rule of rules) {
    for (const occ of occurrencesOf(rule, since?.get(rule.id) ?? resume, end)) if (!known.has(entryId(rule.id, occ.key)) && occurrenceRuns(rule, occ, activeClients)) plan.create.push(draftEntry(rule, occ, feeCompetence));
  }
  for (const e of entries) {
    const rule = e.ruleId ? byId.get(e.ruleId) : undefined;
    if (!rule || !e.open) continue;
    const begin = since?.get(rule.id);
    const reached = begin !== undefined && slotOf(e) >= begin;
    const occ = occurrenceOf(rule, e.id.slice(rule.id.length + 2));
    if (!occ || !occurrenceRuns(rule, occ, activeClients)) {
      if (isUntouched(e)) {
        if (begin === undefined ? e.dueDate >= today : reached) plan.remove.push(e.id);
      } else if (reached) plan.kept++;
      continue;
    }
    const shape = followed(e, rule, occ, today, feeCompetence);
    if (!differs(e, shape)) continue;
    // O 13º pode mudar de mês, e o lugar dele vai junto.
    if (!e.touched && !e.charged && !e.told) plan.update.push({ ...e, ...shape, slotMonth: monthOf(shape.dueDate) });
    else if (reached) plan.kept++;
  }
  return plan;
}

/** A repetição daria o lançamento do jeito que ele está? A forma não conta: a baixa pode tê-la mudado. */
export function followsRule(e: FinanceEntry, rule: FinanceRule | undefined, { today, activeClients, feeCompetence }: PlanContext): boolean {
  const key = splitEntryId(e.id)?.key;
  const occ = rule && key ? occurrenceOf(rule, key) : undefined;
  return Boolean(rule && occ && occurrenceRuns(rule, occ, activeClients)) && !differs(e, { ...followed(e, rule!, occ!, today, feeCompetence), method: e.method });
}

export interface ProjectionInput {
  rules: readonly FinanceRule[];
  activeClients: ReadonlySet<string>;
  feeCompetence: FeeCompetence;
  /** Já gravados do período (o que alguém adiantou): não se repetem. */
  known: ReadonlySet<string>;
}
/** Previsão das repetições entre duas datas. O começo vem de `forecastFrom`: antes dele, tudo já foi gravado. */
export function projectedEntries({ rules, activeClients, feeCompetence, known }: ProjectionInput, begin: string, to: string): FinanceEntryData[] {
  if (begin > to) return [];
  return rules.flatMap((rule) =>
    occurrencesOf(rule, begin, to)
      .filter((occ) => !known.has(entryId(rule.id, occ.key)) && occurrenceRuns(rule, occ, activeClients))
      .map((occ) => draftEntry(rule, occ, feeCompetence)),
  );
}

/** O que muda numa repetição; o que não vem fica como está. */
export interface TermPatch {
  amount?: number;
  day?: number;
  /** Presente sem valor = não cobra mais o 13º. */
  thirteenth?: number;
  as?: Partial<RuleIdentity>;
}
/**
 * Muda a repetição de uma data em diante, campo a campo. O que vem vale daí para a frente, no lugar do que estava marcado
 * para depois; o que não vem fica como estava: trocar só o dia não apaga o reajuste já marcado. `first`: o que vale quando
 * ainda não havia nada nessa data.
 */
export function changeTerms(rule: RuleIdentity & Pick<FinanceRule, "terms">, from: string, { as, ...patch }: TermPatch, first: Partial<RuleTerm> = {}): RuleTerm[] {
  const change = (t: RuleTerm): RuleTerm => ({ ...t, ...patch, ...(as && Object.keys(as).length ? { as: { ...identityOf(t.as ?? rule), ...as } } : {}) });
  const same = (a: RuleTerm, b: RuleTerm) => a.amount === b.amount && a.day === b.day && a.thirteenth === b.thirteenth && IDENTITY.every((k) => (a.as ?? rule)[k] === (b.as ?? rule)[k]);
  const now = termAt(rule.terms, from) ?? { amount: 0, ...first };
  const terms = [...rule.terms.filter((t) => t.from < from), change({ ...now, from }), ...rule.terms.filter((t) => t.from > from).map(change)];
  return terms.filter((t, i) => !i || !same(t, terms[i - 1]));
}

const FOLLOWS_FEE = { error: "O 13º acompanha o honorário do mês. Mude só este, ou o honorário." };

/** Encerra a repetição antes de uma ocorrência. O honorário não encerra: fica sem valor, e pode voltar. */
export function endBefore(rule: FinanceRule, key: string): FinanceRule | { error: string } {
  if (is13th(key)) return FOLLOWS_FEE;
  return rule.fee ? { ...rule, terms: changeTerms(rule, beginOf(key), { amount: 0 }) } : { ...rule, until: addDays(beginOf(key), -1) };
}

/**
 * A repetição com os dados mudados de uma ocorrência em diante. `until`: null = sem fim; ausente = como está. `shown`: o
 * vencimento que o lançamento tinha, se ninguém o mudou à mão; repetir a mesma data não é pedir outro dia.
 */
export function reviseRule(rule: FinanceRule, key: string, f: Omit<EntryFields, "document" | "note">, until?: string | null, shown?: string): FinanceRule | { error: string } {
  if (is13th(key)) return FOLLOWS_FEE;
  const occ = occurrenceOf(rule, key);
  if (!occ) return { error: "A repetição não chega mais até este lançamento. Mude só este." };
  const now = identityOf(occ.as ?? rule);
  const asked: RuleIdentity = { description: rule.fee ? now.description : f.description.trim(), category: f.category, clientId: f.clientId || undefined, method: f.method };
  if (rule.fee && (asked.category !== now.category || asked.clientId !== now.clientId)) return { error: "No honorário, a categoria e o cliente não mudam para os próximos. Mude só este." };
  const end = until === undefined ? rule.until : (until ?? undefined);
  if (end && end < f.dueDate) return { error: "A repetição deve terminar depois deste vencimento." };
  const moved = f.dueDate !== occ.dueDate && f.dueDate !== shown;
  if (moved && !isMonthly(rule.frequency)) return { error: "Para mudar o dia de uma repetição por semana ou por dia, encerre esta e crie outra." };
  if (moved && monthOf(f.dueDate) !== key) return { error: "Para mudar este e os próximos, escolha um dia do mesmo mês." };
  const patch: TermPatch = {
    ...(f.amount === occ.amount ? {} : { amount: f.amount }),
    ...(moved ? { day: dayNumber(f.dueDate) } : {}),
    as: Object.fromEntries(IDENTITY.filter((k) => asked[k] !== now[k]).map((k) => [k, asked[k]])),
  };
  return { ...rule, until: end, terms: changeTerms(rule, beginOf(key), patch) };
}

/** "Todo mês, dia 10", "Toda semana desde 04/01/2027". */
export function ruleLabel(rule: Pick<FinanceRule, "frequency" | "start" | "until" | "terms">, today: string): string {
  const day = termAt(rule.terms, lastDayOf(monthOf(today > rule.start ? today : rule.start)))?.day ?? dayNumber(rule.start);
  const when = isMonthly(rule.frequency) ? `${FREQUENCY_LABELS[rule.frequency]}, dia ${day}` : `${FREQUENCY_LABELS[rule.frequency]}, desde ${brDate(rule.start)}`;
  return rule.until ? `${when}, até ${brDate(rule.until)}` : when;
}

// ---------------------------------------------------------------------------
// Conferência do que foi digitado
// ---------------------------------------------------------------------------

/** Campos do formulário, iguais ao criar e ao alterar. */
export interface EntryFields {
  description: string;
  category: FinanceCategory;
  amount: number;
  dueDate: string;
  clientId?: string;
  method?: PaymentMethod;
  document?: string;
  note?: string;
}

export function amountProblem(v: number): string | null {
  if (!Number.isFinite(v) || v < 0.01) return "Informe um valor a partir de R$ 0,01.";
  if (v > MAX_AMOUNT) return `O valor máximo é ${formatCurrency(MAX_AMOUNT)}.`;
  return Math.abs(v * 100 - Math.round(v * 100)) > 1e-4 ? "Use no máximo 2 casas decimais." : null;
}

const YEARS = 10;
/** Data que existe e não é engano de digitação (3027). */
export function dateProblem(day: string, today: string): string | null {
  if (!isDayKey(day)) return "Informe uma data válida.";
  return Math.abs(Number(day.slice(0, 4)) - Number(today.slice(0, 4))) > YEARS ? `Confira o ano: ${day.slice(0, 4)}.` : null;
}

export function fieldsProblem(kind: EntryKind, f: EntryFields, today: string): string | null {
  if (f.description.trim().length < 2) return "Informe a descrição.";
  if (f.description.trim().length > MAX_DESCRIPTION) return `Use até ${MAX_DESCRIPTION} caracteres na descrição.`;
  if (CATEGORY.get(f.category)?.kind !== kind) return "Escolha a categoria.";
  if ((f.document?.length ?? 0) > MAX_DOCUMENT) return `Use até ${MAX_DOCUMENT} caracteres no nº do documento.`;
  if ((f.note?.length ?? 0) > MAX_NOTE) return `Use até ${MAX_NOTE} caracteres nas observações.`;
  return amountProblem(f.amount) ?? dateProblem(f.dueDate, today);
}

export interface RepeatInput {
  frequency: Frequency;
  until?: string;
}
export type InstallmentMode = "total" | "parcela";
export interface InstallmentInput {
  count: number;
  /** O valor digitado é o total, dividido, ou o de cada parcela. */
  mode: InstallmentMode;
  every: Frequency;
}
export interface NewEntryInput extends EntryFields {
  kind: EntryKind;
  repeat?: RepeatInput;
  installments?: InstallmentInput;
  /** Já pago ou recebido: na repetição e no parcelado, vale para o primeiro. */
  paidOn?: string;
}

export function newEntryProblem(input: NewEntryInput, today: string): string | null {
  const problem = fieldsProblem(input.kind, input, today);
  if (problem) return problem;
  const { repeat, installments } = input;
  if (repeat && installments) return "Escolha entre repetir e parcelar.";
  if (repeat) {
    if (repeat.until && (!isDayKey(repeat.until) || repeat.until <= input.dueDate)) return "A repetição deve terminar depois do primeiro vencimento.";
    if (monthOf(input.dueDate) < addMonths(monthOf(today), -MAX_BACK_MONTHS)) return `A repetição pode começar até ${MAX_BACK_MONTHS} meses atrás.`;
  }
  if (installments) {
    const { count, mode } = installments;
    if (!Number.isInteger(count) || count < MIN_INSTALLMENTS || count > MAX_INSTALLMENTS) return `Use de ${MIN_INSTALLMENTS} a ${MAX_INSTALLMENTS} parcelas.`;
    if (mode === "total" && cents(input.amount) < count) return "O valor total é pequeno demais para tantas parcelas.";
    if (mode === "parcela" && cents(input.amount) * count > cents(MAX_AMOUNT)) return `O total passa de ${formatCurrency(MAX_AMOUNT)}.`;
  }
  return input.paidOn ? paidOnProblem(input.paidOn, today) : null;
}

const paidOnProblem = (day: string, today: string): string | null => dateProblem(day, today) ?? (day > today ? "A data da baixa não pode ser no futuro." : null);

/** As parcelas. No valor total, o centavo que sobra vai na última. */
export function installmentsOf(amount: number, first: string, { count, mode, every }: InstallmentInput): { n: number; dueDate: string; amount: number }[] {
  const each = mode === "parcela" ? cents(amount) : Math.floor(cents(amount) / count);
  const last = mode === "parcela" ? each : cents(amount) - each * (count - 1);
  return Array.from({ length: count }, (_, i) => ({ n: i + 1, dueDate: seriesDate(first, every, i), amount: (i === count - 1 ? last : each) / 100 }));
}

// ---------------------------------------------------------------------------
// Mudanças
// ---------------------------------------------------------------------------

export type EntryChange =
  /** `amount` ausente = valor cheio. A menos, `rest` diz se o que falta continua em aberto ou não é devido. */
  | { kind: "baixar"; on: string; amount?: number; method?: PaymentMethod; rest?: "aberto" | "nada" }
  | { kind: "reabrir" }
  | { kind: "cancelar"; reason?: string }
  | { kind: "editar"; fields: EntryFields }
  | { kind: "cobrar" }
  /** O cliente, pelo app: avisa que pagou, ou desfaz. Não dá baixa. */
  | { kind: "avisar"; paid: boolean }
  /** O escritório conferiu e o pagamento avisado não está lá. */
  | { kind: "negar_aviso" };

export interface EntryContext {
  at: string;
  today: string;
  by: { id: string; name: string };
}
export interface EntryResult {
  entry: FinanceEntry;
  /** Baixa parcial: o que faltou, para gravar com o id `entry.restId`. */
  rest?: FinanceEntryData;
  /** Reaberto: o restante volta para dentro dele. */
  dropRest?: string;
}

/** "Recebido em 09/01/2027", "Pago em…". */
export const paidWord = (kind: EntryKind): string => (kind === "receber" ? "Recebido" : "Pago");

/**
 * Aplica a mudança (sem gravar). `restId`: id para o que sobrar de uma baixa parcial. `rest`: o restante gravado, para
 * reabrir.
 */
export function changeEntry(entry: FinanceEntry, change: EntryChange, ctx: EntryContext, extra: { restId?: string; rest?: FinanceEntry | null } = {}): EntryResult | { error: string } {
  const next = (patch: Partial<FinanceEntry>, text: string): EntryResult => {
    const merged = { ...entry, ...patch, updatedBy: ctx.by.id };
    return { entry: { ...merged, open: merged.status === "aberto", dueMonth: monthOf(merged.dueDate), log: [...entry.log, { at: ctx.at, byName: ctx.by.name, text }].slice(-MAX_LOG) } };
  };
  const closing = { closedAt: ctx.at, closedByName: ctx.by.name };
  const already = entry.status === "pago" ? `já foi ${paidWord(entry.kind).toLowerCase()}` : "foi cancelado";

  switch (change.kind) {
    case "baixar": {
      if (!entry.open) return { error: `Este lançamento ${already}.` };
      const paid = change.amount ?? entry.amount;
      const problem = amountProblem(paid) ?? paidOnProblem(change.on, ctx.today);
      if (problem) return { error: problem };
      const missing = (cents(entry.amount) - cents(paid)) / 100;
      if (missing > 0 && !change.rest) return { error: `Diga se os ${formatCurrency(missing)} que faltam continuam em aberto.` };
      const method = change.method ?? entry.method;
      const how = method ? `, ${PAYMENT_METHOD_LABELS[method].toLowerCase()}` : "";
      const base = { status: "pago" as const, paidOn: change.on, paidMonth: monthOf(change.on), paidAmount: paid, method, told: undefined, ...closing };
      const text = `${paidWord(entry.kind)} em ${brDate(change.on)}: ${formatCurrency(paid)}${how}`;
      if (missing > 0 && change.rest === "aberto") {
        if (!extra.restId) return { error: "Não foi possível separar o restante. Tente de novo." };
        const result = next({ ...base, amount: paid, restId: extra.restId }, `${text}. Faltam ${formatCurrency(missing)}, em outro lançamento`);
        const { officeId, kind, description, category, clientId, competence, dueDate, dueMonth, note, installment } = entry;
        const same = { officeId, kind, description, category, clientId, competence, dueDate, dueMonth, note, installment, method: entry.method };
        const rest: FinanceEntryData = {
          ...same,
          id: extra.restId,
          amount: missing,
          status: "aberto",
          open: true,
          touched: true,
          restOf: entry.id,
          log: [{ at: ctx.at, byName: ctx.by.name, text: `Restante de ${formatCurrency(entry.amount)}, depois de ${paidWord(kind).toLowerCase()} ${formatCurrency(paid)} em ${brDate(change.on)}` }],
        };
        return { ...result, rest };
      }
      const diff = missing ? `, ${formatCurrency(Math.abs(missing))} a ${missing > 0 ? "menos" : "mais"} que o previsto` : "";
      return next(base, `${text}${diff}`);
    }
    case "reabrir": {
      if (entry.open) return { error: "Este lançamento já está em aberto." };
      const reopened = { status: "aberto" as const, paidOn: undefined, paidMonth: undefined, paidAmount: undefined, closedAt: undefined, closedByName: undefined, cancelReason: undefined, restId: undefined };
      if (!entry.restId) return next(reopened, entry.status === "pago" ? "Desfez a baixa" : "Reabriu o lançamento");
      if (!extra.rest?.open) return { error: "O que faltava já foi encerrado em outro lançamento. Reabra aquele antes." };
      return { ...next({ ...reopened, amount: (cents(entry.amount) + cents(extra.rest.amount)) / 100 }, "Desfez a baixa e juntou o restante"), dropRest: extra.rest.id };
    }
    case "cancelar": {
      if (!entry.open) return { error: entry.status === "pago" ? `Este lançamento ${already}. Reabra antes de cancelar.` : "Este lançamento já foi cancelado." };
      const reason = change.reason?.trim() || undefined;
      return next({ status: "cancelado", cancelReason: reason, told: undefined, ...closing }, reason ? `Cancelou: ${reason}` : "Cancelou");
    }
    case "editar": {
      const f = change.fields;
      const problem = fieldsProblem(entry.kind, f, ctx.today);
      if (problem) return { error: problem };
      const clean = { description: f.description.trim(), category: f.category, amount: f.amount, dueDate: f.dueDate, clientId: f.clientId || undefined, method: f.method, document: f.document?.trim() || undefined, note: f.note?.trim() || undefined };
      if (!entry.open && (clean.amount !== entry.amount || clean.dueDate !== entry.dueDate)) return { error: `Este lançamento ${already}. Reabra antes de mudar o valor ou o vencimento.` };
      const changed = (["description", "category", "amount", "dueDate", "clientId", "method"] as const).filter((k) => clean[k] !== entry[k]);
      if (!changed.length && clean.document === entry.document && clean.note === entry.note) return { entry };
      const parts = [
        changed.includes("amount") && `valor de ${formatCurrency(entry.amount)} para ${formatCurrency(clean.amount)}`,
        changed.includes("dueDate") && `vencimento de ${brDate(entry.dueDate)} para ${brDate(clean.dueDate)}`,
      ].filter(Boolean);
      // Outro cliente: o "já paguei" e a cobrança eram do anterior.
      const other = changed.includes("clientId") ? { told: undefined, charged: undefined } : {};
      return next({ ...clean, ...other, touched: entry.touched || changed.length > 0 || undefined }, parts.length ? `Mudou ${parts.join(" e ")}` : "Alterou os dados");
    }
    case "cobrar":
      if (!entry.open || entry.kind !== "receber") return { error: "Só dá para cobrar o que está em aberto." };
      return next({ charged: { at: ctx.at, byName: ctx.by.name, times: (entry.charged?.times ?? 0) + 1 } }, "Mandou a cobrança");
    case "avisar":
      if (!entry.open || entry.kind !== "receber") return { error: "Esta cobrança já foi encerrada." };
      // Quem já avisou e depois manda o comprovante não avisa de novo.
      if (change.paid && isTold(entry)) return { entry };
      return change.paid ? next({ told: { at: ctx.at, byName: ctx.by.name } }, "Avisou pelo app que pagou") : next({ told: undefined }, "Avisou pelo app que ainda não pagou");
    case "negar_aviso":
      if (!entry.open || !entry.told || !isTold(entry)) return { error: "Não há aviso de pagamento para conferir." };
      return next({ told: { ...entry.told, denied: true } }, "Conferiu e não achou o pagamento");
  }
}

// ---------------------------------------------------------------------------
// Situação e filtros
// ---------------------------------------------------------------------------

type Timed = Pick<FinanceEntry, "open" | "status" | "dueDate" | "told">;

/** Até quando dá para pagar sem atraso: vencimento em fim de semana ou feriado vale até o dia útil seguinte. */
export const payableUntil = (dueDate: string): string => toBusinessDay(dueDate, "postergar");
export const isLate = (e: Timed, today: string): boolean => e.open && payableUntil(e.dueDate) < today;
/** O cliente disse que pagou, e ninguém conferiu ainda. */
export const isTold = (e: Pick<FinanceEntry, "told">): boolean => Boolean(e.told && !e.told.denied);

export const ENTRY_SITUATIONS = ["vencido", "hoje", "semana", "avisado", "aberto", "pago", "cancelado"] as const;
export type EntrySituation = (typeof ENTRY_SITUATIONS)[number];
export const ENTRY_SITUATION_LABELS: Record<EntrySituation, string> = {
  vencido: "Atrasados",
  hoje: "Vencem hoje",
  semana: "Próximos 7 dias",
  avisado: "Pagamento avisado",
  aberto: "Em aberto",
  pago: "Pagos no mês",
  cancelado: "Cancelados",
};

export function inEntrySituation(e: Timed, situation: EntrySituation, today: string): boolean {
  if (situation === "pago" || situation === "cancelado") return e.status === situation;
  if (!e.open) return false;
  if (situation === "aberto") return true;
  if (situation === "avisado") return isTold(e);
  if (isLate(e, today)) return situation === "vencido";
  return situation === "hoje" ? e.dueDate <= today : situation === "semana" && e.dueDate > today && e.dueDate <= addDays(today, 7);
}

/** "Atrasado há 3 dias", "Vence hoje", "Vence em 10/01/2027", "Recebido em 09/01/2027". */
export function entryText(e: Timed & Pick<FinanceEntry, "kind" | "paidOn">, today: string): string {
  if (e.status === "pago") return `${paidWord(e.kind)} em ${brDate(e.paidOn ?? e.dueDate)}`;
  if (e.status === "cancelado") return "Cancelado";
  const late = daysBetween(e.dueDate, today);
  if (isLate(e, today)) return late === 1 ? "Atrasado há 1 dia" : `Atrasado há ${late} dias`;
  // Venceu no fim de semana ou feriado: vale o dia útil seguinte.
  const days = daysBetween(today, late > 0 ? payableUntil(e.dueDate) : e.dueDate);
  if (days === 0) return "Vence hoje";
  if (days === 1) return "Vence amanhã";
  return days <= 7 ? `Vence em ${days} dias` : `Vence em ${brDate(e.dueDate)}`;
}

/** Lançamento com o que a tela mostra além dele. */
export interface EntryRow extends FinanceEntryData {
  clientName?: string;
  /** Previsão da repetição, ainda não gravada. */
  projected?: boolean;
}

const MONTHS_AROUND = 120;
/** Mês que a tela abre: até dez anos para cada lado, como as datas dos lançamentos. */
export const isFinanceMonth = (month: string, today: string): boolean => isMonthKey(month) && month >= addMonths(monthOf(today), -MONTHS_AROUND) && month <= addMonths(monthOf(today), MONTHS_AROUND);
/** Até quantos meses à frente se prevê o caixa: depois disso o número não quer dizer nada. */
export const FORECAST_MONTHS = 24;

/**
 * O que a tela do mês mostra. Sem situação: o que vence nele e, no mês corrente, também o atrasado de antes. "Pagos" é
 * pelo dia da baixa: a lista bate com o que entrou e saiu.
 */
export function inMonthView(e: Timed & Pick<FinanceEntry, "dueMonth" | "paidMonth">, month: string, today: string, situation?: EntrySituation): boolean {
  if (situation === "pago") return e.status === "pago" && e.paidMonth === month;
  if (situation === "vencido") return isLate(e, today);
  if (situation === "hoje" || situation === "semana" || situation === "avisado") return inEntrySituation(e, situation, today);
  const here = e.dueMonth === month || (monthOf(today) === month && isLate(e, today));
  if (situation) return here && inEntrySituation(e, situation, today);
  return e.status !== "cancelado" && here;
}

export interface EntryFilters {
  q?: string;
  kind?: EntryKind;
  category?: FinanceCategory;
  clientId?: string;
}
type Listed = Pick<EntryRow, "id" | "kind" | "description" | "category" | "clientId" | "clientName" | "document" | "amount" | "paidAmount" | "open" | "dueDate" | "paidOn">;
export function filterEntries<T extends Listed>(rows: readonly T[], f: EntryFilters): T[] {
  const q = plain(f.q ?? "");
  // Quem busca "500" ou "1.250,00" procura pelo valor.
  const digits = (f.q ?? "").replace(/\D/g, "");
  return rows.filter(
    (e) =>
      (!f.kind || e.kind === f.kind) &&
      (!f.category || e.category === f.category) &&
      (!f.clientId || e.clientId === f.clientId) &&
      (!q || [e.description, e.clientName, e.document, categoryLabel(e.category)].some((v) => v && plain(v).includes(q)) || (digits.length > 1 && digits === q && [e.amount, e.paidAmount].some((v) => v !== undefined && String(cents(v)).startsWith(digits)))),
  );
}

/** Em aberto primeiro, do vencimento mais antigo ao mais novo; depois os pagos, do mais recente ao mais antigo. */
export function sortEntries<T extends Listed>(rows: readonly T[]): T[] {
  const text = (a: Listed, b: Listed) => (a.clientName ?? a.description).localeCompare(b.clientName ?? b.description, "pt-BR") || a.id.localeCompare(b.id);
  return [...rows].sort((a, b) => {
    if (a.open !== b.open) return a.open ? -1 : 1;
    return a.open ? a.dueDate.localeCompare(b.dueDate) || text(a, b) : (b.paidOn ?? b.dueDate).localeCompare(a.paidOn ?? a.dueDate) || text(a, b);
  });
}

// ---------------------------------------------------------------------------
// Totais
// ---------------------------------------------------------------------------

type Summed = Pick<FinanceEntry, "kind" | "category" | "amount" | "status" | "open" | "dueMonth" | "paidMonth" | "paidAmount">;
/** O valor que conta: o que de fato entrou ou saiu ou, em aberto, o previsto. */
const worth = (e: Pick<Summed, "status" | "amount" | "paidAmount">): number => (e.status === "pago" ? (e.paidAmount ?? e.amount) : e.amount);

/** Quanto a lista soma de receitas e de despesas. */
export const listSums = (rows: readonly Pick<Summed, "kind" | "status" | "amount" | "paidAmount">[]): Record<EntryKind, number> => ({
  receber: sumAmounts(rows.filter((e) => e.kind === "receber").map(worth)),
  pagar: sumAmounts(rows.filter((e) => e.kind === "pagar").map(worth)),
});
/** "Receitas R$ 500,00 · Despesas R$ 200,00"; só o que houver. */
export const sumsText = (sums: Record<EntryKind, number>): string =>
  ENTRY_KINDS.filter((k) => sums[k])
    .map((k) => `${ENTRY_KIND_LABELS[k]}s ${formatCurrency(sums[k])}`)
    .join(" · ");

export interface KindTotal {
  /** Pago mais em aberto. */
  total: number;
  paid: number;
  open: number;
  /** Quantos lançamentos formam o total (o cartão mostra valor e quantidade juntos). */
  count: number;
}
export interface MonthTotals {
  /** O que vence no mês, sem os cancelados e o que é fora do resultado. */
  receber: KindTotal;
  pagar: KindTotal;
  /** Receitas menos despesas do mês, contando o que ainda está em aberto. */
  profit: number;
  /** O que entrou e saiu do caixa no mês, de qualquer vencimento e categoria. */
  cashIn: number;
  cashOut: number;
}

export function monthTotals(entries: Iterable<Summed>, month: string): MonthTotals {
  const sum = { receber: { paid: 0, open: 0, count: 0 }, pagar: { paid: 0, open: 0, count: 0 } };
  const cash = { receber: 0, pagar: 0 };
  for (const e of entries) {
    if (e.status === "pago" && e.paidMonth === month) cash[e.kind] += cents(worth(e));
    if (e.dueMonth === month && e.status !== "cancelado" && !isOutside(e.category)) {
      sum[e.kind][e.open ? "open" : "paid"] += cents(worth(e));
      sum[e.kind].count++;
    }
  }
  const of = ({ paid, open, count }: { paid: number; open: number; count: number }): KindTotal => ({ total: (paid + open) / 100, paid: paid / 100, open: open / 100, count });
  return {
    receber: of(sum.receber),
    pagar: of(sum.pagar),
    profit: (sum.receber.paid + sum.receber.open - sum.pagar.paid - sum.pagar.open) / 100,
    cashIn: cash.receber / 100,
    cashOut: cash.pagar / 100,
  };
}

/** Saldo de hoje: o de abertura mais o que entrou, menos o que saiu, do dia dela em diante. */
export const balanceOf = (opening: Pick<FinanceSettings["opening"], "amount">, moved: Iterable<{ kind: string | null; total: number }>): number =>
  sumAmounts([opening.amount, ...[...moved].map((m) => (m.kind === "receber" ? m.total : -m.total))]);

/** Saldo no fim de um dia, se tudo o que está em aberto até lá for recebido e pago. */
export function expectedBalance(balance: number, open: Iterable<Pick<FinanceEntry, "open" | "kind" | "amount" | "dueDate">>, until: string): number {
  let total = cents(balance);
  for (const e of open) if (e.open && e.dueDate <= until) total += e.kind === "receber" ? cents(e.amount) : -cents(e.amount);
  return total / 100;
}

export interface EntryDay {
  day: string;
  /** Quantos vencem, fora os cancelados. */
  count: number;
  income: number;
  expense: number;
  late: number;
}
/** Vencimentos do mês, por dia. */
export function financeCalendar(entries: readonly (Summed & Pick<FinanceEntry, "dueDate">)[], month: string, today: string): EntryDay[] {
  const size = dayNumber(lastDayOf(month));
  const days = Array.from({ length: size }, (_, i): EntryDay => ({ day: dayIn(month, i + 1), count: 0, income: 0, expense: 0, late: 0 }));
  for (const e of entries) {
    if (e.dueMonth !== month || e.status === "cancelado") continue;
    const d = days[dayNumber(e.dueDate) - 1];
    d.count++;
    const field = e.kind === "receber" ? "income" : "expense";
    d[field] = (cents(d[field]) + cents(worth(e))) / 100;
    if (isLate(e, today)) d.late++;
  }
  return days;
}

/** Pelo dia em que o dinheiro entrou ou saiu, ou pelo vencimento, que inclui o que ainda falta. */
export const RESULT_BASES = ["caixa", "vencimento"] as const;
export type ResultBasis = (typeof RESULT_BASES)[number];
export const RESULT_BASIS_LABELS: Record<ResultBasis, string> = { caixa: "O que entrou e saiu", vencimento: "O que venceu e vai vencer" };

export interface ResultPeriod {
  key: string;
  label: string;
  /** Doze meses, em ordem. */
  months: string[];
  /** Só há previsão: o caixa ainda não aconteceu. */
  forecast?: boolean;
}
/** Os últimos e os próximos 12 meses, o ano corrente e os dois anteriores. */
export function resultPeriods(today: string): ResultPeriod[] {
  const [month, year] = [monthOf(today), Number(today.slice(0, 4))];
  const from = (first: string) => Array.from({ length: 12 }, (_, i) => addMonths(first, i));
  return [
    { key: "ultimos", label: "Últimos 12 meses", months: from(addMonths(month, -11)) },
    { key: "proximos", label: "Próximos 12 meses", months: from(month), forecast: true },
    ...[year, year - 1, year - 2].map((y) => ({ key: String(y), label: `Ano de ${y}`, months: from(`${y}-01`) })),
  ];
}

export interface ResultMonth {
  month: string;
  income: number;
  expense: number;
  profit: number;
}
const resultMonth = (e: Summed, basis: ResultBasis): string | undefined => (e.status === "cancelado" || isOutside(e.category) ? undefined : basis === "vencimento" ? e.dueMonth : e.status === "pago" ? e.paidMonth : undefined);

export function resultByMonth(entries: Iterable<Summed>, months: readonly string[], basis: ResultBasis): ResultMonth[] {
  const sums = new Map(months.map((m) => [m, { receber: 0, pagar: 0 }]));
  for (const e of entries) {
    const row = sums.get(resultMonth(e, basis) ?? "");
    if (row) row[e.kind] += cents(worth(e));
  }
  return months.map((month) => {
    const { receber, pagar } = sums.get(month)!;
    return { month, income: receber / 100, expense: pagar / 100, profit: (receber - pagar) / 100 };
  });
}

export interface ResultLine {
  category: FinanceCategory;
  total: number;
  /** Parte das receitas do período (0 a 1); null = não houve receita. */
  share: number | null;
}
export interface ResultSummary {
  income: number;
  expense: number;
  profit: number;
  /** Lucro sobre as receitas (0 a 1); null = não houve receita. */
  margin: number | null;
  lines: Record<EntryKind, ResultLine[]>;
}
/** Resultado do período por categoria, da maior para a menor. */
export function resultByCategory(entries: Iterable<Summed>, months: readonly string[], basis: ResultBasis): ResultSummary {
  const wanted = new Set(months);
  const totals = new Map<FinanceCategory, number>();
  for (const e of entries) if (wanted.has(resultMonth(e, basis) ?? "")) totals.set(e.category, (totals.get(e.category) ?? 0) + cents(worth(e)));
  const of = (kind: EntryKind) => categoriesOf(kind).flatMap((c) => (totals.get(c.key) ? [{ category: c.key, cents: totals.get(c.key)! }] : []));
  const [income, expense] = [of("receber"), of("pagar")].map((lines) => lines.reduce((s, l) => s + l.cents, 0));
  const line = (l: { category: FinanceCategory; cents: number }): ResultLine => ({ category: l.category, total: l.cents / 100, share: income ? l.cents / income : null });
  const sorted = (kind: EntryKind) => of(kind).sort((a, b) => b.cents - a.cents).map(line);
  return { income: income / 100, expense: expense / 100, profit: (income - expense) / 100, margin: income ? (income - expense) / income : null, lines: { receber: sorted("receber"), pagar: sorted("pagar") } };
}

// ---------------------------------------------------------------------------
// Planilha
// ---------------------------------------------------------------------------

const moneyCell = (v: number | undefined) => (v === undefined ? "" : v.toFixed(2).replace(".", ","));
type SheetEntry = Pick<EntryRow, "kind" | "description" | "installment" | "category" | "clientName" | "competence" | "dueDate" | "amount" | "paidOn" | "paidAmount" | "method" | "document" | "note" | "status" | "open" | "told">;
/** Os lançamentos como tabela, para abrir no Excel. */
export function entriesTable(rows: readonly SheetEntry[], today: string): string[][] {
  return [
    ["Tipo", "Descrição", "Cliente", "Categoria", "Referente a", "Vencimento", "Valor", "Situação", "Data da baixa", "Valor da baixa", "Forma", "Nº do documento", "Observações"],
    ...rows.map((e) => [
      ENTRY_KIND_LABELS[e.kind],
      entryTitle(e),
      e.clientName ?? "",
      categoryLabel(e.category),
      e.competence ? (e.competence.length === 7 ? competenceLabel(e.competence) : e.competence) : "",
      brDate(e.dueDate),
      moneyCell(e.amount),
      e.status === "aberto" ? (isLate(e, today) ? "Atrasado" : "Em aberto") : e.status === "pago" ? paidWord(e.kind) : "Cancelado",
      e.paidOn ? brDate(e.paidOn) : "",
      moneyCell(e.paidAmount),
      e.method ? PAYMENT_METHOD_LABELS[e.method] : "",
      e.document ?? "",
      e.note ?? "",
    ]),
  ];
}

// ---------------------------------------------------------------------------
// Ajustes do escritório
// ---------------------------------------------------------------------------

/** Id = o do escritório. Também é a trava da geração: uma por vez em cada escritório. */
export interface FinanceSettings extends BaseEntity {
  officeId: string;
  /** Saldo no começo do dia `date`: dali em diante, o caixa é ele mais o que entrou e saiu. */
  opening: {
    date: string;
    amount: number;
    /** Alguém informou; ausente = ainda é o zero inicial. */
    informed?: boolean;
  };
  feeCompetence: FeeCompetence;
  /** Dia de vencimento sugerido para os honorários. */
  feeDay: number;
  pix?: OfficePix;
  /** As cobranças aparecem no app do cliente (AppInter). */
  inApp: boolean;
  /** Último dia que a geração já cobriu. */
  through: string;
  updatedBy?: string;
}

/** Para onde o cliente paga. */
export interface OfficePix {
  kind: PixKeyType;
  key: string;
  /** Como o banco mostra a quem paga. */
  name: string;
  city: string;
  updatedAt: string;
  updatedByName: string;
}

export const defaultFinanceSettings = (officeId: string, today: string): Omit<FinanceSettings, keyof BaseEntity> => ({
  officeId,
  opening: { date: today, amount: 0 },
  feeCompetence: "anterior",
  feeDay: 10,
  inApp: true,
  through: plannedUntil(today),
});
