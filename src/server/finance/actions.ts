"use server";
/**
 * Server Actions do módulo Financeiro (contratos e cobranças). Padrão: requirePermission(chave do catálogo,
 * src/domain/permissions/financeiro.ts) → validação zod → escopo do registro (assert*Access: fora da tela/escopo =
 * PermissionError; inexistente = BusinessError) → serviço (regras e eventos) → revalidatePath. Todas devolvem
 * ActionResult com mensagem em português; falhas pelo tratamento único (failAction, que relança redirect/notFound).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { can, failAction, PermissionError, requirePermission } from "@/server/auth/session";
import { canSeeClient } from "@/server/clients/access";
import { getById } from "@/server/db";
import { COLLECTIONS, type ActionResult, type Address, type Client, type CurrentUser, type UserRef } from "@/domain/types";
import { lookupCep, lookupCnpj } from "@/server/clients/data-suggestions";
import type { BillingContactInfo } from "./service";
import { applyAmendment, cancelAmendment, createAmendment, registerAmendmentSignature, sendAmendmentForSignature } from "./amendments";
import {
  addContractDocument,
  addContactAsSigner,
  addSignerFrom,
  cancelBilling,
  cancelContract,
  completeBillingData,
  createManualContract,
  ensureContractForOpportunity,
  getBillingContactInfo,
  generateBillings,
  generateNextBillings,
  registerBillingCall,
  registerBoleto,
  registerPayment,
  registerPendency,
  releaseContract,
  removeSigner,
  editSigner,
  resolvePendency,
  reversePayment,
  sendBillingMessage,
  sendBillingWhatsapp,
  sendForSignature,
  registerManualSignature,
  sendSignatureReminder,
  setRepresentativeDocument,
  updateContractConditions,
  updateContractItems,
  type BillingChannelResult,
} from "./service";
import {
  amendmentIdSchema,
  amendmentInputSchema,
  amendmentSignatureSchema,
  applyReadjustmentSchema,
  billingBeforeSignatureSchema,
  billingContactSchema,
  cancelAmendmentSchema,
  billingDataSchema,
  billingIdSchema,
  cancelBillingSchema,
  cancelContractSchema,
  contractDocumentSchema,
  contractIdSchema,
  externalSignatureSchema,
  manualContractSchema,
  manualSignatureSchema,
  opportunityIdSchema,
  pendencySchema,
  registerBoletoSchema,
  registerPaymentSchema,
  releaseBankEmissionSchema,
  scheduleBankEmissionSchema,
  adoptBankBoletoSchema,
  writeOffBankBoletoSchema,
  emitBillingAtBankSchema,
  generateBillingsSchema,
  standaloneBillingSchema,
  bulkBillingsSchema,
  bulkContractsSchema,
  releaseSchema,
  resolvePendencySchema,
  reversePaymentSchema,
  sendBillingMessageSchema,
  newContactSignerSchema,
  representativeDocumentSchema,
  signerPickSchema,
  signerRefSchema,
  signerEditSchema,
  skipReadjustmentSchema,
  updateConditionsSchema,
  updateItemsSchema,
  zodMessage,
} from "./schemas";
import { clearBillingBeforeSignature, registerExternalSignature, setBillingBeforeSignature } from "./signature-situation";
import { createStandaloneBillings } from "./standalone";
import { assertAmendmentAccess, assertBillingAccess, assertClientBillingAccess, assertContractAccess, assertOpportunityContractAccess, canSeeContractValues } from "./access";
import { emitBillingAtBank, releaseBankEmission, scheduleBankEmission, writeOffBankBoleto, type EmissionOutcome, type WrittenOffBoleto } from "./bank-emission";
import { previewBulkEmission, previewBulkGeneration, type BulkEmissionPreview, type BulkGenerationItem } from "./bulk";
import { adoptBankBoletoAndCheck, checkBankPayment, recheckBankBoletoAndCheck, type AdoptBoletoResult, type BankCheckResult, type RecheckBoletoResult } from "./bank-payments";

type Failure = { ok: false; error: string };

/** Validação: a primeira mensagem do zod (como antes); o resto pelo tratamento único (failAction). */
function fail(error: unknown, fallback: string): Failure {
  if (error instanceof z.ZodError) return { ok: false, error: zodMessage(error) };
  return failAction(error, fallback, "financeiro");
}

const actorOf = (user: CurrentUser): UserRef => ({ id: user.id, name: user.name });

function revalidateFinance(clientId?: string, contractId?: string) {
  revalidatePath("/financeiro", "layout");
  if (contractId) revalidatePath(`/financeiro/contratos/${contractId}`);
  if (clientId) revalidatePath(`/clientes/${clientId}`);
  revalidatePath("/workflow", "layout");
  revalidatePath("/tarefas");
  revalidatePath("/meu-dia");
}

