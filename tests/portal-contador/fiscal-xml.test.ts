/** Leitor de XML fiscal do XMLInter (src/domain/partners/fiscal-xml.ts). Puro, com notas inventadas. */
import { describe, expect, it } from "vitest";
import { accessKeyDigit, keyInfo, keysIn, readKeys } from "../../src/domain/partners/fiscal-keys";
import {
  XmlProblem,
  centsOf,
  dayOf,
  decodeXml,
  readFiscalXml,
  readXmlDetails,
  type XmlEventDoc,
  type XmlNoteDoc,
  type XmlVoidDoc,
} from "../../src/domain/partners/fiscal-xml";
import {
  accessKey,
  cityServicesXml,
  cteXml,
  eventXml,
  nationalServiceEventXml,
  nationalServiceXml,
  nfeXml,
  serviceKey,
  voidXml,
  type SampleNote,
} from "../../scripts/seed/fiscal-samples";

const MARKET = { doc: "11222333000181", name: "Mercado São José & Filhos" };
const CLINIC = { doc: "11444777000161", name: "Clínica Vida" };
const CARRIER = { doc: "19131243000197", name: "Transportes Cariri" };
const FARMER = { doc: "52998224725", name: "José Produtor" };

const only = (xml: string) => {
  const { pieces, refused } = readFiscalXml(xml);
  expect(refused).toEqual([]);
  expect(pieces).toHaveLength(1);
  return pieces[0].doc;
};
const note = (xml: string) => only(xml) as XmlNoteDoc;
const event = (xml: string) => only(xml) as XmlEventDoc;
const reasons = (xml: string) => {
  const { pieces, refused } = readFiscalXml(xml);
  expect(pieces).toEqual([]);
  return refused.map((r) => r.reason);
};
const problem = (xml: string) => {
  try {
    readFiscalXml(xml);
  } catch (error) {
    if (error instanceof XmlProblem) return error.message;
    throw error;
  }
  return null;
};
const SALE: SampleNote = { issuer: MARKET, recipient: CLINIC, number: 120, on: "2026-11-12", total: 1234.56, taxes: { vICMS: 222.22, vPIS: 8.02 } };

