/**
 * Bradesco, parte 2b-1 (docs/integracao-bradesco.md): API Cobrança com QR Code — regras puras e o cliente HTTP.
 * - montagem do registro conforme o manual v1.0.6, com as mesmas chaves do cenário de sucesso da Collection oficial;
 * - o exemplo do sandbox (boleto de teste) é o texto exato do cenário de sucesso da Collection;
 * - leitura da resposta de exemplo do manual (linha digitável, código de barras, TXID, QR Code e status);
 * - código de barras pela linha digitável (DV geral módulo 11) e conferência do Pix copia e cola (CRC16);
 * - mensagens de erro do banco nos formatos do manual;
 * - o cliente fala com um servidor local com mTLS: formato do Authorization (token puro como na Collection, ou
 *   "Bearer"), token novo depois de recusa de acesso (401 ou 403 sem motivo de negócio), recusa com a mensagem do
 *   banco e o diagnóstico da recusa (tentativas, cabeçalhos sem cookies e começo do corpo, nunca o token; o eco do
 *   pedido só é marcado, sem guardar o corpo).
 * - parte 2b-2b: consulta, lista de pagos (página a página) e baixa nos caminhos do manual; a baixa sem resposta
 *   conclusiva vira dúvida (quem chama confere pela consulta), e o exemplo do sandbox chega ao banco sem reformatar.
 */
import { createHash, X509Certificate } from "node:crypto";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import type { TLSSocket } from "node:tls";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  bankText,
  barcodeCheckDigit,
  boletoDueFactor,
  boletoRegistrationIssues,
  bradescoDate,
  bradescoErrorMessage,
  buildBoletoPayload,
  callDiagnostic,
  COBRANCA_PATHS,
  isEchoOf,
  linhaDigitavelToBarcode,
  negociacao11,
  negociacao18,
  parseBoletoRegistration,
  pct5,
  pixCrc16,
  pixEmvValid,
  SANDBOX_SUCCESS_EXAMPLE,
  splitBeneficiaryDocument,
  type BoletoRequest,
} from "@/domain/bradesco-cobranca";
import { readCertificate } from "@/server/integrations/bradesco/certificate";
import { BradescoError, BradescoUncertainError } from "@/server/integrations/bradesco/client";
import { SANDBOX_TITLE_EXAMPLES } from "@/domain/bradesco-titulos";
import {
  cobrancaRequest,
  consultTitle,
  listPaidTitles,
  listPaidTitlesPage,
  registerBoleto,
  registerBoletoPayload,
  resetAuthSchemeForTests,
  writeOffTitle,
  type CobrancaDeps,
} from "@/server/integrations/bradesco/cobranca";
import { makeCert } from "./cert-fixtures";

/** Resposta de exemplo do registro no manual v1.0.6 (campos usados pelo INTEROS; quebras de linha do PDF removidas). */
const MANUAL_EMV =
  "00020101021226930014BR.GOV.BCB.PIX2571qrpix-h.bradesco.com.br/qr/v2/cobv/4de4b076-c2c9-42f9-9a81-a86ae66541a2520400005303986540550.005802BR5924EMPRESA PGIT NET EMPRESA6006OSASCO62070503***63049C6A";
const MANUAL_RESPONSE = {
  statusHttp: 200,
  cidtfdProdCobr: 9,
  ctitloCobrCdent: 46576895814,
  codStatus10: 1,
  status10: "A VENCER/VENCIDO",
  dataVencto10: "11.12.2024",
  valMoeda10: 5000,
  codBarras10: "<NWnnwnNnWwwNnNwnWnwNnnNWwnnWWnnnWWnNnWwnnnWWnNNwwnwNNwnwnNNwn>",
  linhaDig10: "23793.86101 94657.689587 14004.100005 1 99270000005000",
  cindcdCobrMisto: "S",
  ialiasAdsaoCta: "9fb698d6-b191-4cec-99a5-ae7b86818039",
  iconcPgtoSpi: "20240902237093861004100046576895814",
  ilinkGeracQrcd: "qrpix-h.bradesco.com.br/qr/v2/cobv/4de4b076-c2c9-42f9-9a81-a86ae66541a2",
  wqrcdPdraoMercd: MANUAL_EMV,
  validadeAposVencimento: 0,
  sfase: 1,
};

/** Dados de teste do Bradesco (cenário "Gerar Boleto de Cobrança - Sucesso" da Collection), para a montagem. */
const SANDBOX_DATA = {
  beneficiary: { root: 68542653, branch: 1018, check: 38 },
  negociacao18: "111111111111111111",
  wallet: 9,
  payer: { name: "TESTE EMPRESA PGIT", document: "38453450803", street: "TESTE", number: "1", complement: "", district: "TESTE", city: "TESTE", uf: "SP", cep: "06332130" },
};

const SANDBOX_REQUEST: BoletoRequest = {
  beneficiary: { ...SANDBOX_DATA.beneficiary },
  negociacao18: SANDBOX_DATA.negociacao18,
  wallet: SANDBOX_DATA.wallet,
  species: 2,
  nossoNumero: 0,
  seuNumero: "INTEROS-TESTE",
  issueDate: "2026-12-03",
  dueDate: "2026-12-10",
  amountCents: 100,
  finePct: 0,
  interestMonthPct: 0,
  chargesFromDays: 1,
  writeOffDays: 0,
  payer: { ...SANDBOX_DATA.payer },
};

