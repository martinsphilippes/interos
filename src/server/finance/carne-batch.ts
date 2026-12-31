import "server-only";
/**
 * Tela «Carnês» (docs/arquitetura.md, «Carnê»): gera o carnê de vários contratos de uma vez e lista os que existem.
 *
 * A fila é um item por contrato, guardada na configuração `carnes_em_lote`. O carnê é numerado ao entrar nela: rodada
 * que morre no meio recomeça pelo que falta, sem segunda marca nem segundo boleto (a reserva de `emitBillingAtBank`
 * continua valendo). Roda depois da resposta da tela e no agendador de 5 minutos, uma rodada por vez.
 */
import { randomUUID } from "node:crypto";
import { EMISSION_IN_PROGRESS } from "@/domain/billing-emission";
import { hasPrintableBoleto } from "@/domain/boleto-print";
import { carnesOf, type CarneView } from "@/domain/carne";
import { isBillingBeforeSignature } from "@/domain/contract-billing-early";
import { COLLECTIONS, type Billing, type Client, type Contract, type CurrentUser, type Settings, type UserRef } from "@/domain/types";
import { displayClientName, dateKey, formatCompetence, plural } from "@/lib/format";
import { inPool } from "@/lib/pool";
import { BusinessError } from "@/server/auth/error-classes";
import { resolveDataScope } from "@/server/auth/scope";
import { col, createIfAbsent, getById, getManyByIds, list, nowIso, orgQuery, txGetOwn } from "@/server/db";
import { docdb } from "@/server/docdb";
import { billingProviderConnected } from "@/server/integrations/billing-provider";
import { notify } from "@/server/notifications";
import { getDepartmentManager } from "@/server/workflow/service";
import { assertContractsAccess, visibleContractIds } from "./access";
import { emitBillingAtBank, providerBlocker } from "./bank-emission";
import { CARNE_NEEDS_CHECK, carneStart, ofCarne, prepareCarne, previewCarne } from "./carne";

const BILLING = COLLECTIONS.billing;
const PAGE = "/financeiro/carnes";
const QUEUE_SETTING = "carnes_em_lote";
const QUEUE_DOC = `setting_${QUEUE_SETTING}`;
/** Contratos ao mesmo tempo (as folhas de um contrato saem uma depois da outra), como na varredura de boletos. */
const CONCURRENCY = 3;
const PREVIEW_CONCURRENCY = 5;
/** Contratos na fila ao mesmo tempo, somando os pedidos de todo mundo. */
const MAX_PENDING = 200;
/** Recusas seguidas, de contratos diferentes: o problema é da conta, não do cliente. */
const MAX_REFUSALS_IN_A_ROW = 5;
/** Cada dúvida pede uma conferência no Net Empresa: na segunda da rodada, para. */
const MAX_DOUBTS = 2;
/** Folga da reserva da rodada para o último boleto começado terminar. */
const LEASE_SLACK_MS = 90_000;

const NOT_CONNECTED = "Nenhum banco conectado para emitir boletos";
const readiness = async (now: Date) => (billingProviderConnected() ? await providerBlocker(now) : NOT_CONNECTED);
const clientName = (c: Pick<Client, "tradeName" | "legalName"> | undefined) => displayClientName(c?.tradeName || c?.legalName || "Cliente");
const isOpen = (b: Pick<Billing, "status">) => b.status === "aberta" || b.status === "vencida";

// ---------------------------------------------------------------------------
// Fila
// ---------------------------------------------------------------------------

interface CarneJob {
  carneId: string;
  contractId: string;
  months: number;
  start?: number;
  by: string;
  byName: string;
  /** As folhas já foram marcadas: sem elas, alguém desfez o carnê. */
  prepared?: boolean;
}

interface CarneFailure {
  contractId: string;
  reason: string;
  at: string;
}

