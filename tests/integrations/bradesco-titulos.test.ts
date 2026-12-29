/**
 * Bradesco, parte 2b-2b (docs/integracao-bradesco.md): consulta, lista de pagos e baixa do boleto, ainda sem ligar.
 * - os pedidos montados pelo INTEROS são iguais aos exemplos do manual e da Collection (com os mesmos dados);
 * - os exemplos do sandbox são o texto exato da Collection;
 * - leitura das respostas de exemplo do manual (consulta, lista de pagos, baixa) e das variações de formato (datas,
 *   nomes de campo); recusas com a mensagem do banco; lista vazia;
 * - o que cada situação do banco significa para a cobrança (só "pago" dá baixa);
 * - adaptador (sem rede): situação da cobrança pela consulta, baixa conferida pela consulta (já pago, já baixado, sem
 *   resposta conclusiva) e a janela da lista de pagos;
 * - boleto achado no Net Empresa (2b-2c-2d): consulta pelo nosso número informado e conferência com a cobrança.
 */
import { describe, expect, it } from "vitest";
import { linhaDigitavelToBarcode, type BankCollectionSettings } from "@/domain/bradesco-cobranca";
import {
  bankDateKey,
  bankDateNumber,
  buildConsultaPayload,
  buildPaidListPayload,
  buildWriteOffPayload,
  isEmptyPaidList,
  nossoNumero11,
  parsePaidTitlesPage,
  parseTitleConsultation,
  parseTitleWriteOff,
  SANDBOX_TITLE_EXAMPLES,
  SITUATION_CHARGE_STATUS,
  titleSituation,
  titleStatusLabel,
  writeOffConfirmed,
  type TitleConsultation,
} from "@/domain/bradesco-titulos";
import {
  bradescoTitleRef,
  chargeDetailFromConsultation,
  consultBradescoTitle,
  findBradescoTitleForBilling,
  lateChargesOf,
  listBradescoPaidTitles,
  providerPaymentsFromTitles,
  writeOffBradescoTitle,
} from "@/server/integrations/bradesco/charge";
import { BradescoError, BradescoUncertainError } from "@/server/integrations/bradesco/client";
import type { CobrancaDeps } from "@/server/integrations/bradesco/cobranca";

/** Exemplo de entrada da consulta no manual (beneficiário 68.542.653/1018-38, agência 3861, conta 41000). */
const MANUAL_CONSULTA_INPUT = { contaProduto: 38610041000, controleCpfCnpjUsuario: 38, cpfCnpjUsuario: 68542653, filialCnpjUsuario: 1018, idProduto: 9, nomePersonalizado: "", nossoNumero: 974439324, seqTitulo: 0, status: 0 };

/** Exemplo de entrada da baixa no manual (CPF 031.759.488-55, agência 2856, conta 222652). */
const MANUAL_BAIXA_INPUT = { cpfCnpj: { cpfCnpj: 31759488, filial: 0, controle: 55 }, produto: 9, negociacao: 28560222652, nossoNumero: 42360000024, sequencia: 0, codigoBaixa: 57 };

/** Resposta de exemplo da consulta no manual (campos usados pelo INTEROS e os de formatos variados). */
const MANUAL_CONSULTA_RESPONSE = {
  aceite: "N",
  agencCred: 3861,
  cepcSacado: "130",
  cnpjCpfCedente: 68542653101838,
  codBaixa: 0,
  codMensagem: "CBTT0000",
  codStatus: 1,
  ctaCred: 41000,
  dataEmis: "20032025",
  dataImpressao: 22052025,
  dataLimitePgt: "11/07/2025",
  dataReg: "22052025",
  dataVencto: "20/06/2025",
  dataVenctoBol: "20/06/2025",
  descBaixa: "",
  dtBaixa: 0,
  dtPagto: 0,
  linhaDig: "23793.86101 90097.003934 24004.100004 3 11180000006000",
  mensagem: "OPERAÇÃO REALIZADA COM SUCESSO",
  permitePgtoParcial: "N",
  semvQrcode: "00020101021226930014BR...",
  snumero: "TESTEDEV",
  status: "A VENCER / VENCIDO",
  valMoeda: 6000,
  valorMoedaBol: 6000,
  vlrPagto: 0,
};

