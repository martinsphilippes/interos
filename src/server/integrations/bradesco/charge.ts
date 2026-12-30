import "server-only";
/**
 * Adaptador de cobrança do Bradesco (docs/integracao-bradesco.md, seção 6). Ligado às cobranças pela 2b-2c-3: o
 * `BillingProvider` do Bradesco (./provider.ts) usa estas funções — só em produção, uma vez por cobrança, sem boleto em
 * dobro.
 *
 * Registro (2b-2a, `createBradescoCharge`): registra no banco o boleto com QR Code de uma cobrança e confere o que voltou.
 * - Só em produção: o sandbox responde só aos exemplos prontos e devolve dados mascarados.
 * - A cobrança precisa estar aberta, sem boleto e com vencimento entre amanhã e 3 anos; o pagador vem do cadastro do
 *   cliente (o que faltar volta listado). O nosso número é do banco; o "seu número" é contrato + parcela.
 * - Recusa do banco (ou nada enviado): Error com o motivo — nada foi registrado.
 * - Sem resposta conclusiva (conexão caiu depois do envio, erro 5xx, sucesso sem o boleto): ChargeUncertainError —
 *   não se repete sem conferir no Net Empresa.
 * - Registrado, mas a conferência do INTEROS falhou (dígito, vencimento, valor, conta do contrato, Pix): volta sem os
 *   dados do boleto (nada vai ao cliente), com o nosso número para conferir no banco.
 *
 * Depois do registro (2b-2b), pelo nosso número do boleto emitido pelo INTEROS:
 * - consulta (`getBradescoChargeDetail`): situação no banco e, quando pago, valor e data do pagamento;
 * - baixa (`cancelBradescoCharge`, código 57): o banco impede o pagamento na hora; recusa ou falta de resposta é
 *   conferida pela consulta (já pago → não cancelar; já baixado → ok);
 * - lista de pagos (`listBradescoPayments`): os boletos pagos num período, para a conciliação automática;
 *   `listBradescoProviderPayments` entrega no formato do `BillingProvider.listPayments` (2b-2c-2).
 * Emissão em dúvida (2b-2c-2d): o boleto achado no Net Empresa é consultado pelo nosso número informado e conferido
 * com a cobrança (`findBradescoTitleForBilling`) antes de ser ligado a ela.
 * A consulta e a lista levam a multa e os juros do contrato de cobrança: a conciliação só aceita o valor pago dentro
 * da faixa que o boleto aceita (regra D-a, src/domain/bank-payment.ts).
 */
import { getById } from "@/server/db";
import { dateKey, formatCurrency, formatDateKey } from "@/lib/format";
import { COLLECTIONS, type Billing, type Client, type Contract } from "@/domain/types";
import {
  bankText,
  boletoRegistrationIssues,
  boletoRequestFromBilling,
  boletoSeuNumero,
  type BankCollectionSettings,
  type BoletoRegistration,
  type BoletoRequest,
  type PayerSource,
} from "@/domain/bradesco-cobranca";
import {
  buildConsultaPayload,
  buildPaidListPayload,
  buildWriteOffPayload,
  nossoNumero11,
  PAID_LIST_MAX_DAYS,
  SITUATION_CHARGE_STATUS,
  type PaidTitle,
  type TitleConsultation,
  type TitleRef,
  type TitleWriteOff,
} from "@/domain/bradesco-titulos";
import type { LateCharges } from "@/domain/bank-payment";
import { addDaysKey } from "@/domain/readjustment";
import type { CancelChargeResult, ChargeDetail, ChargeResult, FoundCharge, ProviderPaymentList } from "@/server/integrations/billing-provider";
import { ChargeUncertainError } from "@/server/integrations/charge-uncertain-error";
import { BradescoError, BradescoUncertainError } from "./client";
import { consultTitle, listPaidTitles, registerBoleto, writeOffTitle, type CobrancaDeps } from "./cobranca";
import { bradescoCobrancaDeps, bradescoEnvironment, getBradescoIntegration } from "./store";
import { billingNumber, isStandaloneBilling } from "@/domain/standalone-billing";

export const BRADESCO_PROVIDER = "bradesco";

type Register = (deps: CobrancaDeps, request: BoletoRequest) => Promise<BoletoRegistration>;
type Consult = (deps: CobrancaDeps, payload: string, nossoNumero: string) => Promise<TitleConsultation>;
type WriteOff = (deps: CobrancaDeps, payload: string) => Promise<TitleWriteOff>;
type ListPaid = (deps: CobrancaDeps, payloadFor: (previousPage: number) => string) => Promise<{ titles: PaidTitle[]; complete: boolean }>;

