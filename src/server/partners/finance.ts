import "server-only";
/**
 * Portal do Contador — Financeiro do escritório (seção 8.6): lançamentos, repetições, honorários e ajustes. O escritório
 * vem sempre da sessão do parceiro (quem chama confere a permissão), do app do cliente ou da varredura diária.
 *
 * Concorrência: toda mudança trava o documento de ajustes do escritório (`inFinance`). É uma por vez em cada escritório:
 * a geração, a baixa e a edição enxergam sempre o resultado da anterior, e repetir não duplica.
 *
 * Privacidade: o evento de auditoria, que a Intercert lê, leva autor e quantidades, nunca cliente, descrição ou valor. O
 * histórico de cada lançamento fica nele mesmo, para o escritório.
 */
import { COLLECTIONS, type BaseEntity, type CollectionName } from "@/domain/types";
import { dateKey } from "@/lib/format";
import { addMonths, isBusinessDay, monthOf } from "@/domain/partners/bank-calendar";
import { normalizePixKey, pixCity, pixName, pixProblem, type PixInput } from "@/domain/partners/office-charges";
import type { OfficeClient } from "@/domain/partners/office-clients";
import { MAX_FEE_CHANGES, applyFee, feeProblem, feeRuleId, isFeeMonth, owedByClient, sameFee, type FeeChange } from "@/domain/partners/office-fees";
import {
  EMPTY_PLAN,
  FEE_COMPETENCES,
  MAX_AMOUNT,
  MAX_BULK_ENTRIES,
  MAX_RULES,
  beginOf,
  changeEntry,
  dateProblem,
  defaultFinanceSettings,
  draftEntry,
  endBefore,
  entryTitle,
  followsRule,
  inEntrySituation,
  is13th,
  isTold,
  installmentsOf,
  isMonthly,
  isUntouched,
  newEntryProblem,
  occurrenceOf,
  occurrenceRuns,
  occurrencesOf,
  planEntries,
  plannedUntil,
  resumeFrom,
  reviseRule,
  slotOf,
  splitEntryId,
  sumAmounts,
  type EntryChange,
  type EntryContext,
  type EntryFields,
  type EntryKind,
  type EntryPlan,
  type FinanceEntry,
  type FinanceEntryData,
  type FinanceRule,
  type FinanceSettings,
  type NewEntryInput,
} from "@/domain/partners/office-finance";
import { noticeId } from "@/domain/partners/notices";
import { effectiveSubmodules } from "@/domain/partners/submodules";
import type { PartnerNotice, PartnerOffice } from "@/domain/partners/types";
import { docdb, type DocumentReference, type Transaction } from "../docdb";
import { ORG_ID, col, create, getById, list, newId, orgQuery, remove, stripUndefined, txGetOwn, txList, type WhereClause } from "../db";
import { BusinessError } from "../auth/error-classes";
import { emitEvent } from "../events";
import { eachOffice, type OfficeRun } from "./each-office";
import { noticeOffice, noticeRecipients } from "./notices";
import type { PartnerActor } from "./service";

const { partnerFinanceSettings: SETTINGS, partnerFinanceRules: RULES, partnerFinanceEntries: ENTRIES } = COLLECTIONS;
const SYSTEM: PartnerActor = { kind: "interno", id: "system", name: "INTEROS" };
const NOT_FOUND = "Lançamento não encontrado. Recarregue a página.";
const entityOf = <T>(snap: { id: string; data(): unknown }): T => ({ ...(snap.data() as object), id: snap.id }) as T;
export const financeOn = (office: Pick<PartnerOffice, "status" | "submodules">): boolean => office.status === "ativo" && effectiveSubmodules(office.submodules).has("financeiro-escritorio");

// ---------------------------------------------------------------------------
// Uma mudança por vez em cada escritório
// ---------------------------------------------------------------------------

export interface FinanceWork {
  readonly tx: Transaction;
  readonly officeId: string;
  readonly actor: PartnerActor;
  readonly at: string;
  readonly today: string;
  /** Trocado por outro objeto, é gravado no fim. */
  settings: FinanceSettings;
}

