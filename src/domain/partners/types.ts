/**
 * Portal do Contador — entidades do parceiro (puro, sem servidor). Desenho em docs/portal-contador/03-especificacao.md,
 * seção 1 (identidade e sessão próprias do parceiro) e seção 6.8 (estrutura do banco).
 *
 * A pessoa do portal NÃO mora em `users`: tem identidade própria (`partner_users`), vínculo com cada escritório
 * (`partner_memberships`, um por par) e o escritório parceiro (`partner_offices`). Os clientes chegam ao escritório só
 * pelo vínculo escritório ↔ cliente (`partner_client_links`, um por par).
 */
import type { BaseEntity } from "../types";

/** Funções fixas da pessoa no escritório (decisão D-A2): o sistema define o que cada uma faz, igual em todo escritório. */
export const PARTNER_ROLES = ["responsavel", "operador", "consulta"] as const;
export type PartnerRole = (typeof PARTNER_ROLES)[number];

export const PARTNER_ROLE_LABELS: Record<PartnerRole, string> = {
  responsavel: "Responsável",
  operador: "Operador",
  consulta: "Consulta",
};

export const PARTNER_ROLE_DESCRIPTIONS: Record<PartnerRole, string> = {
  responsavel: "Tudo o que o escritório contratou, inclusive convidar e desligar pessoas.",
  operador: "O dia a dia: clientes, vendas, renovações e exportações. Não gere a equipe; vê o financeiro do escritório só se o responsável liberar.",
  consulta: "Só consulta: não cadastra, não vende, não altera nada.",
};

export function isPartnerRole(value: unknown): value is PartnerRole {
  return typeof value === "string" && (PARTNER_ROLES as readonly string[]).includes(value);
}

/** O que o responsável pode liberar a um operador além da função. */
export const PARTNER_EXTRAS = ["financeiro"] as const;
export type PartnerExtra = (typeof PARTNER_EXTRAS)[number];
export const PARTNER_EXTRA_LABELS: Record<PartnerExtra, string> = { financeiro: "Financeiro do escritório" };

/** Situação do escritório: só "ativo" dá acesso ao portal. */
export const PARTNER_OFFICE_STATUSES = ["implantacao", "ativo", "suspenso", "encerrado"] as const;
export type PartnerOfficeStatus = (typeof PARTNER_OFFICE_STATUSES)[number];

export const PARTNER_OFFICE_STATUS_LABELS: Record<PartnerOfficeStatus, string> = {
  implantacao: "Em implantação",
  ativo: "Ativo",
  suspenso: "Suspenso",
  encerrado: "Encerrado",
};

/** Situação do vínculo pessoa ↔ escritório: só "ativo" dá acesso àquele escritório. */
export const PARTNER_MEMBERSHIP_STATUSES = ["convidado", "ativo", "suspenso", "desligado"] as const;
export type PartnerMembershipStatus = (typeof PARTNER_MEMBERSHIP_STATUSES)[number];

export const PARTNER_MEMBERSHIP_STATUS_LABELS: Record<PartnerMembershipStatus, string> = {
  convidado: "Convidado",
  ativo: "Ativo",
  suspenso: "Suspenso",
  desligado: "Desligado",
};

/** Situação do vínculo escritório ↔ cliente: só "ativo" mostra o cliente no portal. */
export const PARTNER_CLIENT_LINK_STATUSES = ["pendente", "ativo", "suspenso", "encerrado"] as const;
export type PartnerClientLinkStatus = (typeof PARTNER_CLIENT_LINK_STATUSES)[number];

export const PARTNER_CLIENT_LINK_STATUS_LABELS: Record<PartnerClientLinkStatus, string> = {
  pendente: "Aguardando aceite",
  ativo: "Ativo",
  suspenso: "Suspenso",
  encerrado: "Encerrado",
};

