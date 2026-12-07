/**
 * API Cobrança com QR Code do Bradesco (manual v1.0.6, 06/11/2026; Collection "Cobrança com QR Code Cliente
 * atualizada") — regras puras: montagem do registro do boleto híbrido (boleto + QR Code Pix), leitura da resposta,
 * mensagens de erro do banco e a conversão linha digitável → código de barras. Sem rede e sem segredo.
 * Ver docs/integracao-bradesco.md (parte 2b).
 */
import { isValidCnpj, isValidCpf } from "./documents";

/** Caminhos da API (os mesmos em homologação e produção; muda só o host). */
export const COBRANCA_PATHS = {
  registrar: "/boleto-hibrido/cobranca-registro/v1/gerarBoleto",
  consultar: "/boleto-hibrido/cobranca-consulta-titulo/v1/consultar",
  listarPagos: "/boleto-hibrido/cobranca-lista/v1/listar",
  baixar: "/boleto/cobranca-baixa/v1/baixar",
  alterar: "/boleto-hibrido/cobranca-alteracao/v1/alteraBoletoConsulta",
} as const;

/** Espécies de título mais usadas (tabela do manual). */
export const BOLETO_SPECIES: Record<number, string> = {
  2: "DM — Duplicata Mercantil",
  4: "DS — Duplicata de Prestação de Serviços",
  12: "NP — Nota Promissória",
  17: "RC — Recibo",
  18: "FAT — Fatura",
  19: "ND — Nota de Débito",
};

/** Dados do contrato de cobrança (por ambiente), guardados em `bank_integrations`. */
export interface BankCollectionSettings {
  /** CNPJ (14) ou CPF (11) do beneficiário — o dono do contrato de cobrança. */
  beneficiaryDocument: string;
  /** Agência com 4 dígitos, sem o dígito verificador. */
  agency: string;
  /** Conta de cobrança com até 7 dígitos, sem o dígito verificador. */
  account: string;
  /** Carteira (cidtfdProdCobr), normalmente 9. */
  wallet: number;
  /** Espécie do título (cespceTitloCobr). */
  species: number;
  /** Multa em % sobre o valor (0 = sem multa). */
  finePct: number;
  /** Juros em % ao mês (0 = sem juros); o banco cobra por dia (valor × % ÷ 30). */
  interestMonthPct: number;
  /** Dias após o vencimento para começar multa e juros (o banco exige no mínimo 1). */
  chargesFromDays: number;
  /** Dias após o vencimento para a baixa automática (decurso de prazo); 0 = o que estiver no contrato. */
  writeOffDays: number;
  updatedAt: string;
  updatedById: string;
  updatedByName: string;
}

/**
 * Exemplo do cenário «Gerar Boleto de Cobrança - Sucesso» da Collection oficial do Bradesco, linha por linha, para o
 * boleto de teste da homologação: é o pedido que o próprio banco documenta, então uma recusa com ele não vem do pedido
 * montado pelo INTEROS (em 07/12/2026 o exemplo exato voltou com o mesmo 403 em eco: a causa estava no acesso, não no
 * pedido). Vai exatamente como o Postman manda (CRLF, 4 espaços). É texto, e não objeto, porque a negociação
 * 111111111111111111 vai como número JSON maior que o inteiro seguro do JavaScript.
 */
