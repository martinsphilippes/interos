import "server-only";
/**
 * «Situação da assinatura» do contrato (regras puras em src/domain/contract-billing-early.ts): o contrato já assinado
 * fora do INTEROS, com o arquivo anexado, e a cobrança liberada antes da assinatura, com motivo, prazo e autor.
 */
import { docdb } from "@/server/docdb";
import { col, list, nowIso, txGetOwn } from "@/server/db";
import { emitEvent } from "@/server/events";
import { BusinessError } from "@/server/auth/error-classes";
import { isActiveDocument } from "@/domain/client-documents";
import { earlyBillingLimits, EXTERNAL_SIGNATURE_PROVIDER, hasLockedValues, isContractSigned, SIGNED_FILE_NOT_FOUND } from "@/domain/contract-billing-early";
import { isPriorContract } from "@/domain/contract-term";
import { COLLECTIONS, type Billing, type Contract, type ContractSignerEntry, type Document, type UserRef } from "@/domain/types";
import { formatDate, formatDateKey } from "@/lib/format";
import { deriveContractStatus, dueIso, todayKey } from "./billing";
import { announceContractSigned, cancelClicksignSend, contractBillings, getGateSettings, loadClient, loadContract, writeContractReturningSend } from "./service";
import type { BillingBeforeSignatureInput, ExternalSignatureInput } from "./schemas";

/** Contrato que ainda espera a assinatura do cliente (nem anterior ao INTEROS, nem venda de certificado). */
function assertAwaitsSignature(contract: Contract): void {
  if (contract.status === "cancelado") throw new BusinessError("Contrato cancelado");
  if (isPriorContract(contract)) throw new BusinessError("Contrato anterior ao INTEROS já vale sem assinatura aqui");
  if (contract.saleMode === "venda_simples") throw new BusinessError("Venda de certificado não tem contrato para assinar");
  if (isContractSigned(contract)) throw new BusinessError("Este contrato já está assinado");
}

/** Liga o arquivo ao contrato: sai da guarda da aba Documentos do cliente, onde poderia ser removido. */
async function linkSignedFile(contract: Contract, documentId: string): Promise<void> {
  const ref = col(COLLECTIONS.documents).doc(documentId);
  await docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, ref);
    if (!snap || snap.get("status") === "removido") throw new BusinessError(SIGNED_FILE_NOT_FOUND);
    tx.update(ref, { entityType: "contract", entityId: contract.id, category: "Contrato assinado", updatedAt: nowIso() });
  });
}

/**
 * «Já assinado fora»: o arquivo assinado (já enviado aos documentos do cliente) passa a ser o contrato assinado. Todos
 * os signatários ficam como assinados na data informada; um envio em aberto na Clicksign é cancelado lá. Vale também
 * para o contrato liberado com a assinatura pendente (a situação dele não muda).
 */
export async function registerExternalSignature(input: ExternalSignatureInput, actor: UserRef): Promise<{ clientId: string }> {
  const contract = await loadContract(input.contractId);
  assertAwaitsSignature(contract);
  if (contract.items.length === 0) throw new BusinessError("Preencha os itens do contrato como estão no papel antes de marcar como assinado: depois, eles só mudam por aditivo");
  const signedAt = dueIso(input.signedAt);
  if (input.signedAt.slice(0, 10) > todayKey()) throw new BusinessError("A data da assinatura não pode ser futura");

  const docs = await list<Document>(COLLECTIONS.documents, { where: [["clientId", "==", contract.clientId]] });
  const usable = (d: Document) => (d.entityType ?? "client") === "client" || (d.entityType === "contract" && d.entityId === contract.id);
  const file = docs.find((d) => d.sha256 === input.sha256 && d.fileId && isActiveDocument(d) && usable(d));
  if (!file?.fileId) throw new BusinessError(SIGNED_FILE_NOT_FOUND);
  if (file.mimeType !== "application/pdf" && !file.mimeType?.startsWith("image/")) throw new BusinessError("O contrato assinado precisa ser um PDF ou uma imagem");

  const now = nowIso();
  const mark = (s: ContractSignerEntry): ContractSignerEntry => {
    if (s.status === "assinado") return s;
    return { ...s, status: "assinado", signedAt, method: "manual", evidence: `Contrato assinado fora do INTEROS: ${file.fileName ?? file.name}`, registeredBy: actor.id, registeredAt: now };
  };
  const signers = contract.signers.map(mark);
  if (!signers.some((s) => s.party !== "contratada")) {
    const name = input.signerName?.trim();
    if (!name) throw new BusinessError("Informe quem assinou pelo cliente");
    const client = await loadClient(contract.clientId);
    signers.unshift(mark({ name, email: client.email?.trim().toLowerCase() ?? "", role: "Contratante", status: "pendente" }));
  }

  await linkSignedFile(contract, file.id);
  const [billings, settings] = await Promise.all([contractBillings(contract.id), getGateSettings()]);
  const patch: Partial<Contract> = {
    signers,
    signatureProvider: EXTERNAL_SIGNATURE_PROVIDER,
    signatureEnvelopeId: `EXT-${contract.number}-v${contract.version}`,
    documentHash: input.sha256,
    signedAt,
    signedOutside: { fileId: file.fileId, fileName: file.fileName ?? file.name, signedAt, ...(input.note ? { note: input.note } : {}), registeredBy: actor.id, registeredByName: actor.name, registeredAt: now },
    documentIds: contract.documentIds.includes(file.id) ? contract.documentIds : [...contract.documentIds, file.id],
    // Reserva o anúncio, como no registro manual.
    signedAnnounceClaimAt: now,
  };
  const signed: Contract = { ...contract, ...patch };
  if (contract.status !== "pendencia" && contract.status !== "liberado") patch.status = deriveContractStatus(signed, billings, settings);
  // O modelo e o envio do INTEROS não são o que o cliente assinou.
  const previousSend = await writeContractReturningSend(contract.id, patch, ["signatureDocumentId", "documentTemplate", "signedAnnouncedAt"], contract);
  await cancelClicksignSend(contract, previousSend, actor, "O contrato foi registrado como já assinado fora do INTEROS.");
  await announceContractSigned({ ...signed, status: contract.status, signedAt: contract.signedAt }, patch, { method: "externo", signerCount: signers.length, documentHash: input.sha256 }, actor);
  return { clientId: contract.clientId };
}

