import "server-only";
/**
 * Prévia das ações em lote do Financeiro: «Gerar cobranças» (vários contratos) e «Emitir no banco» (várias cobranças).
 * Só leitura — nada é gravado e o banco não é chamado. A execução é feita pela tela, um item por vez, pelas MESMAS
 * actions do botão individual (`generateBillingsAction`, `emitBillingAtBankAction`), que revalidam tudo: a prévia pode
 * envelhecer sem risco de boleto em dobro.
 */
import { emissionBlocker, emissionDateKey, manualEmissionNeedsCheck, scheduleBlocker } from "@/domain/billing-emission";
import { COLLECTIONS, type Billing, type Client, type Contract, type CurrentUser } from "@/domain/types";
import { dateKey } from "@/lib/format";
import { PermissionError } from "@/server/auth/error-classes";
import { can } from "@/server/auth/permissions";
import { resolveDataScope } from "@/server/auth/scope";
import { getManyByIds, list } from "@/server/db";
import { billingProviderConnected, getBillingProvider } from "@/server/integrations/billing-provider";
import { canSeeContractValues, canSeeFinanceValues, filterContractsByScope, OUT_OF_SCOPE_MESSAGE, type ContractScopeScreen } from "./access";
import { getEmissionLeadDays, providerBlocker } from "./bank-emission";
import { billingLabel } from "./billing-message";
import { round2, todayKey } from "./billing";
import { planContractBillings } from "./service";

export interface BulkGenerationItem {
  contractId: string;
  contractNumber: string;
  clientName: string;
  /** Quantas cobranças seriam criadas (0 com problema). */
  count: number;
  /** Soma das cobranças; sem "Visualizar valores", não vai. */
  total?: number;
  firstDueDate?: string;
  /** Por que não gera. */
  problem?: string;
  /** Gera, mas convém olhar antes. */
  warning?: string;
}

export interface BulkEmissionItem {
  billingId: string;
  contractNumber: string;
  clientName: string;
  label: string;
  amount: number;
  dueDate: string;
  /** Estava para emissão manual: exige conferir no Net Empresa que não há boleto. */
  needsCheck: boolean;
  problem?: string;
  /** Fora da janela: o dia em que a rotina automática emitiria sozinha (AAAA-MM-DD). */
  scheduledFor?: string;
  /** Dia (AAAA-MM-DD) em que a rotina automática emite esta cobrança se ela estiver (ou voltar) para a emissão automática. */
  emitFrom: string;
  /** Por que não pode voltar para a emissão automática (regra do servidor, mais o cadastro); ausente = pode. */
  scheduleProblem?: string;
}

export interface BulkEmissionPreview {
  /** Falta algo para falar com o banco (certificado, contrato de cobrança): nada pode ser emitido. */
  notReady?: string;
  items: BulkEmissionItem[];
}

const nameOf = (client: Client | undefined, id: string) => client?.tradeName || client?.legalName || id;

/** Os contratos têm de estar todos no escopo da tela; um fora dele recusa o pedido inteiro. */
async function assertAllInScope(user: CurrentUser, contracts: Contract[], screen: ContractScopeScreen): Promise<void> {
  if (!can(user, `${screen}.ver`)) throw new PermissionError(OUT_OF_SCOPE_MESSAGE, `${screen}.ver`);
  const visible = await filterContractsByScope(contracts, await resolveDataScope(user, screen));
  if (visible.length !== contracts.length) throw new PermissionError(OUT_OF_SCOPE_MESSAGE, `${screen}.ver`);
}