interface QueueState {
  pending?: CarneJob[];
  /** Carnês que não chegaram a ser montados, até alguém dispensar ou gerar de novo. */
  failed?: CarneFailure[];
  /** Parada por alguém ou, com `error`, por um problema que vale para todos. */
  paused?: { reason: string; at: string; byName?: string; error?: boolean } | null;
  lease?: { id: string; until: string } | null;
  /** Desde que a fila começou: vira o aviso do fim. */
  progress?: { ready: number; problems: number; by: string[] };
}

const queueState = async (): Promise<QueueState> => ((await getById<Settings>(COLLECTIONS.settings, QUEUE_DOC))?.value ?? {}) as QueueState;

/** Muda a fila com ela travada; undefined não grava. Devolve se gravou. */
async function changeQueue(decide: (state: QueueState) => QueueState | undefined): Promise<boolean> {
  await createIfAbsent<Settings>(COLLECTIONS.settings, QUEUE_DOC, { key: QUEUE_SETTING, value: {}, description: "Fila de emissão dos carnês (tela «Carnês»)." });
  const ref = col(COLLECTIONS.settings).doc(QUEUE_DOC);
  return docdb.runTransaction(async (tx) => {
    const next = decide(((await txGetOwn(tx, ref))?.get("value") ?? {}) as QueueState);
    if (!next) return false;
    tx.update(ref, { value: next, updatedAt: nowIso() });
    return true;
  });
}

const leaseAlive = (state: QueueState, nowMs: number) => Boolean(state.lease && Date.parse(state.lease.until) > nowMs);

export async function pauseCarneQueue(actor: UserRef): Promise<void> {
  await changeQueue((s) => (s.paused ? undefined : { ...s, paused: { reason: "Parado", at: nowIso(), byName: actor.name } }));
}

export async function resumeCarneQueue(): Promise<void> {
  await changeQueue((s) => (s.paused ? { ...s, paused: null } : undefined));
}

/** «Cancelar o que falta»: esvazia a fila. O que já tem folha marcada fica na lista, com os boletos que faltam. */
export async function clearCarneQueue(): Promise<void> {
  await changeQueue((s) => ({ ...s, pending: [], failed: [], paused: null, progress: undefined }));
}

// ---------------------------------------------------------------------------
// Prévia e pedido
// ---------------------------------------------------------------------------

async function contractsFor(user: CurrentUser, ids: string[]): Promise<Contract[]> {
  const found = await getManyByIds<Contract>(COLLECTIONS.contracts, ids);
  const contracts = ids.flatMap((id) => found.get(id) ?? []);
  if (contracts.length !== ids.length) throw new BusinessError("Um dos contratos não existe mais: recarregue a tela");
  await assertContractsAccess(user, contracts, "financeiro.cobrancas");
  return contracts;
}

const liveCarne = (billings: Billing[]): CarneView | undefined => carnesOf(billings).find((c) => c.open.length > 0);
const ALREADY_HAS = "Já tem carnê com folhas a pagar: para trocar, use a página do contrato";
const IN_QUEUE = "Já está na fila de emissão";

export interface CarneBatchItem {
  contractId: string;
  client: string;
  number: string;
  /** Impede este contrato, sem segurar os outros. */
  problem?: string;
  start: number;
  sheets: number;
  toEmit: number;
  total: number;
  firstDue?: string;
  lastDue?: string;
  warnings: string[];
}

export interface CarneBatchPreview {
  items: CarneBatchItem[];
  notReady?: string;
}