async function clientOfContract(contractId: string): Promise<string | undefined> {
  const c = await getById<{ id: string; organizationId: string; createdAt: string; updatedAt: string; clientId: string }>(COLLECTIONS.contracts, contractId);
  return c?.clientId;
}

// ---------------------------------------------------------------------------
// Contrato
// ---------------------------------------------------------------------------

export async function createContractFromOpportunityAction(input: unknown): Promise<ActionResult<{ contractId: string }>> {
  try {
    const user = await requirePermission("financeiro.contratos.criar");
    const { opportunityId } = opportunityIdSchema.parse(input);
    await assertOpportunityContractAccess(user, opportunityId);
    const contract = await ensureContractForOpportunity(opportunityId, actorOf(user));
    if (!contract) return { ok: false, error: "A oportunidade não está marcada como ganha" };
    revalidateFinance(contract.clientId, contract.id);
    return { ok: true, data: { contractId: contract.id } };
  } catch (error) {
    return fail(error, "Não foi possível gerar o contrato");
  }
}

export async function createManualContractAction(input: unknown): Promise<ActionResult<{ contractId: string }>> {
  try {
    const user = await requirePermission("financeiro.contratos.criar");
    const data = manualContractSchema.parse(input);
    const contract = await createManualContract(data, actorOf(user));
    revalidateFinance(contract.clientId, contract.id);
    return { ok: true, data: { contractId: contract.id } };
  } catch (error) {
    return fail(error, "Não foi possível criar o contrato");
  }
}

export async function updateContractItemsAction(input: unknown): Promise<ActionResult<{ versioned: boolean }>> {
  try {
    const user = await requirePermission("financeiro.contratos.editar");
    const data = updateItemsSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const result = await updateContractItems(data.contractId, data.items, actorOf(user));
    revalidateFinance(result.contract.clientId, data.contractId);
    return { ok: true, data: { versioned: result.versioned } };
  } catch (error) {
    return fail(error, "Não foi possível salvar os itens");
  }
}

export async function updateContractConditionsAction(input: unknown): Promise<ActionResult<{ versioned: boolean }>> {
  try {
    const user = await requirePermission("financeiro.contratos.editar");
    const data = updateConditionsSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const result = await updateContractConditions(data, actorOf(user));
    revalidateFinance(await clientOfContract(data.contractId), data.contractId);
    return { ok: true, data: result };
  } catch (error) {
    return fail(error, "Não foi possível salvar as condições");
  }
}

export async function completeBillingDataAction(input: unknown): Promise<ActionResult<{ filled: string[] }>> {
  try {
    const user = await requirePermission("financeiro.contratos.editar");
    const data = billingDataSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const result = await completeBillingData(data, actorOf(user));
    revalidateFinance(await clientOfContract(data.contractId), data.contractId);
    return { ok: true, data: result };
  } catch (error) {
    return fail(error, "Não foi possível salvar os dados de faturamento");
  }
}

const lookupSchema = z.object({
  contractId: z.string().trim().min(1, "Contrato inválido"),
  /** Com CEP: endereço do CEP. Sem: dados públicos do CNPJ do cliente (endereço, e-mail, telefone, sócios). */
  cep: z.string().trim().max(12).optional(),
});

/**
 * Consulta pública (BrasilAPI) para preencher o faturamento sem digitar: CNPJ do cliente do contrato ou um CEP. Só
 * leitura: devolve sugestões; nada é gravado até "Completar dados".
 */
export async function lookupClientDataAction(input: unknown): Promise<ActionResult<{ address?: Address; email?: string; phone?: string; partners: string[]; situation?: string; source: string }>> {
  try {
    const user = await requirePermission("financeiro.contratos.editar");
    const data = lookupSchema.parse(input);
    const contract = await assertContractAccess(user, data.contractId);
    if (data.cep) return { ok: true, data: { address: await lookupCep(data.cep), partners: [], source: "Correios (CEP)" } };
    const client = await getById<Client>(COLLECTIONS.clients, contract.clientId);
    const result = await lookupCnpj(client?.document ?? "");
    return { ok: true, data: { ...result, source: "Receita Federal (CNPJ)" } };
  } catch (error) {
    return fail(error, "Não foi possível consultar agora; preencha à mão");
  }
}

/** Signatário escolhido no cadastro (contato do cliente ou usuário ativo): o servidor resolve nome e e-mail. */
export async function addSignerAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.contratos.assinatura.editar");
    const data = signerPickSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    await addSignerFrom(data, actorOf(user));
    revalidateFinance(undefined, data.contractId);
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Não foi possível adicionar o signatário");
  }
}

/**
 * Contato novo do cliente que já entra como signatário. Além da chave de assinatura, exige poder cadastrar contatos
 * e ver o cliente no escopo de Clientes 360º (as mesmas regras da action de contatos). Validação completa antes de
 * gravar: contato só é criado se o signatário também puder entrar.
 */