describe("NF-e e NFC-e", () => {
  it("lê a nota autorizada", () => {
    const key = accessKey(SALE);
    expect(note(nfeXml(SALE))).toEqual({
      type: "nota",
      kind: "nfe",
      id: key,
      key,
      model: "55",
      serie: "1",
      number: 120,
      issuedOn: "2026-11-12",
      month: "2026-11",
      issuer: { doc: MARKET.doc, name: MARKET.name },
      recipient: { doc: CLINIC.doc, name: CLINIC.name },
      others: [],
      nature: "Venda de mercadoria",
      cfops: ["5102"],
      total: 123456,
      taxes: { icms: 22222, pis: 802 },
      status: "autorizada",
      protocol: "123260000000120",
    });
  });

  it("separa NFC-e, nota de entrada e devolução", () => {
    expect(note(nfeXml({ ...SALE, model: 65, recipient: undefined }))).toMatchObject({ kind: "nfce", model: "65" });
    expect(note(nfeXml({ ...SALE, entry: true })).entry).toBe(true);
    expect(note(nfeXml({ ...SALE, purpose: 4 })).purpose).toBe("devolucao");
    expect(note(nfeXml(SALE))).not.toHaveProperty("purpose");
  });

  it("lê o desconto e os impostos que nem toda nota tem", () => {
    const xml = nfeXml({ ...SALE, discount: 100, taxes: { vICMS: 10, vICMSUFDest: 86.43, vFCP: 1, vFCPUFDest: 2, vFCPST: 3, vICMSMono: 4, vICMSMonoReten: 5, vII: 13.92 } });
    expect(note(xml)).toMatchObject({ total: 123456, discount: 10000, taxes: { icms: 1000, difal: 8643, fcp: 600, mono: 900, ii: 1392 } });
    expect(note(nfeXml(SALE))).not.toHaveProperty("discount");
  });

  it("soma o PIS e a COFINS da mercadoria e do serviço na nota que tem os dois", () => {
    const xml = nfeXml({ ...SALE, taxes: { vICMS: 90, vPIS: 8.25, vCOFINS: 38 }, services: { vISS: 25, vPIS: 8.25, vCOFINS: 38 } });
    expect(note(xml).taxes).toEqual({ icms: 9000, pis: 1650, cofins: 7600, iss: 2500 });
  });

  it("tira o modelo, a série e o número da chave, e não do que o arquivo escreve à parte", () => {
    const strange = nfeXml(SALE).replace("<mod>55</mod><serie>1</serie><nNF>120</nNF>", "<mod>5/5</mod><serie>../9</serie><nNF>7</nNF>").replace("<finNFe>1</finNFe>", "<finNFe>constructor</finNFe>");
    expect(note(strange)).toMatchObject({ model: "55", serie: "1", number: 120 });
    expect(note(strange)).not.toHaveProperty("purpose");
  });

  it("corta o protocolo e tira os caracteres de controle", () => {
    const xml = nfeXml(SALE).replace("123260000000120", `1\u0085${"9".repeat(5000)}`);
    expect(note(xml).protocol).toBe(`1 ${"9".repeat(38)}`);
  });

  it("diz a situação pela resposta da Sefaz", () => {
    const status = (answer: string | null) => note(nfeXml({ ...SALE, answer })).status;
    expect(status("100")).toBe("autorizada");
    expect(status("150")).toBe("autorizada");
    expect(status("101")).toBe("cancelada");
    expect(status("302")).toBe("denegada");
    expect(status(null)).toBe("sem-autorizacao");
  });

  it("recusa a nota rejeitada e a de teste, com o motivo", () => {
    expect(reasons(nfeXml({ ...SALE, answer: "539" }))).toEqual(["A Sefaz recusou esta nota: Resposta da Sefaz."]);
    expect(reasons(nfeXml({ ...SALE, environment: 2 }))).toEqual(["É uma nota de teste (homologação), sem valor fiscal."]);
  });

  it("não aceita como autorização a resposta de outra nota, e aponta a que é de outra versão", () => {
    const other = nfeXml({ ...SALE, number: 121 });
    const swapped = nfeXml(SALE).replace(/<protNFe[\s\S]*<\/protNFe>/, /<protNFe[\s\S]*<\/protNFe>/.exec(other)![0]);
    expect(note(swapped).status).toBe("sem-autorizacao");
    expect(note(nfeXml({ ...SALE, otherDigest: true }))).toMatchObject({ status: "autorizada", mismatch: true });
  });

  it("recusa a chave com o dígito errado, mas aceita CNPJ com letras", () => {
    const key = accessKey(SALE);
    expect(reasons(nfeXml(SALE).replaceAll(key, key.slice(0, 43) + ((Number(key[43]) + 1) % 10)))).toEqual(["A chave de acesso da nota não confere."]);
    const letters = { doc: "12ABC34501DE35", name: "Empresa Nova" };
    expect(note(nfeXml({ ...SALE, issuer: letters })).issuer.doc).toBe("12ABC34501DE35");
  });

  it("reconhece o produtor rural que emite com CPF", () => {
    const sale = { ...SALE, issuer: FARMER, serie: 920 };
    expect(note(nfeXml(sale)).issuer).toEqual({ doc: FARMER.doc, name: FARMER.name });
    expect(keyInfo(accessKey(sale))!.issuer).toBe(FARMER.doc);
  });

  it("fica com o dia escrito na nota, sem converter o fuso", () => {
    expect(note(nfeXml({ ...SALE, on: "2026-11-30" }).replace("T10:15:00-03:00", "T23:50:00-05:00"))).toMatchObject({ issuedOn: "2026-11-30", month: "2026-11" });
  });

  it("lê com prefixo, com outras maiúsculas e com espaço em volta", () => {
    const prefixed = nfeXml(SALE)
      .replace(/<(\/?)(\w)/g, "<$1n:$2")
      .replace(/xmlns="http:\/\/www.portalfiscal/g, 'xmlns:n="http://www.portalfiscal')
      .replace(/ xmlns="http:\/\/www.w3.org[^"]*"/, "");
    expect(note(prefixed).total).toBe(123456);
    expect(note(nfeXml(SALE).replace(/nfeProc/g, "NfeProc").replace(/ICMSTot/g, "IcmsTot")).total).toBe(123456);
    expect(note(`\uFEFF\r\n ${nfeXml(SALE)}\u0000\r\n`).number).toBe(120);
  });
});

describe("CT-e", () => {
  const FREIGHT = { issuer: CARRIER, number: 77, on: "2026-11-03", total: 850, sender: MARKET, receiver: CLINIC, icms: 102 };

  it("recebe quem paga o frete; os outros participantes ficam à parte", () => {
    expect(note(cteXml(FREIGHT))).toMatchObject({ kind: "cte", total: 85000, taxes: { icms: 10200 }, status: "autorizada", recipient: CLINIC, others: [MARKET], cfops: ["5353"] });
    expect(note(cteXml({ ...FREIGHT, payer: 0 }))).toMatchObject({ recipient: MARKET, others: [CLINIC] });
    expect(note(cteXml({ ...FREIGHT, payer: FARMER }))).toMatchObject({ recipient: FARMER, others: [MARKET, CLINIC] });
  });

  it("lê o DIFAL do frete e a chave do que ele substitui", () => {
    const old = accessKey({ ...FREIGHT, model: 57 });
    const xml = cteXml({ ...FREIGHT, number: 78, replaces: old }).replace("</ICMS></imp>", "</ICMS><ICMSUFFim><vFCPUFFim>1.10</vFCPUFFim><vICMSUFFim>20.20</vICMSUFFim></ICMSUFFim></imp>");
    expect(note(xml)).toMatchObject({ number: 78, purpose: "substituicao", replaces: old, taxes: { icms: 10200, difal: 2020, fcp: 110 } });
    expect(note(cteXml(FREIGHT))).not.toHaveProperty("replaces");
  });

  it("lê o de outros serviços, com o tomador e os tributos federais", () => {
    const xml = cteXml({ ...FREIGHT, payer: 3 })
      .replace(/(<\/?)CTe(?=[ >])/g, "$1CTeOS")
      .replace(/<toma3>.*<\/toma3>/, "")
      .replace("<vPrest>", `<toma><CNPJ>${MARKET.doc}</CNPJ><xNome>Mercado</xNome></toma><vPrest>`)
      .replace("</ICMS></imp>", "</ICMS><infTribFed><vPIS>5.52</vPIS><vINSS>93.50</vINSS></infTribFed></imp>");
    expect(note(xml)).toMatchObject({ kind: "cte", recipient: { doc: MARKET.doc }, taxes: { pis: 552, inss: 9350 }, others: [CLINIC] });
  });
});

describe("contas de consumo", () => {
  const BILL = { issuer: CARRIER, number: 31, on: "2026-11-05" };
  /** Conta de telefone ou internet (NFCom), só com o que o leitor usa. */
  const bill = (number: number, ide = "<finNFCom>0</finNFCom>", more = "") => {
    const key = accessKey({ ...BILL, number, model: 62 });
    return `<nfcomProc><NFCom><infNFCom Id="NFCom${key}"><ide><tpAmb>1</tpAmb><mod>62</mod><serie>1</serie><nNF>${number}</nNF><dhEmi>2026-11-05T10:00:00-03:00</dhEmi>${ide}</ide><emit><CNPJ>${CARRIER.doc}</CNPJ><xNome>Telefonia</xNome></emit><dest><xNome>Mercado</xNome><CNPJ>${MARKET.doc}</CNPJ></dest>${more}<total><vProd>100.00</vProd><ICMSTot><vICMS>18.00</vICMS></ICMSTot><vPIS>0.65</vPIS><vCOFINS>3.00</vCOFINS><vDesc>10.00</vDesc><vNF>90.00</vNF></total></infNFCom></NFCom><protNFCom><infProt><chNFCom>${key}</chNFCom><nProt>9</nProt><cStat>100</cStat></infProt></protNFCom></nfcomProc>`;
  };

  it("lê a conta, com o desconto", () => {
    expect(note(bill(31))).toMatchObject({ kind: "nfcom", number: 31, total: 9000, discount: 1000, taxes: { icms: 1800, pis: 65, cofins: 300 }, recipient: { doc: MARKET.doc }, status: "autorizada" });
    expect(note(bill(31))).not.toHaveProperty("purpose");
  });

  it("reconhece a que substitui outra e a de ajuste, que é uma entrada de quem emitiu", () => {
    const old = accessKey({ ...BILL, model: 62 });
    expect(note(bill(32, "<finNFCom>3</finNFCom>", `<gSub><chNFCom>${old}</chNFCom><motSub>01</motSub></gSub>`))).toMatchObject({ purpose: "substituicao", replaces: old });
    expect(note(bill(33, "<finNFCom>4</finNFCom><indNotaEntrada>1</indNotaEntrada>"))).toMatchObject({ purpose: "ajuste", entry: true });
  });
});

describe("eventos", () => {
  const key = accessKey(SALE);
  const base = { key, author: MARKET, on: "2026-11-13" };

  it("lê o cancelamento registrado", () => {
    expect(event(eventXml(base))).toEqual({
      type: "evento",
      noteId: key,
      key,
      kind: "nfe",
      code: "110111",
      seq: 1,
      label: "Cancelamento",
      at: "2026-11-13T11:00",
      protocol: `8912600${key.slice(26, 34)}`,
      text: "Erro no preenchimento da nota",
      cancels: true,
      author: MARKET.doc,
    });
    expect(event(eventXml({ ...base, code: "110112" })).cancels).toBe(true);
  });

  it("lê carta de correção e manifestação, que não cancelam", () => {
    expect(event(eventXml({ ...base, code: "110110", seq: 2, text: "Volume: 3 caixas" }))).toMatchObject({ label: "Carta de correção", seq: 2, text: "Volume: 3 caixas", cancels: false });
    expect(event(eventXml({ ...base, code: "210220", author: CLINIC }))).toMatchObject({ label: "Desconhecimento da operação", cancels: false, author: CLINIC.doc });
    expect(event(eventXml({ ...base, code: "310620" })).label).toBe("Evento");
  });

  it("junta os campos da correção do CT-e", () => {
    const cte = accessKey({ issuer: CARRIER, number: 77, on: "2026-11-03", model: 57 });
    const xml = `<procEventoCTe versao="4.00"><eventoCTe><infEvento><tpAmb>1</tpAmb><CNPJ>${CARRIER.doc}</CNPJ><chCTe>${cte}</chCTe><dhEvento>2026-11-04T10:00:00-03:00</dhEvento><tpEvento>110110</tpEvento><nSeqEvento>1</nSeqEvento><detEvento><evCCeCTe><infCorrecao><campoAlterado>xObs</campoAlterado><valorAlterado>Entrega à tarde</valorAlterado></infCorrecao><infCorrecao><campoAlterado>UFFim</campoAlterado><valorAlterado>PE</valorAlterado></infCorrecao></evCCeCTe></detEvento></infEvento></eventoCTe><retEventoCTe><infEvento><cStat>135</cStat></infEvento></retEventoCTe></procEventoCTe>`;
    expect(event(xml)).toMatchObject({ kind: "cte", noteId: cte, label: "Carta de correção", text: "xObs: Entrega à tarde; UFFim: PE", at: "2026-11-04T10:00" });
  });

  it("recusa o pedido sem resposta e o evento rejeitado", () => {
    expect(reasons(eventXml({ ...base, answer: null }))).toEqual(["É o pedido enviado, sem a resposta da Sefaz. Importe o XML do evento já registrado."]);
    expect(reasons(eventXml({ ...base, answer: "573" }))).toEqual(["A Sefaz recusou este evento: Resposta da Sefaz."]);
  });

  it("lê a inutilização, inteira ou só a resposta", () => {
    const xml = voidXml({ issuer: MARKET, from: 51, to: 60, on: "2026-11-20" });
    const expected: XmlVoidDoc = {
      type: "inutilizacao",
      kind: "inutilizacao",
      id: `inut-${MARKET.doc}-55-1-26-51-60`,
      model: "55",
      serie: "1",
      from: 51,
      to: 60,
      issuer: { doc: MARKET.doc },
      issuedOn: "2026-11-20",
      month: "2026-11",
      protocol: "123260000000051",
      text: "Queda do sistema na emissão",
    };
    expect(only(xml)).toEqual(expected);
    const answer = /<retInutNFe[\s\S]*<\/retInutNFe>/.exec(xml)![0];
    expect(only(answer)).toEqual({ ...expected, text: undefined });
    expect(reasons(voidXml({ issuer: MARKET, from: 1, to: 2, on: "2026-11-20", answer: "563" }))).toEqual(["A Sefaz recusou esta inutilização: Resposta da Sefaz."]);
    expect(reasons(/<inutNFe[\s\S]*<\/inutNFe>/.exec(xml)![0])).toEqual(["É o pedido de inutilização, sem a resposta da Sefaz."]);
    expect(reasons(xml.replaceAll("<mod>55</mod>", "<mod>constructor</mod>"))).toEqual(["A inutilização está incompleta."]);
  });
});

describe("notas de serviço", () => {
  const SERVICE = { issuer: CLINIC, recipient: MARKET, number: 45, on: "2026-11-02", month: "2026-10", total: 500, iss: 25, description: "Exames admissionais" };

  it("lê o padrão nacional, pelo mês da competência", () => {
    expect(note(nationalServiceXml({ ...SERVICE, irrf: 7.5 }))).toMatchObject({
      kind: "nfse",
      id: `nfse-${CLINIC.doc}-45-2611`,
      key: serviceKey(SERVICE),
      number: 45,
      issuedOn: "2026-11-02",
      month: "2026-10",
      issuer: CLINIC,
      recipient: MARKET,
      nature: "Exames admissionais",
      total: 50000,
      taxes: { iss: 2500, irrf: 750 },
      status: "autorizada",
    });
    expect(note(nationalServiceXml({ ...SERVICE, withheld: true })).taxes).toEqual({ issRet: 2500 });
  });

  it("separa o que é retido do que é do prestador, em cada código do padrão nacional", () => {
    const taxes = (code: number, retained: number) => note(nationalServiceXml({ ...SERVICE, iss: 0, total: 10000, federal: { pis: 165, cofins: 760, code, retained } })).taxes;
    const own = { pis: 16500, cofins: 76000 };
    expect(taxes(0, 0)).toEqual(own);
    expect(taxes(2, 100)).toEqual({ ...own, csll: 10000 });
    expect(taxes(3, 465)).toEqual({ ...own, pccRet: 46500 });
    expect(taxes(4, 365)).toEqual({ ...own, pccRet: 36500 });
    expect(taxes(5, 65)).toEqual({ ...own, pisRet: 6500 });
    expect(taxes(6, 300)).toEqual({ ...own, cofinsRet: 30000 });
    expect(taxes(8, 100)).toEqual({ ...own, csll: 10000 });
    // O código antigo: os dois campos traziam o valor retido.
    expect(taxes(1, 100)).toEqual({ pisRet: 16500, cofinsRet: 76000, csll: 10000 });
  });

  it("não faz do tomador o prestador quando é ele quem emite", () => {
    const abroad = note(nationalServiceXml({ ...SERVICE, provider: { name: "Cloud Services Inc" }, recipient: CLINIC }));
    expect(abroad).toMatchObject({ id: `nfse-${CLINIC.doc}-45-2611`, issuer: { name: "Cloud Services Inc" }, recipient: CLINIC });
    expect(abroad.issuer).not.toHaveProperty("doc");
    expect(note(nationalServiceXml({ ...SERVICE, provider: CARRIER, recipient: CLINIC })).issuer).toEqual(CARRIER);
  });

  it("recusa a nota que não diz de quem é: ela nunca chegaria a um cliente", () => {
    expect(reasons(nationalServiceXml({ ...SERVICE, provider: { name: "Cloud Services Inc" }, recipient: undefined }))).toEqual(["A nota de serviço não diz o CNPJ nem o CPF de ninguém."]);
    expect(reasons(cityServicesXml([{ ...SERVICE, issuer: { doc: "", name: "Prestador" } }]))).toEqual(["A nota de serviço não diz o CNPJ do prestador."]);
  });

  it("tira do total o desconto incondicionado", () => {
    expect(note(nationalServiceXml({ ...SERVICE, discount: 50 }))).toMatchObject({ total: 45000, discount: 5000 });
    expect(note(cityServicesXml([{ ...SERVICE, discount: 50 }]))).toMatchObject({ total: 45000, discount: 5000 });
    expect(note(cityServicesXml([{ ...SERVICE, discount: 5000 }]))).toMatchObject({ total: 50000 });
  });

  it("reconhece a mesma nota no formato da prefeitura", () => {
    const [national, city] = [note(nationalServiceXml(SERVICE)), note(cityServicesXml([SERVICE]))];
    expect(city.id).toBe(national.id);
    expect(city).toMatchObject({ month: "2026-10", total: 50000, taxes: { iss: 2500 }, issuer: CLINIC, recipient: MARKET });
    expect(city).not.toHaveProperty("key");
  });

  it("separa as notas de um arquivo da prefeitura, cada uma com o seu XML", () => {
    const file = cityServicesXml([SERVICE, { ...SERVICE, number: 46, cancelledOn: "2026-11-05" }, { ...SERVICE, number: 47, withheld: true, recipient: FARMER }]);
    const { pieces, refused } = readFiscalXml(file);
    expect(refused).toEqual([]);
    expect(pieces.map((p) => [(p.doc as XmlNoteDoc).number, (p.doc as XmlNoteDoc).status])).toEqual([[45, "autorizada"], [46, "cancelada"], [47, "autorizada"]]);
    expect(pieces[1].doc).toMatchObject({ cancelledAt: "2026-11-05T16:00" });
    expect(pieces[2].doc).toMatchObject({ recipient: FARMER, taxes: { issRet: 2500 } });
    for (const { doc, source } of pieces) {
      expect(source).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?><CompNfse xmlns="http:\/\/www.abrasf.org.br\/nfse.xsd">/);
      expect(note(source!)).toEqual(doc);
    }
  });

  it("lê, na da prefeitura, o intermediário, a nota substituída e o cancelamento que não valeu", () => {
    const xml = cityServicesXml([{ ...SERVICE, number: 46, replaces: 202600000000045 }]).replace("</TomadorServico>", `</TomadorServico><IntermediarioServico><RazaoSocial>${CARRIER.name}</RazaoSocial><CpfCnpj><Cnpj>${CARRIER.doc}</Cnpj></CpfCnpj></IntermediarioServico>`);
    expect(note(xml)).toMatchObject({ number: 46, replacesNumber: 45, others: [CARRIER] });
    expect(note(cityServicesXml([{ ...SERVICE, replaces: 45 }]))).not.toHaveProperty("replacesNumber");
    const refused = note(cityServicesXml([{ ...SERVICE, cancelledOn: "2026-11-20" }]).replace("<Sucesso>true</Sucesso>", "<Sucesso>false</Sucesso>"));
    expect(refused.status).toBe("autorizada");
    expect(refused).not.toHaveProperty("cancelledAt");
  });

  it("entende a competência em qualquer jeito de escrever", () => {
    const month = (written: string) => note(cityServicesXml([SERVICE]).replace(/<Competencia>[^<]*/, `<Competencia>${written}`)).month;
    for (const written of ["2026-10-01", "2026-10", "202610", "20261031", "10/2026", "10-2026", "31/10/2026", "1/10/2026", "2026-10-31T03:00:00Z"]) expect([written, month(written)]).toEqual([written, "2026-10"]);
    // O que não dá para entender fica com o mês da emissão.
    for (const written of ["", "outubro", "202613", "20261099", "10/20261"]) expect([written, month(written)]).toEqual([written, "2026-11"]);
  });

  it("lê a versão 2 do padrão, com a declaração separada", () => {
    const xml = `<ns2:GerarNfseResposta xmlns:ns2="http://www.abrasf.org.br/nfse.xsd"><ns2:ListaNfse><ns2:CompNfse><ns2:Nfse versao="2.04"><ns2:InfNfse><ns2:Numero>202600000000045</ns2:Numero><ns2:DataEmissao>2026-11-02</ns2:DataEmissao><ns2:ValoresNfse><ns2:ValorIss>25.00</ns2:ValorIss></ns2:ValoresNfse><ns2:PrestadorServico><ns2:RazaoSocial>Clínica Vida</ns2:RazaoSocial></ns2:PrestadorServico><ns2:DeclaracaoPrestacaoServico><ns2:InfDeclaracaoPrestacaoServico><ns2:Rps><ns2:IdentificacaoRps><ns2:Numero>9</ns2:Numero></ns2:IdentificacaoRps></ns2:Rps><ns2:Competencia>2026-10-31</ns2:Competencia><ns2:Servico><ns2:Valores><ns2:ValorServicos>500.00</ns2:ValorServicos><ns2:ValorPis>3.25</ns2:ValorPis></ns2:Valores><ns2:IssRetido>1</ns2:IssRetido><ns2:Discriminacao>Exames</ns2:Discriminacao></ns2:Servico><ns2:Prestador><ns2:CpfCnpj><ns2:Cnpj>${CLINIC.doc}</ns2:Cnpj></ns2:CpfCnpj></ns2:Prestador><ns2:TomadorServico><ns2:IdentificacaoTomador><ns2:CpfCnpj>${MARKET.doc}</ns2:CpfCnpj></ns2:IdentificacaoTomador><ns2:RazaoSocial>Mercado</ns2:RazaoSocial></ns2:TomadorServico></ns2:InfDeclaracaoPrestacaoServico></ns2:DeclaracaoPrestacaoServico></ns2:InfNfse></ns2:Nfse><ns2:NfseCancelamento/></ns2:CompNfse></ns2:ListaNfse></ns2:GerarNfseResposta>`;
    expect(note(xml)).toMatchObject({
      id: `nfse-${CLINIC.doc}-45-2611`,
      month: "2026-10",
      issuer: CLINIC,
      recipient: { doc: MARKET.doc },
      total: 50000,
      taxes: { issRet: 2500, pisRet: 325 },
      status: "autorizada",
    });
  });

  it("lê a da Prefeitura de São Paulo, que usa o mesmo nome da NF-e", () => {
    const xml = (status: string) =>
      `<RetornoConsulta xmlns="http://www.prefeitura.sp.gov.br/nfe"><Cabecalho xmlns="" Versao="1"><Sucesso>true</Sucesso></Cabecalho><NFe xmlns=""><ChaveNFe><InscricaoPrestador>12345678</InscricaoPrestador><NumeroNFe>1010</NumeroNFe><CodigoVerificacao>ABCD1234</CodigoVerificacao></ChaveNFe><DataEmissaoNFe>2026-11-10T09:12:00</DataEmissaoNFe><DataFatoGeradorNFe>2026-10-31T00:00:00</DataFatoGeradorNFe><CPFCNPJPrestador><CNPJ>${CLINIC.doc}</CNPJ></CPFCNPJPrestador><RazaoSocialPrestador>Clínica Vida</RazaoSocialPrestador><StatusNFe>${status}</StatusNFe>${status === "C" ? "<DataCancelamento>2026-11-11T10:00:00</DataCancelamento>" : ""}<ValorServicos>1500</ValorServicos><ValorIR>22.5</ValorIR><ValorISS>75</ValorISS><ISSRetido>true</ISSRetido><CPFCNPJTomador><CPF>${FARMER.doc}</CPF></CPFCNPJTomador><RazaoSocialTomador>José Produtor</RazaoSocialTomador><Discriminacao>Consulta</Discriminacao></NFe></RetornoConsulta>`;
    expect(note(xml("N"))).toMatchObject({ kind: "nfse", id: `nfse-${CLINIC.doc}-1010-2611`, month: "2026-10", total: 150000, taxes: { issRet: 7500, irrf: 2250 }, recipient: FARMER, status: "autorizada" });
    expect(note(xml("C"))).toMatchObject({ status: "cancelada", cancelledAt: "2026-11-11T10:00" });

    const federal = (code: string) => note(xml("N").replace("<ValorIR>22.5</ValorIR>", `<ValorPIS>65</ValorPIS><ValorCOFINS>300</ValorCOFINS><ValorCSLL>100</ValorCSLL>${code}`)).taxes;
    expect(federal("")).toEqual({ issRet: 7500, pisRet: 6500, cofinsRet: 30000, csll: 10000 });
    expect(federal("<RetencaoPisCofins>0</RetencaoPisCofins>")).toEqual({ issRet: 7500, pis: 6500, cofins: 30000 });
    expect(federal("<RetencaoPisCofins>5</RetencaoPisCofins>")).toEqual({ issRet: 7500, pisRet: 6500, cofins: 30000 });

    const reform = `<CPFCNPJIntermediario><CNPJ>${CARRIER.doc}</CNPJ></CPFCNPJIntermediario><RetornoComplementarIBSCBS><ValorIBS>1.5</ValorIBS><ValorCBS>13.5</ValorCBS></RetornoComplementarIBSCBS></NFe>`;
    expect(note(xml("N").replace("</NFe>", reform))).toMatchObject({ taxes: { ibs: 150, cbs: 1350 }, others: [{ doc: CARRIER.doc }] });
  });

  it("liga o cancelamento e a substituição à nota pela chave", () => {
    const key = serviceKey(SERVICE);
    expect(event(nationalServiceEventXml({ key, on: "2026-11-04", author: CLINIC }))).toMatchObject({ noteId: `nfse-${CLINIC.doc}-45-2611`, kind: "nfse", label: "Cancelamento", cancels: true, text: "Erro na emissão", author: CLINIC.doc });
    expect(event(nationalServiceEventXml({ key, on: "2026-11-04", code: "e202205", author: CLINIC }))).toMatchObject({ label: "Rejeição do prestador", cancels: false });
    expect(note(nationalServiceXml({ ...SERVICE, number: 46, replaces: key })).replaces).toBe(key);
  });
});