/** O que sai para cada contrato marcado. Não grava nem chama o banco. */
export async function previewCarneBatch(user: CurrentUser, input: { contractIds: string[]; months: number; month?: string }, now: Date = new Date()): Promise<CarneBatchPreview> {
  const contracts = await contractsFor(user, input.contractIds);
  const [clients, state, notReady] = await Promise.all([getManyByIds<Client>(COLLECTIONS.clients, contracts.map((c) => c.clientId)), queueState(), readiness(now)]);
  const queued = new Set(state.pending?.map((j) => j.contractId));
  const items = new Map<string, CarneBatchItem>();
  await inPool(contracts, PREVIEW_CONCURRENCY, async (contract) => {
    const base = { contractId: contract.id, client: clientName(clients.get(contract.clientId)), number: contract.number, start: 1, sheets: 0, toEmit: 0, total: 0, warnings: [] };
    try {
      if (queued.has(contract.id)) throw new BusinessError(IN_QUEUE);
      const billings = await list<Billing>(BILLING, { where: [["contractId", "==", contract.id]] });
      if (liveCarne(billings)) throw new BusinessError(ALREADY_HAS);
      const start = carneStart(billings, dateKey(now), input.month);
      const preview = await previewCarne({ contractId: contract.id, months: input.months, start }, now);
      const first = preview.sheets[0];
      const blocked = preview.sheets.find((s) => s.problem);
      const problem = blocked
        ? `${blocked.label}: ${blocked.problem}`
        : preview.sheets.some((s) => s.needsCheck)
          ? CARNE_NEEDS_CHECK
          : input.month && dateKey(first.dueDate).slice(0, 7) < input.month
            ? `As mensalidades deste contrato ainda não chegam a ${formatCompetence(input.month)}: comece antes`
            : undefined;
      items.set(contract.id, {
        ...base,
        start,
        sheets: preview.sheets.length,
        toEmit: preview.sheets.filter((s) => !s.ready).length,
        total: preview.sheets.reduce((sum, s) => sum + s.amount, 0),
        firstDue: first.dueDate,
        lastDue: preview.sheets[preview.sheets.length - 1].dueDate,
        warnings: preview.warnings,
        ...(problem ? { problem } : {}),
      });
    } catch (error) {
      if (!(error instanceof BusinessError)) throw error;
      items.set(contract.id, { ...base, problem: error.message });
    }
  });
  return { items: contracts.map((c) => items.get(c.id)!), ...(notReady ? { notReady } : {}) };
}

const newCarneId = () => `carne_${randomUUID().replaceAll("-", "").slice(0, 16)}`;

/** Põe os contratos na fila. A montagem das folhas e a emissão são da rodada (`runCarneQueue`). */
export async function queueCarnes(user: CurrentUser, input: { items: { contractId: string; start: number }[]; months: number }, now: Date = new Date()): Promise<{ queued: number }> {
  await contractsFor(user, input.items.map((i) => i.contractId));
  const notReady = await readiness(now);
  if (notReady) throw new BusinessError(notReady);
  return addJobs(input.items.map((i) => ({ carneId: newCarneId(), contractId: i.contractId, start: i.start, months: input.months, by: user.id, byName: user.name })));
}

async function addJobs(jobs: CarneJob[]): Promise<{ queued: number }> {
  let queued = 0;
  await changeQueue((s) => {
    const pending = s.pending ?? [];
    const waiting = new Set(pending.map((j) => j.contractId));
    const fresh = jobs.filter((j) => !waiting.has(j.contractId));
    if (pending.length + fresh.length > MAX_PENDING) throw new BusinessError(`A fila já tem ${plural(pending.length, "carnê")}: espere terminar antes de pedir mais`);
    queued = fresh.length;
    if (queued === 0) return undefined;
    const ids = new Set(fresh.map((j) => j.contractId));
    return { ...s, pending: [...pending, ...fresh], failed: s.failed?.filter((f) => !ids.has(f.contractId)) };
  });
  return { queued };
}

