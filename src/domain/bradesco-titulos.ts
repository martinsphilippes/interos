/**
 * API Cobrança com QR Code do Bradesco, parte 2b-2b (docs/integracao-bradesco.md): consulta de um título (situação,
 * pagamento e dados da 2ª via), lista dos títulos pagos (liquidados) e baixa (cancelamento, código 57 «conforme seu
 * pedido») — regras puras: montagem dos pedidos, leitura das respostas e o que cada situação do banco significa para a
 * cobrança do INTEROS. Sem rede e sem segredo.
 *
 * Os pedidos seguem os exemplos do manual (números JSON). As respostas mudam de formato entre as operações (datas
 * "dd/mm/aaaa", "ddmmaaaa" ou número sem o zero da frente; nomes de campo com maiúsculas diferentes entre a tabela e o
 * exemplo), então a leitura aceita as variações e nunca inventa: o que não vem, ou não se entende, fica de fora.
 */
import { linhaDigitavelToBarcode, negociacao11, splitBeneficiaryDocument, type BankCallDiagnostic, type BankCollectionSettings } from "./bradesco-cobranca";
import type { BillingChargeStatus } from "./types";

/** Tabela "Status do Título" do manual (consulta e baixa): o código e o texto do banco. */
export const TITLE_STATUS_TEXT: Record<number, string> = {
  1: "A VENCER / VENCIDO",
  2: "COM PAGAMENTO VINCULADO",
  3: "COM PAGTO VINCULADO E INSTRUCAO AGENDADA",
  4: "COM INSTRUCAO DE PROTESTO",
  5: "COM INSTR. DE PROTESTO E PAGTO VINCULADO",
  6: "EM PODER DO CARTORIO",
  7: "COM INSTR. E PEDIDO SUSTACAO - SEM BAIXA",
  8: "COM INSTR. E PEDIDO SUSTACAO - COM BAIXA",
  9: "EM CARTORIO E PEDIDO SUSTACAO - S/ BAIXA",
  10: "EM CARTORIO E PEDIDO SUSTACAO - C/ BAIXA",
  11: "COM BAIXA SOLICITADA",
  12: "COM EXECUCAO SOLICITADA",
  13: "PAGO NO DIA",
  14: "EM CARTORIO COM PAGAMENTO VINCULADO",
  15: "INSTR. PED. SUST. - S/ BAIXA - PGTO VINC",
  16: "INSTR. PED. SUST. - C/ BAIXA - PGTO VINC",
  17: "CARTORIO PED. SUST. - S/ BAIXA - PGTO VINC",
  18: "CARTORIO PED. SUST. - C/ BAIXA - PGTO VINC",
  19: "SUSTADO SEM REMESSA AO CARTORIO",
  20: "SUSTADO RETIRADO DE CARTORIO",
  21: "SUSTADO JUDICIALMENTE",
  22: "PENDENTE NO DISTRIBUIDOR",
  23: "TITULO COM IRREGULARIDADE",
  24: "AGUARDANDO APONTAMENTO DE IRREGULARIDADE",
  25: "AGUARDANDO SOLICIT. DE SUSTACAO C/ BAIXA",
  26: "AGUARDANDO SOLICIT. DE SUSTACAO S/ BAIXA",
  27: "SOLIC. SUSTACAO C/ ENVIO CARTOR. C/ BAIXA",
  28: "SOLIC. SUSTACAO C/ ENVIO CARTOR. S/ BAIXA",
  29: "EM CARTORIO COM EDITAL",
  30: "COM PAGAMENTO RETIDO",
  31: "COM INSTR NEGATIVACAO",
  32: "EM PROC NEGATIVACAO",
  33: "NEGATIVADO",
  34: "EXCL NEG S/ BAIXA",
  35: "EXCL NEG C/ BAIXA",
  51: "POR ACERTO (PAGAMENTO VIA QR CODE)",
  52: "BAIXA POR REGISTRO DUPLICADO",
  53: "POR DECURSO DE PRAZO",
  54: "POR MEDIDA JUDICIAL",
  55: "POR REMESSA (CEB)",
  56: "COBRADO - POR RASTREAMENTO",
  57: "CONFORME SEU PEDIDO",
  58: "PROTESTADO",
  59: "DEVOLVIDO",
  60: "ENTREGUE FRANCO DE PAGAMENTO",
  61: "PAGO",
  62: "PAGO EM CARTORIO",
  63: "SUSTADO RETIRADO DE CARTORIO",
  64: "SUSTADO SEM REMESSA A CARTORIO",
  65: "TRANSFERIDO PARA DESCONTO",
  66: "CREDITO EXDD",
  67: "CREDITO EXDD - PAGO EM CARTORIO",
  68: "COBRADO - POR BAIXA MANUAL",
  69: "COBRADO - POR BAIXA MANUAL - PAGO EM CARTORIO",
  70: "TRANSFERENCIA RECEBIVEIS",
  71: "DEVOLUCAO TRANSF RECEBIVEIS",
  72: "TRANSF. FUNDOS RECEB. / COBRANCA",
  73: "DEV. FUNDOS RECEB. / COBRANCA",
  98: "POR REGISTRO DUPLICADO",
  99: "COM REATIVACAO SOLICITADA",
};

