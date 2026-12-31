import { CARNE_BATCH_LIMIT, CARNE_MAX_MONTHS } from "@/domain/carne";
import { STANDALONE_DESCRIPTION_MAX, STANDALONE_MAX_MONTHS } from "@/domain/standalone-billing";
import { isValidCpf } from "@/domain/documents";
import { billingHasBoleto, BULK_LIMIT } from "@/domain/billing-emission";
import { EARLY_BILLING_REASON_MIN } from "@/domain/contract-billing-early";
import { PRODUCT_FISCAL_NATURES } from "@/domain/fiscal";
import { z } from "zod";
import type { Billing, Contract } from "@/domain/types";

/**
 * Esquemas (zod) e constantes puras do módulo Financeiro. Sem dependências de servidor: é importado
 * pelas Server Actions e pelos Client Components (mensagens em português exibidas na interface).
 * Predicados de autorização ficam em ./access.ts (server-only), fora do bundle do cliente.
 */

// ---------------------------------------------------------------------------
// Gate financeiro (setting "gate_financeiro")
// ---------------------------------------------------------------------------

export const PAYMENT_REQUIREMENTS = ["setup", "primeira_mensalidade", "nenhum"] as const;
export type PaymentRequirement = (typeof PAYMENT_REQUIREMENTS)[number];
export const PAYMENT_REQUIREMENT_LABELS: Record<PaymentRequirement, string> = {
  setup: "Pagamento da adesão (setup)",
  primeira_mensalidade: "Pagamento da primeira mensalidade",
  nenhum: "Sem exigência de pagamento",
};

export interface FinanceGateSettings {
  exigeContratoAssinado: boolean;
  exigePagamento: PaymentRequirement;
  permiteExcecaoGestor: boolean;
}

export const GATE_SETTING_KEY = "gate_financeiro";
export const DEFAULT_GATE_SETTINGS: FinanceGateSettings = { exigeContratoAssinado: true, exigePagamento: "setup", permiteExcecaoGestor: true };

/** Um critério do gate de liberação, já avaliado. */
export interface ReleaseCheck {
  key: "cobrancas" | "assinatura" | "pagamento" | "pendencia";
  label: string;
  ok: boolean;
  detail?: string;
}

export interface ReleaseGate {
  ok: boolean;
  checks: ReleaseCheck[];
  settings: FinanceGateSettings;
}

// ---------------------------------------------------------------------------
// Rótulos e filtros
// ---------------------------------------------------------------------------

export const RECURRENCE_LABELS: Record<Contract["recurrence"], string> = { mensal: "Mensal", anual: "Anual", unico: "Pagamento único" };

export const SIGNER_STATUS_LABELS: Record<Contract["signers"][number]["status"], string> = { pendente: "Pendente", assinado: "Assinado", recusado: "Recusado" };

export const FINANCIAL_STATUS_LABELS: Record<Contract["financialStatus"], string> = { pendente: "Pendente", aprovado: "Aprovado", pendencia: "Com pendência" };
export const FINANCIAL_STATUS_VARIANT: Record<Contract["financialStatus"], "muted" | "success" | "danger"> = { pendente: "muted", aprovado: "success", pendencia: "danger" };

export const PAYMENT_METHODS = ["pix", "boleto", "cartao", "transferencia", "dinheiro"] as const;
export const PAYMENT_METHOD_LABELS: Record<(typeof PAYMENT_METHODS)[number], string> = {
  pix: "PIX",
  boleto: "Boleto",
  cartao: "Cartão",
  transferencia: "Transferência",
  dinheiro: "Dinheiro",
};
export function paymentMethodLabel(value: string | undefined): string {
  if (!value) return "—";
  return (PAYMENT_METHOD_LABELS as Record<string, string>)[value] ?? value;
}

/** Grupos de status usados nos cards de drill-down e no filtro da fila. */
export const CONTRACT_QUEUE_GROUPS = {
  contrato: ["aguardando_contrato"],
  assinatura: ["aguardando_assinatura"],
  pagamento: ["assinado", "aguardando_pagamento", "pago"],
  pendencia: ["pendencia"],
  abertos: ["aguardando_contrato", "aguardando_assinatura", "assinado", "aguardando_pagamento", "pago", "pendencia"],
  liberados: ["liberado"],
} as const satisfies Record<string, readonly Contract["status"][]>;
export type ContractQueueGroup = keyof typeof CONTRACT_QUEUE_GROUPS;

