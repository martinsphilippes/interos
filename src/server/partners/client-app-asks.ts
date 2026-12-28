import "server-only";
/**
 * Portal do Contador — AppInter (seção 8.5): documentos pedidos aos clientes, avulsos ou que se repetem. O escritório vem
 * da sessão do parceiro (quem chama confere a permissão), da sessão do app (a resposta do cliente) ou da varredura diária.
 *
 * Concorrência: gerar pedidos trava o documento do escritório (uma geração por vez) e os pedidos da janela. O cliente que
 * está respondendo termina antes, e o plano enxerga a resposta: nada respondido é sobrescrito, e rodar de novo não duplica.
 */
import { COLLECTIONS } from "@/domain/types";
import { monthOf } from "@/domain/partners/bank-calendar";
import type { AppPerson } from "@/domain/partners/client-app";
import {
  ASK_STARTERS,
  MAX_ASK_RULES,
  MAX_NEW_ASKS,
  askProblem,
  askRuleProblem,
  askWindow,
  changeAsk,
  isUntouchedAsk,
  planAsks,
  ruleFromStarter,
  type AppAsk,
  type AskChange,
  type AskInput,
  type AskPlan,
  type AskRule,
  type AskRuleInput,
} from "@/domain/partners/client-app-asks";
import type { OfficeClient } from "@/domain/partners/office-clients";
import { DRIVE_MAX_SELECTION, hiddenFolders, isDriveCompetence, reservedFolders, type OfficeDrive } from "@/domain/partners/office-drive";
import { effectiveSubmodules } from "@/domain/partners/submodules";
import type { PartnerOffice } from "@/domain/partners/types";
import { dateKey } from "@/lib/format";
import { BusinessError } from "../auth/error-classes";
import { ORG_ID, batchSet, col, getById, getManyByIds, list, newId, orgQuery, stripUndefined, txGetOwn, txList, type WhereClause } from "../db";
import { docdb, type Transaction } from "../docdb";
import { auditApp } from "./client-app";
import { assertFolder, emptyDrive, type DriveAccess } from "./drive";
import { eachOffice, type OfficeRun } from "./each-office";
import type { PartnerActor } from "./service";

const askRef = (id: string) => col(COLLECTIONS.partnerAppAsks).doc(id);
const ruleRef = (id: string) => col(COLLECTIONS.partnerAppAskRules).doc(id);
const entityOf = <T>(snap: { id: string; data(): unknown }): T => ({ ...(snap.data() as object), id: snap.id }) as T;
export const appModuleOn = (office: PartnerOffice): boolean => office.status === "ativo" && effectiveSubmodules(office.submodules).has("app-cliente");
const driveOf = async (officeId: string): Promise<OfficeDrive> => (await getById<OfficeDrive>(COLLECTIONS.partnerDrives, officeId)) ?? emptyDrive(officeId);
const NOT_FOUND = "Pedido não encontrado. Recarregue a página.";

export interface AskSync {
  created: number;
  updated: number;
  removed: number;
}
const NOTHING: AskSync = { created: 0, updated: 0, removed: 0 };

// ---------------------------------------------------------------------------
// Geração dos que se repetem
// ---------------------------------------------------------------------------

interface AskState {
  office: PartnerOffice;
  rules: AskRule[];
  clients: OfficeClient[];
  people: AppPerson[];
  reserved: ReadonlySet<string>;
}

/** Trava o escritório (primeira leitura da transação) e lê o que o planejador usa. */
async function lockState(tx: Transaction, officeId: string): Promise<AskState> {
  const snap = await txGetOwn(tx, col(COLLECTIONS.partnerOffices).doc(officeId));
  if (!snap) throw new BusinessError("Escritório parceiro não encontrado.");
  const own: WhereClause[] = [["officeId", "==", officeId]];
  const rules = await txList<AskRule>(tx, COLLECTIONS.partnerAppAskRules, own);
  const clients = await txList<OfficeClient>(tx, COLLECTIONS.partnerOfficeClients, [...own, ["status", "==", "ativo"]]);
  const people = await txList<AppPerson>(tx, COLLECTIONS.partnerAppPeople, [...own, ["status", "==", "ativo"]]);
  const [drive] = await txList<OfficeDrive>(tx, COLLECTIONS.partnerDrives, own);
  return { office: entityOf<PartnerOffice>(snap), rules, clients, people, reserved: reservedFolders(drive?.folders ?? []) };
}

