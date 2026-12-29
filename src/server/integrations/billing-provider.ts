import "server-only";
/**
 * Interface de cobrança externa. Duas implementações:
 * - "manual" (`manualBillingProvider`): as cobranças são controladas no INTEROS (coleção `billing`), o boleto/PIX é
 *   emitido fora (banco/ERP) e REGISTRADO à mão (`registerBoleto`: linha digitável, nosso número, PDF) e o pagamento é
 *   registrado com comprovante (`registerPayment`, origem "manual"). Nada é simulado: sem provedor conectado,
 *   `isConnected("cobranca")` é false, o catálogo mostra "Não conectado" e todos os pontos de chamada ficam inertes.
 * - "bradesco" (`bradescoBillingProvider`, ./bradesco/provider.ts — 2b-2c-3 de docs/integracao-bradesco.md): boleto
 *   com QR Code registrado no Bradesco. Em uso só quando o catálogo (./status.ts) diz conectado: BRADESCO_AMBIENTE=
 *   producao e a credencial da API de Cobrança na Vercel (homologação nunca emite boleto de cobrança real). O
 *   certificado de produção e os dados do contrato de cobrança ficam no banco de dados: `blocker()` os confere antes
 *   de qualquer chamada ao banco.
 *
 * CONTRATO DO ADAPTADOR:
 *   blocker?(now)                  → opcional: o que impede de falar com o provedor agora (null = nada). A emissão no
 *                                    banco, a varredura `emissao_boletos` e a conciliação consultam antes de chamar o
 *                                    provedor e, faltando algo, recusam/ignoram com a mensagem (nada sai do INTEROS).
 *   chargeProblems?(items, now)    → opcional: o que falta em cada cobrança (nela mesma ou no cadastro do cliente),
 *                                    sem chamar o provedor; usado na lista de Cobranças e na prévia de «Emitir no
 *                                    banco» em lote.
 *   createCharge(billing, client)  → POST no provedor; devolve { externalId, status, paymentUrl, boleto?, pix? }.
 *                                    Chamado SÓ pela emissão no banco (src/server/finance/bank-emission.ts), com a
 *                                    cobrança já gravada e reservada: a geração das cobranças não fala com o provedor
 *                                    (com ele conectado, a cobrança nasce "emissao_agendada").
 *                                    Recusa (nada criado): lança Error com o motivo. Sem saber se criou: lança
 *                                    ChargeUncertainError (não repetir sem conferir). Criou, mas a conferência do
 *                                    INTEROS falhou: devolve `problems`, sem os dados do boleto.
 *   emissionLeadDays?()            → opcional: quantos dias antes do vencimento o boleto vai ao provedor (padrão 20).
 *   getChargeStatus(billing)       → GET do status; usado pela varredura `conciliacao_bancaria`.
 *   getChargeDetail?(billing)      → opcional: status + valor/data do pagamento (conciliação precisa; sem ele a
 *                                    conciliação usa o valor da cobrança e a data de hoje) e a multa e os juros do
 *                                    boleto (a faixa de valor aceito, src/domain/bank-payment.ts).
 *   listPayments?(range)           → opcional: as cobranças do provedor pagas num período de pagamento, para a
 *                                    conciliação (src/server/finance/bank-payments.ts), que a lê em fatias de até 10
 *                                    dias; sem ela, a conciliação consulta cobrança por cobrança.
 *   cancelCharge(billing)          → cancela no provedor; chamado por `cancelBilling`/`cancelContract` quando há
 *                                    externalId deste provedor. Falha do provedor NÃO impede o cancelamento local
 *                                    (fica em nota).
 *   findCharge?(billing, id)       → opcional: procura no provedor a cobrança `id` (achada pelo Financeiro no
 *                                    provedor) e confere com a cobrança do INTEROS; resolve a emissão em dúvida
 *                                    («Achei o boleto no banco», src/server/finance/bank-emission.ts).
 *   handleWebhook(payload)         → valida o evento (assinatura/token PRÓPRIOS do provedor, além do
 *                                    BILLING_WEBHOOK_TOKEN da rota) e devolve `payments[]`
 *                                    { externalId, eventId, status, paidAmount, paidAt }; a rota
 *                                    /api/webhooks/cobranca chama `applyWebhookPayments`, que dá baixa via
 *                                    `registerPayment(source: "provedor")` com deduplicação em `payment_events`.
 *                                    O Bradesco não envia aviso: devolve handled:false (a baixa vem da conciliação).
 * Novo provedor: implementar aqui, marcar `implemented: true` no catálogo (./status.ts) e devolvê-lo em
 * `getBillingProvider()`.
 */