/** Trava o financeiro do escritório e roda a mudança. Os ajustes nascem na primeira. */
export function inFinance<T>(officeId: string, actor: PartnerActor, now: Date, run: (w: FinanceWork) => Promise<T>): Promise<T> {
  const [at, today] = [now.toISOString(), dateKey(now)];
  return docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, col(SETTINGS).doc(officeId));
    const stored = snap && entityOf<FinanceSettings>(snap);
    const w: FinanceWork = { tx, officeId, actor, at, today, settings: stored ?? { ...defaultFinanceSettings(officeId, today), id: officeId, organizationId: ORG_ID, createdAt: at, updatedAt: at } };
    const result = await run(w);
    if (w.settings !== stored) save<FinanceSettings>(w, SETTINGS, { ...w.settings, updatedBy: actor.id });
    return result;
  });
}

type Saved<T extends BaseEntity> = Omit<T, keyof BaseEntity> & Partial<BaseEntity> & { id: string };
/** Grava o documento inteiro: o campo que saiu sai também do banco. */
function save<T extends BaseEntity>(w: FinanceWork, name: CollectionName, { id, ...data }: Saved<T>) {
  w.tx.set(col(name).doc(id), stripUndefined({ createdAt: w.at, ...data, organizationId: ORG_ID, updatedAt: w.at }));
}
export const saveEntry = (w: FinanceWork, entry: Saved<FinanceEntry>) => save<FinanceEntry>(w, ENTRIES, entry);
const saveRule = (w: FinanceWork, rule: Saved<FinanceRule>) => save<FinanceRule>(w, RULES, { createdBy: w.actor.id, ...rule, updatedBy: w.actor.id });

const own = (w: FinanceWork, ...where: WhereClause[]): WhereClause[] => [["officeId", "==", w.officeId], ...where];
export const entriesWhere = (w: FinanceWork, ...where: WhereClause[]) => txList<FinanceEntry>(w.tx, ENTRIES, own(w, ...where));
export const contextOf = (w: FinanceWork): EntryContext => ({ at: w.at, today: w.today, by: { id: w.actor.id, name: w.actor.name } });

/** Pelos ids, só os do escritório. */
async function byIds<T>(w: FinanceWork, name: CollectionName, ids: readonly string[]): Promise<Map<string, T>> {
  const snaps = ids.length ? await w.tx.getAll(...ids.map((id): DocumentReference => col(name).doc(id))) : [];
  return new Map(snaps.flatMap((s) => (s.exists && s.get("organizationId") === ORG_ID && s.get("officeId") === w.officeId ? [[s.id, entityOf<T>(s)] as const] : [])));
}

/** Clientes ativos do escritório: a repetição de quem ficou inativo para. */
async function activeClients(w: FinanceWork): Promise<Set<string>> {
  const { docs } = await w.tx.getUnlocked(orgQuery(COLLECTIONS.partnerOfficeClients, own(w, ["status", "==", "ativo"])).select("status"));
  return new Set(docs.map((d) => d.id));
}

export async function financeClient(officeId: string, id: string): Promise<OfficeClient> {
  const client = await getById<OfficeClient>(COLLECTIONS.partnerOfficeClients, id);
  if (!client || client.officeId !== officeId) throw new BusinessError("Cliente não encontrado. Recarregue a página.");
  return client;
}

async function audit(officeId: string, actor: PartnerActor, title: string, payload: Record<string, unknown>) {
  await emitEvent({ type: "partner.finance_changed", actor: { id: actor.id, name: actor.name }, entity: { type: "partner_office", id: officeId }, title, payload: { officeId, actorKind: actor.kind, ...payload } });
}

// ---------------------------------------------------------------------------
// Geração
// ---------------------------------------------------------------------------

export interface EntrySync {
  created: number;
  updated: number;
  removed: number;
}