/**
 * O contrato está no grupo da fila? A venda simples paga (certificado, seção 7.6) terminou no pagamento — não há
 * liberação —, então sai das filas de trabalho ("pagamento", "abertos"); continua no filtro pelo status "pago".
 */
export function inContractQueueGroup(contract: Pick<Contract, "status" | "saleMode">, group: ContractQueueGroup): boolean {
  if (contract.saleMode === "venda_simples" && contract.status === "pago") return false;
  return (CONTRACT_QUEUE_GROUPS[group] as readonly string[]).includes(contract.status);
}

export const PERIOD_OPTIONS = [
  { value: "mes", label: "Mês atual" },
  { value: "30d", label: "Últimos 30 dias" },
  { value: "90d", label: "Últimos 90 dias" },
  { value: "12m", label: "Últimos 12 meses" },
] as const;
export type PeriodKey = (typeof PERIOD_OPTIONS)[number]["value"];

export const BILLING_TYPES = ["setup", "mensalidade", "hardware", "servico"] as const satisfies readonly Billing["type"][];
export const BILLING_STATUSES = ["aberta", "vencida", "paga", "cancelada"] as const satisfies readonly Billing["status"][];

// ---------------------------------------------------------------------------
// Esquemas das actions
// ---------------------------------------------------------------------------

const id = (label: string) => z.string().trim().min(1, `${label} inválido`);
const money = (label: string) => z.number(`${label} inválido`).min(0, `${label} não pode ser negativo`).max(10_000_000, `${label} muito alto`);
const dateKey = (label: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}/, `${label} inválida`);
const url = z.url("Informe um link válido (https://…)");

/** Ids de uma ação em lote: sem repetição, de 1 a BULK_LIMIT. */
const bulkIds = (what: string) =>
  z
    .array(id(what))
    .min(1, "Marque ao menos um item")
    .max(BULK_LIMIT, `No máximo ${BULK_LIMIT} por vez: divida em mais de um lote`)
    .transform((ids) => Array.from(new Set(ids)));
export const bulkContractsSchema = z.object({ contractIds: bulkIds("Contrato") });
export const bulkBillingsSchema = z.object({ billingIds: bulkIds("Cobrança") });
/** Envio dos boletos pelo WhatsApp: cabe a base inteira (quem envia é a fila, no servidor). */
const boletoSendIds = z
  .array(id("Cobrança"))
  .min(1, "Marque ao menos um boleto")
  .max(5000, "Muitos boletos de uma vez: divida em partes")
  .transform((ids) => Array.from(new Set(ids)));
export const queueBoletoSendsSchema = z.object({ billingIds: boletoSendIds });
/** «Enviar para outro número»: o número (dígitos com DDI) de cada cobrança; o serviço confere se é do cliente. */
export const resendBoletosSchema = z.object({
  items: z
    .array(z.object({ billingId: id("Cobrança"), to: z.string().regex(/^\d{12,13}$/, "Escolha o número") }))
    .min(1, "Escolha o número de pelo menos um cliente")
    .max(100, "Envie até 100 de cada vez"),
});
/** Sem ids: a fila inteira. */
export const returnBoletoSendsSchema = z.object({ billingIds: boletoSendIds.optional() });
export const boletoQueuePausedSchema = z.object({ paused: z.boolean() });
/** Um passo da via do aparelho (ver `stepDeviceSends`). */
const deviceStepIds = z.array(id("Cobrança")).max(50).optional();
export const deviceSendStepSchema = z.object({ sent: deviceStepIds, opened: deviceStepIds, later: deviceStepIds, wrong: deviceStepIds, release: deviceStepIds, prepare: z.array(id("Cobrança")).max(10).optional() });
/** «Editar a mensagem»: o que o texto precisa ter é conferido em src/domain/boleto-text.ts. */
export const boletoTextSchema = z.object({ text: z.string().max(5000, "A mensagem ficou grande demais") });
/** «Variar as palavras» da mensagem. */
export const boletoVariationSchema = z.object({ vary: z.boolean() });
export const boletoTestSchema = z.object({ phone: z.string().trim().min(1, "Digite o celular com DDD").max(30, "Celular inválido") });
/** «Gerar cobranças»: `batch` = item de um lote (a tela atualiza uma vez só, no fim). */
export const generateBillingsSchema = z.object({ contractId: id("Contrato"), batch: z.boolean().optional() });

export const contractIdSchema = z.object({ contractId: id("Contrato") });
export const billingIdSchema = z.object({ billingId: id("Cobrança") });
export const opportunityIdSchema = z.object({ opportunityId: id("Oportunidade") });