import { getById } from "@/server/db";
import type { LateCharges } from "@/domain/bank-payment";
import type { ChargeCheck } from "@/domain/billing-emission";
import { COLLECTIONS, type Billing, type BillingBoleto, type Client } from "@/domain/types";
import { isConnected } from "./status";
import { bradescoBillingProvider } from "./bradesco/provider";

export type ChargeStatus = "aguardando_emissao_manual" | "pendente" | "pago" | "vencido" | "cancelado" | "desconhecido";

export interface ChargeResult {
  provider: string;
  /** Id da cobrança no provedor (vazio no modo manual). */
  externalId?: string;
  status: ChargeStatus;
  /** Link do boleto/PIX quando o provedor devolve. */
  paymentUrl?: string;
  /** Dados do boleto/PIX devolvidos pelo provedor (linha digitável, PDF, copia-e-cola). */
  boleto?: BillingBoleto;
  pix?: { copiaECola?: string; qrCodeUrl?: string };
  /** Orientação ao usuário (modo manual, ou o que fazer quando há `problems`). */
  instructions?: string;
  /**
   * O provedor criou a cobrança, mas a conferência do INTEROS achou diferenças (valor, vencimento, conta, dígitos): os
   * dados do boleto não vêm (nada vai ao cliente) e o Financeiro confere no provedor pelo `externalId`.
   */
  problems?: string[];
  /** Avisos que não impedem o uso (ex.: boleto sem QR Code Pix). */
  warnings?: string[];
}

/** Não se sabe se a cobrança foi criada no provedor: ver ./charge-uncertain-error.ts. */
export { ChargeUncertainError } from "./charge-uncertain-error";

/** Detalhe do pagamento no provedor (conciliação). */
export interface ChargeDetail {
  status: ChargeStatus;
  paidAmount?: number;
  paidAt?: string;
  /** Id do pagamento no provedor (deduplicação); ausente = usa o externalId da cobrança. */
  externalPaymentId?: string;
  /** Situação como o provedor descreve (para quem opera, ex.: "A VENCER / VENCIDO"). */
  providerStatus?: string;
  /** Multa e juros do boleto depois do vencimento: limitam o valor pago aceito (regra D-a). */
  charges?: LateCharges;
  /** Data-limite para pagamento (`AAAA-MM-DD`): depois dela o provedor baixa o boleto (2b-2d-3). */
  paymentDeadline?: string;
  /** Data da baixa do boleto no provedor (`AAAA-MM-DD`), quando ele foi baixado. */
  writtenOffAt?: string;
}

/**
 * Cobrança achada no provedor pelo id (o nosso número que o Financeiro achou no provedor), conferida contra a cobrança
 * do INTEROS (emissão em dúvida, Bradesco 2b-2c-2d).
 */
export interface FoundCharge {
  /** O boleto no formato do registro (`createCharge`), para gravar na cobrança quando confere. */
  charge: ChargeResult;
  /** Situação no provedor e, quando pago, o pagamento (a baixa sai pelo caminho da conciliação). */
  detail: ChargeDetail;
  /** O que não confere com a cobrança; vazio = é o boleto desta cobrança. */
  problems: string[];
}

/** Uma cobrança do provedor paga num período (lista de pagos da conciliação). */
export interface ProviderPayment {
  /** Id da cobrança no provedor, no mesmo formato de `Billing.externalId` (no Bradesco, o nosso número). */
  externalId: string;
  /** Id do pagamento (deduplicação); no Bradesco, o nosso número, o mesmo da consulta. */
  externalPaymentId: string;
  paidAmount?: number;
  /** Data do pagamento (`AAAA-MM-DD`). */
  paidAt?: string;
}

export interface ProviderPaymentList {
  payments: ProviderPayment[];
  /** false: a lista parou antes do fim (o resto fica para a próxima conciliação). */
  complete: boolean;
  /** Multa e juros dos boletos (regra D-a). */
  charges?: LateCharges;
}