/** O que o planejador compara: os em aberto das repetições e, de qualquer situação, os previstos para o período. */
async function plannedEntries(w: FinanceWork, rules: readonly FinanceRule[], since?: ReadonlyMap<string, string>): Promise<FinanceEntry[]> {
  const from = [resumeFrom(w.today, w.settings.through), ...(since?.values() ?? [])].sort()[0];
  const [months, last] = [[monthOf(from)], monthOf(plannedUntil(w.today))];
  while (months[months.length - 1] < last) months.push(addMonths(months[months.length - 1], 1));
  // Muitas repetições (a carteira inteira): traz as do escritório, e o planejador ignora o que não é delas.
  const some: WhereClause[] = rules.length <= 30 ? [["ruleId", "in", rules.map((r) => r.id)]] : [];
  const open = await entriesWhere(w, ...some, ["open", "==", true]);
  const slots = await entriesWhere(w, ...some, ["slotMonth", "in", months]);
  return [...new Map([...open, ...slots].map((e) => [e.id, e])).values()];
}

async function planFor(w: FinanceWork, rules: readonly FinanceRule[], clients: ReadonlySet<string>, entries: readonly FinanceEntry[], since?: ReadonlyMap<string, string>): Promise<EntryPlan> {
  const planWith = (all: readonly FinanceEntry[]) => planEntries({ today: w.today, rules, activeClients: clients, entries: all, through: w.settings.through, since, feeCompetence: w.settings.feeCompetence });
  const plan = planWith(entries);
  // O 13º é um por ano, mas o mês dele muda: o deste ano pode já estar pago num mês que `entries` não traz.
  const yearly = plan.create.filter((e) => is13th(splitEntryId(e.id)!.key)).map((e) => e.id);
  const settled = yearly.length ? await byIds<FinanceEntry>(w, ENTRIES, yearly) : new Map<string, FinanceEntry>();
  return settled.size ? planWith([...entries, ...settled.values()]) : plan;
}

function writePlan(w: FinanceWork, plan: EntryPlan): EntrySync {
  for (const e of [...plan.create, ...plan.update]) saveEntry(w, e);
  for (const id of plan.remove) w.tx.delete(col(ENTRIES).doc(id));
  return { created: plan.create.length, updated: plan.update.length, removed: plan.remove.length };
}

/**
 * Põe os lançamentos em dia com as repetições e os clientes. Com `clientIds`, só as repetições deles: para depois de mudar
 * o cadastro. Só a rodada completa marca o período como coberto. null = o escritório ainda não usou o módulo.
 */
export async function syncOfficeFinance(officeId: string, now: Date = new Date(), clientIds?: readonly string[]): Promise<EntrySync | null> {
  if (!(await getById<FinanceSettings>(SETTINGS, officeId))) return null;
  return inFinance(officeId, SYSTEM, now, async (w) => {
    const some = clientIds && new Set(clientIds);
    // O cliente de uma repetição pode ter mudado no caminho: vale o de qualquer época dela.
    const rules = (await txList<FinanceRule>(w.tx, RULES, own(w))).filter((r) => !some || [r, ...r.terms.flatMap((t) => t.as ?? [])].some(({ clientId }) => clientId && some.has(clientId)));
    const plan = rules.length ? await planFor(w, rules, await activeClients(w), await plannedEntries(w, rules)) : EMPTY_PLAN;
    const through = plannedUntil(w.today);
    if (!some && w.settings.through < through) w.settings = { ...w.settings, through };
    return writePlan(w, plan);
  });
}

// ---------------------------------------------------------------------------
// Lançamentos
// ---------------------------------------------------------------------------

