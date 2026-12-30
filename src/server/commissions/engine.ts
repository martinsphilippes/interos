import "server-only";
/**
 * Motor de comissionamento v2 (D10–D12): reconcilia as comissões de um ou mais contratos com o estado atual
 * (itens efetivos do contrato, regras, cobranças e datas). É o ÚNICO caminho que cria ou muda comissões
 * automaticamente — chamado pelos handlers (venda ganha, assinatura, pagamento, inadimplência, cancelamento,
 * liberação, alteração de itens), pela varredura diária "comissoes" e pelo seed (data de referência do seed).
 *
 * Idempotência:
 * - cada comissão tem chave determinística `contractId|revenueType|productId|parcela|ruleId` e id `com_<hash>`,
 *   criada com createIfAbsent (nunca sobrescreve); o código COM-AAAA-NNNNN só é emitido quando o documento nasce;
 * - toda troca de status é uma transação condicionada ao status lido (transitionCommission): rodar o motor duas vezes,
 *   ou handler e varredura ao mesmo tempo, não emite evento nem gera título em dobro;
 * - o título da comissão elegível é `pag_<commissionId>` (createIfAbsent).
 *
 * Efeitos:
 * - venda ganha / contrato criado → previstas (projeção) por item × tipo de receita × regra aplicável;
 * - gatilho cumprido (assinatura, pagamento…) → em carência (se houver carência não cumprida) ou Elegível;
 * - Elegível → título em Contas a Pagar (comissão "Título gerado");
 * - cobrança vencida da parcela → aguardando recebimento (não cancela; volta a andar quando for paga);
 * - contrato cancelado → tudo que não foi adquirido vira cancelada (nada futuro); pagas nunca são apagadas
 *   (estorno só manual, com motivo — service.ts);
 * - regra/itens alterados → previstas que deixaram de existir são canceladas e as novas criadas.
 *
 * Escritório parceiro (Portal do Contador, D4): quando o cliente do contrato veio da indicação de um escritório (cadastro
 * aprovado → `lead.partnerReferral`), o mesmo contrato gera também as comissões do escritório, pelas regras da família
 * de escritório (rules.ts), com `officeId` e sem vendedor; chave `...|ruleId|esc:<escritório>`. A venda feita pelo
 * escritório no portal (`contract.partnerOfficeId`, seção 7.7) é atribuída a ele antes da indicação. Escritório encerrado:
 * as pendentes dele são canceladas e nada novo nasce. O gatilho "licença aplicada pelo ERP" (D-C4) usa a primeira
 * alteração de módulos aplicada pelo ERP para o cliente; o teto por contrato (`maxAmount`) vale para as duas famílias.
 */
import { createIfAbsent, getManyByIds, list } from "@/server/db";
import { emitEvent } from "@/server/events";
import { getErpConfig } from "@/server/erp/config";
import { dateKey, formatCurrency } from "@/lib/format";
import { contractEffectiveItems, effectiveTotals } from "@/domain/sale-closing";
import { COMMISSION_PENDING_STATUSES, COMMISSION_REVENUE_LABELS, COMMISSION_REVENUE_TYPES, COMMISSION_STATUS_LABELS, commissionOwnerId } from "@/domain/commissions";
import type { ErpChangeRequest } from "@/domain/erp/types";
import type { PartnerOffice } from "@/domain/partners/types";
import {
  COLLECTIONS,
  type Billing,
  type Client,
  type Commission,
  type CommissionHistoryEntry,
  type CommissionRule,
  type CommissionRuleVersion,
  type CommissionStatus,
  type Contract,
  type Lead,
  type Opportunity,
  type Product,
  type UserRef,
} from "@/domain/types";
import { capAmounts, evaluateSlot, planSlots, resolveRules, round2, rulesAsOf, type SlotEvaluation } from "./rules";
import { assignCommissionCode, commissionIdFor, deleteField, historyEntry, SYSTEM_ACTOR, transitionCommission } from "./store";
import { ensurePayableForCommission, getCommissionPaymentSettings } from "./payables";

export { SYSTEM_ACTOR };