const SANDBOX_SUCCESS_LINES = [
  '"ctitloCobrCdent": 0',
  '"registrarTitulo": 1',
  '"nroCpfCnpjBenef": 68542653',
  '"codUsuario": "APISERVIC"',
  '"filCpfCnpjBenef": "1018"',
  '"tipoAcesso": 2',
  '"digCpfCnpjBenef": 38',
  '"cpssoaJuridContr": ""',
  '"ctpoContrNegoc": ""',
  '"cidtfdProdCobr": 9',
  '"nseqContrNegoc": ""',
  '"cnegocCobr": 111111111111111111',
  '"filler": ""',
  '"eNseqContrNegoc": ""',
  '"tipoRegistro": 1',
  '"codigoBanco": 237',
  '"cprodtServcOper": ""',
  '"demisTitloCobr": "17.12.2024"',
  '"ctitloCliCdent": "TESTEBIA"',
  '"dvctoTitloCobr": "20.02.2025"',
  '"cidtfdTpoVcto": ""',
  '"vnmnalTitloCobr": 6000',
  '"cindcdEconmMoeda": 9',
  '"cespceTitloCobr": 2',
  '"qmoedaNegocTitlo": 0',
  '"ctpoProteTitlo": 0',
  '"cindcdAceitSacdo": "N"',
  '"ctpoPrzProte": 0',
  '"ctpoPrzDecurs": 0',
  '"ctpoProteDecurs": 0',
  '"cctrlPartcTitlo": 0',
  '"cindcdPgtoParcial": "N"',
  '"cformaEmisPplta": "02"',
  '"qtdePgtoParcial": 0',
  '"qtdDecurPrz": "0"',
  '"codNegativacao": "0"',
  '"diasNegativacao": "0"',
  '"ptxJuroVcto": 0',
  '"filler1": ""',
  '"vdiaJuroMora": 0',
  '"pmultaAplicVcto": 0',
  '"qdiaInicJuro": 0',
  '"vmultaAtrsoPgto": 0',
  '"pdescBonifPgto01": 0',
  '"qdiaInicMulta": 0',
  '"vdescBonifPgto01": 0',
  '"pdescBonifPgto02": 0',
  '"dlimDescBonif1": ""',
  '"vdescBonifPgto02": 0',
  '"pdescBonifPgto03": 0',
  '"dlimDescBonif2": ""',
  '"vdescBonifPgto03": 0',
  '"ctpoPrzCobr": 0',
  '"dlimDescBonif3": ""',
  '"pdescBonifPgto": 0',
  '"dlimBonifPgto": ""',
  '"vdescBonifPgto": 0',
  '"vabtmtTitloCobr": 0',
  '"filler2": ""',
  '"viofPgtoTitlo": 0',
  '"isacdoTitloCobr": "TESTE EMPRESA PGIT"',
  '"enroLogdrSacdo": "TESTE"',
  '"elogdrSacdoTitlo": "TESTE"',
  '"ecomplLogdrSacdo": "TESTE"',
  '"ccepSacdoTitlo": 6332',
  '"ebairoLogdrSacdo": "TESTE"',
  '"ccomplCepSacdo": 130',
  '"imunSacdoTitlo": "TESTE"',
  '"indCpfCnpjSacdo": 1',
  '"csglUfSacdo": "SP"',
  '"renderEletrSacdo": ""',
  '"cdddFoneSacdo": 0',
  '"nroCpfCnpjSacdo": 38453450803',
  '"bancoDeb": 0',
  '"cfoneSacdoTitlo": 0',
  '"agenciaDebDv": 0',
  '"agenciaDeb": 0',
  '"bancoCentProt": 0',
  '"contaDeb": 0',
  '"isacdrAvalsTitlo": ""',
  '"agenciaDvCentPr": 0',
  '"enroLogdrSacdr": "0"',
  '"elogdrSacdrAvals": ""',
  '"ecomplLogdrSacdr": ""',
  '"ccomplCepSacdr": 0',
  '"ebairoLogdrSacdr": ""',
  '"csglUfSacdr": ""',
  '"ccepSacdrTitlo": 0',
  '"imunSacdrAvals": ""',
  '"indCpfCnpjSacdr": 0',
  '"renderEletrSacdr": ""',
  '"nroCpfCnpjSacdr": 0',
  '"cdddFoneSacdr": 0',
  '"filler3": "0"',
  '"cfoneSacdrTitlo": 0',
  '"iconcPgtoSpi": ""',
  '"fase": "1"',
  '"cindcdCobrMisto": "S"',
  '"ialiasAdsaoCta": ""',
  '"ilinkGeracQrcd": ""',
  '"caliasAdsaoCta": ""',
  '"wqrcdPdraoMercd": ""',
  '"validadeAposVencimento": ""',
  '"filler4": ""',
  '"idLoc": ""',
];

