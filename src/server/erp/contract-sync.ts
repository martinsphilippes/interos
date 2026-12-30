import "server-only";
/**
 * Contrato e cobrança quando o ERP aplica uma alteração de módulos (etapas 2b e 2c da seção 22.1 de
 * docs/central-de-produtos.md). Chamado por `finish` (src/server/erp/changes.ts) logo depois que a alteração vira
 * "aplicada"; nunca roda para a licença inicial nem para alterações anteriores à etapa 2b.
 *
 * Uma vez por alteração: `contractSync` é reservado em transação («processando») antes de qualquer efeito.
 * - Módulo cobrado que liga → aditivo de inclusão com um item por módulo (preço de tabela), gerado para assinatura e
 *   aplicado na hora (o cliente assina depois; a cobrança é refeita pelo próprio aditivo).
 * - Módulo cobrado à parte que desliga → aditivo de retirada, sem assinatura, aplicado na hora (etapa 2c): a próxima
 *   mensalidade ainda não paga vem sem ele e o que já foi pago não é devolvido. Desligamento agendado: sai na data, pela
 *   rotina diária das licenças (src/server/erp/license-sweep.ts, etapa 2c-2), com a mesma retirada (`removeErpModules`).
 * - Nos dois aditivos, a mensalidade com boleto já emitido fica como está (a mudança entra na seguinte).
 * - Módulo cobrado com implantação → tarefa para o gestor da Implantação agendar com o cliente.
 * O que não dá para fazer sozinho vira tarefa do Financeiro.
 */
import { docdb } from "@/server/docdb";
import { getById, list, nowIso, txGetOwn, update } from "@/server/db";
import { AMENDMENT_OPEN_STATUSES } from "@/domain/contract-snapshot";
import { erpModuleItem, erpRefKey, withoutErpModules } from "@/domain/erp/contract-items";
import { decideErpContractSync, ERP_NOTHING_TO_CHARGE, type ErpContractSyncDecision } from "@/domain/erp/contract-sync";
import { currentErpContract, erpPrices, includedErpUnits } from "@/domain/erp/pricing";
import { COLLECTIONS, type Billing, type Client, type Contract, type ContractAmendment, type Product, type ProposalItem, type UserRef } from "@/domain/types";
import type { ErpChangeRequest, ErpContractSync } from "@/domain/erp/types";
import type { AmendmentInput } from "@/server/finance/schemas";
import { dateKey, formatCurrency, formatDate, formatDateKey } from "@/lib/format";
import { listCommercialModules } from "@/server/products/service";
import { getDepartmentManager } from "@/server/workflow/service";
import { SYSTEM_ACTOR } from "@/server/finance/billing";
import { billingLabel } from "@/server/finance/billing-message";
import { getCurrentCatalog } from "./catalog-store";
import { erpTaskId, implementationTask } from "./tasks";

const changeRef = (id: string) => docdb.collection(COLLECTIONS.erpChangeRequests).doc(id);

/** Contratos ainda não assinados que deveriam receber o módulo antes da assinatura. */
const UNSIGNED_STATUSES: readonly Contract["status"][] = ["aguardando_contrato", "aguardando_assinatura"];

function syncRecord(status: ErpContractSync["status"], message: string | null, extra: Partial<ErpContractSync> = {}): ErpContractSync {
  return { status, at: nowIso(), message, contractId: null, amendmentId: null, amendmentNumber: null, monthly: 0, setup: 0, ...extra };
}

/** Peso da situação ao juntar o que ligou e o que desligou na mesma alteração (vale a mais grave). */
const SYNC_RANK: Record<ErpContractSync["status"], number> = { processando: 0, sem_cobranca: 1, sem_contrato: 2, aditivo: 3, manual: 4, falhou: 5 };

/** Junta ao resultado do que ligou o do que desligou: a situação mais grave e os dois textos («Nada a cobrar nesta alteração» sai). */
function combine(before: ErpContractSync, status: ErpContractSync["status"], message: string, extra: Partial<ErpContractSync> = {}): ErpContractSync {
  const keep = before.message && !(before.status === "sem_cobranca" && before.message === ERP_NOTHING_TO_CHARGE) ? before.message : null;
  return { ...before, ...extra, status: SYNC_RANK[status] > SYNC_RANK[before.status] ? status : before.status, message: [keep, message].filter(Boolean).join(" ") };
}

