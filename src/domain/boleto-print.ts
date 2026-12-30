/**
 * PDF do boleto emitido pelo INTEROS no Bradesco (parte 2b-2d; docs/integracao-bradesco.md): a API Cobrança com QR
 * Code não devolve PDF (`cformaEmisPplta` "02" = o beneficiário emite), então o INTEROS monta a ficha de compensação
 * e o recibo do pagador com o que o banco devolveu e já foi conferido. Regras puras, sem rede e sem banco de dados:
 * - o dígito do nosso número do Bradesco (módulo 11, pesos 2 a 7 sobre carteira + nosso número), conferido com os
 *   pares nosso número/dígito da lista de pagos da Collection oficial;
 * - o código de barras "2 de 5 intercalado" (ITF) do padrão FEBRABAN, em larguras de barra e espaço;
 * - o modelo do boleto (os textos de cada campo) a partir da cobrança, do contrato de cobrança e do cadastro do
 *   cliente, que só sai se o boleto gravado confere de novo (código de barras, linha digitável, valor, vencimento,
 *   conta do contrato e Pix) — um PDF com boleto errado faria o cliente pagar errado.
 */
import { BOLETO_SPECIES, boletoRegistrationIssues, boletoSeuNumero, linhaDigitavelToBarcode, type BankCollectionSettings, type PayerSource } from "./bradesco-cobranca";
import type { Billing } from "./types";

/** Banco e código de compensação impressos no boleto (237 = Bradesco; 2 = dígito do código). */
export const BOLETO_BANK = { name: "Bradesco", code: "237-2" } as const;

/** Provedor de cobrança cujo boleto o INTEROS imprime (o mesmo nome do adaptador, `BRADESCO_PROVIDER`). */
const BRADESCO = "bradesco";

/** Texto do campo "Local de pagamento" (na Nova Plataforma da Cobrança o boleto registrado é pago em qualquer banco). */
export const BOLETO_PAYMENT_PLACE = "Pagável em qualquer banco ou correspondente bancário";

/** O pagamento por Pix também quita o boleto (boleto híbrido): orientação ao lado do QR Code. */
export const BOLETO_PIX_HINT = "Abra o app do seu banco e leia o QR Code ao lado, ou use o Pix copia e cola abaixo.";

/**
 * Dígito do nosso número do Bradesco: módulo 11 com pesos 2 a 7 (da direita para a esquerda) sobre a carteira (2) +
 * o nosso número (11); resto 0 → "0", resto 1 → "P", senão 11 − resto. Conferido com os pares nosso número/dígito da
 * lista de pagos da Collection oficial (carteira 09).
 */
export function nossoNumeroCheckDigit(wallet: number, nossoNumero: string): string {
  const digits = `${String(wallet).padStart(2, "0")}${nossoNumero.replace(/\D/g, "").padStart(11, "0")}`;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) sum += Number(digits[digits.length - 1 - i]) * (2 + (i % 6));
  const rest = sum % 11;
  return rest === 0 ? "0" : rest === 1 ? "P" : String(11 - rest);
}

/** "Carteira/Nosso número-dígito", como sai no boleto (ex.: 09/00970021236-P). */
export function formatNossoNumero(wallet: number, nossoNumero: string): string {
  const nn = nossoNumero.replace(/\D/g, "").padStart(11, "0");
  return `${String(wallet).padStart(2, "0")}/${nn}-${nossoNumeroCheckDigit(wallet, nn)}`;
}

/** Padrões "2 de 5" de cada dígito (1 = elemento largo), na ordem barra/espaço de cada posição. */
const ITF_PATTERNS = ["00110", "10001", "01001", "11000", "00101", "10100", "01100", "00011", "10010", "01010"];

/** Medidas do código de barras do boleto (padrão FEBRABAN): barra estreita de 0,254 mm, larga = 3 estreitas, 13 mm de altura. */
export const ITF_NARROW_MM = 0.254;
export const ITF_WIDE_RATIO = 3;
export const ITF_HEIGHT_MM = 13;

/**
 * Larguras (em barras estreitas) do código "2 de 5 intercalado": começa com barra e alterna barra e espaço — início
 * (barra, espaço, barra, espaço estreitos), cada par de dígitos (o 1º nas barras, o 2º nos espaços) e o fim (barra
 * larga, espaço estreito, barra estreita). Os 44 dígitos do boleto dão 405 estreitas (≈ 103 mm).
 */
export function itfWidths(digits: string, wide = ITF_WIDE_RATIO): number[] {
  if (!/^\d+$/.test(digits) || digits.length % 2 !== 0) throw new Error("O código de barras ITF precisa de um número par de dígitos");
  const widths = [1, 1, 1, 1];
  for (let i = 0; i < digits.length; i += 2) {
    const bars = ITF_PATTERNS[Number(digits[i])];
    const spaces = ITF_PATTERNS[Number(digits[i + 1])];
    for (let k = 0; k < 5; k++) widths.push(bars[k] === "1" ? wide : 1, spaces[k] === "1" ? wide : 1);
  }
  widths.push(wide, 1, 1);
  return widths;
}