/** Lança uma conta: única, parcelada ou que se repete. Devolve quantos lançamentos nasceram. */
export async function createEntries(officeId: string, input: NewEntryInput, actor: PartnerActor, now: Date = new Date()): Promise<{ created: number }> {
  const problem = newEntryProblem(input, dateKey(now));
  if (problem) throw new BusinessError(problem);
  const client = input.clientId ? await financeClient(officeId, input.clientId) : undefined;
  if (input.repeat && client && client.status !== "ativo") throw new BusinessError("Este cliente está inativo. Reative em Meus clientes para repetir a conta.");
  const { kind, category, method, dueDate, amount, repeat, installments } = input;
  const shared = { officeId, kind, description: input.description.trim(), category, clientId: client?.id, method };
  const extra = { document: input.document?.trim() || undefined, note: input.note?.trim() || undefined };

  return inFinance(officeId, actor, now, async (w) => {
    const log = [{ at: w.at, byName: actor.name, text: "Lançou" }];
    /** O primeiro já pode nascer com a baixa. */
    const settled = (first: FinanceEntryData): FinanceEntryData => {
      if (!input.paidOn) return first;
      const result = changeEntry(first as FinanceEntry, { kind: "baixar", on: input.paidOn }, contextOf(w));
      if ("error" in result) throw new BusinessError(result.error);
      return result.entry;
    };

    if (repeat) {
      if ((await txList<FinanceRule>(w.tx, RULES, own(w))).filter((r) => !r.fee && (!r.until || r.until >= w.today)).length >= MAX_RULES) throw new BusinessError(`O escritório pode ter até ${MAX_RULES} contas que se repetem. Encerre as que não usa.`);
      const from = isMonthly(repeat.frequency) ? `${monthOf(dueDate)}-01` : dueDate;
      const rule: FinanceRule = { ...shared, id: newId(RULES), organizationId: ORG_ID, createdAt: w.at, updatedAt: w.at, frequency: repeat.frequency, start: dueDate, until: repeat.until || undefined, terms: [{ from, amount }] };
      const plan = await planFor(w, [rule], new Set(client ? [client.id] : []), [], new Map([[rule.id, dueDate]]));
      // O primeiro é gravado mesmo que só vença daqui a meses: leva a observação e o documento digitados.
      const first = settled({ ...draftEntry(rule, occurrencesOf(rule, dueDate, dueDate)[0], w.settings.feeCompetence), ...extra, log });
      const entries = [first, ...plan.create.filter((e) => e.id !== first.id)];
      saveRule(w, rule);
      for (const e of entries) saveEntry(w, { createdBy: actor.id, ...e });
      return { created: entries.length };
    }

    const group = newId(ENTRIES);
    const parts = installments ? installmentsOf(amount, dueDate, installments) : [{ n: 1, dueDate, amount }];
    parts.forEach((p, i) => {
      const entry: FinanceEntryData = {
        ...shared,
        ...extra,
        id: newId(ENTRIES),
        amount: p.amount,
        dueDate: p.dueDate,
        dueMonth: monthOf(p.dueDate),
        status: "aberto",
        open: true,
        installment: installments && { group, n: p.n, of: parts.length },
        log,
      };
      saveEntry(w, { createdBy: actor.id, ...(i ? entry : settled(entry)) });
    });
    return { created: parts.length };
  });
}

interface Found {
  entry: FinanceEntry;
  /** false = previsto da repetição, que ainda não foi gravado. */
  saved: boolean;
  rule?: FinanceRule;
}

/** Os lançamentos pelos ids. O que a tela mostra como previsão vem montado na hora, pela repetição. */
async function findEntries(w: FinanceWork, ids: readonly string[]): Promise<Map<string, Found>> {
  const found = new Map<string, Found>([...(await byIds<FinanceEntry>(w, ENTRIES, ids))].map(([id, entry]) => [id, { entry, saved: true }]));
  const missing = ids.flatMap((id) => {
    const at = found.has(id) ? null : splitEntryId(id);
    return at ? [{ id, ...at }] : [];
  });
  if (!missing.length) return found;
  const rules = await byIds<FinanceRule>(w, RULES, [...new Set(missing.map((m) => m.ruleId))]);
  const clients = await activeClients(w);
  for (const { id, ruleId, key } of missing) {
    const rule = rules.get(ruleId);
    const occ = rule && occurrenceOf(rule, key);
    // Até onde a geração já passou, o que não está gravado foi retirado: não volta por aqui.
    if (rule && occ && occurrenceRuns(rule, occ, clients) && occ.dueDate > w.settings.through && !dateProblem(occ.dueDate, w.today)) {
      found.set(id, { entry: { ...draftEntry(rule, occ, w.settings.feeCompetence), organizationId: ORG_ID, createdAt: w.at, updatedAt: w.at }, saved: false, rule });
    }
  }
  return found;
}