/** «Emitir o que falta» de um carnê que parou no meio. */
export async function continueCarne(contractId: string, carneId: string, actor: UserRef, now: Date = new Date()): Promise<void> {
  const notReady = await readiness(now);
  if (notReady) throw new BusinessError(notReady);
  const sheets = (await ofCarne(contractId, carneId)).filter((b) => isOpen(b) && !hasPrintableBoleto(b));
  if (sheets.length === 0) throw new BusinessError("Este carnê não tem boleto a emitir: recarregue a tela");
  const { queued } = await addJobs([{ carneId, contractId, months: sheets.length, by: actor.id, byName: actor.name, prepared: true }]);
  if (queued === 0) throw new BusinessError(IN_QUEUE);
}

// ---------------------------------------------------------------------------
// Rodada
// ---------------------------------------------------------------------------

interface Run {
  leaseId: string;
  refusals: number;
  doubts: number;
  /** Nenhum outro boleto começa nesta rodada. */
  stop: boolean;
}

/** Emite o que está na fila até o prazo; o que sobra fica para a próxima rodada. */
export async function runCarneQueue(budgetMs: number, now: Date = new Date()): Promise<string> {
  const waiting = await queueState();
  if (!waiting.pending?.length) return "nada na fila";
  if (waiting.paused) return `${waiting.pending.length} na fila · parada`;
  if (budgetMs <= 0) return `${waiting.pending.length} na fila · sem tempo nesta execução`;
  const notReady = await readiness(now);
  if (notReady) return `${waiting.pending.length} na fila · ${notReady}`;
  const run: Run = { leaseId: randomUUID(), refusals: 0, doubts: 0, stop: false };
  const deadline = Date.now() + budgetMs;
  const leased = await changeQueue((s) => (s.paused || leaseAlive(s, Date.now()) ? undefined : { ...s, lease: { id: run.leaseId, until: new Date(deadline + LEASE_SLACK_MS).toISOString() } }));
  if (!leased) return "outra rodada está emitindo";

  const canStart = () => !run.stop && Date.now() < deadline;
  const tried = new Set<string>();
  try {
    // O que entrou na fila durante a rodada sai nela mesma.
    while (canStart()) {
      const jobs = ((await queueState()).pending ?? []).filter((j) => !tried.has(j.carneId));
      if (jobs.length === 0) break;
      await inPool(
        jobs,
        CONCURRENCY,
        async (job) => {
          tried.add(job.carneId);
          try {
            await runJob(job, run, canStart);
          } catch (error) {
            // Falha do INTEROS (banco de dados): o contrato fica na fila e a próxima rodada retoma.
            console.error(`[carnes] ${job.contractId}`, error);
          }
        },
        canStart,
      );
    }
  } finally {
    await finishRun(run.leaseId);
  }
  const left = (await queueState()).pending?.length ?? 0;
  return left > 0 ? `${left} na fila para a próxima rodada` : "fila concluída";
}

/** A fila continua andando, com esta rodada, e o contrato não saiu dela? */
async function stillWanted(job: CarneJob, run: Run): Promise<boolean> {
  const s = await queueState();
  if (s.paused || s.lease?.id !== run.leaseId) run.stop = true;
  return !run.stop && Boolean(s.pending?.some((j) => j.carneId === job.carneId));
}