export interface ReconcileOptions {
  /** Contratos a reconciliar (padrão: todos os contratos vindos de venda). */
  contractIds?: string[];
  /** Data de referência (padrão: agora). O seed usa a data de referência do seed. */
  now?: Date;
  actor?: UserRef;
  /** Emitir eventos (padrão true; o seed desliga para não disparar notificações e automações). */
  emit?: boolean;
  /** Seed: datas de criação/histórico nas datas de origem (venda, pagamento, elegibilidade). */
  backfill?: boolean;
  /** Gerar título para as elegíveis (padrão true). */
  payables?: boolean;
}

export interface ReconcileResult {
  contracts: number;
  created: number;
  updated: number;
  released: number;
  inGrace: number;
  awaiting: number;
  cancelled: number;
  payables: number;
  /** Tipos de receita pulados porque o motor v1 já liberou/pagou comissão para o item. */
  skippedLegacy: number;
  /** Parcelas puladas porque já têm comissão adquirida de outra regra exclusiva (sem comissão em dobro). */
  skippedDuplicate: number;
  commissionIds: string[];
}

const emptyResult = (): ReconcileResult => ({ contracts: 0, created: 0, updated: 0, released: 0, inGrace: 0, awaiting: 0, cancelled: 0, payables: 0, skippedLegacy: 0, skippedDuplicate: 0, commissionIds: [] });

interface Desired {
  id: string;
  sourceKey: string;
  productId: string;
  productName: string;
  evaluation: SlotEvaluation;
  doc: Omit<Commission, "id" | "organizationId" | "createdAt" | "updatedAt" | "status" | "history">;
}

/** Contrato que gera comissão: nasceu de uma venda (tem vendedor) ou foi vendido por um escritório pelo portal. */
export function isCommissionable(contract: Pick<Contract, "sellerId" | "opportunityId" | "partnerOfficeId">): boolean {
  return Boolean(contract.sellerId || contract.opportunityId || contract.partnerOfficeId);
}

/** Campos comparados para decidir se uma comissão pendente precisa ser atualizada. */
function signature(c: Pick<Commission, "status" | "amount" | "baseAmount" | "competence" | "eligibleAt" | "billingId" | "calc" | "ruleSnapshot" | "gateBillingId" | "expectedAt">): string {
  return JSON.stringify([c.status, c.amount, c.baseAmount, c.competence, c.eligibleAt ?? null, c.billingId ?? null, c.gateBillingId ?? null, c.expectedAt ?? null, c.calc?.steps ?? null, c.calc?.formula ?? null, c.ruleSnapshot ?? null]);
}

export async function reconcileCommissions(options: ReconcileOptions = {}): Promise<ReconcileResult> {
  const now = options.now ?? new Date();
  const actor = options.actor ?? SYSTEM_ACTOR;
  const result = emptyResult();
  const all = options.contractIds ? Array.from((await getManyByIds<Contract>(COLLECTIONS.contracts, options.contractIds)).values()) : await list<Contract>(COLLECTIONS.contracts);
  const contracts = all.filter(isCommissionable).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (contracts.length === 0) return result;
  const ids = contracts.map((c) => c.id);
  const [rules, versions, products, billings, commissions, opps, settings] = await Promise.all([
    list<CommissionRule>(COLLECTIONS.commissionRules),
    list<CommissionRuleVersion>(COLLECTIONS.commissionRuleVersions),
    list<Product>(COLLECTIONS.products),
    list<Billing>(COLLECTIONS.billing, { where: [["contractId", "in", ids]] }),
    list<Commission>(COLLECTIONS.commissions, { where: [["contractId", "in", ids]] }),
    getManyByIds<Opportunity>(COLLECTIONS.opportunities, contracts.map((c) => c.opportunityId ?? "")),
    getCommissionPaymentSettings(),
  ]);
  const productById = new Map(products.map((p) => [p.id, p]));
  // Indicação de escritório parceiro (D4): contrato → oportunidade (ou cliente) → lead → escritório.
  const clientIds = Array.from(new Set(contracts.map((c) => c.clientId)));
  const [clientById, licenseApplied] = await Promise.all([getManyByIds<Client>(COLLECTIONS.clients, clientIds), firstLicenseAppliedByClient(clientIds)]);
  const leadIdOf = (c: Contract) => (c.opportunityId ? opps.get(c.opportunityId)?.leadId : undefined) ?? clientById.get(c.clientId)?.leadId;
  const leads = await getManyByIds<Lead>(COLLECTIONS.leads, contracts.map((c) => leadIdOf(c) ?? ""));
  // Venda feita pelo escritório no portal (seção 7.7) vale antes da indicação pelo lead.
  const officeIdOf = (c: Contract) => {
    if (c.partnerOfficeId) return c.partnerOfficeId;
    const leadId = leadIdOf(c);
    return leadId ? leads.get(leadId)?.partnerReferral?.officeId : undefined;
  };
  const offices = await getManyByIds<PartnerOffice>(COLLECTIONS.partnerOffices, contracts.map((c) => officeIdOf(c) ?? ""));
  for (const contract of contracts) {
    try {
      const officeId = officeIdOf(contract);
      await reconcileContract(contract, {
        rules,
        versions,
        products: productById,
        billings: billings.filter((b) => b.contractId === contract.id),
        commissions: commissions.filter((c) => c.contractId === contract.id),
        opp: contract.opportunityId ? opps.get(contract.opportunityId) : undefined,
        partnerOffice: officeId ? offices.get(officeId) : undefined,
        licenseAppliedAt: licenseApplied.get(contract.clientId),
        now,
        actor,
        emit: options.emit !== false,
        backfill: Boolean(options.backfill),
        payables: options.payables !== false,
        settings,
        result,
      });
      result.contracts++;
    } catch (error) {
      console.error(`[comissoes] falha ao reconciliar o contrato ${contract.id}`, error);
    }
  }
  return result;
}