export const contractItemSchema = z.object({
  productId: id("Produto"),
  productName: z.string().trim().min(1, "Informe o nome do produto").max(120, "Nome do produto muito longo"),
  quantity: z.number("Quantidade inválida").int("Quantidade deve ser inteira").min(1, "Quantidade mínima é 1").max(10_000, "Quantidade muito alta"),
  setupValue: money("Adesão"),
  monthlyValue: money("Mensalidade"),
  hardwareValue: money("Hardware"),
  discountPct: z.number("Desconto inválido").min(0, "Desconto não pode ser negativo").max(100, "Desconto máximo é 100%"),
  /**
   * Origem do ERP que o item já tinha (`pacote:<id>` ou `modulo:<código>`, de `erpRefKey`): o pacote e os módulos avulsos
   * não se editam, só acompanham o item. null = item sem ERP; ausente = tela antiga (na ordem do mesmo produto).
   */
  erpKey: z.string().trim().max(120).nullable().optional(),
  planId: z.string().trim().max(60).optional().or(z.literal("").transform(() => undefined)),
  planName: z.string().trim().max(80, "Nome do plano muito longo").optional().or(z.literal("").transform(() => undefined)),
});
export type ContractItemInput = z.input<typeof contractItemSchema>;

export const updateItemsSchema = z.object({
  contractId: id("Contrato"),
  items: z.array(contractItemSchema).min(1, "O contrato precisa de pelo menos um item").max(50, "No máximo 50 itens"),
});

/**
 * Reajuste anual (na data-base): nenhum, percentual fixo ou índice do cadastro «Índices de reajuste» (o serviço confere
 * se o índice existe e está ativo).
 */
export const readjustmentSchema = z
  .object({
    type: z.enum(["nenhum", "percentual", "indice"], { message: "Tipo de reajuste inválido" }),
    percent: z.number("Percentual de reajuste inválido").min(0, "Percentual não pode ser negativo").max(100, "Percentual máximo é 100%").optional(),
    index: z
      .string("Índice inválido")
      .trim()
      .max(60, "Índice inválido")
      .regex(/^[a-z0-9-]*$/, "Índice inválido")
      .optional()
      .transform((v) => v || undefined),
  })
  .refine((v) => v.type !== "percentual" || (v.percent !== undefined && v.percent > 0), { message: "Informe o percentual do reajuste", path: ["percent"] })
  .refine((v) => v.type !== "indice" || Boolean(v.index), { message: "Escolha o índice do reajuste", path: ["index"] });

/** Condições de renovação (D26), todas opcionais: contratos antigos seguem o fluxo humano do CS. */
export const renewalFieldsSchema = z.object({
  autoRenew: z.boolean().optional(),
  renewalTermMonths: z.number("Prazo da renovação inválido").int("Prazo deve ser inteiro").min(1, "Prazo mínimo é 1 mês").max(120, "Prazo máximo é 120 meses").optional(),
  readjustment: readjustmentSchema.optional(),
  noticeDays: z.number("Antecedência inválida").int("Use dias inteiros").min(1, "Mínimo de 1 dia").max(180, "Máximo de 180 dias").optional(),
});
export type RenewalFieldsInput = z.input<typeof renewalFieldsSchema>;

export const conditionsFieldsSchema = z.object({
  billingDay: z.number("Dia de vencimento inválido").int("Dia de vencimento deve ser inteiro").min(1, "Dia de vencimento mínimo é 1").max(28, "Dia de vencimento máximo é 28"),
  firstDueDate: dateKey("Primeira data de vencimento").optional(),
  recurrence: z.enum(["mensal", "anual", "unico"], { message: "Recorrência inválida" }),
  termMonths: z.number("Prazo inválido").int("Prazo deve ser inteiro").min(1, "Prazo mínimo é 1 mês").max(120, "Prazo máximo é 120 meses"),
  paymentCondition: z.string().trim().max(300, "Condição de pagamento muito longa").optional(),
  /** Campos do fechamento estruturado (opcionais: contratos antigos não têm). */
  paymentMethod: z.enum(PAYMENT_METHODS, { message: "Forma de pagamento inválida" }).optional(),
  setupInstallments: z.number("Parcelas da adesão inválidas").int("Parcelas devem ser inteiras").min(1, "Mínimo 1 parcela").max(12, "Máximo 12 parcelas").optional(),
});

export const updateConditionsSchema = conditionsFieldsSchema.extend({ contractId: id("Contrato") }).extend(renewalFieldsSchema.shape);
export type UpdateConditionsInput = z.input<typeof updateConditionsSchema>;

