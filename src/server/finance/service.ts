import "server-only";
/**
 * Serviço Financeiro: regras de negócio SEM validação de sessão. Usado pelas Server Actions (que validam
 * sessão, permissão e entrada) e pelos handlers de evento (opportunity.won, contract.signed, payment.overdue).
 *
 * Fluxo do contrato: aguardando_contrato → (enviar para assinatura) aguardando_assinatura → (todos assinam)
 * assinado → (gerar cobranças) aguardando_pagamento → (pagamento exigido) pago → (gate) liberado.
 * Pendência pode ser registrada em qualquer ponto antes da liberação.
 *
 * Toda mutação relevante emite evento (timeline do cliente, notificações, KPIs). Erros de regra são lançados
 * como Error com mensagem em português (as actions devolvem a mensagem ao usuário).
 */
import { docdb, FieldValue } from "@/server/docdb";
import { batchSet, col, create, createIfAbsent, getById, list, newId, nextNumber, nowIso, remove, stripUndefined, update } from "@/server/db";
import { BusinessError } from "@/server/auth/error-classes";
import { emitEvent } from "@/server/events";
import { getSetting } from "@/server/admin/queries";
import { SETTING_DEFAULTS, type CobrancaCanaisConfig, type FinanceiroBaixaConfig } from "@/server/admin/schemas";
import { registerHandler } from "@/server/events/emit";
import { registerFinanceHandlers } from "@/server/events/handlers/finance";
import { notify } from "@/server/notifications";
import { addBusinessHours, getHolidays } from "@/server/sla";
import { noticeCarneCancelled } from "./carne-notice";
import { cancelTaskInternal, completeTaskInternal, createTaskInternal } from "@/server/tasks/service";
import { completeGate, getDepartmentManager } from "@/server/workflow/service";
import { createProjectFromContract } from "@/server/implementation/service";
import { proposalTotals } from "@/components/sales/model";
import { companySignerEntry, documentTemplateSnapshot, getSignatureSettings, templateForContract, withCompanySigner } from "./contract-templates";
import { clicksignSignerNameProblem, isSignerEmail, resolveRepresentativeDocument, samePersonName, type TemplateDataGap } from "@/domain/contract-templates";
import { isValidCpf } from "@/domain/documents";
import { hasClientSigner, reuseSigners, signerContact, syncSignersFromContact } from "@/domain/contract-signers";
import { createContact } from "@/server/clients/contacts";
import type { DepartmentKey } from "@/domain/constants";
import { activeSignatureProvider, cancelPreviousClicksignDocument, clicksignSignatureProvider } from "./signature-clicksign";
import { clicksignConfigured } from "@/server/integrations/clicksign";
import { auditChanges, describeChanges, hasChanges } from "@/server/audit";
import { DEFAULT_CLOSING, SALE_PAYMENT_METHOD_LABELS, contractEffectiveItems } from "@/domain/sale-closing";
import { contractSnapshot, describeReadjustment } from "@/domain/contract-snapshot";
import { sameReadjustmentRule } from "@/domain/readjustment";
import { reattachErpRefs } from "@/domain/erp/contract-items";
import { dateKey, formatCurrency, formatDate } from "@/lib/format";
import {
  COLLECTIONS,
  type Address,
  type Billing,
  type BillingBoleto,
  type BillingReversedPayment,
  type Client,
  type ClientProduct,
  type Contact,
  type User,
  type Contract,
  type ContractReadjustment,
  type ContractVersionEntry,
  type Document,
  type DomainEvent,
  type Opportunity,
  type PaymentEvent,
  type PaymentSource,
  type Proposal,
  type ProposalItem,
  type Settings,
  type Task,
  type UserRef,
  type WorkflowInstance,
  type ContractSignerEntry,
} from "@/domain/types";
import type { RoleKey } from "@/domain/constants";
import { billingDocId, buildBillingPlan, defaultFirstDueDate, deriveContractStatus, dueIso, evaluateReleaseGate, extendBillingPlan, lastRecurringBilling, listBillingsSwept, nextRecurringDueDate, pendingRecurringInstallments, round2, SYSTEM_ACTOR, todayKey, type BillingDraft } from "./billing";
import { getFinanceAlertSettings } from "./alerts";
import { contractDocumentHash, getSignatureProvider } from "./signature";
import { MANUAL, manualSendUrl, recordCommunication, sendOrRecord, whatsappRoute, type SendChannel, type SendDelivery } from "@/server/integrations/communications";
import { sendEmail, type EmailAttachment } from "@/server/integrations/providers";
import { isConnected } from "@/server/integrations/status";
import { billingProviderConnected, getBillingProvider } from "@/server/integrations/billing-provider";
import { initialChargeStatus, notifyFinance } from "./bank-emission";
import { claimIsFresh, EMISSION_IN_PROGRESS } from "@/domain/billing-emission";
import { hasLockedValues, isContractSigned, LATE_SIGNATURE_TASK_PREFIX } from "@/domain/contract-billing-early";
import { telHref, whatsappHref } from "@/components/clients/contact-links";
import { markBoletoSent } from "./boleto-send";
import { billingEmailSubject, billingLabel, billingTemplateValues, boletoLines, boletoLinkLine, defaultBillingMessage, generatedBoletoRef, hasBoletoData, loadBillingMessageContext } from "./billing-message";
import { fillTemplate, placeholderCount, templateParams } from "@/domain/message-variables";
import { fillBoletoLink, fillPortalLink, portalBoletoUrl, templateUsesBoletoLink, templateUsesPortalLink } from "@/domain/portal";
import { attachPortalLinkCommunication, createMessagePortalLink, redactPortalUrl, revokePortalLink } from "@/server/portal/service";
import { DEFAULT_GATE_SETTINGS, GATE_SETTING_KEY, PAYMENT_REQUIREMENTS, type BillingDataInput, type BillingMessageChannel, type ContractItemInput, type FinanceGateSettings, type ManualSignatureInput, type RegisterBoletoInput, type RegisterPaymentInput, type UpdateConditionsInput } from "./schemas";
import { billingNumber, billingOrigin } from "@/domain/standalone-billing";

// Registro idempotente dos handlers do Financeiro (ver src/server/events/handlers/finance.ts).
registerFinanceHandlers(registerHandler);

export { SYSTEM_ACTOR };

/**
 * Ator com papel (para exceções do gate). `canReleaseWithPendency` = chave `financeiro.contratos.liberar-com-pendencia`
 * resolvida pela action; sem ela (chamadores antigos), vale `isManager` (regra padrão da chave).
 */
export type FinanceActor = UserRef & { role?: RoleKey; isManager?: boolean; canReleaseWithPendency?: boolean };

const OPEN_TASK = new Set<Task["status"]>(["aberta", "em_andamento", "aguardando"]);

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------

export async function loadContract(id: string): Promise<Contract> {
  const contract = await getById<Contract>(COLLECTIONS.contracts, id);
  if (!contract) throw new Error("Contrato não encontrado");
  return contract;
}

export async function loadBilling(id: string): Promise<Billing> {
  const billing = await getById<Billing>(COLLECTIONS.billing, id);
  if (!billing) throw new Error("Cobrança não encontrada");
  return billing;
}

/** Contrato da cobrança; null na cobrança sem contrato. */
async function loadBillingContract(billing: Billing): Promise<Contract | null> {
  return billing.contractId ? loadContract(billing.contractId) : null;
}

export async function loadClient(id: string): Promise<Client> {
  const client = await getById<Client>(COLLECTIONS.clients, id);
  if (!client) throw new Error("Cliente do contrato não encontrado");
  return client;
}

/** Remove campos do documento (o `update` de db.ts ignora `undefined`). */
async function clearFields(name: typeof COLLECTIONS.contracts | typeof COLLECTIONS.billing, id: string, fields: string[]): Promise<void> {
  if (fields.length === 0) return;
  const patch: Record<string, unknown> = { updatedAt: nowIso() };
  for (const f of fields) patch[f] = FieldValue.delete();
  await col(name).doc(id).update(patch);
}

/**
 * Cancela na Clicksign o documento de um envio que deixou de valer. Sem confirmação da Clicksign, registra uma nota no
 * contrato com o envelope: os avisos dele passam a ser ignorados, então alguém precisa cancelar lá.
 */
export async function cancelClicksignSend(contract: Pick<Contract, "id" | "number" | "clientId">, send: Pick<Contract, "signatureProvider" | "signatureEnvelopeId" | "signatureDocumentId">, actor: UserRef, why: string): Promise<void> {
  const result = await cancelPreviousClicksignDocument(send);
  if (result === "cancelado") return;
  const finished = result === "finalizado";
  await emitEvent({
    type: "note.added",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: finished ? `O envelope ${send.signatureEnvelopeId} do contrato ${contract.number} já estava finalizado na Clicksign` : `Cancele na Clicksign o envelope ${send.signatureEnvelopeId} do contrato ${contract.number}`,
    description: finished
      ? `${why} Esse envelope já tinha sido finalizado na Clicksign (todos assinaram ou foi finalizado manualmente) e os avisos dele não são mais aplicados ao contrato. Confira na Clicksign antes de seguir.`
      : `${why} A Clicksign não confirmou o cancelamento: cancele o envelope lá para ninguém assinar por ele.`,
    department: "financeiro",
    payload: { contractId: contract.id, envelopeId: send.signatureEnvelopeId, documentId: send.signatureDocumentId, provider: "clicksign", result },
  });
}

type SendFields = Pick<Contract, "signatureProvider" | "signatureEnvelopeId" | "signatureDocumentId" | "signedAt">;

/**
 * Grava o contrato em transação (patch + campos removidos) e devolve o envio de assinatura EM VIGOR no momento da
 * escrita. Quem cancela ou cria versão nova cancela na Clicksign esse envio — não o lido no início, que pode ter sido
 * trocado por um reenvio feito ao mesmo tempo.
 */
export async function writeContractReturningSend(contractId: string, patch: Partial<Contract>, clear: string[] = [], expected?: Contract): Promise<SendFields> {
  const ref = col(COLLECTIONS.contracts).doc(contractId);
  return docdb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = (snap.data() ?? {}) as Partial<Contract>;
    // Alteração decidida sobre a leitura do início: se o envio de assinatura, a versão ou o status mudaram desde então
    // (envio, assinatura ou cancelamento ao mesmo tempo), não grava por cima.
    if (
      expected &&
      ((current.signatureEnvelopeId ?? "") !== (expected.signatureEnvelopeId ?? "") ||
        (current.signedAt ?? "") !== (expected.signedAt ?? "") ||
        current.version !== expected.version ||
        current.status !== expected.status)
    ) {
      throw new Error("O contrato mudou enquanto você editava (foi enviado, assinado ou alterado por outra pessoa). Atualize a página e confira antes de salvar de novo.");
    }
    const write: Record<string, unknown> = { ...stripUndefined(patch as Record<string, unknown>), updatedAt: nowIso() };
    for (const f of clear) write[f] = FieldValue.delete();
    tx.update(ref, write);
    return { signatureProvider: current.signatureProvider, signatureEnvelopeId: current.signatureEnvelopeId, signatureDocumentId: current.signatureDocumentId, signedAt: current.signedAt };
  });
}

/** Próximo número "CT-AAAA-NNNN" no ano corrente: contador transacional (parte do maior número já gravado). */
function nextContractNumber(): Promise<string> {
  return nextNumber("CT", { pad: 4, initFrom: { collection: COLLECTIONS.contracts } });
}

export async function contractBillings(contractId: string): Promise<Billing[]> {
  return listBillingsSwept({ where: [["contractId", "==", contractId]] });
}

/** Itens e condições só mudam enquanto o contrato não foi assinado por todos nem liberado. */
function assertEditable(contract: Contract): void {
  if (contract.status === "liberado") throw new Error("Contrato já liberado não pode ser alterado");
  if (contract.status === "cancelado") throw new Error("Contrato cancelado não pode ser alterado");
  if (isContractSigned(contract)) throw new Error("Contrato já assinado não pode ser alterado. Registre uma pendência se algo precisar mudar.");
}

const VALUES_LOCKED = "Há cobranças geradas, e o contrato que o cliente vai assinar precisa bater com o boleto. Cancele as cobranças em aberto para mudar os valores; se alguma já foi paga, colha a assinatura e faça um aditivo.";

