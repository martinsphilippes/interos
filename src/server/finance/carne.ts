import "server-only";
/**
 * Carnê do contrato (docs/arquitetura.md, «Carnê»). «Gerar carnê» tem três passos, conduzidos pela tela:
 *  1. prévia (`previewCarne`, só leitura): quais mensalidades viram folha, quais ainda serão criadas e o que impede;
 *  2. preparo (`prepareCarne`): cria as mensalidades que faltam e marca as folhas (`Billing.carne`);
 *  3. boletos: um por vez, pela mesma action de «Emitir no banco»; com todos registrados, o PDF sai (`carnePdf`).
 * Interrompido no meio, nada se perde: as folhas marcadas sem boleto aparecem como «faltam boletos» no contrato.
 */
import { randomUUID } from "node:crypto";
import { billingHasBoleto, chargeCheckProblems, emissionBlocker, manualEmissionNeedsCheck } from "@/domain/billing-emission";
import { boletoPrintModel, hasPrintableBoleto } from "@/domain/boleto-print";
import { currentSend, sendsBefore, wasSent } from "@/domain/boleto-send";
import { keepsRecurringBillings } from "@/domain/contract-billing-early";
import { coveredAnniversaries, hasReadjustmentRule, readjustmentFloor, readjustmentSchedule } from "@/domain/readjustment";
import { COLLECTIONS, type Billing, type Client, type Contract, type ContractAmendment, type UserRef } from "@/domain/types";
import { dateKey, formatDate, plural } from "@/lib/format";
import { BusinessError } from "@/server/auth/error-classes";
import { col, getById, list, nowIso, txGetOwn } from "@/server/db";
import { docdb, FieldValue } from "@/server/docdb";
import { emitEvent } from "@/server/events";
import { billingProviderConnected, getBillingProvider } from "@/server/integrations/billing-provider";
import { providerBlocker } from "./bank-emission";
import { extendBillingPlan, lastRecurringBilling, nextRecurringDueDate, pendingRecurringInstallments } from "./billing";
import { billingLabel } from "./billing-message";
import { productionCollection } from "./boleto-pdf";
import { renderCarnePdf } from "./carne-pdf";
import { readjustmentBaseDate } from "./readjustment-base";
import { generateNextBillings } from "./service";
import type { CarneInput } from "./schemas";

export interface CarneSheet {
  installment: number;
  label: string;
  dueDate: string;
  amount: number;
  /** Ausente: a mensalidade ainda vai ser criada. */
  billingId?: string;
  /** O boleto já está registrado no banco e conferido. */
  ready: boolean;
  /** Estava para emissão manual: exige conferir no Net Empresa que não há boleto. */
  needsCheck: boolean;
  problem?: string;
}

export interface CarnePlan {
  sheets: CarneSheet[];
  /** Mensalidades a criar antes de emitir. */
  toCreate: number;
  /** Parcelas por onde o carnê pode começar. */
  starts: { installment: number; dueDate: string }[];
}

/** Em aberto e ainda pagável: vence depois de hoje, ou hoje com o boleto já registrado. */
const upcoming = (b: Billing, today: string) => b.type === "mensalidade" && b.status === "aberta" && (dateKey(b.dueDate) > today || (dateKey(b.dueDate) === today && hasPrintableBoleto(b)));