/** Categorias de dado que o vínculo autoriza (cada uma com quem autorizou e quando). */
export const PARTNER_LINK_CATEGORIES = ["cadastro", "licencas", "certificados", "fiscal", "financeiro", "folha"] as const;
export type PartnerLinkCategory = (typeof PARTNER_LINK_CATEGORIES)[number];

export const PARTNER_LINK_CATEGORY_LABELS: Record<PartnerLinkCategory, string> = {
  cadastro: "Cadastro",
  licencas: "Licenças",
  certificados: "Certificados",
  fiscal: "Fiscal (notas e XML)",
  financeiro: "Financeiro",
  folha: "Folha (DP)",
};

export function isPartnerLinkCategory(value: unknown): value is PartnerLinkCategory {
  return typeof value === "string" && (PARTNER_LINK_CATEGORIES as readonly string[]).includes(value);
}

/**
 * Categorias que só valem com a autorização do PRÓPRIO cliente (decisão D3, 01/12/2026): a Intercert não as concede, e
 * uma concessão registrada pela Intercert para elas não conta. Cadastro, licenças e certificados valem com a autorização
 * registrada pela Intercert.
 */
export const CLIENT_CONSENT_CATEGORIES: readonly PartnerLinkCategory[] = ["fiscal", "financeiro", "folha"];

export function requiresClientConsent(category: PartnerLinkCategory): boolean {
  return CLIENT_CONSENT_CATEGORIES.includes(category);
}

export const PARTNER_LINK_ORIGINS = ["indicacao", "cadastro_intercert", "pedido_escritorio", "importacao", "venda_portal"] as const;
export type PartnerLinkOrigin = (typeof PARTNER_LINK_ORIGINS)[number];

export const PARTNER_LINK_ORIGIN_LABELS: Record<PartnerLinkOrigin, string> = {
  indicacao: "Indicação",
  cadastro_intercert: "Cadastro pela Intercert",
  pedido_escritorio: "Pedido do escritório",
  importacao: "Importação",
  venda_portal: "Venda pelo portal",
};

/** Escritório contábil parceiro. */
export interface PartnerOffice extends BaseEntity {
  /** Nome de exibição (fantasia). */
  name: string;
  /** Razão social. */
  legalName?: string;
  /** CNPJ só com dígitos. */
  document: string;
  /** Só escritórios contábeis nesta fase (decisão D2). */
  kind: "contabil";
  status: PartnerOfficeStatus;
  statusReason?: string;
  statusChangedAt?: string;
  statusChangedBy?: string;
  /** Submódulos ligados (ativação comercial). O submódulo base `escritorio` vale sempre, gravado ou não. */
  submodules: string[];
  /** Vendedor responsável (usuário interno). */
  salesRepId?: string;
  /** O escritório como cliente da Intercert, quando for (cadastro único). */
  clientId?: string;
  email?: string;
  phone?: string;
  /** Licenças: dias antes do fim da vigência em que a licença conta como "a vencer" (padrão 30; D-L1). */
  licenseWindowDays?: number;
  /** DriveInter: espaço contratado, em GB (padrão DRIVE_DEFAULT_QUOTA_GB). */
  driveQuotaGb?: number;
  /** Assistente de IA: perguntas por mês (padrão ASSISTANT_MONTHLY_QUESTIONS). */
  assistantQuestions?: number;
  /** XMLInter: notas guardadas (padrão XML_NOTES_DEFAULT). */
  xmlNotes?: number;
  /** ConnectInter: números de WhatsApp que pode ligar (padrão CHAT_NUMBERS_DEFAULT). */
  chatNumbers?: number;
  /** Fornecedor em Contas a Pagar (credor dos títulos de comissão do escritório, D4); criado na primeira comissão elegível. */
  supplierId?: string;
  updatedBy?: string;
}

