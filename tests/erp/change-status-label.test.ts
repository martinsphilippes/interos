/**
 * Situação de uma alteração na tela: "falhou" só é "Aguardando sincronização" quando há nova tentativa automática
 * agendada. Sem ela (credencial ou assinatura recusada, limite de tentativas), a rotina não reenvia e a alteração fica
 * parada até alguém agir — como no 401 signature_invalid da rodada final (14/12).
 */
import { describe, expect, it } from "vitest";
import { ERP_CHANGE_STALLED_LABEL, ERP_CHANGE_STATUS_LABELS, ERP_CHANGE_STATUSES, erpChangeStatusLabel } from "@/domain/erp/types";

describe("erpChangeStatusLabel", () => {
  it("falhou com nova tentativa agendada: aguardando sincronização", () => {
    expect(erpChangeStatusLabel({ status: "falhou", nextAttemptAt: "2026-12-14T09:23:06.278Z" })).toBe("Aguardando sincronização");
  });

  it("falhou sem nova tentativa automática: parada, precisa de ação", () => {
    expect(erpChangeStatusLabel({ status: "falhou", nextAttemptAt: null })).toBe(ERP_CHANGE_STALLED_LABEL);
    expect(erpChangeStatusLabel({ status: "falhou" })).toBe("Parada: precisa de ação");
  });

  it("as outras situações não dependem da próxima tentativa", () => {
    for (const status of ERP_CHANGE_STATUSES.filter((s) => s !== "falhou")) {
      expect(erpChangeStatusLabel({ status, nextAttemptAt: null })).toBe(ERP_CHANGE_STATUS_LABELS[status]);
      expect(erpChangeStatusLabel({ status, nextAttemptAt: "2026-12-14T09:23:06.278Z" })).toBe(ERP_CHANGE_STATUS_LABELS[status]);
    }
  });
});