export interface BradescoChargeInput {
  billing: Pick<Billing, "id" | "type" | "installment" | "amount" | "dueDate" | "status" | "provider" | "externalId" | "chargeStatus" | "boleto" | "pix">;
  client: PayerSource;
  contractNumber: string;
  settings: BankCollectionSettings;
  now: Date;
}

const brDate = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;
/** Dia AAAA-MM-DD de uma data da cobrança (ISO às 12h UTC, ou já a chave do dia). */
const dayOf = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : dateKey(value));

/** O boleto registrado, conferido, no formato da cobrança. */
function chargeFromRegistration(registration: BoletoRegistration, request: BoletoRequest, settings: BankCollectionSettings, now: Date): ChargeResult {
  const problems = boletoRegistrationIssues(registration, { amountCents: request.amountCents, dueDate: request.dueDate, collection: settings });
  if (problems.length > 0) {
    return {
      provider: BRADESCO_PROVIDER,
      externalId: registration.nossoNumero,
      status: "desconhecido",
      problems,
      instructions: `O boleto foi registrado no Bradesco (nosso número ${registration.nossoNumero}, seu número ${request.seuNumero}), mas a conferência do INTEROS achou diferenças: não envie ao cliente. Confira no Net Empresa e resolva em «Resolver boleto a conferir», no menu da cobrança: «Conferir de novo» depois de corrigir no banco, ou «Baixar no banco».`,
    };
  }
  return {
    provider: BRADESCO_PROVIDER,
    externalId: registration.nossoNumero,
    status: "pendente",
    boleto: { linhaDigitavel: registration.linhaDigitavel, nossoNumero: registration.nossoNumero, codigoBarras: registration.codigoBarras, emitidoEm: now.toISOString(), banco: "Bradesco" },
    ...(registration.pixCopiaECola
      ? { pix: { copiaECola: registration.pixCopiaECola } }
      : { warnings: ["O boleto saiu sem QR Code Pix (o Bradesco não devolveu o Pix copia e cola): confira se a chave Pix está vinculada ao contrato de cobrança. O boleto vale pelo código de barras."] }),
  };
}

/**
 * Monta o pedido, registra e confere (sem banco de dados: recebe tudo pronto). Lança Error com os problemas quando não
 * dá para emitir ou o banco recusa, e ChargeUncertainError quando não dá para saber se registrou.
 */
export async function registerBradescoCharge(input: BradescoChargeInput, deps: { cobranca: CobrancaDeps; register?: Register }): Promise<ChargeResult> {
  const built = boletoRequestFromBilling({
    billing: { ...input.billing, dueDate: dayOf(input.billing.dueDate) },
    client: input.client,
    contractNumber: input.contractNumber,
    settings: input.settings,
    issueDate: dateKey(input.now),
  });
  if (!built.ok) throw new Error(built.problems.join(" · "));
  const { request } = built;
  let registration: BoletoRegistration;
  try {
    registration = await (deps.register ?? registerBoleto)(deps.cobranca, request);
  } catch (error) {
    // Recusa clara (4xx, acesso, certificado, token, nada enviado): nada foi registrado; o motivo vai para quem opera.
    if (error instanceof BradescoError && !(error instanceof BradescoUncertainError)) throw new Error(error.message);
    const reason = error instanceof BradescoUncertainError ? error.message : "Falha inesperada durante o registro do boleto.";
    if (!(error instanceof BradescoError)) console.error("[bradesco] falha inesperada no registro do boleto", input.billing.id, error instanceof Error ? error.message : error);
    throw new ChargeUncertainError(
      `${reason} Não dá para saber se o boleto foi registrado: confira no Net Empresa pelo seu número ${request.seuNumero} (vencimento ${brDate(request.dueDate)}, ${formatCurrency(request.amountCents / 100)}) antes de emitir de novo.`,
    );
  }
  // O banco registrou (há nosso número): uma falha inesperada na conferência nunca pode virar recusa — a emissão
  // tentaria de novo e o cliente receberia boleto em dobro. Vira "a conferir", sem os dados do boleto.
  try {
    return chargeFromRegistration(registration, request, input.settings, input.now);
  } catch (error) {
    console.error("[bradesco] falha inesperada na conferência do boleto registrado", input.billing.id, error instanceof Error ? error.message : error);
    return {
      provider: BRADESCO_PROVIDER,
      externalId: registration.nossoNumero,
      status: "desconhecido",
      problems: ["O INTEROS não conseguiu conferir o boleto registrado (falha inesperada na conferência)"],
      instructions: `O boleto foi registrado no Bradesco (nosso número ${registration.nossoNumero}, seu número ${request.seuNumero}), mas a conferência do INTEROS falhou: não envie ao cliente. Confira no Net Empresa e resolva em «Resolver boleto a conferir», no menu da cobrança: «Conferir de novo» ou «Baixar no banco».`,
    };
  }
}