/** Resposta de exemplo da lista de pagos no manual (os 4 títulos; as vírgulas que faltam no PDF, corrigidas). */
const MANUAL_LIST_RESPONSE = {
  status: 200,
  transacao: "CBTTIAGW",
  mensagem: "Operação realizada com sucesso.",
  causa: "CBTT0005 - FIM DE CONSULTA",
  vtotTitulos: 1250946,
  vtotPag: 1265967,
  pagina: 1,
  indMaisPagina: "N",
  qtdeTitulos: 4,
  qtdeOcorr: 4,
  titulos: [
    { bancoRecebedor: 1, agenciaRecebedora: 18, nossoNumero: 17080004198, digitoNossoNumero: "3", tipoRegistro: "1", seuNumero: "17080004198", dataVencimento: "01062017", dataPagamento: "14062017", dataMovimento: "21062017", nomePagador: "", descricaoOrigemPagamento: "COMPENSACAO ELETRONI", valorTitulo: 211398, valorPagamento: 214387, valorOscilacao: 2989, sinalValorOscilacao: "+", numeroSequenciaTitulo: 172, numeroSequenciaPagamento: 200, codigoFormaCredito: 6, descricaoFormaCredito: "DISP OUTRO BANCO", indicadorPagoCartorio: "N", indicadorPagoQrCode: "N", txId: "" },
    { bancoRecebedor: 1, agenciaRecebedora: 18, nossoNumero: 17124005842, digitoNossoNumero: "3", tipoRegistro: "1", seuNumero: "17124005842", dataVencimento: "11062017", dataPagamento: "14062017", dataMovimento: "21062017", nomePagador: "", descricaoOrigemPagamento: "COMPENSACAO ELETRONI", valorTitulo: 353153, valorPagamento: 365185, valorOscilacao: 12032, sinalValorOscilacao: "+", numeroSequenciaTitulo: 172, numeroSequenciaPagamento: 200, codigoFormaCredito: 6, descricaoFormaCredito: "DISP OUTRO BANCO", indicadorPagoCartorio: "N", indicadorPagoQrCode: "N", txId: "" },
    { bancoRecebedor: 1, agenciaRecebedora: 18, nossoNumero: 17124005843, digitoNossoNumero: "1", tipoRegistro: "1", seuNumero: "17124005843", dataVencimento: "11062017", dataPagamento: "14062017", dataMovimento: "21062017", nomePagador: "", descricaoOrigemPagamento: "COMPENSACAO ELETRONI", valorTitulo: 353154, valorPagamento: 353154, valorOscilacao: 0, sinalValorOscilacao: "+", numeroSequenciaTitulo: 172, numeroSequenciaPagamento: 200, codigoFormaCredito: 6, descricaoFormaCredito: "DISP OUTRO BANCO", indicadorPagoCartorio: "N", indicadorPagoQrCode: "S", txId: "20250624237093861004100000000027896" },
    { bancoRecebedor: 1, agenciaRecebedora: 551, nossoNumero: 17075004058, digitoNossoNumero: "1", tipoRegistro: "1", seuNumero: "17075004058", dataVencimento: "20062017", dataPagamento: "14062017", dataMovimento: "21062017", nomePagador: "", descricaoOrigemPagamento: "COMPENSACAO ELETRONI", valorTitulo: 333241, valorPagamento: 333241, valorOscilacao: 0, sinalValorOscilacao: "+", numeroSequenciaTitulo: 172, numeroSequenciaPagamento: 200, codigoFormaCredito: 6, descricaoFormaCredito: "DISP OUTRO BANCO", indicadorPagoCartorio: "N", indicadorPagoQrCode: "S", txId: "20250624237093861004100000000027897" },
  ],
};

/** Resposta de exemplo da baixa no manual. */
const MANUAL_BAIXA_RESPONSE = { status: 200, transacao: "CBTTIAGQ", mensagem: "CBTT0532 - SOLICITACAO DE BAIXA EFETUADA", dados: { dataHoraSolicitacao: "2024-08-23-14.58.13.290548", status: 57, statusAnterior: 1 } };

const COLLECTION: Pick<BankCollectionSettings, "beneficiaryDocument" | "agency" | "account" | "wallet"> = { beneficiaryDocument: "68542653101838", agency: "3861", account: "41000", wallet: 9 };