export async function previewBulkGeneration(user: CurrentUser, contractIds: string[]): Promise<BulkGenerationItem[]> {
  const contracts = await getManyByIds<Contract>(COLLECTIONS.contracts, contractIds);
  await assertAllInScope(user, [...contracts.values()], "financeiro.contratos");
  const [clients, billings] = await Promise.all([
    getManyByIds<Client>(COLLECTIONS.clients, [...contracts.values()].map((c) => c.clientId)),
    Promise.all(contractIds.map((id) => list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", id]] }))),
  ]);
  const showValues = canSeeContractValues(user);
  const today = todayKey();
  return contractIds.map((contractId, i): BulkGenerationItem => {
    const contract = contracts.get(contractId);
    if (!contract) return { contractId, contractNumber: "—", clientName: "—", count: 0, problem: "Contrato não encontrado" };
    const base = { contractId, contractNumber: contract.number, clientName: nameOf(clients.get(contract.clientId), contract.clientId) };
    const plan = planContractBillings(contract, billings[i]);
    if (!plan.ok) return { ...base, count: 0, problem: plan.problem };
    return {
      ...base,
      count: plan.drafts.length,
      ...(showValues ? { total: round2(plan.drafts.reduce((s, d) => s + d.amount, 0)) } : {}),
      firstDueDate: plan.firstDueDate,
      ...(dateKey(plan.firstDueDate) < today ? { warning: "O 1º vencimento já passou: a cobrança nasce vencida e o banco não registra boleto vencido" } : {}),
    };
  });
}

export async function previewBulkEmission(user: CurrentUser, billingIds: string[], now: Date = new Date()): Promise<BulkEmissionPreview> {
  if (!canSeeFinanceValues(user)) throw new PermissionError("Emitir boletos em lote exige ver os valores do Financeiro.", "financeiro.valores.ver");
  const billings = await getManyByIds<Billing>(COLLECTIONS.billing, billingIds);
  const found = [...billings.values()];
  const [contracts, clients] = await Promise.all([
    getManyByIds<Contract>(COLLECTIONS.contracts, found.map((b) => b.contractId)),
    getManyByIds<Client>(COLLECTIONS.clients, found.map((b) => b.clientId)),
  ]);
  await assertAllInScope(user, [...contracts.values()], "financeiro.cobrancas");

  const notReady = billingProviderConnected() ? await providerBlocker(now) : "Nenhum banco conectado para emitir boletos";
  const checkable = found.flatMap((billing) => {
    const client = clients.get(billing.clientId);
    const contract = contracts.get(billing.contractId);
    return client && contract ? [{ billing, client, contractNumber: contract.number }] : [];
  });
  const provider = getBillingProvider();
  const problems = !notReady && provider.chargeProblems ? await provider.chargeProblems(checkable, now) : [];
  const problemsOf = new Map(checkable.map((c, i) => [c.billing.id, problems[i] ?? []]));
  const leadDays = await getEmissionLeadDays();
  const today = dateKey(now);

  const items = billingIds.map((billingId): BulkEmissionItem => {
    const b = billings.get(billingId);
    if (!b) return { billingId, contractNumber: "—", clientName: "—", label: "Cobrança", amount: 0, dueDate: "", needsCheck: false, problem: "Cobrança não encontrada", emitFrom: today, scheduleProblem: "Cobrança não encontrada" };
    const client = clients.get(b.clientId);
    const contract = contracts.get(b.contractId);
    const dueKey = dateKey(b.dueDate);
    const problem =
      emissionBlocker(b, { today, dueKey, nowMs: now.getTime(), mode: "manual", confirmedNoBoleto: true }) ??
      (!client ? "Cliente da cobrança não encontrado" : !contract ? "Contrato da cobrança não encontrado" : problemsOf.get(b.id)?.join(" · ") || undefined);
    const scheduledFor = emissionDateKey(dueKey, leadDays);
    const scheduleProblem =
      scheduleBlocker(b, { today, dueKey, confirmedNoBoleto: true }) ??
      (!client ? "Cliente da cobrança não encontrado" : !contract ? "Contrato da cobrança não encontrado" : problemsOf.get(b.id)?.join(" · ") || undefined);
    return {
      billingId,
      contractNumber: contract?.number ?? "—",
      clientName: nameOf(client, b.clientId),
      label: billingLabel(b),
      amount: b.amount,
      dueDate: b.dueDate,
      needsCheck: manualEmissionNeedsCheck(b),
      emitFrom: scheduledFor > today ? scheduledFor : today,
      ...(problem ? { problem } : {}),
      ...(scheduleProblem ? { scheduleProblem } : {}),
      ...(!problem && b.chargeStatus === "emissao_agendada" && scheduledFor > today ? { scheduledFor } : {}),
    };
  });
  return { ...(notReady ? { notReady } : {}), items };
}