export const SANDBOX_SUCCESS_EXAMPLE = {
  body: `{\r\n${SANDBOX_SUCCESS_LINES.map((line) => `    ${line}`).join(",\r\n")}\r\n}`,
  /** Datas e valor do exemplo (demisTitloCobr, dvctoTitloCobr e vnmnalTitloCobr), para o painel. */
  issueDate: "2024-12-17",
  dueDate: "2025-02-20",
  amountCents: 6000,
} as const;

export interface BeneficiaryParts {
  /** Raiz: 8 dígitos do CNPJ (ou 9 do CPF). */
  root: number;
  /** Filial do CNPJ (0 para CPF). */
  branch: number;
  /** Dígitos de controle. */
  check: number;
}

/** Separa o CNPJ/CPF do beneficiário em raiz, filial e controle (como a API pede). */
export function splitBeneficiaryDocument(document: string): BeneficiaryParts | null {
  const d = document.replace(/\D/g, "");
  if (d.length === 14 && isValidCnpj(d)) return { root: Number(d.slice(0, 8)), branch: Number(d.slice(8, 12)), check: Number(d.slice(12)) };
  if (d.length === 11 && isValidCpf(d)) return { root: Number(d.slice(0, 9)), branch: 0, check: Number(d.slice(9)) };
  return null;
}

/** Negociação do registro (18): agência (4) + 7 zeros + conta (7). */
export function negociacao18(agency: string, account: string): string {
  return `${agency.replace(/\D/g, "").padStart(4, "0").slice(-4)}0000000${account.replace(/\D/g, "").padStart(7, "0").slice(-7)}`;
}

/** Negociação das demais operações (11): agência (4) + conta (7). */
export function negociacao11(agency: string, account: string): string {
  return `${agency.replace(/\D/g, "").padStart(4, "0").slice(-4)}${account.replace(/\D/g, "").padStart(7, "0").slice(-7)}`;
}

/** Data no formato da API: "dd.mm.aaaa" (de "aaaa-mm-dd"). */
export function bradescoDate(isoDate: string): string {
  const [y, m, d] = isoDate.slice(0, 10).split("-");
  return `${d}.${m}.${y}`;
}

/** Percentual com 5 casas decimais ("2.00000"). */
export function pct5(value: number): string {
  return (Math.round(value * 100000) / 100000).toFixed(5);
}

/** Texto em maiúsculas, sem acento e cortado no tamanho do campo. */
export function bankText(value: string | undefined, max: number): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase()
    .slice(0, max);
}

export interface BoletoPayer {
  name: string;
  /** CPF (11) ou CNPJ (14). */
  document: string;
  street: string;
  number: string;
  complement?: string;
  district: string;
  city: string;
  uf: string;
  /** CEP com 8 dígitos. */
  cep: string;
  email?: string;
}

export interface BoletoRequest {
  beneficiary: BeneficiaryParts;
  negociacao18: string;
  wallet: number;
  species: number;
  /** Nosso número (11); 0 = o banco gera. */
  nossoNumero: number;
  /** "Seu número" (até 25): a referência do INTEROS. */
  seuNumero: string;
  issueDate: string;
  dueDate: string;
  amountCents: number;
  finePct: number;
  interestMonthPct: number;
  chargesFromDays: number;
  writeOffDays: number;
  payer: BoletoPayer;
}

