/**
 * Pendências da Visão geral do Cliente 360º (src/components/clients/overview-model.ts): o aditivo que já vale e espera
 * a assinatura do cliente (módulo ligado no ERP, etapa 2b-2) entra ao lado do contrato, com o link do contrato.
 */
import { describe, expect, it } from "vitest";
import { buildPendencies } from "@/components/clients/overview-model";
import type { Client360 } from "@/server/clients/queries";
import type { Contract } from "@/domain/types";

function data(over: Partial<Client360> = {}): Client360 {
  return {
    client: { id: "cli1" },
    contracts: [],
    amendmentsAwaitingSignature: [],
    billing: [],
    workflow: { instance: null, steps: [] },
    slaByEntity: {},
    projects: [],
    ...over,
  } as unknown as Client360;
}

describe("buildPendencies", () => {
  it("aditivo que já vale sem a assinatura do cliente vira pendência do contrato", () => {
    const out = buildPendencies(data({ amendmentsAwaitingSignature: [{ id: "a1", number: "CT-0001-A01", contractId: "ct1", since: "2026-12-01T12:00:00.000Z", pendingSigners: 1 }] }));
    expect(out).toEqual([
      { id: "aditivo:a1", kind: "contrato", title: "Aditivo CT-0001-A01", detail: "Já vale · aguardando a assinatura do cliente · 1 assinatura pendente", tone: "warning", href: "/financeiro/contratos/ct1", since: "2026-12-01T12:00:00.000Z" },
    ]);
  });

  it("plural das assinaturas e ordem por gravidade e data junto das outras pendências", () => {
    const contract = { id: "ct2", number: "CT-0002", status: "pendencia", pendingReason: "Falta o comprovante", signers: [], updatedAt: "2026-12-05T12:00:00.000Z" } as unknown as Contract;
    const out = buildPendencies(
      data({
        contracts: [contract],
        amendmentsAwaitingSignature: [
          { id: "a2", number: "CT-0001-A02", contractId: "ct1", since: "2026-12-03T12:00:00.000Z", pendingSigners: 2 },
          { id: "a1", number: "CT-0001-A01", contractId: "ct1", since: "2026-12-01T12:00:00.000Z", pendingSigners: 0 },
        ],
      }),
    );
    expect(out.map((p) => [p.id, p.detail])).toEqual([
      ["contrato:ct2", "Falta o comprovante"],
      ["aditivo:a1", "Já vale · aguardando a assinatura do cliente"],
      ["aditivo:a2", "Já vale · aguardando a assinatura do cliente · 2 assinaturas pendentes"],
    ]);
  });
});
