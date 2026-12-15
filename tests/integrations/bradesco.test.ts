/**
 * Bradesco, parte 1 (docs/integracao-bradesco.md): regras puras e leitura do certificado digital.
 * - ambiente e chave Pix no formato do DICT;
 * - situação do certificado pela validade, CNPJ do e-CNPJ e a lista do que falta;
 * - o leitor aceita .pfx moderno e antigo (RC2) e o par .crt/.key, e recusa senha errada, chave fraca, certificado
 *   vencido, chave que não corresponde e arquivo que não é certificado — com mensagens para quem envia.
 * Os certificados são gerados na hora (tests/integrations/cert-fixtures.ts): nenhuma chave fica no repositório.
 */
import { createPrivateKey, X509Certificate } from "node:crypto";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import type { TLSSocket } from "node:tls";
import { createSecureContext } from "node:tls";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bradescoReadiness,
  certificateRuleIssues,
  certificateState,
  cnpjFromCommonName,
  companyCommonName,
  normalizePixKey,
  parseBankEnvironment,
  type BankCertificateInfo,
  type BankConnectionTest,
} from "@/domain/banking";
import type { BankCollectionSettings, BankIssueTest } from "@/domain/bradesco-cobranca";
import { certificateFromText, certificateSerialHex, generateSelfSignedCertificate, MAX_CERTIFICATE_BYTES, mtlsOptions, readCertificate } from "@/server/integrations/bradesco/certificate";
import { BRADESCO_BASE_URL, BRADESCO_TOKEN_PATH, BradescoError, explainNetworkError, explainTokenError, requestBradescoToken, tokenStillValid } from "@/server/integrations/bradesco/client";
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
    cnpj: "11222333000181",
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

  it("sem nada: ambiente, credenciais, certificado e contrato pendentes; cadastro no banco, chave Pix e emissão aguardando", () => {
    expect(byKey(bradescoReadiness({ ...base, environmentSet: false, environment: null, missingPix: ["BRADESCO_PIX_CLIENT_ID"], missingCobranca: ["BRADESCO_COBRANCA_CLIENT_SECRET"] }))).toEqual({
      ambiente: "pendente",
      credenciais_pix: "pendente",
      credenciais_cobranca: "pendente",
      certificado: "pendente",
      cadastro_banco: "aguardando",
      dados_cobranca: "pendente",
      chave_pix: "aguardando",
      emissao: "aguardando",
    });
  });

  it("ambiente com valor desconhecido pede atenção (não some como 'falta')", () => {
    expect(byKey(bradescoReadiness({ ...base, environment: null }))["ambiente"]).toBe("atencao");
  });

  it("tudo configurado: só o cadastro no banco e a emissão aguardam", () => {
    const items = bradescoReadiness({ ...base, certificate: { info: info(), opens: true }, pixKey: { value: "11222333000181", type: "cnpj", updatedAt: "", updatedById: "", updatedByName: "" } });
    expect(byKey(items)).toMatchObject({ ambiente: "ok", credenciais_pix: "ok", credenciais_cobranca: "ok", certificado: "ok", dados_cobranca: "ok", chave_pix: "ok", cadastro_banco: "aguardando", emissao: "aguardando" });
  });

  it("contrato de cobrança: em homologação valem os dados de teste do banco; em produção é preciso informar", () => {
    const item = (environment: "homologacao" | "producao", collection?: BankCollectionSettings) => bradescoReadiness({ ...base, environment, ...(collection ? { collection } : {}) }).find((i) => i.key === "dados_cobranca")!;
    expect(item("homologacao")).toMatchObject({ status: "ok", detail: expect.stringContaining("dados de teste") });
    expect(item("producao").status).toBe("pendente");
    const contract: BankCollectionSettings = { beneficiaryDocument: "33416079000195", agency: "0386", account: "0041000", wallet: 9, species: 4, finePct: 2, interestMonthPct: 1, chargesFromDays: 1, writeOffDays: 0, updatedAt: "", updatedById: "", updatedByName: "" };
    // Dados salvos antes da 2b-2d, sem a razão social e o endereço do beneficiário (saem no PDF do boleto): atenção.
    expect(item("producao", contract)).toMatchObject({ status: "atencao", detail: expect.stringContaining("Falta a razão social e o endereço do beneficiário") });
    const complete = { ...contract, beneficiaryName: "Empresa Teste Ltda", beneficiaryAddress: "Rua Exemplo, 100, Centro, Juazeiro do Norte/CE, CEP 63010-000" };
    expect(item("producao", complete)).toMatchObject({ status: "ok", detail: "Empresa Teste Ltda · agência 0386 · conta 0041000 · carteira 09." });
  });

  it("emissão: boleto de teste registrado mostra o nosso número; recusado pede atenção com o motivo do banco", () => {
    const issue = (lastIssueTest: BankIssueTest) => bradescoReadiness({ ...base, lastIssueTest }).find((i) => i.key === "emissao")!;
    const at = { at: NOW.toISOString(), byId: "u1", byName: "Admin", dueDate: "2026-12-10", amountCents: 100 };
    const reg = { nossoNumero: "46576895814", linhaDigitavel: "23793.86101 94657.689587 14004.100005 1 99270000005000", codigoBarras: "" };
    expect(issue({ ...at, ok: true, registration: { ...reg, pixCopiaECola: "000201" } })).toMatchObject({ status: "aguardando", detail: expect.stringContaining("nosso número 46576895814, com QR Code") });
    expect(issue({ ...at, ok: true, registration: reg }).detail).toContain("sem QR Code");
    expect(issue({ ...at, ok: false, message: "O Bradesco recusou (400): CBTT0114" })).toMatchObject({ status: "atencao", detail: expect.stringContaining("CBTT0114") });
  });

  it("certificado que não abre, vencendo, vencido ou não ICP-Brasil em produção pede atenção", () => {
    const status = (certificate: { info: BankCertificateInfo; opens: boolean }, environment: "homologacao" | "producao" = "homologacao") => byKey(bradescoReadiness({ ...base, environment, certificate }))["certificado"];
    expect(status({ info: info(), opens: false })).toBe("atencao");
    expect(status({ info: info({ validTo: new Date(NOW.getTime() + 10 * DAY).toISOString() }), opens: true })).toBe("atencao");
    expect(status({ info: info({ validTo: new Date(NOW.getTime() - DAY).toISOString() }), opens: true })).toBe("atencao");
    expect(status({ info: info({ icpBrasil: false, selfSigned: true }), opens: true }, "producao")).toBe("atencao");
    expect(status({ info: info({ icpBrasil: false, selfSigned: true }), opens: true }, "homologacao")).toBe("ok");
    expect(status({ info: info({ cnpj: undefined }), opens: true })).toBe("atencao");
  });

  it("o teste de conexão com o certificado atual fecha o passo do banco (ok ou atenção); com outro certificado, não vale", () => {
    const test = (ok: boolean, fingerprint256 = "AA:BB"): BankConnectionTest => ({ at: NOW.toISOString(), byId: "u1", byName: "Admin", fingerprint256, results: [{ api: "cobranca", ok, message: ok ? "ok" : "O Bradesco não reconheceu o certificado" }] });
    const cadastro = (lastTest: BankConnectionTest) => bradescoReadiness({ ...base, certificate: { info: info(), opens: true }, lastTest }).find((i) => i.key === "cadastro_banco")!;
    expect(cadastro(test(true)).status).toBe("ok");
    expect(cadastro(test(false))).toMatchObject({ status: "atencao" });
    expect(cadastro(test(false)).detail).toContain("não reconheceu o certificado");
    expect(cadastro(test(true, "OUTRO")).status).toBe("aguardando");
  });
});

