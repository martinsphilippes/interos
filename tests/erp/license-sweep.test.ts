/**
 * Rotina diária das licenças do ERP (etapa 2c-2 da seção 22.1 de docs/central-de-produtos.md): o que cada licença pede
 * no dia — teste grátis que acaba em até 3 dias, teste que acabou sem contratar e desligamento agendado que chegou à
 * data —, com as janelas que deixam o passado de fora. Datas de São Paulo.
 */
import { describe, expect, it } from "vitest";
import { planLicenseSweep, SCHEDULED_OFF_LOOKBACK_DAYS, TRIAL_ENDED_LOOKBACK_DAYS, TRIAL_REMINDER_DAYS, type LicenseSweepInput } from "@/domain/erp/license-sweep";
import { dateKey } from "@/lib/format";

// 30/12/2026, 12h em São Paulo.
const NOW = new Date("2026-12-30T15:00:00.000Z");
const endOf = (day: string) => `${day}T23:59:59-03:00`;
const startOf = (day: string) => `${day}T00:00:00-03:00`;
const plan = (items: LicenseSweepInput["items"]) => planLicenseSweep({ items, now: NOW, today: "2026-12-30", dateOf: (iso) => dateKey(iso) });

describe("teste grátis que acaba (decisão 2 de 30/12/2026)", () => {
  it("avisa de 3 dias antes até o último dia; antes disso, não", () => {
    expect(TRIAL_REMINDER_DAYS).toBe(3);
    const r = plan([
      { code: "05.06", state: "trial", until: endOf("2027-01-02") },
      { code: "05.19", state: "trial", until: endOf("2026-12-30") },
      { code: "07.01", state: "trial", until: endOf("2027-01-03") },
    ]);
    expect(r.trialEnding).toEqual([
      { code: "05.06", until: endOf("2027-01-02"), day: "2027-01-02", daysLeft: 3 },
      { code: "05.19", until: endOf("2026-12-30"), day: "2026-12-30", daysLeft: 0 },
    ]);
    expect(r.trialEnded).toEqual([]);
  });

  it("teste sem data de fim não pede nada", () => {
    expect(plan([{ code: "05.06", state: "trial", until: null }])).toEqual({ trialEnding: [], trialEnded: [], scheduledOff: [] });
  });
});

describe("teste que acabou sem contratar", () => {
  it("o item continua em teste com o fim passado: avisa no dia seguinte ao último dia e na janela de 7 dias", () => {
    expect(TRIAL_ENDED_LOOKBACK_DAYS).toBe(7);
    const r = plan([
      { code: "05.06", state: "trial", until: endOf("2026-12-29") },
      { code: "05.19", state: "trial", until: endOf("2026-12-23") },
      { code: "07.01", state: "trial", until: endOf("2026-12-22") },
    ]);
    expect(r.trialEnded).toEqual([
      { code: "05.06", until: endOf("2026-12-29"), day: "2026-12-29" },
      { code: "05.19", until: endOf("2026-12-23"), day: "2026-12-23" },
    ]);
    expect(r.trialEnding).toEqual([]);
  });

  it("contratado (ativo) ou desligado não é teste: nada a avisar", () => {
    const r = plan([
      { code: "05.06", state: "active", until: endOf("2026-12-29") },
      { code: "05.19", state: "inactive", until: endOf("2026-12-29") },
    ]);
    expect(r).toEqual({ trialEnding: [], trialEnded: [], scheduledOff: [] });
  });
});

describe("desligamento agendado que chegou à data", () => {
  it("sai a partir do dia agendado; o de amanhã ainda não", () => {
    const r = plan([
      { code: "05.06", state: "suspension_scheduled", effectiveAt: startOf("2026-12-30") },
      { code: "05.19", state: "suspension_scheduled", effectiveAt: startOf("2026-12-31") },
    ]);
    expect(r.scheduledOff).toEqual([{ code: "05.06", effectiveAt: startOf("2026-12-30"), day: "2026-12-30" }]);
  });

  it("data mais antiga que a janela de 31 dias, ou sem data, não sai sozinha", () => {
    expect(SCHEDULED_OFF_LOOKBACK_DAYS).toBe(31);
    const r = plan([
      { code: "05.06", state: "suspension_scheduled", effectiveAt: startOf("2026-11-29") },
      { code: "05.19", state: "suspension_scheduled", effectiveAt: startOf("2026-11-28") },
      { code: "07.01", state: "suspension_scheduled", effectiveAt: null },
    ]);
    expect(r.scheduledOff.map((s) => s.code)).toEqual(["05.06"]);
  });
});