interface ContractContext {
  rules: CommissionRule[];
  /** Versões das regras (commission_rule_versions): a regra aplicada é a vigente na data da venda. */
  versions: CommissionRuleVersion[];
  products: Map<string, Product>;
  billings: Billing[];
  commissions: Commission[];
  opp?: Opportunity;
  /** Escritório parceiro que indicou o cliente do contrato (D4), quando há. */
  partnerOffice?: PartnerOffice;
  /** Primeira licença aplicada pelo ERP para o cliente do contrato (gatilho "licenca_aplicada", D-C4). */
  licenseAppliedAt?: string;
  now: Date;
  actor: UserRef;
  emit: boolean;
  backfill: boolean;
  payables: boolean;
  settings: Awaited<ReturnType<typeof getCommissionPaymentSettings>>;
  result: ReconcileResult;
}

const PENDING = COMMISSION_PENDING_STATUSES;
const CANCELLABLE_ON_CONTRACT: readonly CommissionStatus[] = [...PENDING, "bloqueada"];
/** Já adquiridas: consomem o teto por contrato antes das pendentes. */
const EARNED_FOR_CAP: readonly CommissionStatus[] = ["liberada", "titulo_gerado", "paga", "bloqueada"];
/**
 * Motivos que o próprio motor usa ao cancelar uma pendente que deixou de valer. Se a parcela volta a valer (troca de regra
 * desfeita, teto aumentado, item ou indicação de volta), a mesma comissão é retomada; a cancelada por uma pessoa, não.
 */
const REPLACED_REASON = "Regra de comissão ou itens do contrato alterados: parcela substituída";
const CAPPED_REASON = "Teto da regra de comissão atingido neste contrato";
const REFERRAL_REASON = "Indicação de escritório parceiro removida ou alterada";
const AUTO_CANCEL_REASONS: readonly string[] = [REPLACED_REASON, CAPPED_REASON, REFERRAL_REASON];
const canResume = (c: Pick<Commission, "status" | "cancelReason">) => c.status === "cancelada" && AUTO_CANCEL_REASONS.includes(c.cancelReason ?? "");
const minIso = (a: string, b: string) => (a < b ? a : b);

/**
 * D-C4: primeira alteração de módulos aplicada pelo ERP, por cliente, no ambiente do ERP ligado agora. Sem ERP
 * configurado, nenhuma (o gatilho "licença aplicada pelo ERP" fica aguardando).
 */
async function firstLicenseAppliedByClient(clientIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const environment = getErpConfig()?.environment;
  if (!environment || clientIds.length === 0) return out;
  const changes = await list<ErpChangeRequest>(COLLECTIONS.erpChangeRequests, { where: [["clientId", "in", clientIds], ["status", "==", "aplicada"]] });
  for (const change of changes) {
    if (change.kind !== "licenca" || change.environment !== environment) continue;
    const at = change.result?.at ?? change.updatedAt;
    const before = out.get(change.clientId);
    if (!before || at < before) out.set(change.clientId, at);
  }
  return out;
}