/** «Cobrar agora, assinar depois»: libera as cobranças antes da assinatura, ou muda o motivo e o prazo já dados. */
export async function setBillingBeforeSignature(input: BillingBeforeSignatureInput, actor: UserRef): Promise<{ clientId: string; extended: boolean }> {
  const contract = await loadContract(input.contractId);
  assertAwaitsSignature(contract);
  const today = todayKey();
  const { max } = earlyBillingLimits(today);
  if (input.signBy < today) throw new BusinessError("O prazo para assinar não pode estar no passado");
  if (input.signBy > max) throw new BusinessError(`O prazo máximo para assinar é ${formatDateKey(max)}`);
  const previous = contract.billingBeforeSignature;
  await writeContractReturningSend(contract.id, { billingBeforeSignature: { reason: input.reason, signBy: input.signBy, authorizedBy: actor.id, authorizedByName: actor.name, authorizedAt: nowIso() } }, [], contract);
  await emitEvent({
    type: "contract.updated",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: previous ? `Prazo para assinar o contrato ${contract.number} alterado` : `Cobrança do contrato ${contract.number} liberada antes da assinatura`,
    description: `Autorizado por ${actor.name} · assinar até ${formatDateKey(input.signBy)}${previous ? ` (antes, ${formatDateKey(previous.signBy)})` : ""} · motivo: ${input.reason}`,
    department: "financeiro",
    payload: { contractId: contract.id, kind: "cobranca_antes_da_assinatura", signBy: input.signBy, previousSignBy: previous?.signBy ?? null, reason: input.reason },
  });
  return { clientId: contract.clientId, extended: Boolean(previous) };
}

/** Volta a esperar a assinatura para cobrar. Com cobrança gerada não volta: ela teria saído sem autorização. */
export async function clearBillingBeforeSignature(contractId: string, actor: UserRef): Promise<{ clientId: string }> {
  const contract = await loadContract(contractId);
  assertAwaitsSignature(contract);
  if (!contract.billingBeforeSignature) return { clientId: contract.clientId };
  if (hasLockedValues(await list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", contract.id]] }))) throw new BusinessError("Já há cobranças geradas. Cancele as cobranças antes de voltar a esperar a assinatura.");
  await writeContractReturningSend(contract.id, {}, ["billingBeforeSignature"], contract);
  await emitEvent({
    type: "contract.updated",
    actor,
    clientId: contract.clientId,
    entity: { type: "contract", id: contract.id },
    title: `Cobrança do contrato ${contract.number} volta a esperar a assinatura`,
    description: `A liberação de ${formatDate(contract.billingBeforeSignature.authorizedAt)} foi desfeita sem cobranças geradas`,
    department: "financeiro",
    payload: { contractId: contract.id, kind: "cobranca_antes_da_assinatura", signBy: null, previousSignBy: contract.billingBeforeSignature.signBy },
  });
  return { clientId: contract.clientId };
}