/** Quais mensalidades formam o carnê (regra pura; `today` em AAAA-MM-DD). */
export function planCarne(contract: Contract, billings: Billing[], input: { months: number; start?: number }, today: string, nowMs: number): CarnePlan | { problem: string } {
  if (contract.status === "cancelado") return { problem: "Contrato cancelado não gera carnê" };
  if (contract.recurrence !== "mensal" || contract.monthlyTotal <= 0) return { problem: "O carnê é só para contrato com mensalidade cobrada todo mês" };
  if (!lastRecurringBilling(billings).billing) return { problem: "Gere as cobranças do contrato antes do carnê" };
  if (!keepsRecurringBillings(contract, billings.some((b) => b.status === "paga"))) return { problem: "O contrato ainda não foi liberado: o carnê sai depois da liberação" };
  const all = billings.filter((b) => upcoming(b, today)).sort((a, b) => (a.installment ?? 0) - (b.installment ?? 0));
  const open = all.filter((b) => input.start === undefined || (b.installment ?? 0) >= input.start).slice(0, input.months);
  const sheets = open.map((b): CarneSheet => {
    const ready = hasPrintableBoleto(b);
    const problem = ready
      ? null
      : billingHasBoleto(b) && !b.emissionProblems?.length
        ? "O boleto foi registrado à mão: o INTEROS não consegue imprimi-lo no carnê"
        : b.emissionProblems?.length
          ? "O boleto está a conferir: resolva antes, no menu da cobrança"
          : emissionBlocker(b, { today, dueKey: dateKey(b.dueDate), nowMs, mode: "manual", confirmedNoBoleto: true });
    return { installment: b.installment ?? 0, label: billingLabel(b), dueDate: b.dueDate, amount: b.amount, billingId: b.id, ready, needsCheck: !ready && manualEmissionNeedsCheck(b), ...(problem ? { problem } : {}) };
  });
  // Faltam meses: as próximas parcelas depois da última que existe (contrato com prazo fixo só vai até o fim dele).
  const last = lastRecurringBilling(billings);
  const missing = input.months - sheets.length;
  const byCount = pendingRecurringInstallments(contract, billings, { horizonMonths: 0, months: missing });
  const rolling = contract.autoRenew || !(contract.termMonths > 0);
  const allowed = rolling ? byCount : byCount.filter((n) => n <= contract.termMonths);
  if (allowed.length > 0) {
    const firstDueDate = nextRecurringDueDate(contract, last.billing!, allowed[0]);
    for (const d of extendBillingPlan(contract, { fromInstallment: allowed[0], months: allowed.length, firstDueDate })) {
      const problem = dateKey(d.dueDate) <= today ? "O vencimento já passou: o banco não registra boleto vencido" : undefined;
      sheets.push({ installment: d.installment!, label: `Mensalidade ${d.installment}`, dueDate: d.dueDate, amount: d.amount, ready: false, needsCheck: false, ...(problem ? { problem } : {}) });
    }
  }
  if (sheets.length === 0) return { problem: "Não há mensalidade a vencer neste contrato" };
  return { sheets, toCreate: allowed.length, starts: all.map((b) => ({ installment: b.installment ?? 0, dueDate: b.dueDate })) };
}

/** O boleto desta mensalidade já foi (ou está indo) ao cliente pelo WhatsApp. */
const alreadySent = (b: Billing) => {
  const send = currentSend(b);
  return Boolean(send && (send.status !== "falha" || sendsBefore(send)?.some((s) => wasSent(s.status))));
};

/**
 * Parcela em que o carnê do lote começa: a primeira que vence no mês pedido ou depois dele (`month`, AAAA-MM) ou, sem
 * mês, a primeira que o cliente ainda não recebeu pelo WhatsApp. Passadas todas as que existem, a próxima a criar.
 */
export function carneStart(billings: Billing[], today: string, month?: string): number {
  const open = billings.filter((b) => upcoming(b, today)).sort((a, b) => (a.installment ?? 0) - (b.installment ?? 0));
  const first = open.find((b) => (month ? dateKey(b.dueDate).slice(0, 7) >= month : !alreadySent(b)));
  return first?.installment ?? lastRecurringBilling(billings).installment + 1;
}

export interface CarnePreview extends CarnePlan {
  /** Nada pode ser emitido (banco desligado, certificado…). */
  notReady?: string;
  warnings: string[];
}