describe("arquivos com vários documentos ou com problema", () => {
  it("separa o lote e guarda o contexto de cada nota", () => {
    const inner = (n: number) => nfeXml({ ...SALE, number: n, answer: null }).replace(/^<\?xml[^>]*\?>/, "").replace(' xmlns="http://www.portalfiscal.inf.br/nfe"', "");
    const { pieces } = readFiscalXml(`<enviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">${inner(1)}${inner(2)}</enviNFe>`);
    expect(pieces.map((p) => (p.doc as XmlNoteDoc).number)).toEqual([1, 2]);
    expect(pieces[1].source).toContain('<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe');
    expect(note(pieces[1].source!).number).toBe(2);
  });

  it("leva a autorização junto quando várias notas vêm com a delas", () => {
    const procs = [1, 2].map((n) => nfeXml({ ...SALE, number: n }).replace(/^<\?xml[^>]*\?>/, ""));
    const { pieces } = readFiscalXml(`<lote>${procs.join("")}</lote>`);
    expect(pieces.map((p) => note(p.source!).status)).toEqual(["autorizada", "autorizada"]);
  });

  it("um documento ruim não derruba os outros", () => {
    const strip = (xml: string) => xml.replace(/^<\?xml[^>]*\?>/, "");
    const { pieces, refused } = readFiscalXml(`<x>${strip(nfeXml(SALE))}${strip(nfeXml({ ...SALE, number: 9, environment: 2 }))}<MDFe/><MDFe/></x>`);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].source).toContain("<nfeProc");
    expect(refused).toEqual([
      { reason: "É uma nota de teste (homologação), sem valor fiscal." },
      { reason: "Formato ainda não lido: MDF-e (manifesto de carga).", format: "MDF-e" },
    ]);
  });

  it("aguenta o arquivo com centenas de milhares de marcações num nível só", () => {
    const { pieces } = readFiscalXml(nfeXml(SALE).replace("</det>", `${"<x/>".repeat(200_000)}</det>`));
    expect(pieces[0].doc).toMatchObject({ number: 120, cfops: ["5102"] });
  });

  it("recusa o arquivo pequeno que viraria gigabytes ao ser separado", () => {
    const spaces = Array.from({ length: 2000 }, (_, i) => `xmlns:a${i}="u"`).join(" ");
    const notes = cityServicesXml(Array.from({ length: 300 }, (_, i) => ({ issuer: CLINIC, number: i + 1, on: "2026-11-02", total: 1 })));
    expect(problem(notes.replace("<ListaNfse>", `<ListaNfse ${spaces}>`))).toBe("O arquivo é grande demais para ser lido.");
    expect(readFiscalXml(notes).pieces).toHaveLength(300);
  });

  it("diz o que o arquivo é quando não é uma nota", () => {
    expect(reasons("<resNFe><chNFe>1</chNFe></resNFe>")).toEqual(["É só o resumo da nota, sem o XML completo."]);
    expect(reasons("<retEnviNFe><protNFe/></retEnviNFe>")).toEqual(["É a resposta da Sefaz, sem a nota."]);
    expect(reasons("<retDistDFeInt><loteDistDFeInt><docZip/></loteDistDFeInt></retDistDFeInt>")[0]).toContain("pacote de distribuição");
    expect(readFiscalXml("<p:Pedido.Venda xmlns:p='u'/>").refused).toEqual([{ reason: "Não é um XML de nota fiscal conhecido.", format: "Pedido.Venda" }]);
    // O nome do formato vai para a auditoria: o documento de alguém, não.
    expect(readFiscalXml("<Lote_11222333000181_v02/>").refused[0].format).toBe("Lote__v02");
  });

  it("recusa arquivo quebrado, vazio, que não é XML ou com entidades", () => {
    const broken = "O arquivo está corrompido ou incompleto.";
    expect(problem(nfeXml(SALE).slice(0, 900))).toBe(broken);
    expect(problem("")).toBe("O arquivo está vazio.");
    expect(problem("Olá, segue a nota")).toBe(broken);
    expect(problem("<a>&nada;</a>")).toBe(broken);
    expect(problem('<!DOCTYPE a [<!ENTITY x "xxxx">]><a>&x;</a>')).toBe("O arquivo não é um XML de nota fiscal.");
    expect(problem("<a>".repeat(100) + "</a>".repeat(100))).toBe("O arquivo é grande demais para ser lido.");
  });

  it("acerta o acento pelo que os bytes dizem, e não pelo que o arquivo declara", () => {
    const xml = nfeXml(SALE);
    expect(note(decodeXml(Buffer.from(xml, "utf8"))).issuer.name).toBe(MARKET.name);
    expect(note(decodeXml(Buffer.from(xml, "latin1"))).issuer.name).toBe(MARKET.name);
    expect(note(decodeXml(Buffer.from(`\uFEFF${xml}`, "utf16le"))).issuer.name).toBe(MARKET.name);
    expect(note(decodeXml(Buffer.from(`\uFEFF${xml}`, "utf8"))).issuer.name).toBe(MARKET.name);
  });
});