/** Pessoa do portal (identidade própria; nunca em `users`). Id `pu_<automático>`. */
export interface PartnerUser extends BaseEntity {
  name: string;
  /** Minúsculas. Único entre as pessoas do portal; nunca o de um usuário interno. */
  email: string;
  phone?: string;
  active: boolean;
  /** Corte de sessões: cookie com hora anterior é recusado (mesma regra de users.sessionsRevokedAt). */
  sessionsRevokedAt?: string;
  lastLoginAt?: string;
  /** Último escritório usado: a próxima entrada começa nele se o vínculo continuar ativo. */
  lastOfficeId?: string;
  /**
   * Senha provisória definida pela Intercert ainda pendente: o portal só mostra "Sua senha de acesso" e recusa as demais
   * ações até a pessoa criar a dela ou seguir com a provisória (src/domain/partners/password.ts).
   */
  mustChangePassword?: boolean;
  /** Última senha provisória definida pela Intercert: quando e por quem (a senha nunca é guardada no INTEROS). */
  passwordSetAt?: string;
  passwordSetBy?: string;
  /** Última vez que a própria pessoa criou ou trocou a senha no portal. */
  passwordChangedAt?: string;
}

/** Vínculo pessoa ↔ escritório. Id determinístico `<officeId>__<partnerUserId>` (um por par). */
export interface PartnerMembership extends BaseEntity {
  officeId: string;
  partnerUserId: string;
  role: PartnerRole;
  /** Liberado a esta pessoa além da função. Só vale enquanto é operador: mudar a função ou convidar de novo limpa. */
  extras?: PartnerExtra[];
  status: PartnerMembershipStatus;
  invitedAt: string;
  invitedBy: string;
  /** Quem convidou: a equipe Intercert ou o responsável do escritório. */
  invitedByKind: "interno" | "parceiro";
  activatedAt?: string;
  endedAt?: string;
  endedBy?: string;
  endReason?: string;
}

export interface PartnerLinkGrant {
  category: PartnerLinkCategory;
  /** Nome de quem autorizou (o cliente pelo Portal do Cliente, ou a equipe Intercert com evidência). */
  authorizedBy: string;
  authorizedByKind: "cliente" | "intercert";
  authorizedAt: string;
  evidenceFileId?: string;
}

/** Vínculo escritório ↔ cliente. Id determinístico `<officeId>__<clientId>` (um por par). */
export interface PartnerClientLink extends BaseEntity {
  officeId: string;
  clientId: string;
  status: PartnerClientLinkStatus;
  origin: PartnerLinkOrigin;
  grants: PartnerLinkGrant[];
  referralId?: string;
  startedAt: string;
  endedAt?: string;
  endedBy?: string;
  endReason?: string;
}

// ---------------------------------------------------------------------------
// Solicitações do escritório à Intercert (cadastro de cliente e correção de cadastro)
// ---------------------------------------------------------------------------

export const PARTNER_REQUEST_KINDS = ["cadastro", "correcao"] as const;
export type PartnerRequestKind = (typeof PARTNER_REQUEST_KINDS)[number];

export const PARTNER_REQUEST_KIND_LABELS: Record<PartnerRequestKind, string> = {
  cadastro: "Cadastro de cliente",
  correcao: "Correção de cadastro",
};

export const PARTNER_REQUEST_STATUSES = ["pendente", "aprovada", "recusada"] as const;
export type PartnerRequestStatus = (typeof PARTNER_REQUEST_STATUSES)[number];

export const PARTNER_REQUEST_STATUS_LABELS: Record<PartnerRequestStatus, string> = {
  pendente: "Aguardando a Intercert",
  aprovada: "Aprovada",
  recusada: "Recusada",
};

/** Cliente cadastrado pelo escritório: fica na carteira, fora do funil, até a Intercert aprovar (D-C2). */
export interface PartnerRegistrationData {
  tradeName: string;
  legalName?: string;
  /** CPF ou CNPJ, só dígitos (válido). */
  document: string;
  contactName: string;
  email?: string;
  phone?: string;
  city?: string;
  state?: string;
}

