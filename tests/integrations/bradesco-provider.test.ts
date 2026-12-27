/**
 * Bradesco 2b-2c-3 (docs/integracao-bradesco.md): o Bradesco como provedor de cobrança do INTEROS, sem rede e sem banco
 * de dados.
 * - sem produção = modo manual: sem variáveis, em homologação (RN1: nunca emite boleto de cobrança real) e só com a
 *   credencial do Pix (Pix avulso fica fora); com produção + credencial da Cobrança = Bradesco;
 * - o que impede a emissão (certificado de produção, contrato de cobrança), na mesma regra do painel;
 * - o adaptador recusa sem chamar o banco quando falta algo, usa as funções de ./charge.ts e não processa webhook.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BankCertificateInfo } from "@/domain/banking";
import type { BankCollectionSettings } from "@/domain/bradesco-cobranca";
import type { Billing, Client } from "@/domain/types";

const fake = vi.hoisted(() => ({
  readiness: null as string | null,
  calls: [] as string[],
  collection: undefined as undefined | { emissionLeadDays?: number },
}));

// O adaptador usa as funções já testadas de charge.ts e o cofre de store.ts: aqui elas são substituídas — nada sai.
vi.mock("@/server/integrations/bradesco/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/integrations/bradesco/store")>()),
  bradescoBillingReadiness: async () => fake.readiness,
  getBradescoIntegration: async () => (fake.collection ? { collection: fake.collection } : null),
}));
vi.mock("@/server/integrations/bradesco/charge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/integrations/bradesco/charge")>()),
  createBradescoCharge: async (b: Billing) => {
    fake.calls.push(`create:${b.id}`);
    return { provider: "bradesco", externalId: "00000000123", status: "pendente" };
  },
  getBradescoChargeDetail: async (b: Billing) => {
    fake.calls.push(`detail:${b.id}`);
    return { status: "vencido", providerStatus: "A VENCER / VENCIDO" };
  },
  cancelBradescoCharge: async (b: Billing) => {
    fake.calls.push(`cancel:${b.id}`);
    return { ok: true };
  },
  findBradescoCharge: async (b: Billing, id: string) => {
    fake.calls.push(`find:${b.id}:${id}`);
    return { charge: { provider: "bradesco", status: "pendente" }, detail: { status: "pendente" }, problems: [] };
  },
  listBradescoProviderPayments: async (range: { from: string; to: string }) => {
    fake.calls.push(`list:${range.from}:${range.to}`);
    return { payments: [], complete: true };
  },
}));

const { getIntegration, isConnected } = await import("@/server/integrations/status");
const { billingProviderConnected, getBillingProvider, manualBillingProvider } = await import("@/server/integrations/billing-provider");
const { bradescoBillingProvider } = await import("@/server/integrations/bradesco/provider");
const { bradescoBillingBlocker, bradescoReadiness } = await import("@/domain/banking");

const ENV_NAMES = ["BRADESCO_AMBIENTE", "BRADESCO_COBRANCA_CLIENT_ID", "BRADESCO_COBRANCA_CLIENT_SECRET", "BRADESCO_PIX_CLIENT_ID", "BRADESCO_PIX_CLIENT_SECRET"];
const saved = Object.fromEntries(ENV_NAMES.map((n) => [n, process.env[n]]));

function env(values: Partial<Record<(typeof ENV_NAMES)[number], string>>) {
  for (const n of ENV_NAMES) delete process.env[n];
  Object.assign(process.env, values);
}
const COBRANCA = { BRADESCO_COBRANCA_CLIENT_ID: "id-cobranca", BRADESCO_COBRANCA_CLIENT_SECRET: "segredo-cobranca" };
const PIX = { BRADESCO_PIX_CLIENT_ID: "id-pix", BRADESCO_PIX_CLIENT_SECRET: "segredo-pix" };

beforeEach(() => {
  fake.readiness = null;
  fake.calls = [];
  fake.collection = undefined;
});

afterEach(() => {
  for (const n of ENV_NAMES) {
    if (saved[n] === undefined) delete process.env[n];
    else process.env[n] = saved[n];
  }
});

describe("qual provedor de cobrança está em uso", () => {
  it("sem as variáveis do Bradesco: modo manual, exatamente como antes", () => {
    env({});
    expect(getIntegration("cobranca").state).toBe("nao_conectado");
    expect(billingProviderConnected()).toBe(false);
    expect(getBillingProvider()).toBe(manualBillingProvider);
  });

  it("homologação nunca conecta (RN1), mesmo com todas as credenciais: Verificar, com o motivo, e modo manual", () => {
    for (const ambiente of ["homologacao", "Homologação", "producão-teste", ""]) {
      env({ BRADESCO_AMBIENTE: ambiente, ...COBRANCA, ...PIX });
      expect(isConnected("cobranca")).toBe(false);
      expect(getBillingProvider().name).toBe("manual");
    }
    env({ BRADESCO_AMBIENTE: "homologacao", ...COBRANCA });
    const status = getIntegration("cobranca");
    expect(status.state).toBe("verificar");
    expect(status.stateReason).toContain("em homologação o INTEROS não emite boleto das cobranças");
    // O valor da variável não aparece no motivo (só o nome e o valor exigido).
    expect(status.stateReason).not.toContain("id-cobranca");
  });

  it("produção só com a credencial do Pix não conecta: o Pix avulso continua sem adaptador", () => {
    env({ BRADESCO_AMBIENTE: "producao", ...PIX });
    expect(getIntegration("cobranca").state).toBe("verificar");
    expect(getBillingProvider().name).toBe("manual");
  });

  it("produção sem o Client Secret da Cobrança não conecta", () => {
    env({ BRADESCO_AMBIENTE: "producao", BRADESCO_COBRANCA_CLIENT_ID: "id-cobranca" });
    expect(isConnected("cobranca")).toBe(false);
    expect(getBillingProvider().name).toBe("manual");
  });

  it("produção + credencial da Cobrança: o Bradesco é o provedor (aceita acento e maiúsculas no ambiente)", () => {
    for (const ambiente of ["producao", "Produção", " PRODUCAO "]) {
      env({ BRADESCO_AMBIENTE: ambiente, ...COBRANCA });
      expect(isConnected("cobranca")).toBe(true);
      expect(getBillingProvider()).toBe(bradescoBillingProvider);
    }
    const status = getIntegration("cobranca");
    expect(status.stateReason).toContain("Bradesco — Cobrança (boleto)");
    expect(status.stateReason).toContain("certificado A1 de produção");
  });
});

const DAY = 86_400_000;
const NOW = new Date("2026-12-21T15:00:00.000Z");
const CERT: Pick<BankCertificateInfo, "validFrom" | "validTo" | "selfSigned"> = {
  validFrom: new Date(NOW.getTime() - 30 * DAY).toISOString(),
  validTo: new Date(NOW.getTime() + 300 * DAY).toISOString(),
  selfSigned: false,
};
const COLLECTION: BankCollectionSettings = {
  beneficiaryDocument: "33416079000195",
  beneficiaryName: "Empresa Teste Ltda",
  beneficiaryAddress: "Rua Exemplo, 100, Centro, Juazeiro do Norte/CE, CEP 63010-000",
  agency: "0386",
  account: "0041000",
  wallet: 9,
  species: 4,
  finePct: 2,
  interestMonthPct: 1,
  chargesFromDays: 1,
  writeOffDays: 0,
  updatedAt: "",
  updatedById: "",
  updatedByName: "",
};

describe("o que impede a emissão das cobranças no Bradesco (bradescoBillingBlocker)", () => {
  const ready = { environment: "producao" as const, missingCobranca: [], certificate: { info: CERT, opens: true }, collection: COLLECTION, now: NOW };

  it("com tudo em produção: nada impede", () => {
    expect(bradescoBillingBlocker(ready)).toBeNull();
  });

  it("fora de produção, sem credencial, sem certificado ou sem contrato: recusa com a mensagem clara", () => {
    expect(bradescoBillingBlocker({ ...ready, environment: "homologacao" })).toContain("só emite o boleto das cobranças com o Bradesco em produção");
    expect(bradescoBillingBlocker({ ...ready, environment: null })).toContain("BRADESCO_AMBIENTE=producao");
    expect(bradescoBillingBlocker({ ...ready, missingCobranca: ["BRADESCO_COBRANCA_CLIENT_SECRET"] })).toContain("BRADESCO_COBRANCA_CLIENT_SECRET");
    expect(bradescoBillingBlocker({ ...ready, certificate: undefined })).toMatch(/^Falta o certificado de produção/);
    expect(bradescoBillingBlocker({ ...ready, certificate: { info: CERT, opens: false } })).toMatch(/^Falta o certificado de produção: o certificado gravado não abre mais/);
    expect(bradescoBillingBlocker({ ...ready, collection: undefined })).toMatch(/^Faltam os dados do contrato de cobrança/);
  });

  it("certificado vencido, que ainda não vale ou autoassinado não serve em produção", () => {
    expect(bradescoBillingBlocker({ ...ready, certificate: { info: { ...CERT, validTo: new Date(NOW.getTime() - DAY).toISOString() }, opens: true } })).toContain("venceu em 20/12/2026");
    expect(bradescoBillingBlocker({ ...ready, certificate: { info: { ...CERT, validFrom: new Date(NOW.getTime() + DAY).toISOString() }, opens: true } })).toContain("só começa a valer");
    expect(bradescoBillingBlocker({ ...ready, certificate: { info: { ...CERT, selfSigned: true }, opens: true } })).toContain("autoassinado");
  });

  it("o painel do Bradesco em produção mostra a mesma regra no item da emissão", () => {
    const info = { ...CERT, subject: "EMPRESA TESTE LTDA:33416079000195", issuer: "AC Teste", serialNumber: "01", fingerprint256: "AA:BB", keyBits: 2048, icpBrasil: true, sourceFormat: "pfx" as const, uploadedAt: "", uploadedById: "", uploadedByName: "" };
    const base = { environmentSet: true, environment: "producao" as const, missingPix: ["BRADESCO_PIX_CLIENT_ID"], missingCobranca: [], now: NOW };
    const emissao = (over: Partial<Parameters<typeof bradescoReadiness>[0]>) => bradescoReadiness({ ...base, ...over }).find((i) => i.key === "emissao")!;
    expect(emissao({ collection: COLLECTION })).toMatchObject({ status: "pendente", detail: expect.stringContaining("Falta o certificado de produção") });
    expect(emissao({ certificate: { info, opens: true } })).toMatchObject({ status: "pendente", detail: expect.stringContaining("Faltam os dados do contrato de cobrança") });
    // A chave Pix e a credencial do Pix não seguram o boleto (Pix avulso fica fora).
    expect(emissao({ certificate: { info, opens: true }, collection: COLLECTION })).toMatchObject({ status: "ok", detail: expect.stringContaining("Ligada") });
    // Em homologação, o item continua falando do boleto de teste e diz que a emissão liga só em produção.
    expect(bradescoReadiness({ ...base, environment: "homologacao" }).find((i) => i.key === "emissao")?.detail).toContain("isso liga só em produção");
  });
});

describe("adaptador do Bradesco (BillingProvider)", () => {
  const billing = { id: "bill_ct1_m1", contractId: "ct1", provider: "bradesco", externalId: "00000000123" } as Billing;
  const client = { tradeName: "Cliente" } as Client;

  it("falta o certificado ou o contrato: recusa com a mensagem e não chama o banco", async () => {
    fake.readiness = "Falta o certificado de produção: envie o certificado digital A1";
    expect(await bradescoBillingProvider.blocker?.(NOW)).toBe(fake.readiness);
    await expect(bradescoBillingProvider.createCharge(billing, client)).rejects.toThrow("Falta o certificado de produção");
    fake.readiness = "Faltam os dados do contrato de cobrança";
    await expect(bradescoBillingProvider.createCharge(billing, client)).rejects.toThrow("Faltam os dados do contrato de cobrança");
    expect(fake.calls).toEqual([]);
  });

  it("pronto: cada operação usa a função do Bradesco; prazo de emissão vem do contrato de cobrança", async () => {
    expect(bradescoBillingProvider.name).toBe("bradesco");
    expect(await bradescoBillingProvider.blocker?.(NOW)).toBeNull();
    expect(await bradescoBillingProvider.createCharge(billing, client)).toMatchObject({ provider: "bradesco", externalId: "00000000123" });
    expect(await bradescoBillingProvider.getChargeStatus(billing)).toBe("vencido");
    expect(await bradescoBillingProvider.getChargeDetail?.(billing)).toMatchObject({ providerStatus: "A VENCER / VENCIDO" });
    expect(await bradescoBillingProvider.listPayments?.({ from: "2026-12-01", to: "2026-12-21" })).toEqual({ payments: [], complete: true });
    expect(await bradescoBillingProvider.cancelCharge(billing)).toEqual({ ok: true });
    await bradescoBillingProvider.findCharge?.(billing, "123");
    expect(fake.calls).toEqual(["create:bill_ct1_m1", "detail:bill_ct1_m1", "detail:bill_ct1_m1", "list:2026-12-01:2026-12-21", "cancel:bill_ct1_m1", "find:bill_ct1_m1:123"]);

    env({ BRADESCO_AMBIENTE: "producao", ...COBRANCA });
    expect(await bradescoBillingProvider.emissionLeadDays?.()).toBe(20);
    fake.collection = { emissionLeadDays: 25 };
    expect(await bradescoBillingProvider.emissionLeadDays?.()).toBe(25);
    env({ BRADESCO_AMBIENTE: "homologacao", ...COBRANCA });
    expect(await bradescoBillingProvider.emissionLeadDays?.()).toBe(20);
  });

  it("webhook: o Bradesco não envia aviso de pagamento — nada é processado (a baixa vem da conciliação)", async () => {
    expect(await bradescoBillingProvider.handleWebhook({ qualquer: "coisa" })).toMatchObject({ handled: false, billingIds: [], payments: [] });
  });
});