/** Quem fez a alteração (o aprovador, quando outra pessoa aprovou): autor do aditivo. */
function changeActor(change: ErpChangeRequest): UserRef {
  return change.approval && !change.approval.self ? change.approval.by : change.requestedBy;
}

/** Reserva o ajuste (uma vez por alteração). null = não é para ajustar ou já foi (ou está sendo) feito. */
async function claim(id: string): Promise<ErpChangeRequest | null> {
  let claimed: ErpChangeRequest | null = null;
  await docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, changeRef(id));
    const change = snap ? ({ ...(snap.data() as unknown as ErpChangeRequest), id } as ErpChangeRequest) : null;
    if (!change || change.kind !== "licenca" || change.status !== "aplicada" || change.initial || change.contractSync) return;
    const contractSync = syncRecord("processando", null);
    tx.update(changeRef(id), { contractSync, updatedAt: contractSync.at });
    claimed = { ...change, contractSync };
  });
  return claimed;
}

function amendmentRow(item: ProposalItem): NonNullable<AmendmentInput["items"]>[number] {
  return {
    productId: item.productId,
    productName: item.productName,
    quantity: item.quantity,
    setupValue: item.setupValue,
    monthlyValue: item.monthlyValue,
    hardwareValue: item.hardwareValue,
    discountPct: item.discountPct,
    erpKey: erpRefKey(item.erp),
  };
}

/** Nome do módulo avulso do item (o que o cliente lê no contrato). */
const moduleName = (item: ProposalItem) => (item.erp?.kind === "modulo" ? `${item.erp.unit} ${item.erp.unitName}` : item.productName);

/** Aditivo em andamento do contrato (só um por vez). */
async function openAmendment(contractId: string): Promise<ContractAmendment | null> {
  return (await list<ContractAmendment>(COLLECTIONS.contractAmendments, { where: [["contractId", "==", contractId]] })).find((a) => AMENDMENT_OPEN_STATUSES.includes(a.status)) ?? null;
}

/**
 * De quem é a tarefa: a alteração (`id` só para o registro) ou a licença na rotina diária. `taskKey`: id fixo (a rotina
 * roda todo dia e não pode repetir a tarefa).
 */
interface TaskOwner {
  id: string;
  clientId: string;
  taskKey?: string | null;
}

/** Tarefa do Financeiro (ajuste manual, falha ou módulo desligado que continua no contrato). */
async function financeTask(owner: TaskOwner, title: string, description: string, contractId: string | null, keySuffix = ""): Promise<void> {
  try {
    const [manager, client] = await Promise.all([getDepartmentManager("financeiro"), getById<Client>(COLLECTIONS.clients, owner.clientId)]);
    const { createTaskInternal } = await import("@/server/tasks/service");
    await createTaskInternal(
      {
        ...(owner.taskKey ? { id: erpTaskId(`${owner.taskKey}${keySuffix}`) } : {}),
        title: `${title} — ${client?.tradeName ?? "cliente"}`.slice(0, 200),
        description,
        clientId: owner.clientId,
        assigneeId: manager?.id,
        departmentId: "financeiro",
        priority: "alta",
        dueAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
        ...(contractId ? { processType: "contract" as const, processId: contractId } : {}),
        origin: "automacao",
        tags: ["contrato", "erp"],
      },
      SYSTEM_ACTOR,
    );
  } catch (error) {
    console.error(`[erp] ${owner.id}: falha ao criar a tarefa do Financeiro`, error);
  }
}

interface Loaded {
  decision: ErpContractSyncDecision;
  contract: Contract | null;
  productName: string | null;
}

