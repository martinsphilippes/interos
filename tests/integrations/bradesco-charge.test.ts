/**
 * Bradesco, parte 2b-2a (docs/integracao-bradesco.md): o boleto de uma cobrança do INTEROS, ainda sem ligar à geração.
 * - pagador pelo cadastro do cliente (com o que o manual exige; número só com dígitos; sem o e-mail) e o que falta;
 * - "seu número" (contrato + tipo e parcela) e o pedido montado da cobrança e do contrato de cobrança;
 * - o que impede a emissão: cobrança paga, cancelada, já emitida, com emissão anterior em dúvida ou com boleto à mão,
 *   sem valor, vencimento fora do prazo;
 * - conferência na emissão: conta e carteira do contrato e nosso número no código de barras, valor do Pix;
 * - adaptador (sem rede): resultado para a cobrança, boleto sem QR Code, conferência que falha, recusa do banco e
 *   registro sem resposta conclusiva (dúvida: não repetir sem conferir no Net Empresa).
 */
import { describe, expect, it, vi } from "vitest";
import {
  barcodeCheckDigit,
  boletoDueFactor,
  boletoPayerFromClient,
  boletoPayerMissingFields,
  boletoRegistrationIssues,
  boletoRequestFromBilling,
  boletoSeuNumero,
  bradescoFreeField,
  buildBoletoPayload,
  linhaDigitavelToBarcode,
  pixCrc16,
  pixEmvFields,
  pixEmvValid,
  type BankCollectionSettings,
  type BoletoRegistration,
  type BoletoRequest,
  type PayerSource,
} from "@/domain/bradesco-cobranca";
import { ChargeUncertainError } from "@/server/integrations/billing-provider";
import { registerBradescoCharge, type BradescoChargeInput } from "@/server/integrations/bradesco/charge";
import { BradescoError, BradescoUncertainError } from "@/server/integrations/bradesco/client";
import type { CobrancaDeps } from "@/server/integrations/bradesco/cobranca";

const SETTINGS: BankCollectionSettings = {
  // CNPJ do beneficiário do exemplo do Bradesco; agência, conta e carteira do exemplo do manual.
  beneficiaryDocument: "68542653101838",
  agency: "3861",
  account: "0041000",
  wallet: 9,
  species: 2,
  finePct: 2,
  interestMonthPct: 1,
  chargesFromDays: 1,
  writeOffDays: 30,
  updatedAt: "2026-12-01T12:00:00.000Z",
  updatedById: "u_fin",
  updatedByName: "Financeiro",
};

const CLIENT: PayerSource = {
  legalName: "Padaria Pão Quente Ltda",
  tradeName: "Pão Quente",
  document: "11.222.333/0001-81",
  address: { street: "Rua das Flores", number: "120", complement: "Loja 2", district: "Centro", city: "São Paulo", state: "SP", zip: "01310-100" },
};

const BILLING: BradescoChargeInput["billing"] = { id: "bill_ct1_m3", type: "mensalidade", installment: 3, amount: 249.9, dueDate: "2026-12-20T12:00:00.000Z", status: "aberta" };
/** 09/12/2026, 12h em São Paulo. */
const NOW = new Date("2026-12-09T15:00:00.000Z");

const build = (over: Partial<Parameters<typeof boletoRequestFromBilling>[0]> = {}) =>
  boletoRequestFromBilling({ billing: { ...BILLING, dueDate: "2026-12-20" }, client: CLIENT, contractNumber: "CT-2026-0001", settings: SETTINGS, issueDate: "2026-12-09", ...over });

function requestOf(over: Partial<Parameters<typeof boletoRequestFromBilling>[0]> = {}): BoletoRequest {
  const r = build(over);
  if (!r.ok) throw new Error(r.problems.join(" · "));
  return r.request;
}

/** Pix copia e cola no padrão EMV, com o valor informado e o CRC certo (recebedor fictício). */
function emv(amount: string): string {
  const f = (id: string, v: string) => `${id}${String(v.length).padStart(2, "0")}${v}`;
  const gui = f("00", "BR.GOV.BCB.PIX") + f("25", "qrpix.bradesco.com.br/qr/v2/cobv/0b5c7e1a-1111-2222-3333-444455556666");
  const body = f("00", "01") + f("01", "12") + f("26", gui) + f("52", "0000") + f("53", "986") + f("54", amount) + f("58", "BR") + f("59", "EMPRESA TESTE LTDA") + f("60", "SAO PAULO") + f("62", f("05", "***")) + "6304";
  return body + pixCrc16(body);
}

