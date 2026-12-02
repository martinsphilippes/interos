/**
 * Bradesco, parte 1 (docs/integracao-bradesco.md): regras puras e leitura do certificado digital.
 * - ambiente e chave Pix no formato do DICT;
 * - situação do certificado pela validade, CNPJ do e-CNPJ e a lista do que falta;
 * - o leitor aceita .pfx moderno e antigo (RC2) e o par .crt/.key, e recusa senha errada, chave fraca, certificado
 *   vencido, chave que não corresponde e arquivo que não é certificado — com mensagens para quem envia.
 * Os certificados são gerados na hora (tests/integrations/cert-fixtures.ts): nenhuma chave fica no repositório.
 */
import { createPrivateKey, X509Certificate } from "node:crypto";
import { createSecureContext } from "node:tls";
import { describe, expect, it } from "vitest";
import { bradescoReadiness, certificateState, cnpjFromCommonName, normalizePixKey, parseBankEnvironment, type BankCertificateInfo } from "@/domain/banking";
import { MAX_CERTIFICATE_BYTES, mtlsOptions, readCertificate } from "@/server/integrations/bradesco/certificate";
import { makeCert, makeLegacyPfx, makePfx } from "./cert-fixtures";

const DAY = 86_400_000;
const NOW = new Date();

describe("ambiente", () => {
  it("aceita homologacao e producao com acento, espaços e maiúsculas; o resto é null", () => {
    expect(parseBankEnvironment("homologacao")).toBe("homologacao");
    expect(parseBankEnvironment(" Homologação ")).toBe("homologacao");
    expect(parseBankEnvironment("PRODUÇÃO")).toBe("producao");
    for (const v of ["", "sandbox", "prod", undefined, null]) expect(parseBankEnvironment(v)).toBeNull();
  });
});

describe("chave Pix (formato do DICT)", () => {
  it("CNPJ e CPF só com dígitos, com dígito verificador conferido", () => {
    expect(normalizePixKey("11.222.333/0001-81")).toEqual({ ok: true, value: "11222333000181", type: "cnpj" });
    expect(normalizePixKey("529.982.247-25")).toEqual({ ok: true, value: "52998224725", type: "cpf" });
    expect(normalizePixKey("11.222.333/0001-82")).toMatchObject({ ok: false, error: "CNPJ inválido" });
  });

  it("telefone precisa de +55; sem ele, 11 dígitos são lidos como CPF", () => {
    expect(normalizePixKey("+55 (11) 98765-4321")).toEqual({ ok: true, value: "+5511987654321", type: "telefone" });
    expect(normalizePixKey("+1 555 123 4567")).toMatchObject({ ok: false });
    const semMais = normalizePixKey("11987654321");
    expect(semMais.ok).toBe(false);
    expect(!semMais.ok && semMais.error).toContain("+55");
  });

  it("e-mail e chave aleatória em minúsculas; texto qualquer é recusado", () => {
    expect(normalizePixKey(" Financeiro@Intercert.com.br ")).toEqual({ ok: true, value: "financeiro@intercert.com.br", type: "email" });
    expect(normalizePixKey("123E4567-E89B-12D3-A456-426614174000")).toEqual({ ok: true, value: "123e4567-e89b-12d3-a456-426614174000", type: "aleatoria" });
    expect(normalizePixKey("")).toMatchObject({ ok: false, error: "Informe a chave Pix" });
    expect(normalizePixKey("chave qualquer")).toMatchObject({ ok: false });
    expect(normalizePixKey(`${"a".repeat(70)}@exemplo.com`)).toMatchObject({ ok: false });
  });
});

describe("certificado: regras puras", () => {
  const span = (fromDays: number, toDays: number) => ({ validFrom: new Date(NOW.getTime() + fromDays * DAY).toISOString(), validTo: new Date(NOW.getTime() + toDays * DAY).toISOString() });

  it("situação pela validade (aviso a partir de 30 dias do vencimento)", () => {
    expect(certificateState(span(-10, 200), NOW)).toMatchObject({ state: "valido" });
    expect(certificateState(span(-10, 20), NOW)).toMatchObject({ state: "vence_em_breve" });
    expect(certificateState(span(-400, -1), NOW)).toMatchObject({ state: "vencido" });
    expect(certificateState(span(2, 300), NOW)).toMatchObject({ state: "ainda_nao_vale" });
  });

  it("CNPJ do e-CNPJ vem do fim do nome comum (com verificador conferido)", () => {
    expect(cnpjFromCommonName("INTERCERT LTDA:11222333000181")).toBe("11222333000181");
    expect(cnpjFromCommonName("INTERCERT LTDA:11222333000182")).toBeUndefined();
    expect(cnpjFromCommonName("api.intercert.com.br")).toBeUndefined();
  });
});