// ---------------------------------------------------------------------------
// Aditivos (D25)
// ---------------------------------------------------------------------------

export const AMENDMENT_KINDS = ["itens", "condicoes", "renovacao", "reajuste", "misto"] as const;

/**
 * Criação de aditivo: itens novos e/ou condições novas (o servidor calcula antes/depois e as mudanças). Renovação
 * (`renewal`) é usada pelo CS e pela varredura; a página do contrato usa itens/condições.
 */
export const amendmentInputSchema = z
  .object({
    contractId: id("Contrato"),
    effectiveFrom: dateKey("Vigência do aditivo"),
    reason: z.string().trim().min(5, "Descreva o motivo do aditivo (mín. 5 caracteres)").max(500, "Motivo muito longo"),
    requiresSignature: z.boolean().optional(),
    items: z.array(contractItemSchema).min(1, "O contrato precisa de pelo menos um item").max(50, "No máximo 50 itens").optional(),
    conditions: conditionsFieldsSchema.extend(renewalFieldsSchema.shape).partial().optional(),
    renewal: z
      .object({
        months: z.number("Prazo da renovação inválido").int("Prazo deve ser inteiro").min(1, "Prazo mínimo é 1 mês").max(120, "Prazo máximo é 120 meses"),
        readjustment: readjustmentSchema.optional(),
      })
      .optional(),
  })
  .refine((v) => Boolean(v.items || v.conditions || v.renewal), { message: "Informe o que muda: itens, condições ou renovação", path: ["items"] });
export type AmendmentInput = z.input<typeof amendmentInputSchema>;

export const amendmentIdSchema = z.object({ amendmentId: id("Aditivo") });

/** Reajuste anual: aplicar agora (sem `percent` usa o índice/percentual do contrato) ou dispensar a data-base. */
export const applyReadjustmentSchema = z.object({
  contractId: id("Contrato"),
  anniversary: dateKey("Data-base"),
  percent: z.number("Percentual inválido").min(-100, "Percentual inválido").max(100, "Percentual máximo é 100%").optional(),
});
export const skipReadjustmentSchema = z.object({
  contractId: id("Contrato"),
  anniversary: dateKey("Data-base"),
  reason: z.string().trim().min(5, "Descreva o motivo (mín. 5 caracteres)").max(500, "Motivo muito longo"),
});
export const cancelAmendmentSchema = z.object({ amendmentId: id("Aditivo"), reason: z.string().trim().min(5, "Descreva o motivo (mín. 5 caracteres)").max(500, "Motivo muito longo") });
/**
 * Referência a um signatário já gravado (contrato ou aditivo): o e-mail só identifica, sem revalidar o formato.
 * Contratos antigos copiaram o e-mail do contato principal sem conferir; esses signatários ainda precisam poder ser
 * removidos, lembrados e assinados à mão.
 */
const signerEmailRef = z.string().trim().min(1, "Informe o signatário").max(254, "E-mail do signatário inválido");

/** Assinatura manual do aditivo: mesma evidência exigida no contrato. */
export const amendmentSignatureSchema = z
  .object({
    amendmentId: id("Aditivo"),
    email: signerEmailRef,
    signedAt: dateKey("Data da assinatura"),
    evidenceUrl: z.union([z.literal(""), url]).optional(),
    description: z.string().trim().max(500, "Descrição muito longa").optional(),
  })
  .refine((v) => Boolean(v.evidenceUrl?.trim()) || (v.description?.trim().length ?? 0) >= 10, {
    message: "Informe a evidência: link do documento assinado ou uma descrição (mín. 10 caracteres)",
    path: ["description"],
  });
export type AmendmentSignatureInput = z.input<typeof amendmentSignatureSchema>;

const signerRole = z.string().trim().min(2, "Informe o papel do signatário").max(60, "Papel muito longo");

/** Signatário por nome/e-mail livres: uso interno (serviço e testes). A action usa signerPickSchema. */
export const signerSchema = z.object({
  contractId: id("Contrato"),
  name: z.string().trim().min(2, "Informe o nome do signatário").max(120, "Nome muito longo"),
  email: z.email("E-mail do signatário inválido"),
  role: signerRole,
});
export type SignerInput = z.input<typeof signerSchema>;

/** Signatário escolhido no cadastro: contato do cliente do contrato ou usuário ativo. O servidor resolve nome/e-mail. */
export const signerPickSchema = z.object({
  contractId: id("Contrato"),
  source: z.enum(["contact", "user"], { message: "Origem do signatário inválida" }),
  id: id("Pessoa"),
  role: signerRole,
});
export type SignerPickInput = z.input<typeof signerPickSchema>;