/** Dígito de cada campo da linha digitável (módulo 10). */
function mod10(digits: string): number {
  let sum = 0;
  let weight = 2;
  for (let i = digits.length - 1; i >= 0; i--) {
    const p = Number(digits[i]) * weight;
    sum += p > 9 ? Math.floor(p / 10) + (p % 10) : p;
    weight = weight === 2 ? 1 : 2;
  }
  return (10 - (sum % 10)) % 10;
}

function linhaFrom(code: string): string {
  const free = code.slice(19);
  const f1 = code.slice(0, 4) + free.slice(0, 5);
  const f2 = free.slice(5, 15);
  const f3 = free.slice(15, 25);
  return `${f1}${mod10(f1)}${f2}${mod10(f2)}${f3}${mod10(f3)}${code[4]}${code.slice(5, 19)}`;
}

/** O que o Bradesco devolveria para o pedido (código de barras do Bradesco e Pix), com desvios para a conferência. */
function bankReply(request: BoletoRequest, over: { nosso?: string; agency?: string; account?: string; wallet?: number; amountCents?: number; pixAmount?: string | null } = {}): BoletoRegistration {
  const nosso = over.nosso ?? "00012345678";
  const free = `${over.agency ?? SETTINGS.agency}${String(over.wallet ?? request.wallet).padStart(2, "0")}${nosso}${over.account ?? SETTINGS.account}0`;
  const factorValue = `${boletoDueFactor(request.dueDate)}${String(over.amountCents ?? request.amountCents).padStart(10, "0")}`;
  const codigoBarras = `2379${barcodeCheckDigit(`2379${factorValue}${free}`)}${factorValue}${free}`;
  const pixAmount = over.pixAmount === undefined ? (request.amountCents / 100).toFixed(2) : over.pixAmount;
  return {
    nossoNumero: nosso,
    linhaDigitavel: linhaFrom(codigoBarras),
    codigoBarras,
    ...(pixAmount === null ? {} : { pixCopiaECola: emv(pixAmount), txid: "TXID0001" }),
    status: "A VENCER/VENCIDO",
    statusCode: 1,
  };
}

