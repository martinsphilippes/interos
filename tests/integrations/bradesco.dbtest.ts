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
 * - parte 2b-2b: consulta, baixa e lista de pagos das cobranças só em produção, com o contrato de cobrança gravado; o
 *   teste da consulta, da lista e da baixa só em homologação (com certificado), mandando os exemplos exatos da
 *   Collection e guardando o resultado (com o diagnóstico da recusa) para o painel.
 *
 * - parte 2b-2d-1: o PDF do boleto sai da cobrança gravada só com o contrato de cobrança de produção (com a razão social
 *   e o endereço do beneficiário) e só se o boleto confere com a conta do contrato.
 * - parte 2b-2d-2a: no Portal do Cliente, o PDF sai pelo nosso número só com o link válido e só do boleto em aberto do
 *   próprio cliente, sem registrar acesso; o resto leva ao portal ou fica indisponível (motivo só no log, sem o token).
 * - parte 2b-2d-2b: na mensagem de cobrança, o `{linkBoleto}` do boleto emitido pelo INTEROS vira o link do PDF no
 *   portal (um link novo do portal, de mensagem) e o e-mail enviado pelo INTEROS leva o PDF anexo; o registro mascara o
 *   link; PDF que não sai não segura a mensagem. Os provedores de e-mail e WhatsApp são substituídos: nada sai daqui.
 *
 * Isolamento: os documentos `bradesco__homologacao`/`bradesco__producao` que existirem antes são guardados e voltam no
 * fim; BRADESCO_AMBIENTE é restaurada.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDocdb, docdb } from "@/server/docdb";
import { create, getById, list, remove } from "@/server/db";
import { COLLECTIONS, type Billing, type Client, type Communication, type Contract, type DomainEvent, type PortalLink } from "@/domain/types";
import { PORTAL_BOLETO_URL_MASK } from "@/domain/portal";
import type { BankIntegration } from "@/domain/banking";
import { barcodeCheckDigit, boletoDueFactor, linhaDigitavelToBarcode, SANDBOX_SUCCESS_EXAMPLE, type BoletoRegistration, type BoletoRequest } from "@/domain/bradesco-cobranca";
import { SANDBOX_TITLE_EXAMPLES, type TitleConsultation } from "@/domain/bradesco-titulos";
import type { CobrancaDeps } from "@/server/integrations/bradesco/cobranca";
import { makeCert, makePfx } from "./cert-fixtures";