describe("chaves e valores", () => {
  it("tira da chave o que ela já diz", () => {
    const key = accessKey(SALE);
    expect(accessKeyDigit(key.slice(0, 43))).toBe(key[43]);
    expect(keyInfo(key.replace(/(\d{4})/g, "$1 "))).toEqual({ kind: "nfe", id: key, key, model: "55", serie: "1", number: 120, month: "2026-11", issuer: MARKET.doc });
    expect(keyInfo(serviceKey({ issuer: CLINIC, number: 45, on: "2026-11-02" }))).toMatchObject({ kind: "nfse", id: `nfse-${CLINIC.doc}-45-2611`, number: 45, month: "2026-11", issuer: CLINIC.doc });
    expect(keyInfo(key.slice(0, 43) + ((Number(key[43]) + 1) % 10))).toBeNull();
    expect(keyInfo("123")).toBeNull();
    expect(keyInfo(accessKey({ ...SALE, model: 58 }))).toBeNull();
  });

  it("acha as chaves num texto colado, em qualquer jeito de escrever", () => {
    const [a, b, c, d] = [1, 2, 3, 4].map((number) => accessKey({ ...SALE, number }));
    const service = serviceKey({ issuer: CLINIC, number: 45, on: "2026-11-02" });
    const masked = `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6, 8)}.${d.slice(8, 11)}.${d.slice(11, 14)}/${d.slice(14, 18)}-${d.slice(18, 20)}-${d.slice(20)}`;
    const text = `Nota\tChave\r\n1\t${a}\r\nNFe${b};120,00\nNOTA 3526 ${c.replace(/(\d{4})/g, "$1 ")}fim ${masked}\n"${service}" ${a}\n${a.slice(0, 43)}\n12345678901234567890123456789012345678901234`;
    expect(keysIn(text).map((k) => k.key)).toEqual([a, b, c, d, service]);
    expect(keysIn("")).toEqual([]);
    // Nomes de arquivo e relações que grudam o nome do campo na chave.
    expect(keysIn(`${a}-procNFe.xml NFe${b}procNFe.xml Chave:${c} NF3e${d}_1.xml NFS${service}`).map((k) => k.key)).toEqual([a, b, c, d, service]);
    expect(readKeys(text).unread).toEqual([a.slice(0, 43), "12345678901234567890123456789012345678901234"]);
  });

  describe("o que tem cara de chave e não é uma", () => {
    const [a, b] = [1, 2].map((number) => accessKey({ ...SALE, number }));
    const service = serviceKey({ issuer: CLINIC, number: 45, on: "2026-11-02" });
    const wrong = a.slice(0, 43) + ((Number(a[43]) + 1) % 10);
    const inFours = (key: string) => key.replace(/(\d{4})(?=\d)/g, "$1 ");
    const unread = (text: string) => readKeys(text).unread;

    it("fica à mostra: número trocado, faltando ou sobrando, e documento de outro tipo", () => {
      const coupon = accessKey({ ...SALE, model: 59 });
      const lines = [wrong, b.slice(1), `${b}0`, service.slice(0, 49), `${service}0`, coupon, `NFe${b.slice(0, 43)}-procNFe.xml`, `${b.slice(0, 2)}-${b.slice(2, 43)}`];
      expect(readKeys(`${a}\n${lines.join("\n")}\n${wrong}`)).toMatchObject({ keys: [{ key: a }], unread: lines });
      expect(unread(`Chave ${inFours(wrong)} valor`)).toEqual([inFours(wrong)]);
      expect(unread(inFours(a).replace(" ", " 1"))).toHaveLength(1);
      expect(unread(inFours(a).replace(/ (\d)/, " "))).toHaveLength(1);
      expect(unread(inFours(a))).toEqual([]);
    });

    it("conta uma por uma as que o Excel cortou, que ficam todas iguais", () => {
      expect(unread("1;3,52611E+43;100\r\n2;3,52611E+43;90\r\n3;3.52611E+49;1")).toEqual(["3,52611E+43", "3,52611E+43", "3.52611E+49"]);
      expect(unread(`${a},3,52611E+43,120,00`)).toEqual(["3,52611E+43"]);
    });

    it("não se confunde com boleto, documento, valor nem coluna de relatório", () => {
      const report = Array.from({ length: 30 }, (_, i) => `${1000 + i} 2026 5102 1200 0018 0021 6000 7001 1101 3300 4400 5500 6600`).join("\n");
      for (const text of [
        "00190000090281234567890123456789112340000012345",
        "001900000902812345678901234567891123400000123456",
        "00190.00009 02812.345678 90123.456789 1 12340000012345",
        "11.222.333/0001-81 1.234,56 12/11/2026 (88) 99911-2233 1,5E+10",
        "Notadeservicotomadodeempresasemcadastronomunicipio",
        "1000 2026 5102 1200 018 021 6000 7001 1101 3300 4400",
        report,
        "x".repeat(200_000),
        "1".repeat(200_000),
      ])
        expect(unread(text)).toEqual([]);
    });

    it("lê um texto enorme sem travar", () => {
      const start = performance.now();
      expect(readKeys(Array.from({ length: 20_000 }, (_, i) => `${i} ${accessKey({ ...SALE, number: i + 1 })} 3,52611E+43 ${inFours(wrong)} 120,00`).join("\n")).keys).toHaveLength(20_000);
      for (const hard of ["1,", "a1", "1234 ", "NF", ".,E+4"]) readKeys(hard.repeat(200_000));
      expect(performance.now() - start).toBeLessThan(6_000);
    });
  });

  it("lê valores e datas nos dois jeitos de escrever", () => {
    expect([centsOf("1234.56"), centsOf("1.234,56"), centsOf("0"), centsOf("1500"), centsOf("abc"), centsOf("")]).toEqual([123456, 123456, 0, 150000, undefined, undefined]);
    expect([dayOf("2026-11-30T23:59:59-03:00"), dayOf("30/11/2026 10:00"), dayOf("2026-02-30"), dayOf("0001-01-01"), dayOf(undefined)]).toEqual(["2026-11-30", "2026-11-30", undefined, undefined, undefined]);
  });
});