describe("Boleto de uma cobrança: pagador, seu número e pedido", () => {
  it("pagador pelo cadastro do cliente: textos como estão (o banco recebe em maiúsculas), número só com dígitos, sem o e-mail", () => {
    expect(boletoPayerFromClient(CLIENT)).toEqual({
      ok: true,
      payer: { name: "Padaria Pão Quente Ltda", document: "11222333000181", street: "Rua das Flores", number: "120", complement: "Loja 2", district: "Centro", city: "São Paulo", uf: "SP", cep: "01310100" },
    });
    const address = { ...CLIENT.address, state: "sp", complement: " " };
    for (const [number, expected] of [["S/N", "0"], ["1.234-A", "1234"], ["0012", "12"], [undefined, "0"]] as const) {
      const r = boletoPayerFromClient({ ...CLIENT, address: { ...address, number } });
      expect(r.ok && r.payer.number).toBe(expected);
    }
    const r = boletoPayerFromClient({ ...CLIENT, legalName: " ", document: "529.982.247-25", address });
    expect(r).toMatchObject({ ok: true, payer: { name: "Pão Quente", document: "52998224725", uf: "SP" } });
    expect(r.ok && "complement" in r.payer).toBe(false);
    expect(r.ok && "email" in r.payer).toBe(false);
  });

  it("cadastro incompleto: lista o que falta (CPF/CNPJ válido, endereço, UF e CEP)", () => {
    expect(boletoPayerFromClient({ legalName: "Cliente X", document: "123", address: { state: "São Paulo", zip: "0131010" } })).toEqual({
      ok: false,
      missing: ["CPF ou CNPJ válido", "logradouro", "bairro", "cidade", "UF", "CEP com 8 dígitos"],
    });
    expect(boletoPayerFromClient({ ...CLIENT, document: "11.222.333/0001-82" })).toEqual({ ok: false, missing: ["CPF ou CNPJ válido"] });
    expect(boletoPayerFromClient({ ...CLIENT, address: { ...CLIENT.address, zip: "00000-000" } })).toEqual({ ok: false, missing: ["CEP com 8 dígitos"] });
    expect(boletoPayerFromClient({ legalName: "", tradeName: "", document: "11222333000181" })).toMatchObject({ ok: false, missing: expect.arrayContaining(["razão social"]) });
  });

  it("os mesmos campos, pela chave do cadastro: a ficha do cliente abre neles", () => {
    expect(boletoPayerMissingFields(CLIENT)).toEqual([]);
    expect(boletoPayerMissingFields({ ...CLIENT, address: { ...CLIENT.address, street: " " } })).toEqual(["street"]);
    expect(boletoPayerMissingFields({ legalName: "Cliente X", document: "123" })).toEqual(["document", "street", "district", "city", "state", "zip"]);
  });

  it("seu número: contrato + tipo (Mensalidade, Adesão, Hardware, Serviço) e parcela, no máximo 25 caracteres", () => {
    expect(boletoSeuNumero("CT-2026-0001", { type: "mensalidade", installment: 3 })).toBe("CT-2026-0001-M3");
    expect(boletoSeuNumero("CT-2026-0001", { type: "setup", installment: 1 })).toBe("CT-2026-0001-A1");
    expect(boletoSeuNumero("CT-2026-0001", { type: "hardware", installment: 2 })).toBe("CT-2026-0001-H2");
    expect(boletoSeuNumero("ct-2026-0001", { type: "servico" })).toBe("CT-2026-0001-S1");
    const long = boletoSeuNumero("CONTRATO-ESPECIAL-2026-000123", { type: "mensalidade", installment: 12 });
    expect(long).toHaveLength(25);
    expect(long.endsWith("-M12")).toBe(true);
  });

  it("pedido da cobrança: contrato de cobrança, valor em centavos, datas e pagador; o nosso número fica com o banco", () => {
    const request = requestOf();
    expect(request).toEqual({
      beneficiary: { root: 68542653, branch: 1018, check: 38 },
      negociacao18: "386100000000041000",
      wallet: 9,
      species: 2,
      nossoNumero: 0,
      seuNumero: "CT-2026-0001-M3",
      issueDate: "2026-12-09",
      dueDate: "2026-12-20",
      amountCents: 24990,
      finePct: 2,
      interestMonthPct: 1,
      chargesFromDays: 1,
      writeOffDays: 30,
      payer: { name: "Padaria Pão Quente Ltda", document: "11222333000181", street: "Rua das Flores", number: "120", complement: "Loja 2", district: "Centro", city: "São Paulo", uf: "SP", cep: "01310100" },
    });
    expect(buildBoletoPayload(request)).toMatchObject({
      ctitloCobrCdent: 0,
      cnegocCobr: "386100000000041000",
      ctitloCliCdent: "CT-2026-0001-M3",
      demisTitloCobr: "09.12.2026",
      dvctoTitloCobr: "20.12.2026",
      vnmnalTitloCobr: 24990,
      pmultaAplicVcto: "2.00000",
      ptxJuroVcto: "1.00000",
      qtdDecurPrz: "30",
      isacdoTitloCobr: "PADARIA PAO QUENTE LTDA",
      enroLogdrSacdo: "120",
      ecomplLogdrSacdo: "LOJA 2",
      imunSacdoTitlo: "SAO PAULO",
      renderEletrSacdo: "",
    });
    // Valor em centavos sem erro de ponto flutuante.
    expect(requestOf({ billing: { ...BILLING, dueDate: "2026-12-20", amount: 0.1 + 0.2 } }).amountCents).toBe(30);
    expect(requestOf({ billing: { ...BILLING, dueDate: "2026-12-20", amount: 19.999 } }).amountCents).toBe(2000);
  });

  it("não emite: paga, cancelada, já emitida ou com boleto à mão, sem valor, vencimento até hoje ou além de 3 anos, beneficiário inválido, cadastro incompleto", () => {
    const problems = (over: Partial<Parameters<typeof boletoRequestFromBilling>[0]>) => {
      const r = build(over);
      return r.ok ? [] : r.problems;
    };
    const billing = { ...BILLING, dueDate: "2026-12-20" };
    expect(problems({ billing: { ...billing, status: "paga" } })).toEqual(["A cobrança já está paga"]);
    expect(problems({ billing: { ...billing, status: "cancelada" } })).toEqual(["A cobrança está cancelada"]);
    expect(problems({ billing: { ...billing, externalId: "00012345678" } })).toEqual(["A cobrança já tem boleto emitido pelo INTEROS (nosso número 00012345678): não se emite outro"]);
    expect(problems({ billing: { ...billing, boleto: { linhaDigitavel: "23790..." } } })[0]).toContain("já tem um boleto registrado à mão");
    // Registro à mão só com o PDF (ou só o Pix) também conta: um boleto por cobrança.
    expect(problems({ billing: { ...billing, provider: "manual", boleto: { pdfUrl: "https://exemplo.com/boleto.pdf" } } })[0]).toContain("já tem um boleto registrado à mão");
    expect(problems({ billing: { ...billing, pix: { copiaECola: "000201..." } } })[0]).toContain("já tem um boleto registrado à mão");
    // Emissão anterior sem resposta do banco: só depois de conferir no Net Empresa.
    expect(problems({ billing: { ...billing, chargeStatus: "desconhecido" } })).toEqual([
      "A emissão anterior desta cobrança ficou sem resposta do banco: confira no Net Empresa se o boleto foi registrado antes de emitir de novo",
    ]);
    // Cobrança gerada sem provedor (aguardando emissão manual) pode ser emitida.
    expect(problems({ billing: { ...billing, chargeStatus: "aguardando_emissao_manual" } })).toEqual([]);
    expect(problems({ billing: { ...billing, amount: 0 } })).toEqual(["O valor da cobrança precisa ser maior que zero"]);
    expect(problems({ billing: { ...billing, dueDate: "2026-12-09" } })).toEqual(["O vencimento (09/12/2026) precisa ser depois de hoje: altere o vencimento da cobrança antes de emitir o boleto"]);
    expect(problems({ billing: { ...billing, dueDate: "2026-11-30" } })[0]).toContain("precisa ser depois de hoje");
    expect(problems({ billing: { ...billing, dueDate: "2029-12-09" } })).toEqual([]);
    expect(problems({ billing: { ...billing, dueDate: "2029-12-10" } })).toEqual(["O vencimento (10/12/2029) passa de 3 anos, o limite do boleto com QR Code"]);
    expect(problems({ settings: { ...SETTINGS, beneficiaryDocument: "11222333000182" } })).toEqual(["O CNPJ do beneficiário nos dados do contrato de cobrança é inválido"]);
    expect(problems({ client: { ...CLIENT, address: { ...CLIENT.address, district: "", zip: "" } } })).toEqual(["Cadastro do cliente incompleto para o boleto: falta bairro, CEP com 8 dígitos"]);
  });

  it("separa o que se corrige na cobrança do que falta no cadastro do cliente (a lista de cobranças leva ao lugar certo)", () => {
    const r = build({ billing: { ...BILLING, dueDate: "2026-12-09" }, client: { ...CLIENT, address: { ...CLIENT.address, street: "" } } });
    expect(r).toMatchObject({ ok: false, check: { billing: [expect.stringContaining("precisa ser depois de hoje")], clientMissing: ["logradouro"] } });
    expect(!r.ok && r.problems).toEqual([expect.stringContaining("precisa ser depois de hoje"), "Cadastro do cliente incompleto para o boleto: falta logradouro"]);
  });
});