// Mensagens (2b-2d-2b): os provedores de e-mail e WhatsApp são substituídos — o teste vê o que iria, nada sai.
type SentEmail = { to: string; subject: string; text: string; attachments?: { filename: string; content: Uint8Array }[] };
type Sent = Promise<{ ok: true; externalId: string }>;
const providers = vi.hoisted(() => ({
  sendEmail: vi.fn<(input: SentEmail) => Sent>(async () => ({ ok: true, externalId: "re_teste" })),
  sendWhatsappText: vi.fn<(to: string, text: string) => Sent>(async () => ({ ok: true, externalId: "wamid.texto" })),
  sendWhatsappTemplate: vi.fn<(to: string, template: { name: string; language: string; params: string[] }) => Sent>(async () => ({ ok: true, externalId: "wamid.modelo" })),
}));
vi.mock("@/server/integrations/providers", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/server/integrations/providers")>()), sendEmail: providers.sendEmail }));
vi.mock("@/server/integrations/whatsapp-cloud", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/server/integrations/whatsapp-cloud")>()), sendWhatsappText: providers.sendWhatsappText, sendWhatsappTemplate: providers.sendWhatsappTemplate }));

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
  testBradescoTitleApis,
} = await import("@/server/integrations/bradesco/store");
const { BradescoError } = await import("@/server/integrations/bradesco/client");
const { billingBoletoPdf } = await import("@/server/finance/boleto-pdf");
const { createPortalLink, portalBoletoPdf, revokePortalLink } = await import("@/server/portal/service");
const { sendBillingMessage } = await import("@/server/finance/service");
const { renderBillingTemplate } = await import("@/server/finance/billing-message");
const { SYSTEM_ACTOR } = await import("@/server/finance/billing");
const { cancelBradescoCharge, createBradescoCharge, getBradescoChargeDetail, listBradescoPayments, listBradescoProviderPayments } = await import("@/server/integrations/bradesco/charge");
type TokenInput = Parameters<typeof testBradescoConnection>[2] extends ((input: infer I) => unknown) | undefined ? I : never;

const ADMIN = { id: `bra${Date.now().toString(36)}_admin`, name: "Admin Teste" };
const IDS = ["bradesco__homologacao", "bradesco__producao"];
const previous = new Map<string, BankIntegration | null>();
const ENV_NAMES = ["BRADESCO_AMBIENTE", "BRADESCO_COBRANCA_CLIENT_ID", "BRADESCO_COBRANCA_CLIENT_SECRET", "BRADESCO_PIX_CLIENT_ID", "BRADESCO_PIX_CLIENT_SECRET"];
const previousEnv = Object.fromEntries(ENV_NAMES.map((n) => [n, process.env[n]]));
const holder = makeCert({ cn: "EMPRESA TESTE LTDA:11222333000181" });

/** Módulo 10 dos campos da linha digitável. */
const mod10 = (digits: string) => {
  let sum = 0;
  for (let i = digits.length - 1, w = 2; i >= 0; i--, w = w === 2 ? 1 : 2) {
    const p = Number(digits[i]) * w;
    sum += p > 9 ? p - 9 : p;
  }
  return (10 - (sum % 10)) % 10;
};

/** Boleto do Bradesco montado como o banco monta (código de barras e linha digitável) para a conta e o valor dados. */
const boletoFor = (account: string, nossoNumero: string, dueDate: string, cents: number) => {
  const free = `0386${"09"}${nossoNumero}${account}0`;
  const tail = `${boletoDueFactor(dueDate)}${String(cents).padStart(10, "0")}${free}`;
  const barcode = `2379${barcodeCheckDigit(`2379${tail}`)}${tail}`;
  const f1 = `2379${free.slice(0, 5)}`;
  const f2 = free.slice(5, 15);
  const f3 = free.slice(15, 25);
  const field = (f: string) => `${f.slice(0, 5)}.${f.slice(5)}${mod10(f)}`;
  const linha = `${field(f1)} ${field(f2)} ${field(f3)} ${barcode[4]} ${barcode.slice(5, 19)}`;
  return { barcode, linha };
};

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
  const CONTRACT = {
    beneficiaryDocument: "33.416.079/0001-95",
    beneficiaryName: " Empresa   Teste Ltda ",
    beneficiaryAddress: "Rua Exemplo, 100, Centro, Juazeiro do Norte/CE, CEP 63010-000",
    agency: "386",
    account: "41000",
    wallet: 9,
    species: 4,
    finePct: 2,
    interestMonthPct: 1,
    chargesFromDays: 1,
    writeOffDays: 0,
  };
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

    const bad: [Partial<typeof CONTRACT> & { emissionLeadDays?: number }, string][] = [
      [{ beneficiaryDocument: "33.416.079/0001-96" }, "CNPJ (ou CPF) do beneficiário inválido"],
      // Razão social e endereço saem no PDF do boleto (2b-2d).
      [{ beneficiaryName: "  " }, "Informe a razão social do beneficiário"],
      [{ beneficiaryName: "x".repeat(101) }, "Razão social do beneficiário com até 100 caracteres"],
      [{ beneficiaryAddress: "Centro" }, "Informe o endereço do beneficiário"],
      [{ beneficiaryAddress: "x".repeat(151) }, "Endereço do beneficiário com até 150 caracteres"],
      [{ agency: "12345" }, "Agência com até 4 dígitos"],
      [{ account: "" }, "Conta de cobrança com até 7 dígitos"],
      [{ wallet: 0 }, "Carteira inválida"],
      [{ species: 99 }, "Espécie do título inválida"],
      [{ finePct: 25 }, "Multa entre 0% e 20%"],
      [{ interestMonthPct: 11 }, "Juros entre 0% e 10% ao mês"],
      [{ chargesFromDays: 0 }, "Encargos a partir de 1 a 30 dias"],
      [{ writeOffDays: 400 }, "Baixa automática entre 0"],
      [{ emissionLeadDays: 0 }, "Registro no banco entre 1 e 60 dias antes do vencimento"],
      [{ emissionLeadDays: 61 }, "Registro no banco entre 1 e 60 dias antes do vencimento"],
      [{ emissionLeadDays: 2.5 }, "Registro no banco entre 1 e 60 dias antes do vencimento"],
    ];
    for (const [over, message] of bad) await expect(saveBradescoCollectionSettings({ ...CONTRACT, ...over }, ADMIN)).rejects.toThrow(message);

    const saved = await saveBradescoCollectionSettings(CONTRACT, ADMIN);
    // Sem o prazo informado, vale a decisão do titular (09/12/2026): registrar no banco 20 dias antes do vencimento.
    expect(saved).toMatchObject({
      beneficiaryDocument: "33416079000195",
      beneficiaryName: "Empresa Teste Ltda",
      beneficiaryAddress: "Rua Exemplo, 100, Centro, Juazeiro do Norte/CE, CEP 63010-000",
      agency: "0386",
      account: "0041000",
      wallet: 9,
      species: 4,
      finePct: 2,
      interestMonthPct: 1,
      emissionLeadDays: 20,
      updatedById: ADMIN.id,
    });
    expect((await saveBradescoCollectionSettings({ ...CONTRACT, emissionLeadDays: 25 }, ADMIN)).emissionLeadDays).toBe(25);
    await saveBradescoCollectionSettings(CONTRACT, ADMIN);
    const doc = await getById<BankIntegration>(COLLECTIONS.bankIntegrations, "bradesco__producao");
    expect(doc?.collection?.agency).toBe("0386");
    const summary = await getBradescoAdminSummary();
    expect(summary.collection?.account).toBe("0041000");
    expect(summary.readiness.find((i) => i.key === "dados_cobranca")).toMatchObject({ status: "ok", detail: "Empresa Teste Ltda · agência 0386 · conta 0041000 · carteira 09." });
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

describe("Bradesco: consulta, baixa e lista de pagos (parte 2b-2b, ainda sem ligar)", () => {
  // As funções de chamada são substituídas: nenhuma chamada sai para a rede.
  const fakeDeps = {} as CobrancaDeps;
  const billing = { id: "bill_teste_m2", provider: "bradesco", externalId: "00970021236" } as Billing;
  const now = new Date("2026-12-09T15:00:00.000Z");
  const OPEN: TitleConsultation = { nossoNumero: "00970021236", statusCode: 1, statusText: "A VENCER / VENCIDO", situation: "aberto" };
  // Contrato de cobrança gravado na parte 2b-1: CNPJ 33.416.079/0001-95, agência 0386, conta 0041000, carteira 9.
  const BENEFICIARY = { cpfCnpj: 33416079, filial: 1, controle: 95 };

  it("só em produção, com o contrato de cobrança gravado: consulta, baixa e lista de pagos montadas com ele", async () => {
    process.env.BRADESCO_AMBIENTE = "homologacao";
    await expect(getBradescoChargeDetail(billing, { cobranca: fakeDeps, consult: async () => OPEN })).rejects.toThrow("A consulta dos boletos das cobranças só funciona com o Bradesco em produção");
    await expect(cancelBradescoCharge(billing, { cobranca: fakeDeps, writeOff: async () => ({ statusCode: 57 }) })).rejects.toThrow("A baixa dos boletos das cobranças só funciona com o Bradesco em produção");
    await expect(listBradescoPayments({ from: "2026-12-01", to: "2026-12-08" }, now, { cobranca: fakeDeps, list: async () => ({ titles: [], complete: true }) })).rejects.toThrow(
      "A lista dos boletos pagos só funciona com o Bradesco em produção",
    );

    process.env.BRADESCO_AMBIENTE = "producao";
    const consulted: unknown[] = [];
    const detail = await getBradescoChargeDetail(billing, {
      cobranca: fakeDeps,
      consult: async (_d, payload, nosso) => (consulted.push(JSON.parse(payload), nosso), { ...OPEN, statusCode: 61, statusText: "PAGO", situation: "pago", paidCents: 5000, paidAt: "2026-12-08" }),
    });
    // Multa e juros do contrato de cobrança vão junto: a baixa confere se o valor pago cabe no que o boleto aceita (2b-2c-2).
    const CHARGES = { finePct: 2, interestMonthPct: 1 };
    expect(detail).toEqual({ status: "pago", providerStatus: "PAGO", externalPaymentId: "00970021236", paidAmount: 50, paidAt: "2026-12-08", charges: CHARGES });
    expect(consulted).toEqual([
      { contaProduto: 3860041000, controleCpfCnpjUsuario: 95, cpfCnpjUsuario: 33416079, filialCnpjUsuario: 1, idProduto: 9, nomePersonalizado: "", nossoNumero: 970021236, seqTitulo: 0, status: 0 },
      "00970021236",
    ]);

    const writeOffs: unknown[] = [];
    const cancelled = await cancelBradescoCharge(billing, { cobranca: fakeDeps, writeOff: async (_d, payload) => (writeOffs.push(JSON.parse(payload)), { statusCode: 57, previousStatusCode: 1 }) });
    expect(cancelled).toEqual({ ok: true, message: "boleto baixado no Bradesco, nosso número 00970021236" });
    expect(writeOffs).toEqual([{ cpfCnpj: BENEFICIARY, produto: 9, negociacao: 3860041000, nossoNumero: 970021236, sequencia: 0, codigoBaixa: 57 }]);

    // Período até o fim do mês: a data final para em hoje (09/12/2026).
    const lists: unknown[] = [];
    const listed = await listBradescoPayments({ from: "2026-12-01", to: "2026-12-31" }, now, { cobranca: fakeDeps, list: async (_d, payloadFor) => (lists.push(JSON.parse(payloadFor(0))), { titles: [], complete: true }) });
    expect(listed).toEqual({ titles: [], complete: true, charges: CHARGES });
    expect(lists).toEqual([
      { cpfCnpj: BENEFICIARY, produto: 9, negociacao: 3860041000, dataMovimentoDe: 0, dataMovimentoAte: 0, dataPagamentoDe: 1122026, dataPagamentoAte: 9122026, origemPagamento: 0, valorTituloDe: 0, valorTituloAte: 0, paginaAnterior: 0 },
    ]);

    // No formato do provedor de cobrança (2b-2c-2): nosso número como id da cobrança e do pagamento, valor em reais.
    const payments = await listBradescoProviderPayments({ from: "2026-12-01", to: "2026-12-08" }, now, {
      cobranca: fakeDeps,
      list: async () => ({ titles: [{ nossoNumero: "00970021236", paidCents: 5000, paidAt: "2026-12-08", viaPix: false }], complete: false }),
    });
    expect(payments).toEqual({ payments: [{ externalId: "00970021236", externalPaymentId: "00970021236", paidAmount: 50, paidAt: "2026-12-08" }], complete: false, charges: CHARGES });
  });

  it("teste da consulta, da lista e da baixa: só em homologação e com certificado; manda os exemplos exatos e guarda o resultado para o painel", async () => {
    process.env.BRADESCO_AMBIENTE = "producao";
    await expect(testBradescoTitleApis(ADMIN, now, { cobrancaDeps: fakeDeps })).rejects.toThrow("só roda em homologação");

    process.env.BRADESCO_AMBIENTE = "homologacao";
    // A parte 2b-1 removeu o certificado da homologação no fim.
    await expect(testBradescoTitleApis(ADMIN, now, { cobrancaDeps: fakeDeps })).rejects.toThrow("Envie o certificado digital antes de testar");
    await saveBradescoCertificate({ kind: "pfx", data: makePfx(holder.key, [holder.cert], "s3nha"), password: "s3nha" }, ADMIN);

    const sent: Record<string, string> = {};
    const consultas: string[] = [];
    // Respostas do simulador para cada exemplo: em aberto, pago e baixado.
    const BY_EXAMPLE: Record<string, TitleConsultation> = {
      "974439324": { nossoNumero: "00974439324", statusCode: 1, statusText: "A VENCER / VENCIDO", situation: "aberto", amountCents: 6000, dueDate: "2025-06-20", linhaDigitavel: "23793.86101 90097.003934 24004.100004 3 11180000006000", pixCopiaECola: "000201..." },
      "33360000086": { nossoNumero: "33360000086", statusCode: 61, statusText: "PAGO", situation: "pago", amountCents: 6000, paidCents: 6000, paidAt: "2025-06-18" },
      "1": { nossoNumero: "00000000001", statusCode: 57, statusText: "CONFORME SEU PEDIDO", situation: "baixado", writtenOffAt: "2025-06-21", writeOffText: "BAIXA SOLICITADA" },
    };
    const test = await testBradescoTitleApis(ADMIN, now, {
      cobrancaDeps: fakeDeps,
      consult: async (_d, payload, nosso) => (consultas.push(`${payload}|${nosso}`), BY_EXAMPLE[nosso]),
      listPage: async (_d, payload) => ((sent.lista = payload), { titles: [{ nossoNumero: "17124005843", viaPix: true }, { nossoNumero: "17080004198", viaPix: false }], page: 1, more: true }),
      writeOff: async (_d, payload) => {
        sent.baixa = payload;
        throw new BradescoError("O Bradesco recusou o acesso (403)", "acesso", 403, { path: "/boleto/cobranca-baixa/v1/baixar", status: 403, attempts: [{ scheme: "raw", freshToken: false, status: 403 }], headers: {}, body: "" });
      },
    });
    const ex = SANDBOX_TITLE_EXAMPLES;
    expect(consultas).toEqual([ex.consulta, ex.consultaPaga, ex.consultaBaixada].map((e) => `${e.body}|${e.nossoNumero}`));
    expect(sent).toEqual({ lista: ex.lista.body, baixa: ex.baixa.body });
    expect(test).toMatchObject({ at: now.toISOString(), byId: ADMIN.id, byName: ADMIN.name });
    expect(test.results.map((r) => [r.api, r.ok, r.message.replace(/\s/g, " ")])).toEqual([
      ["consulta", true, "Situação A VENCER / VENCIDO · R$ 60,00 · vence 20/06/2025 · com linha digitável · com Pix copia e cola"],
      ["consulta_paga", true, "Situação PAGO · R$ 60,00 · pago R$ 60,00 em 18/06/2025 · sem linha digitável · sem Pix copia e cola"],
      ["consulta_baixada", true, "Situação CONFORME SEU PEDIDO · baixa em 21/06/2025 (BAIXA SOLICITADA) · sem linha digitável · sem Pix copia e cola"],
      ["lista", true, "2 boleto(s) pago(s) na primeira página (1 pelo Pix); o banco tem mais páginas"],
      ["baixa", false, "O Bradesco recusou o acesso (403)"],
    ]);
    // O diagnóstico da recusa vai com o final do Client ID da Cobrança (nunca o Secret).
    expect(test.results[4].diagnostic).toMatchObject({ path: "/boleto/cobranca-baixa/v1/baixar", status: 403, clientIdEnd: "anca", sameCredentialAsPix: false });
    const stored = await getById<BankIntegration>(COLLECTIONS.bankIntegrations, "bradesco__homologacao");
    expect(stored?.lastTitlesTest).toEqual(test);
    expect(JSON.stringify(stored?.lastTitlesTest)).not.toContain("segredo-cobranca");
    expect((await getBradescoAdminSummary(now)).lastTitlesTest).toEqual(test);

    // O teste seguinte substitui o anterior por inteiro: sem o diagnóstico da recusa antiga. O exemplo pago lido como
    // em aberto fica com problema, com a situação e o código que o INTEROS leu.
    const again = await testBradescoTitleApis(ADMIN, now, {
      cobrancaDeps: fakeDeps,
      consult: async (_d, _p, nosso) => (nosso === "1" ? { ...OPEN, statusCode: 57, statusText: "CONFORME SEU PEDIDO", situation: "baixado" } : OPEN),
      listPage: async () => ({ titles: [], page: 0, more: false }),
      writeOff: async () => ({ statusCode: 57, previousStatusCode: 1 }),
    });
    expect(again.results.map((r) => [r.api, r.ok, r.message])).toEqual([
      ["consulta", true, "Situação A VENCER / VENCIDO · sem linha digitável · sem Pix copia e cola"],
      ["consulta_paga", false, "O banco respondeu, mas o INTEROS leu o boleto como em aberto (código 1), e o exemplo é de boleto pago: Situação A VENCER / VENCIDO · sem linha digitável · sem Pix copia e cola"],
      ["consulta_baixada", true, "Situação CONFORME SEU PEDIDO · sem linha digitável · sem Pix copia e cola"],
      ["lista", true, "0 boleto(s) pago(s) na primeira página"],
      ["baixa", true, "Baixa aceita: CONFORME SEU PEDIDO (antes: A VENCER / VENCIDO)"],
    ]);
    const replaced = await getById<BankIntegration>(COLLECTIONS.bankIntegrations, "bradesco__homologacao");
    expect(replaced?.lastTitlesTest).toEqual(again);
    expect(JSON.stringify(replaced?.lastTitlesTest)).not.toContain("diagnostic");
    // Pago sem o valor e a data do pagamento: continua certo (a situação é a do exemplo), e o resumo avisa.
    const paidWithoutData = await testBradescoTitleApis(ADMIN, now, {
      cobrancaDeps: fakeDeps,
      consult: async (_d, _p, nosso) => (nosso === "33360000086" ? { ...OPEN, statusCode: 61, statusText: "PAGO", situation: "pago" } : BY_EXAMPLE[nosso]),
      listPage: async () => ({ titles: [], page: 0, more: false }),
      writeOff: async () => ({ statusCode: 57, previousStatusCode: 1 }),
    });
    expect(paidWithoutData.results[1]).toMatchObject({ api: "consulta_paga", ok: true, message: "Situação PAGO · sem o valor e a data do pagamento · sem linha digitável · sem Pix copia e cola" });
  });
});

describe("Bradesco: PDF do boleto da cobrança (parte 2b-2d-1)", () => {
  const CONTRACT_ID = `bra${Date.now().toString(36)}_pdf`;
  const CLIENT_ID = `bra${Date.now().toString(36)}_cli`;

  const ok = boletoFor("0041000", "00970021236", "2026-12-20", 5000);
  const billing = {
    id: "bill_teste_pdf",
    contractId: CONTRACT_ID,
    clientId: CLIENT_ID,
    type: "mensalidade",
    competence: "2026-12",
    installment: 1,
    amount: 50,
    dueDate: "2026-12-20T12:00:00.000Z",
    status: "aberta",
    provider: "bradesco",
    externalId: "00970021236",
    boleto: { nossoNumero: "00970021236", linhaDigitavel: ok.linha, codigoBarras: ok.barcode, emitidoEm: "2026-12-01T13:00:00.000Z", banco: "Bradesco" },
  } as Billing;

  beforeAll(async () => {
    await create<Contract>(COLLECTIONS.contracts, { clientId: CLIENT_ID, number: "CT-2026-0043", version: 1, status: "assinado", items: [], setupTotal: 0, monthlyTotal: 50, hardwareTotal: 0, billingDay: 20, recurrence: "mensal", termMonths: 12, signers: [], documentIds: [], createdBy: ADMIN.id } as never, CONTRACT_ID);
    await create<Client>(
      COLLECTIONS.clients,
      { legalName: "Cliente Teste Ltda", tradeName: "Cliente Teste", document: "11222333000181", address: { street: "Rua A", number: "10", district: "Centro", city: "Osasco", state: "SP", zip: "06010-000" } } as never,
      CLIENT_ID,
    );
  });

  afterAll(async () => {
    await remove(COLLECTIONS.contracts, CONTRACT_ID).catch(() => undefined);
    await remove(COLLECTIONS.clients, CLIENT_ID).catch(() => undefined);
  });

  it("o boleto montado para o teste é coerente (linha digitável ↔ código de barras)", () => {
    expect(linhaDigitavelToBarcode(ok.linha)).toBe(ok.barcode);
  });

  it("só com o contrato de cobrança de produção; sai o PDF da cobrança gravada, com o seu número no nome do arquivo", async () => {
    process.env.BRADESCO_AMBIENTE = "homologacao";
    await expect(billingBoletoPdf(billing)).rejects.toThrow("Informe os dados do contrato de cobrança");

    // Contrato de cobrança gravado na parte 2b-1: agência 0386, conta 0041000, carteira 9, com a razão social e o endereço.
    process.env.BRADESCO_AMBIENTE = "producao";
    const file = await billingBoletoPdf(billing);
    expect(file.fileName).toBe("boleto-CT-2026-0043-M1.pdf");
    expect(file.buffer.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });

  it("boleto de outra conta, cobrança paga ou boleto a conferir: sem PDF, com o motivo", async () => {
    process.env.BRADESCO_AMBIENTE = "producao";
    const other = boletoFor("0041001", "00970021236", "2026-12-20", 5000);
    await expect(billingBoletoPdf({ ...billing, boleto: { ...billing.boleto, linhaDigitavel: other.linha, codigoBarras: other.barcode } })).rejects.toThrow("e não da conta do contrato de cobrança");
    await expect(billingBoletoPdf({ ...billing, status: "paga" })).rejects.toThrow("A cobrança está paga");
    await expect(billingBoletoPdf({ ...billing, emissionProblems: ["O valor no código de barras é diferente do pedido"] })).rejects.toThrow("O boleto está a conferir");
  });
});

describe("Portal do Cliente: PDF do boleto pelo nosso número (parte 2b-2d-2a)", () => {
  const RUN = `bra${Date.now().toString(36)}`;
  const CLIENT_ID = `${RUN}_pcli`;
  const OTHER_CLIENT_ID = `${RUN}_pcli2`;
  const CONTRACT_ID = `${RUN}_pct`;
  const NOSSO = "00970021301";
  const ok = boletoFor("0041000", NOSSO, "2026-12-20", 5000);
  const billingIds: string[] = [];
  const linkIds: string[] = [];

  const saveBilling = async (key: string, nossoNumero: string, over: Partial<Billing> = {}) => {
    const id = `${RUN}_${key}`;
    billingIds.push(id);
    await create<Billing>(
      COLLECTIONS.billing,
      {
        clientId: CLIENT_ID,
        contractId: CONTRACT_ID,
        type: "mensalidade",
        competence: "2026-12",
        installment: 1,
        amount: 50,
        dueDate: "2026-12-20T12:00:00.000Z",
        status: "aberta",
        provider: "bradesco",
        externalId: nossoNumero,
        boleto: { nossoNumero, linhaDigitavel: ok.linha, codigoBarras: ok.barcode, emitidoEm: "2026-12-01T13:00:00.000Z", banco: "Bradesco" },
        ...over,
      } as never,
      id,
    );
  };
  const link = async (clientId = CLIENT_ID) => {
    const created = await createPortalLink({ clientId, label: "teste boleto" }, ADMIN, { emit: false });
    linkIds.push(created.link.id);
    return created;
  };

  beforeAll(async () => {
    await create<Contract>(COLLECTIONS.contracts, { clientId: CLIENT_ID, number: "CT-2026-0044", version: 1, status: "assinado", items: [], setupTotal: 0, monthlyTotal: 50, hardwareTotal: 0, billingDay: 20, recurrence: "mensal", termMonths: 12, signers: [], documentIds: [], createdBy: ADMIN.id } as never, CONTRACT_ID);
    const address = { street: "Rua A", number: "10", district: "Centro", city: "Osasco", state: "SP", zip: "06010-000" };
    await create<Client>(COLLECTIONS.clients, { legalName: "Cliente Portal Ltda", tradeName: "Cliente Portal", document: "11222333000181", status: "ativo", address, mrr: 0, tags: [] } as never, CLIENT_ID);
    await create<Client>(COLLECTIONS.clients, { legalName: "Outro Cliente Ltda", tradeName: "Outro Cliente", document: "11444777000161", status: "ativo", address, mrr: 0, tags: [] } as never, OTHER_CLIENT_ID);
    await saveBilling("aberta", NOSSO);
    await saveBilling("paga", "00970021302", { installment: 2, status: "paga", paidAt: "2026-12-05T12:00:00.000Z", paidAmount: 50 });
    await saveBilling("conferir", "00970021303", { installment: 3, emissionProblems: ["O valor no código de barras é diferente do pedido"] });
    await saveBilling("dup1", "00970021304", { installment: 4 });
    await saveBilling("dup2", "00970021304", { installment: 5 });
  });

  afterAll(async () => {
    for (const id of billingIds) await remove(COLLECTIONS.billing, id).catch(() => undefined);
    for (const id of linkIds) await remove(COLLECTIONS.portalLinks, id).catch(() => undefined);
    await remove(COLLECTIONS.contracts, CONTRACT_ID).catch(() => undefined);
    await remove(COLLECTIONS.clients, CLIENT_ID).catch(() => undefined);
    await remove(COLLECTIONS.clients, OTHER_CLIENT_ID).catch(() => undefined);
  });

  it("link válido: sai o PDF da cobrança em aberto do cliente, gerado na hora, sem registrar acesso", async () => {
    process.env.BRADESCO_AMBIENTE = "producao";
    const { token, link: created } = await link();
    const result = await portalBoletoPdf(token, NOSSO);
    expect(result?.kind).toBe("pdf");
    if (result?.kind !== "pdf") return;
    expect(result.fileName).toBe("boleto-CT-2026-0044-M1.pdf");
    expect(result.buffer.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const saved = await getById<PortalLink>(COLLECTIONS.portalLinks, created.id);
    expect(saved?.accessCount).toBe(0);
    expect(saved?.lastAccessAt).toBeUndefined();
  });

  it("link inexistente, expirado ou revogado e nosso número malformado: a mesma resposta (null)", async () => {
    process.env.BRADESCO_AMBIENTE = "producao";
    const { token, link: created } = await link();
    expect(await portalBoletoPdf("token-invalido", NOSSO)).toBeNull();
    expect(await portalBoletoPdf("A".repeat(43), NOSSO)).toBeNull();
    for (const bad of ["123", `${NOSSO}0`, "0097002130a", ""]) expect(await portalBoletoPdf(token, bad), bad).toBeNull();
    expect(await portalBoletoPdf(token, NOSSO, new Date(Date.parse(created.expiresAt) + 1000))).toBeNull();
    await revokePortalLink(created.id, "teste", ADMIN, { emit: false });
    expect(await portalBoletoPdf(token, NOSSO)).toBeNull();
  });

  it("boleto de outro cliente, cobrança paga, boleto a conferir ou substituído: o link vale e leva ao portal", async () => {
    process.env.BRADESCO_AMBIENTE = "producao";
    const other = await link(OTHER_CLIENT_ID);
    expect(await portalBoletoPdf(other.token, NOSSO)).toEqual({ kind: "portal" });
    const { token } = await link();
    expect(await portalBoletoPdf(token, "00970021302")).toEqual({ kind: "portal" });
    expect(await portalBoletoPdf(token, "00970021303")).toEqual({ kind: "portal" });
    expect(await portalBoletoPdf(token, "00970029999")).toEqual({ kind: "portal" });
  });

  it("rota pública: PDF sem cache nem Referer; inválido = resposta genérica; boleto que não vale mais leva ao portal", async () => {
    process.env.BRADESCO_AMBIENTE = "producao";
    const { GET } = await import("@/app/portal/[token]/boleto/[nossoNumero]/route");
    const { token } = await link();
    const call = (t: string, nossoNumero: string) => GET(new Request(`https://interos.test/portal/${t}/boleto/${nossoNumero}`), { params: Promise.resolve({ token: t, nossoNumero }) });

    const pdf = await call(token, NOSSO);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(pdf.headers.get("content-disposition")).toBe("inline; filename*=UTF-8''boleto-CT-2026-0044-M1.pdf");
    expect(pdf.headers.get("cache-control")).toBe("private, no-store");
    expect(pdf.headers.get("referrer-policy")).toBe("no-referrer");
    expect(pdf.headers.get("x-robots-tag")).toBe("noindex");
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString("latin1")).toBe("%PDF-");

    const invalid = await call("A".repeat(43), NOSSO);
    expect(invalid.status).toBe(404);
    expect(await invalid.text()).toBe("Link inválido ou expirado");
    expect(invalid.headers.get("cache-control")).toBe("private, no-store");

    const paid = await call(token, "00970021302");
    expect(paid.status).toBe(303);
    expect(paid.headers.get("location")).toBe(`/portal/${token}`);
    expect(paid.headers.get("referrer-policy")).toBe("no-referrer");

    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const unavailable = await call(token, "00970021304");
      expect(unavailable.status).toBe(503);
      expect(await unavailable.text()).toContain("Não foi possível abrir o boleto em PDF agora");
    } finally {
      errors.mockRestore();
    }
  });

  it("sem o contrato de cobrança de produção ou com o nosso número repetido: indisponível, com o motivo só no log (sem o token)", async () => {
    const { token } = await link();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      process.env.BRADESCO_AMBIENTE = "homologacao";
      expect(await portalBoletoPdf(token, NOSSO)).toEqual({ kind: "unavailable" });
      process.env.BRADESCO_AMBIENTE = "producao";
      expect(await portalBoletoPdf(token, "00970021304")).toEqual({ kind: "unavailable" });
      const logged = errors.mock.calls.map((c) => c.join(" ")).join("\n");
      expect(logged).toContain("Informe os dados do contrato de cobrança");
      expect(logged).toContain("em 2 cobranças do mesmo cliente");
      expect(logged).not.toContain(token);
    } finally {
      errors.mockRestore();
      process.env.BRADESCO_AMBIENTE = "producao";
    }
  });
});