/**
 * O que a situação do título no banco significa para a cobrança do INTEROS:
 * - aberto: a vencer ou vencido, sem pagamento;
 * - processando: pagamento vinculado, ainda não liquidado (o INTEROS espera virar pago);
 * - pago: liquidado pelo boleto ou pelo Pix do QR Code — o único caso que dá baixa;
 * - baixado: baixado sem pagamento (pedido, decurso de prazo, duplicidade...), o boleto não recebe mais;
 * - verificar: protesto, cartório, negativação, transferência, "cobrado" sem pagamento no banco ou código fora da
 *   tabela — o INTEROS não usa esses caminhos, então alguém confere no Net Empresa.
 */
export type BankTitleSituation = "aberto" | "processando" | "pago" | "baixado" | "verificar";

/**
 * Códigos de cada situação, pela descrição da tabela do manual. Pago: 13 «pago no dia» (o Pix aparece assim em minutos),
 * 51 «por acerto» (pago pelo QR Code), 61 «pago» e 62 «pago em cartório». [NÃO CONFERIDO com o banco] o "pagamento
 * vinculado" (2, 3, 5, 14 a 18) ainda não é a liquidação: o INTEROS não dá baixa por ele.
 */
const SITUATION_CODES: Record<Exclude<BankTitleSituation, "verificar">, readonly number[]> = {
  aberto: [1, 99],
  processando: [2, 3, 5, 14, 15, 16, 17, 18],
  pago: [13, 51, 61, 62],
  baixado: [11, 52, 53, 54, 55, 57, 98],
};

/** Situação de um código da tabela (código desconhecido: verificar). */
export function titleSituation(code: number | undefined): BankTitleSituation {
  if (code === undefined) return "verificar";
  for (const [situation, codes] of Object.entries(SITUATION_CODES)) if (codes.includes(code)) return situation as BankTitleSituation;
  return "verificar";
}

/** Situação do título → situação da cobrança no provedor (`chargeStatus`). */
export const SITUATION_CHARGE_STATUS: Record<BankTitleSituation, Exclude<BillingChargeStatus, "aguardando_emissao_manual" | "emissao_agendada">> = {
  aberto: "pendente",
  processando: "pendente",
  pago: "pago",
  baixado: "cancelado",
  verificar: "desconhecido",
};

/** Texto da situação para quem opera: o do banco, ou o da tabela pelo código. */
export function titleStatusLabel(code: number | undefined, bankText?: string): string {
  if (bankText) return bankText;
  if (code === undefined) return "situação não informada pelo banco";
  return TITLE_STATUS_TEXT[code] ?? `situação ${code} (fora da tabela do manual)`;
}

// ---------------------------------------------------------------------------
// Leitura tolerante
// ---------------------------------------------------------------------------

const fold = (key: string) =>
  key
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Valor do primeiro campo com um dos nomes, sem diferenciar maiúsculas e acentos ("Pagina" = "pagina"). */
function pick(obj: Record<string, unknown>, ...names: string[]): unknown {
  const wanted = new Set(names.map(fold));
  for (const [key, value] of Object.entries(obj)) if (wanted.has(fold(key))) return value;
  return undefined;
}

const objectOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const text = (v: unknown): string | undefined => (v === undefined || v === null || String(v).trim() === "" ? undefined : String(v).trim());

/** Número inteiro de um campo numérico (número ou texto só com dígitos); o resto, undefined. */
function integer(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isSafeInteger(v) ? v : undefined;
  const t = text(v);
  return t && /^\d+$/.test(t) ? Number(t) : undefined;
}