/** Contrato de cobrança do ambiente de produção; fora dela, Error dizendo o que só funciona em produção. */
async function productionCollection(what: string): Promise<BankCollectionSettings> {
  const environment = bradescoEnvironment();
  if (environment !== "producao") throw new Error(`${what} só funciona com o Bradesco em produção (BRADESCO_AMBIENTE=producao): em homologação o banco responde só aos exemplos prontos`);
  const settings = (await getBradescoIntegration(environment))?.collection;
  if (!settings) throw new Error("Informe os dados do contrato de cobrança em Administração › Integrações › Bradesco");
  return settings;
}

/**
 * Registra no Bradesco o boleto da cobrança (contrato de `BillingProvider.createCharge`): só com BRADESCO_AMBIENTE de
 * produção, com os dados do contrato de cobrança, o certificado e o número do contrato do INTEROS.
 */
export async function createBradescoCharge(billing: Billing, client: Client, now: Date = new Date(), deps: { cobranca?: CobrancaDeps; register?: Register } = {}): Promise<ChargeResult> {
  const settings = await productionCollection("A emissão de boletos das cobranças");
  const contract = await getById<Contract>(COLLECTIONS.contracts, billing.contractId);
  if (!contract && !isStandaloneBilling(billing)) throw new Error(`Contrato ${billing.contractId} da cobrança ${billing.id} não encontrado`);
  return registerBradescoCharge(
    { billing, client, contractNumber: billingNumber(billing, contract), settings, now },
    { cobranca: deps.cobranca ?? (await bradescoCobrancaDeps("producao")), ...(deps.register ? { register: deps.register } : {}) },
  );
}

// ---------------------------------------------------------------------------
// Depois do registro (2b-2b): consulta, baixa e lista de pagos
// ---------------------------------------------------------------------------

type BradescoBilling = Pick<Billing, "id" | "provider" | "externalId" | "boleto">;

/** O título da cobrança no Bradesco: só o boleto emitido pelo INTEROS (provedor bradesco, com o nosso número). */
export function bradescoTitleRef(billing: BradescoBilling, collection: TitleRef["collection"]): TitleRef {
  const nossoNumero = billing.externalId ?? billing.boleto?.nossoNumero;
  if (billing.provider !== BRADESCO_PROVIDER || !nossoNumero) throw new Error(`A cobrança ${billing.id} não tem boleto emitido pelo INTEROS no Bradesco`);
  return { collection, nossoNumero };
}

/**
 * Consulta → situação da cobrança no provedor. O pagamento só entra com a situação "pago", com o valor e a data que o
 * banco informar (sem eles, quem concilia decide: a lista de pagos traz os dois). O id do pagamento é o nosso número —
 * o mesmo da lista de pagos —, então a baixa pelos dois caminhos não se repete (`registerPayment`). A data-limite para
 * pagamento e, no boleto baixado, a data da baixa vão junto (2b-2d-3: o boleto baixado sai da cobrança).
 */
export function chargeDetailFromConsultation(c: TitleConsultation): ChargeDetail {
  const paid = c.situation === "pago";
  return {
    status: SITUATION_CHARGE_STATUS[c.situation],
    providerStatus: c.statusText,
    ...(paid ? { externalPaymentId: c.nossoNumero } : {}),
    ...(paid && c.paidCents ? { paidAmount: c.paidCents / 100 } : {}),
    ...(paid && c.paidAt ? { paidAt: c.paidAt } : {}),
    ...(c.paymentDeadline ? { paymentDeadline: c.paymentDeadline } : {}),
    ...(c.situation === "baixado" && c.writtenOffAt ? { writtenOffAt: c.writtenOffAt } : {}),
  };
}

