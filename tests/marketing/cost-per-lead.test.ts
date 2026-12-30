/**
 * Investimento por lead da Visão Geral de Marketing. A regra do negócio está em aberto; até ela sair, a tela usa a mesma
 * regra do indicador cpl do motor (src/server/kpis/formulas.ts): investimento em campanhas no período ÷ TODOS os leads
 * captados no período, de qualquer origem e com os marcados como duplicados. A Visão Geral chegou a dividir só pelos
 * leads das campanhas, e o cartão e o indicador mostravam números diferentes para a mesma coisa.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asCurrentUser, ALL_USERS, SEED_USERS } from "../permissions/fixtures";
import { store } from "../stubs/memory-db";

vi.mock("@/server/db", async () => (await import("../stubs/memory-db")).memoryDb);

const { costPerLead } = await import("@/components/marketing/marketing-model");

describe("costPerLead", () => {
  it("divide o investimento por todos os leads captados", () => {
    expect(costPerLead(900, 6)).toEqual({ value: 150, leads: 6, spend: 900 });
  });

  it("sem investimento ou sem lead captado: sem valor (e não zero)", () => {
    expect(costPerLead(0, 3)).toEqual({ value: null, leads: 3, spend: 0 });
    expect(costPerLead(800, 0)).toEqual({ value: null, leads: 0, spend: 800 });
  });
});

describe("Visão Geral e indicador cpl do motor", () => {
  const NOW = "2026-12-15T15:00:00.000Z";
  const lead = (id: string, createdAt: string, extra: Record<string, unknown> = {}) => ({ id, name: `Lead ${id}`, origin: "site", status: "novo", temperature: "morno", score: 0, createdAt, updatedAt: createdAt, ...extra });

  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
  });
  afterAll(() => vi.useRealTimers());

  beforeEach(() => {
    store.data = new Map<string, Record<string, unknown>[]>([
      ["users", ALL_USERS as unknown as Record<string, unknown>[]],
      // Campanha de 1 a 10/dez com R$ 1.500 gastos: o investimento inteiro cai em dezembro.
      ["campaigns", [{ id: "google", name: "Google", status: "encerrada", channel: "google", spent: 1500, budget: 1500, startDate: "2026-12-01T12:00:00.000Z", endDate: "2026-12-10T12:00:00.000Z", createdAt: "2026-11-20T12:00:00.000Z", updatedAt: "2026-12-10T12:00:00.000Z" }]],
      [
        "leads",
        [
          lead("l1", "2026-12-02T12:00:00.000Z", { campaignId: "google" }),
          lead("l2", "2026-12-05T12:00:00.000Z", { campaignId: "google" }),
          // Orgânico (sem campanha) e um marcado como duplicado: entram no divisor, como no motor.
          lead("l3", "2026-12-08T12:00:00.000Z", { origin: "indicacao" }),
          lead("l4", "2026-12-09T12:00:00.000Z", { campaignId: "google", status: "desqualificado", duplicateOfId: "l1" }),
          // Fora do período.
          lead("l5", "2026-11-28T12:00:00.000Z", { campaignId: "google" }),
        ],
      ],
    ]);
  });

  it("o cartão divide pelos mesmos leads do indicador (orgânicos e duplicados inclusos) e dá o mesmo valor", async () => {
    const { getMarketingWorkspace } = await import("@/server/marketing/workspace");
    const { getFormula } = await import("@/server/kpis/formulas");
    const { monthPeriod } = await import("@/server/kpis/period");
    type Ctx = Parameters<NonNullable<ReturnType<typeof getFormula>>["compute"]>[0];

    const user = asCurrentUser(SEED_USERS.find((u) => u.role === "admin")!);
    const ws = await getMarketingWorkspace(user, "mes");
    const period = monthPeriod("2026-12");
    const data = { period, now: NOW, leads: store.data.get("leads"), campaigns: store.data.get("campaigns") } as unknown as Ctx["data"];
    const engine = getFormula("cpl")!.compute({ period, scope: "empresa", data });

    // "Leads captados" conta o que a lista de leads do período mostra: os 4 de dezembro, o duplicado incluso.
    expect(ws.captured.value).toBe(4);
    expect(ws.cplBase).toEqual({ spend: 1500, leads: 4 });
    expect(ws.cpl.value).toBe(375);
    expect(engine).toMatchObject({ value: 375, numerator: 1500, denominator: 4 });
    // O clique do investimento por lead abre o divisor: a mesma lista de "Leads captados".
    expect(ws.hrefs.cpl).toBe(ws.hrefs.captured);
  });
});