export async function addContactAsSignerAction(input: unknown): Promise<ActionResult<{ contactId: string }>> {
  try {
    const user = await requirePermission("financeiro.contratos.assinatura.editar");
    const data = newContactSignerSchema.parse(input);
    const contract = await assertContractAccess(user, data.contractId);
    if (!can(user, "operacao.clientes.contatos.editar")) throw new PermissionError();
    const client = await getById<Client>(COLLECTIONS.clients, contract.clientId);
    if (!client || !(await canSeeClient(user, client))) throw new PermissionError();
    const result = await addContactAsSigner(data, actorOf(user), user.departmentId);
    revalidateFinance(client.id, data.contractId);
    return { ok: true, data: result };
  } catch (error) {
    return fail(error, "Não foi possível cadastrar o contato como signatário");
  }
}

/**
 * CPF de quem assina pelo cliente, informado no painel de pendências do contrato: grava no contato que é essa pessoa
 * ou cadastra o signatário como contato do cliente. Mesmas exigências de cadastrar contato pelo contrato.
 */
export async function setRepresentativeDocumentAction(input: unknown): Promise<ActionResult<{ contactId: string; created: boolean; name: string }>> {
  try {
    const user = await requirePermission("financeiro.contratos.assinatura.editar");
    const data = representativeDocumentSchema.parse(input);
    const contract = await assertContractAccess(user, data.contractId);
    if (!can(user, "operacao.clientes.contatos.editar")) throw new PermissionError();
    const client = await getById<Client>(COLLECTIONS.clients, contract.clientId);
    if (!client || !(await canSeeClient(user, client))) throw new PermissionError();
    const result = await setRepresentativeDocument(data, actorOf(user), user.departmentId);
    revalidateFinance(client.id, data.contractId);
    return { ok: true, data: result };
  } catch (error) {
    return fail(error, "Não foi possível salvar o CPF");
  }
}

/**
 * Corrige nome/e-mail/papel de quem assina. Gravar também no contato do cliente exige as mesmas chaves de cadastrar
 * contato pelo contrato (editar contatos e ver o cliente no escopo de Clientes 360º).
 */
export async function editSignerAction(input: unknown): Promise<ActionResult<{ contactCreated: boolean; otherContracts: number }>> {
  try {
    const user = await requirePermission("financeiro.contratos.assinatura.editar");
    const data = signerEditSchema.parse(input);
    const contract = await assertContractAccess(user, data.contractId);
    if (data.updateContact) {
      if (!can(user, "operacao.clientes.contatos.editar")) throw new PermissionError();
      const client = await getById<Client>(COLLECTIONS.clients, contract.clientId);
      if (!client || !(await canSeeClient(user, client))) throw new PermissionError();
    }
    const result = await editSigner(data, actorOf(user), user.departmentId);
    revalidateFinance(contract.clientId, data.contractId);
    return { ok: true, data: { contactCreated: result.contactCreated, otherContracts: result.otherContracts } };
  } catch (error) {
    return fail(error, "Não foi possível corrigir o signatário");
  }
}

export async function removeSignerAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.contratos.assinatura.editar");
    const data = signerRefSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    await removeSigner(data, actorOf(user));
    revalidateFinance(undefined, data.contractId);
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Não foi possível remover o signatário");
  }
}

export async function sendForSignatureAction(input: unknown): Promise<ActionResult<{ envelopeId: string }>> {
  try {
    const user = await requirePermission("financeiro.contratos.assinatura.enviar");
    const { contractId } = contractIdSchema.parse(input);
    await assertContractAccess(user, contractId);
    const contract = await sendForSignature(contractId, actorOf(user));
    revalidateFinance(contract.clientId, contractId);
    return { ok: true, data: { envelopeId: contract.signatureEnvelopeId ?? "" } };
  } catch (error) {
    return fail(error, "Não foi possível enviar para assinatura");
  }
}

export async function registerManualSignatureAction(input: unknown): Promise<ActionResult<{ allSigned: boolean }>> {
  try {
    const user = await requirePermission("financeiro.contratos.assinatura.assinar");
    const data = manualSignatureSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const result = await registerManualSignature(data, actorOf(user));
    revalidateFinance(await clientOfContract(data.contractId), data.contractId);
    return { ok: true, data: result };
  } catch (error) {
    return fail(error, "Não foi possível registrar a assinatura");
  }
}

export async function sendSignatureReminderAction(input: unknown): Promise<ActionResult<{ delivered: boolean; manual: boolean }>> {
  try {
    const user = await requirePermission("financeiro.contratos.assinatura.enviar");
    const data = signerRefSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const result = await sendSignatureReminder(data.contractId, data.email, actorOf(user));
    revalidateFinance(await clientOfContract(data.contractId), data.contractId);
    return { ok: true, data: result };
  } catch (error) {
    return fail(error, "Não foi possível enviar o lembrete");
  }
}