/** Pagamento informado por um evento do provedor (webhook). */
export interface WebhookPayment {
  /** Id da cobrança no provedor (Billing.externalId). */
  externalId: string;
  /** Id único do evento no provedor (deduplicação em `payment_events`). */
  eventId: string;
  status: ChargeStatus;
  paidAmount?: number;
  paidAt?: string;
  /** Id do pagamento no provedor, quando diferente do evento. */
  externalPaymentId?: string;
}

export interface WebhookResult {
  handled: boolean;
  /** Cobranças do INTEROS afetadas. */
  billingIds: string[];
  message: string;
  /** Pagamentos a aplicar (a rota chama `applyWebhookPayments`). */
  payments?: WebhookPayment[];
}

export interface CancelChargeResult {
  ok: boolean;
  message?: string;
  /**
   * O provedor diz que a cobrança já foi paga (ou tem pagamento em processamento), com o fato em `message`: a cobrança
   * NÃO é cancelada no INTEROS — a baixa sai pela conciliação ou por «Conferir pagamento no banco» (2b-2c-2c).
   */
  alreadyPaid?: boolean;
}

/** Cobrança a conferir antes de emitir (`BillingProvider.chargeProblems`). */
export interface ChargePrecheck {
  billing: Billing;
  client: Client;
  contractNumber: string;
}

export interface BillingProvider {
  readonly name: string;
  /** O que impede de falar com o provedor agora (null = nada): conferido antes de qualquer chamada. */
  blocker?(now?: Date): Promise<string | null>;
  /** Opcional: por que o provedor recusaria cada cobrança (vazio = nada), sem chamá-lo — a lista e a prévia do lote. */
  chargeProblems?(items: ChargePrecheck[], now?: Date): Promise<ChargeCheck[]>;
  createCharge(billing: Billing, client: Client): Promise<ChargeResult>;
  /** Dias antes do vencimento em que o boleto vai ao provedor; sem ele, DEFAULT_EMISSION_LEAD_DAYS (20). */
  emissionLeadDays?(): Promise<number>;
  getChargeStatus(billing: Billing): Promise<ChargeStatus>;
  getChargeDetail?(billing: Billing): Promise<ChargeDetail>;
  /** Cobranças pagas entre duas datas de pagamento (`AAAA-MM-DD`). */
  listPayments?(range: { from: string; to: string }, now?: Date): Promise<ProviderPaymentList>;
  cancelCharge(billing: Billing): Promise<CancelChargeResult>;
  /** Procura no provedor a cobrança `externalId` e confere com a cobrança do INTEROS (emissão em dúvida). */
  findCharge?(billing: Billing, externalId: string): Promise<FoundCharge>;
  handleWebhook(payload: unknown): Promise<WebhookResult>;
}

const STATUS_FROM_BILLING: Record<Billing["status"], ChargeStatus> = { aberta: "pendente", paga: "pago", vencida: "vencido", cancelada: "cancelado" };

/** Modo manual: nada sai do sistema; o estado é o da própria cobrança no INTEROS. */
export const manualBillingProvider: BillingProvider = {
  name: "manual",
  async createCharge(billing, client) {
    return {
      provider: "manual",
      status: "aguardando_emissao_manual",
      instructions: `Emita o boleto/PIX de ${client.tradeName} no banco ou ERP, registre-o na cobrança ("Registrar boleto") e registre o pagamento no INTEROS com o comprovante (cobrança ${billing.id}).`,
    };
  },
  async getChargeStatus(billing) {
    const current = await getById<Billing>(COLLECTIONS.billing, billing.id);
    return current ? STATUS_FROM_BILLING[current.status] : "desconhecido";
  },
  async cancelCharge() {
    // Nada foi emitido por provedor: não há o que cancelar fora do INTEROS.
    return { ok: true, message: "Modo manual: nenhuma cobrança externa a cancelar." };
  },
  async handleWebhook() {
    return { handled: false, billingIds: [], message: "Nenhum provedor de cobrança conectado: webhooks não são processados.", payments: [] };
  },
};

/**
 * Provedor em uso: o Bradesco quando o catálogo diz conectado (produção + credencial da Cobrança; ver ./status.ts);
 * senão, o modo manual — exatamente como antes de a integração existir.
 */
export function getBillingProvider(): BillingProvider {
  return isConnected("cobranca") ? bradescoBillingProvider : manualBillingProvider;
}

/** true somente quando há adaptador implementado E credenciais: só então o INTEROS fala com o provedor. */
export function billingProviderConnected(): boolean {
  return isConnected("cobranca");
}
