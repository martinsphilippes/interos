/**
 * Notas fiscais inventadas, para a demonstração e para os testes do XMLInter. Têm a forma das de verdade (chave com o dígito
 * certo, assinatura e autorização de enfeite), mas nenhum valor fiscal.
 */
import { accessKeyDigit } from "../../src/domain/partners/fiscal-keys";

export interface SampleParty {
  doc: string;
  name: string;
}

export interface SampleNote {
  issuer: SampleParty;
  number: number;
  /** "2026-11-12" */
  on: string;
  /** Reais. */
  total: number;
  recipient?: SampleParty;
  serie?: number;
  model?: 55 | 65;
  /** NF-e de entrada, emitida por quem recebeu. */
  entry?: boolean;
  /** `finNFe`: 4 = devolução. */
  purpose?: number;
  nature?: string;
  cfop?: string;
  item?: string;
  taxes?: Partial<Record<"vICMS" | "vST" | "vIPI" | "vPIS" | "vCOFINS", number>>;
  /** Código da resposta da Sefaz. null = XML sem a autorização. */
  answer?: string | null;
  /** Autorização de outra versão da mesma nota. */
  otherDigest?: boolean;
  /** 2 = homologação. */
  environment?: 1 | 2;
  uf?: string;
}

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const money = (value: number) => value.toFixed(2);
const id = (doc: string) => (doc.length === 11 ? `<CPF>${doc}</CPF>` : `<CNPJ>${doc}</CNPJ>`);
const person = (tag: string, party: SampleParty | undefined) => (party ? `<${tag}>${id(party.doc)}<xNome>${esc(party.name)}</xNome></${tag}>` : "");
/** Resumo de enfeite: igual para a mesma nota, diferente entre notas. */
const digest = (seed: string) => Buffer.from(seed.padEnd(20, "x").slice(-20)).toString("base64");
const signature = (value: string) =>
  `<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignedInfo><Reference URI=""><DigestValue>${value}</DigestValue></Reference></SignedInfo><SignatureValue>c2VtIHZhbG9y</SignatureValue></Signature>`;

export function accessKey(note: { issuer: SampleParty; number: number; on: string; model?: number; serie?: number; uf?: string }): string {
  const code = String((note.number * 7919 + 13) % 100_000_000).padStart(8, "0");
  const body = `${note.uf ?? "23"}${note.on.slice(2, 4)}${note.on.slice(5, 7)}${note.issuer.doc.padStart(14, "0")}${note.model ?? 55}${String(note.serie ?? 1).padStart(3, "0")}${String(note.number).padStart(9, "0")}1${code}`;
  return body + accessKeyDigit(body);
}

/** NF-e ou NFC-e com a autorização (`nfeProc`). */
export function nfeXml(note: SampleNote): string {
  const { model = 55, serie = 1, answer = "100", taxes = {}, environment = 1 } = note;
  const key = accessKey({ ...note, model });
  const digestValue = digest(key);
  const amounts = (["vICMS", "vST", "vIPI", "vPIS", "vCOFINS"] as const).map((tag) => `<${tag}>${money(taxes[tag] ?? 0)}</${tag}>`).join("");
  const body =
    `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe versao="4.00" Id="NFe${key}">` +
    `<ide><cUF>${key.slice(0, 2)}</cUF><natOp>${esc(note.nature ?? "Venda de mercadoria")}</natOp><mod>${model}</mod><serie>${serie}</serie><nNF>${note.number}</nNF><dhEmi>${note.on}T10:15:00-03:00</dhEmi><tpNF>${note.entry ? 0 : 1}</tpNF><tpAmb>${environment}</tpAmb><finNFe>${note.purpose ?? 1}</finNFe></ide>` +
    person("emit", note.issuer) +
    person("dest", note.recipient) +
    `<det nItem="1"><prod><cProd>001</cProd><xProd>${esc(note.item ?? "Produto de demonstração")}</xProd><NCM>21069090</NCM><CFOP>${note.cfop ?? "5102"}</CFOP><uCom>UN</uCom><qCom>1.0000</qCom><vProd>${money(note.total)}</vProd></prod></det>` +
    `<total><ICMSTot><vBC>0.00</vBC>${amounts}<vNF>${money(note.total)}</vNF></ICMSTot></total></infNFe>${signature(digestValue)}</NFe>`;
  if (!answer) return `<?xml version="1.0" encoding="UTF-8"?>${body}`;
  return (
    `<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">${body}` +
    `<protNFe versao="4.00"><infProt><tpAmb>${environment}</tpAmb><chNFe>${key}</chNFe><dhRecbto>${note.on}T10:15:09-03:00</dhRecbto><nProt>1232600${String(note.number).padStart(8, "0")}</nProt><digVal>${note.otherDigest ? digest(`${key}outra`) : digestValue}</digVal><cStat>${answer}</cStat><xMotivo>${answer === "100" ? "Autorizado o uso da NF-e" : "Resposta da Sefaz"}</xMotivo></infProt></protNFe></nfeProc>`
  );
}