/** Contato novo do cliente que já entra como signatário (validado inteiro ANTES de gravar). */
export const newContactSignerSchema = z.object({
  contractId: id("Contrato"),
  name: z.string().trim().min(2, "Informe o nome do contato").max(120, "Nome muito longo"),
  email: z.email("E-mail inválido"),
  position: z
    .string()
    .trim()
    .max(80, "Cargo muito longo")
    .optional()
    .transform((v) => v || undefined),
  phone: z
    .string()
    .optional()
    .transform((v) => (v ? v.replace(/\D/g, "") : undefined))
    .refine((v) => !v || v.length === 10 || v.length === 11, "Celular inválido (DDD + número)"),
  document: z
    .string()
    .optional()
    .transform((v) => (v ? v.replace(/\D/g, "") : undefined))
    .refine((v) => !v || isValidCpf(v), "CPF inválido"),
  role: signerRole,
});
export type NewContactSignerInput = z.input<typeof newContactSignerSchema>;

export const signerRefSchema = z.object({ contractId: id("Contrato"), email: signerEmailRef });

/** Correção de quem assina (nome, e-mail, papel); `updateContact` grava também no contato do cliente. */
export const signerEditSchema = z.object({
  contractId: id("Contrato"),
  email: signerEmailRef,
  name: z.string().trim().min(2, "Informe o nome do signatário").max(120, "Nome muito longo"),
  newEmail: z.email("E-mail do signatário inválido"),
  role: signerRole,
  updateContact: z.boolean(),
});
export type SignerEditInput = z.input<typeof signerEditSchema>;

/** CPF de quem assina pelo cliente, informado no painel de pendências do contrato. */
export const representativeDocumentSchema = z.object({
  contractId: id("Contrato"),
  /** Quem a tela mostrava: se o signatário mudou enquanto ela estava aberta, nada é gravado (CPF iria para outra pessoa). */
  expected: z.object({ name: z.string().trim().min(1).max(160), email: z.string().trim().min(3).max(200) }),
  document: z
    .string()
    .transform((v) => v.replace(/\D/g, ""))
    .refine((v) => isValidCpf(v), "CPF inválido"),
});

/** Assinatura registrada manualmente: exige evidência (link do documento assinado ou descrição) e a data. */
export const manualSignatureSchema = z
  .object({
    contractId: id("Contrato"),
    email: signerEmailRef,
    signedAt: dateKey("Data da assinatura"),
    evidenceUrl: z.union([z.literal(""), url]).optional(),
    description: z.string().trim().max(500, "Descrição muito longa").optional(),
  })
  .refine((v) => Boolean(v.evidenceUrl?.trim()) || (v.description?.trim().length ?? 0) >= 10, {
    message: "Informe a evidência: link do documento assinado ou uma descrição (mín. 10 caracteres)",
    path: ["description"],
  });
export type ManualSignatureInput = z.input<typeof manualSignatureSchema>;

/** «Já assinado fora»: o arquivo já está nos documentos do cliente (`sha256`, conferido no servidor). */
export const externalSignatureSchema = z.object({
  contractId: id("Contrato"),
  sha256: z.string().regex(/^sha256:[0-9a-f]{64}$/, "Anexe o contrato assinado"),
  signedAt: dateKey("Data da assinatura"),
  /** Quem assinou pelo cliente: obrigatório só quando o contrato não tem signatário do cliente. */
  signerName: z.string().trim().max(120, "Nome muito longo").optional(),
  note: z.string().trim().max(500, "Observação muito longa").optional(),
});
export type ExternalSignatureInput = z.infer<typeof externalSignatureSchema>;

/** «Cobrar agora, assinar depois»: motivo e prazo para assinar (o serviço confere os limites do prazo). */
export const billingBeforeSignatureSchema = z.object({
  contractId: id("Contrato"),
  reason: z.string().trim().min(EARLY_BILLING_REASON_MIN, `Explique o motivo (mínimo de ${EARLY_BILLING_REASON_MIN} caracteres)`).max(500, "Motivo muito longo"),
  signBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe o prazo para o cliente assinar"),
});
export type BillingBeforeSignatureInput = z.infer<typeof billingBeforeSignatureSchema>;