describe("Consulta, lista de pagos e baixa: pedidos", () => {
  it("consulta: igual ao exemplo de entrada do manual (negociação de 11 dígitos, nosso número sem os zeros da frente)", () => {
    expect(buildConsultaPayload({ collection: COLLECTION, nossoNumero: "00974439324" })).toEqual(MANUAL_CONSULTA_INPUT);
    // Mesma ordem de campos do manual.
    expect(Object.keys(buildConsultaPayload({ collection: COLLECTION, nossoNumero: "974439324" }))).toEqual(Object.keys(MANUAL_CONSULTA_INPUT));
  });

  it("baixa: igual ao exemplo de entrada do manual (beneficiário com CPF: filial 0), código 57", () => {
    expect(buildWriteOffPayload({ collection: { beneficiaryDocument: "031.759.488-55", agency: "2856", account: "222652", wallet: 9 }, nossoNumero: "42360000024" })).toEqual(MANUAL_BAIXA_INPUT);
  });

  it("lista de pagos: igual ao exemplo de sucesso da Collection (datas de pagamento ddmmaaaa, demais filtros 0), página anterior", () => {
    const built = buildPaidListPayload({ collection: { beneficiaryDocument: "114.383.908-07", agency: "2856", account: "230114", wallet: 9 }, paidFrom: "2017-09-14", paidTo: "2025-09-15", previousPage: 0 });
    expect(JSON.stringify(built)).toBe(JSON.stringify(JSON.parse(SANDBOX_TITLE_EXAMPLES.lista.body)));
    // Dia com zero na frente: o número perde o zero, como no exemplo "8092025" da Collection.
    expect(buildPaidListPayload({ collection: COLLECTION, paidFrom: "2025-09-08", paidTo: "2025-09-08", previousPage: 3 })).toMatchObject({ dataPagamentoDe: 8092025, dataPagamentoAte: 8092025, paginaAnterior: 3 });
    expect(() => buildPaidListPayload({ collection: COLLECTION, paidFrom: "2025-09-09", paidTo: "2025-09-08", previousPage: 0 })).toThrow("depois da final");
  });

  it("recusa antes de enviar: beneficiário inválido, nosso número vazio, zerado ou com mais de 11 dígitos", () => {
    expect(() => buildConsultaPayload({ collection: { ...COLLECTION, beneficiaryDocument: "68542653101839" }, nossoNumero: "1" })).toThrow("CNPJ do beneficiário");
    for (const bad of ["", "00000000000", "123456789012"]) expect(() => buildWriteOffPayload({ collection: COLLECTION, nossoNumero: bad })).toThrow("Nosso número inválido");
  });

  it("exemplos do sandbox: o texto exato da Collection (CRLF, 4 espaços); a consulta com os nossos números que o simulador conhece (em aberto, pago e baixado)", () => {
    const consulta = (nosso: number) =>
      `{\r\n    "contaProduto": 38610041000,\r\n    "controleCpfCnpjUsuario": 38,\r\n    "cpfCnpjUsuario": 68542653,\r\n    "filialCnpjUsuario": 1018,\r\n    "idProduto": 9,\r\n    "nomePersonalizado": "",\r\n    "nossoNumero": ${nosso},\r\n    "seqTitulo": 0,\r\n    "status": 0\r\n}`;
    // A Collection traz 970039324, que o simulador recusa (422 de 10/12/2026): ele conhece 974439324 (o do manual), 33360000086 e 1.
    expect(SANDBOX_TITLE_EXAMPLES.consulta.body).toBe(consulta(974439324));
    expect(SANDBOX_TITLE_EXAMPLES.consultaPaga.body).toBe(consulta(33360000086));
    expect(SANDBOX_TITLE_EXAMPLES.consultaBaixada.body).toBe(consulta(1));
    expect([SANDBOX_TITLE_EXAMPLES.consulta, SANDBOX_TITLE_EXAMPLES.consultaPaga, SANDBOX_TITLE_EXAMPLES.consultaBaixada].map((e) => [e.nossoNumero, e.expected])).toEqual([
      ["974439324", "aberto"],
      ["33360000086", "pago"],
      ["1", "baixado"],
    ]);
    expect(SANDBOX_TITLE_EXAMPLES.lista.body).toBe(
      '{\r\n    "cpfCnpj": {\r\n        "cpfCnpj": 114383908,\r\n        "filial": 0,\r\n        "controle": 7\r\n    },\r\n    "produto": 9,\r\n    "negociacao": 28560230114,\r\n    "dataMovimentoDe": 0,\r\n    "dataMovimentoAte": 0,\r\n    "dataPagamentoDe": 14092017,\r\n    "dataPagamentoAte": 15092025,\r\n    "origemPagamento": 0,\r\n    "valorTituloDe": 0,\r\n    "valorTituloAte": 0,\r\n    "paginaAnterior": 0\r\n}',
    );
    expect(SANDBOX_TITLE_EXAMPLES.baixa.body).toBe(
      '{\r\n    "cpfCnpj": {\r\n        "cpfCnpj": "1234567",\r\n        "filial": "1",\r\n        "controle": "99"\r\n    },\r\n    "produto": 9,\r\n    "negociacao": 28560222654,\r\n    "nossoNumero": "50150001462",\r\n    "sequencia": 0,\r\n    "codigoBaixa": 57\r\n}',
    );
    // O pedido que o INTEROS monta em produção é o mesmo JSON dos três exemplos.
    for (const ex of [SANDBOX_TITLE_EXAMPLES.consulta, SANDBOX_TITLE_EXAMPLES.consultaPaga, SANDBOX_TITLE_EXAMPLES.consultaBaixada]) {
      expect(JSON.parse(ex.body)).toEqual(buildConsultaPayload({ collection: COLLECTION, nossoNumero: ex.nossoNumero }));
    }
  });
});