describe("o que falta para ligar o Bradesco", () => {
  const info = (over: Partial<BankCertificateInfo> = {}): BankCertificateInfo => ({
    subject: "INTERCERT LTDA:11222333000181",
    issuer: "AC TESTE",
    serialNumber: "01",
    fingerprint256: "AA:BB",
    validFrom: new Date(NOW.getTime() - DAY).toISOString(),
    validTo: new Date(NOW.getTime() + 300 * DAY).toISOString(),
    keyBits: 2048,
    selfSigned: false,
    icpBrasil: true,
    sourceFormat: "pfx",
    uploadedAt: NOW.toISOString(),
    uploadedById: "u1",
    uploadedByName: "Admin",
    ...over,
  });
  const base = { environmentSet: true, environment: "homologacao" as const, missingPix: [], missingCobranca: [], now: NOW };
  const byKey = (items: ReturnType<typeof bradescoReadiness>) => Object.fromEntries(items.map((i) => [i.key, i.status]));

  it("sem nada: ambiente, certificado e chave Pix pendentes; cadastro no banco e emissão aguardando", () => {
    expect(byKey(bradescoReadiness({ ...base, environmentSet: false, environment: null, missingPix: ["BRADESCO_PIX_CLIENT_ID"], missingCobranca: ["BRADESCO_COBRANCA_CLIENT_SECRET"] }))).toEqual({
      ambiente: "pendente",
      credenciais_pix: "pendente",
      credenciais_cobranca: "pendente",
      certificado: "pendente",
      cadastro_banco: "aguardando",
      chave_pix: "pendente",
      emissao: "aguardando",
    });
  });

  it("ambiente com valor desconhecido pede atenção (não some como 'falta')", () => {
    expect(byKey(bradescoReadiness({ ...base, environment: null }))["ambiente"]).toBe("atencao");
  });

  it("tudo configurado: só o cadastro no banco e a emissão aguardam", () => {
    const items = bradescoReadiness({ ...base, certificate: { info: info(), opens: true }, pixKey: { value: "11222333000181", type: "cnpj", updatedAt: "", updatedById: "", updatedByName: "" } });
    expect(byKey(items)).toMatchObject({ ambiente: "ok", credenciais_pix: "ok", credenciais_cobranca: "ok", certificado: "ok", chave_pix: "ok", cadastro_banco: "aguardando", emissao: "aguardando" });
  });

  it("certificado que não abre, vencendo, vencido ou não ICP-Brasil em produção pede atenção", () => {
    const status = (certificate: { info: BankCertificateInfo; opens: boolean }, environment: "homologacao" | "producao" = "homologacao") => byKey(bradescoReadiness({ ...base, environment, certificate }))["certificado"];
    expect(status({ info: info(), opens: false })).toBe("atencao");
    expect(status({ info: info({ validTo: new Date(NOW.getTime() + 10 * DAY).toISOString() }), opens: true })).toBe("atencao");
    expect(status({ info: info({ validTo: new Date(NOW.getTime() - DAY).toISOString() }), opens: true })).toBe("atencao");
    expect(status({ info: info({ icpBrasil: false, selfSigned: true }), opens: true }, "producao")).toBe("atencao");
    expect(status({ info: info({ icpBrasil: false, selfSigned: true }), opens: true }, "homologacao")).toBe("ok");
  });
});