async function planFor(tx: Transaction, state: AskState, rules: AskRule[], now: Date, where: WhereClause[] = []): Promise<AskPlan> {
  const today = dateKey(now);
  const own: WhereClause[] = [["officeId", "==", state.office.id], ...where];
  const snap = await tx.get(orgQuery(COLLECTIONS.partnerAppAsks, [...own, ["month", "in", askWindow(today)]]));
  const asks = snap.docs.map((d) => entityOf<AppAsk>(d)).filter((a) => a.ruleId);
  const plan = planAsks({ today, at: now.toISOString(), officeId: state.office.id, rules, clients: state.clients, people: state.people, reserved: state.reserved, asks });
  if (!plan.create.length) return plan;
  // O pedido cujo prazo alguém levou para fora da janela não veio na leitura acima, mas existe: não nasce outro por cima.
  const competences = [...new Set(plan.create.map((a) => a.competence))];
  const known = new Set((await txList<AppAsk>(tx, COLLECTIONS.partnerAppAsks, [...own, ["competence", "in", competences]])).map((a) => a.id));
  return { ...plan, create: plan.create.filter((a) => !known.has(a.id)) };
}

function writePlan(tx: Transaction, plan: AskPlan, now: Date): AskSync {
  const at = now.toISOString();
  for (const { id, ...data } of plan.create) tx.set(askRef(id), stripUndefined({ ...data, organizationId: ORG_ID, createdAt: at, updatedAt: at }));
  for (const { id, ...data } of plan.update) tx.set(askRef(id), stripUndefined({ ...data, updatedAt: at }));
  for (const id of plan.remove) tx.delete(askRef(id));
  return { created: plan.create.length, updated: plan.update.length, removed: plan.remove.length };
}

/** Pedidos por transação: o escritório grande recebe os dele em lotes. */
const SYNC_BATCH = 5_000;
const MAX_SYNC_BATCHES = 10;

/** Põe os pedidos em dia com as regras, os clientes e quem tem acesso. Escritório suspenso ou sem o módulo: nada. */
export async function syncOfficeAsks(officeId: string, now: Date = new Date()): Promise<AskSync> {
  const total: AskSync = { ...NOTHING };
  for (let batch = 0; batch < MAX_SYNC_BATCHES; batch++) {
    const step = await docdb.runTransaction(async (tx) => {
      const state = await lockState(tx, officeId);
      if (!appModuleOn(state.office)) return { ...NOTHING, more: false };
      const plan = await planFor(tx, state, state.rules, now);
      const create = plan.create.slice(0, SYNC_BATCH);
      return { ...writePlan(tx, { ...plan, create }, now), more: create.length < plan.create.length };
    });
    total.created += step.created;
    total.updated += step.updated;
    total.removed += step.removed;
    if (!step.more) break;
  }
  return total;
}

export type AskSweepResult = AskSync & OfficeRun;

/** Cria os pedidos do mês, escritório por escritório. */
export async function sweepAppAsks(now: Date = new Date(), options: { deadline?: number; officeIds?: readonly string[] } = {}): Promise<AskSweepResult> {
  const offices = (await list<PartnerOffice>(COLLECTIONS.partnerOffices, { where: [["status", "==", "ativo"]] })).filter((o) => appModuleOn(o) && (!options.officeIds || options.officeIds.includes(o.id)));
  const total: AskSync = { ...NOTHING };
  const run = await eachOffice("appinter", offices, now, options.deadline, async (office) => {
    const r = await syncOfficeAsks(office.id, now);
    total.created += r.created;
    total.updated += r.updated;
    total.removed += r.removed;
    return r.created + r.updated + r.removed > 0;
  });
  return { ...run, ...total };
}

// ---------------------------------------------------------------------------
// Regras
// ---------------------------------------------------------------------------

function ownRule(state: AskState, id: string): AskRule {
  const rule = state.rules.find((r) => r.id === id);
  if (!rule) throw new BusinessError("Pedido mensal não encontrado. Recarregue a página.");
  return rule;
}