describe("Consulta, lista de pagos e baixa: respostas", () => {
  it("datas em qualquer dos formatos do banco; vazio, zero ou data impossível ficam de fora", () => {
    expect(bankDateKey("20/06/2025")).toBe("2025-06-20");
    expect(bankDateKey("20.06.2025")).toBe("2025-06-20");
    expect(bankDateKey("20032025")).toBe("2025-03-20");
    expect(bankDateKey(22052025)).toBe("2025-05-22");
    expect(bankDateKey(1062017)).toBe("2017-06-01");
    expect(bankDateKey("2024-08-23-14.58.13.290548")).toBe("2024-08-23");
    expect(bankDateKey("20250620")).toBe("2025-06-20");
    for (const none of [0, "", "0", "00000000", null, undefined, "31/02/2025", "99999999", "abc"]) expect(bankDateKey(none)).toBeUndefined();
    expect(bankDateNumber("2025-06-01")).toBe(1062025);
    expect(nossoNumero11(970039324)).toBe("00970039324");
  });

  it("consulta do exemplo do manual: a vencer, R$ 60,00, vence 20/06/2025, pagável até 11/07/2025, com linha digitável e Pix; sem pagamento", () => {
    const c = parseTitleConsultation(MANUAL_CONSULTA_RESPONSE, "974439324");
    expect(c).toEqual({
      nossoNumero: "00974439324",
      statusCode: 1,
      statusText: "A VENCER / VENCIDO",
      situation: "aberto",
      seuNumero: "TESTEDEV",
      amountCents: 6000,
      dueDate: "2025-06-20",
      // "dataLimitePgt": a data-limite para pagamento (2b-2d-3).
      paymentDeadline: "2025-07-11",
      linhaDigitavel: "23793.86101 90097.003934 24004.100004 3 11180000006000",
      codigoBarras: linhaDigitavelToBarcode("23793.86101 90097.003934 24004.100004 3 11180000006000"),
      pixCopiaECola: "00020101021226930014BR...",
    });
  });

  it("consulta de título pago: valor e data do pagamento; sem o texto da situação, o da tabela do manual", () => {
    const noText = Object.fromEntries(Object.entries(MANUAL_CONSULTA_RESPONSE).filter(([key]) => key !== "status"));
    const c = parseTitleConsultation({ ...noText, codStatus: 61, vlrPagto: 6150, dtPagto: "21062025" }, "974439324");
    expect(c).toMatchObject({ statusCode: 61, statusText: "PAGO", situation: "pago", paidCents: 6150, paidAt: "2025-06-21" });
  });

  it("consulta recusada: a mensagem do banco (sem a situação do título não há consulta)", () => {
    expect(() => parseTitleConsultation({ status: 400, mensagem: "Parâmetros informados inválidos", causa: "CBTT0552 - TITULO INEXISTENTE PARA O CONTRATO INFORMADO" }, "1")).toThrow(
      "O Bradesco recusou a consulta (400): Parâmetros informados inválidos · CBTT0552 - TITULO INEXISTENTE PARA O CONTRATO INFORMADO",
    );
    expect(() => parseTitleConsultation({ codStatus: 0 }, "1")).toThrow("sem a situação do título");
    // Mensagem de sucesso sem a situação não é recusa.
    expect(() => parseTitleConsultation({ codMensagem: "CBTT0000", mensagem: "OPERAÇÃO REALIZADA COM SUCESSO" }, "1")).toThrow(/^O Bradesco respondeu a consulta sem a situação do título$/);
    expect(() => parseTitleConsultation("erro", "1")).toThrow("sem a situação do título");
  });

  it("lista de pagos do exemplo do manual: os 4 títulos, com valores, datas, Pix e TXID; fim da consulta", () => {
    const page = parsePaidTitlesPage(MANUAL_LIST_RESPONSE);
    expect(page).toMatchObject({ page: 1, more: false });
    expect(page.titles).toHaveLength(4);
    expect(page.titles[0]).toEqual({
      nossoNumero: "17080004198",
      seuNumero: "17080004198",
      dueDate: "2017-06-01",
      paidAt: "2017-06-14",
      creditAt: "2017-06-21",
      amountCents: 211398,
      paidCents: 214387,
      viaPix: false,
      channel: "COMPENSACAO ELETRONI",
      paymentSequence: 200,
    });
    expect(page.titles[2]).toMatchObject({ nossoNumero: "17124005843", viaPix: true, txid: "20250624237093861004100000000027896" });
  });

  it("lista de pagos: nomes da tabela do manual (Pagina, IndicadorMaisPaginas) e o aviso de mais páginas; lista vazia; recusa", () => {
    expect(parsePaidTitlesPage({ status: 200, Pagina: 2, IndicadorMaisPaginas: "S", titulos: [] })).toEqual({ titles: [], page: 2, more: true });
    expect(parsePaidTitlesPage({ status: 200, causa: "CBTT0018 - CONSULTA EFETUADA. EXISTEM MAIS INFORMAÇÕES A SEREM DEMONSTRADAS", pagina: 1, titulos: [] })).toMatchObject({ more: true });
    const empty = { status: 400, mensagem: "Parâmetros informados inválidos", causa: "CBTT0157 - SOLICITACAO INEXISTENTE" };
    expect(isEmptyPaidList(empty)).toBe(true);
    expect(parsePaidTitlesPage(empty)).toEqual({ titles: [], page: 0, more: false });
    // Produção, 29/12/2026 (HTTP 412, nenhum boleto pago no período): "não há dados" é lista vazia, em qualquer formato.
    const noData = { status: 412, mensagem: "Falha ao atender a requisição.", causa: "CBTT0021 - NÃO HÁ DADOS PARA ESTA PESQUISA" };
    expect(isEmptyPaidList(noData)).toBe(true);
    expect(parsePaidTitlesPage(noData)).toEqual({ titles: [], page: 0, more: false });
    expect(isEmptyPaidList({ mensagem: "Falha ao atender a requisição.", listaErros: [{ codigoErro: "CBTT0021", descricaoErro: "NÃO HÁ DADOS PARA ESTA PESQUISA" }] }, 412)).toBe(true);
    expect(isEmptyPaidList("CBTT0021 - NAO HA DADOS PARA ESTA PESQUISA", 412)).toBe(true);
    // Só com 412: com outro status (ou sem status), o CBTT0021 continua erro.
    expect(isEmptyPaidList({ causa: "CBTT0021 - NÃO HÁ DADOS PARA ESTA PESQUISA" }, 400)).toBe(false);
    expect(isEmptyPaidList("CBTT0021 - NAO HA DADOS PARA ESTA PESQUISA")).toBe(false);
    expect(() => parsePaidTitlesPage({ status: 400, causa: "CBTT0021 - NÃO HÁ DADOS PARA ESTA PESQUISA" })).toThrow("O Bradesco recusou a lista de pagos (400)");
    expect(isEmptyPaidList({ status: 400, causa: "CBTT0558 - DATA INICIAL MAIOR QUE DATA FINAL" })).toBe(false);
    expect(() => parsePaidTitlesPage({ status: 400, causa: "CBTT0558 - DATA INICIAL MAIOR QUE DATA FINAL" })).toThrow("O Bradesco recusou a lista de pagos (400): CBTT0558 - DATA INICIAL MAIOR QUE DATA FINAL");
    // Título sem nosso número não entra.
    expect(parsePaidTitlesPage({ status: 200, titulos: [{ valorPagamento: 100 }] }).titles).toEqual([]);
  });

  it("lista de pagos sem a lista de títulos: só é vazia quando o banco diz zero títulos; o resto é erro, nunca \"ninguém pagou\"", () => {
    expect(parsePaidTitlesPage({ status: 200, pagina: 1, qtdeTitulos: 0 })).toEqual({ titles: [], page: 1, more: false });
    expect(() => parsePaidTitlesPage({ status: 200, mensagem: "Operação realizada com sucesso." })).toThrow(/^O Bradesco respondeu a lista de pagos sem a lista de títulos$/);
    expect(() => parsePaidTitlesPage({ status: 200, causa: "CBTT0005 - FIM DE CONSULTA" })).toThrow("sem a lista de títulos: CBTT0005 - FIM DE CONSULTA");
    expect(() => parsePaidTitlesPage("")).toThrow("sem a lista de títulos");
    expect(() => parsePaidTitlesPage({ status: 200, titulos: "4 títulos" })).toThrow("sem a lista de títulos");
  });

  it("baixa do exemplo do manual: situação 57 (antes 1) e a mensagem CBTT0532 confirmam; sem confirmação, não", () => {
    const w = parseTitleWriteOff(MANUAL_BAIXA_RESPONSE);
    expect(w).toEqual({ statusCode: 57, previousStatusCode: 1, requestedAt: "2024-08-23-14.58.13.290548", message: "CBTT0532 - SOLICITACAO DE BAIXA EFETUADA" });
    expect(writeOffConfirmed(w)).toBe(true);
    // "dados" como lista (a tabela do manual diz que é um array).
    expect(parseTitleWriteOff({ status: 200, dados: [{ status: 57, statusAnterior: 13 }] })).toMatchObject({ statusCode: 57, previousStatusCode: 13 });
    expect(writeOffConfirmed(parseTitleWriteOff({ status: 200, mensagem: "OK" }))).toBe(false);
    expect(() => parseTitleWriteOff({ status: 400, mensagem: "CBTT0931 - STATUS DO TITULO INVALIDO" })).toThrow("O Bradesco recusou a baixa (400): CBTT0931 - STATUS DO TITULO INVALIDO");
  });

  it("situação do banco para a cobrança: só pago dá baixa; pagamento vinculado espera; baixado não recebe mais; o resto se confere", () => {
    expect([1, 99].map(titleSituation)).toEqual(["aberto", "aberto"]);
    expect([2, 3, 5, 14, 15, 16, 17, 18].every((c) => titleSituation(c) === "processando")).toBe(true);
    expect([13, 51, 61, 62].every((c) => titleSituation(c) === "pago")).toBe(true);
    expect([11, 52, 53, 54, 55, 57, 98].every((c) => titleSituation(c) === "baixado")).toBe(true);
    expect([4, 6, 30, 33, 56, 58, 60, 66, 68, 70, 0, 42, 100].every((c) => titleSituation(c) === "verificar")).toBe(true);
    expect(titleSituation(undefined)).toBe("verificar");
    expect(SITUATION_CHARGE_STATUS).toEqual({ aberto: "pendente", processando: "pendente", pago: "pago", baixado: "cancelado", verificar: "desconhecido" });
    expect(titleStatusLabel(57)).toBe("CONFORME SEU PEDIDO");
    expect(titleStatusLabel(42)).toBe("situação 42 (fora da tabela do manual)");
    expect(titleStatusLabel(1, "A VENCER/VENCIDO")).toBe("A VENCER/VENCIDO");
  });
});