describe("Mensagens de cobrança: link do PDF do boleto e PDF anexo no e-mail (parte 2b-2d-2b)", () => {
  const RUN = `bra${Date.now().toString(36)}m`;
  const CLIENT_ID = `${RUN}_mcli`;
  const CONTRACT_ID = `${RUN}_mct`;
  const OPEN = `${RUN}_aberta`;
  const CHECK = `${RUN}_conferir`;
  const NOSSO = "00970021401";
  const ok = boletoFor("0041000", NOSSO, "2026-12-30", 5000);
  const FILE = "boleto-CT-2026-0045-M1.pdf";
  const TOKEN_IN_TEXT = /\/portal\/[A-Za-z0-9_-]{43}/;
  const LINK = new RegExp(`Boleto \\(PDF\\): (https://interos\\.test/portal/([A-Za-z0-9_-]{43})/boleto/${NOSSO})`);
  const ENV = ["NEXT_PUBLIC_APP_URL", "VERCEL_PROJECT_PRODUCTION_URL", "RESEND_API_KEY", "EMAIL_FROM", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID"];
  const savedEnv = Object.fromEntries(ENV.map((n) => [n, process.env[n]]));
  const lastEmail = () => providers.sendEmail.mock.calls.at(-1)![0];
  const eventsOf = async (billingId: string) => ((await docdb.sql()`select data from interos.events where data->>'entityId' = ${billingId}`) as unknown as { data: DomainEvent }[]).map((r) => r.data);

  beforeAll(async () => {
    // Endereço do sistema para o link; e-mail "conectado" com o provedor substituído; WhatsApp sem conexão (envio manual).
    process.env.NEXT_PUBLIC_APP_URL = "https://interos.test";
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    process.env.RESEND_API_KEY = "re_teste_sem_envio";
    process.env.EMAIL_FROM = "Intercert <cobranca@interos.test>";
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    await create<Contract>(COLLECTIONS.contracts, { clientId: CLIENT_ID, number: "CT-2026-0045", version: 1, status: "assinado", items: [], setupTotal: 0, monthlyTotal: 50, hardwareTotal: 0, billingDay: 30, recurrence: "mensal", termMonths: 12, signers: [], documentIds: [], createdBy: ADMIN.id } as never, CONTRACT_ID);
    const address = { street: "Rua A", number: "10", district: "Centro", city: "Osasco", state: "SP", zip: "06010-000" };
    await create<Client>(COLLECTIONS.clients, { legalName: "Cliente Mensagem Ltda", tradeName: "Cliente Mensagem", document: "11222333000181", status: "ativo", address, email: "financeiro@cliente-mensagem.test", whatsapp: "11999990000", mrr: 0, tags: [] } as never, CLIENT_ID);
    const boleto = { nossoNumero: NOSSO, linhaDigitavel: ok.linha, codigoBarras: ok.barcode, emitidoEm: "2026-12-10T13:00:00.000Z", banco: "Bradesco" };
    const billing = { clientId: CLIENT_ID, contractId: CONTRACT_ID, type: "mensalidade", competence: "2026-12", installment: 1, amount: 50, dueDate: "2026-12-30T12:00:00.000Z", status: "aberta", provider: "bradesco", externalId: NOSSO, boleto };
    await create<Billing>(COLLECTIONS.billing, billing as never, OPEN);
    await create<Billing>(COLLECTIONS.billing, { ...billing, installment: 2, externalId: "00970021402", boleto: { ...boleto, nossoNumero: "00970021402" }, emissionProblems: ["O valor no código de barras é diferente do pedido"] } as never, CHECK);
  });

  beforeEach(() => {
    process.env.BRADESCO_AMBIENTE = "producao";
    providers.sendEmail.mockClear();
    providers.sendWhatsappText.mockClear();
    providers.sendWhatsappTemplate.mockClear();
  });

  afterAll(async () => {
    const sql = docdb.sql();
    await sql`delete from interos.communications where data->>'clientId' = ${CLIENT_ID}`;
    await sql`delete from interos.events where data->>'clientId' = ${CLIENT_ID}`;
    await sql`delete from interos.timeline_events where data->>'clientId' = ${CLIENT_ID}`;
    await sql`delete from interos.portal_links where data->>'clientId' = ${CLIENT_ID}`;
    await sql`delete from interos.billing where data->>'clientId' = ${CLIENT_ID}`;
    await remove(COLLECTIONS.contracts, CONTRACT_ID).catch(() => undefined);
    await remove(COLLECTIONS.clients, CLIENT_ID).catch(() => undefined);
    for (const n of ENV) {
      if (savedEnv[n] === undefined) delete process.env[n];
      else process.env[n] = savedEnv[n];
    }
  });

  it("«Enviar boleto» por WhatsApp e e-mail: o link do PDF no texto, o PDF anexo no e-mail e o registro com o link mascarado", async () => {
    const out = await sendBillingMessage(OPEN, { channel: "ambos", includeBoleto: true }, ADMIN);

    expect(providers.sendEmail).toHaveBeenCalledTimes(1);
    const mail = lastEmail();
    const found = mail.text.match(LINK);
    expect(found, mail.text).not.toBeNull();
    const [, url, token] = found!;
    expect(mail.text).toContain(`Linha digitável: ${ok.linha}\nBoleto (PDF): ${url}\nQualquer dúvida`);
    expect(mail.attachments?.map((a) => a.filename)).toEqual([FILE]);
    expect(Buffer.from(mail.attachments![0].content).subarray(0, 5).toString("latin1")).toBe("%PDF-");

    // WhatsApp sem conexão: o wa.me volta à tela com o link de verdade; o e-mail foi pelo INTEROS, com o anexo.
    const wa = out.results.find((r) => r.channel === "whatsapp");
    expect(wa?.delivery).toBe("manual");
    expect(decodeURIComponent(wa?.url ?? "")).toContain(url);
    expect(out.results.find((r) => r.channel === "email")).toMatchObject({ delivery: "enviada", attachment: FILE });

    // O link abre o PDF pelo portal (o mesmo token) e é UM link novo do portal, de mensagem, ligado ao envio.
    expect((await portalBoletoPdf(token, NOSSO))?.kind).toBe("pdf");
    const link = await getById<PortalLink>(COLLECTIONS.portalLinks, out.portalLinkId!);
    expect(link).toMatchObject({ clientId: CLIENT_ID, origin: "mensagem", label: "Boleto · Mensalidade 1" });
    expect(link?.revokedAt).toBeUndefined();
    expect(link?.communicationId).toBeTruthy();

    // Registro sem o token: o link com o próprio marcador; o e-mail diz o que foi anexo.
    expect(out.sentText).toContain(`Boleto (PDF): ${PORTAL_BOLETO_URL_MASK}`);
    const comms = await list<Communication>(COLLECTIONS.communications, { where: [["entityId", "==", OPEN]] });
    expect(comms.map((c) => c.channel).sort()).toEqual(["email", "whatsapp"]);
    for (const c of comms) expect(c.body).not.toMatch(TOKEN_IN_TEXT);
    expect(comms.find((c) => c.channel === "email")?.body).toContain(`Boleto (PDF): ${PORTAL_BOLETO_URL_MASK}\nQualquer dúvida, é só responder esta mensagem.\n\nAnexo: ${FILE}`);
    expect(comms.find((c) => c.channel === "whatsapp")?.body).not.toContain("Anexo:");
    const events = await eventsOf(OPEN);
    expect(JSON.stringify(events)).not.toMatch(TOKEN_IN_TEXT);
    const sentMail = events.find((e) => e.type === "email.sent");
    expect(sentMail?.title).toBe("Boleto enviado por e-mail para Cliente Mensagem · PDF do boleto anexo");
    expect(sentMail?.payload).toMatchObject({ attachments: [FILE], portalLinkId: out.portalLinkId });
  });

  it("régua com {linkBoleto}: o link vai; PDF que não sai não segura o e-mail (vai sem anexo, o motivo só no log, sem o token)", async () => {
    const billing = (await getById<Billing>(COLLECTIONS.billing, OPEN))!;
    const client = (await getById<Client>(COLLECTIONS.clients, CLIENT_ID))!;
    const text = renderBillingTemplate("Olá, {contato}! A {parcela} vence em {vencimento}. {linhaDigitavel}{linkBoleto}Qualquer dúvida, é só responder.", { billing, client, contactName: client.tradeName });
    expect(text).toContain(`Linha digitável: ${ok.linha}\n{linkBoleto}Qualquer dúvida`);

    process.env.BRADESCO_AMBIENTE = "homologacao";
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const out = await sendBillingMessage(OPEN, { channel: "email", text }, SYSTEM_ACTOR, { id: `${RUN}_regua_7`, whenNotConnected: "nao_enviada", originLabel: "régua · 7 dias antes", templateKey: "regua" });
      expect(lastEmail().text).toMatch(LINK);
      expect(lastEmail().text).toContain(`Linha digitável: ${ok.linha}\nBoleto (PDF): https://interos.test/portal/`);
      expect(lastEmail().attachments).toBeUndefined();
      expect(out.results).toHaveLength(1);
      expect(out.results[0]).toMatchObject({ channel: "email", delivery: "enviada" });
      expect(out.results[0].attachment).toBeUndefined();
      expect((await getById<Communication>(COLLECTIONS.communications, `${RUN}_regua_7_email`))?.body).not.toContain("Anexo:");
      expect((await getById<PortalLink>(COLLECTIONS.portalLinks, out.portalLinkId!))?.label).toBe("Régua · 7 dias antes · Mensalidade 1");
      const logged = errors.mock.calls.map((c) => c.join(" ")).join("\n");
      expect(logged).toContain(`PDF do boleto não anexado ao e-mail (cobrança ${OPEN})`);
      expect(logged).toContain("Informe os dados do contrato de cobrança");
      expect(logged).not.toMatch(TOKEN_IN_TEXT);
    } finally {
      errors.mockRestore();
    }
  });

  it("modelo do WhatsApp com a variável linkBoleto: recebe o link do PDF; o registro do modelo mascara o link", async () => {
    process.env.WHATSAPP_ACCESS_TOKEN = "teste-sem-envio";
    process.env.WHATSAPP_PHONE_NUMBER_ID = "000000000000000";
    try {
      const model = { name: "cobranca_boleto", language: "pt_BR", body: "Olá, {{1}}! O boleto da {{2}}: {{3}}", variables: ["contato", "parcela", "linkBoleto"] };
      await sendBillingMessage(OPEN, { channel: "whatsapp", text: "Olá! {linkBoleto}" }, SYSTEM_ACTOR, { id: `${RUN}_regua_modelo`, whenNotConnected: "nao_enviada", originLabel: "régua · no vencimento", templateKey: "regua", whatsappTemplate: model });
      expect(providers.sendWhatsappTemplate).toHaveBeenCalledTimes(1);
      const [, sentModel] = providers.sendWhatsappTemplate.mock.calls[0];
      expect(sentModel.params[0]).toBe("Cliente");
      expect(sentModel.params[2]).toMatch(new RegExp(`^https://interos\\.test/portal/[A-Za-z0-9_-]{43}/boleto/${NOSSO}$`));
      expect((await getById<Communication>(COLLECTIONS.communications, `${RUN}_regua_modelo_whatsapp`))?.body).toBe(`Olá, Cliente! O boleto da mensalidade 1: ${PORTAL_BOLETO_URL_MASK}`);
    } finally {
      delete process.env.WHATSAPP_ACCESS_TOKEN;
      delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    }
  });

  it("sem a permissão do link do portal o {linkBoleto} sai e o e-mail ainda leva o PDF; lembrete e boleto a conferir: nem link nem anexo", async () => {
    const noLink = await sendBillingMessage(OPEN, { channel: "email", includeBoleto: true }, ADMIN, { portalLink: false });
    expect(lastEmail().text).toContain(`Linha digitável: ${ok.linha}\nQualquer dúvida`);
    expect(lastEmail().text).not.toMatch(/Boleto \(PDF\)|\{linkBoleto\}/);
    expect(lastEmail().attachments?.map((a) => a.filename)).toEqual([FILE]);
    expect(noLink.portalLinkId).toBeUndefined();

    const reminder = await sendBillingMessage(OPEN, { channel: "email" }, ADMIN);
    expect(lastEmail().text).toContain("Lembrete da Intercert");
    expect(lastEmail().attachments).toBeUndefined();
    expect(reminder.portalLinkId).toBeUndefined();

    const toReview = await sendBillingMessage(CHECK, { channel: "email", includeBoleto: true }, ADMIN);
    expect(lastEmail().text).not.toMatch(/Boleto \(PDF\)|\{linkBoleto\}/);
    expect(lastEmail().attachments).toBeUndefined();
    expect(toReview.portalLinkId).toBeUndefined();
  });
});