/** Cobrança sem contrato: só o cliente, o que é, o valor e o vencimento; `months` > 1 cria uma por mês. */
export const standaloneBillingSchema = z.object({
  clientId: id("Cliente"),
  description: z.string().trim().min(3, "Diga o que está sendo cobrado").max(STANDALONE_DESCRIPTION_MAX, `Descrição muito longa (até ${STANDALONE_DESCRIPTION_MAX} letras)`),
  type: z.enum(BILLING_TYPES, { message: "Tipo inválido" }),
  amount: money("Valor").refine((v) => v > 0, "Informe um valor maior que zero"),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe o vencimento"),
  months: z.number("Quantidade de meses inválida").int("Quantidade de meses inválida").min(1, "Mínimo de 1 mês").max(STANDALONE_MAX_MONTHS, `Até ${STANDALONE_MAX_MONTHS} meses por vez: acima disso, faça um contrato`),
});
export type StandaloneBillingInput = z.infer<typeof standaloneBillingSchema>;

/** «Gerar carnê»: quantas folhas e por qual parcela começa (sem ela, a próxima em aberto). */
export const carneSchema = z.object({
  contractId: id("Contrato"),
  months: z.number("Quantidade de meses inválida").int("Quantidade de meses inválida").min(1, "Mínimo de 1 mês").max(CARNE_MAX_MONTHS, `Até ${CARNE_MAX_MONTHS} meses por carnê`),
  start: z.number("Primeira parcela inválida").int("Primeira parcela inválida").min(1, "Primeira parcela inválida").optional(),
});
export type CarneInput = z.infer<typeof carneSchema>;
export const undoCarneSchema = z.object({ contractId: id("Contrato"), carneId: id("Carnê") });

/** Tela «Carnês»: os contratos marcados, com a mesma quantidade de meses para todos. */
export const carneBatchPreviewSchema = z.object({
  contractIds: z.array(id("Contrato")).min(1, "Marque ao menos um cliente").max(CARNE_BATCH_LIMIT, `Até ${CARNE_BATCH_LIMIT} clientes por vez`).transform((ids) => Array.from(new Set(ids))),
  months: carneSchema.shape.months,
  /** Mês do primeiro vencimento (AAAA-MM); sem ele, o primeiro que o cliente ainda não recebeu pelo WhatsApp. */
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mês inválido").optional(),
});
/** Confirmação: a parcela inicial de cada contrato vem da prévia, para sair o que a pessoa conferiu. */
export const carneBatchSchema = z.object({
  items: z.array(z.object({ contractId: id("Contrato"), start: z.number().int().min(1) })).min(1, "Marque ao menos um cliente").max(CARNE_BATCH_LIMIT, `Até ${CARNE_BATCH_LIMIT} clientes por vez`),
  months: carneSchema.shape.months,
});
export const carneQueueSchema = z.object({ command: z.enum(["andar", "parar", "continuar", "esvaziar"]) });
export const carnePrintedSchema = undoCarneSchema.extend({ printed: z.boolean() });

export const manualContractSchema = z.object({
  clientId: id("Cliente"),
  recurrence: z.enum(["mensal", "anual", "unico"], { message: "Recorrência inválida" }),
  termMonths: z.number("Prazo inválido").int("Prazo deve ser inteiro").min(1, "Prazo mínimo é 1 mês").max(120, "Prazo máximo é 120 meses"),
  billingDay: z.number("Dia de vencimento inválido").int().min(1, "Dia de vencimento mínimo é 1").max(28, "Dia de vencimento máximo é 28"),
});

export const billingDataSchema = z.object({
  contractId: id("Contrato"),
  legalName: z.string().trim().max(160, "Razão social muito longa").optional(),
  document: z
    .string()
    .trim()
    .transform((v) => v.replace(/\D/g, ""))
    .refine((v) => v === "" || v.length === 11 || v.length === 14, "CPF/CNPJ deve ter 11 ou 14 dígitos")
    .optional(),
  email: z.union([z.literal(""), z.email("E-mail de faturamento inválido")]).optional(),
  street: z.string().trim().max(160).optional(),
  number: z.string().trim().max(20).optional(),
  district: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(2, "UF com 2 letras").optional(),
  zip: z.string().trim().max(10).optional(),
});
export type BillingDataInput = z.input<typeof billingDataSchema>;

export const registerPaymentSchema = z.object({
  billingId: id("Cobrança"),
  paidAt: dateKey("Data do pagamento"),
  amount: z.number("Valor pago inválido").positive("Valor pago deve ser maior que zero").max(10_000_000, "Valor muito alto"),
  method: z.enum(PAYMENT_METHODS, { message: "Selecione a forma de pagamento" }),
  receiptUrl: z.union([z.literal(""), url]).optional(),
});
/**
 * Entrada da baixa. `source`/`externalPaymentId`/`providerEventId`/`provider` NÃO vêm da tela (a action força
 * "manual"): são usados pelo webhook do provedor e pela conciliação (deduplicação em `payment_events`).
 */
