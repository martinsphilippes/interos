/**
 * Custo por lead da Visão Geral de Marketing: o investimento das campanhas dividia TODOS os leads captados (orgânicos
 * e indicações sem campanha inclusos), o que baixava o custo. Agora divide só os leads que vieram das campanhas.
 */
import { describe, expect, it } from "vitest";
import { campaignCostPerLead } from "@/components/marketing/marketing-model";

const campaigns = new Set(["google", "meta"]);

describe("campaignCostPerLead", () => {
  it("divide o investimento só pelos leads das campanhas", () => {
    const leads = [{ campaignId: "google" }, { campaignId: "google" }, { campaignId: "meta" }, { campaignId: undefined }, {}, {}];
    expect(campaignCostPerLead(900, leads, campaigns)).toEqual({ value: 300, leads: 3, spend: 900 });
  });

  it("lead de campanha fora do escopo (ou removida) não entra no divisor", () => {
    expect(campaignCostPerLead(500, [{ campaignId: "google" }, { campaignId: "outra" }], campaigns)).toEqual({ value: 500, leads: 1, spend: 500 });
  });

  it("sem investimento ou sem lead de campanha: sem valor (e não zero)", () => {
    expect(campaignCostPerLead(0, [{ campaignId: "google" }], campaigns).value).toBeNull();
    expect(campaignCostPerLead(800, [{}, { campaignId: undefined }], campaigns)).toEqual({ value: null, leads: 0, spend: 800 });
  });
});
