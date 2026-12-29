/**
 * Esquemas zod do módulo de Administração (usuários, departamentos, produtos, configurações e
 * regras de SLA). Mensagens em português porque chegam ao usuário via toast/formulário.
 *
 * As chaves e formatos das configurações (`settings`) espelham o que o seed grava em
 * scripts/seed/catalog.ts: outros módulos leem esses documentos via getSetting().
 */
import { CERTIFICATE_HOLDER_TYPES, CERTIFICATE_MEDIA } from "@/domain/certificates";
import { PRODUCT_CODE_MAX, normalizeProductCode } from "@/domain/products/code";
import { z } from "zod";
import { departmentOfTaskSlaKey } from "@/domain/sla-defaults";
import { DEFAULT_GAMIFICATION, DEFAULT_SALES_PRIZES } from "@/server/performance/schemas";
import { DEFAULT_STREAK, STREAK_CRITERIA } from "@/server/performance/streak-rules";
import { DEPARTMENT_KEYS, PRODUCT_CATEGORIES, ROLE_KEYS } from "@/domain/constants";

export function zodMessage(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Dados inválidos";
  const path = issue.path.filter((p) => typeof p === "string").join(".");
  return path ? `${issue.message} (${path})` : issue.message;
}

const idSchema = z.string().trim().min(1, "Identificador obrigatório");
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo de ${max} caracteres`)
    .optional()
    .transform((v) => (v ? v : undefined));
const optionalId = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

// ---------------------------------------------------------------------------
// Usuários
// ---------------------------------------------------------------------------

const nameSchema = z.string().trim().min(2, "Informe o nome completo").max(120, "Nome muito longo (máx. 120)");
const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "E-mail inválido");
const passwordSchema = z.string().min(8, "A senha deve ter pelo menos 8 caracteres").max(100, "Senha muito longa (máx. 100)");
const phoneSchema = z
  .string()
  .optional()
  .transform((v) => (v ? v.replace(/\D/g, "") : undefined))
  .refine((v) => !v || v.length === 10 || v.length === 11, "Telefone inválido (use DDD + número)");
/** Metas mensais do colaborador: pares chave/valor numérico (ex.: setup: 10000). */
const goalsSchema = z
  .record(z.string().trim().min(1, "Chave da meta vazia").max(40, "Chave da meta muito longa"), z.number("Valor da meta inválido"))
  .default({});

export const userFieldsSchema = z.object({
  name: nameSchema,
  role: z.enum(ROLE_KEYS, { message: "Papel inválido" }),
  departmentId: z.enum(DEPARTMENT_KEYS, { message: "Departamento inválido" }),
  managerId: optionalId,
  jobTitle: optionalText(80),
  phone: phoneSchema,
  monthlyGoals: goalsSchema,
  /** Salário base (R$) usado no bônus; visível só para o próprio colaborador, o gestor e o admin. */
  baseSalary: z.number("Salário inválido").min(0, "O salário não pode ser negativo").max(1_000_000, "Salário muito alto").optional(),
});

export const createUserSchema = userFieldsSchema.extend({
  email: emailSchema,
  password: passwordSchema,
});
export type CreateUserInput = z.input<typeof createUserSchema>;

export const updateUserSchema = userFieldsSchema.extend({
  id: idSchema,
  active: z.boolean(),
  /** A pessoa confirmou trocar o PRÓPRIO papel (só vale se sobrar outro administrador ativo). */
  confirmSelfRoleChange: z.boolean().optional(),
});
export type UpdateUserInput = z.input<typeof updateUserSchema>;

export const setUserActiveSchema = z.object({ id: idSchema, active: z.boolean() });
export const resetPasswordSchema = z.object({ id: idSchema, password: passwordSchema });
export const userIdSchema = z.object({ id: idSchema });

// ---------------------------------------------------------------------------
// Perfis, exceções individuais e módulos da empresa (A6/A8)
// ---------------------------------------------------------------------------

/**
 * `grants`/`scopes` chegam como `unknown` e são validados por `validateAdjustments` (src/server/auth/access-admin.ts):
 * só chaves próprias do catálogo, valores booleanos e escopos permitidos pela tela — nada de `__proto__`.
 */
export const savePermissionProfileSchema = z.object({
  role: z.enum(ROLE_KEYS, { message: "Perfil inválido" }),
  grants: z.unknown(),
  scopes: z.unknown(),
  reason: optionalText(500),
});
export type SavePermissionProfileInput = { role: (typeof ROLE_KEYS)[number]; grants: Record<string, boolean>; scopes: Record<string, string>; reason?: string };

export const saveUserOverridesSchema = z.object({
  userId: idSchema,
  grants: z.unknown(),
  scopes: z.unknown(),
  /** Modo restrito: liberar só o que foi marcado como Permitir. */
  restricted: z.boolean().optional(),
  reason: z.string("Informe o motivo").trim().min(5, "Informe o motivo da exceção (mínimo de 5 caracteres)").max(500, "Motivo muito longo (máx. 500)"),
});
export type SaveUserOverridesInput = { userId: string; grants: Record<string, boolean>; scopes: Record<string, string>; restricted?: boolean; reason: string };

/** Prévia antes de salvar: os mesmos ajustes, sem motivo. */
export const previewUserOverridesSchema = saveUserOverridesSchema.omit({ reason: true });
export type PreviewUserOverridesInput = Omit<SaveUserOverridesInput, "reason">;

export const saveActiveModulesSchema = z.object({
  /** Módulos DESATIVADOS (ausente/vazio = todos ativos; módulo novo nasce ligado). */
  inactive: z.unknown(),
  reason: optionalText(500),
});
export type SaveActiveModulesInput = { inactive: string[]; reason?: string };

// ---------------------------------------------------------------------------
// Departamentos
// ---------------------------------------------------------------------------

const colorSchema = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v.toUpperCase() : undefined))
  .refine((v) => !v || /^#[0-9A-F]{6}$/.test(v), "Cor inválida (use o formato #RRGGBB)");

export const updateDepartmentSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(2, "Informe o nome do departamento").max(60, "Nome muito longo (máx. 60)"),
  managerId: optionalId,
  color: colorSchema,
  description: optionalText(200),
  order: z.number().int("Ordem deve ser um número inteiro").min(1, "Ordem mínima é 1").max(99, "Ordem máxima é 99"),
});
export type UpdateDepartmentInput = z.input<typeof updateDepartmentSchema>;

// ---------------------------------------------------------------------------
// Produtos
// ---------------------------------------------------------------------------

const money = (label: string) => z.number(`${label} inválido`).min(0, `${label} não pode ser negativo`).max(10_000_000, `${label} muito alto`);
const pct = (label: string) => z.number(`${label} inválida`).min(0, `${label} não pode ser negativa`).max(100, `${label} máxima é 100%`);

export const BILLING_TYPES = ["recorrente", "unico", "ambos"] as const;

/** Código do produto (opcional na tela): sem espaços, até 30 caracteres, gravado em maiúsculas. */
const productCode = z
  .string()
  .trim()
  .max(PRODUCT_CODE_MAX, `Código muito longo (máx. ${PRODUCT_CODE_MAX})`)
  .regex(/^\S*$/, "O código não pode ter espaços")
  .optional()
  .transform((v) => (v ? normalizeProductCode(v) : undefined));

export const productFieldsSchema = z.object({
  code: productCode,
  name: z.string().trim().min(2, "Informe o nome do produto").max(120, "Nome muito longo (máx. 120)"),
  category: z.enum(PRODUCT_CATEGORIES, { message: "Categoria inválida" }),
  description: optionalText(500),
  setupPrice: money("Valor de setup"),
  monthlyPrice: money("Valor mensal"),
  hardwarePrice: money("Valor de hardware"),
  billingType: z.enum(BILLING_TYPES, { message: "Tipo de cobrança inválido" }),
  commission: z.object({
    setupPct: pct("Comissão de setup"),
    recurringPct: pct("Comissão de recorrência"),
    hardwarePct: pct("Comissão de hardware"),
    recurringReleaseInstallment: z.number("Parcela de liberação inválida").int("Parcela deve ser inteira").min(1, "Parcela mínima é 1").max(36, "Parcela máxima é 36"),
  }),
  implementationTemplateId: optionalId,
  implementationDays: z.number("Dias de implantação inválido").int("Dias de implantação deve ser inteiro").min(0, "Dias não pode ser negativo").max(365, "Máximo de 365 dias").optional(),
  active: z.boolean().default(true),
  /** Posição no catálogo. Na criação, se omitida, vai para o fim. */
  order: z.number("Ordem inválida").int("Ordem deve ser inteira").min(1, "Ordem mínima é 1").max(999, "Ordem máxima é 999").optional(),
  /** Certificado digital (categoria "certificado", D1): validade, mídia e titular. */
  certificate: z
    .object({
      validityMonths: z.number("Validade inválida").int("Validade em meses inteiros").min(1, "Validade mínima de 1 mês").max(60, "Validade máxima de 60 meses"),
      media: z.enum(CERTIFICATE_MEDIA, { message: "Mídia inválida" }),
      holder: z.enum(CERTIFICATE_HOLDER_TYPES, { message: "Titular inválido" }),
    })
    .optional(),
  /** Venda pelo Portal do Contador (D9, segunda rodada): ligada e desconto máximo do escritório. */
  partnerSale: z.object({ enabled: z.boolean(), maxDiscountPct: pct("Desconto máximo no portal") }).optional(),
});

export const createProductSchema = productFieldsSchema;
export type CreateProductInput = z.input<typeof createProductSchema>;

export const updateProductSchema = productFieldsSchema.extend({ id: idSchema });
export type UpdateProductInput = z.input<typeof updateProductSchema>;

/** Preços digitados no aviso "Sem preço" da tela de Produtos: só adesão e mensalidade, de um ou mais produtos. */
export const setProductPricesSchema = z.object({
  items: z
    .array(z.object({ id: idSchema, setupPrice: money("Valor de adesão"), monthlyPrice: money("Valor mensal").refine((v) => v > 0, "Digite a mensalidade") }))
    .min(1, "Digite pelo menos um preço")
    .max(200, "No máximo 200 produtos por vez")
    .refine((items) => new Set(items.map((i) => i.id)).size === items.length, "Produto repetido na lista"),
});
export type SetProductPricesInput = z.input<typeof setProductPricesSchema>;

export const moveProductSchema = z.object({ id: idSchema, direction: z.enum(["up", "down"], { message: "Direção inválida" }) });
export const setProductActiveSchema = z.object({ id: idSchema, active: z.boolean() });

// ---------------------------------------------------------------------------
// Configurações do sistema (coleção settings, um documento por key)
// ---------------------------------------------------------------------------

export const SETTING_KEYS = ["horario_comercial", "feriados", "metas_referencia", "lead_scoring", "health_score", "oportunidade", "gate_financeiro", "go_live", "cs_ativacao", "gamificacao", "premios_vendas", "gamificacao.sequencia", "financeiro_alertas", "comissoes_pagamento", "financeiro_baixa", "cobranca_canais", "regua_cobranca", "contas_a_pagar"] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

const fraction = (label: string) => z.number(`${label} inválido`).min(0, `${label} não pode ser negativo`).max(1, `${label} deve ser uma fração entre 0 e 1`);
const pointsTable = z.record(z.string().trim().min(1, "Chave vazia").max(60, "Chave muito longa"), z.number("Pontuação inválida").int("Pontuação deve ser inteira").min(-100, "Pontuação mínima é -100").max(100, "Pontuação máxima é 100"));

export const horarioComercialSchema = z
  .object({
    inicio: z.number("Hora de início inválida").int().min(0, "Início mínimo é 0h").max(23, "Início máximo é 23h"),
    fim: z.number("Hora de fim inválida").int().min(1, "Fim mínimo é 1h").max(24, "Fim máximo é 24h"),
    /** Dias da semana (0 = domingo … 6 = sábado). */
    dias: z
      .array(z.number().int().min(0).max(6))
      .min(1, "Selecione pelo menos um dia da semana")
      .transform((d) => Array.from(new Set(d)).sort((a, b) => a - b)),
  })
  .refine((v) => v.inicio < v.fim, { message: "O início do expediente deve ser antes do fim", path: ["fim"] });
export type HorarioComercial = z.infer<typeof horarioComercialSchema>;

export const feriadosSchema = z.object({
  dates: z
    .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida (use AAAA-MM-DD)"))
    .max(500, "No máximo 500 feriados")
    .transform((d) => Array.from(new Set(d)).sort()),
});
export type Feriados = z.infer<typeof feriadosSchema>;

export const metasReferenciaSchema = z.object({
  csat: z.number("CSAT inválido").min(0, "CSAT mínimo é 0").max(10, "CSAT máximo é 10"),
  churnMax: fraction("Churn máximo"),
  reincidenciaMax: fraction("Reincidência máxima"),
  slaSuporte: fraction("SLA de suporte"),
  implantacaoPrazo: fraction("Implantação no prazo"),
  ativacao7dias: fraction("Ativação em 7 dias"),
  mrrCrescimento: z.number("Crescimento de MRR inválido").min(0, "Crescimento não pode ser negativo").max(10, "Crescimento muito alto"),
  ticketMedio: z.number("Ticket médio inválido").min(0, "Ticket médio não pode ser negativo"),
});
export type MetasReferencia = z.infer<typeof metasReferenciaSchema>;

export const leadScoringSchema = z
  .object({
    origem: pointsTable,
    interesse: pointsTable,
    cidade: pointsTable,
    limiares: z.object({
      quente: z.number("Limiar quente inválido").int().min(0, "Limiar mínimo é 0").max(1000, "Limiar máximo é 1000"),
      morno: z.number("Limiar morno inválido").int().min(0, "Limiar mínimo é 0").max(1000, "Limiar máximo é 1000"),
    }),
  })
  .refine((v) => v.limiares.morno < v.limiares.quente, { message: "O limiar de lead morno deve ser menor que o de lead quente", path: ["limiares", "morno"] });
export type LeadScoring = z.infer<typeof leadScoringSchema>;

export const healthScoreSchema = z
  .object({
    pesos: z.record(z.string().trim().min(1, "Chave vazia").max(40, "Chave muito longa"), z.number("Peso inválido").min(0, "Peso mínimo é 0").max(100, "Peso máximo é 100")),
    limiares: z.object({
      saudavel: z.number("Limiar saudável inválido").min(0, "Limiar mínimo é 0").max(100, "Limiar máximo é 100"),
      atencao: z.number("Limiar de atenção inválido").min(0, "Limiar mínimo é 0").max(100, "Limiar máximo é 100"),
    }),
  })
  .refine((v) => v.limiares.atencao < v.limiares.saudavel, { message: "O limiar de atenção deve ser menor que o de saudável", path: ["limiares", "atencao"] });
export type HealthScoreConfig = z.infer<typeof healthScoreSchema>;

export const oportunidadeSchema = z.object({
  diasSemMovimentoParaParada: z.number("Dias inválido").int("Dias deve ser inteiro").min(1, "Mínimo de 1 dia").max(365, "Máximo de 365 dias"),
  horasSemInteracaoFollowup: z.number("Horas inválido").int("Horas deve ser inteiro").min(1, "Mínimo de 1 hora").max(8760, "Máximo de 8760 horas"),
});
export type OportunidadeConfig = z.infer<typeof oportunidadeSchema>;

/** Critérios do gate financeiro (lido por src/server/finance/service.ts → getGateSettings). */
export const gateFinanceiroSchema = z.object({
  exigeContratoAssinado: z.boolean("Informe se o contrato assinado é obrigatório"),
  exigePagamento: z.enum(["setup", "primeira_mensalidade", "nenhum"], { message: "Exigência de pagamento inválida" }),
  permiteExcecaoGestor: z.boolean("Informe se o gestor pode liberar por exceção"),
});
export type GateFinanceiroConfig = z.infer<typeof gateFinanceiroSchema>;

/** Alertas do circuito de contratos (lido por src/server/finance/alerts.ts → getFinanceAlertSettings). */
export const financeiroAlertasSchema = z.object({
  diasSemAssinatura: z.number("Dias sem assinatura inválido").int("Use dias inteiros").min(1, "Mínimo de 1 dia").max(90, "Máximo de 90 dias"),
  /**
   * Aditivo que já vale e espera a assinatura do cliente (módulo ligado no ERP, etapa 2b): depois de N dias, tarefa de
   * follow-up para o vendedor. Padrão 7 (decisão do titular, 12/12/2026); documento salvo antes da etapa 2b-2 sai sem o campo.
   */
  diasAditivoSemAssinatura: z.number("Dias do aditivo sem assinatura inválido").int("Use dias inteiros").min(1, "Mínimo de 1 dia").max(90, "Máximo de 90 dias").default(7),
  horasPagoSemLiberacao: z.number("Horas pago sem liberação inválido").int("Use horas inteiras").min(1, "Mínimo de 1 hora").max(720, "Máximo de 720 horas"),
  diasLiberadoSemInicio: z.number("Dias liberado sem início inválido").int("Use dias inteiros").min(1, "Mínimo de 1 dia").max(90, "Máximo de 90 dias"),
  /** Horizonte rolante da cobrança recorrente (D24b): meses de cobranças à frente garantidos pela varredura `cobrancas_recorrentes`. */
  horizonteCobrancasMeses: z.number("Horizonte de cobranças inválido").int("Use meses inteiros").min(1, "Mínimo de 1 mês").max(24, "Máximo de 24 meses").default(3),
});
export type FinanceiroAlertasConfig = z.infer<typeof financeiroAlertasSchema>;

/** Pagamento de comissões (lido por src/server/commissions/payables.ts): dia do vencimento dos títulos no mês seguinte à competência da elegibilidade. */
export const comissoesPagamentoSchema = z.object({
  diaPagamento: z.number("Dia de pagamento inválido").int("Use um dia inteiro").min(1, "Dia mínimo é 1").max(28, "Dia máximo é 28"),
});
export type ComissoesPagamentoConfig = z.infer<typeof comissoesPagamentoSchema>;

/**
 * Baixa automática (provedor de cobrança / conciliação), lida por src/server/finance/service.ts → registerPayment.
 * Vale SÓ para baixas automáticas: a baixa manual aceita o valor informado (o humano decide).
 */
export const financeiroBaixaSchema = z.object({
  /** Diferença (R$) tolerada entre o valor recebido e o da cobrança para dar baixa como paga. */
  toleranciaValor: z.number("Tolerância inválida").min(0, "Tolerância não pode ser negativa").max(1000, "Tolerância muito alta"),
  /** Recebido abaixo da tolerância: registrar pendência (padrão) ou baixar mesmo assim com o valor recebido. */
  pagamentoParcialAutomatico: z.enum(["pendencia", "baixar"], { message: "Opção de pagamento parcial inválida" }),
});
export type FinanceiroBaixaConfig = z.infer<typeof financeiroBaixaSchema>;

/** Canais de cobrança (lido por src/server/finance/service.ts → sendBillingMessage): WhatsApp principal, e-mail complementar. */
export const cobrancaCanaisSchema = z.object({
  principal: z.enum(["whatsapp", "email"], { message: "Canal principal inválido" }),
  complementar: z.enum(["email", "whatsapp", "nenhum"], { message: "Canal complementar inválido" }),
  /** Ao cobrar por WhatsApp, enviar também o e-mail complementar automaticamente. */
  enviarEmailJuntoAoWhatsapp: z.boolean("Informe se o e-mail acompanha o WhatsApp"),
  /** Remetente exibido no texto (o remetente técnico é EMAIL_FROM). */
  remetenteEmail: z
    .string()
    .trim()
    .max(120, "Remetente muito longo")
    .optional()
    .transform((v) => (v ? v : undefined)),
  /**
   * WhatsApp da cobrança (opcional, etapa 6B): botão "Solicitar 2ª via pelo WhatsApp" do Portal do Cliente. Sem número,
   * o portal não mostra o botão.
   */
  whatsappCobranca: z
    .string()
    .trim()
    .max(25, "Telefone muito longo")
    .optional()
    .transform((v) => (v ? v : undefined))
    .refine((v) => v === undefined || /^[\d\s()+.-]+$/.test(v), { message: "WhatsApp da cobrança: use só números, espaços, parênteses, + ou -" })
    .refine((v) => v === undefined || (v.replace(/\D/g, "").length >= 10 && v.replace(/\D/g, "").length <= 13), { message: "WhatsApp da cobrança: informe DDD e número (10 a 13 dígitos)" }),
});
export type CobrancaCanaisConfig = z.infer<typeof cobrancaCanaisSchema>;

export const REGUA_CANAIS = ["whatsapp", "email", "whatsapp_email", "tarefa", "notificacao"] as const;
export type ReguaCanal = (typeof REGUA_CANAIS)[number];
export const REGUA_CANAL_LABELS: Record<ReguaCanal, string> = {
  whatsapp: "WhatsApp",
  email: "E-mail",
  whatsapp_email: "WhatsApp + e-mail",
  tarefa: "Tarefa ao Financeiro",
  notificacao: "Notificação interna",
};
/** Variáveis aceitas nos textos dos marcos da régua. */
export const REGUA_TEMPLATE_VARS = ["{cliente}", "{contato}", "{valor}", "{vencimento}", "{parcela}", "{linhaDigitavel}", "{linkBoleto}", "{linkPortal}"] as const;

export const reguaMarcoSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, "Identificador do marco vazio")
    .max(40, "Identificador do marco muito longo")
    .regex(/^[a-z0-9][a-z0-9_-]*$/, "Identificador do marco: letras minúsculas, números, hífen ou sublinhado"),
  nome: z.string().trim().min(1, "Informe o nome do marco").max(60, "Nome do marco muito longo"),
  /** Negativo = dias ANTES do vencimento; positivo = dias DEPOIS. 0 = no dia. */
  offsetDias: z.number("Dias do marco inválido").int("Use dias inteiros").min(-60, "Mínimo 60 dias antes").max(90, "Máximo 90 dias depois"),
  canal: z.enum(REGUA_CANAIS, { message: "Canal do marco inválido" }),
  template: z.string().trim().min(5, "Texto do marco muito curto").max(1000, "Texto do marco muito longo"),
  ativo: z.boolean("Informe se o marco está ativo"),
  /**
   * Modelo do WhatsApp aprovado (message_templates.id) usado com o WhatsApp conectado: fora da janela de 24 h a Meta só
   * aceita modelo. Sem modelo, vai o texto acima (e a Meta recusa quando o cliente não escreveu nas últimas 24 h).
   */
  modeloWhatsapp: z.string().trim().max(120).optional(),
});
export type ReguaMarco = z.infer<typeof reguaMarcoSchema>;

/**
 * Régua de cobrança (lida por src/server/finance/regua.ts). `ativa: false` = nada automático até ligar.
 * Os marcos padrão (-15, -7, +21) são uma PROPOSTA: o sinal e os dias são configuráveis na tela.
 */
export const reguaCobrancaSchema = z
  .object({
    ativa: z.boolean("Informe se a régua está ativa"),
    /** Contar os dias do marco em dias úteis (fins de semana e feriados não contam). */
    diasUteis: z.boolean("Informe se os dias são úteis"),
    marcos: z.array(reguaMarcoSchema).max(20, "No máximo 20 marcos"),
    pausarQuando: z.object({
      pendencia: z.boolean("Informe se pausa com pendência"),
      negociacao: z.boolean("Informe se pausa em negociação"),
    }),
  })
  .refine((v) => new Set(v.marcos.map((m) => m.id)).size === v.marcos.length, { message: "Há marcos com o mesmo identificador", path: ["marcos"] });
export type ReguaCobrancaConfig = z.infer<typeof reguaCobrancaSchema>;

export const REGUA_DEFAULT_MARCOS: ReguaMarco[] = [
  {
    id: "antes_15",
    nome: "15 dias antes",
    offsetDias: -15,
    canal: "whatsapp",
    template: "Olá, {contato}! Aqui é a Intercert. A {parcela} de {cliente}, no valor de {valor}, vence em {vencimento}. {linhaDigitavel}{linkBoleto}Qualquer dúvida, é só responder esta mensagem.",
    ativo: true,
  },
  {
    id: "antes_7",
    nome: "7 dias antes",
    offsetDias: -7,
    canal: "whatsapp_email",
    template: "Olá, {contato}! Lembrete da Intercert: a {parcela} de {cliente} ({valor}) vence em {vencimento}. {linhaDigitavel}{linkBoleto}Se já pagou, desconsidere.",
    ativo: true,
  },
  {
    id: "depois_21",
    nome: "21 dias depois",
    offsetDias: 21,
    canal: "tarefa",
    template: "Cobrar/negociar — ligação: {parcela} de {cliente} ({valor}) vencida em {vencimento} há 21 dias. Ligar para {contato}, negociar e registrar o resultado.",
    ativo: true,
  },
];

const categoryKey = z
  .string()
  .trim()
  .min(2, "Categoria muito curta")
  .max(40, "Categoria muito longa")
  .regex(/^[a-z0-9][a-z0-9_]*$/, "Categoria: letras minúsculas, números e sublinhado (ex.: aluguel, servicos)");
const costCenter = z.string().trim().min(2, "Centro de custo muito curto").max(60, "Centro de custo muito longo");

/** Categorias fixas do circuito (comissão, bônus, outros, estorno) + as gerais propostas para Contas a Pagar. */
export const PAYABLE_DEFAULT_CATEGORIES = ["comissao_comercial", "bonus", "outros", "fornecedor", "imposto", "folha", "aluguel", "servicos", "software"] as const;

/**
 * Contas a Pagar geral (D28): categorias (chaves) e centros de custo aceitos nos títulos manuais. As categorias
 * fixas do circuito (comissão, bônus, outros, estorno) continuam válidas mesmo se removidas da lista.
 */
export const contasAPagarSchema = z.object({
  categorias: z
    .array(categoryKey)
    .min(1, "Informe ao menos uma categoria")
    .max(40, "No máximo 40 categorias")
    .transform((v) => Array.from(new Set(v))),
  centrosDeCusto: z
    .array(costCenter)
    .max(60, "No máximo 60 centros de custo")
    .transform((v) => Array.from(new Set(v))),
});
export type ContasAPagarConfig = z.infer<typeof contasAPagarSchema>;

/** Aprovação do go-live (lido por src/server/implementation/service.ts → getGoLiveSettings). */
export const goLiveSchema = z.object({
  exigeAprovacaoGestor: z.boolean("Informe se o go-live exige aprovação de gestor"),
});
export type GoLiveConfig = z.infer<typeof goLiveSchema>;

/** Gate de ativação do cliente pelo CS (lido por src/server/cs/service.ts → getActivationSettings). */
export const csAtivacaoSchema = z.object({
  adocaoMinimaPct: z.number("Adoção mínima inválida").int("Use um percentual inteiro").min(0, "Mínimo 0%").max(100, "Máximo 100%"),
  exigePlano: z.boolean("Informe se o plano de sucesso é obrigatório"),
});
export type CsAtivacaoConfig = z.infer<typeof csAtivacaoSchema>;

/** Gamificação (lida por src/server/performance/gamification.ts → getGamificationSettings). */
export const gamificacaoSchema = z.object({
  pontos: z.record(z.string().trim().min(1).max(40), z.number("Pontos inválidos").int("Use pontos inteiros").min(0, "Mínimo 0").max(1000, "Máximo 1000")),
  multiplicadores: z.record(z.enum(DEPARTMENT_KEYS), z.number("Multiplicador inválido").min(0.1, "Mínimo 0,1").max(10, "Máximo 10")),
  /** Pontos próprios de um departamento (só as regras que diferem do padrão da empresa). */
  pontosPorDepartamento: z
    .partialRecord(z.enum(DEPARTMENT_KEYS), z.record(z.string().trim().min(1).max(40), z.number("Pontos inválidos").int("Use pontos inteiros").min(0, "Mínimo 0").max(1000, "Máximo 1000")))
    .optional(),
  niveis: z.array(z.object({ nome: z.string().trim().min(1).max(40), minimo: z.number().min(0) })).min(1, "Informe ao menos um nível"),
});
export type GamificacaoConfig = z.infer<typeof gamificacaoSchema>;

/** "N_salario(s)" (salários mínimos) ou valor fixo em R$. */
const prizeSpecSchema = z.union([z.string().trim().regex(/^\d+(?:[.,]\d+)?_salarios?$/, "Use N_salario (ex.: 1_salario) ou um valor em R$"), z.number().min(0, "Valor não pode ser negativo")]);
/** Prêmios de meta batida em Vendas (lido por src/server/performance/queries.ts → getSalesPrizeSettings). */
export const premiosVendasSchema = z.object({
  salarioMinimo: z.number("Salário mínimo inválido").min(0).max(100_000),
  adesao: prizeSpecSchema,
  recorrencia: prizeSpecSchema,
  hardware: prizeSpecSchema,
});
export type PremiosVendasConfig = z.infer<typeof premiosVendasSchema>;

/** Regra da sequência em dias (lida por src/server/performance/streak.ts → getStreakSettings). */
export const sequenciaSchema = z.object({
  criterio: z.enum(STREAK_CRITERIA, { message: "Critério da sequência inválido" }),
  maxDias: z.number("Janela inválida").int("Use dias inteiros").min(5, "Mínimo 5 dias úteis").max(365, "Máximo 365 dias úteis"),
});
export type SequenciaConfig = z.infer<typeof sequenciaSchema>;

export const SETTING_SCHEMAS = {
  horario_comercial: horarioComercialSchema,
  feriados: feriadosSchema,
  metas_referencia: metasReferenciaSchema,
  lead_scoring: leadScoringSchema,
  health_score: healthScoreSchema,
  oportunidade: oportunidadeSchema,
  gate_financeiro: gateFinanceiroSchema,
  go_live: goLiveSchema,
  cs_ativacao: csAtivacaoSchema,
  gamificacao: gamificacaoSchema,
  premios_vendas: premiosVendasSchema,
  "gamificacao.sequencia": sequenciaSchema,
  financeiro_alertas: financeiroAlertasSchema,
  comissoes_pagamento: comissoesPagamentoSchema,
  financeiro_baixa: financeiroBaixaSchema,
  cobranca_canais: cobrancaCanaisSchema,
  regua_cobranca: reguaCobrancaSchema,
  contas_a_pagar: contasAPagarSchema,
} as const;

export interface SettingValues {
  horario_comercial: HorarioComercial;
  feriados: Feriados;
  metas_referencia: MetasReferencia;
  lead_scoring: LeadScoring;
  health_score: HealthScoreConfig;
  oportunidade: OportunidadeConfig;
  gate_financeiro: GateFinanceiroConfig;
  go_live: GoLiveConfig;
  cs_ativacao: CsAtivacaoConfig;
  gamificacao: GamificacaoConfig;
  premios_vendas: PremiosVendasConfig;
  "gamificacao.sequencia": SequenciaConfig;
  financeiro_alertas: FinanceiroAlertasConfig;
  comissoes_pagamento: ComissoesPagamentoConfig;
  financeiro_baixa: FinanceiroBaixaConfig;
  cobranca_canais: CobrancaCanaisConfig;
  regua_cobranca: ReguaCobrancaConfig;
  contas_a_pagar: ContasAPagarConfig;
}

/** Valores usados quando o documento ainda não existe no banco (iguais ao seed). */
export const SETTING_DEFAULTS: SettingValues = {
  horario_comercial: { inicio: 8, fim: 18, dias: [1, 2, 3, 4, 5] },
  feriados: { dates: [] },
  metas_referencia: { csat: 8.5, churnMax: 0.03, reincidenciaMax: 0.1, slaSuporte: 0.9, implantacaoPrazo: 0.9, ativacao7dias: 0.8, mrrCrescimento: 0.08, ticketMedio: 350 },
  lead_scoring: { origem: {}, interesse: {}, cidade: {}, limiares: { quente: 70, morno: 40 } },
  health_score: { pesos: { uso: 25, satisfacao: 20, sla: 15, suporte: 15, reincidencia: 10, financeiro: 15 }, limiares: { saudavel: 75, atencao: 50 } },
  oportunidade: { diasSemMovimentoParaParada: 7, horasSemInteracaoFollowup: 48 },
  gate_financeiro: { exigeContratoAssinado: true, exigePagamento: "setup", permiteExcecaoGestor: true },
  go_live: { exigeAprovacaoGestor: true },
  cs_ativacao: { adocaoMinimaPct: 30, exigePlano: true },
  gamificacao: { pontos: { ...DEFAULT_GAMIFICATION.pontos }, multiplicadores: { ...DEFAULT_GAMIFICATION.multiplicadores }, niveis: DEFAULT_GAMIFICATION.niveis.map((n) => ({ ...n })) },
  premios_vendas: { ...DEFAULT_SALES_PRIZES },
  "gamificacao.sequencia": { ...DEFAULT_STREAK },
  financeiro_alertas: { diasSemAssinatura: 3, diasAditivoSemAssinatura: 7, horasPagoSemLiberacao: 24, diasLiberadoSemInicio: 3, horizonteCobrancasMeses: 3 },
  comissoes_pagamento: { diaPagamento: 10 },
  financeiro_baixa: { toleranciaValor: 1, pagamentoParcialAutomatico: "pendencia" },
  cobranca_canais: { principal: "whatsapp", complementar: "email", enviarEmailJuntoAoWhatsapp: false, remetenteEmail: undefined, whatsappCobranca: undefined },
  regua_cobranca: { ativa: false, diasUteis: false, marcos: REGUA_DEFAULT_MARCOS.map((m) => ({ ...m })), pausarQuando: { pendencia: true, negociacao: true } },
  contas_a_pagar: { categorias: [...PAYABLE_DEFAULT_CATEGORIES], centrosDeCusto: ["Administrativo", "Comercial", "Operações", "Tecnologia"] },
};

export const SETTING_DESCRIPTIONS: Record<SettingKey, string> = {
  horario_comercial: "Expediente considerado pelo SLA.",
  feriados: "Feriados nacionais considerados no cálculo de SLA em horas úteis.",
  metas_referencia: "Metas de referência da empresa.",
  lead_scoring: "Pontuação de leads por origem, interesse e cidade; limiares de temperatura.",
  health_score: "Pesos e limiares do health score de clientes.",
  oportunidade: "Parâmetros de acompanhamento de oportunidades.",
  gate_financeiro: "Critérios do gate financeiro para liberar a implantação.",
  go_live: "Regras de aprovação do go-live da implantação.",
  cs_ativacao: "Critérios do gate de ativação do cliente pelo Customer Success.",
  gamificacao: "Pontos por evento, multiplicadores de equivalência entre funções e níveis da gamificação.",
  premios_vendas: "Prêmios por meta mensal batida em Vendas (adesão, recorrência, hardware) e valor do salário mínimo de referência.",
  "gamificacao.sequencia": "Regra da sequência em dias da gamificação (critério e janela máxima em dias úteis).",
  financeiro_alertas: "Alertas de contratos parados (aguardando assinatura, aditivo sem assinatura, pago sem liberação, liberado sem início) e horizonte da cobrança recorrente.",
  comissoes_pagamento: "Pagamento de comissões: dia do vencimento dos títulos no mês seguinte à competência da elegibilidade.",
  financeiro_baixa: "Baixa automática (provedor/conciliação): tolerância de valor e o que fazer com pagamento parcial.",
  cobranca_canais: "Canais de cobrança: WhatsApp principal, e-mail complementar, envio conjunto e WhatsApp da 2ª via (portal do cliente).",
  regua_cobranca: "Régua de cobrança: marcos antes/depois do vencimento, canal e texto de cada um (desligada até ser ativada).",
  contas_a_pagar: "Contas a Pagar: categorias e centros de custo aceitos nos títulos.",
};

export const upsertSettingSchema = z.object({
  key: z.enum(SETTING_KEYS, { message: "Configuração desconhecida" }),
  value: z.unknown(),
});
export type UpsertSettingInput = { key: SettingKey; value: unknown };

// ---------------------------------------------------------------------------
// Regras de SLA
// ---------------------------------------------------------------------------

export const SLA_APPLIES_TO = ["tarefa", "workflow", "chamado", "implantacao", "cs", "oportunidade", "conversa"] as const;

export const slaRuleSchema = z
  .object({
    id: idSchema.optional(),
    key: z
      .string()
      .trim()
      .toLowerCase()
      .min(2, "Informe a chave da regra")
      .max(60, "Chave muito longa (máx. 60)")
      .regex(/^[a-z0-9][a-z0-9_.-]*$/, "Chave: letras minúsculas, números, ponto, hífen ou sublinhado (ex.: suporte.critico)"),
    name: z.string().trim().min(2, "Informe o nome da regra").max(120, "Nome muito longo (máx. 120)"),
    appliesTo: z.enum(SLA_APPLIES_TO, { message: "Informe a que a regra se aplica" }),
    department: z.enum(DEPARTMENT_KEYS, { message: "Departamento inválido" }).optional(),
    responseHours: z.number("Horas de resposta inválido").min(0, "Horas de resposta não pode ser negativo").max(8760, "Horas de resposta muito alto").optional(),
    resolutionHours: z.number("Horas de resolução inválido").positive("Horas de resolução deve ser maior que zero").max(8760, "Horas de resolução muito alto"),
    businessHoursOnly: z.boolean(),
    attentionPct: z.number("Percentual de atenção inválido").int("Percentual deve ser inteiro").min(1, "Atenção mínima é 1%").max(99, "Atenção máxima é 99%"),
    riskPct: z.number("Percentual de risco inválido").int("Percentual deve ser inteiro").min(1, "Risco mínimo é 1%").max(99, "Risco máximo é 99%"),
    active: z.boolean(),
  })
  .refine((v) => v.attentionPct < v.riskPct, { message: "O percentual de atenção deve ser menor que o de risco", path: ["riskPct"] })
  .refine((v) => v.responseHours === undefined || v.responseHours <= v.resolutionHours, { message: "A resposta não pode demorar mais que a resolução", path: ["responseHours"] })
  // SLA padrão por departamento (`tarefa.<departamento>`): vale para tarefas daquele departamento.
  .refine(
    (v) => {
      const department = departmentOfTaskSlaKey(v.key);
      return !department || (v.appliesTo === "tarefa" && v.department === department);
    },
    { message: "A chave tarefa.<departamento> é o SLA padrão das tarefas do departamento: use «Aplica-se a» Tarefa e o mesmo departamento", path: ["key"] },
  );
export type SlaRuleInput = z.input<typeof slaRuleSchema>;

export const slaRuleIdSchema = z.object({ id: idSchema });