export type RegisterPaymentInput = z.input<typeof registerPaymentSchema> & {
  source?: "manual" | "provedor" | "conciliacao";
  externalPaymentId?: string;
  providerEventId?: string;
  provider?: string;
};

/** Boleto emitido no banco/ERP e registrado à mão: pelo menos linha digitável, nosso número, PDF ou PIX. */
export const registerBoletoSchema = z
  .object({
    billingId: id("Cobrança"),
    linhaDigitavel: z.string().trim().max(80, "Linha digitável muito longa").optional(),
    nossoNumero: z.string().trim().max(40, "Nosso número muito longo").optional(),
    codigoBarras: z.string().trim().max(60, "Código de barras muito longo").optional(),
    pdfUrl: z.union([z.literal(""), url]).optional(),
    banco: z.string().trim().max(60, "Banco muito longo").optional(),
    emitidoEm: dateKey("Data de emissão").optional(),
    pixCopiaECola: z.string().trim().max(500, "PIX copia e cola muito longo").optional(),
    pixQrCodeUrl: z.union([z.literal(""), url]).optional(),
    paymentUrl: z.union([z.literal(""), url]).optional(),
  })
  .refine((v) => Boolean(v.linhaDigitavel?.trim() || v.nossoNumero?.trim() || v.pdfUrl?.trim() || v.pixCopiaECola?.trim() || v.paymentUrl?.trim()), {
    message: "Informe pelo menos a linha digitável, o nosso número, o PDF do boleto, o PIX ou o link de pagamento",
    path: ["linhaDigitavel"],
  });
export type RegisterBoletoInput = z.input<typeof registerBoletoSchema>;

export const BILLING_MESSAGE_CHANNELS = ["whatsapp", "email", "ambos"] as const;
export type BillingMessageChannel = (typeof BILLING_MESSAGE_CHANNELS)[number];

/** Mensagem de cobrança (WhatsApp principal, e-mail complementar) com ou sem os dados do boleto (2ª via). */
export const sendBillingMessageSchema = z.object({
  billingId: id("Cobrança"),
  channel: z.enum(BILLING_MESSAGE_CHANNELS, { message: "Canal inválido" }),
  text: z.string().trim().max(2000, "Texto muito longo").optional(),
  includeBoleto: z.boolean().optional(),
  /** Pelo WhatsApp do aparelho de quem envia. */
  device: z.boolean().optional(),
});
export type SendBillingMessageInput = z.input<typeof sendBillingMessageSchema>;

export const reversePaymentSchema = z.object({ billingId: id("Cobrança"), reason: z.string().trim().min(5, "Descreva o motivo do estorno (mín. 5 caracteres)").max(500, "Motivo muito longo") });

/** Situação do boleto da cobrança (badge e filtro "Boleto"). */
export const BOLETO_FILTERS = ["sem_boleto", "emitido", "pago"] as const;
export type BoletoFilter = (typeof BOLETO_FILTERS)[number];
/** O que trava a emissão no banco: opções do filtro "Boleto" só com o banco conectado e para quem emite. */
export const BOLETO_EMISSION_FILTERS = ["falta_dado", "recusado"] as const;
export type BoletoEmissionFilter = (typeof BOLETO_EMISSION_FILTERS)[number];
export const BOLETO_FILTER_LABELS: Record<BoletoFilter | BoletoEmissionFilter, string> = {
  sem_boleto: "Sem boleto",
  emitido: "Boleto no banco",
  pago: "Boleto pago",
  falta_dado: "Falta dado do cliente",
  recusado: "Recusado pelo banco",
};

/** Situação do boleto de uma cobrança para badge/filtro: sem boleto · emitido · pago. */
export function boletoState(b: Pick<Billing, "status" | "boleto" | "pix" | "paymentUrl" | "externalId">): BoletoFilter {
  if (!billingHasBoleto(b)) return "sem_boleto";
  return b.status === "paga" ? "pago" : "emitido";
}