export interface SampleEvent {
  key: string;
  author: SampleParty;
  /** "2026-11-13" */
  on: string;
  /** 110111 cancela; 110110 é a carta de correção; 210200 confirma a operação. */
  code?: string;
  seq?: number;
  text?: string;
  /** Resposta da Sefaz. null = só o pedido. */
  answer?: string | null;
}

/** Evento registrado de NF-e (`procEventoNFe`). */
export function eventXml({ key, author, on, code = "110111", seq = 1, text = "Erro no preenchimento da nota", answer = "135" }: SampleEvent): string {
  const detail = code === "110110" ? `<descEvento>Carta de Correcao</descEvento><xCorrecao>${esc(text)}</xCorrecao>` : `<descEvento>Evento</descEvento><xJust>${esc(text)}</xJust>`;
  const request = `<evento versao="1.00"><infEvento Id="ID${code}${key}${String(seq).padStart(2, "0")}"><tpAmb>1</tpAmb>${id(author.doc)}<chNFe>${key}</chNFe><dhEvento>${on}T11:00:00-03:00</dhEvento><tpEvento>${code}</tpEvento><nSeqEvento>${seq}</nSeqEvento><detEvento versao="1.00">${detail}</detEvento></infEvento>${signature(digest(key + code))}</evento>`;
  if (!answer) return `<?xml version="1.0" encoding="UTF-8"?>${request.replace("<evento ", `<evento xmlns="http://www.portalfiscal.inf.br/nfe" `)}`;
  return `<?xml version="1.0" encoding="UTF-8"?><procEventoNFe versao="1.00" xmlns="http://www.portalfiscal.inf.br/nfe">${request}<retEvento versao="1.00"><infEvento><tpAmb>1</tpAmb><cStat>${answer}</cStat><xMotivo>Resposta da Sefaz</xMotivo><chNFe>${key}</chNFe><tpEvento>${code}</tpEvento><nSeqEvento>${seq}</nSeqEvento><dhRegEvento>${on}T11:00:05-03:00</dhRegEvento><nProt>8912600${key.slice(26, 34)}</nProt></infEvento></retEvento></procEventoNFe>`;
}

/** Números inutilizados (`ProcInutNFe`). */
export function voidXml({ issuer, from, to, on, serie = 1, model = 55, answer = "102" }: { issuer: SampleParty; from: number; to: number; on: string; serie?: number; model?: number; answer?: string }): string {
  const range = `<mod>${model}</mod><serie>${serie}</serie><nNFIni>${from}</nNFIni><nNFFin>${to}</nNFFin>`;
  return `<?xml version="1.0" encoding="UTF-8"?><ProcInutNFe versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><inutNFe versao="4.00"><infInut><tpAmb>1</tpAmb><xServ>INUTILIZAR</xServ><ano>${on.slice(2, 4)}</ano>${id(issuer.doc)}${range}<xJust>Queda do sistema na emissão</xJust></infInut></inutNFe><retInutNFe versao="4.00"><infInut><tpAmb>1</tpAmb><cStat>${answer}</cStat><xMotivo>Resposta da Sefaz</xMotivo><ano>${on.slice(2, 4)}</ano>${id(issuer.doc)}${range}<dhRecbto>${on}T18:00:00-03:00</dhRecbto><nProt>1232600${String(from).padStart(8, "0")}</nProt></infInut></retInutNFe></ProcInutNFe>`;
}