// ---------------------------------------------------------------------------
// Aditivos (D25) — quem opera o Financeiro
// ---------------------------------------------------------------------------

export async function createAmendmentAction(input: unknown): Promise<ActionResult<{ amendmentId: string; number: string; requiresSignature: boolean }>> {
  try {
    const user = await requirePermission("financeiro.contratos.aditivos.criar");
    const data = amendmentInputSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const a = await createAmendment(data, actorOf(user));
    revalidateFinance(a.clientId, a.contractId);
    return { ok: true, data: { amendmentId: a.id, number: a.number, requiresSignature: a.requiresSignature } };
  } catch (error) {
    return fail(error, "Não foi possível criar o aditivo");
  }
}

export async function sendAmendmentForSignatureAction(input: unknown): Promise<ActionResult<{ number: string }>> {
  try {
    const user = await requirePermission("financeiro.contratos.aditivos.enviar");
    const { amendmentId } = amendmentIdSchema.parse(input);
    await assertAmendmentAccess(user, amendmentId);
    const a = await sendAmendmentForSignature(amendmentId, actorOf(user));
    revalidateFinance(a.clientId, a.contractId);
    return { ok: true, data: { number: a.number } };
  } catch (error) {
    return fail(error, "Não foi possível gerar o termo aditivo para assinatura");
  }
}

export async function registerAmendmentSignatureAction(input: unknown): Promise<ActionResult<{ allSigned: boolean }>> {
  try {
    const user = await requirePermission("financeiro.contratos.aditivos.assinar");
    const data = amendmentSignatureSchema.parse(input);
    await assertAmendmentAccess(user, data.amendmentId);
    const r = await registerAmendmentSignature(data, actorOf(user));
    revalidateFinance(r.amendment.clientId, r.amendment.contractId);
    return { ok: true, data: { allSigned: r.allSigned } };
  } catch (error) {
    return fail(error, "Não foi possível registrar a assinatura do aditivo");
  }
}

export async function applyAmendmentAction(input: unknown): Promise<ActionResult<{ version: number; billingsRebuilt: number; billingsCreated: number; billingsKeptPaid: number }>> {
  try {
    const user = await requirePermission("financeiro.contratos.aditivos.aplicar");
    const { amendmentId } = amendmentIdSchema.parse(input);
    await assertAmendmentAccess(user, amendmentId);
    const r = await applyAmendment(amendmentId, actorOf(user));
    revalidateFinance(r.contract.clientId, r.contract.id);
    revalidatePath("/clientes", "layout");
    revalidatePath("/cs", "layout");
    return { ok: true, data: { version: r.contract.version, billingsRebuilt: r.billings.cancelled.length, billingsCreated: r.billings.created.length, billingsKeptPaid: r.billings.keptPaid.length } };
  } catch (error) {
    return fail(error, "Não foi possível aplicar o aditivo");
  }
}

export async function applyContractReadjustmentAction(input: unknown): Promise<ActionResult<{ amendmentNumber?: string; monthlyBefore: number; monthlyAfter: number }>> {
  try {
    const user = await requirePermission("financeiro.contratos.reajuste.aplicar");
    // O reajuste muda a mensalidade e devolve os valores: exige ver os valores do contrato (A13), como a tela supõe.
    if (!canSeeContractValues(user)) throw new PermissionError("Aplicar o reajuste exige visualizar os valores do contrato");
    const data = applyReadjustmentSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const { applyReadjustmentNow } = await import("./readjustments");
    const r = await applyReadjustmentNow(data, actorOf(user));
    revalidateFinance(undefined, data.contractId);
    revalidatePath("/clientes", "layout");
    return { ok: true, data: r };
  } catch (error) {
    return fail(error, "Não foi possível aplicar o reajuste");
  }
}

export async function skipContractReadjustmentAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.contratos.reajuste.dispensar");
    const data = skipReadjustmentSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const { skipReadjustment } = await import("./readjustments");
    await skipReadjustment(data, actorOf(user));
    revalidateFinance(undefined, data.contractId);
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Não foi possível dispensar o reajuste");
  }
}

export async function cancelAmendmentAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.contratos.aditivos.cancelar");
    const data = cancelAmendmentSchema.parse(input);
    await assertAmendmentAccess(user, data.amendmentId);
    const a = await cancelAmendment(data.amendmentId, data.reason, actorOf(user));
    revalidateFinance(a.clientId, a.contractId);
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Não foi possível cancelar o aditivo");
  }
}

// ---------------------------------------------------------------------------
// Cobranças
// ---------------------------------------------------------------------------

/** «Cobrar agora, assinar depois»: libera as cobranças antes da assinatura (ou muda motivo e prazo). */
export async function setBillingBeforeSignatureAction(input: unknown): Promise<ActionResult<{ extended: boolean }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.gerar");
    const data = billingBeforeSignatureSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const { clientId, extended } = await setBillingBeforeSignature(data, actorOf(user));
    revalidateFinance(clientId, data.contractId);
    return { ok: true, data: { extended } };
  } catch (error) {
    return fail(error, "Não foi possível liberar a cobrança antes da assinatura");
  }
}