export interface EntryOutcome {
  changed: number;
  refused: { title: string; reason: string }[];
}

/** Aplica a mesma mudança a um ou vários. Um só: a recusa vira erro. Vários: muda os que podem e diz quais não. */
export async function changeEntries(officeId: string, ids: readonly string[], change: EntryChange, actor: PartnerActor, now: Date = new Date()): Promise<EntryOutcome> {
  const unique = [...new Set(ids)];
  if (!unique.length) throw new BusinessError("Escolha ao menos um lançamento.");
  if (unique.length > MAX_BULK_ENTRIES) throw new BusinessError(`Escolha no máximo ${MAX_BULK_ENTRIES} lançamentos por vez.`);
  if (change.kind === "editar" && change.fields.clientId) await financeClient(officeId, change.fields.clientId);
  return inFinance(officeId, actor, now, async (w) => {
    const found = await findEntries(w, unique);
    const [reopening, all] = [change.kind === "reabrir", [...found.values()].map((f) => f.entry)];
    const rests = reopening ? await byIds<FinanceEntry>(w, ENTRIES, all.flatMap((e) => e.restId ?? [])) : new Map<string, FinanceEntry>();
    const rules = reopening ? await byIds<FinanceRule>(w, RULES, [...new Set(all.flatMap((e) => e.ruleId ?? []))]) : new Map<string, FinanceRule>();
    const today = { today: w.today, activeClients: rules.size ? await activeClients(w) : new Set<string>(), feeCompetence: w.settings.feeCompetence };
    /** Reaberto diferente do que a repetição pede hoje (ela mudou ou acabou, ou o restante mudou): fica como está. */
    const settle = (e: FinanceEntry): FinanceEntry => (reopening && e.ruleId && !e.touched && !followsRule(e, rules.get(e.ruleId), today) ? { ...e, touched: true } : e);
    const outcome: EntryOutcome = { changed: 0, refused: [] };
    for (const id of unique) {
      const entry = found.get(id)?.entry;
      const result = entry ? changeEntry(entry, change, contextOf(w), { restId: newId(ENTRIES), rest: entry.restId ? rests.get(entry.restId) : null }) : { error: NOT_FOUND };
      if ("error" in result) {
        if (unique.length === 1) throw new BusinessError(result.error);
        outcome.refused.push({ title: entry ? entryTitle(entry) : "Lançamento", reason: result.error });
        continue;
      }
      outcome.changed++;
      // Salvar sem mudar nada não grava, e o previsto continua previsto.
      if (result.entry !== entry) saveEntry(w, settle(result.entry));
      if (result.rest) saveEntry(w, { createdBy: actor.id, ...result.rest });
      if (result.dropRest) w.tx.delete(col(ENTRIES).doc(result.dropRest));
    }
    return outcome;
  });
}

export type FollowingChange =
  /** `until`: null = sem fim; ausente = como está. */
  { kind: "editar"; fields: EntryFields; until?: string | null } | { kind: "cancelar"; reason?: string };