async function load(change: ErpChangeRequest): Promise<Loaded> {
  const now = new Date();
  const today = dateKey(now);
  const [modules, contracts, erpProducts, catalog] = await Promise.all([
    listCommercialModules(),
    list<Contract>(COLLECTIONS.contracts, { where: [["clientId", "==", change.clientId]] }),
    list<Product>(COLLECTIONS.products, { where: [["category", "==", "erp"]] }),
    getCurrentCatalog(change.environment),
  ]);
  const byCode = new Map(modules.map((m) => [m.id, m]));
  const contract = currentErpContract(contracts);
  const pending = contract ? null : (contracts.find((c) => UNSIGNED_STATUSES.includes(c.status) && c.recurrence !== "unico" && c.saleMode !== "venda_simples") ?? null);
  const prices = erpPrices({ modules: byCode, included: contract ? includedErpUnits(contract.items) : new Map<string, string | null>(), date: today, fmt: formatCurrency });
  const decision = decideErpContractSync({
    plan: change.plan,
    prices,
    nameOf: (code) => byCode.get(code)?.name ?? catalog?.index.byCode.get(code)?.name ?? code,
    contract: contract ? { number: contract.number, items: contract.items } : null,
    pendingContractNumber: pending?.number ?? null,
    erpProductIds: new Set(erpProducts.map((p) => p.id)),
    today,
    dateOf: (iso) => dateKey(iso),
    fmt: formatCurrency,
  });
  const productName = decision.base ? (erpProducts.find((p) => p.id === decision.base!.productId)?.name ?? decision.base.productName) : null;
  return { decision, contract, productName };
}

/**
 * Aplica o aditivo criado agora (o de inclusão é gerado para assinatura antes). Falha antes de aplicar: o aditivo é
 * cancelado e o erro sobe (o Financeiro faz o ajuste pela tarefa). Aplicado e a etapa seguinte falhou: o aditivo fica.
 */
async function applyNow(created: ContractAmendment, actor: UserRef, cancelReason: string): Promise<ContractAmendment> {
  const { sendAmendmentForSignature, applyAmendment, cancelAmendment, loadAmendment } = await import("@/server/finance/amendments");
  try {
    if (created.requiresSignature) await sendAmendmentForSignature(created.id, actor);
    return (await applyAmendment(created.id, actor)).amendment;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    if ((await loadAmendment(created.id).catch(() => null))?.status === "aplicado") throw new Error(`o aditivo ${created.number} foi aplicado, mas a etapa seguinte falhou (${why}): confira as cobranças do contrato`);
    await cancelAmendment(created.id, cancelReason, SYSTEM_ACTOR).catch((cancelError) => console.error(`[erp] aditivo ${created.number}: falha ao cancelar depois do erro`, cancelError));
    throw error;
  }
}

/** Aditivo de inclusão (criado, gerado para assinatura e aplicado). */
async function amend(change: ErpChangeRequest, contract: Contract, decision: ErpContractSyncDecision, productName: string): Promise<ContractAmendment> {
  const { createAmendment } = await import("@/server/finance/amendments");
  const actor = changeActor(change);
  const base = decision.base!;
  const modules = decision.lines.map((line) => erpModuleItem({ id: base.productId, name: productName }, line, change.id));
  const names = decision.lines.map((l) => l.name).join(", ");
  const reason = `${decision.lines.length === 1 ? "Módulo ligado" : "Módulos ligados"} no ERP: ${names} (alteração v${change.licenseVersion ?? "?"}). ${change.reason}`.trim().slice(0, 500);
  const created = await createAmendment(
    {
      contractId: contract.id,
      effectiveFrom: decision.effectiveFrom!,
      reason,
      requiresSignature: contract.signers.length > 0,
      items: [...contract.items, ...modules].map(amendmentRow),
    },
    actor,
    { erp: { changeId: change.id, refs: modules } },
  );
  return applyNow(created, actor, "Aditivo automático do módulo ligado no ERP não foi aplicado: o Financeiro faz o ajuste.");
}

/**
 * De onde vem a retirada (etapa 2c, decisão 1 de 30/12/2026): a alteração que desligou ou agendou o desligamento (autor
 * = quem fez a alteração; motivo = o dela) ou, sem alteração conhecida, a rotina das licenças. `scheduledDay`: dia do
 * desligamento agendado que chegou (vai no motivo do aditivo).
 */
export interface ModuleRemovalSource extends TaskOwner {
  actor: UserRef;
  changeId: string | null;
  licenseVersion: number | null;
  reason: string | null;
  scheduledDay?: string | null;
}