/** Ordem das parcelas de uma regra (para o teto): nº da parcela/mensalidade, competência e chave. */
const slotOrder = (a: Desired, b: Desired) => (a.doc.installment ?? 1) - (b.doc.installment ?? 1) || a.doc.competence.localeCompare(b.doc.competence) || a.sourceKey.localeCompare(b.sourceKey);

/**
 * Teto por contrato: por regra e beneficiário, as já adquiridas consomem o teto e as pendentes recebem o que resta, na
 * ordem das parcelas (capAmounts). Ajusta valor e memória de cálculo das desejadas; devolve as que zeraram (saem).
 */
function applyCaps(desired: Map<string, Desired>, existing: Map<string, Commission>): Set<string> {
  const zeroed = new Set<string>();
  const groups = new Map<string, Desired[]>();
  for (const d of desired.values()) {
    const rule = d.doc.ruleSnapshot;
    if (!rule?.maxAmount) continue;
    const key = `${rule.id}|${commissionOwnerId(d.doc)}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  for (const [key, group] of groups) {
    const cap = group[0].doc.ruleSnapshot!.maxAmount!;
    const ruleId = group[0].doc.ruleSnapshot!.id;
    const owner = key.slice(ruleId.length + 1);
    const earned = round2(
      Array.from(existing.values())
        .filter((c) => c.ruleSnapshot?.id === ruleId && commissionOwnerId(c) === owner && EARNED_FOR_CAP.includes(c.status))
        .reduce((sum, c) => sum + c.amount, 0),
    );
    const pending = group.filter((d) => {
      const current = existing.get(d.id);
      return !current || PENDING.includes(current.status) || canResume(current);
    });
    pending.sort(slotOrder);
    const amounts = capAmounts(cap, earned, pending.map((d) => d.evaluation.amount));
    pending.forEach((d, i) => {
      const capped = amounts[i];
      if (capped >= d.evaluation.amount) return;
      if (capped <= 0) {
        desired.delete(d.id);
        zeroed.add(d.id);
        return;
      }
      const steps = [...d.evaluation.steps, { label: "Teto", value: `Teto de ${formatCurrency(cap)} por contrato nesta regra: ${formatCurrency(d.evaluation.amount)} limitado a ${formatCurrency(capped)}` }];
      d.evaluation = { ...d.evaluation, amount: capped, steps };
      d.doc = { ...d.doc, amount: capped, calc: { steps, formula: `${d.evaluation.formula}, até o teto de ${formatCurrency(cap)} por contrato` } };
    });
  }
  return zeroed;
}

/** Parcela sem a regra: contrato|tipo|produto|parcela, separada por quem recebe (vendedor ou escritório parceiro). */
const slotKey = (sourceKey: string, officeId?: string) => `${sourceKey.split("|").slice(0, 4).join("|")}@${officeId ?? ""}`;
/** O mesmo, sem a parcela: a adesão inteira do item. */
const wholeSetupKey = (sourceKey: string, officeId?: string) => `${sourceKey.split("|").slice(0, 3).join("|")}@${officeId ?? ""}`;

interface HeldSlots {
  /** Parcela → comissão adquirida de regra exclusiva. */
  slots: Map<string, string>;
  /** Adesão comissionada inteira de uma vez (base contratada) → comissão; vale para a mesma regra e para as exclusivas. */
  wholeSetup: Map<string, { id: string; ruleId?: string; exclusive: boolean }[]>;
}

/**
 * O que já foi adquirido e não pode ser comissionado de novo quando a regra é trocada, alterada ou reaplicada: a
 * adquirida prevalece, e só as regras cumulativas continuam somando.
 */
function heldSlots(commissions: Iterable<Commission>): HeldSlots {
  const held: HeldSlots = { slots: new Map(), wholeSetup: new Map() };
  for (const c of commissions) {
    if (!c.sourceKey || !EARNED_FOR_CAP.includes(c.status)) continue;
    const exclusive = c.ruleSnapshot?.overridesDefault !== false;
    if (exclusive) held.slots.set(slotKey(c.sourceKey, c.officeId), c.id);
    if (c.revenueType === "setup" && c.ruleSnapshot?.baseSource === "contratado") {
      const key = wholeSetupKey(c.sourceKey, c.officeId);
      held.wholeSetup.set(key, [...(held.wholeSetup.get(key) ?? []), { id: c.id, ruleId: c.ruleSnapshot.id, exclusive }]);
    }
  }
  return held;
}

function isHeld(held: HeldSlots, next: { id: string; sourceKey: string; ruleId: string; exclusive: boolean; officeId?: string }): boolean {
  const bySlot = held.slots.get(slotKey(next.sourceKey, next.officeId));
  if (next.exclusive && bySlot && bySlot !== next.id) return true;
  const whole = held.wholeSetup.get(wholeSetupKey(next.sourceKey, next.officeId)) ?? [];
  return whole.some((w) => w.id !== next.id && (w.ruleId === next.ruleId || (next.exclusive && w.exclusive)));
}

async function reconcileContract(contract: Contract, ctx: ContractContext): Promise<void> {
  const { actor, now, result } = ctx;
  const nowIsoStr = now.toISOString();
  const sellerId = contract.sellerId ?? ctx.opp?.ownerId;
  const office = ctx.partnerOffice;
  if (!sellerId && !office && ctx.commissions.length === 0) return;
  const saleDate = ctx.opp?.wonAt ?? contract.createdAt;
  const saleNumber = contract.saleNumber ?? ctx.opp?.saleNumber;
  const existing = new Map(ctx.commissions.map((c) => [c.id, c]));
  const refresh = (docs: Commission[]) => docs.forEach((c) => existing.set(c.id, c));

  // Contrato cancelado: nada que não foi adquirido segue; nada futuro é gerado.
  if (contract.status === "cancelado") {
    const reason = `Contrato ${contract.number} cancelado${contract.cancelReason ? `: ${contract.cancelReason}` : ""}`;
    await cancelMany(Array.from(existing.values()).filter((c) => CANCELLABLE_ON_CONTRACT.includes(c.status)), reason, contract, ctx, contract.cancelledAt);
    return;
  }

  // Escritório parceiro encerrado (D4): o que não foi adquirido é cancelado e nada novo nasce.
  const partnerOfficeId = office && office.status !== "encerrado" ? office.id : undefined;
  if (office && !partnerOfficeId) {
    const pendingOfOffice = Array.from(existing.values()).filter((c) => c.officeId === office.id && PENDING.includes(c.status));
    refresh(await cancelMany(pendingOfOffice, `Escritório parceiro ${office.name} encerrado`, contract, ctx));
  }

  // Itens efetivos (líquidos) do contrato × regras aplicáveis → parcelas desejadas.
  const items = contractEffectiveItems(contract);
  const totals = effectiveTotals(items);
  const legacy = Array.from(existing.values()).filter((c) => !c.sourceKey);
  const legacyEarned = new Set(legacy.filter((c) => c.status === "liberada" || c.status === "titulo_gerado" || c.status === "paga").map((c) => `${c.productId}|${c.revenueType}`));
  // Sem comissão em dobro: a parcela que já tem comissão adquirida de uma regra exclusiva não ganha outra (heldSlots).
  const held = heldSlots(existing.values());
  const desired = new Map<string, Desired>();
  const seenProducts = new Map<string, number>();
  // Não retroatividade: regras como estavam na data da venda (salvo reaplicação autorizada).
  const rulesForSale = rulesAsOf(ctx.rules, ctx.versions, saleDate);
  for (const item of items) {
    const occurrence = (seenProducts.get(item.productId) ?? 0) + 1;
    seenProducts.set(item.productId, occurrence);
    const productKey = occurrence === 1 ? item.productId : `${item.productId}#${occurrence}`;
    const product = ctx.products.get(item.productId);
    for (const revenueType of COMMISSION_REVENUE_TYPES) {
      // Beneficiários do item × tipo de receita: o vendedor e, havendo indicação, o escritório parceiro (D4).
      const beneficiaries: { kind: "vendedor" | "escritorio"; userId: string; officeId?: string }[] = [];
      if (sellerId) {
        if (legacyEarned.has(`${item.productId}|${revenueType}`)) result.skippedLegacy++;
        else beneficiaries.push({ kind: "vendedor", userId: sellerId });
      }
      if (partnerOfficeId) beneficiaries.push({ kind: "escritorio", userId: "", officeId: partnerOfficeId });
      for (const who of beneficiaries) {
        const applicable = resolveRules(
          rulesForSale,
          { contractId: contract.id, beneficiary: who.kind, officeId: who.officeId, sellerId, productId: item.productId, productCategory: product?.category, planId: item.planId, revenueType, saleDate: dateKey(saleDate) },
          product,
        );
        for (const rule of applicable) {
          for (const spec of planSlots(rule, item, contract, totals, ctx.billings)) {
            const sourceKey = [contract.id, revenueType, productKey, spec.slot, rule.id, ...(who.officeId ? [`esc:${who.officeId}`] : [])].join("|");
            const id = commissionIdFor(sourceKey);
            if (isHeld(held, { id, sourceKey, ruleId: rule.id, exclusive: rule.overridesDefault, officeId: who.officeId })) {
              result.skippedDuplicate++;
              continue;
            }
            const evaluation = evaluateSlot({ rule, spec, item, contract, billings: ctx.billings, saleDate, now, licenseAppliedAt: ctx.licenseAppliedAt });
            desired.set(id, {
              id,
              sourceKey,
              productId: item.productId,
              productName: item.productName,
              evaluation,
              doc: {
                userId: who.userId,
                ...(who.officeId ? { officeId: who.officeId } : {}),
                clientId: contract.clientId,
                contractId: contract.id,
                opportunityId: contract.opportunityId,
                productId: item.productId,
                productName: item.productName,
                ...(item.planId ? { planId: item.planId, planName: item.planName } : {}),
                revenueType,
                baseAmount: evaluation.base,
                amount: evaluation.amount,
                competence: evaluation.competence,
                releaseAt: evaluation.eligibleAt,
                ruleId: rule.source === "regra" ? rule.id : undefined,
                sourceKey,
                slot: spec.slot,
                installment: spec.installment,
                saleNumber,
                ruleSnapshot: rule,
                calc: { steps: evaluation.steps, formula: evaluation.formula },
                billingId: evaluation.billing?.id,
                // D27: N-ésima mensalidade que adquire a comissão e a previsão (vencimento dela).
                gateBillingId: evaluation.gateBillingId,
                expectedAt: evaluation.expectedAt,
                eligibleAt: evaluation.eligibleAt,
                createdBy: actor.id,
              },
            });
          }
        }
      }
    }
  }

  // Teto por contrato (regras com `maxAmount`): parcelas que zeraram saem das desejadas e, se já existiam, são canceladas.
  const zeroed = applyCaps(desired, existing);
  const cappedOut = Array.from(zeroed)
    .map((id) => existing.get(id))
    .filter((c): c is Commission => Boolean(c && PENDING.includes(c.status)));
  refresh(await cancelMany(cappedOut, CAPPED_REASON, contract, ctx));

  // Previstas do motor v1 (sem chave) e pendentes que deixaram de existir (regra/itens alterados) → canceladas.
  const legacyPending = legacy.filter((c) => c.status === "prevista");
  await cancelMany(legacyPending, "Substituída pelo cálculo do motor de comissões v2 (itens efetivos do contrato)", contract, ctx);
  // Sem vendedor (não acontece em venda), as do vendedor ficam como estão; as do escritório sempre se ajustam à indicação.
  const obsolete = Array.from(existing.values()).filter((c) => c.sourceKey && PENDING.includes(c.status) && !desired.has(c.id) && (c.officeId ? true : Boolean(sellerId)));
  const referralGone = obsolete.filter((c) => c.officeId && c.officeId !== partnerOfficeId);
  await cancelMany(referralGone, REFERRAL_REASON, contract, ctx);
  await cancelMany(
    obsolete.filter((c) => !referralGone.includes(c)),
    REPLACED_REASON,
    contract,
    ctx,
  );

  // Criação e atualização.
  const created: Commission[] = [];
  for (const d of desired.values()) {
    const ev = d.evaluation;
    const current = existing.get(d.id);
    if (!current) {
      const createdAt = ctx.backfill ? minIso(saleDate, nowIsoStr) : nowIsoStr;
      const history: CommissionHistoryEntry[] = [historyEntry(actor, "prevista", undefined, "Prevista na venda (projeção)", createdAt)];
      if (ev.status !== "prevista") {
        const at = ctx.backfill ? minIso(ev.eligibleAt ?? ev.triggeredAt ?? nowIsoStr, nowIsoStr) : nowIsoStr;
        history.push(historyEntry(actor, ev.status, "prevista", transitionNote(ev), at));
      }
      const { created: isNew, doc } = await createIfAbsent<Commission>(COLLECTIONS.commissions, d.id, { ...d.doc, status: ev.status, history, createdAt, updatedAt: createdAt });
      if (!isNew) {
        existing.set(d.id, doc);
        continue;
      }
      const code = await assignCommissionCode(d.id, createdAt);
      const full = { ...doc, code };
      created.push(full);
      existing.set(d.id, full);
      result.created++;
      result.commissionIds.push(d.id);
      tally(result, ev.status);
      if (ev.status === "liberada") await onReleased(full, contract, ctx);
      continue;
    }
    const resumed = canResume(current);
    if (!PENDING.includes(current.status) && !resumed) continue;
    const next = { ...current, ...d.doc, status: ev.status } as Commission;
    if (signature(current) === signature(next)) continue;
    const statusChanged = current.status !== ev.status;
    const at = ctx.backfill ? minIso(ev.eligibleAt ?? ev.triggeredAt ?? nowIsoStr, nowIsoStr) : nowIsoStr;
    const changed = await transitionCommission(
      d.id,
      [current.status],
      {
        status: ev.status,
        baseAmount: ev.base,
        amount: ev.amount,
        competence: ev.competence,
        releaseAt: ev.eligibleAt ?? deleteField(),
        eligibleAt: ev.eligibleAt ?? deleteField(),
        billingId: ev.billing?.id ?? deleteField(),
        gateBillingId: ev.gateBillingId ?? deleteField(),
        expectedAt: ev.expectedAt ?? deleteField(),
        calc: d.doc.calc,
        ruleSnapshot: d.doc.ruleSnapshot,
        ruleId: d.doc.ruleId ?? deleteField(),
        saleNumber,
        ...(resumed ? { cancelledAt: deleteField(), cancelReason: deleteField() } : {}),
      },
      statusChanged ? historyEntry(actor, ev.status, current.status, resumed ? `Retomada: a parcela voltou a valer. ${transitionNote(ev)}` : transitionNote(ev), at) : undefined,
    );
    if (!changed) continue;
    result.updated++;
    result.commissionIds.push(d.id);
    existing.set(d.id, changed.after);
    if (statusChanged) {
      tally(result, ev.status);
      if (ev.status === "liberada") await onReleased(changed.after, contract, ctx);
    }
  }

  // Elegíveis sem título (inclusive do motor v1, ou de uma execução interrompida) → título.
  if (ctx.payables) {
    for (const c of existing.values()) {
      if (c.status === "liberada" && !c.payableId && !(c.previousPayableIds?.length) && !created.includes(c)) {
        const r = await ensurePayableForCommission(c, { actor, emit: ctx.emit, backfill: ctx.backfill, settings: ctx.settings });
        if (r?.created) result.payables++;
      }
    }
  }

  if (created.length > 0 && ctx.emit) {
    // Um evento por beneficiário: o do vendedor (como sempre) e o do escritório parceiro, quando houver.
    for (const group of [created.filter((c) => !c.officeId), created.filter((c) => c.officeId)]) {
      if (group.length === 0) continue;
      const partner = Boolean(group[0].officeId);
      const total = round2(group.reduce((s, c) => s + c.amount, 0));
      const byType = { setup: 0, recorrencia: 0, hardware: 0 };
      for (const c of group) byType[c.revenueType] = round2(byType[c.revenueType] + c.amount);
      await emitEvent({
        type: "commission.calculated",
        actor,
        clientId: contract.clientId,
        entity: { type: "contract", id: contract.id },
        title: partner ? `Comissão do escritório parceiro ${office?.name ?? ""} prevista: ${formatCurrency(total)}`.replace("  ", " ") : `Comissão prevista calculada: ${formatCurrency(total)}`,
        description: COMMISSION_REVENUE_TYPES.filter((t) => byType[t] > 0)
          .map((t) => `${COMMISSION_REVENUE_LABELS[t]} ${formatCurrency(byType[t])}`)
          .join(" · "),
        department: partner ? "financeiro" : "vendas",
        payload: { ...(partner ? { officeId: group[0].officeId } : { userId: sellerId }), opportunityId: contract.opportunityId, contractId: contract.id, saleNumber, total, byType, commissionIds: group.map((c) => c.id) },
        timeline: false,
      });
    }
  }
}