describe("Conferência na emissão: conta do contrato, nosso número e valor do Pix", () => {
  it("campo livre do Bradesco: agência, carteira, nosso número e conta (exemplo do manual)", () => {
    expect(bradescoFreeField("23791992700000050003861094657689581400410000")).toEqual({ agency: "3861", wallet: 9, nossoNumero: "46576895814", account: "0041000" });
    expect(bradescoFreeField("123")).toBeNull();
  });

  it("Pix copia e cola: campos de primeiro nível (valor no 54); estrutura que não fecha não é lida", () => {
    const code = emv("249.90");
    expect(pixEmvValid(code)).toBe(true);
    expect(pixEmvFields(code)?.get("54")).toBe("249.90");
    expect(pixEmvFields(code)?.get("59")).toBe("EMPRESA TESTE LTDA");
    expect(pixEmvFields(code.replace("5918EMPRESA TESTE LTDA", "5924EMPRESA TESTE LTDA"))).toBeNull();
  });

  it("o boleto devolvido para o pedido confere; outra conta, outra carteira, outro nosso número e outro valor no Pix aparecem", () => {
    const request = requestOf();
    const expected = { amountCents: request.amountCents, dueDate: request.dueDate, collection: SETTINGS };
    const reply = bankReply(request);
    expect(linhaDigitavelToBarcode(reply.linhaDigitavel)).toBe(reply.codigoBarras);
    expect(boletoRegistrationIssues(reply, expected)).toEqual([]);
    const clean = (issues: string[]) => issues.map((i) => i.replace(/\s/g, " "));
    expect(clean(boletoRegistrationIssues(bankReply(request, { account: "0099999" }), expected))).toEqual([
      "O código de barras é da agência 3861, conta 99999, e não da conta do contrato de cobrança (agência 3861, conta 41000)",
    ]);
    expect(clean(boletoRegistrationIssues(bankReply(request, { agency: "0001" }), expected))[0]).toContain("é da agência 0001");
    expect(clean(boletoRegistrationIssues(bankReply(request, { wallet: 6 }), expected))).toEqual(["A carteira no código de barras (6) é diferente da do contrato de cobrança (9)"]);
    expect(clean(boletoRegistrationIssues({ ...reply, nossoNumero: "00012345679" }, expected))).toEqual([
      "O nosso número no código de barras (00012345678) é diferente do devolvido pelo banco (00012345679)",
    ]);
    expect(clean(boletoRegistrationIssues(bankReply(request, { pixAmount: "249.00" }), expected))).toEqual(["O valor do Pix copia e cola (R$ 249,00) é diferente do pedido (R$ 249,90)"]);
    // Sem o contrato (boleto de teste da homologação), a conta não entra na conferência.
    expect(boletoRegistrationIssues(bankReply(request, { account: "0099999" }), { amountCents: request.amountCents, dueDate: request.dueDate })).toEqual([]);
  });
});