/** Muda este lançamento e os próximos da mesma repetição, ou cancela esta parcela e as seguintes. */
export async function changeFollowing(officeId: string, id: string, change: FollowingChange, actor: PartnerActor, now: Date = new Date()): Promise<EntrySync> {
  if (change.kind === "editar" && change.fields.clientId && (await financeClient(officeId, change.fields.clientId)).status !== "ativo") throw new BusinessError("Este cliente está inativo. Reative em Meus clientes para repetir a conta.");
  return inFinance(officeId, actor, now, async (w) => {
    const found = (await findEntries(w, [id])).get(id);
    if (!found) throw new BusinessError(NOT_FOUND);
    const { entry, saved } = found;
    if (!entry.open) throw new BusinessError("Este lançamento já foi encerrado. Escolha um em aberto.");
    const apply = (e: FinanceEntry): FinanceEntry => {
      const result = changeEntry(e, change.kind === "cancelar" ? change : { kind: "editar", fields: change.fields }, contextOf(w));
      if ("error" in result) throw new BusinessError(result.error);
      return result.entry;
    };

    if (entry.installment && change.kind === "cancelar") {
      const { group, n } = entry.installment;
      const following = (await entriesWhere(w, ["installment.group", "==", group], ["open", "==", true])).filter((e) => e.installment!.n >= n);
      for (const e of following) saveEntry(w, apply(e));
      return { created: 0, updated: following.length, removed: 0 };
    }

    const at = splitEntryId(id);
    const rule = found.rule ?? (at && at.ruleId === entry.ruleId ? (await byIds<FinanceRule>(w, RULES, [at.ruleId])).get(at.ruleId) : undefined);
    if (!rule || !at) throw new BusinessError("Este lançamento não se repete.");
    const next = change.kind === "cancelar" ? endBefore(rule, at.key) : reviseRule(rule, at.key, change.fields, change.until, entry.touched ? undefined : entry.dueDate);
    if ("error" in next) throw new BusinessError(next.error);
    const begin = beginOf(at.key);
    const since = new Map([[rule.id, begin]]);
    const others = (await plannedEntries(w, [next], since)).filter((e) => e.id !== id);
    /** Os que já estavam gravados e mudam junto com a repetição. */
    const extra: FinanceEntry[] = [];
    if (change.kind === "editar") {
      // Volta a acompanhar a repetição, agora com os dados novos. O previsto só é gravado se levar algo que é só dele.
      const self = { ...apply(entry), touched: undefined };
      if (saved || self.note || self.document) extra.push(self);
    } else {
      // Os que alguém mudou, cobrou ou anotou não somem sozinhos: são cancelados, com registro.
      extra.push(...[...(saved ? [entry] : []), ...others.filter((e) => e.open && !isUntouched(e) && slotOf(e) >= begin)].map(apply));
    }
    const changed = new Map(extra.map((e) => [e.id, e]));
    const plan = await planFor(w, [next], await activeClients(w), [...others.filter((e) => !changed.has(e.id)), ...extra], since);
    saveRule(w, next);
    for (const e of extra) saveEntry(w, e);
    return writePlan(w, plan);
  });
}

// ---------------------------------------------------------------------------
// Honorários
// ---------------------------------------------------------------------------

export interface FeeSync extends EntrySync {
  clients: number;
  /** Contas em aberto que ficaram como estavam: alguém já as cobrou, mudou ou anotou. */
  kept: number;
}

/** Define, reajusta ou encerra os honorários de um ou de todos os clientes, a partir de um mês. */
export async function saveFees(officeId: string, from: string, changes: readonly FeeChange[], actor: PartnerActor, now: Date = new Date()): Promise<FeeSync> {
  if (!isFeeMonth(from, dateKey(now))) throw new BusinessError("Escolha a partir de que mês o honorário vale.");
  if (!changes.length) throw new BusinessError("Nenhum honorário mudou.");
  if (changes.length > MAX_FEE_CHANGES || new Set(changes.map((c) => c.clientId)).size !== changes.length) throw new BusinessError("Há clientes repetidos ou demais. Recarregue a página.");
  const problem = changes.map(feeProblem).find(Boolean);
  if (problem) throw new BusinessError(problem);
  const result = await inFinance(officeId, actor, now, async (w) => {
    const clients = await activeClients(w);
    if (changes.some((c) => !clients.has(c.clientId))) throw new BusinessError("Há um cliente que não está mais ativo. Recarregue a página.");
    const current = new Map((await txList<FinanceRule>(w.tx, RULES, own(w, ["fee", "==", true]))).map((r) => [r.id, r]));
    const rules = changes.flatMap((c): FinanceRule[] => {
      const before = current.get(feeRuleId(c.clientId));
      const next = applyFee(before, c, from, { officeId, feeDay: w.settings.feeDay });
      return !next || (before && sameFee(next, before)) ? [] : [{ organizationId: ORG_ID, createdAt: w.at, updatedAt: w.at, ...before, ...next }];
    });
    if (!rules.length) return { clients: 0, created: 0, updated: 0, removed: 0, kept: 0 };
    const since = new Map(rules.map((r) => [r.id, `${from}-01`]));
    const plan = await planFor(w, rules, clients, await plannedEntries(w, rules, since), since);
    for (const r of rules) saveRule(w, r);
    return { clients: rules.length, ...writePlan(w, plan), kept: plan.kept };
  });
  if (result.clients) await audit(officeId, actor, `Escritório definiu honorários de ${result.clients} cliente(s)`, { action: "honorarios", ...result });
  return result;
}