function tally(result: ReconcileResult, status: CommissionStatus): void {
  if (status === "liberada") result.released++;
  else if (status === "em_carencia") result.inGrace++;
  else if (status === "aguardando_recebimento") result.awaiting++;
}

function transitionNote(ev: SlotEvaluation): string {
  if (ev.status === "liberada") return "Condições cumpridas: elegível";
  if (ev.status === "em_carencia") return ev.eligibleAt ? `Gatilho cumprido; carência até ${dateKey(ev.eligibleAt).split("-").reverse().join("/")}` : "Gatilho cumprido; carência aguardando o início do contrato";
  if (ev.status === "aguardando_recebimento") return `Aguardando recebimento: ${ev.waiting ?? "cobrança vencida"}`;
  return `Aguardando ${ev.waiting ?? "gatilho"}`;
}

/** Comissão acabou de ficar elegível: evento commission.released (uma vez) e título em Contas a Pagar. */
async function onReleased(commission: Commission, contract: Contract, ctx: ContractContext): Promise<void> {
  if (ctx.emit) {
    await emitEvent({
      type: "commission.released",
      actor: ctx.actor,
      clientId: commission.clientId,
      entity: { type: "commission", id: commission.id },
      title: `Comissão ${commission.code ?? ""} elegível: ${formatCurrency(commission.amount)}`.replace("  ", " "),
      description: `${COMMISSION_REVENUE_LABELS[commission.revenueType]} · ${commission.productName ?? ""} · contrato ${contract.number}`,
      department: "financeiro",
      payload: { commissionId: commission.id, userId: commission.userId, officeId: commission.officeId, contractId: contract.id, amount: commission.amount, eligibleAt: commission.eligibleAt, changes: { status: { from: "prevista", to: "liberada" } } },
      timeline: false,
    });
  }
  if (ctx.payables) {
    const r = await ensurePayableForCommission(commission, { actor: ctx.actor, emit: ctx.emit, backfill: ctx.backfill, settings: ctx.settings });
    if (r?.created) ctx.result.payables++;
  }
}