/** Só os campos da tela, conferidos. */
function checkedRule(input: AskRuleInput, state: AskState, drive: OfficeDrive, access: DriveAccess): AskRuleInput {
  const problem = askRuleProblem(input);
  if (problem) throw new BusinessError(problem);
  assertFolder(drive, input.folder, access);
  const known = new Set(state.clients.map((c) => c.id));
  const { mode, regimes, tags } = input.audience;
  // O cliente que foi inativado depois de escolhido sai da lista sem travar quem só quer mudar o prazo.
  const clientIds = [...new Set(input.audience.clientIds)].filter((id) => known.has(id));
  if (mode === "clientes" && !clientIds.length) throw new BusinessError("Escolha ao menos um cliente.");
  return {
    title: input.title.trim(),
    note: input.note?.trim() || undefined,
    folder: input.folder,
    recurrence: input.recurrence,
    due: input.due,
    audience: { mode, regimes: mode === "filtro" ? regimes : [], tags: mode === "filtro" ? tags : [], clientIds: mode === "clientes" ? clientIds : [] },
  };
}

/** Grava as regras e os pedidos delas juntos: ou vale tudo, ou nada. */
async function saveRules(tx: Transaction, state: AskState, rules: AskRule[], actor: PartnerActor, now: Date): Promise<AskSync> {
  const plan = await planFor(tx, state, rules, now, rules.length === 1 ? [["ruleId", "==", rules[0].id]] : []);
  // As outras regras não entraram neste plano: só sai pedido das que estão sendo gravadas.
  const mine = new Set(rules.map((r) => r.id));
  plan.remove = plan.remove.filter((id) => mine.has(id.split("__")[0]));
  if (plan.create.length > SYNC_BATCH) throw new BusinessError(`Isso criaria ${plan.create.length.toLocaleString("pt-BR")} pedidos de uma vez. Escolha menos clientes ou fale com a Intercert.`);
  for (const { id, ...data } of rules) tx.set(ruleRef(id), stripUndefined({ ...data, updatedAt: now.toISOString(), updatedBy: actor.id }));
  return writePlan(tx, plan, now);
}

const newRule = (officeId: string, input: AskRuleInput & { starterKey?: string }, actor: PartnerActor, now: Date): AskRule => ({
  ...input,
  id: newId(COLLECTIONS.partnerAppAskRules),
  organizationId: ORG_ID,
  officeId,
  active: true,
  createdAt: now.toISOString(),
  updatedAt: now.toISOString(),
  createdBy: actor.id,
});

function assertRoom(state: AskState, adding: number) {
  if (state.rules.length + adding > MAX_ASK_RULES) throw new BusinessError(`O escritório pode ter até ${MAX_ASK_RULES} pedidos que se repetem. Exclua os que não usa.`);
}

