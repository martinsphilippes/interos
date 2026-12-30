/**
 * Situação da assinatura do contrato e a cobrança antes da assinatura.
 *
 * O caminho normal é enviar o documento e gerar as cobranças depois que todos assinam. Há duas saídas, escolhidas no
 * contrato por quem pode gerar cobranças:
 * - «Já assinado fora» (`signedOutside`): o arquivo assinado fica guardado e o contrato conta como assinado;
 * - «Cobrar agora, assinar depois» (`billingBeforeSignature`): as cobranças saem, e a assinatura continua pendente,
 *   com motivo, prazo e quem autorizou. Prazo vencido vira tarefa do vendedor; os boletos não param.
 *
 * Puro: vale no servidor e nas telas.
 */
import { addDaysKey } from "./readjustment";
import type { Billing, Contract } from "./types";

/** Provedor gravado no contrato assinado fora do INTEROS (o arquivo é o que foi anexado, não o documento do modelo). */
export const EXTERNAL_SIGNATURE_PROVIDER = "externo";

/** Prazo sugerido e o maior aceito para o cliente assinar depois de a cobrança ser liberada. */
export const EARLY_BILLING_DEFAULT_DAYS = 15;
export const EARLY_BILLING_MAX_DAYS = 180;
export const EARLY_BILLING_REASON_MIN = 10;

/** Resposta da action quando o arquivo não está nos documentos do cliente (a tela troca pelo erro do envio). */
export const SIGNED_FILE_NOT_FOUND = "O arquivo assinado não foi encontrado nos documentos do cliente. Anexe de novo.";

/** Todos assinaram: pelo documento gerado no INTEROS ou fora dele, com o arquivo anexado. */
export function isContractSigned(c: Pick<Contract, "signatureEnvelopeId" | "signers">): boolean {
  return Boolean(c.signatureEnvelopeId) && c.signers.length > 0 && c.signers.every((s) => s.status === "assinado");
}

/** Assinado fora do INTEROS, com o arquivo assinado anexado ao contrato. */
export function isSignedOutside(c: Pick<Contract, "signedOutside">): boolean {
  return Boolean(c.signedOutside);
}

/** Cobrança liberada antes da assinatura, e a assinatura segue pendente. */
export function isBillingBeforeSignature(c: Pick<Contract, "billingBeforeSignature" | "signatureEnvelopeId" | "signers" | "status">): boolean {
  return Boolean(c.billingBeforeSignature) && c.status !== "cancelado" && !isContractSigned(c);
}

/** O prazo combinado para assinar passou (o próprio dia ainda conta como dentro do prazo). */
export function isSignatureLate(c: Parameters<typeof isBillingBeforeSignature>[0], today: string): boolean {
  return isBillingBeforeSignature(c) && c.billingBeforeSignature!.signBy < today;
}

/**
 * As mensalidades seguintes continuam sendo geradas? Liberado ou pago, como sempre; e o cobrado antes da assinatura
 * depois do primeiro pagamento (a mesma condição do "pago", que esse contrato só alcança quando assinado).
 */
export function keepsRecurringBillings(c: Contract, hasPaidBilling: boolean): boolean {
  if (c.status === "liberado" || c.status === "pago") return true;
  return isBillingBeforeSignature(c) && c.status !== "pendencia" && hasPaidBilling;
}

/** Itens e valores travados: há cobrança gerada, e o contrato que o cliente vai assinar tem de bater com o boleto. */
export function hasLockedValues(billings: readonly Pick<Billing, "status">[]): boolean {
  return billings.some((b) => b.status !== "cancelada");
}

export function earlyBillingLimits(today: string): { suggested: string; max: string } {
  return { suggested: addDaysKey(today, EARLY_BILLING_DEFAULT_DAYS), max: addDaysKey(today, EARLY_BILLING_MAX_DAYS) };
}

/** Título da tarefa do vendedor: um por prazo (prazo estendido e vencido de novo gera outra). */
export const LATE_SIGNATURE_TASK_PREFIX = "Assinatura atrasada com cobrança";