/** Consulta o boleto da cobrança (sem banco de dados: recebe o contrato de cobrança). */
export async function consultBradescoTitle(billing: BradescoBilling, settings: TitleRef["collection"], deps: { cobranca: CobrancaDeps; consult?: Consult }): Promise<TitleConsultation> {
  const ref = bradescoTitleRef(billing, settings);
  return (deps.consult ?? consultTitle)(deps.cobranca, JSON.stringify(buildConsultaPayload(ref)), ref.nossoNumero);
}

const paidPhrase = (t: TitleConsultation) =>
  [t.paidCents ? formatCurrency(t.paidCents / 100) : "", t.paidAt ? `em ${formatDateKey(t.paidAt)}` : ""].filter(Boolean).join(" ");

/**
 * Baixa (código 57) o boleto da cobrança e confere (sem banco de dados). Na recusa ou sem resposta conclusiva, a
 * situação do título na consulta decide: já baixado → ok; pago ou com pagamento em processamento → `alreadyPaid`, com o
 * fato (valor, data, nosso número) na mensagem — quem chama não cancela a cobrança e diz o que fazer (2b-2c-2c); em
 * aberto ou sem consulta → falhou, com o motivo e o nosso número para conferir no Net Empresa. Repetir a baixa não tem
 * risco: o banco recusa a de um título já baixado.
 */
export async function writeOffBradescoTitle(
  billing: BradescoBilling,
  settings: TitleRef["collection"],
  deps: { cobranca: CobrancaDeps; writeOff?: WriteOff; consult?: Consult },
): Promise<CancelChargeResult> {
  const ref = bradescoTitleRef(billing, settings);
  const nosso = nossoNumero11(ref.nossoNumero);
  try {
    await (deps.writeOff ?? writeOffTitle)(deps.cobranca, JSON.stringify(buildWriteOffPayload(ref)));
    return { ok: true, message: `boleto baixado no Bradesco, nosso número ${nosso}` };
  } catch (error) {
    if (!(error instanceof BradescoError)) console.error("[bradesco] falha inesperada na baixa do boleto", billing.id, error instanceof Error ? error.message : error);
    let title: TitleConsultation | undefined;
    try {
      title = await consultBradescoTitle(billing, settings, deps);
    } catch {
      title = undefined;
    }
    if (title?.situation === "baixado") return { ok: true, message: `o boleto já estava baixado no Bradesco (${title.statusText}), nosso número ${nosso}` };
    if (title?.situation === "pago") {
      const paid = paidPhrase(title);
      return { ok: false, alreadyPaid: true, message: `o cliente já pagou este boleto no Bradesco${paid ? ` (${paid})` : ""}, nosso número ${nosso}` };
    }
    if (title?.situation === "processando") {
      return { ok: false, alreadyPaid: true, message: `o boleto tem pagamento em processamento no Bradesco (${title.statusText}), nosso número ${nosso}` };
    }
    const reason = error instanceof BradescoError ? error.message : "Falha inesperada no pedido de baixa.";
    const doubt = error instanceof BradescoUncertainError || !(error instanceof BradescoError);
    const state = title ? ` Situação no banco: ${title.statusText}.` : "";
    return { ok: false, message: `${reason}${doubt ? " Não dá para saber se a baixa foi feita." : ""}${state} Confira no Net Empresa o boleto de nosso número ${nosso}.` };
  }
}

/**
 * Boleto achado no Net Empresa para a cobrança cuja emissão ficou em dúvida (2b-2c-2d; sem banco de dados): consulta pelo
 * nosso número informado e confere com a cobrança — o seu número (contrato + parcela: sem ele, um boleto de outro
 * cliente com o mesmo valor e vencimento passaria), o valor, o vencimento, o código de barras (dígito, conta e carteira
 * do contrato de cobrança) e o Pix. Baixado ou em situação que o INTEROS não lê não serve.
 */