/** Volta ao normal: cobranças só depois da assinatura (enquanto nenhuma foi gerada). */
export async function clearBillingBeforeSignatureAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.cobrancas.gerar");
    const { contractId } = contractIdSchema.parse(input);
    await assertContractAccess(user, contractId);
    const { clientId } = await clearBillingBeforeSignature(contractId, actorOf(user));
    revalidateFinance(clientId, contractId);
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Não foi possível voltar a esperar a assinatura");
  }
}

/** «Já assinado fora»: o arquivo assinado, já nos documentos do cliente, passa a ser o contrato assinado. */
export async function registerExternalSignatureAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.cobrancas.gerar");
    const data = externalSignatureSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const { clientId } = await registerExternalSignature(data, actorOf(user));
    revalidateFinance(clientId, data.contractId);
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Não foi possível registrar o contrato assinado");
  }
}

export async function generateBillingsAction(input: unknown): Promise<ActionResult<{ count: number }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.gerar");
    const { contractId, batch } = generateBillingsSchema.parse(input);
    await assertContractAccess(user, contractId);
    const created = await generateBillings(contractId, actorOf(user));
    // Em lote, quem chama atualiza a tela uma vez só, no fim.
    if (!batch) revalidateFinance(created[0]?.clientId, contractId);
    return { ok: true, data: { count: created.length } };
  } catch (error) {
    return fail(error, "Não foi possível gerar as cobranças");
  }
}

/** «Nova cobrança»: cobrança sem contrato, ligada só ao cliente (uma ou uma por mês). */
export async function createStandaloneBillingsAction(input: unknown): Promise<ActionResult<{ reference: string; billingIds: string[] }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.gerar");
    const data = standaloneBillingSchema.parse(input);
    await assertClientBillingAccess(user, data.clientId);
    const created = await createStandaloneBillings(data, actorOf(user));
    revalidateFinance(data.clientId);
    return { ok: true, data: { reference: created[0].reference!, billingIds: created.map((b) => b.id) } };
  } catch (error) {
    return fail(error, "Não foi possível criar a cobrança");
  }
}

/** Prévia de «Gerar cobranças» em lote: o que cada contrato marcado geraria, ou por que não gera. Não grava nada. */
export async function previewBulkGenerationAction(input: unknown): Promise<ActionResult<BulkGenerationItem[]>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.gerar");
    const { contractIds } = bulkContractsSchema.parse(input);
    return { ok: true, data: await previewBulkGeneration(user, contractIds) };
  } catch (error) {
    return fail(error, "Não foi possível conferir os contratos");
  }
}

/** Prévia de «Emitir no banco» em lote: quais cobranças marcadas estão prontas e o que falta nas outras. Não chama o banco. */
export async function previewBulkEmissionAction(input: unknown): Promise<ActionResult<BulkEmissionPreview>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    const { billingIds } = bulkBillingsSchema.parse(input);
    return { ok: true, data: await previewBulkEmission(user, billingIds) };
  } catch (error) {
    return fail(error, "Não foi possível conferir as cobranças");
  }
}

/** Próximas mensalidades (D24b): horizonte rolante ou o que falta do prazo; idempotente (ids determinísticos). */
export async function generateNextBillingsAction(input: unknown): Promise<ActionResult<{ count: number; skipped: number }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.gerar");
    const { contractId } = contractIdSchema.parse(input);
    await assertContractAccess(user, contractId);
    const r = await generateNextBillings(contractId, actorOf(user), { source: "manual", reason: `Gerado por ${user.name} na página do contrato` });
    revalidateFinance(r.created[0]?.clientId ?? (await clientOfContract(contractId)), contractId);
    return { ok: true, data: { count: r.created.length, skipped: r.skipped } };
  } catch (error) {
    return fail(error, "Não foi possível gerar as próximas cobranças");
  }
}

export async function registerPaymentAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.cobrancas.baixar");
    const data = registerPaymentSchema.parse(input);
    await assertBillingAccess(user, data.billingId);
    // Pela tela a origem é SEMPRE manual: provedor/conciliação só entram pelo webhook e pela varredura.
    const paid = await registerPayment({ ...data, source: "manual" }, actorOf(user));
    revalidateFinance(paid.clientId, paid.contractId);
    revalidatePath("/vendas", "layout");
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Não foi possível registrar o pagamento");
  }
}