/** Cobrança gerada antes da assinatura: o que muda o valor ou o vencimento fica travado até ela ser cancelada. */
async function assertValuesUnlocked(contractId: string): Promise<void> {
  if (hasLockedValues(await list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", contractId]] }))) throw new Error(VALUES_LOCKED);
}

// ---------------------------------------------------------------------------
// Configuração do gate
// ---------------------------------------------------------------------------

/** Lê o setting "gate_financeiro", criando-o com o padrão na primeira leitura. */
export async function getGateSettings(): Promise<FinanceGateSettings> {
  const docs = await list<Settings>(COLLECTIONS.settings, { where: [["key", "==", GATE_SETTING_KEY]] });
  const value = docs[0]?.value as Partial<FinanceGateSettings> | undefined;
  if (!value) {
    await create<Settings>(
      COLLECTIONS.settings,
      { key: GATE_SETTING_KEY, value: { ...DEFAULT_GATE_SETTINGS }, description: "Critérios do gate financeiro para liberar a implantação." },
      `setting_${GATE_SETTING_KEY}`,
    );
    return { ...DEFAULT_GATE_SETTINGS };
  }
  return {
    exigeContratoAssinado: typeof value.exigeContratoAssinado === "boolean" ? value.exigeContratoAssinado : DEFAULT_GATE_SETTINGS.exigeContratoAssinado,
    exigePagamento: PAYMENT_REQUIREMENTS.includes(value.exigePagamento as FinanceGateSettings["exigePagamento"]) ? (value.exigePagamento as FinanceGateSettings["exigePagamento"]) : DEFAULT_GATE_SETTINGS.exigePagamento,
    permiteExcecaoGestor: typeof value.permiteExcecaoGestor === "boolean" ? value.permiteExcecaoGestor : DEFAULT_GATE_SETTINGS.permiteExcecaoGestor,
  };
}

// ---------------------------------------------------------------------------
// Contrato inicial a partir da oportunidade ganha
// ---------------------------------------------------------------------------

/**
 * Garante um contrato (não cancelado) para a oportunidade ganha. Idempotente: se o módulo de Vendas já
 * criou o contrato, devolve o existente sem emitir nada.
 */
export async function ensureContractForOpportunity(opportunityId: string, actor: UserRef): Promise<Contract | null> {
  const opp = await getById<Opportunity>(COLLECTIONS.opportunities, opportunityId);
  if (!opp || opp.stage !== "ganho") return null;
  const ofOpportunity = await list<Contract>(COLLECTIONS.contracts, { where: [["opportunityId", "==", opp.id]] });
  const existing = ofOpportunity.find((c) => c.status !== "cancelado");
  if (existing) return existing;

  const client = await loadClient(opp.clientId);
  const [contacts, financeManager, proposal] = await Promise.all([
    list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", client.id]] }),
    getDepartmentManager("financeiro"),
    opp.proposalId ? getById<Proposal>(COLLECTIONS.proposals, opp.proposalId) : Promise.resolve(null),
  ]);
  // Fechamento estruturado (D5): o contato responsável da venda vira o signatário principal.
  const closing = opp.closing;
  const chosen = closing?.contactId ? contacts.find((c) => c.id === closing.contactId) : undefined;
  const primary = chosen ?? contacts.find((c) => c.isPrimary) ?? contacts[0];
  // Proposta aceita traz itens com desconto; sem ela, os produtos da oportunidade.
  const items: ProposalItem[] = proposal?.status === "aceita" && proposal.items.length > 0 ? proposal.items : opp.products.map((p) => ({ ...p, discountPct: 0 }));
  const totals = proposalTotals(items);
  // Só vira signatário um e-mail que a assinatura aceita; sem nenhum, o contrato nasce sem signatário do cliente.
  const signerEmail = [primary?.email, opp.billingData?.email, client.email].find((e): e is string => Boolean(e && isSignerEmail(e)));
  const companySigner = companySignerEntry(await getSignatureSettings());
  // Contrato refeito da mesma venda: quem assina é quem foi acertado no último contrato cancelado (com os dados atuais
  // dos contatos), não de novo o contato do fechamento — senão a correção feita no contrato anterior se perde. Só
  // quando o contato do fechamento é o mesmo daquele contrato (venda refechada com outro contato manda) e ele tinha
  // quem assina pelo cliente; a Intercert vem sempre da configuração atual.
  const previous = ofOpportunity
    .filter((c) => c.status === "cancelado" && c.signers.length > 0)
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))[0];
  const reusable = previous && (previous.contactId ?? null) === (primary?.id ?? null) ? reuseSigners(previous.signers, contacts) : [];
  const reused = hasClientSigner(reusable) ? reusable : [];
  const primarySigner: ContractSignerEntry[] = signerEmail
    ? [{ name: primary?.name ?? opp.billingData?.legalName ?? client.legalName, email: signerEmail.trim().toLowerCase(), role: "Contratante", status: "pendente", ...(primary && primary.email && signerEmail === primary.email ? { contactId: primary.id } : {}) }]
    : [];
  const contract = await create<Contract>(COLLECTIONS.contracts, {
    clientId: client.id,
    opportunityId: opp.id,
    proposalId: proposal?.status === "aceita" ? proposal.id : undefined,
    number: await nextContractNumber(),
    version: 1,
    status: "aguardando_contrato",
    items,
    setupTotal: totals.setupTotal,
    monthlyTotal: totals.monthlyTotal,
    hardwareTotal: totals.hardwareTotal,
    // Condições herdadas do fechamento; vendas antigas (sem closing) mantêm os padrões de antes (dia 10, mensal, 12 meses).
    billingDay: closing?.billingDay ?? DEFAULT_CLOSING.billingDay,
    firstDueDate: closing?.firstDueDate,
    recurrence: closing?.recurrence ?? DEFAULT_CLOSING.recurrence,
    termMonths: closing?.termMonths ?? DEFAULT_CLOSING.termMonths,
    signers: withCompanySigner(reused.length > 0 ? reused : primarySigner, companySigner),
    paymentCondition: opp.billingData?.paymentCondition,
    financialStatus: "pendente",
    ownerId: financeManager?.id,
    documentIds: [],
    paymentMethod: closing?.paymentMethod,
    setupInstallments: closing?.setupInstallments,
    implementationRequired: closing?.implementationRequired,
    commercialNotes: closing?.commercialNotes,
    implementationNotes: closing?.implementationNotes,
    saleNumber: opp.saleNumber,
    sellerId: opp.ownerId,
    contactId: primary?.id,
    // Renovação (D26): condições combinadas no fechamento (opcionais).
    autoRenew: closing?.autoRenew,
    renewalTermMonths: closing?.renewalTermMonths,
    readjustment: closing?.readjustment,
    noticeDays: closing?.noticeDays,
    createdBy: actor.id,
  });
  await update<Opportunity>(COLLECTIONS.opportunities, opp.id, { contractId: contract.id });
  await emitEvent({
    type: "contract.created",
    actor,
    clientId: client.id,
    entity: { type: "contract", id: contract.id },
    title: `Contrato ${contract.number} criado (aguardando contrato)${opp.saleNumber ? ` · venda ${opp.saleNumber}` : ""}`,
    description: [
      contract.monthlyTotal > 0 ? `${formatCurrency(contract.monthlyTotal)}/mês` : null,
      contract.setupTotal > 0 ? `adesão ${formatCurrency(contract.setupTotal)}${(contract.setupInstallments ?? 1) > 1 ? ` em ${contract.setupInstallments}x` : ""}` : null,
      `${contract.termMonths} meses`,
      closing ? `vencimento dia ${contract.billingDay}` : null,
      contract.paymentMethod ? SALE_PAYMENT_METHOD_LABELS[contract.paymentMethod] : null,
      closing ? "condições herdadas da venda" : null,
      reused.length > 0 && previous ? `signatários do contrato anterior ${previous.number}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
    department: "financeiro",
    payload: {
      opportunityId: opp.id,
      ownerId: contract.ownerId,
      number: contract.number,
      monthlyTotal: contract.monthlyTotal,
      setupTotal: contract.setupTotal,
      hardwareTotal: contract.hardwareTotal,
      source: "financeiro",
      saleNumber: opp.saleNumber,
      inheritedClosing: Boolean(closing),
      paymentMethod: contract.paymentMethod,
      setupInstallments: contract.setupInstallments,
      billingDay: contract.billingDay,
      termMonths: contract.termMonths,
    },
  });
  return contract;
}

export interface SyncClientProductsOptions {
  /** Aditivo aplicado (D25): produtos ATIVOS também acompanham (valores atualizados; item removido → cancelado com motivo; item novo → criado). */
  amendment?: { number: string; reason: string; effectiveFrom: string };
}

/**
 * Produtos do cliente a partir dos itens EFETIVOS do contrato (D4: depois que o contrato existe, os itens dele
 * são a verdade; valores líquidos de desconto). Idempotente: cria os que faltam (em implantação), atualiza valores
 * dos ainda não ativos e remove os não ativos que saíram do contrato. Produtos ativos, suspensos ou cancelados
 * nunca são tocados (a partir daí quem muda é o CS: churn/upsell) — EXCETO por aditivo aplicado (`options.amendment`):
 * ativos têm os valores atualizados, item removido vira "cancelado" (com motivo) e item novo nasce ativo em contrato
 * liberado (sem projeto de implantação automático); o MRR do cliente é recalculado.
 */
export async function syncClientProductsFromContract(contract: Contract, actor: UserRef, options: SyncClientProductsOptions = {}): Promise<{ products: ClientProduct[]; created: number; updated: number; removed: number; cancelled: number }> {
  const existing = await list<ClientProduct>(COLLECTIONS.clientProducts, { where: [["contractId", "==", contract.id]] });
  const items = contractEffectiveItems(contract);
  const amendment = options.amendment;
  const pendingStatus = new Set<ClientProduct["status"]>(["em_implantacao"]);
  const touchable = (p: ClientProduct) => pendingStatus.has(p.status) || (Boolean(amendment) && p.status === "ativo");
  const used = new Set<string>();
  const products: ClientProduct[] = [];
  let created = 0;
  let updated = 0;
  let removed = 0;
  let cancelled = 0;
  for (const item of items) {
    const match = existing.find((p) => p.productId === item.productId && !used.has(p.id) && p.status !== "cancelado");
    if (match) {
      used.add(match.id);
      const values = { productName: item.productName, quantity: item.quantity, setupValue: item.setupValue, monthlyValue: item.monthlyValue, hardwareValue: item.hardwareValue };
      const differs = (Object.keys(values) as (keyof typeof values)[]).some((k) => match[k] !== values[k]);
      if (touchable(match) && differs) {
        await update<ClientProduct>(COLLECTIONS.clientProducts, match.id, values);
        products.push({ ...match, ...values });
        updated += 1;
      } else products.push(match);
      continue;
    }
    // Item novo por aditivo em contrato liberado: já ativo desde a vigência (nenhum projeto é criado automaticamente).
    const activeNow = Boolean(amendment) && contract.status === "liberado";
    products.push(
      await create<ClientProduct>(COLLECTIONS.clientProducts, {
        clientId: contract.clientId,
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        setupValue: item.setupValue,
        monthlyValue: item.monthlyValue,
        hardwareValue: item.hardwareValue,
        status: activeNow ? "ativo" : "em_implantacao",
        startedAt: activeNow ? dueIso(amendment!.effectiveFrom) : undefined,
        contractId: contract.id,
        createdBy: actor.id,
      }),
    );
    created += 1;
  }
  for (const stale of existing.filter((p) => !used.has(p.id) && p.status !== "cancelado")) {
    if (pendingStatus.has(stale.status)) {
      await remove(COLLECTIONS.clientProducts, stale.id);
      removed += 1;
    } else if (amendment && stale.status === "ativo") {
      await update<ClientProduct>(COLLECTIONS.clientProducts, stale.id, { status: "cancelado", cancelledAt: dueIso(amendment.effectiveFrom), cancelReason: `Aditivo ${amendment.number}: ${amendment.reason}` });
      cancelled += 1;
    }
  }
  // MRR do cliente = soma dos produtos ativos (mesma regra do CS/churn); só recalculado quando um aditivo mexeu em ativos.
  if (amendment && (updated > 0 || cancelled > 0 || created > 0)) {
    const all = await list<ClientProduct>(COLLECTIONS.clientProducts, { where: [["clientId", "==", contract.clientId]] });
    const mrr = round2(all.filter((p) => p.status === "ativo").reduce((s, p) => s + p.monthlyValue, 0));
    await update<Client>(COLLECTIONS.clients, contract.clientId, { mrr });
  }
  return { products, created, updated, removed, cancelled };
}

/**
 * Contrato manual para um cliente existente (venda registrada fora do CRM ou contrato novo de outro objeto). Nasce
 * em "aguardando contrato", com o contato principal como signatário; itens e condições são preenchidos na página do
 * contrato. Para venda ganha no CRM use `ensureContractForOpportunity` (caminho único). Para ALTERAR ou RENOVAR um
 * contrato existente use o aditivo (`src/server/finance/amendments.ts`), nunca um contrato novo.
 */
export async function createManualContract(input: { clientId: string; recurrence: Contract["recurrence"]; termMonths: number; billingDay: number }, actor: UserRef): Promise<Contract> {
  const client = await loadClient(input.clientId);
  const [contacts, financeManager] = await Promise.all([list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", client.id]] }), getDepartmentManager("financeiro")]);
  const primary = contacts.find((c) => c.isPrimary) ?? contacts[0];
  const signerEmail = [primary?.email, client.email].find((e): e is string => Boolean(e && isSignerEmail(e)));
  const companySigner = companySignerEntry(await getSignatureSettings());
  const contract = await create<Contract>(COLLECTIONS.contracts, {
    clientId: client.id,
    number: await nextContractNumber(),
    version: 1,
    status: "aguardando_contrato",
    items: [],
    setupTotal: 0,
    monthlyTotal: 0,
    hardwareTotal: 0,
    billingDay: input.billingDay,
    recurrence: input.recurrence,
    termMonths: input.termMonths,
    signers: withCompanySigner(
      signerEmail
        ? [{ name: primary?.name ?? client.legalName, email: signerEmail.trim().toLowerCase(), role: "Contratante", status: "pendente", ...(primary && primary.email && signerEmail === primary.email ? { contactId: primary.id } : {}) }]
        : [],
      companySigner,
    ),
    financialStatus: "pendente",
    ownerId: financeManager?.id ?? actor.id,
    documentIds: [],
    createdBy: actor.id,
  });
  await emitEvent({
    type: "contract.created",
    actor,
    clientId: client.id,
    entity: { type: "contract", id: contract.id },
    title: `Contrato ${contract.number} criado manualmente (aguardando contrato)`,
    description: `${input.termMonths} meses · vencimento dia ${input.billingDay} · itens a preencher`,
    department: "financeiro",
    payload: { ownerId: contract.ownerId, number: contract.number, monthlyTotal: 0, setupTotal: 0, hardwareTotal: 0, source: "manual" },
  });
  return contract;
}

export interface PartnerSaleContractInput {
  clientId: string;
  /** O item vendido (com o pacote do ERP em `erp`); desconto em `discountPct`. */
  item: ProposalItem;
  /** Quem assina pelo cliente (informado pelo escritório). */
  signer: { name: string; email: string };
  billingDay: number;
  termMonths: number;
  paymentMethod: NonNullable<Contract["paymentMethod"]>;
  /** 1º vencimento (AAAA-MM-DD), opcional: sem ele, o Financeiro decide pelo dia de vencimento. */
  firstDueDate?: string;
  office: { id: string; name: string };
  /** Pessoa do escritório que registrou a venda. */
  sellerName: string;
  notes?: string;
}

/**
 * Venda pelo Portal do Contador (seção 7.9; D9-V1 a D9-V3): o contrato de sempre, sem passar pelo funil — "aguardando
 * contrato", com quem assina pelo cliente e a Intercert da configuração de assinatura, o escritório no contrato
 * (`partnerOfficeId`) e SEM vendedor interno (a comissão é só do escritório). Daí em diante o caminho é o do comercial:
 * a tarefa "Emitir contrato e cobrança" do Financeiro, assinatura, cobrança, liberação e implantação; os produtos do
 * cliente nascem em implantação.
 */
export async function createPartnerSaleContract(input: PartnerSaleContractInput, actor: UserRef): Promise<Contract> {
  const client = await loadClient(input.clientId);
  if (!isSignerEmail(input.signer.email)) throw new Error("E-mail de quem assina pelo cliente inválido");
  if (input.signer.name.trim().length < 2) throw new Error("Informe quem assina pelo cliente");
  if (!Number.isInteger(input.billingDay) || input.billingDay < 1 || input.billingDay > 28) throw new Error("Dia de vencimento entre 1 e 28");
  if (!Number.isInteger(input.termMonths) || input.termMonths < 1 || input.termMonths > 60) throw new Error("Prazo do contrato entre 1 e 60 meses");
  if (input.firstDueDate !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.firstDueDate)) throw new Error("1º vencimento inválido");
    if (input.firstDueDate < todayKey()) throw new Error("O 1º vencimento não pode ser no passado");
  }
  const net = proposalTotals([input.item]);
  if (net.monthlyTotal <= 0 && net.setupTotal <= 0) throw new Error("O item vendido não tem valor");
  const [financeManager, settings] = await Promise.all([getDepartmentManager("financeiro"), getSignatureSettings()]);
  const label = `Venda pelo Portal do Contador · ${input.office.name} (${input.sellerName})`;
  const contract = await create<Contract>(COLLECTIONS.contracts, {
    clientId: client.id,
    number: await nextContractNumber(),
    version: 1,
    status: "aguardando_contrato",
    items: [input.item],
    setupTotal: net.setupTotal,
    monthlyTotal: net.monthlyTotal,
    hardwareTotal: net.hardwareTotal,
    billingDay: input.billingDay,
    firstDueDate: input.firstDueDate ? dueIso(input.firstDueDate) : undefined,
    recurrence: "mensal",
    termMonths: input.termMonths,
    paymentMethod: input.paymentMethod,
    setupInstallments: 1,
    implementationRequired: true,
    signers: withCompanySigner([{ name: input.signer.name.trim(), email: input.signer.email.trim().toLowerCase(), role: "Contratante", status: "pendente" }], companySignerEntry(settings)),
    partnerOfficeId: input.office.id,
    partnerSellerName: input.sellerName,
    financialStatus: "pendente",
    ownerId: financeManager?.id ?? actor.id,
    documentIds: [],
    commercialNotes: input.notes?.trim() ? `${label} · ${input.notes.trim()}` : label,
    createdBy: actor.id,
  });
  await emitEvent({
    type: "contract.created",
    actor,
    clientId: client.id,
    entity: { type: "contract", id: contract.id },
    title: `Contrato ${contract.number} criado pela venda do escritório ${input.office.name} (aguardando contrato)`,
    description: [contract.monthlyTotal > 0 ? `${formatCurrency(contract.monthlyTotal)}/mês` : null, contract.setupTotal > 0 ? `adesão ${formatCurrency(contract.setupTotal)}` : null, `${contract.termMonths} meses`, `vencimento dia ${contract.billingDay}`, input.item.productName].filter(Boolean).join(" · "),
    department: "financeiro",
    payload: { ownerId: contract.ownerId, number: contract.number, monthlyTotal: contract.monthlyTotal, setupTotal: contract.setupTotal, hardwareTotal: contract.hardwareTotal, source: "portal_contador", partnerOfficeId: input.office.id, actorKind: "parceiro" },
  });
  // Produtos do cliente em implantação, como no ganho da venda (o contrato é a fonte).
  await syncClientProductsFromContract(contract, actor);
  // A mesma tarefa do ganho da venda: o Financeiro confere, gera o documento e envia para assinatura (concluída na assinatura).
  const holidays = await getHolidays();
  await createTaskInternal(
    {
      title: `Emitir contrato e cobrança: ${client.tradeName}`,
      description: `${label}. Contrato ${contract.number} aguardando geração do documento e assinatura; assinado por todos, esta tarefa é concluída e nasce a tarefa de gerar cobrança e liberar.`,
      clientId: client.id,
      assigneeId: financeManager?.id,
      departmentId: "financeiro",
      priority: "alta",
      dueAt: addBusinessHours(new Date(), 8, holidays).toISOString(),
      processType: "contract",
      processId: contract.id,
      origin: "evento",
      checklist: ["Conferir dados de faturamento", "Gerar contrato e enviar para assinatura", "Acompanhar a assinatura (registrar com evidência)"],
    },
    actor,
  );
  return contract;
}

export interface SimpleSaleInput {
  clientId: string;
  /** O item vendido (líquido do desconto em `discountPct`; valores totais da linha). */
  item: ProposalItem;
  /** 1º vencimento (AAAA-MM-DD), hoje ou depois. */
  firstDueDate: string;
  paymentMethod: NonNullable<Contract["paymentMethod"]>;
  /** Quem aceitou os termos na compra (o comprador: vira o signatário "assinado" com a evidência do aceite). */
  buyer: { name: string; email: string };
  /** Registro do aceite: quando, quem registrou e por onde ("Interos" ou "Portal do Contador"). */
  acceptance: { at: string; by: UserRef; channelLabel: string };
  /** Vendedor interno (comissão de vendedor); ausente na venda pelo portal. */
  sellerId?: string;
  /** Escritório parceiro que vendeu pelo Portal do Contador (comissão do escritório, seção 7.7). */
  partnerOfficeId?: string;
  /** Referência da origem (ex.: o pedido de certificado), para o envelope do aceite e a auditoria. */
  reference: { type: string; id: string; label: string };
}

/**
 * Venda simples (certificado digital, D1 — docs/portal-contador/03-especificacao.md, seção 7.6): contrato de item único
 * SEM contrato para assinar. O aceite dos termos na compra fica registrado como a assinatura do comprador (manual, com a
 * evidência do aceite), sem signatário da Intercert; a cobrança da adesão sai na hora pelo caminho de sempre
 * (`generateBillings`). A baixa leva o contrato a "pago"; não há liberação (sem projeto de implantação nem produto do
 * cliente).
 */
export async function createSimpleSaleContract(input: SimpleSaleInput, actor: UserRef): Promise<{ contract: Contract; billings: Billing[] }> {
  const client = await loadClient(input.clientId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.firstDueDate)) throw new Error("Vencimento inválido");
  if (input.firstDueDate < todayKey()) throw new Error("O vencimento não pode ser no passado");
  if (!isSignerEmail(input.buyer.email)) throw new Error("E-mail do comprador inválido");
  const net = proposalTotals([input.item]);
  if (net.setupTotal <= 0 || net.monthlyTotal > 0 || net.hardwareTotal > 0) throw new Error("A venda simples é de um item só, com valor de adesão");
  const financeManager = await getDepartmentManager("financeiro");
  const at = input.acceptance.at;
  const evidence = `Aceite dos termos da Intercert na compra (${input.acceptance.channelLabel}), registrado por ${input.acceptance.by.name} em ${formatDate(at)} · ${input.reference.label}`;
  const contract = await create<Contract>(COLLECTIONS.contracts, {
    clientId: client.id,
    number: await nextContractNumber(),
    version: 1,
    status: "assinado",
    saleMode: "venda_simples",
    items: [input.item],
    setupTotal: net.setupTotal,
    monthlyTotal: 0,
    hardwareTotal: 0,
    billingDay: Math.min(28, Math.max(1, Number(input.firstDueDate.slice(8, 10)))),
    // Mesmo formato das condições do contrato (meio-dia UTC): o dia não muda com o fuso de quem vê.
    firstDueDate: dueIso(input.firstDueDate),
    recurrence: "unico",
    termMonths: 12,
    paymentMethod: input.paymentMethod,
    setupInstallments: 1,
    implementationRequired: false,
    signers: [
      {
        name: input.buyer.name,
        email: input.buyer.email.trim().toLowerCase(),
        role: "Comprador (aceite na compra)",
        status: "assinado",
        signedAt: at,
        method: "manual",
        evidence,
        registeredBy: input.acceptance.by.id,
        registeredAt: at,
        party: "contratante",
      },
    ],
    signatureEnvelopeId: `aceite_${input.reference.id}`,
    signedAt: at,
    sellerId: input.sellerId,
    partnerOfficeId: input.partnerOfficeId,
    financialStatus: "pendente",
    ownerId: financeManager?.id ?? actor.id,
    documentIds: [],
    commercialNotes: input.reference.label,
    createdBy: actor.id,
  });
  await emitEvent({
    type: "contract.created",
    actor,
    clientId: client.id,
    entity: { type: "contract", id: contract.id },
    title: `Venda simples ${contract.number}: ${input.item.productName} (${formatCurrency(net.setupTotal)})`,
    description: `Aceite na compra (${input.acceptance.channelLabel}) · ${input.reference.label}`,
    department: "financeiro",
    payload: { ownerId: contract.ownerId, number: contract.number, setupTotal: net.setupTotal, monthlyTotal: 0, hardwareTotal: 0, source: "venda_simples", reference: input.reference, partnerOfficeId: input.partnerOfficeId },
  });
  const billings = await generateBillings(contract.id, actor);
  return { contract: { ...contract, status: "aguardando_pagamento" }, billings };
}

// ---------------------------------------------------------------------------
// Edição: itens, condições, dados de faturamento, signatários
// ---------------------------------------------------------------------------

/**
 * Após o envio para assinatura, qualquer alteração gera nova versão: assinaturas são zeradas e o
 * contrato volta para "aguardando contrato" (precisa ser reenviado). Devolve o patch a aplicar e `announce`, que o
 * chamador roda DEPOIS de gravar (o evento "versão criada" não fica registrado se a gravação for recusada).
 */
async function versionPatchIfSent(contract: Contract, actor: UserRef, reason: string): Promise<{ patch: Partial<Contract>; clear: string[]; versioned: boolean; announce: () => Promise<void> }> {
  if (!contract.signatureEnvelopeId) return { patch: {}, clear: [], versioned: false, announce: async () => undefined };
  const version = contract.version + 1;
  // Snapshot COMPLETO da versão anterior (itens, totais, condições, signatários, hash): o documento ?versao=N
  // renderiza como o contrato estava antes da revisão.
  const entry: ContractVersionEntry = stripUndefined({ version: contract.version, kind: "revisao" as const, at: nowIso(), by: actor.id, reason, envelopeId: contract.signatureEnvelopeId, snapshot: contractSnapshot(contract) });
  // A versão enviada pela Clicksign deixa de valer: o chamador cancela lá DEPOIS de gravar a versão nova
  // (cancelClicksignSend), para o aviso de cancelamento já chegar como "versão antiga".
  const announce = async () => {
    await emitEvent({
      type: "contract.version_created",
      actor,
      clientId: contract.clientId,
      entity: { type: "contract", id: contract.id },
      title: `Contrato ${contract.number} v${version} criado`,
      description: `${reason}. Assinaturas anteriores (v${contract.version}) descartadas; reenvie para assinatura.`,
      department: "financeiro",
      payload: {
        contractId: contract.id,
        fromVersion: contract.version,
        toVersion: version,
        previous: { items: contract.items, setupTotal: contract.setupTotal, monthlyTotal: contract.monthlyTotal, hardwareTotal: contract.hardwareTotal, documentHash: contract.documentHash, envelopeId: contract.signatureEnvelopeId },
      },
    });
  };
  return {
    announce,
    patch: {
      version,
      status: contract.status === "pendencia" ? "pendencia" : "aguardando_contrato",
      signers: contract.signers.map((s) => ({ name: s.name, email: s.email, role: s.role, status: "pendente" as const, ...(s.party ? { party: s.party } : {}) })),
      previousVersions: [...(contract.previousVersions ?? []), entry],
    },
    clear: ["signatureEnvelopeId", "signatureDocumentId", "documentHash", "signedAt", "signedAnnouncedAt", "signedAnnounceClaimAt"],
    versioned: true,
  };
}

export async function updateContractItems(contractId: string, items: ContractItemInput[], actor: UserRef): Promise<{ contract: Contract; versioned: boolean }> {
  const contract = await loadContract(contractId);
  assertEditable(contract);
  await assertValuesUnlocked(contract.id);
  // O pacote do ERP vendido (seção 7.9) não se edita na tela: acompanha o item (pela chave da origem; tela antiga: na
  // ordem do mesmo produto).
  const erpRefs = reattachErpRefs(items, contract.items);
  const normalized: ProposalItem[] = items.map((i, index) => {
    const item: ProposalItem = {
      productId: i.productId,
      productName: i.productName,
      quantity: i.quantity,
      setupValue: round2(i.setupValue),
      monthlyValue: round2(i.monthlyValue),
      hardwareValue: round2(i.hardwareValue),
      discountPct: i.discountPct,
      ...(i.planId ? { planId: i.planId, planName: i.planName } : {}),
    };
    const erp = erpRefs[index];
    return erp ? { ...item, erp } : item;
  });
  const totals = proposalTotals(normalized);
  const version = await versionPatchIfSent(contract, actor, "Itens alterados");
  const patch: Partial<Contract> = { ...version.patch, items: normalized, setupTotal: totals.setupTotal, monthlyTotal: totals.monthlyTotal, hardwareTotal: totals.hardwareTotal };
  const sendAtWrite = await writeContractReturningSend(contract.id, patch, version.clear, contract);
  // Primeiro cancela o envio antigo na Clicksign (já gravado no contrato), depois registra a versão: uma falha ao
  // registrar o evento não deixa o envio antigo assinável.
  if (version.versioned) await cancelClicksignSend(contract, sendAtWrite, actor, "O contrato ganhou uma versão nova (itens alterados).");
  await version.announce();
  const next: Contract = { ...contract, ...patch };
  const audit = auditChanges<Contract>(contract, next, ["items", "setupTotal", "monthlyTotal", "hardwareTotal"]);
  // D4: produtos do cliente acompanham os itens do contrato de venda enquanto não estão ativos.
  const synced = contract.opportunityId || (await list<ClientProduct>(COLLECTIONS.clientProducts, { where: [["contractId", "==", contract.id]] })).length > 0 ? await syncClientProductsFromContract(next, actor) : null;
  // D4: comissões ainda não adquiridas acompanham os itens do contrato (motor v2, idempotente); também a venda do
  // escritório pelo portal, que não tem vendedor (seção 7.9).
  if (contract.sellerId || contract.opportunityId || contract.partnerOfficeId) {
    try {
      const { reconcileContractCommissions } = await import("@/server/commissions/engine");
      await reconcileContractCommissions(contract.id, actor);
    } catch (error) {
      console.error(`[financeiro] falha ao recalcular as comissões do contrato ${contract.id}`, error);
    }
  }
  // Auditoria (D29): contract.updated SEMPRE (também na revisão que gera nova versão, com o número da versão).
  if (hasChanges(audit)) {
    await emitEvent({
      type: "contract.updated",
      actor,
      clientId: contract.clientId,
      entity: { type: "contract", id: contract.id },
      title: `Itens do contrato ${contract.number} atualizados${version.versioned ? ` (v${next.version})` : ""}`,
      description: `${normalized.length} item(ns) · ${formatCurrency(totals.monthlyTotal)}/mês · adesão ${formatCurrency(totals.setupTotal)} · hardware ${formatCurrency(totals.hardwareTotal)}`,
      department: "financeiro",
      payload: { contractId: contract.id, kind: "itens", versioned: version.versioned, version: next.version, totals, ...audit, clientProducts: synced ? { created: synced.created, updated: synced.updated, removed: synced.removed } : null },
    });
  }
  return { contract: next, versioned: version.versioned };
}

const CONDITION_LABELS: Record<string, string> = {
  billingDay: "Dia de vencimento",
  recurrence: "Recorrência",
  termMonths: "Prazo (meses)",
  paymentCondition: "Condição de pagamento",
  firstDueDate: "1º vencimento",
  paymentMethod: "Forma de pagamento",
  setupInstallments: "Parcelas da adesão",
  autoRenew: "Renovação automática",
  renewalTermMonths: "Prazo da renovação",
  readjustment: "Reajuste",
  noticeDays: "Antecedência da renovação",
};

/** Campos de renovação (D26) informados: só entram no patch quando vieram na entrada (contratos antigos continuam sem eles). */
function renewalPatch(input: Pick<UpdateConditionsInput, "autoRenew" | "renewalTermMonths" | "readjustment" | "noticeDays">): Partial<Contract> {
  const patch: Partial<Contract> = {};
  if (input.autoRenew !== undefined) patch.autoRenew = input.autoRenew;
  if (input.renewalTermMonths !== undefined) patch.renewalTermMonths = input.renewalTermMonths;
  if (input.readjustment !== undefined) {
    const r = input.readjustment as ContractReadjustment;
    patch.readjustment = stripUndefined({ type: r.type, percent: r.type === "percentual" ? r.percent : undefined, index: r.type === "indice" ? r.index : undefined, indexName: r.type === "indice" ? r.indexName : undefined });
  }
  if (input.noticeDays !== undefined) patch.noticeDays = input.noticeDays;
  return patch;
}

/** A alteração mexe no que já saiu nas cobranças (vencimento, recorrência, prazo, forma de pagamento, parcelas)? */
function changesBilling(contract: Contract, input: UpdateConditionsInput): boolean {
  return (
    input.billingDay !== contract.billingDay ||
    input.recurrence !== contract.recurrence ||
    input.termMonths !== contract.termMonths ||
    // A data da tela é um dia (AAAA-MM-DD); a do contrato, um instante: comparadas no mesmo formato.
    (input.firstDueDate ? dateKey(dueIso(input.firstDueDate)) : "") !== (contract.firstDueDate ? dateKey(contract.firstDueDate) : "") ||
    Boolean(input.paymentMethod && input.paymentMethod !== contract.paymentMethod) ||
    Boolean(input.setupInstallments && input.setupInstallments !== (contract.setupInstallments ?? 1))
  );
}

export async function updateContractConditions(input: UpdateConditionsInput, actor: UserRef): Promise<{ versioned: boolean }> {
  const contract = await loadContract(input.contractId);
  assertEditable(contract);
  if (changesBilling(contract, input)) await assertValuesUnlocked(contract.id);
  const { normalizeReadjustment } = await import("@/server/finance-registry/indices");
  input = { ...input, readjustment: await normalizeReadjustment(input.readjustment as ContractReadjustment | undefined, contract.readjustment) };
  const version = await versionPatchIfSent(contract, actor, "Condições alteradas");
  const patch: Partial<Contract> = {
    ...version.patch,
    billingDay: input.billingDay,
    recurrence: input.recurrence,
    termMonths: input.termMonths,
    paymentCondition: input.paymentCondition || undefined,
    firstDueDate: input.firstDueDate ? dueIso(input.firstDueDate) : undefined,
    // Campos do fechamento: só mudam quando informados (contratos antigos continuam sem eles).
    ...(input.paymentMethod ? { paymentMethod: input.paymentMethod } : {}),
    ...(input.setupInstallments ? { setupInstallments: input.setupInstallments } : {}),
    ...renewalPatch(input),
  };
  const clear = [...version.clear];
  if (!input.firstDueDate && contract.firstDueDate) clear.push("firstDueDate");
  if (!input.paymentCondition && contract.paymentCondition) clear.push("paymentCondition");
  const sendAtWrite = await writeContractReturningSend(contract.id, patch, clear, contract);
  // Primeiro cancela o envio antigo na Clicksign (já gravado no contrato), depois registra a versão: uma falha ao
  // registrar o evento não deixa o envio antigo assinável.
  if (version.versioned) await cancelClicksignSend(contract, sendAtWrite, actor, "O contrato ganhou uma versão nova (condições alteradas).");
  await version.announce();
  const audit = auditChanges<Contract>(contract, { ...contract, ...patch, firstDueDate: patch.firstDueDate, paymentCondition: patch.paymentCondition }, ["billingDay", "recurrence", "termMonths", "paymentCondition", "firstDueDate", "paymentMethod", "setupInstallments", "autoRenew", "renewalTermMonths", "readjustment", "noticeDays"]);
  // Mesma regra de reajuste com o nome do índice só acrescentado (contrato antigo sem `indexName`): não é mudança.
  if (audit.changes.readjustment && patch.readjustment && sameReadjustmentRule(contract.readjustment, patch.readjustment) && Boolean(contract.readjustment?.pending) === Boolean(patch.readjustment.pending)) delete audit.changes.readjustment;
  // Auditoria (D29): contract.updated SEMPRE (também na revisão que gera nova versão).
  if (hasChanges(audit)) {
    await emitEvent({
      type: "contract.updated",
      actor,
      clientId: contract.clientId,
      entity: { type: "contract", id: contract.id },
      title: `Condições do contrato ${contract.number} atualizadas${version.versioned ? ` (v${version.patch.version})` : ""}`,
      description: describeChanges(audit, CONDITION_LABELS, (field, value) => (value === null ? "—" : field === "firstDueDate" ? formatDate(String(value)) : field === "paymentMethod" ? (SALE_PAYMENT_METHOD_LABELS[value as keyof typeof SALE_PAYMENT_METHOD_LABELS] ?? String(value)) : field === "readjustment" ? describeReadjustment(value as ContractReadjustment) : field === "autoRenew" ? (value ? "sim" : "não") : String(value))) || `Vencimento dia ${input.billingDay} · ${input.termMonths} meses · ${input.recurrence}`,
      department: "financeiro",
      payload: { contractId: contract.id, kind: "condicoes", versioned: version.versioned, version: version.patch.version ?? contract.version, labels: CONDITION_LABELS, billingDay: input.billingDay, termMonths: input.termMonths, recurrence: input.recurrence, firstDueDate: input.firstDueDate ?? null, paymentMethod: input.paymentMethod ?? null, setupInstallments: input.setupInstallments ?? null, ...audit },
    });
  }
  return { versioned: version.versioned };
}

/** Dados de faturamento herdados: oportunidade (billingData) com fallback para o cadastro do cliente. */
export function mergedBillingData(client: Client, opp: Opportunity | null): { legalName?: string; document?: string; email?: string; address: Address; paymentCondition?: string } {
  const b = opp?.billingData;
  const address: Address = { ...(client.address ?? {}), ...Object.fromEntries(Object.entries(b?.address ?? {}).filter(([, v]) => v !== undefined && v !== "")) };
  return { legalName: b?.legalName || client.legalName, document: b?.document || client.document, email: b?.email || client.email, address, paymentCondition: b?.paymentCondition };
}

/**
 * Completa SOMENTE os dados de faturamento que faltam (nada que já veio da venda é sobrescrito).
 * Grava no cliente e em `opportunity.billingData`.
 */
export async function completeBillingData(input: BillingDataInput & { document?: string }, actor: UserRef): Promise<{ filled: string[] }> {
  const contract = await loadContract(input.contractId);
  const client = await loadClient(contract.clientId);
  const opp = contract.opportunityId ? await getById<Opportunity>(COLLECTIONS.opportunities, contract.opportunityId) : null;
  const current = mergedBillingData(client, opp);
  const filled: string[] = [];
  const clientPatch: Partial<Client> = {};
  const billingPatch: NonNullable<Opportunity["billingData"]> = { ...(opp?.billingData ?? {}) };
  // Auditoria (D29): cada campo preenchido entra como "— → valor" (nada é sobrescrito aqui).
  const changes: Record<string, { from: null; to: string }> = {};
  const take = (key: "legalName" | "document" | "email", value: string | undefined, label: string) => {
    if (!value || current[key]) return;
    billingPatch[key] = value;
    if (!client[key]) clientPatch[key] = value;
    filled.push(label);
    changes[key] = { from: null, to: value };
  };
  take("legalName", input.legalName, "razão social");
  take("document", input.document, "CPF/CNPJ");
  take("email", input.email, "e-mail");
  const addressPatch: Address = {};
  for (const [key, label] of [["street", "logradouro"], ["number", "número"], ["district", "bairro"], ["city", "cidade"], ["state", "UF"], ["zip", "CEP"]] as const) {
    const value = input[key]?.trim();
    if (!value || current.address[key]) continue;
    addressPatch[key] = key === "state" ? value.toUpperCase() : value;
    filled.push(label);
    changes[key] = { from: null, to: addressPatch[key]! };
  }
  if (filled.length === 0) throw new Error("Nenhum dado novo: os campos já preenchidos vêm da venda e não são alterados aqui");
  if (Object.keys(addressPatch).length > 0) {
    clientPatch.address = { ...(client.address ?? {}), ...addressPatch };
    billingPatch.address = { ...(billingPatch.address ?? {}), ...addressPatch };
  }
  if (Object.keys(clientPatch).length > 0) await update<Client>(COLLECTIONS.clients, client.id, clientPatch);
  if (opp) await update<Opportunity>(COLLECTIONS.opportunities, opp.id, { billingData: billingPatch });
  await emitEvent({
    type: "client.updated",
    actor,
    clientId: client.id,
    entity: { type: "contract", id: contract.id },
    title: "Dados de faturamento completados pelo Financeiro",
    description: `Preenchido: ${filled.join(", ")}`,
    department: "financeiro",
    payload: { contractId: contract.id, fields: filled, changes },
  });
  return { filled };
}

/** Signatários na auditoria: nome, e-mail e papel (sem evidências). */
function signerView(signers: Contract["signers"]): { name: string; email: string; role: string }[] {
  return signers.map((s) => ({ name: s.name, email: s.email, role: s.role }));
}

export async function addSigner(input: { contractId: string; name: string; email: string; role: string; contactId?: string }, actor: UserRef): Promise<void> {
  const contract = await loadContract(input.contractId);
  assertEditable(contract);
  const email = input.email.trim().toLowerCase();
  if (contract.signers.some((s) => s.email.toLowerCase() === email)) throw new Error("Este e-mail já é signatário do contrato");
  // Com a Clicksign ligada, o que ela recusaria no envio é barrado já aqui (nome e sobrenome, sem números).
  if (clicksignConfigured()) {
    const problem = clicksignSignerNameProblem(input.name);
    if (problem) throw new Error(`Signatário «${input.name.trim()}»: ${problem}`);
  }
  const signers = [...contract.signers, { name: input.name.trim(), email, role: input.role.trim(), status: "pendente" as const, ...(input.contactId ? { contactId: input.contactId } : {}) }];
  await update<Contract>(COLLECTIONS.contracts, contract.id, { signers });
  await emitEvent({
    type: "contract.updated",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `Signatário adicionado ao contrato ${contract.number}`,
    description: `${input.name} (${input.role}) · ${email}`,
    department: "financeiro",
    payload: { contractId: contract.id, kind: "signatarios", email, changes: { signers: { from: signerView(contract.signers), to: signerView(signers) } } },
    timeline: false,
  });
}

/**
 * Signatário escolhido no cadastro: contato do cliente do contrato (com e-mail) ou usuário ativo. É o servidor que
 * resolve nome e e-mail — a tela nunca manda dados soltos.
 */
export async function addSignerFrom(input: { contractId: string; source: "contact" | "user"; id: string; role: string }, actor: UserRef): Promise<void> {
  const contract = await loadContract(input.contractId);
  assertEditable(contract);
  let person: { name: string; email: string; contactId?: string };
  if (input.source === "contact") {
    const contact = await getById<Contact>(COLLECTIONS.contacts, input.id);
    if (!contact || contact.clientId !== contract.clientId) throw new Error("Contato não encontrado neste cliente");
    if (!contact.email) throw new Error(`${contact.name} não tem e-mail cadastrado: informe o e-mail na ficha do cliente`);
    person = { name: contact.name, email: contact.email, contactId: contact.id };
  } else {
    const user = await getById<User>(COLLECTIONS.users, input.id);
    if (!user || user.active === false || !user.email) throw new Error("Usuário não encontrado ou inativo");
    person = { name: user.name, email: user.email };
  }
  // O cadastro aceita e-mails que a assinatura recusa: barrar aqui, senão o signatário entra e depois não pode ser
  // removido, lembrado nem assinado à mão (as actions conferem o e-mail de novo).
  if (!isSignerEmail(person.email)) {
    throw new Error(`${person.name} tem e-mail inválido para assinatura (${person.email.trim()}): corrija na ficha do ${input.source === "contact" ? "cliente" : "usuário"}`);
  }
  await addSigner({ contractId: contract.id, name: person.name, email: person.email, role: input.role, contactId: person.contactId }, actor);
}

/**
 * Contato novo do cliente que já entra como signatário. Tudo é conferido ANTES de gravar (e-mail ainda não
 * signatário, nome aceito pela Clicksign, contrato editável): nada de contato criado com signatário recusado.
 */
export async function addContactAsSigner(
  input: { contractId: string; name: string; email: string; position?: string; phone?: string; document?: string; role: string },
  actor: UserRef,
  department?: DepartmentKey,
): Promise<{ contactId: string }> {
  const contract = await loadContract(input.contractId);
  assertEditable(contract);
  const email = input.email.trim().toLowerCase();
  if (contract.signers.some((s) => s.email.toLowerCase() === email)) throw new Error("Este e-mail já é signatário do contrato");
  if (clicksignConfigured()) {
    const problem = clicksignSignerNameProblem(input.name);
    if (problem) throw new Error(`Signatário «${input.name.trim()}»: ${problem}`);
  }
  const contact = await createContact({ clientId: contract.clientId, name: input.name, email, role: input.position, phone: input.phone, document: input.document }, actor, department);
  await addSigner({ contractId: contract.id, name: contact.name, email, role: input.role, contactId: contact.id }, actor);
  return { contactId: contact.id };
}

/**
 * Corrige nome, e-mail e papel de quem assina (ainda não assinou). `updateContact`: grava a correção também no contato
 * do cliente que é essa pessoa — ou cadastra o contato, se ela ainda não é — e leva a mesma correção aos outros
 * contratos do cliente ainda não enviados. Quem assina pela Intercert é trocado na configuração de Assinaturas.
 * Quem chama confere a permissão de editar contatos quando `updateContact` é true.
 */
export async function editSigner(
  input: { contractId: string; email: string; name: string; newEmail: string; role: string; updateContact: boolean },
  actor: UserRef,
  department?: DepartmentKey,
): Promise<{ contactId?: string; contactCreated: boolean; otherContracts: number }> {
  const contract = await loadContract(input.contractId);
  assertEditable(contract);
  const signer = contract.signers.find((s) => s.email.toLowerCase() === input.email.trim().toLowerCase());
  if (!signer) throw new Error("Signatário não encontrado");
  if (signer.status === "assinado") throw new Error("Quem já assinou não pode ser alterado");
  if (signer.party === "contratada") throw new Error("Quem assina pela Intercert é definido em Financeiro › Assinaturas › Configuração");
  // Já enviado: o documento e a Clicksign têm os dados antigos (o aviso de assinatura chega pelo e-mail enviado).
  if (contract.signatureEnvelopeId) throw new Error("Contrato já enviado para assinatura: remova o signatário, adicione o correto e reenvie");
  const name = input.name.trim();
  const email = input.newEmail.trim().toLowerCase();
  const role = input.role.trim();
  if (!isSignerEmail(email)) throw new Error("E-mail inválido para assinatura");
  if (contract.signers.some((s) => s !== signer && s.email.toLowerCase() === email)) throw new Error("Este e-mail já é signatário do contrato");
  if (clicksignConfigured()) {
    const problem = clicksignSignerNameProblem(name);
    if (problem) throw new Error(`Signatário «${name}»: ${problem}`);
  }
  const contacts = await list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", contract.clientId]] });
  let contact = signerContact(signer, contacts);
  let contactCreated = false;
  let otherContracts = 0;
  if (input.updateContact) {
    const current = signer.email.trim().toLowerCase();
    if (!contact && contacts.filter((c) => (c.email ?? "").trim().toLowerCase() === current).length > 1) {
      throw new Error(`${current} é usado por mais de um contato do cliente: corrija na ficha do cliente ou desmarque «atualizar o contato»`);
    }
    // O e-mail novo não pode ser de OUTRO contato do cliente: seriam duas pessoas com o mesmo e-mail.
    const owner = contacts.find((c) => c.id !== contact?.id && (c.email ?? "").trim().toLowerCase() === email);
    if (owner) throw new Error(`${email} já é o e-mail do contato ${owner.name}: escolha esse contato como signatário`);
    if (contact) {
      const before = contact;
      if (before.name !== name || (before.email ?? "").trim().toLowerCase() !== email) {
        await update<Contact>(COLLECTIONS.contacts, before.id, { name, email });
        await emitEvent({
          type: "client.updated",
          actor,
          clientId: contract.clientId,
          entity: { type: "contact", id: before.id },
          title: `Contato atualizado pelo contrato ${contract.number}: ${name}`,
          description: `${before.name} · ${before.email ?? "sem e-mail"} → ${name} · ${email}`,
          department,
          payload: { contactId: before.id, contractId: contract.id, changes: { name: { from: before.name, to: name }, email: { from: before.email ?? null, to: email } } },
        });
        contact = { ...before, name, email };
        otherContracts = await syncContractSignersFromContact(contact, { name: before.name, email: before.email }, actor, { exceptContractId: contract.id });
      }
    } else {
      contact = await createContact({ clientId: contract.clientId, name, email }, actor, department);
      contactCreated = true;
    }
  }
  // Vínculo só quando o signatário É o contato (nome e e-mail iguais): corrigido só no contrato, fica solto e a próxima
  // edição do contato (ou o contrato refeito) não desfaz a correção.
  const linked = contact && (contact.email ?? "").trim().toLowerCase() === email && samePersonName(contact.name, name) ? contact.id : undefined;
  const signers = contract.signers.map((s) => {
    if (s !== signer) return s;
    const { providerSignerId, contactId: _old, ...rest } = s;
    void _old;
    return { ...rest, name, email, role, ...(linked ? { contactId: linked } : {}), ...(providerSignerId && s.email.toLowerCase() === email ? { providerSignerId } : {}) };
  });
  await update<Contract>(COLLECTIONS.contracts, contract.id, { signers });
  await emitEvent({
    type: "contract.updated",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `Signatário corrigido no contrato ${contract.number}`,
    description: `${signer.name} · ${signer.email} → ${name} · ${email} (${role})${input.updateContact ? (contactCreated ? " · cadastrado como contato do cliente" : " · contato do cliente atualizado") : ""}`,
    department: "financeiro",
    payload: { contractId: contract.id, kind: "signatarios", email, changes: { signers: { from: signerView(contract.signers), to: signerView(signers) } } },
    timeline: false,
  });
  return { contactId: linked, contactCreated, otherContracts };
}

/**
 * Contato do cliente editado: os contratos do cliente ainda não enviados para assinatura passam a ter o nome e o
 * e-mail novos em quem é esse contato. Contrato já enviado fica como está (mudar quem assina exige reenviar).
 * Devolve quantos contratos mudaram.
 */
export async function syncContractSignersFromContact(
  contact: Pick<Contact, "id" | "clientId" | "name" | "email">,
  previous: { name?: string; email?: string },
  actor: UserRef,
  opts: { exceptContractId?: string } = {},
): Promise<number> {
  const contracts = await list<Contract>(COLLECTIONS.contracts, { where: [["clientId", "==", contact.clientId]] });
  let count = 0;
  for (const c of contracts) {
    if (c.id === opts.exceptContractId || c.status === "cancelado" || c.status === "liberado" || c.signatureEnvelopeId || isContractSigned(c)) continue;
    const { signers, changed } = syncSignersFromContact(c.signers, contact, previous);
    if (changed.length === 0) continue;
    await update<Contract>(COLLECTIONS.contracts, c.id, { signers });
    count++;
    await emitEvent({
      type: "contract.updated",
      actor,
      clientId: c.clientId,
      entity: { type: "contract", id: c.id },
      title: `Signatário do contrato ${c.number} atualizado pelo cadastro do contato`,
      description: changed.map((x) => `${x.from.name} · ${x.from.email} → ${x.to.name} · ${x.to.email}`).join("; "),
      department: "financeiro",
      payload: { contractId: c.id, kind: "signatarios", contactId: contact.id, changes: { signers: { from: signerView(c.signers), to: signerView(signers) } } },
      timeline: false,
    });
  }
  return count;
}

/**
 * CPF de quem assina pelo cliente, informado no próprio contrato (painel de pendências do modelo). Grava no contato que
 * É essa pessoa — a mesma regra do documento (`resolveClientRepresentative`: e-mail e nome) — ou, se ela ainda não é
 * contato do cliente, cadastra o contato com nome, e-mail e CPF. Nunca grava em outra pessoa: recusa se quem assina
 * mudou desde que a tela abriu (`expected`), se o caso é ambíguo, se o contato já tem outro CPF (trocar CPF é na ficha
 * do contato) ou se o "signatário" tem o nome da empresa.
 */
export async function setRepresentativeDocument(
  input: { contractId: string; document: string; expected: { name: string; email: string } },
  actor: UserRef,
  department?: DepartmentKey,
): Promise<{ contactId: string; created: boolean; name: string }> {
  const contract = await loadContract(input.contractId);
  assertEditable(contract);
  const cpf = input.document.replace(/\D/g, "");
  if (!isValidCpf(cpf)) throw new Error("CPF inválido");
  const [contacts, client, opportunity] = await Promise.all([
    list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", contract.clientId]] }),
    getById<Client>(COLLECTIONS.clients, contract.clientId),
    contract.opportunityId ? getById<Opportunity>(COLLECTIONS.opportunities, contract.opportunityId) : Promise.resolve(null),
  ]);
  // A mesma regra (e os mesmos dados do cliente) da prontidão e do documento.
  const billing: { legalName?: string; document?: string } = client ? mergedBillingData(client, opportunity) : {};
  const { signer, contact, fromClient, ambiguous, otherName } = resolveRepresentativeDocument(
    contract.signers,
    contacts,
    { legalName: client?.legalName, tradeName: client?.tradeName },
    { legalName: billing.legalName, document: billing.document },
  );
  if (!signer) throw new Error("O contrato ainda não tem quem assina pelo cliente: adicione o signatário primeiro");
  if (signer.email.trim().toLowerCase() !== input.expected.email.trim().toLowerCase() || !samePersonName(signer.name, input.expected.name)) {
    throw new Error(`Quem assina pelo cliente mudou (agora é ${signer.name}): recarregue a página e confira antes de informar o CPF`);
  }
  if (ambiguous === "nome") throw new Error(`${signer.email} é usado por mais de um contato do cliente e nenhum se chama ${signer.name}: corrija nos contatos do cliente`);
  if (ambiguous === "outro_nome") throw new Error(`${signer.email} é o e-mail do contato ${otherName}, não de ${signer.name}: confira o signatário ou os contatos do cliente`);
  if (ambiguous === "cpf") throw new Error(`Há contatos ${signer.name} duplicados com CPFs diferentes: corrija nos contatos do cliente`);
  if (ambiguous === "empresa") throw new Error(`Quem assina pelo cliente está com o nome do cliente (${signer.name}): se for a empresa, escolha como signatário a pessoa que assina; se for uma pessoa, informe o CPF no cadastro do contato (ou nos dados do cliente, se for pessoa física)`);
  if (fromClient) throw new Error(`${signer.name} é o próprio cliente: o CPF já vem dos dados do cliente`);
  if (contact) {
    if (contact.document === cpf) return { contactId: contact.id, created: false, name: contact.name };
    if (contact.document) throw new Error(`${contact.name} já tem CPF no cadastro: para trocar, edite o contato do cliente`);
    await update<Contact>(COLLECTIONS.contacts, contact.id, { document: cpf });
    await emitEvent({
      type: "client.updated",
      actor,
      clientId: contract.clientId,
      entity: { type: "contact", id: contact.id },
      title: `CPF de ${contact.name} informado no contrato ${contract.number}`,
      department,
      // Sem o CPF no histórico (dado pessoal): só que foi informado e onde.
      payload: { contactId: contact.id, contractId: contract.id },
    });
    return { contactId: contact.id, created: false, name: contact.name };
  }
  const created = await createContact({ clientId: contract.clientId, name: signer.name, email: signer.email, document: cpf }, actor, department);
  return { contactId: created.id, created: true, name: created.name };
}

export async function removeSigner(input: { contractId: string; email: string }, actor: UserRef): Promise<void> {
  const contract = await loadContract(input.contractId);
  assertEditable(contract);
  const signer = contract.signers.find((s) => s.email.toLowerCase() === input.email.toLowerCase());
  if (!signer) throw new Error("Signatário não encontrado");
  if (signer.status === "assinado") throw new Error("Não é possível remover quem já assinou");
  const signers = contract.signers.filter((s) => s !== signer);
  await update<Contract>(COLLECTIONS.contracts, contract.id, { signers });
  await emitEvent({
    type: "contract.updated",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `Signatário removido do contrato ${contract.number}`,
    description: `${signer.name} · ${signer.email}`,
    department: "financeiro",
    payload: { contractId: contract.id, kind: "signatarios", email: signer.email, changes: { signers: { from: signerView(contract.signers), to: signerView(signers) } } },
    timeline: false,
  });
}

// ---------------------------------------------------------------------------
// Assinatura: documento gerado no INTEROS + assinatura registrada com evidência
// ---------------------------------------------------------------------------

/** Mensagem única com as pendências do modelo: o que preencher no cadastro e o que ligar no modelo. */
function documentGapsMessage(templateName: string, gaps: TemplateDataGap[]): string {
  const data = gaps.filter((g) => g.reason === "sem_dado").map((g) => g.label);
  const unbound = gaps.filter((g) => g.reason === "sem_ligacao").map((g) => `{{${g.variable}}}`);
  const later = gaps.filter((g) => g.reason === "apos_liberacao").map((g) => `{{${g.variable}}}`);
  const parts = [
    data.length ? `preencha no cadastro: ${data.join(", ")}` : "",
    unbound.length ? `ligue no modelo: ${unbound.join(", ")}` : "",
    later.length ? `use texto fixo no modelo (o dado só existe depois da liberação): ${later.join(", ")}` : "",
  ].filter(Boolean);
  return `O modelo «${templateName}» ainda tem dados em aberto — ${parts.join("; ")}. O contrato só é gerado completo.`;
}

/**
 * Gera o documento do contrato para assinatura: hash SHA-256 do conteúdo, identificador do documento e
 * status "aguardando assinatura". Sem provedor de assinatura conectado (situação atual) o envio ao cliente é
 * MANUAL (e-mail/WhatsApp do usuário, com o PDF salvo de /financeiro/contratos/[id]/documento).
 */
export async function sendForSignature(contractId: string, actor: UserRef): Promise<Contract> {
  const contract = await loadContract(contractId);
  assertEditable(contract);
  if (contract.items.length === 0) throw new Error("Adicione pelo menos um item antes de gerar o documento do contrato");
  if (contract.signers.length === 0) throw new Error("Adicione pelo menos um signatário antes de gerar o documento do contrato");
  const client = await loadClient(contract.clientId);
  // Quem assina pela Intercert (configuração) e o modelo do documento ficam fixados agora: entram no hash.
  const [settings, template] = await Promise.all([getSignatureSettings(), templateForContract(contract)]);
  const signers = withCompanySigner(contract.signers, companySignerEntry(settings)).map((s) => ({ name: s.name, email: s.email, role: s.role, status: "pendente" as const, ...(s.party ? { party: s.party } : {}) }));
  const documentTemplate = template ? await documentTemplateSnapshot(template) : undefined;
  // O documento enviado usa o MESMO modelo que fica gravado: sem modelo agora, o antigo não vai junto.
  const { documentTemplate: _previousTemplate, ...withoutTemplate } = contract;
  void _previousTemplate;
  const toSend: Contract = { ...withoutTemplate, signers, ...(documentTemplate ? { documentTemplate } : {}) };
  // Modelo com variável sem dado (cadastro) ou sem ligação (modelo): o documento sairia com lacuna; não vai assim.
  // Import tardio: contract-document → queries → service formariam ciclo na carga do módulo.
  const { contractDocumentData } = await import("./contract-document");
  const document = await contractDocumentData(contract.id, toSend);
  if (document?.gaps.length) throw new Error(documentGapsMessage(documentTemplate?.name ?? "do contrato", document.gaps));
  const provider = activeSignatureProvider();
  // O documento já calculado vai junto: o provedor não relê o contrato inteiro para montar o PDF/Word.
  const envelope = await provider.createEnvelope(toSend, client.tradeName, document ?? undefined);
  const manual = envelope.provider === "manual";
  const signerIds = envelope.signerIds ?? {};
  const sentSigners = signers.map((s) => (signerIds[s.email.toLowerCase()] ? { ...s, providerSignerId: signerIds[s.email.toLowerCase()] } : s));
  const patch: Partial<Contract> = {
    status: contract.status === "pendencia" ? "pendencia" : "aguardando_assinatura",
    signatureProvider: envelope.provider,
    signatureEnvelopeId: envelope.envelopeId,
    documentHash: envelope.documentHash,
    signers: sentSigners,
    ...(documentTemplate ? { documentTemplate } : {}),
    ...(envelope.documentId ? { signatureDocumentId: envelope.documentId } : {}),
  };
  // Gravação em transação, relendo o contrato: se ele foi assinado ou reenviado enquanto o envio era criado (um aviso
  // da Clicksign do envio anterior, outra pessoa), o envio novo é desfeito em vez de sobrescrever o que aconteceu.
  const ref = col(COLLECTIONS.contracts).doc(contract.id);
  const conflict = await docdb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.data() as Contract | undefined;
    const changed =
      !current ||
      (current.signatureEnvelopeId ?? "") !== (contract.signatureEnvelopeId ?? "") ||
      (current.signedAt ?? "") !== (contract.signedAt ?? "") ||
      current.version !== contract.version ||
      current.status === "cancelado" ||
      current.status === "liberado" ||
      // Conteúdo (itens, valores, condições, signatários) mudou: o documento enviado não é mais o do contrato.
      JSON.stringify(contractSnapshot({ ...current, id: contract.id } as Contract)) !== JSON.stringify(contractSnapshot(contract));
    if (changed) return true;
    const write: Record<string, unknown> = { ...stripUndefined(patch), updatedAt: nowIso() };
    // Sempre limpa (FieldValue.delete em campo ausente não faz nada): não depende da leitura do início.
    for (const f of ["signedAt", "signedAnnouncedAt", "signedAnnounceClaimAt"]) write[f] = FieldValue.delete();
    if (!documentTemplate) write.documentTemplate = FieldValue.delete();
    if (!envelope.documentId) write.signatureDocumentId = FieldValue.delete();
    tx.update(ref, write);
    return false;
  });
  if (conflict) {
    if (envelope.provider === "clicksign") {
      await cancelClicksignSend(contract, { signatureProvider: "clicksign", signatureEnvelopeId: envelope.envelopeId, signatureDocumentId: envelope.documentId }, actor, "O contrato mudou enquanto o envio era criado e o envio novo foi desfeito no INTEROS.");
    }
    throw new Error("O contrato mudou durante o envio (foi assinado, reenviado, alterado ou cancelado). Atualize a página e confira antes de enviar de novo.");
  }
  // Documento do envio anterior pela Clicksign deixa de valer: cancela lá (melhor esforço) DEPOIS de gravar o envio
  // novo, para os avisos do anterior já chegarem como "envio anterior".
  if (contract.signatureEnvelopeId && contract.signatureEnvelopeId !== envelope.envelopeId) await cancelClicksignSend(contract, contract, actor, "O contrato foi reenviado para assinatura.");
  await emitEvent({
    type: "contract.sent_for_signature",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: manual
      ? `Documento do contrato ${contract.number} v${contract.version} gerado para assinatura`
      : `Contrato ${contract.number} v${contract.version} enviado para assinatura`,
    description: manual
      ? `Aguardando assinatura — envio manual ao cliente. ${signers.length} signatário(s): ${signers.map((s) => s.name).join(", ")} · documento ${envelope.envelopeId}`
      : `${signers.length} signatário(s): ${signers.map((s) => s.name).join(", ")} · envelope ${envelope.envelopeId}${envelope.notified === false ? " · o e-mail com o pedido de assinatura falhou: use «Reenviar lembrete»" : ""}`,
    department: "financeiro",
    payload: { contractId: contract.id, envelopeId: envelope.envelopeId, provider: envelope.provider, method: manual ? "manual" : "provedor", documentHash: envelope.documentHash, signers: signers.map((s) => s.email), version: contract.version, ...auditChanges<Contract>(contract, { ...contract, ...patch }, ["status", "documentHash"]) },
  });
  return { ...contract, ...patch };
}

/**
 * Registra a assinatura de um signatário feita fora do sistema (papel, provedor externo, aceite por e-mail).
 * Exige evidência: URL do documento assinado ou descrição, e a data. Grava signedAt, evidence e method
 * "manual" no signatário; quando todos assinaram, o contrato fica assinado (o hash é o do conteúdo gerado).
 */
export async function registerManualSignature(input: ManualSignatureInput, actor: UserRef): Promise<{ allSigned: boolean }> {
  const contract = await loadContract(input.contractId);
  if (!contract.signatureEnvelopeId) throw new Error("Gere o documento do contrato para assinatura antes de registrar assinaturas");
  if (contract.status === "liberado" || contract.status === "cancelado") throw new Error("Contrato encerrado");
  const signer = contract.signers.find((s) => s.email.toLowerCase() === input.email.toLowerCase());
  if (!signer) throw new Error("Signatário não encontrado");
  if (signer.status === "assinado") throw new Error(`${signer.name} já assinou`);
  const evidenceUrl = input.evidenceUrl?.trim() || undefined;
  const description = input.description?.trim() || undefined;
  if (!evidenceUrl && !description) throw new Error("Informe a evidência: link do documento assinado ou uma descrição");
  const signedAt = dueIso(input.signedAt);
  if (dateKey(signedAt) > dateKey(new Date())) throw new Error("A data da assinatura não pode ser futura");
  const now = nowIso();
  const evidence = [description, evidenceUrl].filter(Boolean).join(" · ");
  const signers: ContractSignerEntry[] = contract.signers.map((s) =>
    s === signer ? { ...s, status: "assinado" as const, signedAt, method: "manual" as const, evidence, evidenceUrl, registeredBy: actor.id, registeredAt: now } : s,
  );
  const done = signers.every((s) => s.status === "assinado");
  // O hash identifica o conteúdo assinado: recalculado do contrato (o mesmo gerado no documento).
  const documentHash = contract.documentHash ?? contractDocumentHash(contract);
  const patch: Partial<Contract> = { signers, documentHash };
  if (done) {
    patch.signedAt = signers.map((s) => s.signedAt ?? "").sort().pop() || signedAt;
    // Cobrado antes da assinatura: já segue para o pagamento, não volta para "gerar cobranças".
    if (contract.status !== "pendencia") patch.status = deriveContractStatus({ ...contract, signers }, ...(await Promise.all([contractBillings(contract.id), getGateSettings()])));
    // Reserva o anúncio: um aviso da Clicksign chegando agora não anuncia junto (ver ensureSignedAnnounced).
    patch.signedAnnounceClaimAt = now;
  }
  await update<Contract>(COLLECTIONS.contracts, contract.id, patch);
  if (evidenceUrl) {
    await addContractDocument({ contractId: contract.id, name: `Evidência de assinatura — ${signer.name} (${contract.number} v${contract.version})`, url: evidenceUrl, category: "Contrato assinado" }, actor);
  }
  await emitEvent({
    type: "note.added",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `${signer.name} assinou o contrato ${contract.number} (registro manual)`,
    description: `${signer.role} · ${signer.email} · assinado em ${formatDate(signedAt)} · evidência: ${evidence}`,
    department: "financeiro",
    payload: { contractId: contract.id, email: signer.email, method: "manual", evidence, evidenceUrl, signedAt, documentHash, envelopeId: contract.signatureEnvelopeId, changes: { signer: { from: `${signer.name}: pendente`, to: `${signer.name}: assinado em ${formatDate(signedAt)}` } } },
  });
  if (done) await announceContractSigned(contract, patch, { method: "manual", signerCount: signers.length, documentHash }, actor);
  return { allSigned: done };
}

/**
 * Todos assinaram: o contrato assinado entra nos documentos do cliente (conta para o gate da jornada) e sai o evento
 * contract.signed (cobranças, projeto de implantação, notificações). Usado pelo registro manual, pelo aviso da
 * Clicksign e pelo contrato assinado fora ("externo": o arquivo anexado já é o documento); `patch` é o que acabou de
 * ser gravado no contrato (status/signedAt).
 */
export async function announceContractSigned(
  contract: Contract,
  patch: Partial<Contract>,
  input: { method: "manual" | "provedor" | "externo"; signerCount: number; documentHash: string },
  actor: UserRef,
): Promise<void> {
  const { documentHash } = input;
  const provider = input.method === "provedor";
  const outside = input.method === "externo";
  if (!outside) {
    await addContractDocument(
      {
        contractId: contract.id,
        name: `Contrato ${contract.number} v${contract.version} assinado${provider ? " (Clicksign)" : ""} · ${contract.signatureEnvelopeId} · ${documentHash.slice(0, 19)}`,
        // Pela Clicksign: o PDF assinado (com o registro das assinaturas); manual: o documento gerado pelo INTEROS.
        url: provider ? `/api/financeiro/contratos/${contract.id}/assinado` : `/financeiro/contratos/${contract.id}/documento`,
        category: "Contrato assinado",
      },
      actor,
    );
  }

  await emitEvent({
    type: "contract.signed",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: outside ? `Contrato ${contract.number} já assinado fora do INTEROS` : `Contrato ${contract.number} assinado por todos`,
    description: outside
      ? `Arquivo assinado anexado: ${contract.signedOutside?.fileName ?? "—"}${patch.signedAt ? ` · assinado em ${formatDate(patch.signedAt)}` : ""}${contract.signedOutside?.note ? ` · ${contract.signedOutside.note}` : ""}`
      : provider
      ? `${input.signerCount} assinatura(s) confirmada(s) pela Clicksign · hash ${documentHash.slice(0, 19)}…`
      : `${input.signerCount} assinatura(s) registrada(s) com evidência · hash ${documentHash.slice(0, 19)}…`,
    department: "financeiro",
    payload: { contractId: contract.id, signedAt: patch.signedAt, envelopeId: contract.signatureEnvelopeId, documentHash, ownerId: contract.ownerId, method: input.method, ...auditChanges<Contract>(contract, { ...contract, ...patch }, ["status", "signedAt"]) },
  });
  // Marca o anúncio deste envio (um aviso atrasado da Clicksign não anuncia de novo).
  await update<Contract>(COLLECTIONS.contracts, contract.id, { signedAnnouncedAt: nowIso() });
}

/**
 * Lembrete de assinatura. Com e-mail conectado (Resend) envia de fato; senão registra o lembrete que o
 * usuário enviou pelo próprio e-mail (link mailto na tela).
 */
export async function sendSignatureReminder(contractId: string, email: string, actor: UserRef): Promise<{ delivered: boolean; manual: boolean }> {
  const contract = await loadContract(contractId);
  if (!contract.signatureEnvelopeId) throw new Error("O documento do contrato ainda não foi gerado para assinatura");
  const signer = contract.signers.find((s) => s.email.toLowerCase() === email.toLowerCase());
  if (!signer) throw new Error("Signatário não encontrado");
  if (signer.status === "assinado") throw new Error(`${signer.name} já assinou`);
  // Enviado pela Clicksign: o lembrete sai por ela (e-mail com o link de assinatura).
  if (contract.signatureProvider === "clicksign" && clicksignConfigured()) {
    const r = await clicksignSignatureProvider.sendReminder(contract, signer.email);
    await recordCommunication({ clientId: contract.clientId, channel: "email", direction: "saida", userId: actor.id, entityType: "contract", entityId: contract.id, body: r.message, templateKey: "lembrete_assinatura", status: "enviada", provider: "outro", createdBy: actor.id });
    await emitEvent({ type: "notification.sent", actor, clientId: contract.clientId, entity: { type: "contract", id: contract.id }, title: `Lembrete de assinatura enviado pela Clicksign para ${signer.name}`, description: `Contrato ${contract.number} · ${signer.email}`, department: "financeiro", payload: { contractId: contract.id, email: signer.email, channel: "clicksign", manual: false, delivered: true } });
    return { delivered: true, manual: false };
  }
  const reminder = await getSignatureProvider().sendReminder(contract, signer.email);
  let sent: Awaited<ReturnType<typeof sendEmail>> | null = null;
  if (isConnected("email")) {
    sent = await sendEmail({
      to: signer.email,
      subject: `Contrato ${contract.number} aguardando sua assinatura`,
      text: `Olá, ${signer.name.split(" ")[0]}!\n\nO contrato ${contract.number} (versão ${contract.version}) da Intercert aguarda a sua assinatura. Código de integridade do documento: ${contract.documentHash ?? "—"}.\n\nQualquer dúvida, responda este e-mail.`,
    });
  }
  const manual = sent === null;
  await recordCommunication({
    clientId: contract.clientId,
    channel: "email",
    direction: "saida",
    userId: actor.id,
    entityType: "contract",
    entityId: contract.id,
    body: reminder.message,
    templateKey: "lembrete_assinatura",
    ...(sent ? { status: sent.ok ? "enviada" : "falha", provider: "resend", externalId: sent.ok ? sent.externalId : undefined } : MANUAL),
    createdBy: actor.id,
  });
  await emitEvent({
    type: "notification.sent",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: manual ? `Lembrete de assinatura enviado manualmente para ${signer.name}` : `Lembrete de assinatura enviado para ${signer.name}`,
    description: `Contrato ${contract.number} · ${signer.email}${manual ? " · enviado pelo e-mail do usuário (registro manual)" : sent?.ok ? "" : " · falha no envio"}`,
    department: "financeiro",
    payload: { contractId: contract.id, email: signer.email, channel: "email", manual, delivered: sent?.ok ?? false },
  });
  return { delivered: sent?.ok ?? false, manual };
}

// ---------------------------------------------------------------------------
// Cobranças e pagamentos
// ---------------------------------------------------------------------------

/** O que «Gerar cobranças» criaria agora para o contrato, ou por que não dá (a mesma regra na prévia do lote e na geração). */
export function planContractBillings(contract: Contract, billings: readonly Billing[]): { ok: true; firstDueDate: string; drafts: BillingDraft[] } | { ok: false; problem: string } {
  if (contract.status === "cancelado") return { ok: false, problem: "Contrato cancelado" };
  if (!isContractSigned(contract) && !contract.billingBeforeSignature) return { ok: false, problem: "Gere as cobranças depois que todos assinarem o contrato ou libere a cobrança antes da assinatura" };
  if (billings.some((b) => b.status !== "cancelada")) return { ok: false, problem: "As cobranças deste contrato já foram geradas" };
  const firstDueDate = contract.firstDueDate ?? defaultFirstDueDate(contract.billingDay);
  const drafts = buildBillingPlan(contract, firstDueDate);
  if (drafts.length === 0) return { ok: false, problem: "O contrato não tem valores a cobrar" };
  return { ok: true, firstDueDate, drafts };
}

export async function generateBillings(contractId: string, actor: UserRef): Promise<Billing[]> {
  const contract = await loadContract(contractId);
  const plan = planContractBillings(contract, await list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", contract.id]] }));
  if (!plan.ok) throw new Error(plan.problem);
  const { firstDueDate, drafts } = plan;

  const now = nowIso();
  // D20/2b-2c: a geração não fala com o provedor de cobrança. Com ele conectado, a cobrança nasce "emissao_agendada"
  // e o boleto vai ao banco N dias antes do vencimento (bank-emission.ts); sem ele, "aguardando emissão manual" (o
  // boleto é emitido no banco/ERP e registrado com "Registrar boleto").
  const chargeStatus = initialChargeStatus();
  const writes = drafts.map((d) => ({ id: newId(COLLECTIONS.billing), data: { ...d, organizationId: contract.organizationId, createdAt: now, updatedAt: now, createdBy: actor.id, chargeStatus } as Record<string, unknown> }));
  await batchSet(writes.map((w) => ({ collection: COLLECTIONS.billing, id: w.id, data: w.data })));
  const created = writes.map((w) => ({ ...w.data, id: w.id }) as Billing);

  // Relido: sem esperar a assinatura, ela pode ter chegado enquanto as cobranças eram gravadas.
  const [settings, current] = await Promise.all([getGateSettings(), loadContract(contract.id)]);
  const status = current.status === "pendencia" ? "pendencia" : deriveContractStatus(current, created, settings);
  await update<Contract>(COLLECTIONS.contracts, contract.id, { status, firstDueDate });

  const total = created.reduce((s, b) => s + b.amount, 0);
  const count = (type: Billing["type"]) => created.filter((b) => b.type === type).length;
  await emitEvent({
    type: "billing.created",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `${created.length} cobrança(s) geradas para o contrato ${contract.number}${isContractSigned(current) ? "" : " antes da assinatura"}`,
    description: [
      count("setup") ? `adesão ${formatCurrency(contract.setupTotal)}` : null,
      count("hardware") ? `hardware ${formatCurrency(contract.hardwareTotal)}` : null,
      count("mensalidade") ? `${count("mensalidade")} mensalidade(s)` : null,
      `1º vencimento ${formatDate(firstDueDate)}`,
      `total ${formatCurrency(total)}`,
    ]
      .filter(Boolean)
      .join(" · "),
    department: "financeiro",
    payload: { contractId: contract.id, billingIds: created.map((b) => b.id), total, firstDueDate },
  });
  return created;
}

// ---------------------------------------------------------------------------
// Cobrança recorrente (D24b): próximas mensalidades com ids determinísticos (idempotente)
// ---------------------------------------------------------------------------

/** Cria a cobrança com id determinístico; se o id já existe (cobrança anterior cancelada com o mesmo número), usa o sufixo _r2, _r3… */
export async function createBillingWithDeterministicId(contractId: string, draft: BillingDraft, extra: Record<string, unknown>): Promise<{ billing: Billing; created: boolean }> {
  for (let attempt = 1; attempt <= 20; attempt++) {
    const id = billingDocId(contractId, draft.type, draft.installment ?? 1, attempt);
    const r = await createIfAbsent<Billing>(COLLECTIONS.billing, id, { ...(draft as Omit<Billing, "id" | "organizationId" | "createdAt" | "updatedAt">), ...(extra as Partial<Billing>) });
    if (r.created) return { billing: r.doc, created: true };
    // Já existe uma cobrança viva com este id e a mesma parcela: nada a criar (execução repetida).
    if (r.doc.status !== "cancelada" && r.doc.type === draft.type && (r.doc.installment ?? 1) === (draft.installment ?? 1)) return { billing: r.doc, created: false };
  }
  throw new Error(`Não foi possível reservar um id para a cobrança ${draft.type} ${draft.installment ?? 1} do contrato ${contractId}`);
}

export interface GenerateNextBillingsOptions {
  /** Quantidade fixa de meses a gerar (renovação); sem ela, vale o horizonte rolante (setting financeiro_alertas) ou o prazo do contrato. */
  months?: number;
  horizonMonths?: number;
  reason?: string;
  emit?: boolean;
  source?: "manual" | "horizonte" | "renovacao";
}

export interface GenerateNextBillingsResult {
  created: Billing[];
  /** Parcelas já existentes que a execução encontrou (idempotência). */
  skipped: number;
  fromInstallment?: number;
  toInstallment?: number;
}

/**
 * Próximas mensalidades do contrato (D24b), idempotente: ids determinísticos `bill_<contractId>_m<n>` via createIfAbsent;
 * cobranças antigas com id aleatório continuam valendo — a maior parcela existente define o próximo número.
 * Provedor de cobrança só é chamado quando conectado. Emite `billing.created` quando cria algo.
 */
export async function generateNextBillings(contractId: string, actor: UserRef, options: GenerateNextBillingsOptions = {}): Promise<GenerateNextBillingsResult> {
  const contract = await loadContract(contractId);
  if (contract.status === "cancelado") throw new Error("Contrato cancelado não recebe novas cobranças");
  if (contract.recurrence === "unico" || contract.monthlyTotal <= 0) throw new Error("O contrato não tem mensalidade recorrente");
  const billings = await list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", contract.id]] });
  const { billing: last, installment: max } = lastRecurringBilling(billings);
  if (!last || max <= 0) throw new Error("Gere as cobranças do contrato (adesão e mensalidades do prazo) antes de estender o plano");
  const horizonMonths = options.horizonMonths ?? (await getFinanceAlertSettings()).horizonteCobrancasMeses;
  const pending = pendingRecurringInstallments(contract, billings, { horizonMonths, months: options.months });
  if (pending.length === 0) return { created: [], skipped: 0 };
  const drafts = extendBillingPlan(contract, { fromInstallment: pending[0], months: pending.length * (contract.recurrence === "anual" ? 12 : 1), firstDueDate: nextRecurringDueDate(contract, last, pending[0]) });
  // Nada vai ao provedor aqui (2b-2c): com ele conectado, o boleto é registrado N dias antes do vencimento.
  const chargeStatus = initialChargeStatus();
  const created: Billing[] = [];
  let skipped = 0;
  for (const draft of drafts) {
    const r = await createBillingWithDeterministicId(contract.id, draft, { chargeStatus, createdBy: actor.id });
    if (r.created) created.push(r.billing);
    else skipped += 1;
  }
  if (created.length > 0 && options.emit !== false) {
    const total = created.reduce((s, b) => s + b.amount, 0);
    const first = created[0];
    const lastCreated = created[created.length - 1];
    await emitEvent({
      type: "billing.created",
      actor,
      clientId: contract.clientId,
      entity: { type: "contract", id: contract.id },
      title: `${created.length} mensalidade(s) gerada(s) para o contrato ${contract.number}${options.source === "horizonte" ? " (cobrança recorrente)" : options.source === "renovacao" ? " (renovação)" : ""}`,
      description: [`mensalidades ${first.installment} a ${lastCreated.installment}`, `${formatDate(first.dueDate)} a ${formatDate(lastCreated.dueDate)}`, `total ${formatCurrency(total)}`, options.reason].filter(Boolean).join(" · "),
      department: "financeiro",
      payload: { contractId: contract.id, billingIds: created.map((b) => b.id), total, fromInstallment: first.installment, toInstallment: lastCreated.installment, source: options.source ?? "manual", reason: options.reason ?? null },
    });
  }
  return { created, skipped, fromInstallment: pending[0], toInstallment: pending[pending.length - 1] };
}

// ---------------------------------------------------------------------------
// Boleto (D20): registro manual do boleto emitido no banco/ERP enquanto não há provedor
// ---------------------------------------------------------------------------

/** Campos da emissão no banco (2b-2c) que o boleto registrado à mão encerra. */
const EMISSION_FIELDS = ["emissionClaimedAt", "emissionError", "emissionErrorAt", "emissionUncertain", "emissionUncertainAt", "emissionProblems", "emissionWarnings"] as const;

const BOLETO_LABELS: Record<string, string> = { boleto: "Boleto", pix: "PIX", chargeStatus: "Situação da cobrança", provider: "Provedor", paymentUrl: "Link de pagamento" };

/**
 * Registra o boleto/PIX emitido fora do INTEROS na cobrança: linha digitável, nosso número, código de barras,
 * PDF (vira documento "Boleto" em `documents`), banco, PIX copia e cola. Grava `provider: "manual"`,
 * `chargeStatus: "pendente"` e emite `billing.updated` com as mudanças (de → para).
 */
export async function registerBoleto(input: RegisterBoletoInput, actor: UserRef, options: { emit?: boolean } = {}): Promise<Billing> {
  const billing = await loadBilling(input.billingId);
  if (billing.status === "paga") throw new Error("Cobrança paga não recebe boleto novo");
  if (billing.status === "cancelada") throw new Error("Cobrança cancelada não recebe boleto");
  if (billing.externalId && billing.provider && billing.provider !== "manual") throw new Error("Esta cobrança foi emitida pelo provedor de cobrança: o boleto vem de lá");
  // O INTEROS está registrando o boleto desta cobrança no banco agora: um boleto à mão agora seria o segundo.
  if (claimIsFresh(billing.emissionClaimedAt, Date.now())) throw new Error(EMISSION_IN_PROGRESS);
  const contract = await loadBillingContract(billing);
  const clean = (v: string | undefined) => (v?.trim() ? v.trim() : undefined);
  const emitidoEm = input.emitidoEm ? dueIso(input.emitidoEm) : nowIso();
  const pdfUrl = clean(input.pdfUrl);
  const boleto: BillingBoleto = stripUndefined({
    ...(billing.boleto ?? {}),
    linhaDigitavel: clean(input.linhaDigitavel) ?? billing.boleto?.linhaDigitavel,
    nossoNumero: clean(input.nossoNumero) ?? billing.boleto?.nossoNumero,
    codigoBarras: clean(input.codigoBarras) ?? billing.boleto?.codigoBarras,
    pdfUrl: pdfUrl ?? billing.boleto?.pdfUrl,
    banco: clean(input.banco) ?? billing.boleto?.banco,
    emitidoEm,
  });
  if (pdfUrl && pdfUrl !== billing.boleto?.pdfUrl) {
    const doc = await create<Document>(COLLECTIONS.documents, {
      clientId: billing.clientId,
      entityType: "billing",
      entityId: billing.id,
      name: `Boleto ${billingLabel(billing)} — ${billingNumber(billing, contract)} · vence ${formatDate(billing.dueDate)}`,
      url: pdfUrl,
      version: 1,
      uploadedBy: actor.id,
      category: "Boleto",
      createdBy: actor.id,
    });
    boleto.documentId = doc.id;
    if (contract) await update<Contract>(COLLECTIONS.contracts, contract.id, { documentIds: [...contract.documentIds, doc.id] });
  }
  const pixCopiaECola = clean(input.pixCopiaECola) ?? billing.pix?.copiaECola;
  const pixQrCodeUrl = clean(input.pixQrCodeUrl) ?? billing.pix?.qrCodeUrl;
  const pix = pixCopiaECola || pixQrCodeUrl ? stripUndefined({ copiaECola: pixCopiaECola, qrCodeUrl: pixQrCodeUrl }) : undefined;
  const patch: Partial<Billing> = {
    provider: "manual",
    chargeStatus: billing.status === "vencida" ? "vencido" : "pendente",
    boleto,
    pix,
    paymentUrl: clean(input.paymentUrl) ?? billing.paymentUrl,
  };
  await update<Billing>(COLLECTIONS.billing, billing.id, patch);
  // Boleto registrado à mão encerra a emissão no banco — inclusive a dúvida: quem registra conferiu no Net Empresa.
  const emissionKeys = EMISSION_FIELDS.filter((k) => billing[k] !== undefined);
  if (emissionKeys.length > 0) await col(COLLECTIONS.billing).doc(billing.id).update(Object.fromEntries(emissionKeys.map((k) => [k, FieldValue.delete()])));
  const next: Billing = { ...billing, ...stripUndefined(patch) };
  for (const k of emissionKeys) delete next[k];
  const audit = auditChanges<Billing>(billing, next, ["boleto", "pix", "chargeStatus", "provider", "paymentUrl"]);
  if (options.emit !== false) {
    await emitEvent({
      type: "billing.updated",
      actor,
      clientId: billing.clientId,
      entity: { type: "billing", id: billing.id },
      title: `Boleto registrado: ${billingLabel(billing)} de ${formatCurrency(billing.amount)}`,
      description: [
        boleto.banco ? `banco ${boleto.banco}` : null,
        boleto.nossoNumero ? `nosso número ${boleto.nossoNumero}` : null,
        boleto.linhaDigitavel ? "linha digitável" : null,
        boleto.pdfUrl ? "PDF" : null,
        pix?.copiaECola ? "PIX" : null,
        billingOrigin(billing, contract),
        `vence ${formatDate(billing.dueDate)}`,
        billingProviderConnected() ? "emitido fora do INTEROS" : "emitido fora do INTEROS (sem provedor conectado)",
        billing.emissionUncertain ? "encerra a emissão em dúvida no banco" : null,
      ]
        .filter(Boolean)
        .join(" · "),
      department: "financeiro",
      payload: { billingId: billing.id, contractId: contract?.id, clientId: billing.clientId, kind: "boleto", documentId: boleto.documentId, ...audit, labels: BOLETO_LABELS },
    });
  }
  return next;
}

// ---------------------------------------------------------------------------
// Baixa (D21): transacional, com origem, deduplicação de evento externo e tolerância na baixa automática
// ---------------------------------------------------------------------------

/** Lê o setting "financeiro_baixa" (tolerância e política de pagamento parcial da baixa automática). */
export async function getPaymentSettings(): Promise<FinanceiroBaixaConfig> {
  const value = await getSetting<FinanceiroBaixaConfig>("financeiro_baixa", SETTING_DEFAULTS.financeiro_baixa);
  const tol = Number(value.toleranciaValor);
  return {
    toleranciaValor: Number.isFinite(tol) && tol >= 0 ? tol : SETTING_DEFAULTS.financeiro_baixa.toleranciaValor,
    pagamentoParcialAutomatico: value.pagamentoParcialAutomatico === "baixar" ? "baixar" : "pendencia",
  };
}

/** Resultado da baixa: a cobrança (paga) mais os marcadores da baixa automática. */
export type PaidBillingResult = Billing & {
  /** Evento externo já processado antes (mesmo eventId/externalPaymentId): nada mudou. */
  alreadyProcessed?: boolean;
  /** Pagamento parcial automático abaixo da tolerância: NÃO baixou; pendência/aviso registrados. */
  partial?: boolean;
};

/** Reserva sem resultado há mais que isso: a tentativa parou no meio (a função caiu) e pode ser refeita. */
const PAYMENT_EVENT_STALE_MS = 10 * 60_000;

/** O evento já reservado pode ser processado de novo: a tentativa anterior terminou em erro ou parou no meio. */
export function paymentEventRetryable(event: Pick<PaymentEvent, "result" | "receivedAt">, nowMs: number): boolean {
  if (event.result === "erro") return true;
  if (event.result !== undefined) return false;
  const at = Date.parse(event.receivedAt);
  return Number.isFinite(at) && nowMs - at > PAYMENT_EVENT_STALE_MS;
}

/** Id do registro em `payment_events` do evento externo de um provedor (deduplicação da baixa automática). */
export function paymentEventDocId(provider: string, eventId: string): string {
  return `${provider}_${eventId}`.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 300);
}

/**
 * Caminho ÚNICO de recebimento. Transacional: lê a cobrança dentro da transação e recusa se já estiver paga ou
 * cancelada (duas baixas concorrentes → só uma vence). Origem (`source`): "manual" (tela, com o valor que o
 * humano informou), "provedor" (webhook) ou "conciliacao" (varredura). Para origem externa:
 * - `providerEventId` é reservado em `payment_events` (`<provedor>_<eventId>`, createIfAbsent) ANTES da baixa:
 *   o reenvio do mesmo evento devolve `alreadyProcessed: true` sem erro — salvo se a tentativa anterior terminou em
 *   erro ou parou no meio (reserva sem resultado há mais de 10 minutos): aí tenta de novo, senão a falha passageira
 *   deixaria o cliente que pagou como devedor para sempre; a transação abaixo impede a baixa em dobro;
 * - cobrança já paga com o mesmo `externalPaymentId` também devolve `alreadyProcessed`;
 * - valor recebido abaixo de (valor da cobrança − tolerância do setting `financeiro_baixa`) NÃO baixa: grava
 *   `partialPaidAmount/partialPaidAt`, registra pendência no contrato (ou avisa o Financeiro quando o contrato já
 *   foi liberado) e devolve `partial: true` — salvo se o setting mandar "baixar".
 */
export async function registerPayment(input: RegisterPaymentInput, actor: UserRef): Promise<PaidBillingResult> {
  const source: PaymentSource = input.source ?? "manual";
  const automatic = source !== "manual";
  const providerName = input.provider?.trim() || (automatic ? "provedor" : "manual");
  const amount = round2(input.amount);
  const paidAt = dueIso(input.paidAt);
  if (!(amount > 0)) throw new Error("Valor pago deve ser maior que zero");

  // 1. Deduplicação do evento externo (webhook/conciliação): reserva atômica do id do evento.
  let eventDocId: string | undefined;
  if (automatic && input.providerEventId) {
    eventDocId = paymentEventDocId(providerName, input.providerEventId);
    const claim = await createIfAbsent<PaymentEvent>(COLLECTIONS.paymentEvents, eventDocId, {
      provider: providerName,
      eventId: input.providerEventId,
      source,
      billingId: input.billingId,
      externalPaymentId: input.externalPaymentId,
      paidAmount: amount,
      paidAt,
      receivedAt: nowIso(),
      createdBy: actor.id,
    });
    if (!claim.created && !paymentEventRetryable(claim.doc, Date.now())) {
      const current = await loadBilling(input.billingId);
      return { ...current, alreadyProcessed: true };
    }
  }
  const finishEvent = async (result: PaymentEvent["result"], message?: string, billingId?: string) => {
    if (eventDocId) await update<PaymentEvent>(COLLECTIONS.paymentEvents, eventDocId, stripUndefined({ result, message, billingId }));
  };

  const billing = await loadBilling(input.billingId);
  const contract = await loadBillingContract(billing);

  // 2. Tolerância (só baixa automática): abaixo dela não baixa — pendência + aviso.
  if (automatic && billing.status !== "paga" && billing.status !== "cancelada") {
    const settings = await getPaymentSettings();
    if (amount < round2(billing.amount - settings.toleranciaValor) && settings.pagamentoParcialAutomatico === "pendencia") {
      const partial = await registerPartialAutomaticPayment(billing, contract, { amount, paidAt, source, externalPaymentId: input.externalPaymentId, tolerance: settings.toleranciaValor }, actor);
      await finishEvent("parcial", `Recebido ${formatCurrency(amount)} de ${formatCurrency(billing.amount)}: pendência registrada`, billing.id);
      return partial;
    }
  }

  // 3. Baixa em transação: o status é conferido dentro dela.
  const ref = col(COLLECTIONS.billing).doc(billing.id);
  let outcome: { already: true; current: Billing } | { already: false; before: Billing; after: Billing };
  try {
    outcome = await docdb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("Cobrança não encontrada");
      const current = { ...(snap.data() as Omit<Billing, "id">), id: billing.id } as Billing;
      if (current.status === "paga") {
        if (automatic && input.externalPaymentId && current.externalPaymentId === input.externalPaymentId) return { already: true as const, current };
        throw new Error("Esta cobrança já está paga");
      }
      if (current.status === "cancelada") throw new Error("Cobrança cancelada não recebe pagamento");
      const patch: Record<string, unknown> = stripUndefined({
        status: "paga",
        paidAt,
        paidAmount: amount,
        method: input.method,
        paymentSource: source,
        externalPaymentId: automatic ? input.externalPaymentId : undefined,
        chargeStatus: current.chargeStatus ? "pago" : undefined,
        updatedAt: nowIso(),
      });
      if (current.partialPaidAmount !== undefined) {
        patch.partialPaidAmount = FieldValue.delete();
        patch.partialPaidAt = FieldValue.delete();
      }
      // Boleto pago no provedor: conferir de novo ou baixar o boleto a conferir perde o objeto (2b-2c-2d-2).
      if (automatic && current.emissionProblems !== undefined) patch.emissionProblems = FieldValue.delete();
      tx.update(ref, patch);
      const after = { ...current } as Record<string, unknown>;
      for (const [k, v] of Object.entries(patch)) {
        if (v instanceof FieldValue) delete after[k];
        else after[k] = v;
      }
      return { already: false as const, before: current, after: after as unknown as Billing };
    });
  } catch (error) {
    await finishEvent("erro", error instanceof Error ? error.message : String(error), billing.id);
    throw error;
  }
  if (outcome.already) {
    await finishEvent("ja_processado", "Cobrança já paga com o mesmo pagamento do provedor", billing.id);
    return { ...outcome.current, alreadyProcessed: true };
  }
  const { before, after } = outcome;

  // 4. Comprovante (fora da transação: nunca fica órfão de uma baixa que falhou).
  let receiptDocumentId: string | undefined;
  if (input.receiptUrl) {
    const doc = await create<Document>(COLLECTIONS.documents, {
      clientId: billing.clientId,
      entityType: "billing",
      entityId: billing.id,
      name: `Comprovante ${billingLabel(billing)} — ${billingNumber(billing, contract)}`,
      url: input.receiptUrl,
      version: 1,
      uploadedBy: actor.id,
      category: "Comprovante de pagamento",
      createdBy: actor.id,
    });
    receiptDocumentId = doc.id;
    await update<Billing>(COLLECTIONS.billing, billing.id, { receiptDocumentId });
    if (contract) await update<Contract>(COLLECTIONS.contracts, contract.id, { documentIds: [...contract.documentIds, doc.id] });
  }
  const paid: Billing = { ...after, receiptDocumentId: receiptDocumentId ?? after.receiptDocumentId };
  const audit = auditChanges<Billing>(before, paid, ["status", "paidAmount", "paidAt"]);
  const sourceLabel = source === "manual" ? "registro manual" : source === "provedor" ? "baixa automática (provedor)" : "conciliação bancária";

  await emitEvent({
    type: "payment.approved",
    actor,
    clientId: billing.clientId,
    entity: { type: "billing", id: billing.id },
    title: `Pagamento registrado: ${billingLabel(billing)} de ${formatCurrency(amount)}`,
    description: `${billingOrigin(billing, contract).replace(/^c/, "C")} · ${input.method.toUpperCase()} · pago em ${formatDate(paidAt)}${amount !== billing.amount ? ` (valor da cobrança ${formatCurrency(billing.amount)})` : ""} · ${sourceLabel}`,
    department: "financeiro",
    payload: { billingId: billing.id, contractId: contract?.id, clientId: billing.clientId, type: billing.type, installment: billing.installment ?? null, amount, source, externalPaymentId: input.externalPaymentId ?? null, providerEventId: input.providerEventId ?? null, ...audit },
  });
  await finishEvent("processado", undefined, billing.id);

  // Atualiza o status do contrato (ex.: aguardando pagamento → pago). Cobrança sem contrato para aqui.
  if (contract && contract.status !== "liberado" && contract.status !== "cancelado" && contract.status !== "pendencia") {
    const [billings, settings] = await Promise.all([contractBillings(contract.id), getGateSettings()]);
    const next = deriveContractStatus(contract, billings.map((b) => (b.id === paid.id ? paid : b)), settings);
    await applyDerivedContractStatus(contract, next, actor, `Pagamento registrado: ${billingLabel(billing)}`);
  }
  return paid;
}

/**
 * Status DERIVADO do contrato (aguardando pagamento ↔ pago) depois de baixa/estorno: grava e audita (D29) com
 * `contract.updated` (changes.status + motivo) fora da timeline do cliente — o marco já está no evento do pagamento.
 */
async function applyDerivedContractStatus(contract: Contract, next: Contract["status"], actor: UserRef, reason: string): Promise<void> {
  if (next === contract.status) return;
  await update<Contract>(COLLECTIONS.contracts, contract.id, { status: next });
  await emitEvent({
    type: "contract.updated",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `Situação do contrato ${contract.number} recalculada`,
    description: reason,
    department: "financeiro",
    payload: { contractId: contract.id, kind: "status_derivado", ...auditChanges<Contract>(contract, { ...contract, status: next }, ["status"], reason) },
    timeline: false,
  });
}

/** Pagamento parcial automático abaixo da tolerância: não baixa; pendência (contrato aberto) ou aviso (liberado). */
async function registerPartialAutomaticPayment(
  billing: Billing,
  contract: Contract | null,
  input: { amount: number; paidAt: string; source: PaymentSource; externalPaymentId?: string; tolerance: number },
  actor: UserRef,
): Promise<PaidBillingResult> {
  const patch: Partial<Billing> = { partialPaidAmount: input.amount, partialPaidAt: input.paidAt };
  await update<Billing>(COLLECTIONS.billing, billing.id, patch);
  const label = billingLabel(billing);
  const difference = round2(billing.amount - input.amount);
  const reason = `Pagamento parcial recebido por ${input.source === "provedor" ? "provedor de cobrança" : "conciliação bancária"}: ${formatCurrency(input.amount)} de ${formatCurrency(billing.amount)} (${label}, diferença ${formatCurrency(difference)}, tolerância ${formatCurrency(input.tolerance)}). A cobrança NÃO foi baixada: confira e registre a baixa manual ou negocie a diferença.`;
  const client = await loadClient(billing.clientId);
  const event = await emitEvent({
    type: "note.added",
    actor,
    clientId: billing.clientId,
    entity: { type: "billing", id: billing.id },
    title: `Pagamento parcial de ${formatCurrency(input.amount)} recebido (${label}) — cobrança não baixada`,
    description: reason,
    department: "financeiro",
    payload: { billingId: billing.id, contractId: contract?.id, partial: true, amount: input.amount, expected: billing.amount, difference, tolerance: input.tolerance, source: input.source, externalPaymentId: input.externalPaymentId ?? null },
  });
  let pendencyRegistered = false;
  if (contract && contract.status !== "liberado" && contract.status !== "cancelado" && contract.status !== "pendencia") {
    try {
      await registerPendency(contract.id, reason, actor);
      pendencyRegistered = true;
    } catch (error) {
      console.error(`[financeiro] pagamento parcial: falha ao registrar pendência no contrato ${contract.id}`, error);
    }
  }
  if (!pendencyRegistered) {
    const financeManager = await getDepartmentManager("financeiro");
    await notify({
      userIds: [contract?.ownerId, financeManager?.id].filter((id, i, arr): id is string => Boolean(id) && arr.indexOf(id) === i),
      kind: "atencao",
      title: `Pagamento parcial: ${client.tradeName}`,
      body: reason,
      href: `/financeiro/cobrancas?cliente=${billing.clientId}`,
      entity: { type: "billing", id: billing.id },
      eventId: event.id,
    });
  }
  return { ...billing, ...patch, partial: true };
}

// ---------------------------------------------------------------------------
// Estorno de pagamento (D22)
// ---------------------------------------------------------------------------

/**
 * Estorna o pagamento de uma cobrança paga: volta para "aberta" ou "vencida" (pela data de vencimento), limpa
 * paidAt/paidAmount guardando o pagamento em `reversedPayments[]` e emite `payment.reversed` (com changes).
 * Efeitos em comissões/títulos: handler em src/server/commissions/reversal.ts. Contrato: "pago" (não liberado)
 * volta a "aguardando pagamento"; liberado NÃO regride (a implantação já andou) — o Financeiro é avisado.
 */
export async function reversePayment(input: { billingId: string; reason: string }, actor: UserRef): Promise<Billing> {
  const reason = input.reason.trim();
  if (reason.length < 5) throw new Error("Descreva o motivo do estorno");
  const billing = await loadBilling(input.billingId);
  const contract = await loadBillingContract(billing);
  const ref = col(COLLECTIONS.billing).doc(billing.id);
  const today = todayKey();
  const reversedAt = nowIso();
  const { before, after } = await docdb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error("Cobrança não encontrada");
    const current = { ...(snap.data() as Omit<Billing, "id">), id: billing.id } as Billing;
    if (current.status !== "paga") throw new Error("Só cobrança paga pode ter o pagamento estornado");
    const status: Billing["status"] = dateKey(current.dueDate) < today ? "vencida" : "aberta";
    const entry: BillingReversedPayment = stripUndefined({
      paidAt: current.paidAt ?? reversedAt,
      paidAmount: current.paidAmount ?? current.amount,
      method: current.method,
      source: current.paymentSource,
      externalPaymentId: current.externalPaymentId,
      receiptDocumentId: current.receiptDocumentId,
      reversedAt,
      reversedBy: actor.id,
      reason,
    });
    const patch: Record<string, unknown> = {
      status,
      reversedPayments: [...(current.reversedPayments ?? []), entry],
      paidAt: FieldValue.delete(),
      paidAmount: FieldValue.delete(),
      receiptDocumentId: FieldValue.delete(),
      paymentSource: FieldValue.delete(),
      externalPaymentId: FieldValue.delete(),
      updatedAt: reversedAt,
    };
    if (current.chargeStatus === "pago") patch.chargeStatus = status === "vencida" ? "vencido" : "pendente";
    tx.update(ref, patch);
    const next = { ...current } as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) {
      if (v instanceof FieldValue) delete next[k];
      else next[k] = v;
    }
    return { before: current, after: next as unknown as Billing };
  });
  const label = billingLabel(billing);
  const audit = auditChanges<Billing>(before, after, ["status", "paidAt", "paidAmount"], reason);
  const event = await emitEvent({
    type: "payment.reversed",
    actor,
    clientId: billing.clientId,
    entity: { type: "billing", id: billing.id },
    title: `Pagamento estornado: ${label} de ${formatCurrency(before.paidAmount ?? before.amount)}`,
    description: `${reason} · ${billingOrigin(billing, contract)} · cobrança volta a ${after.status === "vencida" ? "vencida" : "em aberto"} (pago em ${formatDate(before.paidAt)})`,
    department: "financeiro",
    payload: { billingId: billing.id, contractId: contract?.id, clientId: billing.clientId, type: billing.type, installment: billing.installment ?? null, amount: before.paidAmount ?? before.amount, previousPaidAt: before.paidAt ?? null, source: before.paymentSource ?? "manual", contractStatus: contract?.status, ...audit },
  });

  if (!contract) return after;
  if (contract.status === "liberado") {
    const [client, financeManager] = await Promise.all([loadClient(contract.clientId), getDepartmentManager("financeiro")]);
    await notify({
      userIds: [contract.ownerId, financeManager?.id].filter((id, i, arr): id is string => Boolean(id) && id !== actor.id && arr.indexOf(id) === i),
      kind: "atencao",
      title: `Pagamento estornado em contrato liberado: ${client.tradeName}`,
      body: `${label} de ${formatCurrency(before.paidAmount ?? before.amount)} (${contract.number}) voltou a ${after.status === "vencida" ? "vencida" : "em aberto"}. Motivo: ${reason}. A liberação não regride: acompanhe a cobrança.`,
      href: `/financeiro/cobrancas?cliente=${contract.clientId}`,
      entity: { type: "billing", id: billing.id },
      eventId: event.id,
    });
  } else if (contract.status !== "cancelado" && contract.status !== "pendencia") {
    const [billings, settings] = await Promise.all([contractBillings(contract.id), getGateSettings()]);
    const next = deriveContractStatus(contract, billings.map((b) => (b.id === after.id ? after : b)), settings);
    await applyDerivedContractStatus(contract, next, actor, `Pagamento estornado (${label}): ${reason}`);
  }
  return after;
}

/** Campos de cancelamento gravados na cobrança (individual ou em lote): quem, quando e por quê (D29). */
export function billingCancellationPatch(billing: Pick<Billing, "chargeStatus">, actor: UserRef, reason: string, at: string = nowIso()): Partial<Billing> {
  return { status: "cancelada", cancelledAt: at, cancelledBy: actor.id, cancelReason: reason, ...(billing.chargeStatus ? { chargeStatus: "cancelado" as const } : {}) };
}

/**
 * Cancela uma cobrança em aberto/vencida com motivo: grava `cancelledAt/cancelledBy/cancelReason` e emite
 * `billing.cancelled` com as alterações (situação, motivo) — antes era uma nota sem autor/data na cobrança.
 */
export async function cancelBilling(billingId: string, reason: string, actor: UserRef): Promise<void> {
  const trimmed = reason.trim();
  if (trimmed.length < 3) throw new Error("Informe o motivo do cancelamento");
  const billing = await loadBilling(billingId);
  if (billing.status === "paga") throw new Error("Cobrança paga não pode ser cancelada");
  if (billing.status === "cancelada") throw new Error("Esta cobrança já está cancelada");
  // Boleto sendo registrado no banco agora: cancelar no meio deixaria um boleto vivo sem cobrança.
  if (claimIsFresh(billing.emissionClaimedAt, Date.now())) throw new Error(EMISSION_IN_PROGRESS);
  const atProvider = await cancelChargeAtProvider(billing);
  // O cliente já pagou o boleto (ou o pagamento está em processamento): cancelar apagaria uma dívida que foi paga.
  if (atProvider.alreadyPaid) throw new Error(paidAtProviderRefusal(atProvider.alreadyPaid));
  const providerNote = atProvider.note;
  const patch = billingCancellationPatch(billing, actor, trimmed);
  await update<Billing>(COLLECTIONS.billing, billing.id, patch);
  const audit = auditChanges<Billing>(billing, { ...billing, ...patch }, ["status", "chargeStatus", "cancelReason"], trimmed);
  await emitEvent({
    type: "billing.cancelled",
    actor,
    clientId: billing.clientId,
    entity: { type: "billing", id: billing.id },
    title: `Cobrança cancelada: ${billingLabel(billing)} de ${formatCurrency(billing.amount)}`,
    description: providerNote ? `${trimmed} · ${providerNote}` : trimmed,
    department: "financeiro",
    payload: { billingId: billing.id, contractId: billing.contractId, type: billing.type, installment: billing.installment ?? null, amount: billing.amount, competence: billing.competence, previousStatus: billing.status, cancelledAt: patch.cancelledAt, providerNote: providerNote ?? null, ...audit },
  });
  if (billing.carne) await noticeCarneCancelled([billing], billing.contractId ? await getById<Contract>(COLLECTIONS.contracts, billing.contractId) : null, "Uma cobrança foi cancelada");
}

/** Resultado do cancelamento no provedor de cobrança (`cancelChargeAtProvider`). */
export interface ProviderCancelOutcome {
  /** Nota para o evento do cancelamento: cancelada também no provedor, ou a falha para resolver à mão no provedor. */
  note?: string;
  /**
   * O provedor diz que o cliente já pagou o boleto (ou que o pagamento está em processamento), com o valor, a data e o
   * nosso número: a cobrança NÃO é cancelada — a baixa sai pela conciliação ou por «Conferir pagamento no banco».
   */
  alreadyPaid?: string;
}

/** Recusa do cancelamento da cobrança cujo boleto o banco diz que já foi pago (ou está com o pagamento em processamento). */
export const paidAtProviderRefusal = (detail: string) => `A cobrança não foi cancelada: ${detail}. Use «Conferir pagamento no banco» para dar a baixa.`;

/**
 * Cobrança que ia ser cancelada junto com outra operação (cancelamento do contrato, aditivo) e ficou em aberto porque o
 * banco diz que o boleto já foi pago (2b-2c-2c): nota na cobrança e aviso ao Financeiro, uma vez por cobrança e
 * operação (`key`), com o que conferir.
 */
export async function recordKeptPaidBilling(billing: Billing, contract: Contract, input: { why: string; detail: string; decide: string; key: string }, actor: UserRef): Promise<void> {
  const message = `${input.why}, mas o banco diz que ${input.detail}. A cobrança não foi cancelada: a baixa sai pela conciliação automática ou por «Conferir pagamento no banco». ${input.decide}`;
  const where = `${billingLabel(billing)} · ${contract.number}`;
  await emitEvent({
    type: "note.added",
    actor,
    clientId: billing.clientId,
    entity: { type: "billing", id: billing.id },
    title: `Cobrança mantida, boleto pago no banco: ${where}`,
    description: message,
    department: "financeiro",
    payload: { billingId: billing.id, contractId: contract.id, bankPayment: "cancelamento_recusado" },
    timeline: false,
  });
  await notifyFinance(billing, contract, { title: `Boleto pago, cobrança mantida: ${where}`, body: message, key: `boleto_pago_mantido_${billing.id}_${input.key}` });
}

/**
 * Cancela a cobrança no provedor quando ele está conectado e a cobrança foi emitida lá (`externalId`). Falha do
 * provedor NÃO impede o cancelamento local: devolve a nota do erro para ficar registrada no evento. Boleto já pago
 * (ou com pagamento em processamento) volta em `alreadyPaid`: quem chama NÃO cancela a cobrança (2b-2c-2c).
 */
export async function cancelChargeAtProvider(billing: Billing): Promise<ProviderCancelOutcome> {
  if (!billing.externalId || !billingProviderConnected()) return {};
  const provider = getBillingProvider();
  // Só a cobrança emitida por este provedor (o boleto registrado à mão não tem o que baixar aqui).
  if (billing.provider && billing.provider !== provider.name) return {};
  try {
    const r = await provider.cancelCharge(billing);
    if (r.alreadyPaid) return { alreadyPaid: r.message ?? "o provedor diz que o cliente já pagou esta cobrança" };
    return { note: r.ok ? `cancelada também no provedor (${r.message ?? billing.provider ?? "provedor"})` : `falha ao cancelar no provedor: ${r.message ?? "sem detalhe"} — cancele manualmente no provedor` };
  } catch (error) {
    return { note: `falha ao cancelar no provedor: ${error instanceof Error ? error.message : String(error)} — cancele manualmente no provedor` };
  }
}

// ---------------------------------------------------------------------------
// Mensagens de cobrança (D23): WhatsApp principal, e-mail complementar, boleto/2ª via
// ---------------------------------------------------------------------------

export async function getBillingChannelSettings(): Promise<CobrancaCanaisConfig> {
  const value = await getSetting<CobrancaCanaisConfig>("cobranca_canais", SETTING_DEFAULTS.cobranca_canais);
  return { ...SETTING_DEFAULTS.cobranca_canais, ...value, enviarEmailJuntoAoWhatsapp: Boolean(value.enviarEmailJuntoAoWhatsapp) };
}

export interface BillingContactInfo {
  /** Telefone usado no WhatsApp/ligação (contato do contrato, principal ou cliente). */
  phone?: string;
  /** E-mail de cobrança (contato do contrato → e-mail de faturamento da venda → contato principal → cliente). */
  email?: string;
  contactName: string;
  message: string;
  /** Texto com os dados do boleto (vazio quando não há boleto registrado). */
  messageWithBoleto: string;
  emailSubject: string;
  whatsappUrl: string | null;
  telUrl: string | null;
  emailUrl: string | null;
  /** O texto livre chega a este cliente pela Meta agora. */
  whatsappConnected: boolean;
  /** Por que não chega, com a Meta ligada: o envio fica pelo aparelho. */
  whatsappStop?: string;
  emailConnected: boolean;
  voipConnected: boolean;
  hasBoleto: boolean;
  boletoSummary: string | null;
  /**
   * Boleto emitido pelo INTEROS (Bradesco 2b-2d-2b): o `{linkBoleto}` do texto vira o link do PDF no portal do cliente,
   * gerado no envio, e o e-mail enviado pelo INTEROS leva o PDF anexo.
   */
  boletoPdf: boolean;
  optOut: { whatsapp: boolean; email: boolean };
  /** Setting cobranca_canais: ao cobrar por WhatsApp o e-mail complementar vai junto. */
  emailWithWhatsapp: boolean;
}

/** Destinatário, textos e estado dos canais da cobrança, para a tela abrir wa.me/mailto/tel: com tudo pronto. */
export async function getBillingContactInfo(billingId: string): Promise<BillingContactInfo> {
  const ctx = await loadBillingMessageContext(billingId);
  const [channels, whatsapp] = await Promise.all([getBillingChannelSettings(), whatsappRoute(ctx.phone)]);
  const message = defaultBillingMessage(ctx);
  const boleto = hasBoletoData(ctx.billing);
  const messageWithBoleto = boleto ? defaultBillingMessage(ctx, { includeBoleto: true }) : "";
  const emailSubject = billingEmailSubject(ctx);
  return {
    phone: ctx.phone,
    email: ctx.email,
    contactName: ctx.contactName,
    message,
    messageWithBoleto,
    emailSubject,
    whatsappUrl: whatsappHref(ctx.phone),
    telUrl: telHref(ctx.contact?.phone ?? ctx.contact?.whatsapp ?? ctx.primary?.phone ?? ctx.primary?.whatsapp ?? ctx.client.phone ?? ctx.client.whatsapp),
    emailUrl: ctx.email ? manualSendUrl("email", ctx.email, emailSubject, message) : null,
    whatsappConnected: whatsapp.connected,
    whatsappStop: whatsapp.stop,
    emailConnected: isConnected("email"),
    voipConnected: isConnected("voip"),
    hasBoleto: boleto,
    boletoSummary: boleto ? boletoLines(ctx.billing).join(" · ") : null,
    boletoPdf: Boolean(generatedBoletoRef(ctx.billing)),
    optOut: { whatsapp: Boolean(ctx.client.communicationOptOut?.whatsapp), email: Boolean(ctx.client.communicationOptOut?.email) },
    emailWithWhatsapp: channels.enviarEmailJuntoAoWhatsapp && channels.complementar === "email",
  };
}

export interface BillingChannelResult {
  channel: SendChannel;
  delivery: SendDelivery;
  /** Canal não conectado: o usuário envia pelo próprio aparelho (wa.me/mailto) e o registro fica manual. */
  manual: boolean;
  delivered: boolean;
  communicationId: string;
  /** Link de envio manual (wa.me com texto / mailto), quando faz sentido. */
  url: string | null;
  to?: string;
  error?: string;
  /** false quando o id determinístico já existia (régua: execução repetida não envia de novo). */
  created: boolean;
  /** E-mail enviado pelo INTEROS com o PDF do boleto anexo: o nome do arquivo. */
  attachment?: string;
}

export interface SendBillingMessageOptions {
  /** Emitir eventos (padrão true; a régua emite o próprio evento). */
  emit?: boolean;
  /** Id determinístico base (régua): `<id>_<canal>`; execução repetida não envia de novo. */
  id?: string;
  /** Automação: canal não conectado vira "nao_enviada" (nunca "manual", que significa "alguém enviou"). */
  whenNotConnected?: "manual" | "nao_enviada";
  templateKey?: string;
  /** Rótulo da origem no título do evento (ex.: "régua · 7 dias antes"). */
  originLabel?: string;
  /**
   * Texto com `{linkPortal}` (ou com o `{linkBoleto}` do boleto emitido pelo INTEROS, que é o PDF no portal): gerar um
   * link NOVO do portal do cliente (30 dias, origem "mensagem") para este envio (padrão true; a action passa a
   * permissão financeiro.contratos.portal.gerar). false → o marcador some (o do boleto cai no link de pagamento, se
   * houver).
   */
  portalLink?: boolean;
  /**
   * WhatsApp com a Meta conectada: envia este modelo aprovado (variáveis da cobrança) em vez do texto livre. Falta de
   * valor (ex.: sem link do boleto) = segue o texto livre e o motivo fica no registro.
   */
  whatsappTemplate?: { name: string; language: string; body: string; variables: string[] };
}

/**
 * Mensagem de cobrança por WhatsApp (principal), e-mail (complementar) ou ambos, com ou sem os dados do boleto
 * (envio/2ª via). Destinatário pela ordem de preferência (billing-message.ts). Com `includeBoleto`, exige boleto
 * registrado (nada de "boleto" fictício). Quando o setting `cobranca_canais.enviarEmailJuntoAoWhatsapp` está
 * ligado, cobrar por WhatsApp também dispara o e-mail complementar. Registra communications (templateKey
 * "cobranca") e emite whatsapp.message.sent / email.sent.
 *
 * Boleto emitido pelo INTEROS (Bradesco 2b-2d-2b): o `{linkBoleto}` vira o link do PDF no portal do cliente (o mesmo
 * link novo do `{linkPortal}`) e o e-mail enviado pelo INTEROS com o boleto (envio/2ª via ou texto com `{linkBoleto}`)
 * leva o PDF anexo — PDF que não sai não segura a mensagem (o motivo fica no log).
 */
export async function sendBillingMessage(
  billingId: string,
  /** `device`: a pessoa envia pelo WhatsApp do aparelho dela (o botão abre o wa.me), mesmo com a Meta ligada. */
  input: { channel: BillingMessageChannel; text?: string; includeBoleto?: boolean; secondCopy?: boolean; device?: boolean },
  actor: UserRef,
  options: SendBillingMessageOptions = {},
): Promise<{ results: BillingChannelResult[]; contactName: string; sentText: string; portalLinkId?: string }> {
  const ctx = await loadBillingMessageContext(billingId);
  const { billing, client, contract } = ctx;
  if (billing.status === "cancelada") throw new Error("Cobrança cancelada não é enviada ao cliente");
  const includeBoleto = Boolean(input.includeBoleto);
  if (includeBoleto && !hasBoletoData(billing)) throw new Error("Nenhum boleto ou PIX registrado nesta cobrança. Registre o boleto emitido no banco/ERP antes de enviá-lo.");
  const settings = await getBillingChannelSettings();
  const channels: ("whatsapp" | "email")[] = input.channel === "ambos" ? ["whatsapp", "email"] : [input.channel];
  if (input.channel === "whatsapp" && settings.enviarEmailJuntoAoWhatsapp && settings.complementar === "email" && ctx.email) channels.push("email");
  const model = options.whatsappTemplate && channels.includes("whatsapp") ? options.whatsappTemplate : undefined;
  const whatsapp = await whatsappRoute(ctx.phone, { template: Boolean(model) });
  // Pediu para o INTEROS enviar e a Meta não entregaria: diz antes, sem gastar um link do portal nem dar por enviada.
  if (whatsapp.stop && channels.includes("whatsapp") && !input.device && options.whenNotConnected !== "nao_enviada") throw new BusinessError(whatsapp.stop);
  const custom = input.text?.trim();
  let text = custom || defaultBillingMessage(ctx, { includeBoleto, secondCopy: input.secondCopy });
  // Envio do boleto com texto próprio sem os dados do boleto: eles vão no fim (o PDF do boleto do INTEROS como
  // `{linkBoleto}`, preenchido abaixo).
  const lines = boletoLines(billing, { linkMarker: true });
  if (includeBoleto && custom && !lines.some((l) => text.includes(l))) text = `${text}\n${lines.join("\n")}`;
  const what = includeBoleto ? (input.secondCopy ? "2ª via do boleto" : "Boleto") : "Cobrança";
  // Links gerados no envio (D31; Bradesco 2b-2d-2b): `{linkPortal}` e o `{linkBoleto}` do boleto emitido pelo INTEROS
  // (o PDF no portal, também no modelo do WhatsApp) usam UM link NOVO do portal por envio (30 dias, origem
  // "mensagem"), criado só quando algum canal pode de fato entregar a mensagem; o token nunca é gravado (comunicação
  // e evento levam o link mascarado).
  const boletoRef = generatedBoletoRef(billing);
  const wantsBoletoLink = templateUsesBoletoLink(text);
  const modelWantsBoletoLink = Boolean(model?.variables.slice(0, placeholderCount(model.body)).includes("linkBoleto"));
  let portal: { url: string; linkId: string } | null = null;
  if (templateUsesPortalLink(text) || (boletoRef && (wantsBoletoLink || modelWantsBoletoLink))) {
    const whenNotConnected = options.whenNotConnected ?? "manual";
    const connected = { whatsapp: whatsapp.connected, email: isConnected("email") };
    const canDeliver = channels.some((ch) => Boolean(ch === "whatsapp" ? ctx.phone : ctx.email) && !client.communicationOptOut?.[ch] && (connected[ch] || whenNotConnected === "manual"));
    if (options.portalLink !== false && canDeliver) portal = await createMessagePortalLink({ clientId: client.id, contractId: contract?.id, label: `${options.originLabel ? options.originLabel.charAt(0).toUpperCase() + options.originLabel.slice(1) : what} · ${billingLabel(billing)}` }, actor);
  }
  const boletoUrl = portal && boletoRef ? portalBoletoUrl(portal.url, boletoRef) : undefined;
  if (templateUsesPortalLink(text)) text = fillPortalLink(text, portal?.url);
  if (wantsBoletoLink) text = fillBoletoLink(text, boletoLinkLine(billing, boletoUrl));
  const body = text;
  const recorded = redactPortalUrl(body, portal?.url);
  const subject = billingEmailSubject(ctx, { includeBoleto });
  // E-mail com o boleto (envio/2ª via ou texto com `{linkBoleto}`) enviado pelo INTEROS: o PDF do boleto emitido pelo
  // INTEROS vai anexo (gerado na hora, como no portal). PDF que não sai não segura a mensagem: o motivo fica no log.
  let attachment: EmailAttachment | undefined;
  if (boletoRef && (includeBoleto || wantsBoletoLink) && channels.includes("email") && ctx.email && !client.communicationOptOut?.email && isConnected("email")) {
    try {
      const { billingBoletoPdf } = await import("./boleto-pdf");
      const pdf = await billingBoletoPdf(billing);
      attachment = { filename: pdf.fileName, content: pdf.buffer };
    } catch (error) {
      console.error(`[cobranca] PDF do boleto não anexado ao e-mail (cobrança ${billing.id}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const results: BillingChannelResult[] = [];
  // Modelo do WhatsApp (régua): parâmetros a partir dos dados da cobrança.
  let template: { name: string; language: string; params: string[]; text: string } | undefined;
  if (model) {
    const { params, missing } = templateParams(model.variables.slice(0, placeholderCount(model.body)), billingTemplateValues(ctx, { linkBoleto: boletoUrl }));
    if (missing.length === 0) template = { name: model.name, language: model.language, params, text: fillTemplate(model.body, params) };
    else console.warn(`[cobranca] modelo ${model.name} sem valor para ${missing.join(", ")}: segue o texto livre`);
  }
  for (const channel of channels) {
    const to = channel === "whatsapp" ? ctx.phone : ctx.email;
    const viaTemplate = channel === "whatsapp" && template ? template : undefined;
    const sent = await sendOrRecord({
      channel,
      to,
      subject,
      text: viaTemplate ? viaTemplate.text : body,
      recordText: viaTemplate ? redactPortalUrl(viaTemplate.text, portal?.url) : recorded,
      whatsappTemplate: viaTemplate ? { name: viaTemplate.name, language: viaTemplate.language, params: viaTemplate.params } : undefined,
      clientId: client.id,
      contactId: ctx.contact?.id ?? ctx.primary?.id,
      templateKey: options.templateKey ?? "cobranca",
      entity: { type: "billing", id: billing.id },
      actor,
      id: options.id ? `${options.id}_${channel}` : undefined,
      whenNotConnected: options.whenNotConnected ?? "manual",
      forceManual: channel === "whatsapp" && input.device,
      attachments: channel === "email" && attachment ? [attachment] : undefined,
    });
    const manual = sent.delivery === "manual";
    const delivered = sent.delivery === "enviada";
    const attached = channel === "email" && attachment && delivered ? attachment.filename : undefined;
    // Automação (régua): o link de envio manual vai para tarefa/registro, então sai com o portal mascarado.
    const url = portal && options.whenNotConnected === "nao_enviada" ? manualSendUrl(channel, to, subject, recorded) : sent.manualUrl;
    results.push({ channel, delivery: sent.delivery, manual, delivered, communicationId: sent.communication.id, url, to, error: sent.error, created: sent.created, ...(attached ? { attachment: attached } : {}) });
    if (options.emit === false || !sent.created) continue;
    const via = channel === "whatsapp" ? "WhatsApp" : "e-mail";
    const origin = options.originLabel ? ` (${options.originLabel})` : "";
    const title =
      sent.delivery === "manual"
        ? `${what} enviad${includeBoleto ? "a" : "a"} manualmente por ${via} para ${ctx.contactName}${origin}`
        : sent.delivery === "enviada"
          ? `${what} enviad${includeBoleto ? "a" : "a"} por ${via} para ${ctx.contactName}${origin}`
          : sent.delivery === "falha"
            ? `${what} por ${via} para ${ctx.contactName}: falha no envio${origin}`
            : `${what} por ${via} para ${ctx.contactName} não enviad${includeBoleto ? "a" : "a"} (${sent.optedOut ? "opt-out do cliente" : sent.error ?? "canal não conectado"})${origin}`;
    await emitEvent({
      type: channel === "whatsapp" ? "whatsapp.message.sent" : "email.sent",
      actor,
      clientId: client.id,
      entity: { type: "billing", id: billing.id },
      title: `${title.replace("Cobrança enviada", "Cobrança enviada").replace("Boleto enviada", "Boleto enviado").replace("2ª via do boleto enviada", "2ª via do boleto enviada")}${attached ? " · PDF do boleto anexo" : ""}`,
      description: recorded,
      department: "financeiro",
      payload: { billingId: billing.id, contractId: contract?.id, to, channel, communicationId: sent.communication.id, manual, delivered, delivery: sent.delivery, includeBoleto, secondCopy: Boolean(input.secondCopy), optedOut: sent.optedOut, templateKey: options.templateKey ?? "cobranca", marco: options.originLabel ?? null, ...(portal ? { portalLinkId: portal.linkId } : {}), ...(attached ? { attachments: [attached] } : {}) },
    });
  }
  // O boleto foi mesmo na mensagem do WhatsApp (link do PDF ou linha digitável): o envio em lote não manda de novo.
  const sentByWhatsapp = results.find((r) => r.channel === "whatsapp" && r.created && (r.delivered || r.manual));
  const whatsappText = template?.text ?? body;
  if (sentByWhatsapp && boletoRef && [boletoUrl, billing.boleto?.linhaDigitavel].some((part) => part && whatsappText.includes(part))) {
    await markBoletoSent(billing, { via: sentByWhatsapp.manual ? "aparelho" : "meta", to: sentByWhatsapp.to, communicationId: sentByWhatsapp.communicationId, actor });
  }
  if (portal) {
    const reached = results.filter((r) => r.created && (r.delivery === "enviada" || r.delivery === "manual"));
    if (reached.length > 0) await attachPortalLinkCommunication(portal.linkId, reached[0].communicationId);
    // Nenhum canal levou a mensagem (falha, opt-out, já enviada antes): o link nunca chegou ao cliente → revogado.
    else await revokePortalLink(portal.linkId, "Mensagem não enviada: o link não chegou ao cliente", SYSTEM_ACTOR).catch((error) => console.error("[portal] revogar link não enviado", error));
  }
  return { results, contactName: ctx.contactName, sentText: recorded, portalLinkId: portal?.linkId };
}

/**
 * Cobrança por WhatsApp (compatibilidade: mesma assinatura de antes). Com a Meta conectada envia pela API; sem
 * integração o usuário abriu o wa.me com o texto e aqui só se registra "cobrança enviada manualmente".
 */
export async function sendBillingWhatsapp(billingId: string, notes: string | undefined, actor: UserRef): Promise<{ manual: boolean; delivered: boolean }> {
  const { results } = await sendBillingMessage(billingId, { channel: "whatsapp", text: notes }, actor);
  const wa = results.find((r) => r.channel === "whatsapp") ?? results[0];
  return { manual: wa?.manual ?? true, delivered: wa?.delivered ?? false };
}

/** Ligação de cobrança feita no discador (sem VoIP conectado): registro manual do resultado. */
export async function registerBillingCall(billingId: string, notes: string | undefined, actor: UserRef): Promise<void> {
  const ctx = await loadBillingMessageContext(billingId);
  const { billing, client } = ctx;
  const contact = ctx.contact ?? ctx.primary;
  const communication = await recordCommunication({
    clientId: client.id,
    contactId: contact?.id,
    channel: "voip",
    direction: "saida",
    userId: actor.id,
    entityType: "billing",
    entityId: billing.id,
    body: notes?.trim() || undefined,
    templateKey: "cobranca",
    ...MANUAL,
    createdBy: actor.id,
  });
  await emitEvent({
    type: "call.completed",
    actor,
    clientId: client.id,
    entity: { type: "billing", id: billing.id },
    title: `Ligação de cobrança para ${contact?.name ?? client.tradeName} (registro manual)`,
    description: notes?.trim() || `${billingLabel(billing)} de ${formatCurrency(billing.amount)} · vencimento ${formatDate(billing.dueDate)}`,
    department: "financeiro",
    payload: { billingId: billing.id, contractId: billing.contractId, communicationId: communication.id, manual: true },
  });
}

// ---------------------------------------------------------------------------
// Pendências e documentos
// ---------------------------------------------------------------------------

export async function registerPendency(contractId: string, reason: string, actor: UserRef): Promise<void> {
  const contract = await loadContract(contractId);
  if (contract.status === "liberado" || contract.status === "cancelado") throw new Error("Contrato encerrado não recebe pendência");
  if (contract.status === "pendencia") throw new Error("O contrato já está com pendência. Resolva a atual antes de registrar outra.");
  const pendencyPatch: Partial<Contract> = { status: "pendencia", financialStatus: "pendencia", pendingReason: reason };
  await update<Contract>(COLLECTIONS.contracts, contract.id, pendencyPatch);
  const client = await loadClient(contract.clientId);
  const opp = contract.opportunityId ? await getById<Opportunity>(COLLECTIONS.opportunities, contract.opportunityId) : null;
  const sellerId = opp?.ownerId ?? client.ownerSalesId;
  const event = await emitEvent({
    type: "payment.pending",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `Pendência financeira no contrato ${contract.number}`,
    description: reason,
    department: "financeiro",
    payload: { contractId: contract.id, sellerId, previousStatus: contract.status, ...auditChanges<Contract>(contract, { ...contract, ...pendencyPatch }, ["status", "financialStatus", "pendingReason"], reason), reason },
  });
  await notify({
    userIds: [sellerId, contract.ownerId].filter((id): id is string => Boolean(id) && id !== actor.id),
    kind: "atencao",
    title: `Pendência financeira: ${client.tradeName}`,
    body: reason,
    href: `/financeiro/contratos/${contract.id}`,
    entity: { type: "contract", id: contract.id },
    eventId: event.id,
  });
}

export async function resolvePendency(contractId: string, resolution: string | undefined, actor: UserRef): Promise<Contract["status"]> {
  const contract = await loadContract(contractId);
  if (contract.status !== "pendencia") throw new Error("O contrato não está com pendência");
  const [billings, settings] = await Promise.all([contractBillings(contract.id), getGateSettings()]);
  const status = deriveContractStatus({ ...contract, status: "aguardando_contrato" }, billings, settings);
  await update<Contract>(COLLECTIONS.contracts, contract.id, { status, financialStatus: "pendente" });
  await clearFields(COLLECTIONS.contracts, contract.id, ["pendingReason"]);
  const solution = resolution?.trim() || undefined;
  await emitEvent({
    type: "contract.pendency_resolved",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `Pendência resolvida no contrato ${contract.number}`,
    description: [contract.pendingReason ? `Pendência: ${contract.pendingReason}` : null, solution ? `Solução: ${solution}` : null].filter(Boolean).join(" · ") || undefined,
    department: "financeiro",
    payload: {
      contractId: contract.id,
      pendingReason: contract.pendingReason ?? null,
      resolution: solution ?? null,
      status,
      ...auditChanges<Contract>(contract, { ...contract, status, financialStatus: "pendente", pendingReason: undefined }, ["status", "financialStatus", "pendingReason"], solution),
    },
  });
  return status;
}

export async function addContractDocument(input: { contractId: string; name: string; url: string; category?: string }, actor: UserRef): Promise<string> {
  const contract = await loadContract(input.contractId);
  const doc = await create<Document>(COLLECTIONS.documents, {
    clientId: contract.clientId,
    entityType: "contract",
    entityId: contract.id,
    name: input.name,
    url: input.url,
    version: contract.version,
    uploadedBy: actor.id,
    category: input.category || "Contrato",
    createdBy: actor.id,
  });
  await update<Contract>(COLLECTIONS.contracts, contract.id, { documentIds: [...contract.documentIds, doc.id] });
  await emitEvent({
    type: "document.added",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `Documento anexado ao contrato ${contract.number}: ${input.name}`,
    department: "financeiro",
    payload: { contractId: contract.id, documentId: doc.id, url: input.url, category: doc.category },
  });
  return doc.id;
}

// ---------------------------------------------------------------------------
// Cancelamento do contrato (D6)
// ---------------------------------------------------------------------------

export interface CancelContractOptions {
  /** "financeiro": ação na página do contrato; "churn": chamado pelo registro de cancelamento do CS. */
  source?: "financeiro" | "churn";
  /** Data do cancelamento (padrão: agora). */
  cancelledAt?: string;
}

export interface CancelContractResult {
  contract: Contract;
  cancelledBillingIds: string[];
  /** Em aberto, mas com o boleto já pago no banco (ou pagamento em processamento): NÃO canceladas, ficam para a baixa (2b-2c-2c). */
  keptPaidBillingIds: string[];
  cancelledProductIds: string[];
}

/**
 * Cancela o contrato: status "cancelado" com data, motivo e autor; cobranças em aberto/vencidas passam a
 * "cancelada" (menos as de boleto que o cliente já pagou no banco, que ficam para a baixa, com aviso ao Financeiro);
 * tarefas abertas do processo do contrato são canceladas; emite `contract.cancelled`
 * ({ contractId, reason, cancelledBillingIds }) — ponto de entrada para os efeitos em comissões (etapa 2).
 *
 * Pelo Financeiro só antes da liberação (a venda não se concretizou): produtos do cliente ainda em implantação
 * ligados ao contrato são cancelados. Contrato liberado é cancelado pelo CS (churn), que encerra produtos,
 * MRR e jornada e chama este mesmo serviço com `source: "churn"`.
 */
export async function cancelContract(input: { contractId: string; reason: string }, actor: UserRef, options: CancelContractOptions = {}): Promise<CancelContractResult> {
  const source = options.source ?? "financeiro";
  const reason = input.reason.trim();
  if (reason.length < 5) throw new Error("Descreva o motivo do cancelamento");
  const contract = await loadContract(input.contractId);
  if (contract.status === "cancelado") throw new Error("Este contrato já está cancelado");
  if (source === "financeiro" && contract.status === "liberado") {
    throw new Error("Contrato já liberado: registre o cancelamento no Customer Success (churn), que encerra produtos, receita e jornada do cliente");
  }
  const cancelledAt = options.cancelledAt ?? nowIso();
  const [billings, products, tasks] = await Promise.all([
    list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", contract.id]] }),
    list<ClientProduct>(COLLECTIONS.clientProducts, { where: [["contractId", "==", contract.id]] }),
    list<Task>(COLLECTIONS.tasks, { where: [["processId", "==", contract.id]] }),
  ]);

  const patch: Partial<Contract> = { status: "cancelado", cancelledAt, cancelReason: reason, cancelledBy: actor.id };
  const sendAtWrite = await writeContractReturningSend(contract.id, patch);
  // Ainda em assinatura na Clicksign: cancela lá também.
  if (!sendAtWrite.signedAt) await cancelClicksignSend(contract, sendAtWrite, actor, "O contrato foi cancelado.");

  // Cobranças em aberto/vencidas deixam de ser devidas (pagas ficam como estão). Emitidas no provedor conectado
  // são canceladas lá também (falha do provedor não impede o cancelamento local: fica na nota do evento). Boleto que
  // o cliente já pagou no banco NÃO é cancelado: a cobrança fica em aberto para a baixa (2b-2c-2c).
  const open = billings.filter((b) => b.status === "aberta" || b.status === "vencida");
  const stamp = nowIso();
  const providerNotes: string[] = [];
  const toCancel: Billing[] = [];
  const keptPaid: { billing: Billing; detail: string }[] = [];
  for (const b of open) {
    const r = await cancelChargeAtProvider(b);
    if (r.alreadyPaid) {
      keptPaid.push({ billing: b, detail: r.alreadyPaid });
      providerNotes.push(`${billingLabel(b)}: não cancelada, ${r.alreadyPaid}`);
      continue;
    }
    toCancel.push(b);
    if (r.note) providerNotes.push(`${billingLabel(b)}: ${r.note}`);
  }
  await batchSet(toCancel.map((b) => ({ collection: COLLECTIONS.billing, id: b.id, data: { ...billingCancellationPatch(b, actor, `Contrato ${contract.number} cancelado: ${reason}`, stamp), updatedAt: stamp }, merge: true })));
  await noticeCarneCancelled(toCancel, contract, `O contrato ${contract.number} foi cancelado`);
  const cancelledBillingIds = toCancel.map((b) => b.id);
  const keptPaidBillingIds = keptPaid.map(({ billing }) => billing.id);
  for (const { billing, detail } of keptPaid) {
    await recordKeptPaidBilling(billing, contract, { why: `O contrato ${contract.number} foi cancelado`, detail, decide: "Confira se o valor deve ser devolvido ao cliente.", key: "contrato" }, actor);
  }
  if (providerNotes.length > 0) {
    await emitEvent({
      type: "note.added",
      actor,
      clientId: contract.clientId,
      entity: { type: "contract", id: contract.id },
      title: `Cobranças do contrato ${contract.number} no provedor de cobrança`,
      description: providerNotes.join(" · "),
      department: "financeiro",
      payload: { contractId: contract.id, providerNotes },
      timeline: false,
    });
  }

  // Antes da liberação, os produtos ainda em implantação não serão entregues.
  const cancelledProductIds: string[] = [];
  if (source === "financeiro") {
    for (const p of products.filter((x) => x.status === "em_implantacao")) {
      await update<ClientProduct>(COLLECTIONS.clientProducts, p.id, { status: "cancelado", cancelledAt });
      cancelledProductIds.push(p.id);
    }
  }

  for (const task of tasks.filter((t) => t.processType === "contract" && OPEN_TASK.has(t.status))) {
    try {
      await cancelTaskInternal(task, actor, `Contrato ${contract.number} cancelado: ${reason}`);
    } catch (error) {
      console.error(`[financeiro] falha ao cancelar a tarefa ${task.id}`, error);
    }
  }

  const openAmount = toCancel.reduce((s, b) => s + b.amount, 0);
  const opp = contract.opportunityId ? await getById<Opportunity>(COLLECTIONS.opportunities, contract.opportunityId) : null;
  const sellerId = contract.sellerId ?? opp?.ownerId;
  const event = await emitEvent({
    type: "contract.cancelled",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `Contrato ${contract.number} cancelado`,
    description: [
      reason,
      cancelledBillingIds.length > 0 ? `${cancelledBillingIds.length} cobrança(s) em aberto cancelada(s) (${formatCurrency(openAmount)})` : keptPaid.length > 0 ? null : "sem cobranças em aberto",
      keptPaid.length > 0 ? `${keptPaid.length} cobrança(s) com o boleto já pago no banco ficaram em aberto para a baixa` : null,
      source === "churn" ? "cancelamento do cliente registrado pelo CS" : null,
    ]
      .filter(Boolean)
      .join(" · "),
    department: "financeiro",
    payload: {
      contractId: contract.id,
      reason,
      cancelledBillingIds,
      ...(keptPaidBillingIds.length > 0 ? { keptPaidBillingIds } : {}),
      cancelledProductIds,
      previousStatus: contract.status,
      source,
      cancelledAt,
      opportunityId: contract.opportunityId,
      saleNumber: contract.saleNumber ?? opp?.saleNumber,
      sellerId,
      ...auditChanges<Contract>(contract, { ...contract, ...patch }, ["status", "cancelReason"], reason),
    },
  });

  const financeManager = await getDepartmentManager("financeiro");
  const client = await getById<Client>(COLLECTIONS.clients, contract.clientId);
  await notify({
    userIds: [sellerId, contract.ownerId, financeManager?.id].filter((id, i, arr): id is string => Boolean(id) && id !== actor.id && arr.indexOf(id) === i),
    kind: "atencao",
    title: `Contrato cancelado: ${client?.tradeName ?? contract.number}`,
    body: `${contract.number} · ${reason}`,
    href: `/financeiro/contratos/${contract.id}`,
    entity: { type: "contract", id: contract.id },
    eventId: event.id,
  });
  return { contract: { ...contract, ...patch }, cancelledBillingIds, keptPaidBillingIds, cancelledProductIds };
}

// ---------------------------------------------------------------------------
// Gate financeiro e liberação para implantação
// ---------------------------------------------------------------------------

export interface ReleaseResult {
  contract: Contract;
  projectId: string | null;
  exception: boolean;
}

/**
 * Libera o contrato para implantação. Sem exceção, exige os critérios do gate (setting "gate_financeiro").
 * Com exceção (gestor/admin, se permitido), grava o motivo no step de workflow via completeGate.
 * Em seguida cria o projeto de implantação e emite financial.released (o handler do workflow avança
 * a etapa Financeiro → Implantação quando ela ainda estiver aberta).
 */
export async function releaseContract(contractId: string, actor: FinanceActor, exceptionReason?: string): Promise<ReleaseResult> {
  const contract = await loadContract(contractId);
  if (contract.status === "liberado") throw new Error("Este contrato já foi liberado");
  if (contract.status === "cancelado") throw new Error("Contrato cancelado não pode ser liberado");
  // Venda simples (certificado, seção 7.6): termina no pagamento; a emissão segue pela fila de Certificados.
  if (contract.saleMode === "venda_simples") throw new Error("Venda de certificado não tem liberação para implantação: depois do pagamento, a validação e a emissão seguem pela fila de Certificados");
  const [billings, settings, client] = await Promise.all([contractBillings(contract.id), getGateSettings(), loadClient(contract.clientId)]);
  const gate = evaluateReleaseGate(contract, billings, settings);
  const reason = exceptionReason?.trim();
  let exception = false;
  if (!gate.ok) {
    const missing = gate.checks.filter((c) => !c.ok).map((c) => c.label.toLowerCase());
    if (!reason) throw new Error(`Critérios do gate financeiro não cumpridos: ${missing.join(", ")}`);
    if (!settings.permiteExcecaoGestor) throw new Error("A configuração atual não permite liberar com pendência");
    if (!(actor.canReleaseWithPendency ?? actor.isManager)) throw new Error("Seu perfil não permite liberar com pendência");
    exception = true;
  }

  const now = nowIso();
  const startDate = contract.startDate ?? dueIso(dateKey(now));
  const endDate = contract.endDate ?? addMonthsIso(startDate, contract.termMonths);
  await update<Contract>(COLLECTIONS.contracts, contract.id, { status: "liberado", financialStatus: "aprovado", releasedAt: now, releasedBy: actor.id, startDate, endDate });
  await clearFields(COLLECTIONS.contracts, contract.id, contract.pendingReason ? ["pendingReason"] : []);
  const released: Contract = { ...contract, status: "liberado", financialStatus: "aprovado", releasedAt: now, releasedBy: actor.id, startDate, endDate, pendingReason: undefined };

  // Exceção: conclui a etapa Financeiro com o motivo informado (antes do evento, para ficar registrado no step).
  if (exception) await completeFinanceStepWithException(client, contract, actor, reason!, gate.checks.filter((c) => !c.ok).map((c) => c.label));

  // Ordem dos marcos na linha do tempo: "liberado para implantação" antes de "projeto de implantação criado".
  // O handler do workflow avança Financeiro → Implantação aqui; a criação do projeto (abaixo) grava o projectId no
  // contexto da jornada. Nenhum handler depende de payload.projectId neste evento.
  await emitEvent({
    type: "financial.released",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `Contrato ${contract.number} liberado para implantação${exception ? " (exceção)" : ""}`,
    description: exception ? `Liberado com pendência por ${actor.name}: ${reason}` : `Critérios atendidos: ${gate.checks.map((c) => c.label.toLowerCase()).join(", ")}`,
    department: "financeiro",
    payload: { contractId: contract.id, exceptionReason: exception ? reason : undefined, monthlyTotal: contract.monthlyTotal, setupTotal: contract.setupTotal, checks: gate.checks, ...auditChanges<Contract>(contract, released, ["status", "financialStatus", "startDate", "endDate"], exception ? reason : undefined) },
  });

  // Criação do projeto: caminho único no módulo de Implantação (combina templates, SLA, evento implementation.created).
  const project = await createProjectFromContract(released, actor, client);

  // Tarefas do processo do contrato (emitir contrato, gerar cobrança e liberar) ficam concluídas.
  const tasks = await list<Task>(COLLECTIONS.tasks, { where: [["processId", "==", contract.id]] });
  for (const task of tasks.filter((t) => t.processType === "contract" && OPEN_TASK.has(t.status))) {
    try {
      await completeTaskInternal(task, actor);
    } catch (error) {
      console.error(`[financeiro] falha ao concluir a tarefa ${task.id}`, error);
    }
  }

  return { contract: released, projectId: project?.id ?? null, exception };
}

function addMonthsIso(iso: string, months: number): string {
  const d = new Date(iso);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, d.getUTCDate(), 12)).toISOString();
}

async function completeFinanceStepWithException(client: Client, contract: Contract, actor: FinanceActor, reason: string, missing: string[]): Promise<void> {
  if (!client.workflowInstanceId) return;
  const instance = await getById<WorkflowInstance>(COLLECTIONS.workflowInstances, client.workflowInstanceId);
  if (!instance || instance.status !== "ativo" || instance.currentStageKey !== "financeiro" || !instance.currentStepId) return;
  if (instance.context.contractId !== contract.id) {
    await update<WorkflowInstance>(COLLECTIONS.workflowInstances, instance.id, { context: { ...instance.context, contractId: contract.id } });
  }
  const result = await completeGate({
    stepId: instance.currentStepId,
    actor: { id: actor.id, name: actor.name, role: actor.role },
    exceptionReason: `Liberação financeira com pendência: ${reason} (pendente: ${missing.join(", ") || "—"})`,
    notes: `Contrato ${contract.number} liberado por exceção.`,
  });
  if (result.status !== "completed") console.warn(`[financeiro] etapa financeiro do cliente ${client.id} não concluída por exceção: ${result.status}`);
}

// ---------------------------------------------------------------------------
// Handlers (chamados por src/server/events/handlers/finance.ts)
// ---------------------------------------------------------------------------

/**
 * contract.signed → tarefa "Gerar cobrança e liberar" para o responsável financeiro.
 *
 * Uma tarefa financeira por etapa do contrato: a tarefa da venda ("Emitir contrato e cobrança", criada no ganho)
 * cobre gerar o contrato e conseguir a assinatura; assinado por todos, ela é concluída aqui e a etapa seguinte
 * (gerar cobranças, confirmar o pagamento exigido e liberar) passa a ser a única tarefa aberta do contrato.
 */
export async function onContractSigned(event: DomainEvent): Promise<void> {
  const contract = await getById<Contract>(COLLECTIONS.contracts, event.entityId ?? "");
  if (!contract) return;
  const client = await getById<Client>(COLLECTIONS.clients, contract.clientId);
  const assigneeId = contract.ownerId ?? (await getDepartmentManager("financeiro"))?.id;
  const title = `Gerar cobrança e liberar: ${client?.tradeName ?? contract.number}`;
  const existing = await list<Task>(COLLECTIONS.tasks, { where: [["processId", "==", contract.id]] });
  const actor = { id: event.actorId, name: event.actorName };
  const done = (t: Task) => (t.origin === "evento" && t.title.startsWith("Emitir contrato e cobrança")) || t.title.startsWith(LATE_SIGNATURE_TASK_PREFIX);
  for (const task of existing.filter((t) => t.processType === "contract" && done(t) && OPEN_TASK.has(t.status))) {
    try {
      await completeTaskInternal(task, actor);
    } catch (error) {
      console.error(`[financeiro] falha ao concluir a tarefa ${task.id} após a assinatura`, error);
    }
  }
  // Já liberado (assinatura colhida depois, com a implantação andando): não há cobrança a gerar nem liberação a fazer.
  if (contract.status === "liberado") return;
  if (existing.some((t) => t.title === title && t.status !== "cancelada")) return;
  const billed = hasLockedValues(await list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", contract.id]] }));
  const holidays = await getHolidays();
  await createTaskInternal(
    {
      title,
      description: `Contrato ${contract.number} v${contract.version} assinado por todos. ${billed ? "As cobranças já foram geradas: confirme" : "Gere as cobranças, confirme"} o pagamento exigido e libere para a implantação.`,
      clientId: contract.clientId,
      assigneeId,
      departmentId: "financeiro",
      priority: "alta",
      dueAt: addBusinessHours(new Date(event.occurredAt), 8, holidays).toISOString(),
      processType: "contract",
      processId: contract.id,
      origin: "evento",
      sourceEventId: event.id,
      checklist: [...(billed ? [] : ["Gerar cobranças"]), "Confirmar pagamento exigido", "Liberar para implantação"],
      tags: ["financeiro", "contrato"],
    },
    actor,
  );
  if (assigneeId) {
    await notify({
      userIds: [assigneeId],
      kind: "acao",
      title: `Contrato assinado: ${client?.tradeName ?? contract.number}`,
      body: `Contrato ${contract.number} assinado por todos. Próximo passo: ${billed ? "confirmar o pagamento" : "gerar cobrança"} e liberar.`,
      href: `/financeiro/contratos/${contract.id}`,
      entity: { type: "contract", id: contract.id },
      eventId: event.id,
    });
  }
}

/**
 * payment.overdue → avisa o financeiro (responsável e gestor) e o vendedor do cliente. Com muitas vencidas de uma vez
 * (`groupedNotice`), o aviso é um só, da varredura `cobrancas_vencidas` (src/server/finance/alerts.ts).
 */
export async function onPaymentOverdue(event: DomainEvent): Promise<void> {
  if (event.payload.groupedNotice === true) return;
  const billingId = event.entityType === "billing" && event.entityId ? event.entityId : String(event.payload.billingId ?? "");
  const billing = billingId ? await getById<Billing>(COLLECTIONS.billing, billingId) : null;
  if (!billing) return;
  const [contract, client, financeManager] = await Promise.all([getById<Contract>(COLLECTIONS.contracts, billing.contractId), getById<Client>(COLLECTIONS.clients, billing.clientId), getDepartmentManager("financeiro")]);
  const targets = [contract?.ownerId, financeManager?.id, client?.ownerSalesId].filter((id): id is string => Boolean(id));
  await notify({
    userIds: targets,
    kind: "atencao",
    title: `Cobrança vencida: ${client?.tradeName ?? "cliente"}`,
    body: `${billingLabel(billing)} de ${formatCurrency(billing.amount)} venceu em ${formatDate(billing.dueDate)}.`,
    href: contract ? `/financeiro/contratos/${contract.id}` : `/financeiro/cobrancas?status=vencida`,
    entity: { type: "billing", id: billing.id },
    eventId: event.id,
  });
}