export async function findBradescoTitleForBilling(
  input: { billing: Pick<Billing, "id" | "type" | "installment" | "amount" | "dueDate">; contractNumber: string; settings: BankCollectionSettings; now: Date },
  nossoNumero: string,
  deps: { cobranca: CobrancaDeps; consult?: Consult },
): Promise<FoundCharge> {
  const digits = nossoNumero.replace(/[\s.-]/g, "");
  if (!/^\d{1,11}$/.test(digits)) throw new Error("Informe o nosso número do boleto como aparece no Net Empresa (até 11 dígitos)");
  const nosso = nossoNumero11(digits);
  const title = await (deps.consult ?? consultTitle)(deps.cobranca, JSON.stringify(buildConsultaPayload({ collection: input.settings, nossoNumero: nosso })), nosso);
  const due = dayOf(input.billing.dueDate);
  const amountCents = Math.round(input.billing.amount * 100);
  const expectedRef = boletoSeuNumero(input.contractNumber, input.billing);
  const problems: string[] = [];
  if (title.situation === "baixado") problems.push(`O boleto está baixado no banco (${title.statusText}) e não recebe mais pagamento`);
  if (title.situation === "verificar") problems.push(`O banco informou uma situação que o INTEROS não sabe ler (${title.statusText})`);
  if (!title.seuNumero) problems.push("O banco não informou o seu número do boleto: não dá para garantir que ele é desta cobrança");
  else if (bankText(title.seuNumero, 25) !== expectedRef) problems.push(`O seu número do boleto (${title.seuNumero}) não é o desta cobrança (${expectedRef})`);
  if (title.amountCents !== undefined && title.amountCents !== amountCents) problems.push(`O valor do boleto (${formatCurrency(title.amountCents / 100)}) é diferente do da cobrança (${formatCurrency(amountCents / 100)})`);
  if (title.dueDate && title.dueDate !== due) problems.push(`O vencimento do boleto (${brDate(title.dueDate)}) é diferente do da cobrança (${brDate(due)})`);
  if (!title.codigoBarras || !title.linhaDigitavel) problems.push("O banco não devolveu a linha digitável do boleto na consulta");
  else problems.push(...boletoRegistrationIssues({ codigoBarras: title.codigoBarras, pixCopiaECola: title.pixCopiaECola, nossoNumero: nosso }, { amountCents, dueDate: due, collection: input.settings }));
  const detail: ChargeDetail = { ...chargeDetailFromConsultation(title), charges: lateChargesOf(input.settings) };
  if (problems.length > 0 || !title.linhaDigitavel || !title.codigoBarras) return { charge: { provider: BRADESCO_PROVIDER, externalId: nosso, status: "desconhecido" }, detail, problems };
  return {
    charge: {
      provider: BRADESCO_PROVIDER,
      externalId: nosso,
      status: "pendente",
      boleto: { linhaDigitavel: title.linhaDigitavel, nossoNumero: nosso, codigoBarras: title.codigoBarras, emitidoEm: input.now.toISOString(), banco: "Bradesco" },
      ...(title.pixCopiaECola
        ? { pix: { copiaECola: title.pixCopiaECola } }
        : { warnings: ["A consulta do banco não trouxe o Pix copia e cola deste boleto: ele vale pelo código de barras."] }),
    },
    detail,
    problems,
  };
}

/**
 * Boletos pagos no Bradesco entre duas datas de pagamento (sem banco de dados), todas as páginas. O banco alcança até
 * 60 dias atrás e mostra o pagamento com 1 dia útil de atraso; a data final depois de hoje vira hoje. Vêm
 * também os boletos emitidos fora do INTEROS: quem concilia procura a cobrança pelo nosso número.
 */
export async function listBradescoPaidTitles(
  settings: TitleRef["collection"],
  range: { from: string; to: string },
  today: string,
  deps: { cobranca: CobrancaDeps; list?: ListPaid },
): Promise<{ titles: PaidTitle[]; complete: boolean }> {
  const to = range.to > today ? today : range.to;
  if (range.from > to) throw new Error("A data inicial da lista de pagos é depois da final");
  if (range.from < addDaysKey(today, -PAID_LIST_MAX_DAYS)) throw new Error(`A lista de pagos do Bradesco alcança só os últimos ${PAID_LIST_MAX_DAYS} dias`);
  return (deps.list ?? listPaidTitles)(deps.cobranca, (previousPage) => JSON.stringify(buildPaidListPayload({ collection: settings, paidFrom: range.from, paidTo: to, previousPage })));
}

/** Multa e juros do contrato de cobrança (os mesmos que vão em cada boleto). */
export const lateChargesOf = (settings: Pick<BankCollectionSettings, "finePct" | "interestMonthPct">): LateCharges => ({ finePct: settings.finePct, interestMonthPct: settings.interestMonthPct });

