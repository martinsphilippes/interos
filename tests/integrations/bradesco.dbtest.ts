/**
 * Bradesco, parte 1, no banco (npm run test:db; docs/integracao-bradesco.md):
 * - o certificado é gravado cifrado (a chave privada nunca aparece aberta no documento), com os dados públicos e a
 *   parte pública em PEM; o material volta igual só pelo servidor;
 * - a chave Pix é gravada normalizada; homologação e produção ficam em documentos separados;
 * - remover o certificado apaga só o certificado (a chave Pix fica); o resumo do painel reflete cada passo.
 *
 * Isolamento: os documentos `bradesco__homologacao`/`bradesco__producao` que existirem antes são guardados e voltam no
 * fim; BRADESCO_AMBIENTE é restaurada.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDocdb } from "@/server/docdb";
import { create, getById, remove } from "@/server/db";
import { COLLECTIONS } from "@/domain/types";
import type { BankIntegration } from "@/domain/banking";
import { makeCert, makePfx } from "./cert-fixtures";

const {
  bradescoCertificateMaterial,
  generateBradescoHomologCertificate,
  getBradescoAccessToken,
  getBradescoAdminSummary,
  removeBradescoCertificate,
  saveBradescoCertificate,
  saveBradescoPixKey,
  testBradescoConnection,
} = await import("@/server/integrations/bradesco/store");
const { BradescoError } = await import("@/server/integrations/bradesco/client");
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