describe("Adaptador do Bradesco (sem rede): consulta, baixa e lista de pagos", () => {
  // As funções de chamada são substituídas: nenhuma chamada sai para a rede.
  const fakeDeps = {} as CobrancaDeps;
  const BILLING = { id: "bill_ct1_m3", provider: "bradesco", externalId: "00970021236" };
  const title = (over: Partial<TitleConsultation> = {}): TitleConsultation => ({ nossoNumero: "00970021236", statusCode: 1, statusText: "A VENCER / VENCIDO", situation: "aberto", ...over });

  it("só o boleto emitido pelo INTEROS no Bradesco (provedor e nosso número)", () => {
    expect(bradescoTitleRef(BILLING, COLLECTION)).toEqual({ collection: COLLECTION, nossoNumero: "00970021236" });
    expect(bradescoTitleRef({ id: "b", provider: "bradesco", boleto: { nossoNumero: "123" } }, COLLECTION).nossoNumero).toBe("123");
    expect(() => bradescoTitleRef({ id: "b", provider: "manual", externalId: "1" }, COLLECTION)).toThrow("não tem boleto emitido pelo INTEROS no Bradesco");
    expect(() => bradescoTitleRef({ id: "b", provider: "bradesco" }, COLLECTION)).toThrow("não tem boleto emitido pelo INTEROS no Bradesco");
  });

  it("situação da cobrança pela consulta: pagamento só com 'pago', com o valor e a data que o banco informar; o id do pagamento é o nosso número", () => {
    expect(chargeDetailFromConsultation(title())).toEqual({ status: "pendente", providerStatus: "A VENCER / VENCIDO" });
    expect(chargeDetailFromConsultation(title({ statusCode: 61, statusText: "PAGO", situation: "pago", paidCents: 6150, paidAt: "2026-12-10" }))).toEqual({
      status: "pago",
      providerStatus: "PAGO",
      externalPaymentId: "00970021236",
      paidAmount: 61.5,
      paidAt: "2026-12-10",
    });
    // Pago sem valor e data na consulta: não inventa (quem concilia usa a lista de pagos).
    expect(chargeDetailFromConsultation(title({ statusCode: 13, statusText: "PAGO NO DIA", situation: "pago" }))).toEqual({ status: "pago", providerStatus: "PAGO NO DIA", externalPaymentId: "00970021236" });
    expect(chargeDetailFromConsultation(title({ statusCode: 2, situation: "processando", paidCents: 100 }))).toMatchObject({ status: "pendente" });
    expect(chargeDetailFromConsultation(title({ statusCode: 57, situation: "baixado" })).status).toBe("cancelado");
    expect(chargeDetailFromConsultation(title({ statusCode: 58, situation: "verificar" })).status).toBe("desconhecido");
  });

  it("boleto baixado pelo banco (2b-2d-3): a data-limite para pagamento vai junto; a data da baixa, só no baixado", () => {
    expect(chargeDetailFromConsultation(title({ paymentDeadline: "2026-12-31" }))).toEqual({ status: "pendente", providerStatus: "A VENCER / VENCIDO", paymentDeadline: "2026-12-31" });
    expect(chargeDetailFromConsultation(title({ statusCode: 53, statusText: "BAIXADO POR DECURSO DE PRAZO", situation: "baixado", paymentDeadline: "2026-12-31", writtenOffAt: "2027-01-01" }))).toEqual({
      status: "cancelado",
      providerStatus: "BAIXADO POR DECURSO DE PRAZO",
      paymentDeadline: "2026-12-31",
      writtenOffAt: "2027-01-01",
    });
    expect(chargeDetailFromConsultation(title({ writtenOffAt: "2027-01-01" }))).toEqual({ status: "pendente", providerStatus: "A VENCER / VENCIDO" });
    // Data zerada ou ausente: sem data-limite (a conciliação consulta de novo no dia seguinte).
    const noText = Object.fromEntries(Object.entries(MANUAL_CONSULTA_RESPONSE).filter(([key]) => key !== "dataLimitePgt"));
    expect(parseTitleConsultation(noText, "974439324").paymentDeadline).toBeUndefined();
    expect(parseTitleConsultation({ ...MANUAL_CONSULTA_RESPONSE, dataLimitePgt: 0 }, "974439324").paymentDeadline).toBeUndefined();
    expect(parseTitleConsultation({ ...MANUAL_CONSULTA_RESPONSE, codStatus: 53, dataLimitePgt: "31122026", dtBaixa: "01.01.2027" }, "974439324")).toMatchObject({
      situation: "baixado",
      paymentDeadline: "2026-12-31",
      writtenOffAt: "2027-01-01",
    });
  });

  it("lista de pagos → pagamentos do provedor (2b-2c-2): o nosso número é o id da cobrança e do pagamento; o boleto repetido entra uma vez", () => {
    // Só a multa e os juros saem dos dados do contrato de cobrança.
    const charges = lateChargesOf({ ...COLLECTION, finePct: 2, interestMonthPct: 1 });
    expect(charges).toEqual({ finePct: 2, interestMonthPct: 1 });
    const r = providerPaymentsFromTitles({
      titles: [
        { nossoNumero: "00970021236", paidCents: 6150, paidAt: "2026-12-09", amountCents: 6000, viaPix: true },
        { nossoNumero: "00970021236", paidCents: 6150, paidAt: "2026-12-09", viaPix: false, paymentSequence: 2 },
        { nossoNumero: "00000000001", viaPix: false },
      ],
      complete: false,
      charges,
    });
    expect(r).toEqual({
      payments: [
        { externalId: "00970021236", externalPaymentId: "00970021236", paidAmount: 61.5, paidAt: "2026-12-09" },
        // Sem valor e data: a conciliação usa o valor da cobrança e o dia de hoje.
        { externalId: "00000000001", externalPaymentId: "00000000001" },
      ],
      complete: false,
      charges,
    });
  });

  it("consulta: manda o pedido montado com o nosso número da cobrança", async () => {
    const sent: { payload: string; nosso: string }[] = [];
    const r = await consultBradescoTitle(BILLING, COLLECTION, { cobranca: fakeDeps, consult: async (_d, payload, nosso) => (sent.push({ payload, nosso }), title()) });
    expect(r.situation).toBe("aberto");
    expect(sent).toEqual([{ payload: JSON.stringify(buildConsultaPayload({ collection: COLLECTION, nossoNumero: "00970021236" })), nosso: "00970021236" }]);
  });

  it("baixa aceita: ok, sem consultar", async () => {
    const calls: string[] = [];
    const r = await writeOffBradescoTitle(BILLING, COLLECTION, {
      cobranca: fakeDeps,
      writeOff: async (_d, payload) => (calls.push(`baixa ${JSON.parse(payload).codigoBaixa}`), { statusCode: 57, previousStatusCode: 1 }),
      consult: async () => (calls.push("consulta"), title()),
    });
    expect(r).toEqual({ ok: true, message: "boleto baixado no Bradesco, nosso número 00970021236" });
    expect(calls).toEqual(["baixa 57"]);
  });

  it("baixa recusada: a consulta diz o que houve — já pago (não cancelar), pagamento em processamento, já baixado (ok) ou em aberto (falhou)", async () => {
    const refused = async () => {
      throw new BradescoError("O Bradesco recusou (400): CBTT0931 - STATUS DO TITULO INVALIDO", "resposta", 400);
    };
    const paid = await writeOffBradescoTitle(BILLING, COLLECTION, { cobranca: fakeDeps, writeOff: refused, consult: async () => title({ statusCode: 61, statusText: "PAGO", situation: "pago", paidCents: 24990, paidAt: "2026-12-05" }) });
    // O valor formatado usa espaço não separável depois do "R$".
    expect({ ...paid, message: (paid.message ?? "").replace(/\s/g, " ") }).toEqual({ ok: false, alreadyPaid: true, message: "o cliente já pagou este boleto no Bradesco (R$ 249,90 em 05/12/2026), nosso número 00970021236" });

    const processing = await writeOffBradescoTitle(BILLING, COLLECTION, { cobranca: fakeDeps, writeOff: refused, consult: async () => title({ statusCode: 2, statusText: "COM PAGAMENTO VINCULADO", situation: "processando" }) });
    expect(processing).toMatchObject({ ok: false, alreadyPaid: true });
    expect(processing.message).toBe("o boleto tem pagamento em processamento no Bradesco (COM PAGAMENTO VINCULADO), nosso número 00970021236");

    const done = await writeOffBradescoTitle(BILLING, COLLECTION, { cobranca: fakeDeps, writeOff: refused, consult: async () => title({ statusCode: 53, statusText: "POR DECURSO DE PRAZO", situation: "baixado" }) });
    expect(done).toEqual({ ok: true, message: "o boleto já estava baixado no Bradesco (POR DECURSO DE PRAZO), nosso número 00970021236" });

    const open = await writeOffBradescoTitle(BILLING, COLLECTION, { cobranca: fakeDeps, writeOff: refused, consult: async () => title() });
    expect(open).toEqual({ ok: false, message: "O Bradesco recusou (400): CBTT0931 - STATUS DO TITULO INVALIDO Situação no banco: A VENCER / VENCIDO. Confira no Net Empresa o boleto de nosso número 00970021236." });
  });

  it("baixa sem resposta conclusiva: confirmada pela consulta, ou a dúvida vai escrita (consulta que também falha)", async () => {
    const uncertain = async () => {
      throw new BradescoUncertainError("A conexão com o Bradesco caiu depois do envio do pedido de baixa, sem resposta.", "rede");
    };
    const confirmed = await writeOffBradescoTitle(BILLING, COLLECTION, { cobranca: fakeDeps, writeOff: uncertain, consult: async () => title({ statusCode: 57, statusText: "CONFORME SEU PEDIDO", situation: "baixado" }) });
    expect(confirmed).toMatchObject({ ok: true });

    const unknown = await writeOffBradescoTitle(BILLING, COLLECTION, {
      cobranca: fakeDeps,
      writeOff: uncertain,
      consult: async () => {
        throw new BradescoError("Falha de rede", "rede");
      },
    });
    expect(unknown).toEqual({
      ok: false,
      message: "A conexão com o Bradesco caiu depois do envio do pedido de baixa, sem resposta. Não dá para saber se a baixa foi feita. Confira no Net Empresa o boleto de nosso número 00970021236.",
    });
  });

  it("lista de pagos: até 60 dias atrás; a data final não passa de hoje; cada página leva a página anterior", async () => {
    const pages: number[] = [];
    const ok = await listBradescoPaidTitles(COLLECTION, { from: "2026-11-30", to: "2026-12-31" }, "2026-12-09", {
      cobranca: fakeDeps,
      list: async (_d, payloadFor) => {
        for (const previous of [0, 1]) {
          const body = JSON.parse(payloadFor(previous));
          pages.push(body.paginaAnterior);
          expect(body).toMatchObject({ dataPagamentoDe: 30112026, dataPagamentoAte: 9122026 });
        }
        return { titles: [], complete: true };
      },
    });
    expect(ok).toEqual({ titles: [], complete: true });
    expect(pages).toEqual([0, 1]);
    const never = { cobranca: fakeDeps, list: async () => ({ titles: [], complete: true }) };
    await expect(listBradescoPaidTitles(COLLECTION, { from: "2026-10-09", to: "2026-12-09" }, "2026-12-09", never)).rejects.toThrow("alcança só os últimos 60 dias");
    await expect(listBradescoPaidTitles(COLLECTION, { from: "2026-12-10", to: "2026-12-12" }, "2026-12-09", never)).rejects.toThrow("depois da final");
  });
});