/** Situação do boleto da cobrança no Bradesco (contrato de `BillingProvider.getChargeDetail`), só em produção. */
export async function getBradescoChargeDetail(billing: Billing, deps: { cobranca?: CobrancaDeps; consult?: Consult } = {}): Promise<ChargeDetail> {
  const settings = await productionCollection("A consulta dos boletos das cobranças");
  const title = await consultBradescoTitle(billing, settings, { cobranca: deps.cobranca ?? (await bradescoCobrancaDeps("producao")), ...(deps.consult ? { consult: deps.consult } : {}) });
  return { ...chargeDetailFromConsultation(title), charges: lateChargesOf(settings) };
}

/** Baixa do boleto da cobrança no Bradesco (contrato de `BillingProvider.cancelCharge`), só em produção. */
export async function cancelBradescoCharge(billing: Billing, deps: { cobranca?: CobrancaDeps; writeOff?: WriteOff; consult?: Consult } = {}): Promise<CancelChargeResult> {
  const settings = await productionCollection("A baixa dos boletos das cobranças");
  return writeOffBradescoTitle(billing, settings, { ...deps, cobranca: deps.cobranca ?? (await bradescoCobrancaDeps("producao")) });
}

/** Boleto achado no Net Empresa pelo nosso número, conferido com a cobrança (contrato de `BillingProvider.findCharge`), só em produção. */
export async function findBradescoCharge(billing: Billing, nossoNumero: string, now: Date = new Date(), deps: { cobranca?: CobrancaDeps; consult?: Consult } = {}): Promise<FoundCharge> {
  const settings = await productionCollection("A consulta dos boletos das cobranças");
  const contract = await getById<Contract>(COLLECTIONS.contracts, billing.contractId);
  if (!contract && !isStandaloneBilling(billing)) throw new Error(`Contrato ${billing.contractId} da cobrança ${billing.id} não encontrado`);
  return findBradescoTitleForBilling({ billing, contractNumber: billingNumber(billing, contract), settings, now }, nossoNumero, { cobranca: deps.cobranca ?? (await bradescoCobrancaDeps("producao")), ...(deps.consult ? { consult: deps.consult } : {}) });
}

/** Boletos pagos no Bradesco num período de pagamento (`aaaa-mm-dd`), para a conciliação, só em produção. */
export async function listBradescoPayments(range: { from: string; to: string }, now: Date = new Date(), deps: { cobranca?: CobrancaDeps; list?: ListPaid } = {}): Promise<{ titles: PaidTitle[]; complete: boolean; charges: LateCharges }> {
  const settings = await productionCollection("A lista dos boletos pagos");
  const list = await listBradescoPaidTitles(settings, range, dateKey(now), { cobranca: deps.cobranca ?? (await bradescoCobrancaDeps("producao")), ...(deps.list ? { list: deps.list } : {}) });
  return { ...list, charges: lateChargesOf(settings) };
}

/**
 * Lista de pagos → pagamentos do provedor (sem banco de dados): o id da cobrança e o do pagamento são o nosso número (11
 * dígitos, como em `Billing.externalId`), o mesmo da consulta — a baixa pela lista e pela consulta não se repete. O
 * mesmo boleto repetido na lista (mais de uma sequência de pagamento) entra uma vez, com o primeiro pagamento.
 */
export function providerPaymentsFromTitles(list: { titles: PaidTitle[]; complete: boolean; charges?: LateCharges }): ProviderPaymentList {
  const seen = new Set<string>();
  const payments: ProviderPaymentList["payments"] = [];
  for (const t of list.titles) {
    if (seen.has(t.nossoNumero)) continue;
    seen.add(t.nossoNumero);
    payments.push({
      externalId: t.nossoNumero,
      externalPaymentId: t.nossoNumero,
      ...(t.paidCents ? { paidAmount: t.paidCents / 100 } : {}),
      ...(t.paidAt ? { paidAt: t.paidAt } : {}),
    });
  }
  return { payments, complete: list.complete, ...(list.charges ? { charges: list.charges } : {}) };
}

/** Contrato de `BillingProvider.listPayments` (2b-2c-2): os boletos pagos no Bradesco no período, só em produção. */
export async function listBradescoProviderPayments(range: { from: string; to: string }, now: Date = new Date(), deps: { cobranca?: CobrancaDeps; list?: ListPaid } = {}): Promise<ProviderPaymentList> {
  return providerPaymentsFromTitles(await listBradescoPayments(range, now, deps));
}