/** Cria ou altera um pedido que se repete e já põe os do mês em dia. */
export async function saveAskRule(officeId: string, id: string | undefined, input: AskRuleInput, actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<AskSync & { id: string }> {
  const drive = await driveOf(officeId);
  const result = await docdb.runTransaction(async (tx) => {
    const state = await lockState(tx, officeId);
    const data = checkedRule(input, state, drive, access);
    if (!id) assertRoom(state, 1);
    const rule = id ? { ...visibleRule(state, id, drive, access), ...data } : newRule(officeId, data, actor, now);
    return { ...(await saveRules(tx, state, [rule], actor, now)), id: rule.id };
  });
  await auditApp(officeId, actor, id ? "Escritório alterou um pedido que se repete" : "Escritório criou um pedido que se repete", { action: id ? "regra_editar" : "regra_criar", created: result.created });
  return result;
}

/** A regra de pasta reservada não existe para quem não é responsável. */
function visibleRule(state: AskState, id: string, drive: OfficeDrive, access: DriveAccess): AskRule {
  const rule = ownRule(state, id);
  if (hiddenFolders(drive.folders, access.restricted).includes(rule.folder)) throw new BusinessError("Pedido mensal não encontrado. Recarregue a página.");
  return rule;
}

/** Pausar retira os pedidos que ainda não venceram e ninguém respondeu; reativar os cria de novo. */
export async function setAskRuleActive(officeId: string, id: string, active: boolean, actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<AskSync> {
  const drive = await driveOf(officeId);
  const result = await docdb.runTransaction(async (tx) => {
    const state = await lockState(tx, officeId);
    return saveRules(tx, state, [{ ...visibleRule(state, id, drive, access), active }], actor, now);
  });
  await auditApp(officeId, actor, active ? "Escritório reativou um pedido que se repete" : "Escritório pausou um pedido que se repete", { action: active ? "regra_reativar" : "regra_pausar", ...result });
  return result;
}

/** Exclui a regra e os pedidos dela que ninguém respondeu (mesmo vencidos); o que o cliente mandou continua. */
export async function removeAskRule(officeId: string, id: string, actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<AskSync> {
  const drive = await driveOf(officeId);
  const result = await docdb.runTransaction(async (tx) => {
    visibleRule(await lockState(tx, officeId), id, drive, access);
    const open = await tx.get(orgQuery(COLLECTIONS.partnerAppAsks, [["officeId", "==", officeId], ["ruleId", "==", id], ["status", "==", "aberto"]]));
    const doomed = open.docs.map((d) => entityOf<AppAsk>(d)).filter(isUntouchedAsk);
    tx.delete(ruleRef(id));
    return writePlan(tx, { create: [], update: [], remove: doomed.map((a) => a.id) }, now);
  });
  await auditApp(officeId, actor, "Escritório excluiu um pedido que se repete", { action: "regra_excluir", ...result });
  return result;
}

/** Adiciona os pedidos prontos (os que o escritório já tem são ignorados). */
export async function addStarterAsks(officeId: string, keys: readonly string[], actor: PartnerActor, now: Date = new Date()): Promise<AskSync & { rules: number }> {
  const drive = await driveOf(officeId);
  const result = await docdb.runTransaction(async (tx) => {
    const state = await lockState(tx, officeId);
    const have = new Set(state.rules.map((r) => r.starterKey));
    const chosen = ASK_STARTERS.filter((s) => keys.includes(s.key) && !have.has(s.key));
    if (!chosen.length) throw new BusinessError("Escolha ao menos um pedido que o escritório ainda não tem.");
    assertRoom(state, chosen.length);
    const rules = chosen.map((s) => newRule(officeId, { ...checkedRule(ruleFromStarter(s), state, drive, { restricted: true }), starterKey: s.key }, actor, now));
    return { ...(await saveRules(tx, state, rules, actor, now)), rules: rules.length };
  });
  await auditApp(officeId, actor, `Escritório adicionou ${result.rules} pedido(s) que se repete(m)`, { action: "regras_prontas", ...result });
  return result;
}

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

/** Pede agora, a um ou vários clientes. */
export async function createAsks(officeId: string, input: AskInput & { clientIds: readonly string[] }, actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<AppAsk[]> {
  const problem = askProblem(input, dateKey(now));
  if (problem) throw new BusinessError(problem);
  if (input.competence !== null && !isDriveCompetence(input.competence)) throw new BusinessError("Mês inválido.");
  const clientIds = [...new Set(input.clientIds)];
  if (!clientIds.length) throw new BusinessError("Escolha ao menos um cliente.");
  if (clientIds.length > MAX_NEW_ASKS) throw new BusinessError(`Peça a até ${MAX_NEW_ASKS} clientes por vez.`);
  const [clients, drive] = await Promise.all([getManyByIds<OfficeClient>(COLLECTIONS.partnerOfficeClients, clientIds), driveOf(officeId)]);
  assertFolder(drive, input.folder, access);
  if (clientIds.some((id) => clients.get(id)?.officeId !== officeId || clients.get(id)?.status !== "ativo")) throw new BusinessError("Um dos clientes não está mais ativo. Recarregue a página.");
  const at = now.toISOString();
  const asks = clientIds.map((clientId): AppAsk => ({
    id: newId(COLLECTIONS.partnerAppAsks),
    organizationId: ORG_ID,
    officeId,
    clientId,
    title: input.title.trim(),
    note: input.note?.trim() || undefined,
    folder: input.folder,
    competence: input.competence,
    dueDate: input.dueDate,
    month: monthOf(input.dueDate),
    status: "aberto",
    fileIds: [],
    log: [{ at, byName: actor.name, text: "Fez o pedido" }],
    createdAt: at,
    updatedAt: at,
    createdBy: actor.id,
  }));
  await batchSet(asks.map(({ id, ...data }) => ({ collection: COLLECTIONS.partnerAppAsks, id, data })));
  await auditApp(officeId, actor, `Escritório fez ${asks.length} pedido(s) de documento`, { action: "pedir", count: asks.length });
  return asks;
}

export interface AskOutcome {
  changed: AppAsk[];
  refused: { title: string; reason: string }[];
}

/** A mesma mudança em um ou vários pedidos. Um só: a recusa vira erro. Vários: muda os que podem e diz quais não. */
export async function changeAsks(officeId: string, ids: readonly string[], change: AskChange, actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<AskOutcome> {
  const unique = [...new Set(ids)];
  if (!unique.length) throw new BusinessError("Escolha ao menos um pedido.");
  if (unique.length > DRIVE_MAX_SELECTION) throw new BusinessError(`Escolha no máximo ${DRIVE_MAX_SELECTION} pedidos por vez.`);
  const hidden = hiddenFolders((await driveOf(officeId)).folders, access.restricted);
  const ctx = { at: now.toISOString(), today: dateKey(now), byName: actor.name };
  return docdb.runTransaction(async (tx) => {
    const outcome: AskOutcome = { changed: [], refused: [] };
    for (const snap of await tx.getAll(...unique.map(askRef))) {
      const own = snap.exists && snap.get("organizationId") === ORG_ID && snap.get("officeId") === officeId && !hidden.includes(String(snap.get("folder")));
      const ask = own ? entityOf<AppAsk>(snap) : null;
      const r = ask ? changeAsk(ask, change, ctx) : { error: NOT_FOUND };
      if ("error" in r) {
        if (unique.length === 1) throw new BusinessError(r.error);
        outcome.refused.push({ title: ask?.title ?? "Pedido", reason: r.error });
      } else if (r.ask !== ask) outcome.changed.push(r.ask);
    }
    for (const { id, ...data } of outcome.changed) tx.set(askRef(id), stripUndefined({ ...data, updatedAt: ctx.at }));
    return outcome;
  });
}

/** Exclui pedidos que ninguém respondeu. O que veio de regra é dispensado, não excluído: excluído, voltaria no dia seguinte. */
export async function removeAsks(officeId: string, ids: readonly string[], actor: PartnerActor, access: DriveAccess): Promise<number> {
  const hidden = hiddenFolders((await driveOf(officeId)).folders, access.restricted);
  const removed = await docdb.runTransaction(async (tx) => {
    const snaps = await tx.getAll(...[...new Set(ids)].slice(0, DRIVE_MAX_SELECTION).map(askRef));
    const own = snaps.filter((s) => s.exists && s.get("officeId") === officeId && !hidden.includes(String(s.get("folder")))).map((s) => entityOf<AppAsk>(s));
    if (!own.length) throw new BusinessError(NOT_FOUND);
    if (own.some((a) => a.ruleId)) throw new BusinessError("Este pedido se repete. Dispense o deste mês ou mude o pedido em “Que se repetem”.");
    if (own.some((a) => a.fileIds.length || a.answer)) throw new BusinessError("O cliente já respondeu este pedido.");
    for (const a of own) tx.delete(askRef(a.id));
    return own.length;
  });
  await auditApp(officeId, actor, `Escritório excluiu ${removed} pedido(s) de documento`, { action: "pedido_excluir", count: removed });
  return removed;
}

// ---------------------------------------------------------------------------
// Resposta do cliente
// ---------------------------------------------------------------------------

/** Aplica a resposta do cliente ao pedido. Quem chama já conferiu que a pessoa vê este pedido. */
export async function answerAsk(officeId: string, id: string, change: Extract<AskChange, { kind: "receber" | "escrever" | "nao_tenho" }>, actor: PartnerActor, now: Date = new Date()): Promise<AppAsk> {
  return docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, askRef(id));
    const ask = snap ? entityOf<AppAsk>(snap) : null;
    if (ask?.officeId !== officeId) throw new BusinessError("Este pedido não existe mais.");
    const r = changeAsk(ask, change, { at: now.toISOString(), today: dateKey(now), byName: actor.name });
    if ("error" in r) throw new BusinessError(r.error);
    if (r.ask !== ask) {
      const { id: askId, ...data } = r.ask;
      tx.set(askRef(askId), stripUndefined({ ...data, updatedAt: now.toISOString() }));
    }
    return r.ask;
  });
}