/** Regras do boleto que saem nas instruções (as mesmas registradas no banco pelo contrato de cobrança). */
export type BoletoTerms = Pick<BankCollectionSettings, "finePct" | "interestMonthPct" | "chargesFromDays" | "writeOffDays">;

const pct = (n: number) => `${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;

/**
 * Instruções de responsabilidade do beneficiário: multa e juros depois do vencimento (a partir de quantos dias) e o
 * prazo da baixa automática. Sem multa nem juros, e com a baixa "a do contrato" (0), não há o que instruir.
 */
export function boletoInstructions(terms: BoletoTerms): string[] {
  const lines: string[] = [];
  const from = terms.chargesFromDays <= 1 ? "Após o vencimento" : `A partir de ${terms.chargesFromDays} dias após o vencimento`;
  const charges = [terms.finePct > 0 ? `multa de ${pct(terms.finePct)}` : "", terms.interestMonthPct > 0 ? `juros de ${pct(terms.interestMonthPct)} ao mês` : ""].filter(Boolean);
  if (charges.length > 0) lines.push(`${from}, cobrar ${charges.join(" e ")}.`);
  if (terms.writeOffDays > 0) lines.push(`Não receber após ${terms.writeOffDays} dias do vencimento.`);
  return lines;
}

/** Sigla da espécie do título (ex.: "DS" de "DS — Duplicata de Prestação de Serviços"). */
export function speciesCode(species: number): string {
  return BOLETO_SPECIES[species]?.split(" — ")[0] ?? String(species);
}

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brDate = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;

export function formatDocumentNumber(value: string): string {
  const d = value.replace(/\D/g, "");
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  return value;
}

/** Endereço do pagador numa linha (o que houver no cadastro). */
function payerAddress(a: PayerSource["address"]): string {
  if (!a) return "";
  const cep = (a.zip ?? "").replace(/\D/g, "");
  const street = [a.street?.trim(), a.number?.trim()].filter(Boolean).join(", ");
  const city = [a.city?.trim(), a.state?.trim().toUpperCase()].filter(Boolean).join("/");
  return [street, a.complement?.trim(), a.district?.trim(), city, cep.length === 8 ? `CEP ${cep.slice(0, 5)}-${cep.slice(5)}` : ""].filter(Boolean).join(" · ");
}

/** Textos de cada campo do boleto, prontos para o PDF. */
export interface BoletoPrintModel {
  bank: typeof BOLETO_BANK;
  linhaDigitavel: string;
  /** 44 dígitos (o código de barras ITF). */
  codigoBarras: string;
  dueDate: string;
  amount: string;
  paymentPlace: string;
  beneficiary: { name: string; document: string; address: string };
  /** Agência / conta de cobrança (sem os dígitos, que o INTEROS não guarda). */
  agencyAccount: string;
  nossoNumero: string;
  /** "Seu número": o mesmo registrado no banco (contrato + tipo e parcela). */
  documentNumber: string;
  documentDate: string;
  processingDate: string;
  species: string;
  accept: string;
  wallet: string;
  currency: string;
  instructions: string[];
  /** O que o boleto cobra (ex.: "Mensalidade 3 · contrato CT-2026-0001"). */
  description: string;
  payer: { name: string; document: string; address: string };
  /** Pix copia e cola do boleto híbrido (sem ele, o boleto vale pelo código de barras). */
  pixCopiaECola?: string;
}

export interface BoletoPrintInput {
  billing: Pick<Billing, "type" | "installment" | "amount" | "dueDate" | "status" | "provider" | "externalId" | "boleto" | "pix" | "emissionProblems"> & Partial<Pick<Billing, "contractId" | "reference">>;
  /** Rótulo da cobrança (ex.: "Mensalidade 3"). */
  billingLabel: string;
  /** Número do contrato ou, sem contrato, o da cobrança avulsa (`reference`). */
  contractNumber: string;
  client: PayerSource;
  /** Contrato de cobrança do Bradesco em produção (sem ele, não há boleto do banco para imprimir). */
  settings?: BankCollectionSettings;
}

const STATUS_TEXT: Partial<Record<Billing["status"], string>> = { paga: "paga", cancelada: "cancelada" };

/**
 * A cobrança tem boleto para o PDF: em aberto, com o boleto emitido pelo INTEROS no Bradesco (nosso número, linha
 * digitável e código de barras) e fora do "a conferir". O menu da cobrança usa para mostrar «Boleto em PDF»; o PDF
 * ainda confere tudo de novo (`boletoPrintModel`).
 */
export function hasPrintableBoleto(b: Partial<Pick<Billing, "status" | "provider" | "externalId" | "boleto" | "emissionProblems">>): boolean {
  if (!b.status || STATUS_TEXT[b.status]) return false;
  return b.provider === BRADESCO && Boolean(b.externalId && b.boleto?.codigoBarras && b.boleto.linhaDigitavel && b.boleto.nossoNumero) && (b.emissionProblems ?? []).length === 0;
}

/**
 * Modelo do boleto para o PDF — só da cobrança em aberto com boleto emitido pelo INTEROS no Bradesco, fora do "a
 * conferir", e só se o boleto gravado confere de novo com a cobrança e com o contrato de cobrança. Devolve os
 * problemas, em português, quando não dá para gerar.
 */
export function boletoPrintModel(input: BoletoPrintInput): { ok: true; model: BoletoPrintModel } | { ok: false; problems: string[] } {
  const { billing, settings, client } = input;
  const closed = STATUS_TEXT[billing.status];
  if (closed) return { ok: false, problems: [`A cobrança está ${closed}: o boleto não vai mais ao cliente`] };
  if ((billing.emissionProblems ?? []).length > 0) return { ok: false, problems: ["O boleto está a conferir: resolva antes em «Resolver boleto a conferir», no menu da cobrança"] };
  if (!hasPrintableBoleto(billing)) {
    return { ok: false, problems: ["Esta cobrança não tem boleto emitido pelo INTEROS no banco: o PDF do boleto registrado à mão é o que foi anexado a ele"] };
  }
  const boleto = billing.boleto!;
  if (!settings) return { ok: false, problems: ["Informe os dados do contrato de cobrança em Administração › Integrações › Bradesco"] };

  const problems: string[] = [];
  const beneficiaryName = settings.beneficiaryName?.trim() ?? "";
  const beneficiaryAddress = settings.beneficiaryAddress?.trim() ?? "";
  if (!beneficiaryName || !beneficiaryAddress) problems.push("Informe a razão social e o endereço do beneficiário nos dados do contrato de cobrança (Administração › Integrações › Bradesco): eles saem no boleto");
  const codigoBarras = (boleto.codigoBarras ?? "").replace(/\D/g, "");
  const linhaDigitavel = (boleto.linhaDigitavel ?? "").replace(/\s+/g, " ").trim();
  if (linhaDigitavelToBarcode(linhaDigitavel) !== codigoBarras) problems.push("A linha digitável e o código de barras gravados na cobrança não conferem entre si");
  const amountCents = Math.round(billing.amount * 100);
  const dueDate = billing.dueDate.slice(0, 10);
  problems.push(...boletoRegistrationIssues({ codigoBarras, pixCopiaECola: billing.pix?.copiaECola, nossoNumero: boleto.nossoNumero }, { amountCents, dueDate, collection: settings }));
  const payerName = (client.legalName?.trim() || client.tradeName?.trim()) ?? "";
  if (!payerName) problems.push("O cadastro do cliente está sem a razão social do pagador");
  if (problems.length > 0) return { ok: false, problems };

  const emitted = (boleto.emitidoEm ?? "").slice(0, 10);
  const documentDate = /^\d{4}-\d{2}-\d{2}$/.test(emitted) ? brDate(emitted) : "";
  return {
    ok: true,
    model: {
      bank: BOLETO_BANK,
      linhaDigitavel,
      codigoBarras,
      dueDate: brDate(dueDate),
      amount: BRL.format(amountCents / 100),
      paymentPlace: BOLETO_PAYMENT_PLACE,
      beneficiary: { name: beneficiaryName, document: formatDocumentNumber(settings.beneficiaryDocument), address: beneficiaryAddress },
      agencyAccount: `${settings.agency.padStart(4, "0")} / ${settings.account.padStart(7, "0")}`,
      nossoNumero: formatNossoNumero(settings.wallet, boleto.nossoNumero ?? ""),
      documentNumber: boletoSeuNumero(input.contractNumber, billing),
      documentDate,
      processingDate: documentDate,
      species: speciesCode(settings.species),
      // O registro manda "cindcdAceitSacdo": "N" (buildBoletoPayload).
      accept: "N",
      wallet: String(settings.wallet).padStart(2, "0"),
      currency: "R$",
      instructions: boletoInstructions(settings),
      description: `${input.billingLabel} · ${billing.reference ? "ref." : "contrato"} ${input.contractNumber}`,
      payer: { name: payerName, document: client.document ? formatDocumentNumber(client.document) : "", address: payerAddress(client.address) },
      ...(billing.pix?.copiaECola ? { pixCopiaECola: billing.pix.copiaECola } : {}),
    },
  };
}