/** Corpo do registro do boleto híbrido (layout do manual; campos não usados em zero ou em branco). */
export function buildBoletoPayload(r: BoletoRequest): Record<string, string | number> {
  const doc = r.payer.document.replace(/\D/g, "");
  const cep = r.payer.cep.replace(/\D/g, "").padStart(8, "0");
  // Multa e juros vão sempre em percentual (o manual pede valor OU percentual, nunca os dois).
  return {
    ctitloCobrCdent: r.nossoNumero,
    registrarTitulo: 1,
    nroCpfCnpjBenef: r.beneficiary.root,
    codUsuario: "APISERVIC",
    filCpfCnpjBenef: r.beneficiary.branch,
    tipoAcesso: 2,
    digCpfCnpjBenef: r.beneficiary.check,
    cpssoaJuridContr: 0,
    ctpoContrNegoc: 0,
    cidtfdProdCobr: r.wallet,
    nseqContrNegoc: 0,
    // Texto, como no exemplo de entrada do manual: 18 dígitos passam do inteiro seguro do JavaScript.
    cnegocCobr: r.negociacao18,
    filler: "",
    eNseqContrNegoc: 0,
    tipoRegistro: 1,
    codigoBanco: 237,
    cprodtServcOper: 0,
    demisTitloCobr: bradescoDate(r.issueDate),
    ctitloCliCdent: bankText(r.seuNumero, 25),
    dvctoTitloCobr: bradescoDate(r.dueDate),
    cidtfdTpoVcto: 0,
    vnmnalTitloCobr: r.amountCents,
    cindcdEconmMoeda: 6,
    cespceTitloCobr: r.species,
    qmoedaNegocTitlo: 0,
    ctpoProteTitlo: 0,
    cindcdAceitSacdo: "N",
    ctpoPrzProte: 0,
    ctpoPrzDecurs: 0,
    ctpoProteDecurs: 0,
    cctrlPartcTitlo: 0,
    cindcdPgtoParcial: "N",
    cformaEmisPplta: "02",
    qtdePgtoParcial: 0,
    qtdDecurPrz: r.writeOffDays > 0 ? String(r.writeOffDays) : "0",
    codNegativacao: "0",
    diasNegativacao: "0",
    ptxJuroVcto: r.interestMonthPct > 0 ? pct5(r.interestMonthPct) : 0,
    filler1: "",
    vdiaJuroMora: 0,
    qdiaInicJuro: r.interestMonthPct > 0 ? Math.max(1, r.chargesFromDays) : 0,
    pmultaAplicVcto: r.finePct > 0 ? pct5(r.finePct) : 0,
    vmultaAtrsoPgto: 0,
    qdiaInicMulta: r.finePct > 0 ? Math.max(1, r.chargesFromDays) : 0,
    pdescBonifPgto01: 0,
    vdescBonifPgto01: 0,
    dlimDescBonif1: "",
    pdescBonifPgto02: 0,
    vdescBonifPgto02: 0,
    dlimDescBonif2: "",
    pdescBonifPgto03: 0,
    vdescBonifPgto03: 0,
    dlimDescBonif3: "",
    ctpoPrzCobr: 0,
    pdescBonifPgto: 0,
    vdescBonifPgto: 0,
    dlimBonifPgto: "",
    vabtmtTitloCobr: 0,
    filler2: "",
    viofPgtoTitlo: 0,
    isacdoTitloCobr: bankText(r.payer.name, 70),
    elogdrSacdoTitlo: bankText(r.payer.street, 40),
    enroLogdrSacdo: bankText(r.payer.number, 10) || "0",
    ecomplLogdrSacdo: bankText(r.payer.complement, 15),
    ccepSacdoTitlo: Number(cep.slice(0, 5)),
    ccomplCepSacdo: Number(cep.slice(5)),
    ebairoLogdrSacdo: bankText(r.payer.district, 40),
    imunSacdoTitlo: bankText(r.payer.city, 30),
    csglUfSacdo: bankText(r.payer.uf, 2),
    indCpfCnpjSacdo: doc.length === 14 ? 2 : 1,
    nroCpfCnpjSacdo: Number(doc),
    renderEletrSacdo: (r.payer.email ?? "").slice(0, 70),
    cdddFoneSacdo: 0,
    cfoneSacdoTitlo: 0,
    bancoDeb: 0,
    agenciaDeb: 0,
    agenciaDebDv: 0,
    contaDeb: 0,
    bancoCentProt: 0,
    agenciaDvCentPr: 0,
    isacdrAvalsTitlo: "",
    elogdrSacdrAvals: "",
    enroLogdrSacdr: "0",
    ecomplLogdrSacdr: "",
    ccepSacdrTitlo: 0,
    ccomplCepSacdr: 0,
    ebairoLogdrSacdr: "",
    imunSacdrAvals: "",
    csglUfSacdr: "",
    indCpfCnpjSacdr: 0,
    nroCpfCnpjSacdr: 0,
    renderEletrSacdr: "",
    cdddFoneSacdr: 0,
    cfoneSacdrTitlo: 0,
    filler3: "0",
    iconcPgtoSpi: "",
    fase: "1",
    cindcdCobrMisto: "S",
    ialiasAdsaoCta: "",
    ilinkGeracQrcd: "",
    caliasAdsaoCta: "",
    wqrcdPdraoMercd: "",
    validadeAposVencimento: "",
    filler4: "",
    idLoc: "",
  };
}