/** Chaves do corpo do cenário "Gerar Boleto de Cobrança - Sucesso" da Collection oficial (na ordem da Collection). */
const COLLECTION_KEYS =
  "ctitloCobrCdent registrarTitulo nroCpfCnpjBenef codUsuario filCpfCnpjBenef tipoAcesso digCpfCnpjBenef cpssoaJuridContr ctpoContrNegoc cidtfdProdCobr nseqContrNegoc cnegocCobr filler eNseqContrNegoc tipoRegistro codigoBanco cprodtServcOper demisTitloCobr ctitloCliCdent dvctoTitloCobr cidtfdTpoVcto vnmnalTitloCobr cindcdEconmMoeda cespceTitloCobr qmoedaNegocTitlo ctpoProteTitlo cindcdAceitSacdo ctpoPrzProte ctpoPrzDecurs ctpoProteDecurs cctrlPartcTitlo cindcdPgtoParcial cformaEmisPplta qtdePgtoParcial qtdDecurPrz codNegativacao diasNegativacao ptxJuroVcto filler1 vdiaJuroMora pmultaAplicVcto qdiaInicJuro vmultaAtrsoPgto pdescBonifPgto01 qdiaInicMulta vdescBonifPgto01 pdescBonifPgto02 dlimDescBonif1 vdescBonifPgto02 pdescBonifPgto03 dlimDescBonif2 vdescBonifPgto03 ctpoPrzCobr dlimDescBonif3 pdescBonifPgto dlimBonifPgto vdescBonifPgto vabtmtTitloCobr filler2 viofPgtoTitlo isacdoTitloCobr enroLogdrSacdo elogdrSacdoTitlo ecomplLogdrSacdo ccepSacdoTitlo ebairoLogdrSacdo ccomplCepSacdo imunSacdoTitlo indCpfCnpjSacdo csglUfSacdo renderEletrSacdo cdddFoneSacdo nroCpfCnpjSacdo bancoDeb cfoneSacdoTitlo agenciaDebDv agenciaDeb bancoCentProt contaDeb isacdrAvalsTitlo agenciaDvCentPr enroLogdrSacdr elogdrSacdrAvals ecomplLogdrSacdr ccomplCepSacdr ebairoLogdrSacdr csglUfSacdr ccepSacdrTitlo imunSacdrAvals indCpfCnpjSacdr renderEletrSacdr nroCpfCnpjSacdr cdddFoneSacdr filler3 cfoneSacdrTitlo iconcPgtoSpi fase cindcdCobrMisto ialiasAdsaoCta ilinkGeracQrcd caliasAdsaoCta wqrcdPdraoMercd validadeAposVencimento filler4 idLoc".split(
    " ",
  );

describe("Cobrança com QR Code: montagem do registro", () => {
  it("beneficiário: raiz, filial e controle do CNPJ (ou CPF, sem filial); documento inválido é recusado", () => {
    expect(splitBeneficiaryDocument("33.416.079/0001-95")).toEqual({ root: 33416079, branch: 1, check: 95 });
    expect(splitBeneficiaryDocument("68542653101838")).toEqual(SANDBOX_DATA.beneficiary);
    expect(splitBeneficiaryDocument("529.982.247-25")).toEqual({ root: 529982247, branch: 0, check: 25 });
    expect(splitBeneficiaryDocument("33.416.079/0001-96")).toBeNull();
    expect(splitBeneficiaryDocument("")).toBeNull();
  });

  it("negociação: agência + 7 zeros + conta (18), como no exemplo do manual; e agência + conta (11)", () => {
    expect(negociacao18("3861", "41000")).toBe("386100000000041000");
    expect(negociacao18("386", "0041000")).toBe("038600000000041000");
    expect(negociacao11("3861", "41000")).toBe("38610041000");
  });

  it("datas dd.mm.aaaa, percentual com 5 casas e texto do banco (maiúsculas, sem acento, no tamanho do campo)", () => {
    expect(bradescoDate("2026-12-10")).toBe("10.12.2026");
    expect(bradescoDate("2026-01-05T12:00:00.000Z")).toBe("05.01.2026");
    expect(pct5(2)).toBe("2.00000");
    expect(pct5(1.5)).toBe("1.50000");
    expect(pct5(0.033)).toBe("0.03300");
    expect(bankText("  José da Conceição   Ltda. ", 18)).toBe("JOSE DA CONCEICAO ");
    expect(bankText("Avenida São João, 1º andar", 40)).toBe("AVENIDA SAO JOAO, 1 ANDAR");
    expect(bankText(undefined, 10)).toBe("");
  });

  it("tem exatamente os campos do cenário de sucesso da Collection, com os valores fixos do manual", () => {
    const body = buildBoletoPayload(SANDBOX_REQUEST);
    expect(Object.keys(body).sort()).toEqual([...COLLECTION_KEYS].sort());
    expect(body).toMatchObject({
      ctitloCobrCdent: 0,
      registrarTitulo: 1,
      nroCpfCnpjBenef: 68542653,
      filCpfCnpjBenef: 1018,
      digCpfCnpjBenef: 38,
      codUsuario: "APISERVIC",
      tipoAcesso: 2,
      cidtfdProdCobr: 9,
      // 18 dígitos não cabem no número do JavaScript: vai como texto, como no exemplo de entrada do manual.
      cnegocCobr: "111111111111111111",
      codigoBanco: 237,
      tipoRegistro: 1,
      demisTitloCobr: "03.12.2026",
      dvctoTitloCobr: "10.12.2026",
      ctitloCliCdent: "INTEROS-TESTE",
      vnmnalTitloCobr: 100,
      cindcdEconmMoeda: 6,
      cespceTitloCobr: 2,
      cindcdAceitSacdo: "N",
      cindcdPgtoParcial: "N",
      cformaEmisPplta: "02",
      qtdDecurPrz: "0",
      ptxJuroVcto: 0,
      qdiaInicJuro: 0,
      pmultaAplicVcto: 0,
      qdiaInicMulta: 0,
      isacdoTitloCobr: "TESTE EMPRESA PGIT",
      ccepSacdoTitlo: 6332,
      ccomplCepSacdo: 130,
      csglUfSacdo: "SP",
      indCpfCnpjSacdo: 1,
      nroCpfCnpjSacdo: 38453450803,
      fase: "1",
      cindcdCobrMisto: "S",
      ialiasAdsaoCta: "",
      wqrcdPdraoMercd: "",
    });
    // Os campos de contrato que o manual pede "fixo = 0".
    for (const k of ["cpssoaJuridContr", "ctpoContrNegoc", "nseqContrNegoc", "eNseqContrNegoc", "cprodtServcOper"]) expect(body[k]).toBe(0);
  });

  it("multa e juros em percentual (nunca valor e percentual juntos), a partir de no mínimo 1 dia; baixa pelo decurso; pagador CNPJ", () => {
    const body = buildBoletoPayload({
      ...SANDBOX_REQUEST,
      finePct: 2,
      interestMonthPct: 1,
      chargesFromDays: 0,
      writeOffDays: 30,
      payer: { name: "Ação & Cia Comércio de Equipamentos Eletrônicos e Serviços Técnicos Especializados Ltda", document: "11.222.333/0001-81", street: "Rua Doutor Antônio Bento", number: "1.234", complement: "Sala 12 bloco B andar 3", district: "Centro", city: "São Paulo", uf: "sp", cep: "01310-100", email: "financeiro@exemplo.com.br" },
    });
    expect(body).toMatchObject({ pmultaAplicVcto: "2.00000", vmultaAtrsoPgto: 0, qdiaInicMulta: 1, ptxJuroVcto: "1.00000", vdiaJuroMora: 0, qdiaInicJuro: 1, qtdDecurPrz: "30" });
    expect(body).toMatchObject({ indCpfCnpjSacdo: 2, nroCpfCnpjSacdo: 11222333000181, ccepSacdoTitlo: 1310, ccomplCepSacdo: 100, csglUfSacdo: "SP", imunSacdoTitlo: "SAO PAULO", renderEletrSacdo: "financeiro@exemplo.com.br" });
    expect(String(body.isacdoTitloCobr)).toHaveLength(70);
    expect(String(body.ecomplLogdrSacdo)).toHaveLength(15);
    // Número do endereço: o campo do banco é numérico (só os dígitos).
    expect(body.enroLogdrSacdo).toBe("1234");
  });

  it("exemplo do sandbox: o texto exato do cenário de sucesso da Collection (CRLF), com a negociação como número sem perder dígitos", () => {
    const { body } = SANDBOX_SUCCESS_EXAMPLE;
    // SHA-256 do corpo do cenário «Gerar Boleto de Cobrança - Sucesso» na Collection oficial (2.881 bytes).
    expect(Buffer.byteLength(body)).toBe(2881);
    expect(createHash("sha256").update(body).digest("hex")).toBe("43bad7a357798085ffa51f42530a0d9e1b7cbb6a7e5384a211eba99af0b2e305");
    expect(body.startsWith('{\r\n    "ctitloCobrCdent": 0,\r\n')).toBe(true);
    expect(body).toContain('\r\n    "cnegocCobr": 111111111111111111,\r\n');
    const parsed = JSON.parse(body) as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual(COLLECTION_KEYS);
    // O que o painel mostra (datas e valor) é o que vai no corpo.
    expect(parsed).toMatchObject({
      demisTitloCobr: bradescoDate(SANDBOX_SUCCESS_EXAMPLE.issueDate),
      dvctoTitloCobr: bradescoDate(SANDBOX_SUCCESS_EXAMPLE.dueDate),
      vnmnalTitloCobr: SANDBOX_SUCCESS_EXAMPLE.amountCents,
      nroCpfCnpjBenef: SANDBOX_DATA.beneficiary.root,
      nroCpfCnpjSacdo: Number(SANDBOX_DATA.payer.document),
    });
  });
});