async function runJob(job: CarneJob, run: Run, canStart: () => boolean): Promise<void> {
  if (!(await stillWanted(job, run))) return;
  const actor: UserRef = { id: job.by, name: job.byName };
  let sheets = await ofCarne(job.contractId, job.carneId);
  if (sheets.length === 0) {
    if (job.prepared) return settle(job, "desfeito");
    try {
      if (liveCarne(await list<Billing>(BILLING, { where: [["contractId", "==", job.contractId]] }))) throw new BusinessError(ALREADY_HAS);
      await prepareCarne({ contractId: job.contractId, months: job.months, start: job.start }, actor, new Date(), { carneId: job.carneId });
    } catch (error) {
      if (!(error instanceof BusinessError)) throw error;
      return settle(job, "problema", error.message);
    }
    sheets = await ofCarne(job.contractId, job.carneId);
  }
  if (!job.prepared) await changeQueue((s) => ({ ...s, pending: s.pending?.map((j) => (j.carneId === job.carneId ? { ...j, prepared: true } : j)) }));

  let problem = false;
  for (const { id } of sheets) {
    if (!canStart() || !(await stillWanted(job, run))) return;
    // Relida na vez dela: a rotina pode ter emitido, e a folha pode ter sido paga, cancelada ou desfeita.
    const sheet = await getById<Billing>(BILLING, id);
    if (!sheet || sheet.carne?.id !== job.carneId || !isOpen(sheet) || hasPrintableBoleto(sheet)) continue;
    const out = await emitBillingAtBank(id, actor, { mode: "manual" });
    if (out.kind === "emitido") {
      run.refusals = 0;
      continue;
    }
    if (out.kind === "a_conferir") {
      problem = true;
      continue;
    }
    if (out.kind === "bloqueado") {
      if (out.message === EMISSION_IN_PROGRESS) return;
      if (await readiness(new Date())) {
        run.stop = true;
        return;
      }
    }
    if (out.kind === "duvida" && ++run.doubts >= MAX_DOUBTS) await stopQueue(run, "O banco não confirmou se registrou dois boletos. Confira no Net Empresa antes de continuar.", job.by);
    if (out.kind === "recusado" && ++run.refusals >= MAX_REFUSALS_IN_A_ROW) await stopQueue(run, `O banco recusou ${run.refusals} clientes seguidos. Último motivo: ${out.message}`, job.by);
    // O motivo costuma ser o cadastro do cliente: as outras folhas dele dariam no mesmo.
    return settle(job, "problema");
  }
  return settle(job, problem ? "problema" : "pronto");
}

/** Tira o contrato da fila. `reason`: o carnê nem chegou a ser montado. */
async function settle(job: CarneJob, outcome: "pronto" | "problema" | "desfeito", reason?: string): Promise<void> {
  await changeQueue((s) => {
    if (!s.pending?.some((j) => j.carneId === job.carneId)) return undefined;
    const p = s.progress ?? { ready: 0, problems: 0, by: [] };
    return {
      ...s,
      pending: s.pending.filter((j) => j.carneId !== job.carneId),
      failed: reason ? [...(s.failed ?? []).filter((f) => f.contractId !== job.contractId), { contractId: job.contractId, reason, at: nowIso() }] : s.failed,
      progress: { ready: p.ready + (outcome === "pronto" ? 1 : 0), problems: p.problems + (outcome === "problema" ? 1 : 0), by: [...new Set([...p.by, job.by])] },
    };
  });
}

/** Para a fila por um problema que vale para todos e avisa o Financeiro e quem pediu. */
async function stopQueue(run: Run, reason: string, by: string): Promise<void> {
  run.stop = true;
  const at = nowIso();
  if (!(await changeQueue((s) => (s.paused ? undefined : { ...s, paused: { reason, at, error: true } })))) return;
  const manager = await getDepartmentManager("financeiro");
  await notify({ userIds: [manager?.id ?? "", by], kind: "critica", title: "A emissão dos carnês parou", body: reason, href: `${PAGE}?aba=prontos`, key: `carnes_parou_${at}` });
}

/** Fecha a rodada; fila vazia avisa quem pediu. */
async function finishRun(leaseId: string): Promise<void> {
  let done: QueueState["progress"];
  await changeQueue((s) => {
    const empty = !s.pending?.length;
    if (empty) done = s.progress;
    return { ...s, lease: s.lease?.id === leaseId ? null : s.lease, progress: empty ? undefined : s.progress };
  });
  if (!done || done.ready + done.problems === 0) return;
  await notify({
    userIds: done.by,
    kind: done.problems > 0 ? "atencao" : "informativa",
    title: done.ready > 0 ? `${plural(done.ready, "carnê pronto", "carnês prontos")} para imprimir` : "Os carnês não ficaram prontos",
    body: done.problems > 0 ? `${plural(done.problems, "carnê ficou", "carnês ficaram")} com problema: o motivo está na lista.` : "Abra um a um na tela Carnês.",
    href: `${PAGE}?aba=prontos`,
    key: `carnes_fim_${leaseId}`,
  });
}

