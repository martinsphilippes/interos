import type { registerHandler as RegisterFn } from "../emit";

/**
 * Certificados digitais (D1, seção 7.6): o pagamento da venda simples leva o pedido a "pago" (pode agendar a
 * validação); o estorno o devolve a "aguardando pagamento"; o cancelamento da venda no Financeiro cancela o pedido que
 * ainda não foi emitido. Idempotente (transição condicionada à situação lida).
 */
let registered = false;

const str = (v: unknown) => (typeof v === "string" && v ? v : null);

export function registerCertificateHandlers(registerHandler: typeof RegisterFn): void {
  if (registered) return;
  registered = true;
  registerHandler("payment.approved", async function certificatesOnPaymentApproved(event) {
    const contractId = str(event.payload.contractId);
    if (!contractId) return;
    const { syncCertificatePayment } = await import("@/server/certificates/service");
    await syncCertificatePayment(contractId, true, { id: event.actorId, name: event.actorName });
  });
  registerHandler("payment.reversed", async function certificatesOnPaymentReversed(event) {
    const contractId = str(event.payload.contractId);
    if (!contractId) return;
    const { syncCertificatePayment } = await import("@/server/certificates/service");
    await syncCertificatePayment(contractId, false, { id: event.actorId, name: event.actorName });
  });
  registerHandler("contract.cancelled", async function certificatesOnContractCancelled(event) {
    const contractId = str(event.payload.contractId);
    if (!contractId) return;
    const { syncCertificateCancellation } = await import("@/server/certificates/service");
    await syncCertificateCancellation(contractId, str(event.payload.reason) ?? "sem motivo informado", { id: event.actorId, name: event.actorName });
  });
}