/** Boleto emitido no banco/ERP registrado na cobrança (linha digitável, nosso número, PDF, PIX). */
export async function registerBoletoAction(input: unknown): Promise<ActionResult<{ hasPdf: boolean }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.criar");
    const data = registerBoletoSchema.parse(input);
    await assertBillingAccess(user, data.billingId);
    const billing = await registerBoleto(data, actorOf(user));
    revalidateFinance(billing.clientId, billing.contractId);
    return { ok: true, data: { hasPdf: Boolean(billing.boleto?.pdfUrl) } };
  } catch (error) {
    return fail(error, "Não foi possível registrar o boleto");
  }
}

/**
 * «Emitir no banco» (Bradesco 2b-2c): registra agora o boleto da cobrança no provedor de cobrança conectado. Desfecho
 * do banco (emitido, a conferir, recusado, em dúvida) volta como sucesso com o tipo — a tela mostra o que fazer; só
 * "não pode emitir agora" vira erro.
 */
export async function emitBillingAtBankAction(input: unknown): Promise<ActionResult<{ kind: Exclude<EmissionOutcome["kind"], "bloqueado">; message: string; details: string[] }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    const data = emitBillingAtBankSchema.parse(input);
    const billing = await assertBillingAccess(user, data.billingId);
    const out = await emitBillingAtBank(data.billingId, actorOf(user), { mode: "manual", confirmedNoBoleto: data.confirmed === true });
    if (out.kind === "bloqueado") return { ok: false, error: out.message };
    // Em lote, quem chama atualiza a tela uma vez só, no fim.
    if (!data.batch) revalidateFinance(billing.clientId, billing.contractId);
    const details = out.kind === "emitido" ? out.warnings : out.kind === "a_conferir" ? out.problems : [];
    return { ok: true, data: { kind: out.kind, message: out.message, details } };
  } catch (error) {
    return fail(error, "Não foi possível emitir o boleto no banco");
  }
}

/** «Liberar nova emissão»: a cobrança em dúvida volta para a emissão no banco (o boleto NÃO existe no Net Empresa). */
export async function releaseBankEmissionAction(input: unknown): Promise<ActionResult<{ scheduled: boolean }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    const data = releaseBankEmissionSchema.parse(input);
    await assertBillingAccess(user, data.billingId);
    const billing = await releaseBankEmission(data.billingId, actorOf(user));
    revalidateFinance(billing.clientId, billing.contractId);
    return { ok: true, data: { scheduled: billing.chargeStatus === "emissao_agendada" } };
  } catch (error) {
    return fail(error, "Não foi possível liberar a emissão");
  }
}

/**
 * «Voltar para a emissão automática»: a cobrança "aguardando emissão manual" (sem boleto, vencendo depois de amanhã; a
 * regra completa é `scheduleBlocker`) volta para a emissão automática no banco, depois de conferir no Net Empresa que não
 * há boleto dela. `batch`: em lote, quem chama atualiza a tela uma vez só, no fim.
 */
export async function scheduleBankEmissionAction(input: unknown): Promise<ActionResult<{ emitFrom: string }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    const data = scheduleBankEmissionSchema.parse(input);
    const billing = await assertBillingAccess(user, data.billingId);
    const out = await scheduleBankEmission(data.billingId, actorOf(user), { confirmedNoBoleto: data.confirmed });
    if (!data.batch) revalidateFinance(billing.clientId, billing.contractId);
    return { ok: true, data: { emitFrom: out.emitFrom } };
  } catch (error) {
    return fail(error, "Não foi possível voltar a cobrança para a emissão automática");
  }
}

/**
 * «Achei o boleto no banco» (Bradesco 2b-2c-2d): na cobrança com a emissão em dúvida, liga o boleto achado no Net
 * Empresa pelo nosso número, depois de consultar e conferir no banco; se ele já foi pago, dá a baixa pelo caminho da
 * conciliação. O que não confere volta como erro, e a cobrança fica como estava.
 */
export async function adoptBankBoletoAction(input: unknown): Promise<ActionResult<Pick<AdoptBoletoResult, "kind" | "message" | "divergent"> & { details: string[] }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    const data = adoptBankBoletoSchema.parse(input);
    const billing = await assertBillingAccess(user, data.billingId);
    const out = await adoptBankBoletoAndCheck(data.billingId, data.nossoNumero, actorOf(user));
    revalidateFinance(billing.clientId, billing.contractId);
    return { ok: true, data: { kind: out.kind, message: out.message, details: out.warnings, ...(out.divergent ? { divergent: true } : {}) } };
  } catch (error) {
    return fail(error, "Não foi possível ligar o boleto à cobrança");
  }
}

/**
 * «Conferir de novo» (boleto a conferir, 2b-2c-2d-2): refaz a conferência do boleto no banco — passou, ele fica
 * liberado para envio; pago, a baixa sai na hora. Continuar com diferenças volta como sucesso (a tela mostra quais).
 */