// ---------------------------------------------------------------------------
// Tela
// ---------------------------------------------------------------------------

export type CarneSituation = "emitindo" | "pronto" | "impresso" | "problema";

export interface CarneRow {
  /** Do carnê; do contrato, enquanto as folhas não existem. */
  id: string;
  carneId?: string;
  contractId: string;
  client: string;
  number: string;
  situation: CarneSituation;
  /** Folhas a pagar e quantas delas ainda estão sem boleto. */
  sheets: number;
  missing: number;
  amount: number;
  firstDue?: string;
  lastDue?: string;
  at?: string;
  printedAt?: string;
  printedByName?: string;
  /** Folhas canceladas que estão no papel. */
  cancelled: number;
  note?: string;
}

/** Contrato que pode entrar no lote. */
export interface CarneCandidate {
  contractId: string;
  client: string;
  number: string;
  monthly: number;
  /** Já tem carnê a pagar ou está na fila: não pode ser marcado. */
  has?: "carne" | "fila";
}

export interface CarneScreen {
  candidates: CarneCandidate[];
  carnes: CarneRow[];
  queue: { pending: number; running: boolean; paused?: { reason: string; byName?: string; error: boolean }; notReady?: string };
}

const CONTRACT_FIELDS = ["number", "clientId", "status", "recurrence", "monthlyTotal", "sellerId", "ownerId", "opportunityId", "billingBeforeSignature", "signatureEnvelopeId", "signers"];
const BILLING_FIELDS = ["contractId", "clientId", "status", "dueDate", "amount", "carne", "provider", "externalId", "boleto", "emissionProblems", "emissionUncertain", "emissionError"];

const readFields = async <T>(query: ReturnType<typeof orgQuery>, fields: string[]): Promise<T[]> => (await query.select(...fields).get()).docs.map((d) => ({ ...d.data(), id: d.id }) as T);

/** Por que a folha ainda não tem boleto que imprima. */
function missingReason(b: Billing): string | undefined {
  if (b.emissionUncertain) return "O banco não confirmou se registrou um boleto: confira no Net Empresa e resolva na página do contrato";
  if (b.emissionProblems?.length) return "Há boleto a conferir: resolva na página do contrato";
  return b.emissionError ? `O banco recusou: ${b.emissionError}` : undefined;
}