describe("leitura do certificado", () => {
  const holder = makeCert({ cn: "EMPRESA TESTE LTDA:11222333000181", organization: "Empresa Teste" });

  it(".pfx moderno (3DES e AES) com a senha certa: material para o TLS e dados públicos", () => {
    for (const algorithm of ["3des", "aes256"] as const) {
      const r = readCertificate({ kind: "pfx", data: makePfx(holder.key, [holder.cert], "s3nha", algorithm), password: "s3nha" }, NOW);
      expect(r.info).toMatchObject({ subject: "EMPRESA TESTE LTDA:11222333000181", cnpj: "11222333000181", keyBits: 2048, selfSigned: true, icpBrasil: false, sourceFormat: "pfx" });
      expect(r.info.fingerprint256).toBe(new X509Certificate(holder.certPem).fingerprint256);
      expect(r.material.chain).toEqual([]);
      expect(new X509Certificate(r.material.cert).checkPrivateKey(createPrivateKey(r.material.key))).toBe(true);
      expect(() => createSecureContext(mtlsOptions(r.material))).not.toThrow();
    }
  });

  it("senha errada, arquivo que não é certificado e arquivo grande demais: recusa clara", () => {
    const data = makePfx(holder.key, [holder.cert], "s3nha");
    expect(() => readCertificate({ kind: "pfx", data, password: "errada" }, NOW)).toThrow("Senha do certificado incorreta");
    expect(() => readCertificate({ kind: "pfx", data: Buffer.from("não sou um certificado"), password: "x" }, NOW)).toThrow("Não foi possível ler o arquivo");
    expect(() => readCertificate({ kind: "pfx", data: Buffer.alloc(MAX_CERTIFICATE_BYTES + 1), password: "x" }, NOW)).toThrow("grande demais");
    expect(() => readCertificate({ kind: "pfx", data: Buffer.alloc(0), password: "x" }, NOW)).toThrow("vazio");
  });

  it(".pfx sem a chave privada é recusado", () => {
    expect(() => readCertificate({ kind: "pfx", data: makePfx(null, [holder.cert], "s3nha"), password: "s3nha" }, NOW)).toThrow("não tem a chave privada");
  });

  it("chave menor que 2048 bits, certificado vencido e certificado que ainda não vale são recusados", () => {
    const weak = makeCert({ cn: "FRACA", bits: 1024 });
    expect(() => readCertificate({ kind: "pfx", data: makePfx(weak.key, [weak.cert], "s"), password: "s" }, NOW)).toThrow("Chave de 1024 bits: o mínimo é 2048");
    const expired = makeCert({ cn: "VENCIDO", notBefore: new Date(NOW.getTime() - 400 * DAY), notAfter: new Date(NOW.getTime() - DAY) });
    expect(() => readCertificate({ kind: "pfx", data: makePfx(expired.key, [expired.cert], "s"), password: "s" }, NOW)).toThrow("Certificado vencido em");
    const future = makeCert({ cn: "FUTURO", notBefore: new Date(NOW.getTime() + 5 * DAY), notAfter: new Date(NOW.getTime() + 400 * DAY) });
    expect(() => readCertificate({ kind: "pfx", data: makePfx(future.key, [future.cert], "s"), password: "s" }, NOW)).toThrow("só vale a partir de");
  });

  it("cadeia de AC ICP-Brasil: escolhe o certificado da chave (mesmo fora de ordem) e guarda a cadeia", () => {
    const ac = makeCert({ cn: "AC TESTE v5", organization: "ICP-Brasil" });
    const leaf = makeCert({ cn: "INTERCERT LTDA:11222333000181", organization: "ICP-Brasil", issuer: ac });
    const r = readCertificate({ kind: "pfx", data: makePfx(leaf.key, [ac.cert, leaf.cert], "s"), password: "s" }, NOW);
    expect(r.info).toMatchObject({ subject: "INTERCERT LTDA:11222333000181", issuer: "AC TESTE v5", icpBrasil: true, selfSigned: false });
    expect(r.material.chain).toHaveLength(1);
    expect(new X509Certificate(r.material.chain[0]).subject).toContain("CN=AC TESTE v5");
  });

  it("par .crt (PEM ou DER) + .key, inclusive chave com senha; chave de outro certificado é recusada", () => {
    const pem = readCertificate({ kind: "pem", cert: Buffer.from(holder.certPem), key: Buffer.from(holder.keyPem) }, NOW);
    expect(pem.info).toMatchObject({ sourceFormat: "pem", cnpj: "11222333000181" });
    const der = new X509Certificate(holder.certPem).raw;
    expect(readCertificate({ kind: "pem", cert: der, key: Buffer.from(holder.keyPem) }, NOW).info.fingerprint256).toBe(pem.info.fingerprint256);

    const encrypted = createPrivateKey(holder.keyPem).export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: "chave123" }).toString();
    expect(readCertificate({ kind: "pem", cert: Buffer.from(holder.certPem), key: Buffer.from(encrypted), password: "chave123" }, NOW).info.subject).toBe(pem.info.subject);
    expect(() => readCertificate({ kind: "pem", cert: Buffer.from(holder.certPem), key: Buffer.from(encrypted), password: "errada" }, NOW)).toThrow("confira a senha da chave");

    const other = makeCert({ cn: "OUTRO" });
    expect(() => readCertificate({ kind: "pem", cert: Buffer.from(holder.certPem), key: Buffer.from(other.keyPem) }, NOW)).toThrow("A chave privada não corresponde ao certificado");
  });

  const legacy = makeLegacyPfx(holder, "legado1");
  it.skipIf(!legacy)(".pfx antigo (RC2-40), que o Node 22 recusa, é lido pelo node-forge", () => {
    const r = readCertificate({ kind: "pfx", data: legacy!, password: "legado1" }, NOW);
    expect(r.info.fingerprint256).toBe(new X509Certificate(holder.certPem).fingerprint256);
    expect(() => readCertificate({ kind: "pfx", data: legacy!, password: "errada" }, NOW)).toThrow("Senha do certificado incorreta");
  });
});