async function cancelMany(list: Commission[], reason: string, contract: Contract, ctx: ContractContext, at?: string): Promise<Commission[]> {
  if (list.length === 0) return [];
  const when = at ?? ctx.now.toISOString();
  const cancelled: Commission[] = [];
  for (const c of list) {
    const changed = await transitionCommission(c.id, CANCELLABLE_ON_CONTRACT, () => ({ status: "cancelada", cancelledAt: when, cancelReason: reason}), historyEntry(ctx.actor, "cancelada", c.status, reason, ctx.backfill ? when : undefined));
    if (changed) cancelled.push(changed.after);
  }
  ctx.result.cancelled += cancelled.length;
  if (cancelled.length > 0 && ctx.emit) {
    const total = cancelled.reduce((s, c) => s + c.amount, 0);
    await emitEvent({
      type: "commission.cancelled",
      actor: ctx.actor,
      clientId: contract.clientId,
      entity: { type: "contract", id: contract.id },
      title: `${cancelled.length} comissão(ões) cancelada(s) (${formatCurrency(total)})`,
      description: reason,
      department: "financeiro",
      payload: {
        contractId: contract.id,
        commissionIds: cancelled.map((c) => c.id),
        reason,
        total,
        changes: Object.fromEntries(cancelled.map((c) => [c.id, { from: COMMISSION_STATUS_LABELS[list.find((x) => x.id === c.id)?.status ?? "prevista"], to: COMMISSION_STATUS_LABELS.cancelada }])),
      },
      timeline: false,
    });
  }
  return cancelled;
}

/** Reconcilia só um contrato (handlers). Falhas não derrubam o fluxo que chamou. */
export async function reconcileContractCommissions(contractId: string | undefined | null, actor?: UserRef): Promise<ReconcileResult> {
  if (!contractId) return emptyResult();
  return reconcileCommissions({ contractIds: [contractId], actor });
}

/**
 * Reconcilia os contratos de venda de um cliente: o ERP aplicou uma alteração de módulos (gatilho "licença aplicada
 * pelo ERP", D-C4). A varredura diária cobre o que este caminho perder.
 */
export async function reconcileClientCommissions(clientId: string | undefined | null, actor?: UserRef): Promise<ReconcileResult> {
  if (!clientId) return emptyResult();
  const contracts = await list<Contract>(COLLECTIONS.contracts, { where: [["clientId", "==", clientId]] });
  const ids = contracts.filter(isCommissionable).map((c) => c.id);
  if (ids.length === 0) return emptyResult();
  return reconcileCommissions({ contractIds: ids, actor });
}