/** Retirada pela alteração aplicada agora (sem id fixo: a alteração só passa uma vez pelo ajuste). */
export function removalSourceOf(change: ErpChangeRequest): ModuleRemovalSource {
  return { id: `alteração ${change.id}`, clientId: change.clientId, actor: changeActor(change), changeId: change.id, licenseVersion: change.licenseVersion ?? null, reason: change.reason };
}

/** Aditivo de retirada: sem assinatura, vigência hoje, aplicado na hora (fica registrado quem pediu e por quê). */
async function removeModules(source: ModuleRemovalSource, contract: Contract, kept: ProposalItem[], removed: ProposalItem[]): Promise<ContractAmendment> {
  const { createAmendment } = await import("@/server/finance/amendments");
  const codes = [...new Set(removed.flatMap((i) => (i.erp?.kind === "modulo" ? [i.erp.unit] : [])))];
  const scheduled = source.scheduledDay ? ` (desligamento agendado para ${formatDateKey(source.scheduledDay)})` : "";
  const version = source.licenseVersion !== null ? ` (alteração v${source.licenseVersion})` : "";
  const reason = `${removed.length === 1 ? "Módulo desligado" : "Módulos desligados"} no ERP${scheduled}: ${removed.map(moduleName).join(", ")}${version}. ${source.reason ?? ""}`.trim().slice(0, 500);
  const created = await createAmendment(
    { contractId: contract.id, effectiveFrom: dateKey(new Date()), reason, requiresSignature: false, items: kept.map(amendmentRow) },
    source.actor,
    { erp: { ...(source.changeId ? { changeId: source.changeId } : {}), refs: [], turnedOff: codes } },
  );
  return applyNow(created, source.actor, "Aditivo automático de retirada do módulo desligado no ERP não foi aplicado: o Financeiro faz o ajuste.");
}

/**
 * A implantação do módulo que saiu ainda está em aberto (ligou e desligou antes de pagar): nada é cancelado sozinho — o
 * Financeiro confere com o cliente se ainda é devida.
 */