/** «Emitir no banco»: fora da emissão agendada (antiga "aguardando emissão manual"), exige `confirmed` (Net Empresa conferido). */
export const emitBillingAtBankSchema = z.object({ billingId: id("Cobrança"), confirmed: z.boolean().optional(), batch: z.boolean().optional() });
/** «Liberar nova emissão»: quem libera conferiu no Net Empresa que o boleto em dúvida NÃO existe. */
export const releaseBankEmissionSchema = z.object({
  billingId: id("Cobrança"),
  confirmed: z.literal(true, { message: "Confirme que conferiu no Net Empresa e o boleto não existe" }),
});
/** «Voltar para a emissão automática»: quem pede conferiu no Net Empresa que não há boleto da cobrança. */
export const scheduleBankEmissionSchema = z.object({
  billingId: id("Cobrança"),
  confirmed: z.literal(true, { message: "Confirme que conferiu no Net Empresa e não há boleto desta cobrança" }),
  batch: z.boolean().optional(),
});
/** «Achei o boleto no banco»: o nosso número do boleto em dúvida achado no Net Empresa (o provedor confere os dígitos). */
export const adoptBankBoletoSchema = z.object({
  billingId: id("Cobrança"),
  nossoNumero: z.string().trim().min(1, "Informe o nosso número do boleto").max(20, "Nosso número muito longo"),
});
/** «Baixar no banco» (boleto a conferir): quem baixa confirma que o cliente não poderá mais pagar o boleto. */
export const writeOffBankBoletoSchema = z.object({
  billingId: id("Cobrança"),
  confirmed: z.literal(true, { message: "Confirme que o boleto pode ser baixado no banco" }),
});

export const cancelBillingSchema = z.object({ billingId: id("Cobrança"), reason: z.string().trim().min(3, "Informe o motivo do cancelamento").max(300, "Motivo muito longo") });

export const pendencySchema = z.object({ contractId: id("Contrato"), reason: z.string().trim().min(5, "Descreva o motivo da pendência").max(500, "Motivo muito longo") });

export const resolvePendencySchema = z.object({ contractId: id("Contrato"), resolution: z.string().trim().max(500, "Texto muito longo").optional() });

export const contractDocumentSchema = z.object({
  contractId: id("Contrato"),
  name: z.string().trim().min(2, "Informe o nome do documento").max(160, "Nome muito longo"),
  url,
  category: z.string().trim().max(60).optional(),
});

export const cancelContractSchema = z.object({ contractId: id("Contrato"), reason: z.string().trim().min(5, "Descreva o motivo do cancelamento (mín. 5 caracteres)").max(500, "Motivo muito longo") });

export const releaseSchema = z.object({ contractId: id("Contrato"), exceptionReason: z.string().trim().max(500, "Motivo muito longo").optional() });

export const billingContactSchema = z.object({ billingId: id("Cobrança"), notes: z.string().trim().max(500, "Texto muito longo").optional() });

/** Primeiro problema de um ZodError em uma frase para o usuário. */
export function zodMessage(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Dados inválidos";
}

// ---------------------------------------------------------------------------
// Perfil fiscal do produto (Faturamento › Configuração fiscal e importação da planilha de cadastro de produtos)
// ---------------------------------------------------------------------------

const fiscalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "Texto muito longo")
    .optional()
    .transform((v) => v || undefined);

/** Só os dígitos do código (NCM e CFOP aceitam pontos na digitação); vazio = padrão da empresa. */
const fiscalDigits = (digits: number, message: string) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => v?.replace(/\D/g, "") || undefined)
    .refine((v) => !v || new RegExp(`^\\d{${digits}}$`).test(v), message);

/** Alíquota (%) de 0 a 100, com vírgula ou ponto; vazio = padrão da empresa. */
const fiscalRate = z
  .union([z.number(), z.string()])
  .optional()
  .transform((v, ctx) => {
    if (v === undefined || v === "") return undefined;
    const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
    if (!Number.isFinite(n) || n < 0 || n > 100) {
      ctx.addIssue({ code: "custom", message: "Alíquota deve estar entre 0 e 100" });
      return z.NEVER;
    }
    return Math.round(n * 100) / 100;
  });

/** Perfil fiscal do produto (sem o produto): natureza e os códigos da nota. */
export const productFiscalProfileSchema = z.object({
  nature: z.enum(PRODUCT_FISCAL_NATURES, { message: "Escolha a natureza do produto" }),
  serviceCode: fiscalText(20),
  issRate: fiscalRate,
  ncm: fiscalDigits(8, "NCM deve ter 8 dígitos"),
  cfop: fiscalDigits(4, "CFOP deve ter 4 dígitos"),
  invoiceDescription: fiscalText(200),
});
export type ProductFiscalProfileInput = z.output<typeof productFiscalProfileSchema>;