/** Centavos de um campo de valor do banco: o formato 9(n)v99 é um inteiro em centavos (texto com vírgula ou ponto não é aceito). */
const cents = integer;

function dayKey(y: number, m: number, d: number): string | undefined {
  if (y < 1990 || y > 2199 || m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return undefined;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Data de uma resposta do banco como "aaaa-mm-dd": "dd/mm/aaaa" (ou com ponto/hífen), "ddmmaaaa" em texto ou número —
 * que perde o zero da frente (1062017 = 01/06/2017) —, "aaaa-mm-dd" (com ou sem hora) ou "aaaammdd". Vazio, zero ou data
 * impossível: undefined.
 */
export function bankDateKey(value: unknown): string | undefined {
  const t = text(value);
  if (!t || /^0+$/.test(t)) return undefined;
  let m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(t);
  if (m) return dayKey(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s-].*)?$/.exec(t);
  if (m) return dayKey(Number(m[1]), Number(m[2]), Number(m[3]));
  if (/^\d{7,8}$/.test(t)) {
    const d8 = t.padStart(8, "0");
    return dayKey(Number(d8.slice(4)), Number(d8.slice(2, 4)), Number(d8.slice(0, 2))) ?? dayKey(Number(d8.slice(0, 4)), Number(d8.slice(4, 6)), Number(d8.slice(6)));
  }
  return undefined;
}

/** "aaaa-mm-dd" → número ddmmaaaa do pedido (o JSON perde o zero da frente, como nos exemplos da Collection). */
export function bankDateNumber(key: string): number {
  const [y, m, d] = key.slice(0, 10).split("-");
  return Number(`${d}${m}${y}`);
}

/** Nosso número com 11 dígitos (como o banco devolve no registro). */
export function nossoNumero11(value: string | number): string {
  return String(value).replace(/\D/g, "").padStart(11, "0");
}

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

/** Onde está o título no banco: o contrato de cobrança (beneficiário, agência, conta e carteira) e o nosso número. */
export interface TitleRef {
  collection: Pick<BankCollectionSettings, "beneficiaryDocument" | "agency" | "account" | "wallet">;
  nossoNumero: string;
}

function beneficiaryOf(collection: TitleRef["collection"]) {
  const b = splitBeneficiaryDocument(collection.beneficiaryDocument);
  if (!b) throw new Error("O CNPJ do beneficiário nos dados do contrato de cobrança é inválido");
  return b;
}

function nossoNumeroValue(raw: string): number {
  const digits = raw.replace(/\D/g, "");
  if (!digits || digits.length > 11 || /^0+$/.test(digits)) throw new Error(`Nosso número inválido (${raw || "vazio"})`);
  return Number(digits);
}

/** Pedido da consulta de um título (2ª via): o layout do manual, com a negociação de 11 dígitos. */
export function buildConsultaPayload(ref: TitleRef): Record<string, number | string> {
  const b = beneficiaryOf(ref.collection);
  return {
    contaProduto: Number(negociacao11(ref.collection.agency, ref.collection.account)),
    controleCpfCnpjUsuario: b.check,
    cpfCnpjUsuario: b.root,
    filialCnpjUsuario: b.branch,
    idProduto: ref.collection.wallet,
    nomePersonalizado: "",
    nossoNumero: nossoNumeroValue(ref.nossoNumero),
    seqTitulo: 0,
    status: 0,
  };
}

/** Código de baixa usado pelo INTEROS: 57, «conforme seu pedido» (o beneficiário cancela o boleto). */
export const WRITE_OFF_CODE = 57;

/** Pedido de baixa (cancelamento) de um título. */
export function buildWriteOffPayload(ref: TitleRef): Record<string, unknown> {
  const b = beneficiaryOf(ref.collection);
  return {
    cpfCnpj: { cpfCnpj: b.root, filial: b.branch, controle: b.check },
    produto: ref.collection.wallet,
    negociacao: Number(negociacao11(ref.collection.agency, ref.collection.account)),
    nossoNumero: nossoNumeroValue(ref.nossoNumero),
    sequencia: 0,
    codigoBaixa: WRITE_OFF_CODE,
  };
}

/** Quantos dias para trás a lista de pagos alcança (manual: até 60 dias da data de pagamento). */
export const PAID_LIST_MAX_DAYS = 60;

/**
 * Pedido da lista de títulos pagos por data de pagamento (`aaaa-mm-dd`, de/até). `previousPage` é o número da página
 * devolvido pela chamada anterior (0 na primeira). Os filtros que não se usam vão 0, como o manual pede.
 */
export function buildPaidListPayload(input: { collection: TitleRef["collection"]; paidFrom: string; paidTo: string; previousPage: number }): Record<string, unknown> {
  const b = beneficiaryOf(input.collection);
  if (input.paidFrom > input.paidTo) throw new Error("A data inicial da lista de pagos é depois da final");
  return {
    cpfCnpj: { cpfCnpj: b.root, filial: b.branch, controle: b.check },
    produto: input.collection.wallet,
    negociacao: Number(negociacao11(input.collection.agency, input.collection.account)),
    dataMovimentoDe: 0,
    dataMovimentoAte: 0,
    dataPagamentoDe: bankDateNumber(input.paidFrom),
    dataPagamentoAte: bankDateNumber(input.paidTo),
    origemPagamento: 0,
    valorTituloDe: 0,
    valorTituloAte: 0,
    paginaAnterior: input.previousPage,
  };
}

// ---------------------------------------------------------------------------
// Respostas
// ---------------------------------------------------------------------------

/** Status que o banco declara no corpo (número; o texto da situação, como na consulta, não conta). */
function declaredStatus(body: Record<string, unknown>): number | undefined {
  return integer(pick(body, "statusHttp")) ?? integer(body.status);
}

/** Mensagens de sucesso do banco, que não explicam recusa nenhuma ("Operação realizada com sucesso", código CBTT0000). */
const isSuccessMessage = (m: string) => /^(operacao realizada com sucesso\.?|cbtt0000)$/.test(fold(m));

/** Mensagem e causa do banco juntas, sem as de sucesso (para recusas e para reconhecer códigos como CBTT0157). */
function bankMessages(body: Record<string, unknown>): string {
  return [text(pick(body, "mensagem")), text(pick(body, "causa")), text(pick(body, "codMensagem"))]
    .filter((m): m is string => !!m && !isSuccessMessage(m))
    .join(" · ");
}

/** Título consultado: situação e, quando vêm, o pagamento e os dados da 2ª via. */
export interface TitleConsultation {
  /** Nosso número consultado (11 dígitos). */
  nossoNumero: string;
  statusCode?: number;
  /** Situação como o banco escreve (ou a da tabela). */
  statusText: string;
  situation: BankTitleSituation;
  /** [NÃO CONFERIDO] "snumero" da resposta, que parece ser o seu número do título. */
  seuNumero?: string;
  amountCents?: number;
  dueDate?: string;
  /** Valor e data do pagamento (campos do exemplo de resposta, fora da tabela do manual: só quando vêm preenchidos). */
  paidCents?: number;
  paidAt?: string;
  writtenOffAt?: string;
  writeOffText?: string;
  /**
   * "dataLimitePgt" da consulta: data-limite para pagamento do título (no exemplo do manual, 21 dias depois do
   * vencimento). [NÃO CONFERIDO] num boleto real do contrato da Intercert.
   */
  paymentDeadline?: string;
  linhaDigitavel?: string;
  codigoBarras?: string;
  pixCopiaECola?: string;
}

/**
 * Lê a resposta da consulta. Na consulta o campo "status" é o TEXTO da situação; o código vem em "codStatus". Sem o
 * código da situação, é recusa: lança Error com a mensagem do banco.
 */
export function parseTitleConsultation(body: unknown, nossoNumero: string): TitleConsultation {
  const b = objectOf(body);
  const code = integer(pick(b, "codStatus"));
  if (!code) {
    const declared = declaredStatus(b);
    const message = bankMessages(b);
    throw new Error(message ? `O Bradesco recusou a consulta${declared ? ` (${declared})` : ""}: ${message.slice(0, 300)}` : "O Bradesco respondeu a consulta sem a situação do título");
  }
  const statusText = typeof b.status === "string" && !/^\d+$/.test(b.status.trim()) ? text(b.status) : undefined;
  const seuNumero = text(pick(b, "snumero"));
  const amountCents = cents(pick(b, "valMoeda")) ?? cents(pick(b, "valorMoedaBol"));
  const dueDate = bankDateKey(pick(b, "dataVencto")) ?? bankDateKey(pick(b, "dataVenctoBol"));
  const paidCents = cents(pick(b, "vlrPagto"));
  const paidAt = bankDateKey(pick(b, "dtPagto"));
  const writtenOffAt = bankDateKey(pick(b, "dtBaixa"));
  const writeOffText = text(pick(b, "descBaixa"));
  const paymentDeadline = bankDateKey(pick(b, "dataLimitePgt"));
  const linha = text(pick(b, "linhaDig"));
  const emv = text(pick(b, "semvQrcode"));
  return {
    nossoNumero: nossoNumero11(nossoNumero),
    statusCode: code,
    statusText: titleStatusLabel(code, statusText),
    situation: titleSituation(code),
    ...(seuNumero ? { seuNumero } : {}),
    ...(amountCents !== undefined ? { amountCents } : {}),
    ...(dueDate ? { dueDate } : {}),
    // Zero no valor pago é "sem pagamento" (como no exemplo do manual).
    ...(paidCents ? { paidCents } : {}),
    ...(paidAt ? { paidAt } : {}),
    ...(writtenOffAt ? { writtenOffAt } : {}),
    ...(writeOffText ? { writeOffText } : {}),
    ...(paymentDeadline ? { paymentDeadline } : {}),
    ...(linha ? { linhaDigitavel: linha.replace(/\s+/g, " "), codigoBarras: linhaDigitavelToBarcode(linha) } : {}),
    // Copia e cola como veio: mexer em espaço invalida o CRC.
    ...(emv?.startsWith("000201") ? { pixCopiaECola: emv } : {}),
  };
}

/** Um pagamento da lista de títulos pagos. */
export interface PaidTitle {
  nossoNumero: string;
  seuNumero?: string;
  dueDate?: string;
  /** Data em que o cliente pagou. */
  paidAt?: string;
  /** Data do crédito na conta (movimento). */
  creditAt?: string;
  amountCents?: number;
  paidCents?: number;
  /** Pago pelo Pix do QR Code. */
  viaPix: boolean;
  txid?: string;
  /** Canal do pagamento, como o banco escreve (ex.: "COMPENSACAO ELETRONI"). */
  channel?: string;
  /** Sequência do pagamento no título. */
  paymentSequence?: number;
}

export interface PaidTitlesPage {
  titles: PaidTitle[];
  /** Número da página devolvido (vai em `paginaAnterior` na chamada seguinte). */
  page: number;
  /** O banco tem mais títulos para mostrar. */
  more: boolean;
}

/**
 * Recusa que significa lista vazia (nenhum título pago no período): "CBTT0021 - NÃO HÁ DADOS PARA ESTA PESQUISA" com
 * status 412 — conferido em produção em 29/12/2026, antes de qualquer boleto pago (confirmar com o primeiro pago na
 * lista) — e "CBTT0157 SOLICITACAO INEXISTENTE" [NÃO CONFERIDO]. Tratar como vazia faz a conciliação só esperar o dia
 * seguinte; tratar como erro avisaria falha todo dia sem pagamento e mandaria consultar um a um todos os boletos em
 * aberto. O CBTT0021 com outro status continua erro: uma pesquisa malfeita não pode virar "ninguém pagou".
 * `status`: o HTTP da resposta ou o declarado no corpo.
 */
export function isEmptyPaidList(body: unknown, status?: number): boolean {
  // O código pode vir em `mensagem`/`causa`, na `listaErros` ou no texto puro: procura no corpo inteiro.
  let all: string;
  try {
    all = typeof body === "string" ? body : JSON.stringify(body ?? "");
  } catch {
    all = bankMessages(objectOf(body));
  }
  if (/CBTT0157/.test(all)) return true;
  const declared = status ?? (typeof body === "object" && body ? declaredStatus(objectOf(body)) : undefined);
  return declared === 412 && /CBTT0021/.test(all);
}

/** Lê uma página da lista de pagos; lança Error com a mensagem do banco quando ele declara recusa ou quando falta a lista de títulos. */
export function parsePaidTitlesPage(body: unknown): PaidTitlesPage {
  const b = objectOf(body);
  const declared = declaredStatus(b);
  if (declared !== undefined && declared !== 200) {
    if (isEmptyPaidList(b, declared)) return { titles: [], page: 0, more: false };
    const message = bankMessages(b);
    throw new Error(message ? `O Bradesco recusou a lista de pagos (${declared}): ${message.slice(0, 300)}` : `O Bradesco recusou a lista de pagos (${declared})`);
  }
  const list = pick(b, "titulos");
  if (!Array.isArray(list)) {
    // Sem a lista de títulos, só é página vazia quando o banco diz que são zero títulos: resposta ilegível nunca vira
    // "ninguém pagou" (o cliente que pagou seria cobrado de novo).
    if (integer(pick(b, "qtdeTitulos")) === 0) return { titles: [], page: integer(pick(b, "pagina")) ?? 0, more: false };
    const message = bankMessages(b);
    throw new Error(message ? `O Bradesco respondeu a lista de pagos sem a lista de títulos: ${message.slice(0, 300)}` : "O Bradesco respondeu a lista de pagos sem a lista de títulos");
  }
  const titles: PaidTitle[] = [];
  for (const item of list) {
    const t = objectOf(item);
    const nosso = integer(pick(t, "nossoNumero"));
    if (!nosso) continue;
    const seuNumero = text(pick(t, "seuNumero"));
    const dueDate = bankDateKey(pick(t, "dataVencimento"));
    const paidAt = bankDateKey(pick(t, "dataPagamento"));
    const creditAt = bankDateKey(pick(t, "dataMovimento"));
    const amountCents = cents(pick(t, "valorTitulo"));
    const paidCents = cents(pick(t, "valorPagamento"));
    const txid = text(pick(t, "txId"));
    const channel = text(pick(t, "descricaoOrigemPagamento"));
    const sequence = integer(pick(t, "numeroSequenciaPagamento"));
    titles.push({
      nossoNumero: nossoNumero11(nosso),
      ...(seuNumero ? { seuNumero } : {}),
      ...(dueDate ? { dueDate } : {}),
      ...(paidAt ? { paidAt } : {}),
      ...(creditAt ? { creditAt } : {}),
      ...(amountCents !== undefined ? { amountCents } : {}),
      ...(paidCents !== undefined ? { paidCents } : {}),
      viaPix: text(pick(t, "indicadorPagoQrCode"))?.toUpperCase() === "S",
      ...(txid ? { txid } : {}),
      ...(channel ? { channel } : {}),
      ...(sequence !== undefined ? { paymentSequence: sequence } : {}),
    });
  }
  const more = text(pick(b, "indMaisPagina", "indicadorMaisPaginas"))?.toUpperCase() === "S" || /CBTT0018/.test(bankMessages(b));
  return { titles, page: integer(pick(b, "pagina")) ?? 0, more };
}

/** Resposta da baixa. */
export interface TitleWriteOff {
  /** Situação do título depois do pedido (57 = baixado conforme seu pedido). */
  statusCode?: number;
  previousStatusCode?: number;
  /** Data e hora da solicitação, como o banco escreve ("aaaa-mm-dd-hh.mm.ss.ffffff"). */
  requestedAt?: string;
  message?: string;
}

/** Lê a resposta da baixa; lança Error com a mensagem do banco quando ele declara recusa. */
export function parseTitleWriteOff(body: unknown): TitleWriteOff {
  const b = objectOf(body);
  const declared = declaredStatus(b);
  const message = bankMessages(b);
  if (declared !== undefined && declared !== 200) throw new Error(message ? `O Bradesco recusou a baixa (${declared}): ${message.slice(0, 300)}` : `O Bradesco recusou a baixa (${declared})`);
  const raw = pick(b, "dados");
  const dados = objectOf(Array.isArray(raw) ? raw[0] : raw);
  const status = integer(pick(dados, "status"));
  const previous = integer(pick(dados, "statusAnterior"));
  return {
    ...(status !== undefined ? { statusCode: status } : {}),
    ...(previous !== undefined ? { previousStatusCode: previous } : {}),
    ...(text(pick(dados, "dataHoraSolicitacao")) ? { requestedAt: text(pick(dados, "dataHoraSolicitacao")) } : {}),
    ...(message ? { message } : {}),
  };
}

/** A resposta confirma a baixa: situação 57 ou a mensagem de sucesso CBTT0532 («solicitação de baixa efetuada»). */
export function writeOffConfirmed(w: TitleWriteOff): boolean {
  return w.statusCode === WRITE_OFF_CODE || /CBTT0532/.test(w.message ?? "");
}

// ---------------------------------------------------------------------------
// Teste no sandbox
// ---------------------------------------------------------------------------

const postman = (lines: string[]) => lines.join("\r\n");

/** Pedido da consulta da Collection (como o Postman manda), com o nosso número de um exemplo que o simulador conhece. */
const sandboxConsulta = (nossoNumero: number) =>
  postman([
    "{",
    '    "contaProduto": 38610041000,',
    '    "controleCpfCnpjUsuario": 38,',
    '    "cpfCnpjUsuario": 68542653,',
    '    "filialCnpjUsuario": 1018,',
    '    "idProduto": 9,',
    '    "nomePersonalizado": "",',
    `    "nossoNumero": ${nossoNumero},`,
    '    "seqTitulo": 0,',
    '    "status": 0',
    "}",
  ]);

/**
 * Exemplos que o simulador do Bradesco reconhece para a consulta, a lista de pagos e a baixa, exatamente como o Postman
 * manda (CRLF, 4 espaços) — no sandbox o banco responde só aos exemplos prontos. Usados pelo «Testar consulta, lista e
 * baixa» (homologação). Dados fictícios do banco.
 *
 * Consulta: o pedido é o da Collection, mas o nosso número dela (970039324) o simulador não conhece. A recusa 422 de
 * 10/12/2026 listou os exemplos que ele conhece: 974439324 (em aberto, `200.json` — o do manual), 33360000086 (pago,
 * `200-PAGO.json`) e 1 (baixado, `200-BAIXA.json`). Os três provam que o INTEROS lê cada situação como deve; é a
 * situação "pago" que quita a cobrança no INTEROS.
 */
export const SANDBOX_TITLE_EXAMPLES = {
  consulta: { nossoNumero: "974439324", expected: "aberto", body: sandboxConsulta(974439324) },
  consultaPaga: { nossoNumero: "33360000086", expected: "pago", body: sandboxConsulta(33360000086) },
  consultaBaixada: { nossoNumero: "1", expected: "baixado", body: sandboxConsulta(1) },
  lista: {
    body: postman([
      "{",
      '    "cpfCnpj": {',
      '        "cpfCnpj": 114383908,',
      '        "filial": 0,',
      '        "controle": 7',
      "    },",
      '    "produto": 9,',
      '    "negociacao": 28560230114,',
      '    "dataMovimentoDe": 0,',
      '    "dataMovimentoAte": 0,',
      '    "dataPagamentoDe": 14092017,',
      '    "dataPagamentoAte": 15092025,',
      '    "origemPagamento": 0,',
      '    "valorTituloDe": 0,',
      '    "valorTituloAte": 0,',
      '    "paginaAnterior": 0',
      "}",
    ]),
  },
  baixa: {
    body: postman([
      "{",
      '    "cpfCnpj": {',
      '        "cpfCnpj": "1234567",',
      '        "filial": "1",',
      '        "controle": "99"',
      "    },",
      '    "produto": 9,',
      '    "negociacao": 28560222654,',
      '    "nossoNumero": "50150001462",',
      '    "sequencia": 0,',
      '    "codigoBaixa": 57',
      "}",
    ]),
  },
} as const;

export const TITLE_TEST_APIS = ["consulta", "consulta_paga", "consulta_baixada", "lista", "baixa"] as const;
export type TitleTestApi = (typeof TITLE_TEST_APIS)[number];
export const TITLE_TEST_API_LABELS: Record<TitleTestApi, string> = {
  consulta: "Consulta do boleto em aberto",
  consulta_paga: "Consulta do boleto pago",
  consulta_baixada: "Consulta do boleto baixado",
  lista: "Lista de boletos pagos",
  baixa: "Baixa (cancelamento)",
};

/** A situação do título em palavras (mensagens do teste). */
export const TITLE_SITUATION_LABELS: Record<BankTitleSituation, string> = {
  aberto: "em aberto",
  processando: "com pagamento em processamento",
  pago: "pago",
  baixado: "baixado",
  verificar: "a verificar no Net Empresa",
};

/** Resultado do «Testar consulta, lista e baixa» (homologação), guardado para o painel. Nada aqui é segredo. */
export interface BankTitlesTest {
  at: string;
  byId: string;
  byName: string;
  results: { api: TitleTestApi; ok: boolean; message: string; diagnostic?: BankCallDiagnostic }[];
}