export async function recheckBankBoletoAction(input: unknown): Promise<ActionResult<RecheckBoletoResult>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    const { billingId } = billingIdSchema.parse(input);
    const billing = await assertBillingAccess(user, billingId);
    const out = await recheckBankBoletoAndCheck(billingId, actorOf(user));
    revalidateFinance(billing.clientId, billing.contractId);
    return { ok: true, data: out };
  } catch (error) {
    return fail(error, "Não foi possível conferir o boleto no banco");
  }
}

/**
 * «Baixar no banco» (boleto a conferir, inclusive o da cobrança cancelada ou paga no meio da emissão): pede a baixa do
 * boleto ao banco. A cobrança em aberto fica sem boleto, esperando «Emitir no banco» (decisão D-c, 10/12/2026).
 */
export async function writeOffBankBoletoAction(input: unknown): Promise<ActionResult<Pick<WrittenOffBoleto, "kind" | "reopened" | "attention" | "message">>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.emitir");
    const data = writeOffBankBoletoSchema.parse(input);
    const billing = await assertBillingAccess(user, data.billingId);
    const out = await writeOffBankBoleto(data.billingId, actorOf(user));
    revalidateFinance(billing.clientId, billing.contractId);
    return { ok: true, data: { kind: out.kind, reopened: out.reopened, attention: out.attention, message: out.message } };
  } catch (error) {
    return fail(error, "Não foi possível baixar o boleto no banco");
  }
}

/**
 * «Conferir pagamento» (Bradesco 2b-2c-2b): consulta agora no banco o boleto da cobrança e, se pago, dá a baixa pelo
 * mesmo caminho da conciliação automática. O que o banco disse volta como sucesso com o tipo (a tela mostra o texto).
 */
export async function checkBankPaymentAction(input: unknown): Promise<ActionResult<Pick<BankCheckResult, "kind" | "message" | "divergent">>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.boleto.conferir");
    const { billingId } = billingIdSchema.parse(input);
    const billing = await assertBillingAccess(user, billingId);
    const out = await checkBankPayment(billingId, actorOf(user));
    revalidateFinance(billing.clientId, billing.contractId);
    return { ok: true, data: { kind: out.kind, message: out.message, ...(out.divergent ? { divergent: true } : {}) } };
  } catch (error) {
    return fail(error, "Não foi possível conferir o pagamento no banco");
  }
}

/** Cobrança por WhatsApp/e-mail/ambos, com ou sem os dados do boleto (envio ou 2ª via). */
export async function sendBillingMessageAction(input: unknown): Promise<ActionResult<{ results: BillingChannelResult[]; contactName: string }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.cobrar");
    const data = sendBillingMessageSchema.parse(input) as { billingId: string; channel: "whatsapp" | "email" | "ambos"; text?: string; includeBoleto?: boolean; secondCopy?: boolean; device?: boolean };
    const secondCopy = Boolean((input as { secondCopy?: unknown })?.secondCopy);
    // Enviar boleto / 2ª via exige também a chave própria (checkedIn do catálogo).
    if (data.includeBoleto || secondCopy) await requirePermission("financeiro.cobrancas.boleto.enviar");
    const billing = await assertBillingAccess(user, data.billingId);
    // {linkPortal} — e o {linkBoleto} do boleto emitido pelo INTEROS, que é o PDF no portal — gera um link do portal só
    // para quem pode gerar links (checkedIn do catálogo); sem a chave, o marcador some (a mensagem segue como antes).
    const portalLink = can(user, "financeiro.contratos.portal.gerar");
    const result = await sendBillingMessage(data.billingId, { channel: data.channel, text: data.text, includeBoleto: data.includeBoleto, secondCopy, device: data.device }, actorOf(user), { portalLink });
    revalidateFinance(billing.clientId, billing.contractId);
    if (result.portalLinkId) revalidatePath(`/clientes/${billing.clientId}`);
    return { ok: true, data: { results: result.results, contactName: result.contactName } };
  } catch (error) {
    return fail(error, "Não foi possível enviar a cobrança");
  }
}

/** Estorno do pagamento de uma cobrança paga (motivo obrigatório): efeitos em comissões/títulos por evento. */
export async function reversePaymentAction(input: unknown): Promise<ActionResult<{ status: string }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.estornar");
    const data = reversePaymentSchema.parse(input);
    await assertBillingAccess(user, data.billingId);
    const billing = await reversePayment(data, actorOf(user));
    revalidateFinance(billing.clientId, billing.contractId);
    revalidatePath("/vendas", "layout");
    return { ok: true, data: { status: billing.status } };
  } catch (error) {
    return fail(error, "Não foi possível estornar o pagamento");
  }
}

export async function cancelBillingAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.cobrancas.cancelar");
    const data = cancelBillingSchema.parse(input);
    const billing = await assertBillingAccess(user, data.billingId);
    await cancelBilling(data.billingId, data.reason, actorOf(user));
    revalidateFinance(billing.clientId, billing.contractId);
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Não foi possível cancelar a cobrança");
  }
}