export interface SampleFreight {
  issuer: SampleParty;
  number: number;
  on: string;
  total: number;
  sender: SampleParty;
  receiver: SampleParty;
  /** Quem paga: 0 remetente, 3 destinatário ou outra empresa. */
  payer?: 0 | 3 | SampleParty;
  icms?: number;
  answer?: string | null;
}

/** CT-e com a autorização (`cteProc`). */
export function cteXml({ issuer, number, on, total, sender, receiver, payer = 3, icms = 0, answer = "100" }: SampleFreight): string {
  const key = accessKey({ issuer, number, on, model: 57 });
  const who = typeof payer === "number" ? `<toma3><toma>${payer}</toma></toma3>` : `<toma4><toma>4</toma>${id(payer.doc)}<xNome>${esc(payer.name)}</xNome></toma4>`;
  const body =
    `<CTe xmlns="http://www.portalfiscal.inf.br/cte"><infCte versao="4.00" Id="CTe${key}"><ide><CFOP>5353</CFOP><natOp>Prestação de serviço de transporte</natOp><mod>57</mod><serie>1</serie><nCT>${number}</nCT><dhEmi>${on}T08:00:00-03:00</dhEmi><tpAmb>1</tpAmb><tpCTe>0</tpCTe><xMunIni>Fortaleza</xMunIni><UFIni>CE</UFIni><xMunFim>Crato</xMunFim><UFFim>CE</UFFim>${who}</ide>` +
    `${person("emit", issuer)}${person("rem", sender)}${person("dest", receiver)}<vPrest><vTPrest>${money(total)}</vTPrest><vRec>${money(total)}</vRec></vPrest><imp><ICMS><ICMS00><CST>00</CST><vBC>${money(total)}</vBC><pICMS>12.00</pICMS><vICMS>${money(icms)}</vICMS></ICMS00></ICMS></imp></infCte>${signature(digest(key))}</CTe>`;
  if (!answer) return `<?xml version="1.0" encoding="UTF-8"?>${body}`;
  return `<?xml version="1.0" encoding="UTF-8"?><cteProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/cte">${body}<protCTe versao="4.00"><infProt><tpAmb>1</tpAmb><chCTe>${key}</chCTe><dhRecbto>${on}T08:00:07-03:00</dhRecbto><nProt>3232600${String(number).padStart(8, "0")}</nProt><digVal>${digest(key)}</digVal><cStat>${answer}</cStat></infProt></protCTe></cteProc>`;
}

export interface SampleService {
  issuer: SampleParty;
  number: number;
  /** Emissão. */
  on: string;
  /** Competência, se for outra. "2026-10" */
  month?: string;
  total: number;
  recipient?: SampleParty;
  description?: string;
  iss?: number;
  /** ISS retido por quem tomou o serviço. */
  withheld?: boolean;
  irrf?: number;
  cancelledOn?: string;
}

/** Chave de 50 posições da nota de serviço nacional. */
export const serviceKey = ({ issuer, number, on }: Pick<SampleService, "issuer" | "number" | "on">): string =>
  `230420412${issuer.doc.padStart(14, "0")}${String(number).padStart(13, "0")}${on.slice(2, 4)}${on.slice(5, 7)}0000123456`;

