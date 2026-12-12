import "server-only";
/**
 * Contrato e cobrança quando o ERP aplica uma alteração de módulos (etapa 2b da seção 22.1 de
 * docs/central-de-produtos.md). Chamado por `finish` (src/server/erp/changes.ts) logo depois que a alteração vira
 * "aplicada"; nunca roda para a licença inicial nem para alterações anteriores a esta etapa.
 *
 * Uma vez por alteração: `contractSync` é reservado em transação («processando») antes de qualquer efeito. Módulo cobrado
 * → aditivo do contrato com um item por módulo (preço de tabela), gerado para assinatura e aplicado na hora (o cliente
 * assina depois; a cobrança é refeita pelo próprio aditivo). O que não dá para fazer sozinho vira tarefa do Financeiro.
 */
import { docdb } from "@/server/docdb";
import { getById, list, nowIso, txGetOwn, update } from "@/server/db";
import { AMENDMENT_OPEN_STATUSES } from "@/domain/contract-snapshot";
import { erpModuleItem, erpRefKey } from "@/domain/erp/contract-items";
import { decideErpContractSync, type ErpContractSyncDecision } from "@/domain/erp/contract-sync";
import { currentErpContract, erpPrices, includedErpUnits } from "@/domain/erp/pricing";
import { COLLECTIONS, type Client, type Contract, type ContractAmendment, type Product, type ProposalItem, type UserRef } from "@/domain/types";
import type { ErpChangeRequest, ErpContractSync } from "@/domain/erp/types";
import type { AmendmentInput } from "@/server/finance/schemas";
import { dateKey, formatCurrency, formatDateKey } from "@/lib/format";
import { listCommercialModules } from "@/server/products/service";
import { getDepartmentManager } from "@/server/workflow/service";
import { SYSTEM_ACTOR } from "@/server/finance/billing";
import { getCurrentCatalog } from "./catalog-store";

const changeRef = (id: string) => docdb.collection(COLLECTIONS.erpChangeRequests).doc(id);

/** Contratos ainda não assinados que deveriam receber o módulo antes da assinatura. */
const UNSIGNED_STATUSES: readonly Contract["status"][] = ["aguardando_contrato", "aguardando_assinatura"];

