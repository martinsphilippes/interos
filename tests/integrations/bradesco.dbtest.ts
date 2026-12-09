/**
 * Bradesco, parte 1, no banco (npm run test:db; docs/integracao-bradesco.md):
 * - o certificado é gravado cifrado (a chave privada nunca aparece aberta no documento), com os dados públicos e a
 *   parte pública em PEM; o material volta igual só pelo servidor;
 * - a chave Pix é gravada normalizada; homologação e produção ficam em documentos separados;
 * - remover o certificado apaga só o certificado (a chave Pix fica); o resumo do painel reflete cada passo.
 *
 * - parte 2b-1: os dados do contrato de cobrança só em produção (com as validações); o boleto de teste só em
 *   homologação, sempre com o exemplo exato da Collection do Bradesco, guardando o registro ou a recusa para o painel.
 * - parte 2b-2a: o boleto de uma cobrança só em produção, com o contrato de cobrança gravado e o número do contrato do
 *   INTEROS; a conferência compara o código de barras com a conta do contrato.
 *
 * Isolamento: os documentos `bradesco__homologacao`/`bradesco__producao` que existirem antes são guardados e voltam no
 * fim; BRADESCO_AMBIENTE é restaurada.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDocdb } from "@/server/docdb";
import { create, getById, remove } from "@/server/db";
import { COLLECTIONS, type Billing, type Client, type Contract } from "@/domain/types";
import type { BankIntegration } from "@/domain/banking";
import { SANDBOX_SUCCESS_EXAMPLE, type BoletoRegistration, type BoletoRequest } from "@/domain/bradesco-cobranca";
import type { CobrancaDeps } from "@/server/integrations/bradesco/cobranca";
import { makeCert, makePfx } from "./cert-fixtures";

const {
  bradescoCertificateMaterial,
  generateBradescoHomologCertificate,
  getBradescoAccessToken,
  getBradescoAdminSummary,
  issueBradescoTestBoleto,
  removeBradescoCertificate,
  saveBradescoCertificate,
  saveBradescoCollectionSettings,
  saveBradescoPixKey,
  testBradescoConnection,
} = await import("@/server/integrations/bradesco/store");
const { BradescoError } = await import("@/server/integrations/bradesco/client");
const { createBradescoCharge } = await import("@/server/integrations/bradesco/charge");
type TokenInput = Parameters<typeof testBradescoConnection>[2] extends ((input: infer I) => unknown) | undefined ? I : never;

const ADMIN = { id: `bra${Date.now().toString(36)}_admin`, name: "Admin Teste" };
const IDS = ["bradesco__homologacao", "bradesco__producao"];
const previous = new Map<string, BankIntegration | null>();
const ENV_NAMES = ["BRADESCO_AMBIENTE", "BRADESCO_COBRANCA_CLIENT_ID", "BRADESCO_COBRANCA_CLIENT_SECRET", "BRADESCO_PIX_CLIENT_ID", "BRADESCO_PIX_CLIENT_SECRET"];
const previousEnv = Object.fromEntries(ENV_NAMES.map((n) => [n, process.env[n]]));
const holder = makeCert({ cn: "EMPRESA TESTE LTDA:11222333000181" });

beforeAll(async () => {
  for (const id of IDS) {
    previous.set(id, await getById<BankIntegration>(COLLECTIONS.bankIntegrations, id));
    if (previous.get(id)) await remove(COLLECTIONS.bankIntegrations, id);
  }
});

afterAll(async () => {
  for (const id of IDS) {
    await remove(COLLECTIONS.bankIntegrations, id).catch(() => undefined);
    const doc = previous.get(id);
    if (doc) await create<BankIntegration>(COLLECTIONS.bankIntegrations, Object.fromEntries(Object.entries(doc).filter(([k]) => k !== "id")) as Omit<BankIntegration, "id">, id);
  }
  for (const n of ENV_NAMES) {
    if (previousEnv[n] === undefined) delete process.env[n];
    else process.env[n] = previousEnv[n];
  }
  await closeDocdb();
});

describe("Bradesco: certificado e chave Pix no banco", () => {
  it("sem BRADESCO_AMBIENTE nada é gravado", async () => {
    delete process.env.BRADESCO_AMBIENTE;
    await expect(saveBradescoPixKey("11.222.333/0001-81", ADMIN)).rejects.toThrow("Defina BRADESCO_AMBIENTE");
    const summary = await getBradescoAdminSummary();
    expect(summary.environment).toBeNull();
    expect(summary.readiness.find((i) => i.key === "ambiente")?.status).toBe("pendente");
  });

  it("grava o certificado cifrado (chave privada nunca aberta no documento) e devolve o material pelo servidor", async () => {
    process.env.BRADESCO_AMBIENTE = "Homologação";
    const info = await saveBradescoCertificate({ kind: "pfx", data: makePfx(holder.key, [holder.cert], "s3nha"), password: "s3nha" }, ADMIN);
    expect(info).toMatchObject({ subject: "EMPRESA TESTE LTDA:11222333000181", cnpj: "11222333000181", uploadedById: ADMIN.id, uploadedByName: ADMIN.name });

    const doc = await getById<BankIntegration>(COLLECTIONS.bankIntegrations, "bradesco__homologacao");
    expect(doc).toMatchObject({ bank: "bradesco", environment: "homologacao" });
    const raw = JSON.stringify(doc);
    expect(raw).not.toContain("PRIVATE KEY");
    expect(raw).not.toContain("s3nha");
    expect(doc?.certificatePem).toContain("BEGIN CERTIFICATE");

    const material = await bradescoCertificateMaterial("homologacao");
    expect(material?.key).toContain("BEGIN PRIVATE KEY");
    expect(material?.cert).toBe(doc?.certificatePem);

    const summary = await getBradescoAdminSummary();
    expect(summary.environment).toBe("homologacao");
    expect(summary.certificate).toMatchObject({ opens: true, state: "valido", subject: info.subject });
    expect(summary.readiness.find((i) => i.key === "certificado")?.status).toBe("ok");
  });

  it("chave Pix normalizada; produção não enxerga o que é de homologação", async () => {
    process.env.BRADESCO_AMBIENTE = "homologacao";
    const key = await saveBradescoPixKey(" 11.222.333/0001-81 ", ADMIN);
    expect(key).toMatchObject({ value: "11222333000181", type: "cnpj" });
    await expect(saveBradescoPixKey("11987654321", ADMIN)).rejects.toThrow("+55");
    expect((await getBradescoAdminSummary()).pixKey?.value).toBe("11222333000181");

    process.env.BRADESCO_AMBIENTE = "producao";
    const prod = await getBradescoAdminSummary();
    expect(prod.environment).toBe("producao");
    expect(prod.certificate).toBeUndefined();
    expect(prod.pixKey).toBeUndefined();
    expect(await bradescoCertificateMaterial("producao")).toBeNull();
  });

  it("remover o certificado apaga só o certificado; a chave Pix fica", async () => {
    process.env.BRADESCO_AMBIENTE = "homologacao";
    await removeBradescoCertificate(ADMIN);
    const doc = await getById<BankIntegration>(COLLECTIONS.bankIntegrations, "bradesco__homologacao");
    expect(doc?.certificateSealed).toBeUndefined();
    expect(doc?.certificate).toBeUndefined();
    expect(doc?.certificatePem).toBeUndefined();
    expect(doc?.pixKey?.value).toBe("11222333000181");
    await expect(removeBradescoCertificate(ADMIN)).rejects.toThrow("Não há certificado");
    expect((await getBradescoAdminSummary()).readiness.find((i) => i.key === "certificado")?.status).toBe("pendente");
  });

  it("certificado gerado para a homologação (e só nela); Testar conexão guarda o resultado e o token cifrado; o token é reaproveitado", async () => {
    process.env.BRADESCO_AMBIENTE = "producao";
    await expect(generateBradescoHomologCertificate({ legalName: "Empresa Teste Ltda", cnpj: "11.222.333/0001-81", months: 12 }, ADMIN)).rejects.toThrow("só vale para a homologação");

    process.env.BRADESCO_AMBIENTE = "homologacao";
    await expect(generateBradescoHomologCertificate({ legalName: "Empresa Teste Ltda", cnpj: "11.222.333/0001-82", months: 12 }, ADMIN)).rejects.toThrow("CNPJ inválido");
    await expect(generateBradescoHomologCertificate({ legalName: "Empresa Teste Ltda", cnpj: "11.222.333/0001-81", months: 48 }, ADMIN)).rejects.toThrow("entre 3 e 36 meses");
    const info = await generateBradescoHomologCertificate({ legalName: "Empresa Teste Ltda", cnpj: "11.222.333/0001-81", months: 12 }, ADMIN);
    expect(info).toMatchObject({ subject: "EMPRESA TESTE LTDA:11222333000181", cnpj: "11222333000181", selfSigned: true, sourceFormat: "gerado" });

    process.env.BRADESCO_COBRANCA_CLIENT_ID = "id-cobranca";
    process.env.BRADESCO_COBRANCA_CLIENT_SECRET = "segredo-cobranca";
    process.env.BRADESCO_PIX_CLIENT_ID = "id-pix";
    process.env.BRADESCO_PIX_CLIENT_SECRET = "segredo-pix";
    const calls: TokenInput[] = [];
    const fakeBank = async (input: TokenInput) => {
      calls.push(input);
      if (input.clientId === "id-pix") throw new BradescoError("Client ID ou Client Secret não conferem para este ambiente", "credenciais", 401);
      return { accessToken: `token-${calls.length}`, expiresIn: 3600 };
    };
    const now = new Date();
    const test = await testBradescoConnection(ADMIN, now, fakeBank);
    expect(test.results).toEqual([
      expect.objectContaining({ api: "cobranca", ok: true }),
      expect.objectContaining({ api: "pix", ok: false, message: "Client ID ou Client Secret não conferem para este ambiente" }),
    ]);
    expect(calls.every((c) => c.environment === "homologacao" && c.material.key.includes("PRIVATE KEY"))).toBe(true);
    await expect(testBradescoConnection(ADMIN, new Date(now.getTime() + 5_000), fakeBank)).rejects.toThrow("Aguarde");

    const doc = await getById<BankIntegration>(COLLECTIONS.bankIntegrations, "bradesco__homologacao");
    expect(doc?.lastTest).toMatchObject({ byId: ADMIN.id, fingerprint256: info.fingerprint256 });
    expect(doc?.tokenCache?.cobranca?.fingerprint256).toBe(info.fingerprint256);
    expect(JSON.stringify(doc)).not.toContain("token-1");
    expect(JSON.stringify(doc)).not.toContain("segredo-cobranca");

    // Reaproveita o token (nenhuma chamada nova ao banco).
    const before = calls.length;
    await expect(getBradescoAccessToken("cobranca", new Date(now.getTime() + 60_000), fakeBank)).resolves.toBe("token-1");
    expect(calls.length).toBe(before);
    // Perto do vencimento, pede outro.
    await expect(getBradescoAccessToken("cobranca", new Date(now.getTime() + 59 * 60_000), fakeBank)).resolves.toMatch(/^token-/);
    expect(calls.length).toBe(before + 1);

    const summary = await getBradescoAdminSummary(now);
    expect(summary.lastTest?.current).toBe(true);
    expect(summary.testableApis).toEqual(["cobranca", "pix"]);
    expect(summary.readiness.find((i) => i.key === "cadastro_banco")?.status).toBe("atencao");

    // Certificado novo: tokens antigos descartados e o teste anterior deixa de valer.
    await generateBradescoHomologCertificate({ legalName: "Empresa Teste Ltda", cnpj: "11222333000181", months: 6 }, ADMIN);
    const after = await getById<BankIntegration>(COLLECTIONS.bankIntegrations, "bradesco__homologacao");
    expect(after?.tokenCache).toBeUndefined();
    expect((await getBradescoAdminSummary()).lastTest?.current).toBe(false);
  });
});

describe("Bradesco: contrato de cobrança e boleto de teste (parte 2b-1)", () => {
  const CONTRACT = { beneficiaryDocument: "33.416.079/0001-95", agency: "386", account: "41000", wallet: 9, species: 4, finePct: 2, interestMonthPct: 1, chargesFromDays: 1, writeOffDays: 0 };
  const REGISTRATION: BoletoRegistration = {
    nossoNumero: "46576895814",
    linhaDigitavel: "23793.86101 94657.689587 14004.100005 1 99270000005000",
    codigoBarras: "23791992700000050003861094657689581400410000",
    pixCopiaECola: "000201...6304ABCD",
    txid: "20240902237093861004100046576895814",
  };
  // O stub não usa as dependências: nenhuma chamada sai para a rede.
  const fakeDeps = {} as CobrancaDeps;

  it("em homologação: o contrato real não é gravado; o boleto de teste manda o exemplo exato do Bradesco e fica no painel", async () => {
    process.env.BRADESCO_AMBIENTE = "homologacao";
    await expect(saveBradescoCollectionSettings(CONTRACT, ADMIN)).rejects.toThrow("em homologação o banco usa os dados de teste");

    const sent: string[] = [];
    const now = new Date("2026-12-03T15:00:00.000Z");
    const ok = await issueBradescoTestBoleto(ADMIN, now, { cobrancaDeps: fakeDeps, register: async (_deps, payload) => (sent.push(payload), REGISTRATION) });
    // O painel mostra o vencimento e o valor do exemplo (não os de hoje): é o que foi mandado.
    expect(ok).toMatchObject({ ok: true, byId: ADMIN.id, amountCents: 6000, dueDate: "2025-02-20", registration: REGISTRATION });
    expect(sent).toEqual([SANDBOX_SUCCESS_EXAMPLE.body]);
    const doc = await getById<BankIntegration>(COLLECTIONS.bankIntegrations, "bradesco__homologacao");
    expect(doc?.lastIssueTest).toMatchObject({ ok: true, registration: { nossoNumero: "46576895814" } });
    const summary = await getBradescoAdminSummary(now);
    expect(summary.lastIssueTest?.ok).toBe(true);
    expect(summary.readiness.find((i) => i.key === "dados_cobranca")?.status).toBe("ok");
    expect(summary.readiness.find((i) => i.key === "emissao")?.detail).toContain("nosso número 46576895814, com QR Code");
  });

  it("recusa do banco fica guardada com o motivo; sem certificado não emite", async () => {
    process.env.BRADESCO_AMBIENTE = "homologacao";
    const refused = await issueBradescoTestBoleto(ADMIN, new Date(), {
      cobrancaDeps: fakeDeps,
      register: async () => {
        throw new BradescoError("O Bradesco recusou (400): CBTT0114 - ACESSO A NEGOCIACAO NAO AUTORIZADO", "resposta", 400, {
          path: "/boleto-hibrido/cobranca-registro/v1/gerarBoleto",
          status: 400,
          attempts: [{ scheme: "raw", freshToken: false, status: 400 }],
          headers: { "content-type": "application/json" },
          body: '{"listaErros":[{"codigoErro":"CBTT0114"}]}',
        });
      },
    });
    expect(refused).toMatchObject({ ok: false, message: "O Bradesco recusou (400): CBTT0114 - ACESSO A NEGOCIACAO NAO AUTORIZADO" });
    expect(refused.registration).toBeUndefined();
    // O diagnóstico fica guardado com o final do Client ID da Cobrança (nunca o Secret) e se é a credencial do Pix.
    expect(refused.diagnostic).toMatchObject({ status: 400, attempts: [{ scheme: "raw", status: 400 }], clientIdEnd: "anca", sameCredentialAsPix: false });
    const stored = await getById<BankIntegration>(COLLECTIONS.bankIntegrations, "bradesco__homologacao");
    expect(stored?.lastIssueTest?.diagnostic?.body).toContain("CBTT0114");
    expect(JSON.stringify(stored?.lastIssueTest)).not.toContain("segredo-cobranca");
    // O resultado novo substitui o anterior por inteiro: a linha digitável do teste que deu certo não fica na recusa...
    expect(stored?.lastIssueTest?.registration).toBeUndefined();
    const summary = await getBradescoAdminSummary();
    expect(summary.readiness.find((i) => i.key === "emissao")).toMatchObject({ status: "atencao", detail: expect.stringContaining("CBTT0114") });

    // ...e o sucesso seguinte não carrega o motivo nem o detalhe técnico da recusa.
    await issueBradescoTestBoleto(ADMIN, new Date(), { cobrancaDeps: fakeDeps, register: async () => REGISTRATION });
    const again = await getById<BankIntegration>(COLLECTIONS.bankIntegrations, "bradesco__homologacao");
    expect(again?.lastIssueTest).toMatchObject({ ok: true, registration: { nossoNumero: "46576895814" } });
    expect(again?.lastIssueTest?.message).toBeUndefined();
    expect(again?.lastIssueTest?.diagnostic).toBeUndefined();

    await removeBradescoCertificate(ADMIN);
    await expect(issueBradescoTestBoleto(ADMIN, new Date(), { cobrancaDeps: fakeDeps, register: async () => REGISTRATION })).rejects.toThrow("Envie o certificado digital");
  });

  it("em produção: sem boleto de teste; o contrato é validado e gravado (agência e conta com zeros à esquerda)", async () => {
    process.env.BRADESCO_AMBIENTE = "producao";
    await expect(issueBradescoTestBoleto(ADMIN, new Date(), { cobrancaDeps: fakeDeps, register: async () => REGISTRATION })).rejects.toThrow("só é emitido em homologação");
    expect((await getBradescoAdminSummary()).readiness.find((i) => i.key === "dados_cobranca")?.status).toBe("pendente");

    const bad: [Partial<typeof CONTRACT>, string][] = [
      [{ beneficiaryDocument: "33.416.079/0001-96" }, "CNPJ (ou CPF) do beneficiário inválido"],
      [{ agency: "12345" }, "Agência com até 4 dígitos"],
      [{ account: "" }, "Conta de cobrança com até 7 dígitos"],
      [{ wallet: 0 }, "Carteira inválida"],
      [{ species: 99 }, "Espécie do título inválida"],
      [{ finePct: 25 }, "Multa entre 0% e 20%"],
      [{ interestMonthPct: 11 }, "Juros entre 0% e 10% ao mês"],
      [{ chargesFromDays: 0 }, "Encargos a partir de 1 a 30 dias"],
      [{ writeOffDays: 400 }, "Baixa automática entre 0"],
    ];
    for (const [over, message] of bad) await expect(saveBradescoCollectionSettings({ ...CONTRACT, ...over }, ADMIN)).rejects.toThrow(message);

    const saved = await saveBradescoCollectionSettings(CONTRACT, ADMIN);
    expect(saved).toMatchObject({ beneficiaryDocument: "33416079000195", agency: "0386", account: "0041000", wallet: 9, species: 4, finePct: 2, interestMonthPct: 1, updatedById: ADMIN.id });
    const doc = await getById<BankIntegration>(COLLECTIONS.bankIntegrations, "bradesco__producao");
    expect(doc?.collection?.agency).toBe("0386");
    const summary = await getBradescoAdminSummary();
    expect(summary.collection?.account).toBe("0041000");
    expect(summary.readiness.find((i) => i.key === "dados_cobranca")).toMatchObject({ status: "ok", detail: "Agência 0386 · conta 0041000 · carteira 09." });
  });
});

describe("Bradesco: boleto de uma cobrança (parte 2b-2a, ainda sem ligar à geração)", () => {
  const CONTRACT_ID = `bra${Date.now().toString(36)}_ct`;
  // Boleto do exemplo do manual (agência 3861, vencimento 11/12/2024, R$ 50,00): o stub não fala com a rede.
  const MANUAL: BoletoRegistration = {
    nossoNumero: "46576895814",
    linhaDigitavel: "23793.86101 94657.689587 14004.100005 1 99270000005000",
    codigoBarras: "23791992700000050003861094657689581400410000",
  };
  const fakeDeps = {} as CobrancaDeps;
  const billing = { id: "bill_teste_m1", contractId: CONTRACT_ID, clientId: "cli_teste", type: "mensalidade", competence: "2026-12", installment: 1, amount: 50, dueDate: "2026-12-20T12:00:00.000Z", status: "aberta" } as Billing;
  const client = {
    legalName: "Cliente Teste Ltda",
    tradeName: "Cliente Teste",
    document: "11222333000181",
    address: { street: "Rua A", number: "10", district: "Centro", city: "Osasco", state: "SP", zip: "06010-000" },
  } as Client;
  const now = new Date("2026-12-09T15:00:00.000Z");

  afterAll(async () => {
    await remove(COLLECTIONS.contracts, CONTRACT_ID).catch(() => undefined);
  });

  it("só em produção; usa o contrato de cobrança gravado e o número do contrato; a conferência compara com a conta do contrato", async () => {
    process.env.BRADESCO_AMBIENTE = "homologacao";
    await expect(createBradescoCharge(billing, client, now, { cobranca: fakeDeps, register: async () => MANUAL })).rejects.toThrow("só funciona com o Bradesco em produção");

    process.env.BRADESCO_AMBIENTE = "producao";
    await expect(createBradescoCharge(billing, client, now, { cobranca: fakeDeps, register: async () => MANUAL })).rejects.toThrow(`Contrato ${CONTRACT_ID} da cobrança bill_teste_m1 não encontrado`);

    await create<Contract>(COLLECTIONS.contracts, { clientId: "cli_teste", number: "CT-2026-0042", version: 1, status: "assinado", items: [], setupTotal: 0, monthlyTotal: 50, hardwareTotal: 0, billingDay: 20, recurrence: "mensal", termMonths: 12, signers: [], documentIds: [], createdBy: ADMIN.id } as never, CONTRACT_ID);
    const sent: BoletoRequest[] = [];
    const result = await createBradescoCharge(billing, client, now, { cobranca: fakeDeps, register: async (_deps, request) => (sent.push(request), MANUAL) });
    // Contrato de cobrança gravado no teste anterior (agência 0386, conta 0041000, carteira 9, espécie 4).
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      seuNumero: "CT-2026-0042-M1",
      negociacao18: "038600000000041000",
      beneficiary: { root: 33416079, branch: 1, check: 95 },
      wallet: 9,
      species: 4,
      nossoNumero: 0,
      amountCents: 5000,
      issueDate: "2026-12-09",
      dueDate: "2026-12-20",
    });
    // O boleto do exemplo é de outra agência e de outro vencimento: não confere, e os dados não vêm para a cobrança.
    expect(result).toMatchObject({ provider: "bradesco", externalId: "46576895814", status: "desconhecido" });
    expect(result.boleto).toBeUndefined();
    expect(result.problems?.join(" · ")).toContain("e não da conta do contrato de cobrança (agência 0386, conta 41000)");
    expect(result.problems?.join(" · ")).toContain("O vencimento no código de barras é diferente do pedido");
  });
});