describe("Cobrança com QR Code: resposta do banco", () => {
  it("lê a resposta de exemplo do manual: nosso número, linha digitável, código de barras, TXID, QR Code e situação", () => {
    expect(parseBoletoRegistration(MANUAL_RESPONSE)).toEqual({
      nossoNumero: "46576895814",
      linhaDigitavel: "23793.86101 94657.689587 14004.100005 1 99270000005000",
      codigoBarras: "23791992700000050003861094657689581400410000",
      txid: "20240902237093861004100046576895814",
      pixCopiaECola: MANUAL_EMV,
      qrLocation: "qrpix-h.bradesco.com.br/qr/v2/cobv/4de4b076-c2c9-42f9-9a81-a86ae66541a2",
      pixKey: "9fb698d6-b191-4cec-99a5-ae7b86818039",
      status: "A VENCER/VENCIDO",
      statusCode: 1,
    });
  });

  it("boleto sem QR Code (sem chave Pix vinculada): registra assim mesmo, sem o copia e cola", () => {
    const r = parseBoletoRegistration({ ...MANUAL_RESPONSE, wqrcdPdraoMercd: "", ilinkGeracQrcd: "", iconcPgtoSpi: "", ialiasAdsaoCta: "" });
    expect(r.linhaDigitavel).toBe(MANUAL_RESPONSE.linhaDig10);
    expect(r.pixCopiaECola).toBeUndefined();
    expect(r.txid).toBeUndefined();
  });

  it("sem linha digitável, ou com statusHttp de erro, não é registro: lança com a mensagem do banco", () => {
    expect(() => parseBoletoRegistration({ statusHttp: 200 })).toThrow("O Bradesco respondeu sem a linha digitável (os dados do boleto não vieram na resposta)");
    expect(() => parseBoletoRegistration({ statusHttp: 409, mensagem: "Título já cadastrado" })).toThrow("O Bradesco recusou (409): Título já cadastrado");
    expect(() => parseBoletoRegistration("<html>erro</html>")).toThrow("sem a linha digitável");
  });

  it("mensagens de erro nos formatos do manual (lista de erros, mensagem e causa) e sem detalhe", () => {
    expect(bradescoErrorMessage({ listaErros: [{ codigoErro: "CBTT0123", descricaoErro: "NEGOCIACAO NAO AUTORIZADA" }, { codigoErro: "CBTT0456", mensagem: "DATA INVALIDA" }] }, 400)).toBe(
      "O Bradesco recusou (400): CBTT0123 - NEGOCIACAO NAO AUTORIZADA · CBTT0456 - DATA INVALIDA",
    );
    expect(bradescoErrorMessage({ status: 422, mensagem: "Dados inconsistentes", causa: "Campo cnegocCobr" }, 422)).toBe("O Bradesco recusou (422): Dados inconsistentes · Campo cnegocCobr");
    expect(bradescoErrorMessage({ mensagem: "Operação realizada com sucesso." }, 500)).toBe("O Bradesco respondeu 500 sem detalhar o motivo");
    expect(bradescoErrorMessage(null, 503)).toBe("O Bradesco respondeu 503 sem detalhar o motivo");
  });

  it("código de barras pela linha digitável: DV geral módulo 11 confere; linha de tamanho errado vira vazio", () => {
    const code = linhaDigitavelToBarcode("23793.86101 94657.689587 14004.100005 1 99270000005000");
    expect(code).toHaveLength(44);
    expect(code.slice(0, 3)).toBe("237");
    expect(String(barcodeCheckDigit(code.slice(0, 4) + code.slice(5)))).toBe(code[4]);
    expect(code.slice(5, 19)).toBe("99270000005000");
    expect(linhaDigitavelToBarcode("2379386101")).toBe("");
  });

  it("Pix copia e cola: CRC16 do padrão EMV (valor de referência e o exemplo do manual); um caractere a mais o invalida", () => {
    expect(pixCrc16("123456789")).toBe("29B1");
    expect(pixEmvValid(MANUAL_EMV)).toBe(true);
    expect(pixEmvValid(MANUAL_EMV.replace("EMPRESA PGIT", "EMPRESA  PGIT"))).toBe(false);
    expect(pixEmvValid(MANUAL_EMV.slice(0, -4) + "0000")).toBe(false);
    expect(pixEmvValid("texto qualquer")).toBe(false);
  });

  it("fator de vencimento: dias desde 07/10/1997 até 21/02/2025 (9999); de 22/02/2025 em diante recomeça em 1000", () => {
    expect(boletoDueFactor("2024-12-11")).toBe(9927);
    expect(boletoDueFactor("2025-02-20")).toBe(9998);
    expect(boletoDueFactor("2025-02-21")).toBe(9999);
    expect(boletoDueFactor("2025-02-22")).toBe(1000);
    expect(boletoDueFactor("2026-12-07")).toBe(1653);
  });

  it("conferência do boleto devolvido: o exemplo do manual confere; vencimento, valor e CRC diferentes aparecem", () => {
    const reg = parseBoletoRegistration(MANUAL_RESPONSE);
    expect(boletoRegistrationIssues(reg, { amountCents: 5000, dueDate: "2024-12-11" })).toEqual([]);
    const issues = boletoRegistrationIssues({ ...reg, pixCopiaECola: MANUAL_EMV.slice(0, -4) + "0000" }, { amountCents: 6000, dueDate: "2024-12-12" });
    expect(issues.map((i) => i.replace(/\s/g, " "))).toEqual([
      "O vencimento no código de barras é diferente do pedido",
      "O valor no código de barras (R$ 50,00) é diferente do pedido (R$ 60,00)",
      "O código de conferência (CRC) do Pix copia e cola não confere",
      "O valor do Pix copia e cola (R$ 50,00) é diferente do pedido (R$ 60,00)",
    ]);
    expect(boletoRegistrationIssues({ codigoBarras: "" }, { amountCents: 5000, dueDate: "2024-12-11" })).toEqual(["A linha digitável não tem os 47 dígitos esperados"]);
  });

  it("sandbox em 07/12/2026: devolve dados mascarados depois de calcular os dígitos (com o valor e o nome originais, tudo confere)", () => {
    const linha = "23793.86101 90097.002126 36004.100008 1 99980000000000";
    const emv =
      "00020101021226930014BR.GOV.BCB.PIX2571qrpix-h.bradesco.com.br/qr/v2/cobv/a7d53d47-3820-4090-bd1a-420e7dec89f0520400005303986540560.005802BR5924EMPRESA VIRTUALIZACAO6006OSASCO62070503***63044199";
    const reg = { codigoBarras: linhaDigitavelToBarcode(linha), pixCopiaECola: emv };
    expect(boletoRegistrationIssues(reg, { amountCents: 6000, dueDate: "2025-02-20" }).map((i) => i.replace(/\s/g, " "))).toEqual([
      "O dígito verificador do código de barras não confere",
      "O valor no código de barras (R$ 0,00) é diferente do pedido (R$ 60,00)",
      "O código de conferência (CRC) do Pix copia e cola não confere",
    ]);
    // O DV geral veio calculado com R$ 60,00 (o valor pedido), e o CRC, com o nome do exemplo do manual (24 letras,
    // o tamanho que o campo 59 declara; «EMPRESA VIRTUALIZACAO» tem 21).
    const withRequestedValue = reg.codigoBarras.slice(0, 9) + "0000006000" + reg.codigoBarras.slice(19);
    expect(boletoRegistrationIssues({ codigoBarras: withRequestedValue }, { amountCents: 6000, dueDate: "2025-02-20" })).toEqual([]);
    expect(pixEmvValid(emv.replace("5924EMPRESA VIRTUALIZACAO", "5924EMPRESA PGIT NET EMPRESA"))).toBe(true);
  });
});