// ---------------------------------------------------------------------------
// Ajustes
// ---------------------------------------------------------------------------

export type FinancePreferences = Pick<FinanceSettings, "feeCompetence" | "feeDay" | "inApp">;

export async function saveFinancePreferences(officeId: string, input: FinancePreferences, actor: PartnerActor, now: Date = new Date()): Promise<void> {
  const { feeCompetence, feeDay, inApp } = input;
  if (!FEE_COMPETENCES.includes(feeCompetence) || !Number.isInteger(feeDay) || feeDay < 1 || feeDay > 31) throw new BusinessError("O dia do vencimento vai de 1 a 31.");
  const changed = await inFinance(officeId, actor, now, async (w) => {
    const before = w.settings;
    if (before.feeCompetence === feeCompetence && before.feeDay === feeDay && before.inApp === inApp) return false;
    w.settings = { ...before, feeCompetence, feeDay, inApp };
    if (before.feeCompetence === feeCompetence) return true;
    // O mês a que o honorário se refere muda no que está em aberto; o pago fica com o texto que tinha.
    const fees = await txList<FinanceRule>(w.tx, RULES, own(w, ["fee", "==", true]));
    if (fees.length) writePlan(w, await planFor(w, fees, await activeClients(w), await plannedEntries(w, fees)));
    return true;
  });
  if (changed) await audit(officeId, actor, "Escritório mudou os ajustes do financeiro", { action: "ajustes" });
}

/** O saldo informado passa a valer agora: o que já foi lançado hoje em diante está dentro dele. */
export async function setBalance(officeId: string, balance: number, actor: PartnerActor, now: Date = new Date()): Promise<void> {
  if (!Number.isFinite(balance) || Math.abs(balance) > MAX_AMOUNT) throw new BusinessError("Informe o saldo.");
  await inFinance(officeId, actor, now, async (w) => {
    const moved = (kind: EntryKind) => w.tx.sum(orgQuery(ENTRIES, own(w, ["kind", "==", kind])).where("paidOn", ">=", w.today), "paidAmount");
    w.settings = { ...w.settings, opening: { date: w.today, amount: sumAmounts([balance, -(await moved("receber")), await moved("pagar")]), informed: true } };
  });
  await audit(officeId, actor, "Escritório acertou o saldo do caixa", { action: "saldo" });
}

/** Chave Pix que recebe os pagamentos; null = retirar. Quem responde pelo escritório é avisado: é para onde o dinheiro vai. */
export async function savePix(officeId: string, input: PixInput | null, actor: PartnerActor, now: Date = new Date()): Promise<void> {
  const problem = input && pixProblem(input);
  if (problem) throw new BusinessError(problem);
  const clean = input && { kind: input.kind, key: normalizePixKey(input.kind, input.key)!, name: pixName(input.name), city: pixCity(input.city) };
  const keyChanged = await inFinance(officeId, actor, now, async (w) => {
    const before = w.settings.pix;
    if (clean ? before && before.key === clean.key && before.kind === clean.kind && before.name === clean.name && before.city === clean.city : !before) return null;
    w.settings = { ...w.settings, pix: clean ? { ...clean, updatedAt: w.at, updatedByName: actor.name } : undefined };
    return before?.key !== clean?.key;
  });
  if (keyChanged === null) return;
  const what = clean ? "mudou a chave Pix que recebe os pagamentos dos clientes" : "retirou a chave Pix que recebia os pagamentos dos clientes";
  await audit(officeId, actor, `Escritório ${what}`, { action: "pix", removed: !clean });
  if (!keyChanged) return;
  const body = `${actor.name} ${what}. Se isso não foi combinado, confira agora em Financeiro, Ajustes.`;
  await noticeOffice({ officeId, kind: "pix_alterado", title: "A chave Pix do escritório mudou", body, href: "/portal-contador/financeiro/ajustes", eventKey: `pix_${officeId}_${now.getTime()}`, email: { subject: "A chave Pix do escritório mudou", text: body, people: true } });
}