/** Uma tentativa da chamada: formato do Authorization, se o token era novo e o status HTTP. */
export interface BankCallAttempt {
  /** "raw" = token puro (como na Collection); "bearer" = "Bearer <token>". */
  scheme: "raw" | "bearer";
  /** Token pedido de novo porque o anterior foi recusado. */
  freshToken: boolean;
  status: number;
}

/**
 * O que o banco respondeu numa chamada recusada, para o suporte. Sem segredo: nunca o token, a chave privada nem o
 * Client Secret — só o status, os cabeçalhos da resposta (sem cookies) e o começo do corpo.
 */
export interface BankCallDiagnostic {
  path: string;
  status: number;
  attempts: BankCallAttempt[];
  headers: Record<string, string>;
  body?: string;
  /** O corpo da resposta era o próprio pedido enviado (eco, sem mensagem do banco): não é guardado. */
  echo?: boolean;
  /** Final do Client ID da Cobrança (para achar a aplicação no portal) e se é o mesmo do Pix. */
  clientIdEnd?: string;
  sameCredentialAsPix?: boolean;
}

/** Cabeçalhos que nunca entram no diagnóstico. */
const PRIVATE_HEADERS = new Set(["set-cookie", "cookie", "authorization", "proxy-authorization"]);

/** O corpo da resposta é o próprio pedido (igual ao texto enviado, ou ao mesmo JSON com outra formatação)? */
export function isEchoOf(body: string, sent: string): boolean {
  if (!body.trim()) return false;
  if (body === sent) return true;
  try {
    return JSON.stringify(JSON.parse(body)) === JSON.stringify(JSON.parse(sent));
  } catch {
    return false;
  }
}

/**
 * Resume a resposta recusada: cabeçalhos (sem cookies, até 25, cada um com até 200 caracteres) e até 600 do corpo. Se
 * o corpo é o eco do pedido (`sent`), não é guardado: não diz nada além do que foi enviado e, em produção, teria os
 * dados do pagador.
 */
export function callDiagnostic(
  path: string,
  status: number,
  headers: Record<string, string | string[] | undefined>,
  body: string,
  attempts: BankCallAttempt[],
  sent?: string,
): BankCallDiagnostic {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || PRIVATE_HEADERS.has(name.toLowerCase()) || Object.keys(kept).length >= 25) continue;
    kept[name.toLowerCase()] = (Array.isArray(value) ? value.join(", ") : String(value)).slice(0, 200);
  }
  if (sent !== undefined && isEchoOf(body, sent)) return { path, status, attempts, headers: kept, echo: true };
  const text = body.replace(/\s+/g, " ").trim();
  return { path, status, attempts, headers: kept, ...(text ? { body: text.slice(0, 600) } : {}) };
}