export async function getBillingContactAction(input: unknown): Promise<ActionResult<BillingContactInfo>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.cobrar");
    const { billingId } = billingIdSchema.parse(input);
    await assertBillingAccess(user, billingId);
    return { ok: true, data: await getBillingContactInfo(billingId) };
  } catch (error) {
    return fail(error, "Não foi possível carregar o contato da cobrança");
  }
}

export async function sendBillingWhatsappAction(input: unknown): Promise<ActionResult<{ manual: boolean; delivered: boolean }>> {
  try {
    const user = await requirePermission("financeiro.cobrancas.cobrar");
    const data = billingContactSchema.parse(input);
    const billing = await assertBillingAccess(user, data.billingId);
    const result = await sendBillingWhatsapp(data.billingId, data.notes, actorOf(user));
    revalidateFinance(billing.clientId, billing.contractId);
    return { ok: true, data: result };
  } catch (error) {
    return fail(error, "Não foi possível enviar a cobrança por WhatsApp");
  }
}

export async function registerBillingCallAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.cobrancas.cobrar");
    const data = billingContactSchema.parse(input);
    const billing = await assertBillingAccess(user, data.billingId);
    await registerBillingCall(data.billingId, data.notes, actorOf(user));
    revalidateFinance(billing.clientId, billing.contractId);
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Não foi possível registrar a ligação");
  }
}

// ---------------------------------------------------------------------------
// Pendências, documentos e liberação
// ---------------------------------------------------------------------------

export async function registerPendencyAction(input: unknown): Promise<ActionResult> {
  try {
    const user = await requirePermission("financeiro.contratos.pendencias.criar");
    const data = pendencySchema.parse(input);
    await assertContractAccess(user, data.contractId);
    await registerPendency(data.contractId, data.reason, actorOf(user));
    revalidateFinance(await clientOfContract(data.contractId), data.contractId);
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Não foi possível registrar a pendência");
  }
}

export async function resolvePendencyAction(input: unknown): Promise<ActionResult<{ status: string }>> {
  try {
    const user = await requirePermission("financeiro.contratos.pendencias.concluir");
    const data = resolvePendencySchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const status = await resolvePendency(data.contractId, data.resolution, actorOf(user));
    revalidateFinance(await clientOfContract(data.contractId), data.contractId);
    return { ok: true, data: { status } };
  } catch (error) {
    return fail(error, "Não foi possível resolver a pendência");
  }
}

export async function addContractDocumentAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await requirePermission("financeiro.contratos.documentos.anexar");
    const data = contractDocumentSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const id = await addContractDocument(data, actorOf(user));
    revalidateFinance(await clientOfContract(data.contractId), data.contractId);
    return { ok: true, data: { id } };
  } catch (error) {
    return fail(error, "Não foi possível anexar o documento");
  }
}

export async function releaseContractAction(input: unknown): Promise<ActionResult<{ projectId: string | null; exception: boolean }>> {
  try {
    const user = await requirePermission("financeiro.contratos.liberar");
    const data = releaseSchema.parse(input);
    // Liberar com pendência (motivo preenchido) exige também a exceção ao gate (checkedIn do catálogo); o setting
    // permiteExcecaoGestor continua valendo no serviço.
    if (data.exceptionReason?.trim()) await requirePermission("financeiro.contratos.liberar-com-pendencia");
    await assertContractAccess(user, data.contractId);
    const actor = { id: user.id, name: user.name, role: user.role, isManager: user.isManager, canReleaseWithPendency: can(user, "financeiro.contratos.liberar-com-pendencia") };
    const result = await releaseContract(data.contractId, actor, data.exceptionReason);
    revalidateFinance(result.contract.clientId, data.contractId);
    revalidatePath("/clientes", "layout");
    revalidatePath("/implantacao", "layout");
    return { ok: true, data: { projectId: result.projectId, exception: result.exception } };
  } catch (error) {
    return fail(error, "Não foi possível liberar o contrato");
  }
}

/**
 * Cancela o contrato (antes da liberação) com motivo: cobranças em aberto são canceladas e o evento
 * contract.cancelled vai para a timeline. Equipe financeira, gestores, diretoria e admin.
 */
export async function cancelContractAction(input: unknown): Promise<ActionResult<{ cancelledBillings: number; keptPaidBillings: number }>> {
  try {
    const user = await requirePermission("financeiro.contratos.cancelar");
    const data = cancelContractSchema.parse(input);
    await assertContractAccess(user, data.contractId);
    const result = await cancelContract(data, actorOf(user), { source: "financeiro" });
    revalidateFinance(result.contract.clientId, data.contractId);
    revalidatePath("/vendas", "layout");
    return { ok: true, data: { cancelledBillings: result.cancelledBillingIds.length, keptPaidBillings: result.keptPaidBillingIds.length } };
  } catch (error) {
    return fail(error, "Não foi possível cancelar o contrato");
  }
}