// ---------------------------------------------------------------------------
// Varredura diária
// ---------------------------------------------------------------------------

export interface FinanceSweepResult extends EntrySync, OfficeRun {
  notices: number;
}

/** Gera os lançamentos do período e avisa quem cuida do financeiro, escritório por escritório. */
export async function sweepOfficeFinance(now: Date = new Date(), options: { deadline?: number; officeIds?: readonly string[] } = {}): Promise<FinanceSweepResult> {
  const offices = (await list<PartnerOffice>(COLLECTIONS.partnerOffices, { where: [["status", "==", "ativo"]] })).filter((o) => financeOn(o) && (!options.officeIds || options.officeIds.includes(o.id)));
  const total = { notices: 0, created: 0, updated: 0, removed: 0 };
  const run = await eachOffice("financeiro", offices, now, options.deadline, async (office) => {
    const r = await syncOfficeFinance(office.id, now);
    if (!r) return false;
    const notices = await noticeDay(office, now);
    // Somar só depois de esperar: outros escritórios somam ao mesmo tempo.
    total.created += r.created;
    total.updated += r.updated;
    total.removed += r.removed;
    total.notices += notices;
  });
  return { ...run, ...total };
}

/** Aviso do dia no sino, um por pessoa, sempre com a situação de hoje. Fim de semana e feriado: silêncio. */
async function noticeDay(office: PartnerOffice, now: Date): Promise<number> {
  const today = dateKey(now);
  if (!isBusinessDay(today)) return 0;
  const [recipients, open] = await Promise.all([noticeRecipients(office, "financeiro_do_dia"), list<FinanceEntry>(ENTRIES, { where: [["officeId", "==", office.id], ["open", "==", true]] })]);
  const bills = open.filter((e) => e.kind === "pagar");
  const [due, late] = [bills.filter((e) => inEntrySituation(e, "hoje", today)).length, bills.filter((e) => inEntrySituation(e, "vencido", today)).length];
  const [owing, told] = [owedByClient(open, today).size, open.filter(isTold).length];
  const parts = [
    due && `${due} ${due === 1 ? "conta vence" : "contas vencem"} hoje`,
    late && `${late} ${late === 1 ? "conta atrasada" : "contas atrasadas"}`,
    told && `${told} ${told === 1 ? "pagamento a conferir" : "pagamentos a conferir"}`,
    owing && `${owing} ${owing === 1 ? "cliente em atraso" : "clientes em atraso"}`,
  ].filter(Boolean);
  const title = `Financeiro: ${parts.join(", ")}`;
  // O que pede ação primeiro: o cliente disse que pagou, a conta do dia, o que passou do prazo.
  const href = `/portal-contador/financeiro${told ? "?situacao=avisado" : due ? "?situacao=hoje" : "?situacao=vencido"}`;
  const eventKey = `financeiro_${office.id}`;
  let created = 0;
  for (const m of recipients) {
    const id = noticeId(eventKey, m.partnerUserId);
    const current = await getById<PartnerNotice>(COLLECTIONS.partnerNotices, id);
    if (!parts.length) {
      if (current) await remove(COLLECTIONS.partnerNotices, id);
      continue;
    }
    if (current?.title === title && dateKey(new Date(current.createdAt)) === today) continue;
    const at = now.toISOString();
    await create<PartnerNotice & BaseEntity>(COLLECTIONS.partnerNotices, { officeId: office.id, partnerUserId: m.partnerUserId, kind: "financeiro_do_dia", title, href, eventKey, createdAt: at, updatedAt: at }, id);
    created++;
  }
  return created;
}