/** Resultado do «Emitir boleto de teste» (homologação), guardado para o painel. Nada aqui é segredo. */
export interface BankIssueTest {
  at: string;
  byId: string;
  byName: string;
  ok: boolean;
  /** Motivo da recusa (quando ok = false). */
  message?: string;
  dueDate: string;
  amountCents: number;
  registration?: BoletoRegistration;
  /** Quando recusado: o que o banco respondeu (para o suporte). */
  diagnostic?: BankCallDiagnostic;
}

/** Boleto registrado, lido da resposta do banco. */
export interface BoletoRegistration {
  /** Nosso número (11 dígitos). */
  nossoNumero: string;
  linhaDigitavel: string;
  /** Código de barras com 44 dígitos (derivado da linha digitável). */
  codigoBarras: string;
  /** TXID do Pix do boleto. */
  txid?: string;
  /** Pix copia e cola (EMV); sem ele, o boleto saiu sem QR Code. */
  pixCopiaECola?: string;
  /** Endereço (location) do QR Code no Pix. */
  qrLocation?: string;
  /** Chave Pix do beneficiário usada no QR Code (a cadastrada no contrato). */
  pixKey?: string;
  status?: string;
  statusCode?: number;
}

const str = (v: unknown): string | undefined => (v === undefined || v === null || String(v).trim() === "" ? undefined : String(v).trim());

/** Junta as mensagens de erro do banco (os formatos variam por operação). */
export function bradescoErrorMessage(body: unknown, status: number): string {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const parts: string[] = [];
  const list = Array.isArray(b.listaErros) ? (b.listaErros as Record<string, unknown>[]) : [];
  for (const e of list) parts.push([str(e.codigoErro), str(e.descricaoErro) ?? str(e.mensagem)].filter(Boolean).join(" - "));
  for (const k of ["mensagem", "causa", "message", "description", "error_description", "descricaoErro"]) {
    const v = str(b[k]);
    if (v && !parts.includes(v) && !/^opera[cç][aã]o realizada com sucesso\.?$/i.test(v)) parts.push(v);
  }
  if (typeof body === "string" && body.trim()) parts.push(body.trim().slice(0, 200));
  return parts.length ? `O Bradesco recusou (${status}): ${parts.join(" · ").slice(0, 400)}` : `O Bradesco respondeu ${status} sem detalhar o motivo`;
}

/** Lê a resposta do registro; lança Error com a mensagem do banco quando não registrou. */
export function parseBoletoRegistration(body: unknown): BoletoRegistration {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const httpStatus = Number(b.statusHttp ?? b.status ?? 200);
  const linha = str(b.linhaDig10) ?? str(b.linhaDig);
  if (httpStatus !== 200) throw new Error(bradescoErrorMessage(body, httpStatus));
  if (!linha) throw new Error("O Bradesco respondeu sem a linha digitável: o boleto não foi registrado");
  const nosso = str(b.ctitloCobrCdent) ?? str(b.nossoNumero) ?? "";
  return {
    nossoNumero: nosso.replace(/\D/g, "").padStart(11, "0"),
    linhaDigitavel: linha.replace(/\s+/g, " "),
    codigoBarras: linhaDigitavelToBarcode(linha),
    ...(str(b.iconcPgtoSpi) ? { txid: str(b.iconcPgtoSpi) } : {}),
    // O copia e cola vai como veio: cada campo tem tamanho declarado e o CRC no fim (mexer em espaço o invalida).
    ...(str(b.wqrcdPdraoMercd) ? { pixCopiaECola: str(b.wqrcdPdraoMercd) } : {}),
    ...(str(b.ilinkGeracQrcd) ? { qrLocation: str(b.ilinkGeracQrcd)!.replace(/\s+/g, "") } : {}),
    ...(str(b.ialiasAdsaoCta) ? { pixKey: str(b.ialiasAdsaoCta) } : {}),
    ...(str(b.status10) ? { status: str(b.status10) } : {}),
    ...(b.codStatus10 !== undefined ? { statusCode: Number(b.codStatus10) } : {}),
  };
}