describe("Boleto achado no Net Empresa (2b-2c-2d): consulta pelo nosso número e confere com a cobrança", () => {
  const fakeDeps = {} as CobrancaDeps;
  // Linha digitável do exemplo do manual: agência 3861, carteira 09, nosso número 00970039324, conta 41000, R$ 60,00,
  // vence 20/06/2025 (a conta e a carteira são as do contrato de cobrança deste arquivo).
  const LD = "23793.86101 90097.003934 24004.100004 3 11180000006000";
  const NOSSO = "00970039324";
  const SETTINGS = { ...COLLECTION, finePct: 2, interestMonthPct: 1 } as BankCollectionSettings;
  const BILL = { id: "bill_ct1_m3", type: "mensalidade" as const, installment: 3, amount: 60, dueDate: "2025-06-20" };
  const REF = "CT-2025-0001-M3";
  const NOW = new Date("2025-06-01T15:00:00Z");
  const clean = (texts: string[]) => texts.map((t) => t.replace(/\s/g, " "));

  function find(over: Partial<TitleConsultation> = {}, typed = "970039324") {
    const sent: { payload: string; nosso: string }[] = [];
    const run = findBradescoTitleForBilling({ billing: BILL, contractNumber: "CT-2025-0001", settings: SETTINGS, now: NOW }, typed, {
      cobranca: fakeDeps,
      consult: async (_d, payload, nosso) => {
        sent.push({ payload, nosso });
        return { nossoNumero: nosso, statusCode: 1, statusText: "A VENCER / VENCIDO", situation: "aberto", seuNumero: REF, amountCents: 6000, dueDate: "2025-06-20", linhaDigitavel: LD, codigoBarras: linhaDigitavelToBarcode(LD), ...over };
      },
    });
    return { run, sent };
  }

  it("confere (seu número, valor, vencimento, conta e carteira): devolve o boleto para gravar; sem o Pix na consulta, com aviso", async () => {
    const { run, sent } = find();
    expect(await run).toEqual({
      charge: {
        provider: "bradesco",
        externalId: NOSSO,
        status: "pendente",
        boleto: { linhaDigitavel: LD, nossoNumero: NOSSO, codigoBarras: linhaDigitavelToBarcode(LD), emitidoEm: NOW.toISOString(), banco: "Bradesco" },
        warnings: ["A consulta do banco não trouxe o Pix copia e cola deste boleto: ele vale pelo código de barras."],
      },
      detail: { status: "pendente", providerStatus: "A VENCER / VENCIDO", charges: { finePct: 2, interestMonthPct: 1 } },
      problems: [],
    });
    // A consulta vai com o nosso número completo (11 dígitos) e o contrato de cobrança.
    expect(sent).toEqual([{ payload: JSON.stringify(buildConsultaPayload({ collection: SETTINGS, nossoNumero: NOSSO })), nosso: NOSSO }]);
    // Como aparece no Net Empresa (com pontos, traço ou espaços) e o seu número em minúsculas: o mesmo boleto.
    expect((await find({ seuNumero: "ct-2025-0001-m3 " }, " 0097003932-4 ").run).problems).toEqual([]);
  });

  it("boleto já pago: devolve o pagamento da consulta (a baixa fica com quem chama)", async () => {
    const r = await find({ statusCode: 61, statusText: "PAGO", situation: "pago", paidCents: 6000, paidAt: "2025-06-18" }).run;
    expect(r.problems).toEqual([]);
    expect(r.charge.status).toBe("pendente");
    expect(r.detail).toEqual({ status: "pago", providerStatus: "PAGO", externalPaymentId: NOSSO, paidAmount: 60, paidAt: "2025-06-18", charges: { finePct: 2, interestMonthPct: 1 } });
  });

  it("não confere: diz o que não bate e não devolve os dados do boleto", async () => {
    const problems = async (over: Partial<TitleConsultation>, typed?: string) => {
      const r = await find(over, typed).run;
      expect(r.charge).toEqual({ provider: "bradesco", externalId: r.charge.externalId, status: "desconhecido" });
      return clean(r.problems);
    };
    // O seu número é o que garante que o boleto é desta cobrança, e não de outra com o mesmo valor e vencimento.
    expect(await problems({ seuNumero: "CT-2025-0001-M4" })).toEqual(["O seu número do boleto (CT-2025-0001-M4) não é o desta cobrança (CT-2025-0001-M3)"]);
    expect(await problems({ seuNumero: undefined })).toEqual(["O banco não informou o seu número do boleto: não dá para garantir que ele é desta cobrança"]);
    expect(await problems({ amountCents: 6100 })).toEqual(["O valor do boleto (R$ 61,00) é diferente do da cobrança (R$ 60,00)"]);
    expect(await problems({ dueDate: "2025-06-21" })).toEqual(["O vencimento do boleto (21/06/2025) é diferente do da cobrança (20/06/2025)"]);
    expect(await problems({ statusCode: 57, statusText: "BAIXADO CONFORME SEU PEDIDO", situation: "baixado" })).toEqual([
      "O boleto está baixado no banco (BAIXADO CONFORME SEU PEDIDO) e não recebe mais pagamento",
    ]);
    expect(await problems({ statusCode: 58, statusText: "PROTESTADO", situation: "verificar" })).toEqual(["O banco informou uma situação que o INTEROS não sabe ler (PROTESTADO)"]);
    expect(await problems({ linhaDigitavel: undefined, codigoBarras: undefined })).toEqual(["O banco não devolveu a linha digitável do boleto na consulta"]);
    // O código de barras é de outro nosso número, ou o Pix não confere: a conferência do registro vale aqui também.
    expect(await problems({}, "970039325")).toEqual(["O nosso número no código de barras (00970039324) é diferente do devolvido pelo banco (00970039325)"]);
    expect(await problems({ pixCopiaECola: "00020101021226930014BR..." })).toEqual(["O código de conferência (CRC) do Pix copia e cola não confere"]);
  });

  it("nosso número que não é número (ou com mais de 11 dígitos): recusa sem consultar", async () => {
    for (const typed of ["abc", "", "123456789012"]) {
      const { run, sent } = find({}, typed);
      await expect(run).rejects.toThrow("Informe o nosso número do boleto como aparece no Net Empresa (até 11 dígitos)");
      expect(sent).toEqual([]);
    }
  });
});