describe("regras do Bradesco para o certificado (manual mTLS v1.0.0)", () => {
  const span = (days: number) => ({ validFrom: NOW.toISOString(), validTo: new Date(NOW.getTime() + days * DAY).toISOString() });
  it("validade de 2 meses a 3 anos, razão social + CNPJ no nome; autoassinado só em homologação", () => {
    expect(certificateRuleIssues({ ...span(365), cnpj: "11222333000181", selfSigned: true }, "homologacao")).toEqual([]);
    expect(certificateRuleIssues({ ...span(30), cnpj: "11222333000181", selfSigned: false }, "producao")).toHaveLength(1);
    expect(certificateRuleIssues({ ...span(4 * 365), cnpj: "11222333000181", selfSigned: false }, "producao")[0]).toContain("entre 2 meses e 3 anos");
    expect(certificateRuleIssues({ ...span(365), selfSigned: false }, "producao")[0]).toContain("razão social e o CNPJ");
    expect(certificateRuleIssues({ ...span(365), cnpj: "11222333000181", selfSigned: true }, "producao")[0]).toContain("autoridade certificadora");
  });

  it("nome comum no padrão RAZÃO SOCIAL:CNPJ, maiúsculo, sem acento e com no máximo 64 caracteres", () => {
    expect(companyCommonName(" Intercert  Tecnologia Ltda ", "11.222.333/0001-81")).toBe("INTERCERT TECNOLOGIA LTDA:11222333000181");
    expect(companyCommonName("Intercert Comércio e Serviços Tecnológicos Ltda", "24.261.709/0001-09")).toBe("INTERCERT COMERCIO E SERVICOS TECNOLOGICOS LTDA:24261709000109");
    const long = companyCommonName("Uma Razão Social Muito Comprida De Empresa Brasileira Com Muitos Nomes Ltda", "11222333000181");
    expect(long.length).toBeLessThanOrEqual(64);
    expect(cnpjFromCommonName(long)).toBe("11222333000181");
  });

  it("nome do certificado gerado em UTF8String e só com ASCII (nada de PrintableString com acento)", () => {
    const g = generateSelfSignedCertificate({ commonName: companyCommonName("Intercert Comércio e Serviços Tecnológicos Ltda", "24261709000109"), organization: "Intercert Comércio & Serviços Ltda", months: 12, now: NOW });
    const x = new X509Certificate(g.cert);
    expect(x.subject).toBe("C=BR\nO=Intercert Comercio & Servicos Ltda\nCN=INTERCERT COMERCIO E SERVICOS TECNOLOGICOS LTDA:24261709000109");
    const der = x.raw;
    const at = der.indexOf(Buffer.from("INTERCERT COMERCIO"));
    expect(der[at - 2]).toBe(0x0c); // UTF8String
    expect([...der.subarray(at, at + 62)].every((b) => b < 0x80)).toBe(true);
  });

  it("número de série do certificado gerado: 16 bytes, positivo e sem zero à esquerda, inclusive quando o sorteio começa com 0x00", () => {
    // Antes, o 1º byte sorteado 0x00 (1 vez em 256) gerava um certificado que o OpenSSL recusava ("illegal padding").
    const worst = [Buffer.alloc(16, 0), Buffer.from("006d37e18842e332c2324bd92fd12399", "hex"), Buffer.from("80".padEnd(32, "0"), "hex"), Buffer.alloc(16, 0xff)];
    for (const bytes of worst) {
      const hex = certificateSerialHex(bytes);
      expect(hex).toMatch(/^[0-7][0-9a-f]{31}$/);
      expect(hex.startsWith("00")).toBe(false);
      const g = generateSelfSignedCertificate({ commonName: companyCommonName("Intercert Tecnologia Ltda", "11222333000181"), organization: "Intercert Tecnologia Ltda", months: 12, now: NOW, serialBytes: bytes });
      expect(new X509Certificate(g.cert).serialNumber.toLowerCase()).toBe(hex);
      expect(() => readCertificate({ kind: "pem", cert: Buffer.from(g.cert), key: Buffer.from(g.key) }, NOW, "gerado")).not.toThrow();
    }
    expect(() => certificateSerialHex(Buffer.alloc(15))).toThrow();
  });

  it("certificado de homologação gerado pelo INTEROS: autoassinado, uso de cliente TLS, CN com CNPJ, aceito pelo leitor", () => {
    const g = generateSelfSignedCertificate({ commonName: companyCommonName("Intercert Tecnologia Ltda", "11222333000181"), organization: "Intercert Tecnologia Ltda", months: 12, now: NOW });
    const r = readCertificate({ kind: "pem", cert: Buffer.from(g.cert), key: Buffer.from(g.key) }, NOW, "gerado");
    expect(r.info).toMatchObject({ subject: "INTERCERT TECNOLOGIA LTDA:11222333000181", cnpj: "11222333000181", selfSigned: true, keyBits: 2048, sourceFormat: "gerado" });
    expect(new X509Certificate(g.cert).keyUsage).toContain("1.3.6.1.5.5.7.3.2");
    expect(certificateRuleIssues(r.info, "homologacao")).toEqual([]);
    expect(certificateRuleIssues(r.info, "producao")).toHaveLength(1);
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

  it("só a parte pública (.cer em DER ou PEM) enviada como certificado: explica que falta a chave", () => {
    const der = new X509Certificate(holder.certPem).raw;
    expect(() => readCertificate({ kind: "pfx", data: der, password: "x" }, NOW)).toThrow("só a parte pública");
    expect(() => readCertificate({ kind: "pfx", data: Buffer.from(holder.certPem), password: "x" }, NOW)).toThrow("só a parte pública");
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

  it("certificado colado como texto: .pfx em base64 (puro ou com as linhas do certutil) e PEM com a chave", () => {
    const pfx = makePfx(holder.key, [holder.cert], "s3nha");
    const b64 = pfx.toString("base64");
    const fingerprint = new X509Certificate(holder.certPem).fingerprint256;
    for (const text of [b64, `  ${b64.match(/.{1,64}/g)!.join("\r\n")}  `, `-----BEGIN CERTIFICATE-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----\n`]) {
      const upload = certificateFromText(text, "s3nha");
      expect(upload.kind).toBe("pfx");
      expect(readCertificate(upload, NOW).info.fingerprint256).toBe(fingerprint);
    }
    const pem = certificateFromText(`${holder.certPem}\n${holder.keyPem}`, "");
    expect(pem.kind).toBe("pem");
    expect(readCertificate(pem, NOW).info.fingerprint256).toBe(fingerprint);
  });

  it("texto colado errado: só a parte pública, incompleto, sem senha ou que não é certificado", () => {
    expect(() => certificateFromText(holder.certPem, "x")).toThrow("só a parte pública");
    expect(() => certificateFromText(makePfx(holder.key, [holder.cert], "s").toString("base64"), "")).toThrow("Informe a senha");
    expect(() => certificateFromText("isto não é um certificado!", "x")).toThrow("não é um certificado");
    expect(() => certificateFromText("QUJD", "x")).toThrow("incompleto");
    expect(() => certificateFromText("   ", "x")).toThrow("Cole o certificado");
  });

  const legacy = makeLegacyPfx(holder, "legado1");
  it.skipIf(!legacy)(".pfx antigo (RC2-40), que o Node 22 recusa, é lido pelo node-forge", () => {
    const r = readCertificate({ kind: "pfx", data: legacy!, password: "legado1" }, NOW);
    expect(r.info.fingerprint256).toBe(new X509Certificate(holder.certPem).fingerprint256);
    expect(() => readCertificate({ kind: "pfx", data: legacy!, password: "errada" }, NOW)).toThrow("Senha do certificado incorreta");
  });
});

describe("token do Bradesco (mTLS)", () => {
  it("endereços oficiais do manual (homologação e produção)", () => {
    expect(new URL(BRADESCO_TOKEN_PATH, BRADESCO_BASE_URL.homologacao).toString()).toBe("https://openapisandbox.prebanco.com.br/auth/server-mtls/v2/token");
    expect(new URL(BRADESCO_TOKEN_PATH, BRADESCO_BASE_URL.producao).toString()).toBe("https://openapi.bradesco.com.br/auth/server-mtls/v2/token");
  });

  it("erros documentados viram mensagens para quem opera", () => {
    expect(explainTokenError(401, '{"message":"SSL with client authentication is required"}')).toMatchObject({ code: "certificado", status: 401 });
    expect(explainTokenError(401, "The given client credentials were not valid")).toMatchObject({ code: "credenciais" });
    expect(explainTokenError(503, "  indisponível  ").message).toBe("O Bradesco respondeu 503: indisponível");
    expect(explainNetworkError(Object.assign(new Error("x"), { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" })).code).toBe("tls_servidor");
    expect(explainNetworkError(Object.assign(new Error("x"), { code: "ETIMEDOUT" })).code).toBe("rede");
  });

  it("token em cache vale só para o mesmo certificado e longe do vencimento", () => {
    const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();
    expect(tokenStillValid({ expiresAt: at(30), fingerprint256: "A" }, "A", NOW)).toBe(true);
    expect(tokenStillValid({ expiresAt: at(30), fingerprint256: "A" }, "B", NOW)).toBe(false);
    expect(tokenStillValid({ expiresAt: at(1), fingerprint256: "A" }, "A", NOW)).toBe(false);
    expect(tokenStillValid(undefined, "A", NOW)).toBe(false);
  });

  describe("contra um servidor local que se comporta como o do manual", () => {
    const ca = makeCert({ cn: "AC DE TESTE", ca: true });
    const server = makeCert({ cn: "localhost", issuer: ca, ca: false, altNames: { dns: ["localhost"], ips: ["127.0.0.1"] } });
    const client = makeCert({ cn: "EMPRESA TESTE LTDA:11222333000181" });
    const other = makeCert({ cn: "OUTRA EMPRESA LTDA:11222333000181" });
    const material = readCertificate({ kind: "pem", cert: Buffer.from(client.certPem), key: Buffer.from(client.keyPem) }, NOW).material;
    const otherMaterial = readCertificate({ kind: "pem", cert: Buffer.from(other.certPem), key: Buffer.from(other.keyPem) }, NOW).material;
    const expected = new X509Certificate(client.certPem).fingerprint256;
    let srv: Server;
    let baseUrl = "";
    const seen: { contentType?: string; form?: Record<string, string> } = {};

    beforeAll(async () => {
      srv = createServer({ key: server.keyPem, cert: server.certPem, requestCert: true, rejectUnauthorized: false }, (req, res) => {
        let body = "";
        req.on("data", (c: Buffer) => (body += c.toString()));
        req.on("end", () => {
          seen.contentType = req.headers["content-type"];
          seen.form = Object.fromEntries(new URLSearchParams(body));
          const peer = (req.socket as TLSSocket).getPeerCertificate();
          if (req.url !== BRADESCO_TOKEN_PATH || req.method !== "POST") return void res.writeHead(404).end();
          if (!peer?.fingerprint256 || peer.fingerprint256 !== expected) return void res.writeHead(401, { "content-type": "application/json" }).end('{"message":"SSL with client authentication is required"}');
          if (seen.form.client_id !== "id-teste" || seen.form.client_secret !== "segredo-teste") return void res.writeHead(401).end("The given client credentials were not valid");
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: "eyJ.token.teste", token_type: "Bearer", expires_in: 3600 }));
        });
      });
      await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
      baseUrl = `https://localhost:${(srv.address() as AddressInfo).port}`;
    });
    afterAll(() => new Promise<void>((resolve) => srv.close(() => resolve())));

    const call = (over: Partial<Parameters<typeof requestBradescoToken>[0]> = {}) =>
      requestBradescoToken({ environment: "homologacao", material, clientId: "id-teste", clientSecret: "segredo-teste", baseUrl, ca: ca.certPem, timeoutMs: 5000, ...over });

    it("com o certificado certo: envia o formulário do manual e recebe o token", async () => {
      await expect(call()).resolves.toEqual({ accessToken: "eyJ.token.teste", expiresIn: 3600 });
      expect(seen.contentType).toBe("application/x-www-form-urlencoded");
      expect(seen.form).toEqual({ grant_type: "client_credentials", client_id: "id-teste", client_secret: "segredo-teste" });
    });

    it("certificado diferente do da credencial e Client Secret errado: mensagens do manual", async () => {
      await expect(call({ material: otherMaterial })).rejects.toMatchObject({ code: "certificado" });
      await expect(call({ clientSecret: "errado" })).rejects.toMatchObject({ code: "credenciais" });
      await expect(call({ clientId: "" })).rejects.toBeInstanceOf(BradescoError);
    });

    it("servidor que não se prova (AC desconhecida): recusa antes de enviar as credenciais", async () => {
      seen.form = undefined;
      await expect(call({ ca: undefined })).rejects.toMatchObject({ code: "tls_servidor" });
      expect(seen.form).toBeUndefined();
    });
  });
});