describe("Cobrança com QR Code: cliente HTTP contra um servidor local com mTLS", () => {
  const ca = makeCert({ cn: "AC DE TESTE", ca: true });
  const server = makeCert({ cn: "localhost", issuer: ca, ca: false, altNames: { dns: ["localhost"], ips: ["127.0.0.1"] } });
  const client = makeCert({ cn: "EMPRESA TESTE LTDA:11222333000181" });
  const material = readCertificate({ kind: "pem", cert: Buffer.from(client.certPem), key: Buffer.from(client.keyPem) }, new Date()).material;
  const expected = new X509Certificate(client.certPem).fingerprint256;
  let srv: Server;
  let baseUrl = "";
  /** O que o servidor recebeu, em ordem. */
  let seen: { path?: string; auth?: string; contentType?: string; userAgent?: string; body: string }[] = [];
  /** Authorization aceito pelo servidor nesta rodada. */
  let accepts = "tok-1";
  /** Resposta do servidor quando o Authorization confere. */
  let reply: { status: number; body: unknown } = { status: 200, body: MANUAL_RESPONSE };
  /** Respostas em sequência (uma por pedido aceito); vazia, vale `reply`. */
  let replies: { status: number; body: unknown }[] = [];
  /** Como o portão de acesso recusa o Authorization que não confere (status, cabeçalhos e corpo; `echo` devolve o pedido). */
  let deny: { status: number; headers: Record<string, string>; body: string; echo?: boolean } = { status: 401, headers: { "content-type": "application/json" }, body: '{"message":"Invalid token"}' };
  /** Derruba a conexão depois de receber o pedido inteiro (sem responder). */
  let drop = false;

  beforeAll(async () => {
    srv = createServer({ key: server.keyPem, cert: server.certPem, requestCert: true, rejectUnauthorized: false }, (req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => {
        seen.push({ path: req.url, auth: req.headers.authorization, contentType: req.headers["content-type"], userAgent: req.headers["user-agent"], body });
        if (drop) return void req.socket.destroy();
        const peer = (req.socket as TLSSocket).getPeerCertificate();
        if (!peer?.fingerprint256 || peer.fingerprint256 !== expected) return void res.writeHead(401, { "content-type": "application/json" }).end('{"message":"SSL with client authentication is required"}');
        if (req.headers.authorization !== accepts) return void res.writeHead(deny.status, deny.headers).end(deny.echo ? body : deny.body);
        const r = replies.shift() ?? reply;
        res.writeHead(r.status, { "content-type": "application/json" }).end(typeof r.body === "string" ? r.body : JSON.stringify(r.body));
      });
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    baseUrl = `https://localhost:${(srv.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => srv.close(() => resolve())));
  beforeEach(() => {
    resetAuthSchemeForTests();
    drop = false;
    deny = { status: 401, headers: { "content-type": "application/json" }, body: '{"message":"Invalid token"}' };
    seen = [];
    accepts = "tok-1";
    reply = { status: 200, body: MANUAL_RESPONSE };
    replies = [];
  });

  const deps = (tokens: boolean[] = []): CobrancaDeps => ({
    environment: "homologacao",
    material,
    baseUrl,
    ca: ca.certPem,
    timeoutMs: 5000,
    getToken: async (force) => {
      tokens.push(force);
      return force ? "tok-2" : "tok-1";
    },
  });

  it("registra: POST JSON no caminho do manual, token puro (como a Collection), e devolve o boleto lido", async () => {
    const r = await registerBoleto(deps(), SANDBOX_REQUEST);
    expect(r).toMatchObject({ nossoNumero: "46576895814", pixCopiaECola: MANUAL_EMV });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ path: COBRANCA_PATHS.registrar, auth: "tok-1", contentType: "application/json", userAgent: "INTEROS/1.0" });
    expect(seen[0].body).toContain('"cnegocCobr":"111111111111111111"');
    expect(JSON.parse(seen[0].body)).toMatchObject({ vnmnalTitloCobr: 100, dvctoTitloCobr: "10.12.2026" });
  });

  it("exemplo do sandbox: o texto chega ao banco exatamente como está na Collection, sem reformatar", async () => {
    await expect(registerBoletoPayload(deps(), SANDBOX_SUCCESS_EXAMPLE.body)).resolves.toMatchObject({ nossoNumero: "46576895814" });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ path: COBRANCA_PATHS.registrar, auth: "tok-1", contentType: "application/json" });
    expect(seen[0].body).toBe(SANDBOX_SUCCESS_EXAMPLE.body);
  });

  it("banco que exige \"Bearer\": repete com Bearer e passa a usar direto nas próximas chamadas", async () => {
    accepts = "Bearer tok-1";
    await expect(registerBoleto(deps(), SANDBOX_REQUEST)).resolves.toMatchObject({ nossoNumero: "46576895814" });
    expect(seen.map((s) => s.auth)).toEqual(["tok-1", "Bearer tok-1"]);
    seen = [];
    await registerBoleto(deps(), SANDBOX_REQUEST);
    expect(seen.map((s) => s.auth)).toEqual(["Bearer tok-1"]);
  });

  it("token recusado nos dois formatos: pede um token novo uma vez; ainda recusado, explica", async () => {
    accepts = "tok-2";
    const tokens: boolean[] = [];
    await expect(registerBoleto(deps(tokens), SANDBOX_REQUEST)).resolves.toMatchObject({ nossoNumero: "46576895814" });
    expect(tokens).toEqual([false, true]);
    expect(seen.map((s) => s.auth)).toEqual(["tok-1", "Bearer tok-1", "tok-2"]);

    accepts = "nenhum";
    const error = await cobrancaRequest(deps(), COBRANCA_PATHS.registrar, "{}").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BradescoError);
    expect((error as BradescoError).diagnostic?.attempts.map((a) => a.status)).toEqual([401, 401, 401]);
  });

  it("portão que responde 403 ao formato errado do token: repete com Bearer e segue", async () => {
    accepts = "Bearer tok-1";
    deny = { status: 403, headers: {}, body: "" };
    await expect(registerBoleto(deps(), SANDBOX_REQUEST)).resolves.toMatchObject({ nossoNumero: "46576895814" });
    expect(seen.map((s) => s.auth)).toEqual(["tok-1", "Bearer tok-1"]);
  });

  it("403 em todas as tentativas: erro de acesso com o diagnóstico (tentativas, cabeçalhos sem cookie, corpo; nunca o token)", async () => {
    accepts = "nenhum";
    deny = { status: 403, headers: { "www-authenticate": 'Bearer error="insufficient_scope"', "set-cookie": "sessao=abc", "x-request-id": "req-123" }, body: "" };
    const tokens: boolean[] = [];
    const error = (await registerBoleto(deps(tokens), SANDBOX_REQUEST).catch((e: unknown) => e)) as BradescoError;
    expect(error).toBeInstanceOf(BradescoError);
    expect(error).toMatchObject({ code: "acesso", status: 403 });
    expect(error.message).toContain("escopo");
    expect(tokens).toEqual([false, true]);
    expect(error.diagnostic).toMatchObject({
      path: COBRANCA_PATHS.registrar,
      status: 403,
      attempts: [
        { scheme: "raw", freshToken: false, status: 403 },
        { scheme: "bearer", freshToken: false, status: 403 },
        { scheme: "raw", freshToken: true, status: 403 },
      ],
      headers: { "www-authenticate": 'Bearer error="insufficient_scope"', "x-request-id": "req-123" },
    });
    expect(error.diagnostic?.headers["set-cookie"]).toBeUndefined();
    expect(error.diagnostic?.body).toBeUndefined();
    expect(JSON.stringify(error.diagnostic)).not.toMatch(/tok-1|tok-2/);

    // Sem o desafio de escopo: a explicação geral do 403, com o começo do corpo no diagnóstico.
    deny = { status: 403, headers: { "content-type": "text/plain" }, body: "  Forbidden \n por política  " };
    const generic = (await registerBoleto(deps(), SANDBOX_REQUEST).catch((e: unknown) => e)) as BradescoError;
    expect(generic).toMatchObject({ code: "acesso", status: 403 });
    expect(generic.message).toContain("Cobrança com QR Code");
    expect(generic.diagnostic?.body).toBe("Forbidden por política");
  });

  it("403 que devolve o próprio pedido (eco, como o sandbox em 07/12/2026): diz isso e só marca o eco, sem guardar o corpo", async () => {
    accepts = "nenhum";
    deny = { status: 403, headers: { "content-type": "application/json", "x-correlationid": "Id-15ba166b1161a35a013d5cf0 0" }, body: "", echo: true };
    const error = (await registerBoleto(deps(), SANDBOX_REQUEST).catch((e: unknown) => e)) as BradescoError;
    expect(error).toMatchObject({ code: "acesso", status: 403 });
    expect(error.message).toContain("devolveu o próprio pedido (403), sem registrar o boleto e sem mensagem de erro");
    // Aponta a correção confirmada em 07/12/2026: o produto com QR Code na aplicação, sem credencial nova.
    expect(error.message).toContain("não tem o produto «Cobrança com QR Code»");
    expect(error.message).toContain("registre nele a aplicação dessa credencial e use a credencial que já existe");
    expect(error.diagnostic).toMatchObject({ status: 403, echo: true, headers: { "x-correlationid": "Id-15ba166b1161a35a013d5cf0 0" } });
    expect(error.diagnostic?.attempts).toHaveLength(3);
    // O eco teria os dados do pagador: não vai para o diagnóstico.
    expect(error.diagnostic?.body).toBeUndefined();
    expect(JSON.stringify(error.diagnostic)).not.toContain("TESTE EMPRESA PGIT");
  });

  it("diagnóstico: cabeçalhos sem cookies, no máximo 25, cada um e o corpo cortados", () => {
    const headers: Record<string, string | string[]> = { "Set-Cookie": ["a=1", "b=2"], Authorization: "x", Via: ["1.1 a", "1.1 b"] };
    for (let i = 0; i < 40; i++) headers[`x-h${i}`] = "v".repeat(300);
    const d = callDiagnostic("/p", 403, headers, " a ".repeat(500), []);
    expect(d.headers["set-cookie"]).toBeUndefined();
    expect(d.headers.authorization).toBeUndefined();
    expect(d.headers.via).toBe("1.1 a, 1.1 b");
    expect(Object.keys(d.headers)).toHaveLength(25);
    expect(d.headers["x-h0"]).toHaveLength(200);
    expect(d.body).toHaveLength(600);
    expect(callDiagnostic("/p", 403, {}, "   ", []).body).toBeUndefined();
  });

  it("eco: o mesmo texto ou o mesmo JSON com outra formatação; corpo vazio ou diferente não é eco", () => {
    const sent = '{\r\n    "a": 1,\r\n    "b": "x"\r\n}';
    expect(isEchoOf(sent, sent)).toBe(true);
    expect(isEchoOf('{"a":1,"b":"x"}', sent)).toBe(true);
    expect(isEchoOf('{"a":1,"b":"y"}', sent)).toBe(false);
    expect(isEchoOf("", sent)).toBe(false);
    expect(isEchoOf("Forbidden", sent)).toBe(false);
    expect(callDiagnostic("/p", 403, {}, '{"a":1,"b":"x"}', [], sent)).toEqual({ path: "/p", status: 403, attempts: [], headers: {}, echo: true });
    expect(callDiagnostic("/p", 403, {}, "Forbidden", [], sent)).toMatchObject({ body: "Forbidden" });
  });

  it("401 com a lista de erros do banco é recusa de negócio: mostra o motivo, sem repetir nem pedir outro token", async () => {
    reply = { status: 401, body: { listaErros: [{ codigoErro: "CBTT0114", descricaoErro: "ACESSO A NEGOCIACAO NAO AUTORIZADO" }] } };
    const tokens: boolean[] = [];
    await expect(registerBoleto(deps(tokens), SANDBOX_REQUEST)).rejects.toMatchObject({ code: "resposta", status: 401, message: "O Bradesco recusou (401): CBTT0114 - ACESSO A NEGOCIACAO NAO AUTORIZADO" });
    expect(tokens).toEqual([false]);
    expect(seen).toHaveLength(1);
  });

  it("recusa do banco: BradescoError com o código e a mensagem dele; resposta sem boleto também", async () => {
    reply = { status: 400, body: { listaErros: [{ codigoErro: "CBTT0114", descricaoErro: "ACESSO A NEGOCIACAO NAO AUTORIZADO" }] } };
    await expect(registerBoleto(deps(), SANDBOX_REQUEST)).rejects.toMatchObject({ code: "resposta", status: 400, message: "O Bradesco recusou (400): CBTT0114 - ACESSO A NEGOCIACAO NAO AUTORIZADO" });
    reply = { status: 200, body: { statusHttp: 422, mensagem: "Dados inconsistentes" } };
    const declared = await registerBoleto(deps(), SANDBOX_REQUEST).catch((e: unknown) => e);
    expect(declared).toMatchObject({ code: "resposta", status: 422, message: "O Bradesco recusou (422): Dados inconsistentes" });
    expect(declared).not.toBeInstanceOf(BradescoUncertainError);
  });

  it("registro sem resposta conclusiva vira dúvida (nunca repetir às cegas): erro 5xx, sucesso sem o boleto e conexão que cai depois do envio", async () => {
    reply = { status: 500, body: { mensagem: "Erro inesperado na solicitação" } };
    const e500 = await registerBoleto(deps(), SANDBOX_REQUEST).catch((e: unknown) => e);
    expect(e500).toBeInstanceOf(BradescoUncertainError);
    expect(e500).toMatchObject({ code: "resposta", status: 500, requestSent: true, message: "O Bradesco respondeu com erro (500) ao pedido de registro." });

    reply = { status: 200, body: { statusHttp: 200, mensagem: "Operação realizada com sucesso" } };
    const empty = await registerBoleto(deps(), SANDBOX_REQUEST).catch((e: unknown) => e);
    expect(empty).toBeInstanceOf(BradescoUncertainError);
    expect((empty as Error).message).toContain("sem a linha digitável");

    drop = true;
    seen = [];
    const tokens: boolean[] = [];
    const dropped = await registerBoleto(deps(tokens), SANDBOX_REQUEST).catch((e: unknown) => e);
    expect(dropped).toBeInstanceOf(BradescoUncertainError);
    expect(dropped).toMatchObject({ code: "rede", requestSent: true, message: "A conexão com o Bradesco caiu depois do envio do pedido, sem resposta." });
    // O pedido chegou ao servidor uma vez só: o INTEROS não repete o registro.
    expect(seen).toHaveLength(1);
    expect(tokens).toEqual([false]);
  });

  it("conexão recusada (nada enviado): erro de rede comum, sem dúvida sobre o registro", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const error = await registerBoleto({ ...deps(), baseUrl: `https://localhost:${port}` }, SANDBOX_REQUEST).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BradescoError);
    expect(error).not.toBeInstanceOf(BradescoUncertainError);
    expect(error).toMatchObject({ code: "rede", requestSent: false });
  });

  it("certificado que o servidor não reconhece: erro de certificado, sem repetir com outro token", async () => {
    const other = makeCert({ cn: "OUTRA EMPRESA LTDA:11222333000181" });
    const otherMaterial = readCertificate({ kind: "pem", cert: Buffer.from(other.certPem), key: Buffer.from(other.keyPem) }, new Date()).material;
    const tokens: boolean[] = [];
    await expect(registerBoleto({ ...deps(tokens), material: otherMaterial }, SANDBOX_REQUEST)).rejects.toMatchObject({ code: "certificado" });
    expect(tokens).toEqual([false]);
    expect(seen).toHaveLength(1);
  });

  // Parte 2b-2b: consulta, lista de pagos e baixa.
  const CONSULTA_OK = { codStatus: 1, status: "A VENCER / VENCIDO", valMoeda: 6000, dataVencto: "20/06/2025", linhaDig: "23793.86101 90097.003934 24004.100004 3 11180000006000", snumero: "TESTEDEV" };
  const listaPayload = (previous: number) => JSON.stringify({ ...JSON.parse(SANDBOX_TITLE_EXAMPLES.lista.body), paginaAnterior: previous });
  /** Resposta HTTP 200 com uma página da lista de pagos. */
  const paidPage = (pagina: number, more: boolean, nosso: number[]) => ({
    status: 200,
    body: {
      status: 200,
      pagina,
      indMaisPagina: more ? "S" : "N",
      titulos: nosso.map((n) => ({ nossoNumero: n, dataPagamento: "14062017", valorTitulo: 1000, valorPagamento: 1000, indicadorPagoQrCode: "N" })),
    },
  });

  it("consulta: POST no caminho do manual com o exemplo do sandbox sem reformatar; lê a situação; recusa com a mensagem do banco", async () => {
    reply = { status: 200, body: CONSULTA_OK };
    const c = await consultTitle(deps(), SANDBOX_TITLE_EXAMPLES.consulta.body, SANDBOX_TITLE_EXAMPLES.consulta.nossoNumero);
    expect(c).toMatchObject({ nossoNumero: "00974439324", statusCode: 1, situation: "aberto", amountCents: 6000, dueDate: "2025-06-20", seuNumero: "TESTEDEV" });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ path: COBRANCA_PATHS.consultar, auth: "tok-1", contentType: "application/json" });
    expect(seen[0].body).toBe(SANDBOX_TITLE_EXAMPLES.consulta.body);

    reply = { status: 400, body: { status: 400, mensagem: "Parâmetros informados inválidos", causa: "CBTT0552 - TITULO INEXISTENTE PARA O CONTRATO INFORMADO" } };
    await expect(consultTitle(deps(), SANDBOX_TITLE_EXAMPLES.consulta.body, "1")).rejects.toMatchObject({
      code: "resposta",
      status: 400,
      message: "O Bradesco recusou (400): Parâmetros informados inválidos · CBTT0552 - TITULO INEXISTENTE PARA O CONTRATO INFORMADO",
    });
    reply = { status: 200, body: { mensagem: "Operação realizada com sucesso" } };
    const noStatus = await consultTitle(deps(), SANDBOX_TITLE_EXAMPLES.consulta.body, "1").catch((e: unknown) => e);
    expect(noStatus).toBeInstanceOf(BradescoError);
    expect((noStatus as Error).message).toContain("sem a situação do título");
  });

  it("lista de pagos: página a página com a página anterior que o banco devolveu, até o fim; parada quando o banco não avança", async () => {
    replies = [paidPage(1, true, [111, 112]), paidPage(2, false, [113])];
    const all = await listPaidTitles(deps(), listaPayload);
    expect(all.complete).toBe(true);
    expect(all.titles.map((t) => t.nossoNumero)).toEqual(["00000000111", "00000000112", "00000000113"]);
    expect(seen.map((r) => r.path)).toEqual([COBRANCA_PATHS.listarPagos, COBRANCA_PATHS.listarPagos]);
    expect(seen.map((r) => JSON.parse(r.body).paginaAnterior)).toEqual([0, 1]);
    // O primeiro pedido é o exemplo do sandbox (página anterior 0), byte a byte como o JSON montado.
    expect(seen[0].body).toBe(listaPayload(0));

    seen = [];
    replies = [paidPage(1, true, [111]), paidPage(1, true, [111])];
    await expect(listPaidTitles(deps(), listaPayload)).resolves.toMatchObject({ complete: false });
    expect(seen).toHaveLength(2);

    seen = [];
    replies = [paidPage(1, true, [111])];
    await expect(listPaidTitles(deps(), listaPayload, 1)).resolves.toMatchObject({ complete: false, titles: [{ nossoNumero: "00000000111" }] });
    expect(seen).toHaveLength(1);
  });

  it("lista de pagos: 1.076 boletos pagos no mesmo dia vêm inteiros, em 22 páginas de 50", async () => {
    const all = Array.from({ length: 1076 }, (_, i) => 1000 + i);
    replies = Array.from({ length: 22 }, (_, i) => paidPage(i + 1, i < 21, all.slice(i * 50, (i + 1) * 50)));
    const listed = await listPaidTitles(deps(), listaPayload);
    expect(listed.complete).toBe(true);
    expect(listed.titles.map((t) => Number(t.nossoNumero))).toEqual(all);
    expect(seen.map((r) => JSON.parse(r.body).paginaAnterior)).toEqual(Array.from({ length: 22 }, (_, i) => i));
  });

  it("lista de pagos: \"não há dados para esta pesquisa\" é lista vazia; outra recusa vem com a mensagem do banco", async () => {
    for (const body of [
      { status: 412, mensagem: "Falha ao atender a requisição.", causa: "CBTT0021 - NÃO HÁ DADOS PARA ESTA PESQUISA" },
      { status: 400, mensagem: "Parâmetros informados inválidos", causa: "CBTT0157 - SOLICITACAO INEXISTENTE" },
    ]) {
      reply = { status: body.status, body };
      await expect(listPaidTitlesPage(deps(), listaPayload(0))).resolves.toEqual({ titles: [], page: 0, more: false });
      await expect(listPaidTitles(deps(), listaPayload)).resolves.toEqual({ titles: [], complete: true });
    }
    reply = { status: 400, body: { status: 400, mensagem: "Parâmetros informados inválidos", causa: "CBTT0558 - DATA INICIAL MAIOR QUE DATA FINAL" } };
    await expect(listPaidTitlesPage(deps(), listaPayload(0))).rejects.toMatchObject({ code: "resposta", status: 400, message: "O Bradesco recusou (400): Parâmetros informados inválidos · CBTT0558 - DATA INICIAL MAIOR QUE DATA FINAL" });
    reply = { status: 503, body: { mensagem: "Serviço indisponível" } };
    await expect(listPaidTitlesPage(deps(), listaPayload(0))).rejects.toBeInstanceOf(BradescoError);
    // Resposta 200 vazia: erro, não "ninguém pagou".
    reply = { status: 200, body: "" };
    await expect(listPaidTitles(deps(), listaPayload)).rejects.toMatchObject({ code: "resposta", message: "O Bradesco respondeu a lista de pagos sem a lista de títulos" });
  });

  it("baixa: POST no caminho do manual com o exemplo do sandbox sem reformatar; confirmada pela situação 57", async () => {
    reply = { status: 200, body: { status: 200, transacao: "CBTTIAGQ", mensagem: "CBTT0532 - SOLICITACAO DE BAIXA EFETUADA", dados: { dataHoraSolicitacao: "2024-08-23-14.58.13.290548", status: 57, statusAnterior: 1 } } };
    await expect(writeOffTitle(deps(), SANDBOX_TITLE_EXAMPLES.baixa.body)).resolves.toMatchObject({ statusCode: 57, previousStatusCode: 1 });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ path: COBRANCA_PATHS.baixar, auth: "tok-1", contentType: "application/json" });
    expect(seen[0].body).toBe(SANDBOX_TITLE_EXAMPLES.baixa.body);
  });

  it("baixa recusada (já paga, já baixada...): BradescoError com a mensagem do banco, sem dúvida", async () => {
    reply = { status: 400, body: { status: 400, mensagem: "CBTT0931 - STATUS DO TITULO INVALIDO PARA BAIXA" } };
    const refused = await writeOffTitle(deps(), SANDBOX_TITLE_EXAMPLES.baixa.body).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: "resposta", status: 400, message: "O Bradesco recusou (400): CBTT0931 - STATUS DO TITULO INVALIDO PARA BAIXA" });
    expect(refused).not.toBeInstanceOf(BradescoUncertainError);
    // Recusa declarada no corpo de uma resposta 200.
    reply = { status: 200, body: { status: 422, mensagem: "CBTT0931 - STATUS DO TITULO INVALIDO PARA BAIXA" } };
    const declared = await writeOffTitle(deps(), SANDBOX_TITLE_EXAMPLES.baixa.body).catch((e: unknown) => e);
    expect(declared).toMatchObject({ code: "resposta", status: 422 });
    expect(declared).not.toBeInstanceOf(BradescoUncertainError);
  });

  it("baixa sem resposta conclusiva vira dúvida: erro 5xx, resposta sem a confirmação e conexão que cai depois do envio (sem repetir)", async () => {
    reply = { status: 502, body: { mensagem: "Bad gateway" } };
    const e502 = await writeOffTitle(deps(), SANDBOX_TITLE_EXAMPLES.baixa.body).catch((e: unknown) => e);
    expect(e502).toBeInstanceOf(BradescoUncertainError);
    expect(e502).toMatchObject({ status: 502, message: "O Bradesco respondeu com erro (502) ao pedido de baixa." });

    reply = { status: 200, body: { status: 200, mensagem: "Operação realizada com sucesso" } };
    const unconfirmed = await writeOffTitle(deps(), SANDBOX_TITLE_EXAMPLES.baixa.body).catch((e: unknown) => e);
    expect(unconfirmed).toBeInstanceOf(BradescoUncertainError);
    expect((unconfirmed as Error).message).toBe("O Bradesco respondeu ao pedido de baixa sem confirmá-la.");

    drop = true;
    seen = [];
    const tokens: boolean[] = [];
    const dropped = await writeOffTitle(deps(tokens), SANDBOX_TITLE_EXAMPLES.baixa.body).catch((e: unknown) => e);
    expect(dropped).toBeInstanceOf(BradescoUncertainError);
    expect(dropped).toMatchObject({ code: "rede", requestSent: true, message: "A conexão com o Bradesco caiu depois do envio do pedido de baixa, sem resposta." });
    expect(seen).toHaveLength(1);
    expect(tokens).toEqual([false]);
  });
});