/** Tudo o que a tela mostra, só com o que a pessoa alcança em Cobranças. */
export async function carneScreen(user: CurrentUser, now: Date = new Date()): Promise<CarneScreen> {
  const [contracts, clients, marked, state, notReady, scope] = await Promise.all([
    readFields<Contract>(orgQuery(COLLECTIONS.contracts), CONTRACT_FIELDS),
    readFields<Client>(orgQuery(COLLECTIONS.clients), ["tradeName", "legalName"]),
    readFields<Billing>(orgQuery(BILLING).where("carne.id", ">", ""), BILLING_FIELDS),
    queueState(),
    readiness(now),
    resolveDataScope(user, "financeiro.cobrancas"),
  ]);
  const visible = await visibleContractIds(scope, contracts);
  const names = new Map(clients.map((c) => [c.id, clientName(c)]));
  const byContract = new Map<string, Billing[]>();
  for (const b of marked) if (b.contractId) byContract.set(b.contractId, [...(byContract.get(b.contractId) ?? []), b]);
  const jobs = new Map(state.pending?.map((j) => [j.contractId, j]));
  const failures = new Map(state.failed?.map((f) => [f.contractId, f]));

  const carnes: CarneRow[] = [];
  const candidates: CarneCandidate[] = [];
  for (const contract of contracts) {
    if (visible && !visible.has(contract.id)) continue;
    const base = { contractId: contract.id, client: names.get(contract.clientId) ?? "Cliente", number: contract.number };
    const billings = byContract.get(contract.id) ?? [];
    const views = carnesOf(billings);
    const job = jobs.get(contract.id);
    const failure = failures.get(contract.id);
    for (const v of views) {
      const emitting = job?.carneId === v.id;
      const gone = v.open.length === 0;
      carnes.push({
        ...base,
        id: v.id,
        carneId: v.id,
        situation: emitting ? "emitindo" : gone || v.missing.length > 0 ? "problema" : v.printedAt ? "impresso" : "pronto",
        sheets: v.open.length,
        missing: v.missing.length,
        amount: v.amount,
        firstDue: v.firstDue,
        lastDue: v.lastDue,
        at: v.at,
        printedAt: v.printedAt,
        printedByName: v.printedByName,
        cancelled: v.cancelled,
        ...(emitting || v.missing.length === 0 ? {} : { note: billings.filter((b) => v.missing.includes(b.id)).map(missingReason).find(Boolean) }),
      });
    }
    const waiting = { sheets: 0, missing: 0, amount: 0, cancelled: 0 };
    if (job && !views.some((v) => v.id === job.carneId)) carnes.push({ ...base, ...waiting, id: contract.id, situation: "emitindo", sheets: job.months });
    else if (failure) carnes.push({ ...base, ...waiting, id: contract.id, situation: "problema", note: failure.reason, at: failure.at });

    const eligible = contract.recurrence === "mensal" && contract.monthlyTotal > 0 && (contract.status === "liberado" || contract.status === "pago" || isBillingBeforeSignature(contract));
    if (eligible) candidates.push({ ...base, monthly: contract.monthlyTotal, ...(job ? { has: "fila" as const } : views.some((v) => v.open.length > 0) ? { has: "carne" as const } : {}) });
  }
  const byName = (a: { client: string; number: string }, b: { client: string; number: string }) => a.client.localeCompare(b.client, "pt-BR") || a.number.localeCompare(b.number);
  return {
    candidates: candidates.sort(byName),
    carnes: carnes.sort(byName),
    queue: { pending: jobs.size, running: leaseAlive(state, now.getTime()), ...(state.paused ? { paused: { reason: state.paused.reason, byName: state.paused.byName, error: Boolean(state.paused.error) } } : {}), ...(notReady ? { notReady } : {}) },
  };
}

/** «Marcar como impresso» e desmarcar: vale para o carnê inteiro. */
export async function setCarnePrinted(contractId: string, carneId: string, printed: boolean, actor: UserRef): Promise<void> {
  const own = await ofCarne(contractId, carneId);
  if (own.length === 0) throw new BusinessError("Carnê não encontrado neste contrato");
  if (printed && own.some((b) => isOpen(b) && !hasPrintableBoleto(b))) throw new BusinessError("O carnê ainda não está pronto para imprimir");
  const at = nowIso();
  await docdb.runTransaction(async (tx) => {
    const refs = own.map((b) => col(BILLING).doc(b.id));
    const snaps = await Promise.all(refs.map((ref) => txGetOwn(tx, ref)));
    refs.forEach((ref, i) => {
      const current = snaps[i]?.get("carne") as Billing["carne"];
      if (current?.id !== carneId) return;
      const carne = { ...current };
      delete carne.printedAt;
      delete carne.printedByName;
      tx.update(ref, { carne: printed ? { ...carne, printedAt: at, printedByName: actor.name } : carne, updatedAt: at });
    });
  });
}

/** Tira da lista o aviso de um carnê que não chegou a ser montado. */
export async function dismissCarneFailure(contractId: string): Promise<void> {
  await changeQueue((s) => (s.failed?.some((f) => f.contractId === contractId) ? { ...s, failed: s.failed.filter((f) => f.contractId !== contractId) } : undefined));
}