/** NFS-e do padrão nacional. */
export function nationalServiceXml(note: SampleService & { replaces?: string }): string {
  const key = serviceKey(note);
  return (
    `<?xml version="1.0" encoding="utf-8"?><NFSe versao="1.01" xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${key}"><nNFSe>${note.number}</nNFSe><ambGer>2</ambGer><cStat>100</cStat><dhProc>${note.on}T14:20:00-03:00</dhProc>${person("emit", note.issuer)}<valores><vBC>${money(note.total)}</vBC><pAliqAplic>5.00</pAliqAplic><vISSQN>${money(note.iss ?? 0)}</vISSQN><vLiq>${money(note.total)}</vLiq></valores>` +
    `<DPS versao="1.01"><infDPS Id="DPS1"><tpAmb>1</tpAmb><dhEmi>${note.on}T14:19:58-03:00</dhEmi><serie>1</serie><nDPS>${note.number}</nDPS><dCompet>${note.month ?? note.on.slice(0, 7)}-01</dCompet><tpEmit>1</tpEmit>${note.replaces ? `<subst><chSubstda>${note.replaces}</chSubstda><cMotivo>01</cMotivo></subst>` : ""}<prest>${id(note.issuer.doc)}</prest>${person("toma", note.recipient)}` +
    `<serv><cServ><cTribNac>040101</cTribNac><xDescServ>${esc(note.description ?? "Serviço de demonstração")}</xDescServ></cServ></serv><valores><vServPrest><vServ>${money(note.total)}</vServ></vServPrest><trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>${note.withheld ? 2 : 1}</tpRetISSQN></tribMun><tribFed><vRetIRRF>${money(note.irrf ?? 0)}</vRetIRRF></tribFed></trib></valores></infDPS></DPS></infNFSe>${signature(digest(key))}</NFSe>`
  );
}

/** Cancelamento da NFS-e nacional. */
export function nationalServiceEventXml({ key, on, code = "e101101", author }: { key: string; on: string; code?: string; author: SampleParty }): string {
  return `<?xml version="1.0" encoding="utf-8"?><evento versao="1.01" xmlns="http://www.sped.fazenda.gov.br/nfse"><infEvento Id="EVT${key}"><nSeqEvento>1</nSeqEvento><dhProc>${on}T09:00:00-03:00</dhProc><pedRegEvento><infPedReg><tpAmb>1</tpAmb><dhEvento>${on}T08:59:58-03:00</dhEvento><CNPJAutor>${author.doc}</CNPJAutor><chNFSe>${key}</chNFSe><${code}><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>1</cMotivo><xMotivo>Erro na emissão</xMotivo></${code}></infPedReg></pedRegEvento></infEvento></evento>`;
}

/** Notas de serviço no padrão ABRASF: a prefeitura exporta todas num arquivo só. */
export function cityServicesXml(notes: readonly SampleService[]): string {
  const doc = (value: string) => `<CpfCnpj>${value.length === 11 ? `<Cpf>${value}</Cpf>` : `<Cnpj>${value}</Cnpj>`}</CpfCnpj>`;
  const each = notes.map(
    (note) =>
      `<CompNfse><Nfse><InfNfse Id="nfse${note.number}"><Numero>${note.number}</Numero><CodigoVerificacao>A1B2C3D4</CodigoVerificacao><DataEmissao>${note.on}T09:30:00</DataEmissao><Competencia>${note.month ?? note.on.slice(0, 7)}-01</Competencia>` +
      `<Servico><Valores><ValorServicos>${money(note.total)}</ValorServicos><ValorIr>${money(note.irrf ?? 0)}</ValorIr><IssRetido>${note.withheld ? 1 : 2}</IssRetido><ValorIss>${money(note.iss ?? 0)}</ValorIss></Valores><ItemListaServico>4.01</ItemListaServico><Discriminacao>${esc(note.description ?? "Serviço de demonstração")}</Discriminacao></Servico>` +
      `<PrestadorServico><IdentificacaoPrestador>${doc(note.issuer.doc)}<InscricaoMunicipal>123</InscricaoMunicipal></IdentificacaoPrestador><RazaoSocial>${esc(note.issuer.name)}</RazaoSocial></PrestadorServico>` +
      (note.recipient ? `<TomadorServico><IdentificacaoTomador>${doc(note.recipient.doc)}</IdentificacaoTomador><RazaoSocial>${esc(note.recipient.name)}</RazaoSocial></TomadorServico>` : "") +
      `</InfNfse></Nfse>${note.cancelledOn ? `<NfseCancelamento><Confirmacao><InfConfirmacaoCancelamento><Sucesso>true</Sucesso><DataHora>${note.cancelledOn}T16:00:00</DataHora></InfConfirmacaoCancelamento></Confirmacao></NfseCancelamento>` : ""}</CompNfse>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?><ConsultarNfseResposta xmlns="http://www.abrasf.org.br/nfse.xsd"><ListaNfse>${each.join("")}</ListaNfse></ConsultarNfseResposta>`;
}