/** Campos que o escritório pode pedir para corrigir (nunca o documento). */
export const CORRECTABLE_FIELDS = ["tradeName", "legalName", "phone", "whatsapp", "email", "website", "address"] as const;
export type CorrectableField = (typeof CORRECTABLE_FIELDS)[number];

export const CORRECTABLE_FIELD_LABELS: Record<CorrectableField, string> = {
  tradeName: "Nome fantasia",
  legalName: "Razão social",
  phone: "Telefone",
  whatsapp: "WhatsApp",
  email: "E-mail",
  website: "Site",
  address: "Endereço",
};

export interface PartnerAddress {
  street?: string;
  number?: string;
  complement?: string;
  district?: string;
  city?: string;
  state?: string;
  zip?: string;
}

/** Correção pedida: só os campos que mudam (D-C1: a Intercert aprova antes de gravar). */
export interface PartnerCorrectionData {
  tradeName?: string;
  legalName?: string;
  phone?: string;
  whatsapp?: string;
  email?: string;
  website?: string;
  address?: PartnerAddress;
}

export interface PartnerRequest extends BaseEntity {
  officeId: string;
  kind: PartnerRequestKind;
  status: PartnerRequestStatus;
  /** Pessoa do portal que pediu. */
  requestedBy: string;
  requestedByName: string;
  registration?: PartnerRegistrationData;
  /** Correção: o cliente (com o nome no momento do pedido) e só os campos que mudam. */
  clientId?: string;
  clientName?: string;
  correction?: PartnerCorrectionData;
  /** Observação de quem pediu. */
  note?: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  /** Motivo da decisão (obrigatório na recusa; é o que o escritório lê). */
  decisionNote?: string;
  /** Recusado porque o cliente já está em atendimento pela Intercert (o escritório não sabe de quem). */
  duplicate?: boolean;
  /** Cadastro aprovado: o lead criado no funil. */
  leadId?: string;
}

/** Id do vínculo pessoa ↔ escritório. */
export function membershipId(officeId: string, partnerUserId: string): string {
  return `${officeId}__${partnerUserId}`;
}

/** Id do vínculo escritório ↔ cliente. */
export function clientLinkId(officeId: string, clientId: string): string {
  return `${officeId}__${clientId}`;
}

/** Prefixo dos ids das pessoas do portal (nunca colide com os ids de `users`). */
export const PARTNER_USER_ID_PREFIX = "pu_";

export function isPartnerUserId(uid: string): boolean {
  return uid.startsWith(PARTNER_USER_ID_PREFIX) && uid.length > PARTNER_USER_ID_PREFIX.length;
}

// ---------------------------------------------------------------------------
// Avisos do portal (D-A5; docs/portal-contador/03-especificacao.md, seção 7.5)
// ---------------------------------------------------------------------------

export const PARTNER_NOTICE_KINDS = [
  "licenca_a_vencer",
  "pedido_aprovado",
  "pedido_recusado",
  "comissao_liberada",
  "comissao_paga",
  "comissao_estornada",
  "certificado_emitido",
  "certificado_cancelado",
  "certificado_a_vencer",
  "tarefas_do_dia",
  "app_documento",
  "app_solicitacao",
  "financeiro_do_dia",
  "pix_alterado",
  "assistente_limite",
  "conversa_esperando",
  "envio_parado",
  "whatsapp_caiu",
] as const;
export type PartnerNoticeKind = (typeof PARTNER_NOTICE_KINDS)[number];

/** Aviso do portal para uma pessoa do escritório. Id determinístico por evento e pessoa (`noticeId`). */
export interface PartnerNotice extends BaseEntity {
  officeId: string;
  partnerUserId: string;
  kind: PartnerNoticeKind;
  title: string;
  body?: string;
  /** Tela do portal que trata o assunto. */
  href: string;
  entityType?: string;
  entityId?: string;
  /** Chave do evento de origem (um aviso por evento e pessoa). */
  eventKey: string;
  readAt?: string;
}