async function loadPlan(input: CarneInput, now: Date): Promise<{ contract: Contract; client: Client; billings: Billing[]; plan: CarnePlan }> {
  const contract = await getById<Contract>(COLLECTIONS.contracts, input.contractId);
  if (!contract) throw new BusinessError("Contrato não encontrado");
  const [client, billings] = await Promise.all([getById<Client>(COLLECTIONS.clients, contract.clientId), list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", contract.id]] })]);
  if (!client) throw new BusinessError("Cliente do contrato não encontrado");
  const plan = planCarne(contract, billings, input, dateKey(now), now.getTime());
  if ("problem" in plan) throw new BusinessError(plan.problem);
  return { contract, client, billings, plan };
}

/** Folhas do carnê e o que impede ou merece atenção. Não grava nem chama o banco. */
export async function previewCarne(input: CarneInput, now: Date = new Date()): Promise<CarnePreview> {
  const { contract, client, billings, plan } = await loadPlan(input, now);
  const notReady = billingProviderConnected() ? await providerBlocker(now) : "Nenhum banco conectado para emitir boletos";
  const provider = getBillingProvider();
  const byId = new Map(billings.map((b) => [b.id, b]));
  const toCheck = plan.sheets.filter((s) => !s.ready && !s.problem);
  const model = lastRecurringBilling(billings).billing!;
  // A mensalidade que ainda não existe é conferida como se já estivesse criada.
  const asBilling = (s: CarneSheet): Billing => (s.billingId ? byId.get(s.billingId)! : ({ id: `carne_${s.installment}`, organizationId: model.organizationId, clientId: contract.clientId, contractId: contract.id, type: "mensalidade", installment: s.installment, competence: dateKey(s.dueDate).slice(0, 7), amount: s.amount, dueDate: s.dueDate, status: "aberta", createdAt: model.createdAt, updatedAt: model.updatedAt } as Billing));
  if (!notReady && provider.chargeProblems && toCheck.length > 0) {
    const checks = await provider.chargeProblems(toCheck.map((s) => ({ billing: asBilling(s), client, contractNumber: contract.number })), now);
    toCheck.forEach((s, i) => {
      const text = chargeCheckProblems(checks[i]).join(" · ");
      if (text) s.problem = text;
    });
  }
  const warnings: string[] = [];
  if (plan.sheets.length < input.months) warnings.push(`O contrato só tem ${plural(plan.sheets.length, "mensalidade")} até o fim do prazo.`);
  if (hasReadjustmentRule(contract)) {
    const amendments = await list<ContractAmendment>(COLLECTIONS.contractAmendments, { where: [["contractId", "==", contract.id]] });
    const start = readjustmentBaseDate(contract);
    const next = start ? readjustmentSchedule({ startDate: start, covered: coveredAnniversaries(contract, amendments), today: dateKey(now), floor: readjustmentFloor(contract), gaps: contract.readjustmentGaps }) : null;
    const date = next?.due?.anniversary ?? next?.next?.anniversary;
    const after = date ? plan.sheets.filter((s) => dateKey(s.dueDate).slice(0, 7) >= date.slice(0, 7)).length : 0;
    if (date && after > 0) warnings.push(`O reajuste anual é em ${formatDate(`${date}T12:00:00.000Z`)}: ${plural(after, "folha")} ${after === 1 ? "vence" : "vencem"} a partir desse mês. Se o valor mudar, ${after === 1 ? "ela é cancelada" : "elas são canceladas"} e o carnê precisa ser trocado.`);
  }
  const replaced = plan.sheets.filter((s) => s.billingId && byId.get(s.billingId)?.carne).length;
  if (replaced > 0) warnings.push(`${plural(replaced, "folha")} já ${replaced === 1 ? "está" : "estão"} em outro carnê deste contrato. Os boletos são os mesmos: recolha o carnê antigo para o cliente não pagar duas vezes.`);
  return { ...plan, ...(notReady ? { notReady } : {}), warnings };
}

export const CARNE_NEEDS_CHECK = "Há mensalidade para emissão manual: confira no Net Empresa e gere o carnê na página do contrato";

/** Cria as mensalidades que faltam e marca as folhas (`batch`: com o carnê já numerado pela fila). Devolve a cobrança de cada parcela, para a tela emitir. */
export async function prepareCarne(input: CarneInput, actor: UserRef, now: Date = new Date(), batch?: { carneId: string }): Promise<{ carneId: string; sheets: { installment: number; billingId: string; ready: boolean }[] }> {
  const notReady = billingProviderConnected() ? await providerBlocker(now) : "Nenhum banco conectado para emitir boletos";
  if (notReady) throw new BusinessError(notReady);
  let { plan } = await loadPlan(input, now);
  // No lote ninguém confere o Net Empresa cliente por cliente.
  if (batch && plan.sheets.some((s) => s.needsCheck)) throw new BusinessError(CARNE_NEEDS_CHECK);
  if (plan.toCreate > 0) {
    await generateNextBillings(input.contractId, actor, { months: plan.toCreate, source: "manual", reason: `Carnê de ${plural(plan.sheets.length, "mês", "meses")}` });
    ({ plan } = await loadPlan(input, now));
  }
  const blocked = plan.sheets.find((s) => s.problem || !s.billingId);
  if (blocked) throw new BusinessError(`${blocked.label}: ${blocked.problem ?? "a cobrança não foi criada, tente de novo"}`);
  const contract = (await getById<Contract>(COLLECTIONS.contracts, input.contractId))!;
  const carneId = batch?.carneId ?? `carne_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const at = nowIso();
  const total = plan.sheets.length;
  await docdb.runTransaction(async (tx) => {
    const refs = plan.sheets.map((s) => col(COLLECTIONS.billing).doc(s.billingId!));
    const snaps = await Promise.all(refs.map((ref) => txGetOwn(tx, ref)));
    if (snaps.some((s) => s?.data()?.status !== "aberta")) throw new BusinessError("Uma das mensalidades mudou enquanto o carnê era gerado: abra de novo e confira");
    refs.forEach((ref, i) => tx.update(ref, { carne: { id: carneId, sheet: i + 1, total, at, by: actor.id, byName: actor.name }, updatedAt: at }));
  });
  await emitEvent({
    type: "note.added",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `Carnê de ${plural(total, "folha")} · ${contract.number}`,
    description: `Vencimentos de ${formatDate(plan.sheets[0].dueDate)} a ${formatDate(plan.sheets[total - 1].dueDate)}. Estes boletos ficam fora do envio pelo WhatsApp.`,
    department: "financeiro",
    payload: { contractId: contract.id, carneId, billingIds: plan.sheets.map((s) => s.billingId) },
  });
  return { carneId, sheets: plan.sheets.map((s) => ({ installment: s.installment, billingId: s.billingId!, ready: s.ready })) };
}

export const ofCarne = async (contractId: string, carneId: string) =>
  (await list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", contractId]] })).filter((b) => b.carne?.id === carneId).sort((a, b) => a.carne!.sheet - b.carne!.sheet);

/** «Desfazer carnê»: os boletos continuam valendo e voltam para o envio pelo WhatsApp. */
export async function undoCarne(contractId: string, carneId: string, actor: UserRef): Promise<number> {
  const contract = await getById<Contract>(COLLECTIONS.contracts, contractId);
  const own = await ofCarne(contractId, carneId);
  if (!contract || own.length === 0) throw new BusinessError("Carnê não encontrado neste contrato");
  await docdb.runTransaction(async (tx) => {
    const refs = own.map((b) => col(COLLECTIONS.billing).doc(b.id));
    const snaps = await Promise.all(refs.map((ref) => txGetOwn(tx, ref)));
    refs.forEach((ref, i) => (snaps[i]?.data()?.carne as Billing["carne"])?.id === carneId && tx.update(ref, { carne: FieldValue.delete(), updatedAt: nowIso() }));
  });
  await emitEvent({
    type: "note.added",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `Carnê desfeito · ${contract.number}`,
    description: own.some((b) => b.status === "aberta" || b.status === "vencida") ? "Os boletos continuam valendo e voltam para o envio pelo WhatsApp." : "Não havia mais folha a pagar.",
    department: "financeiro",
    payload: { contractId, carneId, billingIds: own.map((b) => b.id) },
  });
  return own.length;
}

/** PDF do carnê com as folhas a pagar; BusinessError quando falta boleto ou algum não confere. */
export async function carnePdf(contractId: string, carneId: string): Promise<{ buffer: Buffer; fileName: string }> {
  const [contract, billings, settings] = await Promise.all([getById<Contract>(COLLECTIONS.contracts, contractId), ofCarne(contractId, carneId), productionCollection()]);
  if (!contract || billings.length === 0) throw new BusinessError("Carnê não encontrado neste contrato");
  const client = await getById<Client>(COLLECTIONS.clients, contract.clientId);
  if (!client) throw new BusinessError("Cliente do contrato não encontrado");
  const open = billings.filter((b) => b.status === "aberta" || b.status === "vencida");
  if (open.length === 0) throw new BusinessError("Este carnê não tem mais folha a pagar");
  const missing = open.filter((b) => !hasPrintableBoleto(b)).length;
  if (missing > 0) throw new BusinessError(`O carnê ainda não pode ser impresso: ${missing === 1 ? "falta 1 boleto" : `faltam ${missing} boletos`}. Emita na página do contrato.`);
  const sheets = open.map((billing) => {
    const r = boletoPrintModel({ billing, billingLabel: billingLabel(billing), contractNumber: contract.number, client, settings });
    if (!r.ok) throw new BusinessError(`${billingLabel(billing)}: ${r.problems.join(". ")}.`);
    return { model: r.model, sheet: billing.carne!.sheet, total: billing.carne!.total };
  });
  const slug = contract.number.replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "contrato";
  return { buffer: await renderCarnePdf({ sheets, contractNumber: contract.number }), fileName: `carne-${slug}.pdf` };
}