async function openSetupTask(source: ModuleRemovalSource, contract: Contract, removed: ProposalItem[]): Promise<void> {
  const installments = new Set(removed.flatMap((i) => (typeof i.since?.setupInstallment === "number" ? [i.since.setupInstallment] : [])));
  if (installments.size === 0) return;
  const open = (await list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", contract.id]] })).filter((b) => b.type === "setup" && b.status === "aberta" && installments.has(b.installment ?? 1));
  if (open.length === 0) return;
  const bills = open.map((b) => `${billingLabel(b)} de ${formatCurrency(b.amount)}, vencimento ${formatDate(b.dueDate)}`).join("; ");
  await financeTask(
    source,
    "Conferir a implantação do módulo desligado no ERP",
    `Desligado no ERP: ${removed.map(moduleName).join(", ")}. O módulo saiu do contrato ${contract.number}, mas a cobrança da implantação continua em aberto (${bills}). Confira com o cliente se a implantação ainda é devida; se não for, cancele a cobrança.`,
    contract.id,
    ":implantacao",
  );
}

/** Resultado da retirada. `nada`: o contrato não tem (mais) o módulo como cobrado à parte. */
export interface ModuleRemovalOutcome {
  status: "aditivo" | "manual" | "falhou" | "nada";
  message: string;
  amendment: ContractAmendment | null;
}

/**
 * Etapa 2c: tira do contrato os módulos cobrados à parte que o ERP desligou (agora ou na data do desligamento
 * agendado). Outro aditivo em andamento, contrato que ficaria vazio ou erro: tarefa do Financeiro. Nunca lança.
 */
export async function removeErpModules(source: ModuleRemovalSource, contractId: string, codes: readonly string[]): Promise<ModuleRemovalOutcome> {
  const title = "Tirar do contrato o módulo desligado no ERP";
  const when = source.scheduledDay ? ` (desligamento agendado para ${formatDateKey(source.scheduledDay)})` : "";
  try {
    // O aditivo de inclusão da mesma alteração (ou outra rotina) pode ter acabado de mudar o contrato: lê de novo.
    const contract = await getById<Contract>(COLLECTIONS.contracts, contractId);
    if (!contract) throw new Error("contrato não encontrado");
    const { kept, removed } = withoutErpModules(contract.items, codes);
    if (removed.length === 0) return { status: "nada", message: "", amendment: null };
    const names = removed.map(moduleName).join(", ");
    const open = await openAmendment(contract.id);
    if (open) {
      await financeTask(source, title, `Desligado no ERP${when}: ${names}. O módulo é cobrado à parte no contrato ${contract.number} e continua na mensalidade porque o aditivo ${open.number} está em andamento: aplique ou cancele esse aditivo e faça o aditivo de retirada (sem assinatura do cliente; o que já foi pago não é devolvido).`, contract.id);
      return { status: "manual", message: "O contrato tem outro aditivo em andamento: o Financeiro tira o módulo desligado depois dele.", amendment: null };
    }
    if (kept.length === 0) {
      await financeTask(source, title, `Desligado no ERP${when}: ${names}. Sem o módulo, o contrato ${contract.number} ficaria sem itens: confira o contrato e faça o ajuste pelo Financeiro.`, contract.id);
      return { status: "manual", message: "O contrato ficaria sem itens: o Financeiro faz o ajuste.", amendment: null };
    }
    const applied = await removeModules(source, contract, kept, removed);
    await openSetupTask(source, contract, removed);
    const message = `${removed.length === 1 ? "1 módulo cobrado à parte saiu" : `${removed.length} módulos cobrados à parte saíram`} do contrato por aditivo, sem assinatura.`;
    return { status: "aditivo", message, amendment: applied };
  } catch (error) {
    console.error(`[erp] ${source.id}: falha ao tirar do contrato o módulo desligado`, error);
    const why = error instanceof Error ? error.message : String(error);
    await financeTask(source, title, `A retirada automática do módulo desligado no ERP${when} (${codes.join(", ")}) parou com erro: ${why.slice(0, 300)}. Confira o contrato (aditivos e cobranças) e tire o módulo pelo Financeiro (o que já foi pago não é devolvido).`, contractId);
    return { status: "falhou", message: "A retirada do módulo desligado parou com erro: o Financeiro foi avisado.", amendment: null };
  }
}

/** Etapa 2c: o que o ERP desligou agora sai do contrato; o resultado entra no da alteração. Nunca lança. */
async function turnOff(change: ErpChangeRequest, contractId: string, codes: string[], before: ErpContractSync): Promise<ErpContractSync> {
  const r = await removeErpModules(removalSourceOf(change), contractId, codes);
  if (r.status === "nada") return before;
  return combine(before, r.status, r.message, r.amendment ? { contractId, removalAmendmentId: r.amendment.id, removalAmendmentNumber: r.amendment.number } : {});
}

/** Decisão 4 de 30/12/2026: módulo cobrado com implantação → tarefa para o gestor da Implantação (uma por alteração). */
async function scheduleImplementation(change: ErpChangeRequest, modules: ErpContractSyncDecision["implementation"], contractId: string | null): Promise<void> {
  try {
    const client = await getById<Client>(COLLECTIONS.clients, change.clientId);
    const one = modules.length === 1;
    await implementationTask({
      clientId: change.clientId,
      key: `erp-implantacao:${change.id}`,
      title: `Agendar a implantação: ${modules.map((m) => m.name).join(", ")} — ${client?.tradeName ?? "cliente"}`,
      description: `${one ? "O módulo" : "Os módulos"} ${modules.map((m) => `${m.code} ${m.name}`).join(", ")} ${one ? "tem implantação e foi ligado" : "têm implantação e foram ligados"} no ERP em ${formatDate(change.result?.at ?? change.updatedAt)} (pedido por ${change.requestedBy.name}; motivo: ${change.reason.trim().replace(/[.\s]+$/, "")}). Agende a implantação com o cliente.`,
      contractId,
      actor: SYSTEM_ACTOR,
    });
  } catch (error) {
    console.error(`[erp] alteração ${change.id}: falha ao criar a tarefa da Implantação`, error);
  }
}

/**
 * Ajusta o contrato depois que o ERP aplicou a alteração. Nunca lança: o resultado fica em `contractSync` (e o que
 * precisa de gente vira tarefa do Financeiro). null = não era para ajustar (ou já foi feito).
 */
export async function syncContractForErpChange(changeId: string): Promise<ErpContractSync | null> {
  let change: ErpChangeRequest | null = null;
  let contractId: string | null = null;
  let turningOff: string[] = [];
  let result: ErpContractSync;
  try {
    change = await claim(changeId);
    if (!change) return null;
    const { decision, contract, productName } = await load(change);
    contractId = contract?.id ?? null;
    turningOff = decision.turnedOff;
    const money = { monthly: decision.monthly, setup: decision.setup, contractId: contract?.id ?? null };
    // 1. O que liga (etapa 2b).
    if (decision.status === "aditivo" && contract && productName) {
      const open = await openAmendment(contract.id);
      if (open) {
        result = syncRecord("manual", "O contrato tem outro aditivo em andamento: o Financeiro inclui o módulo depois dele.", money);
        await financeTask(change, "Incluir no contrato o módulo ligado no ERP", `Ligado no ERP: ${decision.lines.map((l) => `${l.code} ${l.name} (${formatCurrency(l.monthly)}/mês${l.setup > 0 ? `, implantação ${formatCurrency(l.setup)}` : ""})`).join(", ")}. O contrato ${contract.number} tem o aditivo ${open.number} em andamento: aplique ou cancele esse aditivo e inclua o módulo por outro (vigência ${formatDateKey(decision.effectiveFrom!)}).`, contract.id);
      } else {
        const applied = await amend(change, contract, decision, productName);
        result = syncRecord("aditivo", `${decision.message}${applied.requiresSignature ? " O cliente assina depois." : ""}`, { ...money, amendmentId: applied.id, amendmentNumber: applied.number });
      }
    } else {
      result = syncRecord(decision.status === "aditivo" ? "manual" : decision.status, decision.message, money);
      if (decision.status === "manual" && decision.financeDetail) await financeTask(change, "Ajustar o contrato: módulo ligado no ERP", decision.financeDetail, contract?.id ?? null);
    }
    // 2. O que desliga (etapa 2c): módulo cobrado à parte sai do contrato agora; o agendado, na data (rotina diária).
    if (decision.turnedOff.length && contract) result = await turnOff(change, contract.id, decision.turnedOff, result);
    if (decision.scheduledOff.length && contract) {
      const n = decision.scheduledOff.length;
      const days = [...new Set(decision.scheduledOff.map((s) => formatDateKey(s.date)))].join(", ");
      result = combine(result, "sem_cobranca", `${n === 1 ? "1 módulo cobrado à parte sai" : `${n} módulos cobrados à parte saem`} do contrato na data do desligamento agendado (${days}), por aditivo sem assinatura.`);
    }
    // 3. Implantação do que ligou com implantação.
    if (decision.implementation.length) await scheduleImplementation(change, decision.implementation, contract?.id ?? null);
  } catch (error) {
    console.error(`[erp] alteração ${changeId}: falha ao ajustar o contrato`, error);
    const message = error instanceof Error ? error.message : String(error);
    result = syncRecord("falhou", "O ajuste do contrato parou com erro: o Financeiro foi avisado.", { contractId });
    // O erro pode ter vindo antes da retirada: o Financeiro fica sabendo também do que desligou.
    const off = turningOff.length ? ` Também desligado no ERP (cobrado à parte): ${turningOff.join(", ")} — tire do contrato (sem assinatura do cliente; o que já foi pago não é devolvido).` : "";
    if (change) await financeTask(change, "Ajustar o contrato: alteração de módulos no ERP", `O ajuste automático do contrato pela alteração de módulos no ERP parou com erro: ${message.slice(0, 300)}. Confira o contrato (aditivos e cobranças) e conclua pelo Financeiro.${off}`, contractId);
    else return null;
  }
  try {
    await update<ErpChangeRequest>(COLLECTIONS.erpChangeRequests, changeId, { contractSync: result });
  } catch (error) {
    console.error(`[erp] alteração ${changeId}: ajuste do contrato feito (${result.status}), mas não foi gravado`, error);
  }
  return result;
}