/** Dígito verificador geral do código de barras (módulo 11, pesos 2 a 9). */
export function barcodeCheckDigit(code43: string): number {
  let sum = 0;
  let weight = 2;
  for (let i = code43.length - 1; i >= 0; i--) {
    sum += Number(code43[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rest = 11 - (sum % 11);
  return rest === 0 || rest === 10 || rest === 11 ? 1 : rest;
}

/**
 * Linha digitável (47 dígitos) → código de barras (44): banco+moeda, DV geral, fator de vencimento + valor e o campo
 * livre (as 25 posições dos três primeiros campos, sem os dígitos de cada campo).
 */
export function linhaDigitavelToBarcode(linha: string): string {
  const d = linha.replace(/\D/g, "");
  if (d.length !== 47) return "";
  const field1 = d.slice(0, 10);
  const field2 = d.slice(10, 21);
  const field3 = d.slice(21, 32);
  const dv = d.slice(32, 33);
  const factorValue = d.slice(33, 47);
  const free = field1.slice(4, 9) + field2.slice(0, 10) + field3.slice(0, 10);
  return field1.slice(0, 4) + dv + factorValue + free;
}

/** CRC16-CCITT (polinômio 0x1021, início 0xFFFF) do padrão EMV do Pix, em 4 dígitos hexadecimais maiúsculos. */
export function pixCrc16(payload: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(payload)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Confere o Pix copia e cola: começa com o formato EMV ("000201") e o CRC do fim ("6304XXXX") bate. */
export function pixEmvValid(emv: string): boolean {
  if (!emv.startsWith("000201") || emv.length < 12) return false;
  const body = emv.slice(0, -4);
  return body.endsWith("6304") && pixCrc16(body) === emv.slice(-4).toUpperCase();
}

const DAY_MS = 86_400_000;
const utcDay = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / DAY_MS;

/**
 * Fator de vencimento do código de barras (FEBRABAN) para uma data `aaaa-mm-dd`: dias desde 07/10/1997 até 21/02/2025
 * (fator 9999); a partir de 22/02/2025 o fator recomeça em 1000 (dias desde 29/05/2022).
 */
export function boletoDueFactor(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  const day = utcDay(y, m, d);
  return day < utcDay(2025, 2, 22) ? day - utcDay(1997, 10, 7) : day - utcDay(2022, 5, 29);
}

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/**
 * Conferência do boleto que o banco devolveu, antes de usá-lo: no código de barras, o DV geral e o vencimento e o
 * valor iguais aos pedidos; no Pix copia e cola, o CRC. Devolve o que não confere (vazio = tudo certo).
 * O sandbox devolve dados de exemplo mascarados depois de calcular os dígitos (valor zerado, nome do recebedor trocado),
 * então lá a conferência falha de propósito (docs/integracao-bradesco.md).
 */
export function boletoRegistrationIssues(reg: Pick<BoletoRegistration, "codigoBarras" | "pixCopiaECola">, expected: { amountCents: number; dueDate: string }): string[] {
  const issues: string[] = [];
  const code = reg.codigoBarras;
  if (!/^\d{44}$/.test(code)) {
    issues.push("A linha digitável não tem os 47 dígitos esperados");
  } else {
    if (String(barcodeCheckDigit(code.slice(0, 4) + code.slice(5))) !== code[4]) issues.push("O dígito verificador do código de barras não confere");
    if (Number(code.slice(5, 9)) !== boletoDueFactor(expected.dueDate)) issues.push("O vencimento no código de barras é diferente do pedido");
    const cents = Number(code.slice(9, 19));
    if (cents !== expected.amountCents) issues.push(`O valor no código de barras (${BRL.format(cents / 100)}) é diferente do pedido (${BRL.format(expected.amountCents / 100)})`);
  }
  if (reg.pixCopiaECola && !pixEmvValid(reg.pixCopiaECola)) issues.push("O código de conferência (CRC) do Pix copia e cola não confere");
  return issues;
}