describe("ao abrir a nota", () => {
  it("mostra os produtos", () => {
    expect(readXmlDetails(nfeXml({ ...SALE, item: "Arroz 5 kg" }))).toEqual({
      items: [{ code: "001", name: "Arroz 5 kg", ncm: "21069090", cfop: "5102", quantity: "1", unit: "UN", total: 123456 }],
      itemCount: 1,
      texts: [],
    });
  });

  it("corta a quantidade e o código sem fim, que travariam a tela", () => {
    const [item] = readXmlDetails(nfeXml(SALE).replace("1.0000", `1.${"0".repeat(300_000)}1`).replace("<cProd>001", `<cProd>${"7".repeat(300_000)}`)).items;
    expect(item).toMatchObject({ quantity: "1", code: "7".repeat(60) });
  });

  it("mostra o serviço e o percurso", () => {
    expect(readXmlDetails(cityServicesXml([{ issuer: CLINIC, number: 1, on: "2026-11-02", total: 10, description: "Consulta\nretorno em 30 dias" }])).texts).toEqual([{ label: "Serviço", text: "Consulta\nretorno em 30 dias" }]);
    expect(readXmlDetails(cteXml({ issuer: CARRIER, number: 1, on: "2026-11-03", total: 1, sender: MARKET, receiver: CLINIC })).texts).toEqual([{ label: "Percurso", text: "Fortaleza/CE → Crato/CE" }]);
  });
});
