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

const { bradescoCertificateMaterial, getBradescoAdminSummary, removeBradescoCertificate, saveBradescoCertificate, saveBradescoPixKey } = await import("@/server/integrations/bradesco/store");

const ADMIN = { id: `bra${Date.now().toString(36)}_admin`, name: "Admin Teste" };
const IDS = ["bradesco__homologacao", "bradesco__producao"];
const previous = new Map<string, BankIntegration | null>();
const previousEnv = process.env.BRADESCO_AMBIENTE;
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
  if (previousEnv === undefined) delete process.env.BRADESCO_AMBIENTE;
  else process.env.BRADESCO_AMBIENTE = previousEnv;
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
});
