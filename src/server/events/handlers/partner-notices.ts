import type { registerHandler as RegisterFn } from "../emit";

/**
 * Avisos do Portal do Contador (D-A5; src/server/partners/notice-triggers.ts): pedido do escritório decidido, comissão
 * do escritório liberada, paga ou estornada e certificado emitido ou pedido cancelado (seção 7.8). Registrados depois
 * das comissões e dos certificados, para ler o estado já gravado.
 * Idempotentes (aviso por evento e pessoa; e-mail por evento).
 */
let registered = false;

const str = (v: unknown) => (typeof v === "string" && v ? v : null);

export function registerPartnerNoticeHandlers(registerHandler: typeof RegisterFn): void {
  if (registered) return;
  registered = true;

  registerHandler("partner.request_approved", async function partnerNoticeRequestApproved(event) {
    const requestId = str(event.payload.requestId);
    if (!requestId) return;
    const { noticeRequestDecision } = await import("@/server/partners/notice-triggers");
    await noticeRequestDecision(requestId, true);
  });
  registerHandler("partner.request_rejected", async function partnerNoticeRequestRejected(event) {
    const requestId = str(event.payload.requestId);
    if (!requestId) return;
    const { noticeRequestDecision } = await import("@/server/partners/notice-triggers");
    await noticeRequestDecision(requestId, false);
  });
  for (const [type, kind] of [
    ["commission.released", "comissao_liberada"],
    ["commission.paid", "comissao_paga"],
    ["commission.reversed", "comissao_estornada"],
  ] as const) {
    registerHandler(type, async function partnerNoticeCommission(event) {
      const commissionId = str(event.payload.commissionId);
      if (!commissionId) return;
      const { noticeCommission } = await import("@/server/partners/notice-triggers");
      await noticeCommission(commissionId, kind);
    });
  }
  for (const [type, kind] of [
    ["certificate.order_emitted", "certificado_emitido"],
    ["certificate.order_cancelled", "certificado_cancelado"],
  ] as const) {
    registerHandler(type, async function partnerNoticeCertificate(event) {
      const orderId = str(event.payload.orderId);
      if (!orderId) return;
      const { noticeCertificateOrder } = await import("@/server/partners/notice-triggers");
      await noticeCertificateOrder(orderId, kind);
    });
  }
}
