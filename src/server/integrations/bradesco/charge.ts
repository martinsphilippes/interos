import "server-only";
/**
 * Bradesco, parte 2b-2a (docs/integracao-bradesco.md, seção 6): registra no banco o boleto com QR Code de uma cobrança
 * do INTEROS e confere o que voltou. AINDA NÃO ESTÁ LIGADO à geração das cobranças: isso é a parte 2b-2c (só em
 * produção, uma vez por cobrança, sem boleto em dobro); até lá o catálogo mantém a cobrança como não implementada.
 *
 * - Só em produção: o sandbox responde só aos exemplos prontos e devolve dados mascarados.
 * - A cobrança precisa estar aberta, sem boleto e com vencimento entre amanhã e 3 anos; o pagador vem do cadastro do
 *   cliente (o que faltar volta listado). O nosso número é do banco; o "seu número" é contrato + parcela.
 * - Recusa do banco (ou nada enviado): Error com o motivo — nada foi registrado.
 * - Sem resposta conclusiva (conexão caiu depois do envio, erro 5xx, sucesso sem o boleto): ChargeUncertainError —
 *   não se repete sem conferir no Net Empresa.
 * - Registrado, mas a conferência do INTEROS falhou (dígito, vencimento, valor, conta do contrato, Pix): volta sem os
 *   dados do boleto (nada vai ao cliente), com o nosso número para conferir no banco.
 */
import { getById } from "@/server/db";
import { dateKey, formatCurrency } from "@/lib/format";
import { COLLECTIONS, type Billing, type Client, type Contract } from "@/domain/types";
import {
  boletoRegistrationIssues,
  boletoRequestFromBilling,
  type BankCollectionSettings,
  type BoletoRegistration,
  type BoletoRequest,
  type PayerSource,
} from "@/domain/bradesco-cobranca";
import { ChargeUncertainError, type ChargeResult } from "@/server/integrations/billing-provider";
import { BradescoError, BradescoUncertainError } from "./client";
import { registerBoleto, type CobrancaDeps } from "./cobranca";
import { bradescoCobrancaDeps, bradescoEnvironment, getBradescoIntegration } from "./store";

export const BRADESCO_PROVIDER = "bradesco";

type Register = (deps: CobrancaDeps, request: BoletoRequest) => Promise<BoletoRegistration>;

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
      instructions: `O boleto foi registrado no Bradesco (nosso número ${registration.nossoNumero}, seu número ${request.seuNumero}), mas a conferência do INTEROS achou diferenças: não envie ao cliente. Confira no Net Empresa e, se estiver errado, peça a baixa do boleto.`,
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
  return chargeFromRegistration(registration, request, input.settings, input.now);
}

/**
 * Registra no Bradesco o boleto da cobrança (contrato de `BillingProvider.createCharge`): só com BRADESCO_AMBIENTE de
 * produção, com os dados do contrato de cobrança, o certificado e o número do contrato do INTEROS.
 */
export async function createBradescoCharge(billing: Billing, client: Client, now: Date = new Date(), deps: { cobranca?: CobrancaDeps; register?: Register } = {}): Promise<ChargeResult> {
  const environment = bradescoEnvironment();
  if (environment !== "producao") {
    throw new Error("A emissão de boletos das cobranças só funciona com o Bradesco em produção (BRADESCO_AMBIENTE=producao): em homologação o banco responde só aos exemplos prontos");
  }
  const settings = (await getBradescoIntegration(environment))?.collection;
  if (!settings) throw new Error("Informe os dados do contrato de cobrança em Administração › Integrações › Bradesco");
  const contract = await getById<Contract>(COLLECTIONS.contracts, billing.contractId);
  if (!contract) throw new Error(`Contrato ${billing.contractId} da cobrança ${billing.id} não encontrado`);
  return registerBradescoCharge(
    { billing, client, contractNumber: contract.number, settings, now },
    { cobranca: deps.cobranca ?? (await bradescoCobrancaDeps(environment)), ...(deps.register ? { register: deps.register } : {}) },
  );
}