function syncRecord(status: ErpContractSync["status"], message: string | null, extra: Partial<ErpContractSync> = {}): ErpContractSync {
  return { status, at: nowIso(), message, contractId: null, amendmentId: null, amendmentNumber: null, monthly: 0, setup: 0, ...extra };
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

/** Tarefa do Financeiro (ajuste manual, falha ou módulo desligado que continua no contrato). */
async function financeTask(change: ErpChangeRequest, title: string, description: string, contractId: string | null): Promise<void> {
  try {
    const [manager, client] = await Promise.all([getDepartmentManager("financeiro"), getById<Client>(COLLECTIONS.clients, change.clientId)]);
    const { createTaskInternal } = await import("@/server/tasks/service");
    await createTaskInternal(
      {
        title: `${title} — ${client?.tradeName ?? "cliente"}`.slice(0, 200),
        description,
        clientId: change.clientId,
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
    console.error(`[erp] alteração ${change.id}: falha ao criar a tarefa do Financeiro`, error);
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

/** Executa o aditivo (criado, gerado para assinatura e aplicado). Falha no meio: o aditivo criado é cancelado. */
async function amend(change: ErpChangeRequest, contract: Contract, decision: ErpContractSyncDecision, productName: string): Promise<ContractAmendment> {
  const { createAmendment, sendAmendmentForSignature, applyAmendment, cancelAmendment, loadAmendment } = await import("@/server/finance/amendments");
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
  try {
    if (created.requiresSignature) await sendAmendmentForSignature(created.id, actor);
    return (await applyAmendment(created.id, actor)).amendment;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    // Aplicado e a etapa seguinte (produtos, cobranças) falhou: o aditivo fica; o Financeiro confere o que faltou.
    if ((await loadAmendment(created.id).catch(() => null))?.status === "aplicado") throw new Error(`o aditivo ${created.number} foi aplicado, mas a etapa seguinte falhou (${why}): confira as cobranças do contrato`);
    await cancelAmendment(created.id, "Aditivo automático do módulo ligado no ERP não foi aplicado: o Financeiro faz o ajuste.", SYSTEM_ACTOR).catch((cancelError) => console.error(`[erp] aditivo ${created.number}: falha ao cancelar depois do erro`, cancelError));
    throw error;
  }
}

/**
 * Ajusta o contrato depois que o ERP aplicou a alteração. Nunca lança: o resultado fica em `contractSync` (e o que
 * precisa de gente vira tarefa do Financeiro). null = não era para ajustar (ou já foi feito).
 */
export async function syncContractForErpChange(changeId: string): Promise<ErpContractSync | null> {
  let change: ErpChangeRequest | null = null;
  let contractId: string | null = null;
  let result: ErpContractSync;
  try {
    change = await claim(changeId);
    if (!change) return null;
    const { decision, contract, productName } = await load(change);
    contractId = contract?.id ?? null;
    const money = { monthly: decision.monthly, setup: decision.setup, contractId: contract?.id ?? null };
    if (decision.status === "aditivo" && contract && productName) {
      const open = (await list<ContractAmendment>(COLLECTIONS.contractAmendments, { where: [["contractId", "==", contract.id]] })).find((a) => AMENDMENT_OPEN_STATUSES.includes(a.status));
      if (open) {
        result = syncRecord("manual", "O contrato tem outro aditivo em andamento: o Financeiro inclui o módulo depois dele.", money);
        await financeTask(change, "Incluir no contrato o módulo ligado no ERP", `Ligado no ERP: ${decision.lines.map((l) => `${l.code} ${l.name} (${formatCurrency(l.monthly)}/mês${l.setup > 0 ? `, implantação ${formatCurrency(l.setup)}` : ""})`).join(", ")}. O contrato ${contract.number} tem o aditivo ${open.number} em andamento: aplique ou cancele esse aditivo e inclua o módulo por outro (vigência ${formatDateKey(decision.effectiveFrom!)}).`, contract.id);
      } else {
        const applied = await amend(change, contract, decision, productName);
        result = syncRecord("aditivo", decision.message, { ...money, amendmentId: applied.id, amendmentNumber: applied.number });
      }
    } else {
      result = syncRecord(decision.status === "aditivo" ? "manual" : decision.status, decision.message, money);
      if (decision.status === "manual" && decision.financeDetail) await financeTask(change, "Ajustar o contrato: módulo ligado no ERP", decision.financeDetail, contract?.id ?? null);
    }
    if (decision.turnedOff.length && contract) {
      await financeTask(change, "Tirar do contrato o módulo desligado no ERP", `Desligado no ERP: ${decision.turnedOff.join(", ")}. O módulo é cobrado à parte no contrato ${contract.number} e continua na mensalidade: faça o aditivo tirando o item (desligar não devolve o que já foi pago).`, contract.id);
    }
  } catch (error) {
    console.error(`[erp] alteração ${changeId}: falha ao ajustar o contrato`, error);
    const message = error instanceof Error ? error.message : String(error);
    result = syncRecord("falhou", "O ajuste do contrato parou com erro: o Financeiro foi avisado.", { contractId });
    if (change) await financeTask(change, "Ajustar o contrato: módulo ligado no ERP", `O ajuste automático do contrato pelo módulo ligado no ERP parou com erro: ${message.slice(0, 300)}. Confira o contrato (aditivos e cobranças) e conclua pelo Financeiro.`, contractId);
    else return null;
  }
  try {
    await update<ErpChangeRequest>(COLLECTIONS.erpChangeRequests, changeId, { contractSync: result });
  } catch (error) {
    console.error(`[erp] alteração ${changeId}: ajuste do contrato feito (${result.status}), mas não foi gravado`, error);
  }
  return result;
}