describe("Adaptador do Bradesco (sem rede): boleto da cobrança", () => {
  const cobranca = { environment: "producao", material: { key: "", cert: "", chain: [] }, getToken: async () => "tok" } as unknown as CobrancaDeps;
  const input = (over: Partial<BradescoChargeInput> = {}): BradescoChargeInput => ({ billing: BILLING, client: CLIENT, contractNumber: "CT-2026-0001", settings: SETTINGS, now: NOW, ...over });

  it("registra e devolve para a cobrança: nosso número, linha digitável, código de barras e Pix; o banco recebe o pedido montado", async () => {
    const sent: BoletoRequest[] = [];
    const result = await registerBradescoCharge(input(), {
      cobranca,
      register: async (deps, request) => {
        expect(deps).toBe(cobranca);
        sent.push(request);
        return bankReply(request);
      },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ seuNumero: "CT-2026-0001-M3", issueDate: "2026-12-09", dueDate: "2026-12-20", amountCents: 24990, nossoNumero: 0 });
    const reply = bankReply(sent[0]);
    expect(result).toEqual({
      provider: "bradesco",
      externalId: "00012345678",
      status: "pendente",
      boleto: { linhaDigitavel: reply.linhaDigitavel, nossoNumero: "00012345678", codigoBarras: reply.codigoBarras, emitidoEm: NOW.toISOString(), banco: "Bradesco" },
      pix: { copiaECola: reply.pixCopiaECola },
    });
    // Vencimento já como chave do dia vale o mesmo.
    await expect(registerBradescoCharge(input({ billing: { ...BILLING, dueDate: "2026-12-20" } }), { cobranca, register: async (_d, r) => bankReply(r) })).resolves.toMatchObject({ status: "pendente" });
  });

  it("boleto sem QR Code Pix: vale pelo código de barras, com aviso", async () => {
    const result = await registerBradescoCharge(input(), { cobranca, register: async (_d, r) => bankReply(r, { pixAmount: null }) });
    expect(result).toMatchObject({ status: "pendente", externalId: "00012345678" });
    expect(result.pix).toBeUndefined();
    expect(result.warnings?.[0]).toContain("sem QR Code Pix");
  });

  it("conferência falhou: volta sem os dados do boleto (nada vai ao cliente), com o nosso número para conferir no banco", async () => {
    const result = await registerBradescoCharge(input(), { cobranca, register: async (_d, r) => bankReply(r, { amountCents: 24900 }) });
    expect(result).toMatchObject({ provider: "bradesco", externalId: "00012345678", status: "desconhecido" });
    expect(result.boleto).toBeUndefined();
    expect(result.pix).toBeUndefined();
    expect(result.problems?.map((p) => p.replace(/\s/g, " "))).toEqual(["O valor no código de barras (R$ 249,00) é diferente do pedido (R$ 249,90)"]);
    expect(result.instructions).toContain("nosso número 00012345678, seu número CT-2026-0001-M3");
    expect(result.instructions).toContain("não envie ao cliente");
  });

  it("falha inesperada na conferência depois do registro: a conferir (nunca recusa, que seria emitida de novo)", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // Resposta fora do formato (o leitor de hoje sempre entrega texto): a conferência lança no meio.
    const result = await registerBradescoCharge(input(), { cobranca, register: async (_d, r) => ({ ...bankReply(r), pixCopiaECola: 123 as unknown as string }) });
    quiet.mockRestore();
    expect(result).toMatchObject({ provider: "bradesco", externalId: "00012345678", status: "desconhecido" });
    expect(result.boleto).toBeUndefined();
    expect(result.pix).toBeUndefined();
    expect(result.problems).toEqual(["O INTEROS não conseguiu conferir o boleto registrado (falha inesperada na conferência)"]);
    expect(result.instructions).toContain("nosso número 00012345678, seu número CT-2026-0001-M3");
  });

  it("recusa do banco: erro com o motivo dele (nada registrado; dá para corrigir e emitir de novo)", async () => {
    const error = await registerBradescoCharge(input(), {
      cobranca,
      register: async () => {
        throw new BradescoError("O Bradesco recusou (400): CEP Inválido", "resposta", 400);
      },
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ChargeUncertainError);
    expect((error as Error).message).toBe("O Bradesco recusou (400): CEP Inválido");
  });

  it("sem resposta conclusiva (ou falha inesperada no registro): dúvida, com o seu número para conferir no Net Empresa", async () => {
    const uncertain = await registerBradescoCharge(input(), {
      cobranca,
      register: async () => {
        throw new BradescoUncertainError("A conexão com o Bradesco caiu depois do envio do pedido, sem resposta.", "rede");
      },
    }).catch((e: unknown) => e);
    expect(uncertain).toBeInstanceOf(ChargeUncertainError);
    expect((uncertain as Error).message.replace(/\s/g, " ")).toBe(
      "A conexão com o Bradesco caiu depois do envio do pedido, sem resposta. Não dá para saber se o boleto foi registrado: confira no Net Empresa pelo seu número CT-2026-0001-M3 (vencimento 20/12/2026, R$ 249,90) antes de emitir de novo.",
    );
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const unexpected = await registerBradescoCharge(input(), {
      cobranca,
      register: async () => {
        throw new TypeError("x is undefined");
      },
    }).catch((e: unknown) => e);
    quiet.mockRestore();
    expect(unexpected).toBeInstanceOf(ChargeUncertainError);
    expect((unexpected as Error).message).toContain("Falha inesperada durante o registro do boleto.");
  });

  it("não emite (sem chamar o banco): os problemas da cobrança e do cadastro, juntos", async () => {
    const register = vi.fn();
    await expect(registerBradescoCharge(input({ billing: { ...BILLING, status: "paga" }, client: { ...CLIENT, document: "" } }), { cobranca, register })).rejects.toThrow(
      "A cobrança já está paga · Cadastro do cliente incompleto para o boleto: falta CPF ou CNPJ válido",
    );
    expect(register).not.toHaveBeenCalled();
  });
});
