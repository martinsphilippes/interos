/**
 * Modelo de dados do INTEROS. Fonte da verdade para todas as coleções do Firestore.
 *
 * Convenções:
 * - Toda entidade persistida estende `BaseEntity` (organizationId, createdAt, updatedAt em ISO 8601).
 * - IDs referenciam documentos de outras coleções pelo nome do campo (`clientId` -> clients/{id}).
 * - Datas são strings ISO. Valores monetários são números em reais.
 * - Nomes de coleção estão em `COLLECTIONS`; nunca use strings soltas.
 */
import type { StockMovementType, StockOrigin, StockProductLink, StockSerialStatus } from "./stock";
import type { PurchaseLine, PurchaseStatus } from "./purchases";
import type {
  ClientStatus,
  DepartmentKey,
  EventType,
  HealthLevel,
  JourneyStage,
  NotificationKind,
  Priority,
  ProductCategory,
  RoleKey,
  SlaState,
  TaskStatus,
  WorkflowStepStatus,
} from "./constants";
import type { EffectivePermissions, ModuleKey, PermissionKey, ScopeKind, ScreenKey } from "./permissions";

export const COLLECTIONS = {
  organizations: "organizations",
  users: "users",
  departments: "departments",
  clients: "clients",
  contacts: "contacts",
  clientProducts: "client_products",
  leads: "leads",
  leadSources: "lead_sources",
  campaigns: "campaigns",
  prospectLists: "prospect_lists",
  prospects: "prospects",
  opportunities: "opportunities",
  products: "products",
  proposals: "proposals",
  contracts: "contracts",
  billing: "billing",
  implementationProjects: "implementation_projects",
  implementationTemplates: "implementation_templates",
  implementationTasks: "implementation_tasks",
  trainings: "trainings",
  csAccounts: "cs_accounts",
  healthScores: "health_scores",
  successPlans: "success_plans",
  renewals: "renewals",
  churnRecords: "churn_records",
  supportTickets: "support_tickets",
  ticketInteractions: "ticket_interactions",
  csatResponses: "csat_responses",
  knowledgeArticles: "knowledge_articles",
  tasks: "tasks",
  comments: "comments",
  documents: "documents",
  events: "events",
  timelineEvents: "timeline_events",
  notifications: "notifications",
  slaRules: "sla_rules",
  slaInstances: "sla_instances",
  kpis: "kpis",
  kpiSnapshots: "kpi_snapshots",
  goals: "goals",
  performanceResults: "performance_results",
  bonusRules: "bonus_rules",
  bonusResults: "bonus_results",
  bonusBlocks: "bonus_blocks",
  commissionRules: "commission_rules",
  /** Versões completas de cada regra de comissão (histórico e não retroatividade). */
  commissionRuleVersions: "commission_rule_versions",
  commissions: "commissions",
  /** Planos comerciais (ex.: Star) vendidos sobre um produto; escolhidos em cada item da proposta. */
  commercialPlans: "commercial_plans",
  /** Fechamento mensal da remuneração variável (comissões + bônus + prêmios) por colaborador. */
  variablePayClosings: "variable_pay_closings",
  gamificationPoints: "gamification_points",
  gamificationCampaigns: "gamification_campaigns",
  achievements: "achievements",
  workflowTemplates: "workflow_templates",
  workflowInstances: "workflow_instances",
  workflowSteps: "workflow_steps",
  automationRules: "automation_rules",
  automationRuns: "automation_runs",
  visits: "visits",
  communications: "communications",
  settings: "settings",
  /** Definições do construtor visual de processos (grafo de blocos). Ver `src/domain/workflow-graph.ts`. */
  processDefinitions: "process_definitions",
  /** Execuções das definições de processo (uma por gatilho disparado). */
  processRuns: "process_runs",
  /** Contadores transacionais de numeração (VEN, CT, PR…): um documento por prefixo e ano. Ver `nextNumber` em db.ts. */
  counters: "counters",
  /** Contas a pagar (títulos): comissões elegíveis, bônus e lançamentos manuais do Financeiro. */
  payables: "payables",
  /** Eventos de pagamento recebidos do provedor de cobrança (id `<provedor>_<eventId>`): deduplicação da baixa automática. */
  paymentEvents: "payment_events",
  /** Aditivos do MESMO contrato (id `cta_<contractId>_<n>`): itens, condições, renovação e reajuste com antes/depois. */
  contractAmendments: "contract_amendments",
  /** Fornecedores (credores de Contas a Pagar) — NÃO é cadastro de clientes. */
  suppliers: "suppliers",
  /**
   * Ajustes de acesso (A6): `role_<papel>` = ajustes do perfil; `user_<uid>` = exceções individuais. Somente
   * servidor (regra `if false`); ausência de documento = regra padrão do catálogo.
   */
  permissionProfiles: "permission_profiles",
  /**
   * Links do Portal do Cliente (D31): id = sha256(token) em hex — o token (32 bytes base64url) só existe na criação e
   * nunca é gravado. Somente servidor (regra `if false`).
   */
  portalLinks: "portal_links",
  /**
   * Cadastros financeiros (etapa CP/CR 1): contas financeiras (onde o dinheiro entra e sai), centros de custo e
   * categorias de receita/despesa com subcategoria. Somente servidor (regra `if false`).
   */
  financialAccounts: "financial_accounts",
  costCenters: "cost_centers",
  financeCategories: "finance_categories",
  /**
   * Central de Atendimento (Comunicação): uma conversa por canal + contato enquanto aberta. As mensagens continuam em
   * `communications` (com `conversationId`); a conversa guarda fila, responsável, status, janela de 24 h e SLA.
   */
  conversations: "conversations",
  /** Filas de atendimento da Central (mensagens hoje; ligações na fase de telefonia). */
  serviceQueues: "service_queues",
  /** Registros técnicos dos canais: cada aviso recebido do provedor e o que o INTEROS fez com ele (30 dias). */
  channelEvents: "channel_events",
  /** Modelos de mensagem do WhatsApp (aprovados pela Meta): id `tpl_<nome>_<idioma>`, sincronizados da Meta. */
  messageTemplates: "message_templates",
  /** Respostas rápidas da Central («/atalho» no campo de resposta). */
  quickReplies: "quick_replies",
  supervisionLogs: "supervision_logs",
  recordingAccessLogs: "recording_access_logs",
  /** Envios agendados de relatórios (Central de Relatórios). */
  reportSchedules: "report_schedules",
  /** Canais conectados pela tela (Meta: Instagram/Messenger; Telegram), com o token cifrado. */
  channelConnections: "channel_connections",
  /** Visitantes do chat do site (sessão anônima, limite de uso). */
  chatVisitors: "chat_visitors",
  /** Modelos de contrato (gerado pelo INTEROS ou Word usado na Clicksign). */
  contractTemplates: "contract_templates",
  /** Arquivos Word dos modelos, um por versão (imutáveis: o contrato aponta para a versão usada). */
  contractTemplateFiles: "contract_template_files",
  /** Caixa de entrada: documentos criados direto na Clicksign, à espera de destino (cliente/contrato). */
  signatureInbox: "signature_inbox",
  /** PDF assinado devolvido pela Clicksign, guardado no INTEROS (os links da Clicksign expiram). */
  signedFiles: "signed_files",
  /** Índices de reajuste (IPCA, IGP-M…): cadastro + variação mensal de cada mês (buscada no Banco Central/IPEA). */
  readjustmentIndices: "readjustment_indices",
  /** Notas fiscais (NFS-e/NF-e) registradas para as cobranças: número, chave, envio e cancelamento. */
  invoices: "invoices",
  /** PDF e XML das notas fiscais, guardados no INTEROS (base64). */
  invoiceFiles: "invoice_files",
  /** Itens de estoque (equipamentos): saldo em mãos, reservado, custo médio, origem e mínimo. */
  stockItems: "stock_items",
  /** Movimentações de estoque (entrada, reserva, liberação, saída, devolução, ajuste) — o histórico auditável. */
  stockMovements: "stock_movements",
  /** Números de série dos itens controlados por série: onde cada unidade está (estoque, cliente, baixada). */
  stockSerials: "stock_serials",
  /** Reservas de estoque por contrato (uma por item e contrato): pedida, separada, entregue e devolvida. */
  stockReservations: "stock_reservations",
  /** Pedidos de compra (itens de estoque, fornecedor, aprovação e o recebido de cada linha). */
  purchaseOrders: "purchase_orders",
  /** Recebimentos dos pedidos de compra (cada um dá entrada no estoque e gera o título em Contas a Pagar). */
  purchaseReceipts: "purchase_receipts",
  /**
   * Arquivos guardados em partes (comprovantes do consentimento LGPD do lead, por enquanto): nome, tipo, tamanho,
   * SHA-256, quem enviou e a situação. O conteúdo fica em `stored_file_chunks` (partes de 2 MB, base64).
   */
  storedFiles: "stored_files",
  /** Partes dos arquivos de `stored_files`: id `<arquivo>__<nº da parte>`. Apagadas quando o arquivo é removido. */
  storedFileChunks: "stored_file_chunks",
  /** Vínculo cliente ↔ empresa no ERP Intercert (id ERP, CNPJ, ambiente). Um ativo por cliente e por empresa. */
  erpLinks: "erp_links",
  /** Versões importadas do catálogo técnico de módulos do ERP (e a diferença para a anterior). */
  erpCatalogs: "erp_catalogs",
  /** Licença contratada pelo INTEROS para cada empresa vinculada (itens, versão emitida e a confirmada pelo ERP). */
  erpLicenses: "erp_licenses",
  /** Alterações enviadas ao ERP (licença, provisionamento, vínculo): pedido, antes/depois, tentativas e resposta. */
  erpChangeRequests: "erp_change_requests",
  /** Eventos recebidos do ERP pelo webhook (id = ambiente + hash do eventId): registro único, situação e resultado. */
  erpEvents: "erp_events",
  /** Ficha comercial de cada unidade comercial do catálogo do ERP (id = código da unidade) com as versões de preço. */
  productModules: "product_modules",
  /** Pacotes comerciais por segmento, com as versões (módulos incluídos, mensalidade e implantação por vigência). */
  productPackages: "product_packages",
  /** Portal do Contador: escritórios contábeis parceiros (situação, submódulos ligados, vendedor responsável). */
  partnerOffices: "partner_offices",
  /** Portal do Contador: pessoas do portal (identidade própria, fora de `users`; id `pu_…`). */
  partnerUsers: "partner_users",
  /** Portal do Contador: vínculo pessoa ↔ escritório (função fixa e situação; id `<escritório>__<pessoa>`). */
  partnerMemberships: "partner_memberships",
  /** Portal do Contador: vínculo escritório ↔ cliente (categorias autorizadas e histórico; id `<escritório>__<cliente>`). */
  partnerClientLinks: "partner_client_links",
  /** Portal do Contador: cadastros de cliente e pedidos de correção do escritório, decididos pela Intercert. */
  partnerRequests: "partner_requests",
  /** Portal do Contador: avisos para cada pessoa do escritório (D-A5), com o evento de origem e a leitura. */
  partnerNotices: "partner_notices",
  /** Portal do Contador: clientes próprios do escritório (base de trabalho dele; a Intercert não a usa nem a vê). */
  partnerOfficeClients: "partner_office_clients",
  /** Portal do Contador, TaskInter: rotinas do escritório (o que se repete e os modelos de processo). */
  partnerRoutines: "partner_routines",
  /** Portal do Contador, TaskInter: tarefas do escritório (id `<rotina>__<documento>__<competência>`; avulsa: aleatório). */
  partnerTasks: "partner_tasks",
  /** Portal do Contador: relatórios por e-mail de cada pessoa (id `<escritório>__<pessoa>__<relatório>`), com os últimos envios. */
  partnerReportSubscriptions: "partner_report_subscriptions",
  /** Portal do Contador, DriveInter: arquivos do escritório (nome, lugar, situação e histórico). */
  partnerFiles: "partner_files",
  /** Portal do Contador, DriveInter: conteúdo em partes dos arquivos guardados no banco (id `<arquivo>__<parte>`). */
  partnerFileParts: "partner_file_parts",
  /** Portal do Contador, DriveInter: pastas próprias e espaço usado por escritório (id = escritório). */
  partnerDrives: "partner_drives",
  /** Portal do Contador, DriveInter: links para alguém de fora baixar arquivos (id = sha256 do token). */
  partnerShares: "partner_shares",
  /** Portal do Contador, AppInter: o app de cada escritório para os clientes dele (id = endereço do app). */
  partnerApps: "partner_apps",
  /** Portal do Contador, AppInter: logo do app (id = endereço); fora de `partner_apps`, que é lida a cada acesso. */
  partnerAppLogos: "partner_app_logos",
  /** Portal do Contador, AppInter: pessoas dos clientes do escritório com acesso ao app (id `ap_…`). */
  partnerAppPeople: "partner_app_people",
  /** Portal do Contador, AppInter: documentos pedidos aos clientes (id `<regra>__<documento>__<competência>`; avulso: aleatório). */
  partnerAppAsks: "partner_app_asks",
  /** Portal do Contador, AppInter: pedidos de documento que se repetem. */
  partnerAppAskRules: "partner_app_ask_rules",
  /** Portal do Contador, AppInter: solicitações dos clientes ao escritório, com a conversa. */
  partnerAppTickets: "partner_app_tickets",
  /** Portal do Contador, Financeiro do escritório: ajustes, chave Pix e saldo de abertura (id = escritório). Trava das mudanças. */
  partnerFinanceSettings: "partner_finance_settings",
  /** Portal do Contador, Financeiro do escritório: o que se repete e o honorário de cada cliente (id `hon__<cliente>`). */
  partnerFinanceRules: "partner_finance_rules",
  /** Portal do Contador, Financeiro do escritório: contas a receber e a pagar (id `<repetição>__<mês ou dia>`; avulsa: aleatório). */
  partnerFinanceEntries: "partner_finance_entries",
  /** Portal do Contador, Financeiro do escritório: links de pagamento mandados aos clientes (id = sha256 do token). */
  partnerFinanceLinks: "partner_finance_links",
  /** Portal do Contador, Assistente de IA: conversas (de quem perguntou, até compartilhar com o escritório). */
  partnerAiChats: "partner_ai_chats",
  /** Portal do Contador, Assistente de IA: perguntas e respostas (id `<escritório>__<código do navegador>`). */
  partnerAiTurns: "partner_ai_turns",
  /** Portal do Contador, Assistente de IA: uso e custo do mês (id `<escritório>__<AAAA-MM>`), sem conteúdo. Trava do limite. */
  partnerAiUsage: "partner_ai_usage",
  /** Portal do Contador, XMLInter: notas dos clientes do escritório (id `<escritório>__<chave>`). */
  partnerXmls: "partner_xmls",
  /** Portal do Contador, XMLInter: XML de cada nota e evento, comprimido (id = o da nota, ou `<nota>~<evento>-<ordem>`). */
  partnerXmlFiles: "partner_xml_files",
  /** Portal do Contador, XMLInter: o mês de cada cliente, já somado (id `<cliente>__<AAAA-MM>`). */
  partnerXmlMonths: "partner_xml_months",
  /** Portal do Contador, XMLInter: números de cada série e os que faltam (id `<escritório>__<emitente>__<modelo>__<série>`). */
  partnerXmlSeries: "partner_xml_series",
  /** Portal do Contador, XMLInter: importações e exportações (id `<escritório>__<código>`). */
  partnerXmlMoves: "partner_xml_moves",
  /** Portal do Contador, XMLInter: quanto cada escritório guarda (id = escritório). Trava das mudanças. */
  partnerXmlBoxes: "partner_xml_boxes",
  /** Portal do Contador, ConnectInter: números de WhatsApp dos escritórios (id = o do número na Meta). */
  partnerChatChannels: "partner_chat_channels",
  /** Portal do Contador, ConnectInter: contatos e conversas, uma por contato em cada número. */
  partnerChats: "partner_chats",
  /** Portal do Contador, ConnectInter: mensagens, recados internos e registros das conversas. */
  partnerChatMessages: "partner_chat_messages",
  /** Portal do Contador, ConnectInter: respostas prontas, horário e automáticas (id = escritório). */
  partnerChatSettings: "partner_chat_settings",
  /** Portal do Contador, ConnectInter: modelos de mensagem da conta do escritório na Meta (id `<conta>__<id na Meta>`). */
  partnerChatTemplates: "partner_chat_templates",
  /** Portal do Contador, ConnectInter: envios em lote. */
  partnerChatBatches: "partner_chat_batches",
  /** Portal do Contador, ConnectInter: as mensagens de cada envio em lote. */
  partnerChatBatchItems: "partner_chat_batch_items",
  /** Portal do Contador, ConnectInter: o mês de cada número (id `<número>__<AAAA-MM>`), sem conteúdo. */
  partnerChatUsage: "partner_chat_usage",
  /** Portal do Contador, ConnectInter: avisos da Meta ainda não tratados (id = sha256 do conteúdo). */
  partnerChatInbox: "partner_chat_inbox",
  /** Certificados digitais (D1): pedidos vendidos em venda simples e a fila da certificação (emissão e validade). */
  certificateOrders: "certificate_orders",
  /** Integração bancária (docs/integracao-bradesco.md): certificado cifrado e chave Pix, um documento por banco e ambiente. */
  bankIntegrations: "bank_integrations",
} as const;
export type CollectionName = (typeof COLLECTIONS)[keyof typeof COLLECTIONS];

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

export interface BaseEntity {
  id: string;
  organizationId: string;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
}

/** Referência resumida a um usuário para exibição sem consulta extra. */
export interface UserRef {
  id: string;
  name: string;
}

export interface Address {
  street?: string;
  number?: string;
  complement?: string;
  district?: string;
  city?: string;
  state?: string;
  zip?: string;
  lat?: number;
  lng?: number;
}

export interface ChecklistItem {
  id: string;
  label: string;
  done: boolean;
  required?: boolean;
  doneAt?: string;
  doneBy?: string;
}

// ---------------------------------------------------------------------------
// Organização, usuários, departamentos
// ---------------------------------------------------------------------------

export interface Organization extends BaseEntity {
  name: string;
  slug: string;
  timezone: string;
  logoUrl?: string;
  /**
   * Módulos ativos na empresa (A8). Ausente = todos. `inicio` e `admin` nunca são desativados. Módulo inativo nega
   * todo o módulo a todos (admin incluído), sem apagar dados.
   */
  activeModules?: ModuleKey[];
  /**
   * Módulos DESATIVADOS na empresa; ausente/vazio = todos ativos. Tem prioridade sobre `activeModules` (com ele, um
   * módulo novo do catálogo nasce ligado). `saveActiveModules` grava os dois campos.
   */
  inactiveModules?: ModuleKey[];
}

/**
 * Ajustes de acesso (A6), coleção `permission_profiles`. `grants` permite (true) ou nega (false) uma chave do
 * catálogo; chave ausente = valor do nível mais geral (perfil → regra padrão). `scopes` fixa o escopo de dados de
 * uma tela, sempre dentro dos escopos permitidos da tela.
 */
export interface PermissionProfile extends BaseEntity {
  /** "role" = perfil (papel), id `role_<papel>`; "user" = exceções de um usuário, id `user_<uid>`. */
  kind: "role" | "user";
  role?: RoleKey;
  userId?: string;
  grants: Partial<Record<PermissionKey, boolean>>;
  scopes: Partial<Record<ScreenKey, ScopeKind>>;
  /** Só nas exceções (`user_<uid>`): liberar só o que foi marcado como Permitir (modo restrito). */
  restricted?: boolean;
  /** Motivo (obrigatório nas exceções individuais). */
  reason?: string;
  updatedBy?: UserRef;
}

export interface User extends BaseEntity {
  /** O id é o `interos_uid` do login no Supabase Auth (auth.users.raw_app_meta_data). */
  name: string;
  email: string;
  role: RoleKey;
  departmentId: DepartmentKey;
  /** Gestor direto; usado no dashboard do gestor e no RBAC hierárquico. */
  managerId?: string;
  jobTitle?: string;
  phone?: string;
  avatarUrl?: string;
  active: boolean;
  /** Salário base mensal (R$), usado na projeção de bônus. Visível só para o próprio usuário, gestor e admin. */
  baseSalary?: number;
  /** Metas padrão do colaborador (usadas no Meu Desempenho até haver `goals`). */
  monthlyGoals?: Record<string, number>;
  /** Presença informada pelo próprio usuário na top bar (telas operacionais). */
  presence?: UserPresence;
  presenceUpdatedAt?: string;
  /** Motivo da pausa (setting central_pausas), quando presence = "pausa". */
  pauseReasonKey?: string;
  /** Cookies de sessão emitidos antes deste instante são recusados (gravado por authAdmin ao encerrar sessões). */
  sessionsRevokedAt?: string;
  /** Como a pessoa atende na Central (ficha do usuário › Atendimento na Central). Ausente = padrão. */
  central?: UserCentralSettings;
}

/** Atendimento na Central por usuário. As filas ficam em service_queues.memberIds (fonte única). */
export interface UserCentralSettings {
  /** false = não recebe conversas pela distribuição automática (continua podendo assumir e responder). */
  attends: boolean;
  /** Limite próprio de conversas simultâneas; ausente = o da fila. */
  maxConcurrent?: number;
  /** Canais que atende; ausente = todos os da fila. */
  channels?: ConversationChannel[];
  /** Assinatura acrescentada às respostas por e-mail. */
  emailSignature?: string;
  /** Ramal (telefonia): quem tem ramal recebe as ligações das filas em que está. */
  extension?: string;
}

export const USER_PRESENCES = ["online", "ausente", "ocupado", "pausa"] as const;
export type UserPresence = (typeof USER_PRESENCES)[number];
export const USER_PRESENCE_LABELS: Record<UserPresence, string> = { online: "Online", ausente: "Ausente", ocupado: "Ocupado", pausa: "Em pausa" };

export interface Department extends BaseEntity {
  key: DepartmentKey;
  name: string;
  managerId?: string;
  color?: string;
  order: number;
  description?: string;
}

// ---------------------------------------------------------------------------
// Cliente 360º
// ---------------------------------------------------------------------------

export interface Client extends BaseEntity {
  legalName: string;
  tradeName: string;
  document?: string; // CNPJ ou CPF
  segment?: string;
  status: ClientStatus;
  origin?: string; // chave de lead_sources
  campaignId?: string;
  leadId?: string;
  phone?: string;
  whatsapp?: string;
  /** Outro número com WhatsApp. O boleto só vai para ele quando alguém escolhe, ou se for o único. */
  whatsapp2?: string;
  email?: string;
  website?: string;
  address: Address;
  /** Vendedor responsável. */
  ownerSalesId?: string;
  /** Responsável de CS. */
  ownerCsId?: string;
  /** Responsável de implantação. */
  ownerImplementationId?: string;
  mrr: number;
  healthScore?: number;
  healthLevel?: HealthLevel;
  tags: string[];
  notes?: string;
  activatedAt?: string;
  /** Data da última interação registrada na timeline. */
  lastInteractionAt?: string;
  nextInteractionAt?: string;
  /** Instância de workflow atual (jornada principal). */
  workflowInstanceId?: string;
  currentStage?: JourneyStage;
  /** Opt-out de comunicação por canal (respeitado por `sendOrRecord`: nada é enviado e o registro fica "não enviada"). */
  communicationOptOut?: { whatsapp?: boolean; email?: boolean };
}

export interface Contact extends BaseEntity {
  clientId: string;
  name: string;
  role?: string;
  phone?: string;
  whatsapp?: string;
  email?: string;
  /** CPF (só dígitos): entra no contrato como "CPF do representante" quando o contato assina pelo cliente. */
  document?: string;
  isPrimary: boolean;
  isDecisionMaker?: boolean;
}

export interface ClientProduct extends BaseEntity {
  clientId: string;
  productId: string;
  productName: string;
  plan?: string;
  quantity: number;
  setupValue: number;
  monthlyValue: number;
  hardwareValue: number;
  status: "ativo" | "em_implantacao" | "suspenso" | "cancelado";
  contractId?: string;
  startedAt?: string;
  cancelledAt?: string;
  /** Motivo do cancelamento pelo aditivo (item removido do contrato). */
  cancelReason?: string;
}

// ---------------------------------------------------------------------------
// Catálogo de produtos
// ---------------------------------------------------------------------------

export interface Product extends BaseEntity {
  /**
   * Código do produto (único, sem espaços, em maiúsculas; ex.: ERP-WEB). Chave estável fora do sistema: a planilha de
   * cadastro liga equipamentos e pacotes ao produto por ele. Opcional nos produtos criados antes do campo existir.
   */
  code?: string;
  name: string;
  category: ProductCategory;
  description?: string;
  setupPrice: number;
  monthlyPrice: number;
  hardwarePrice: number;
  billingType: "recorrente" | "unico" | "ambos";
  /** Regras de comissão padrão (sobrescritas por commission_rules). */
  commission: {
    setupPct: number;
    recurringPct: number;
    hardwarePct: number;
    /** Parcela em que a comissão de recorrência é liberada (ex.: 3). */
    recurringReleaseInstallment: number;
  };
  implementationTemplateId?: string;
  /** Prazo padrão de implantação em dias úteis. */
  implementationDays?: number;
  /** Perfil fiscal (Financeiro › Faturamento › Configuração fiscal): códigos usados para emitir a nota. */
  fiscal?: ProductFiscalProfile;
  /** Certificado digital (categoria "certificado"): validade, mídia e titular (D1). */
  certificate?: import("./certificates").ProductCertificateProfile;
  /** Venda pelo Portal do Contador: ligada e desconto máximo do escritório (D9, segunda rodada). */
  partnerSale?: import("./certificates").ProductPartnerSale;
  active: boolean;
  order: number;
}

/** Natureza do que o produto entrega: decide que códigos da nota fazem sentido (serviço x mercadoria). */
export type ProductFiscalNature = "software" | "equipamento" | "servico";

export interface ProductFiscalProfile {
  nature: ProductFiscalNature;
  /** Código do serviço na lista da LC 116 / município (NFS-e), ex.: "1.05". */
  serviceCode?: string;
  /** Alíquota de ISS (%), quando diferente do padrão. */
  issRate?: number;
  /** NCM da mercadoria (NF-e), 8 dígitos. */
  ncm?: string;
  /** CFOP da venda (NF-e), ex.: "5102". */
  cfop?: string;
  /** Texto que vai na descrição do item da nota (se vazio, o nome do produto). */
  invoiceDescription?: string;
  updatedAt?: string;
  updatedBy?: string;
}

// ---------------------------------------------------------------------------
// Marketing e prospecção (Onda 2)
// ---------------------------------------------------------------------------

export type LeadTemperature = "quente" | "morno" | "frio";
export type LeadStatus = "novo" | "em_contato" | "qualificado" | "desqualificado" | "convertido";

export interface LeadSource extends BaseEntity {
  key: string;
  name: string;
  channel:
    | "instagram"
    | "tiktok"
    | "site"
    | "whatsapp"
    | "telegram"
    | "anuncio"
    | "google_ads"
    | "indicacao"
    | "parceiro"
    | "contador"
    | "evento"
    | "lista"
    | "manual";
  active: boolean;
}

export interface Campaign extends BaseEntity {
  name: string;
  channel: string;
  startDate: string;
  endDate?: string;
  budget: number;
  spent: number;
  status: "planejada" | "ativa" | "pausada" | "encerrada";
  ownerId?: string;
}

export interface Lead extends BaseEntity {
  name: string;
  company?: string;
  phone?: string;
  email?: string;
  city?: string;
  state?: string;
  origin: string;
  campaignId?: string;
  interest?: string;
  productInterestIds: string[];
  ownerId?: string;
  score: number;
  temperature: LeadTemperature;
  status: LeadStatus;
  consent: boolean;
  consentAt?: string;
  disqualificationReason?: string;
  duplicateOfId?: string;
  clientId?: string;
  opportunityId?: string;
  lastContactAt?: string;
  nextActionAt?: string;
  nextAction?: string;
  qualifiedAt?: string;
  notes?: string;
  /** Indicação de escritório parceiro (cadastro aprovado no Portal do Contador): a venda que nasce deste lead é do escritório (D4). */
  partnerReferral?: { officeId: string; requestId: string };
}

export interface ProspectList extends BaseEntity {
  name: string;
  description?: string;
  segment?: string;
  ownerId?: string;
  campaignId?: string;
  status: "ativa" | "pausada" | "encerrada";
  totals: { contacts: number; attempts: number; responses: number; opportunities: number };
  /** Objetivo da ação (ex.: "Gerar reuniões qualificadas para apresentação de soluções"). */
  objective?: string;
  /** Período da ação (AAAA-MM-DD). */
  startDate?: string;
  endDate?: string;
  /** A lista respeita opt-out: contatos que pediram para não ser abordados ficam de fora. */
  optOut?: boolean;
}

export interface Prospect extends BaseEntity {
  listId: string;
  name: string;
  company?: string;
  phone?: string;
  email?: string;
  city?: string;
  ownerId?: string;
  status: "novo" | "tentativa" | "contatado" | "respondeu" | "convertido" | "descartado";
  attempts: number;
  lastAttemptAt?: string;
  nextActionAt?: string;
  result?: string;
  leadId?: string;
  opportunityId?: string;
}

// ---------------------------------------------------------------------------
// Vendas (Onda 2)
// ---------------------------------------------------------------------------

export type OpportunityStage = "qualificacao" | "diagnostico" | "proposta" | "negociacao" | "fechamento" | "ganho" | "perdido";

export interface OpportunityProduct {
  productId: string;
  productName: string;
  quantity: number;
  setupValue: number;
  monthlyValue: number;
  hardwareValue: number;
  /** Plano comercial escolhido (commercial_plans). */
  planId?: string;
  planName?: string;
}

export interface Opportunity extends BaseEntity {
  clientId: string;
  leadId?: string;
  title: string;
  stage: OpportunityStage;
  stageChangedAt: string;
  ownerId: string;
  temperature: LeadTemperature;
  probability: number;
  products: OpportunityProduct[];
  setupTotal: number;
  monthlyTotal: number;
  hardwareTotal: number;
  diagnosis?: string;
  need?: string;
  objections?: string;
  nextAction?: string;
  nextActionAt?: string;
  lastActivityAt: string;
  billingData?: { legalName?: string; document?: string; email?: string; address?: Address; paymentCondition?: string };
  /** Quem originou (ex.: suporte que identificou upsell). */
  originDepartment?: DepartmentKey;
  originUserId?: string;
  kind: "nova_venda" | "upsell" | "cross_sell" | "renovacao";
  wonAt?: string;
  lostAt?: string;
  lossReason?: string;
  lossCompetitor?: string;
  lossNotes?: string;
  proposalId?: string;
  contractId?: string;
  /** Número da venda "VEN-AAAA-NNNN", gravado quando a oportunidade é ganha (contador transacional). */
  saleNumber?: string;
  /** Condições estruturadas do fechamento (vendas antigas não têm; o contrato usa os padrões). */
  closing?: OpportunityClosing;
}

export const SALE_PAYMENT_METHODS = ["boleto", "pix", "cartao", "transferencia", "dinheiro"] as const;
export type SalePaymentMethod = (typeof SALE_PAYMENT_METHODS)[number];

/** Condições comerciais combinadas no fechamento da venda (bloco "Condições do fechamento" do WonDialog). */
export interface OpportunityClosing {
  paymentMethod: SalePaymentMethod;
  /** Dia de vencimento da mensalidade (1–28). */
  billingDay: number;
  /** 1º vencimento combinado (ISO); sem valor, o Financeiro usa o próximo dia de vencimento. */
  firstDueDate?: string;
  termMonths: number;
  recurrence: "mensal" | "anual" | "unico";
  /** Em quantas cobranças a adesão é dividida (1 = à vista). */
  setupInstallments: number;
  /** Contato responsável do cliente (vira o signatário principal do contrato). */
  contactId?: string;
  contactName?: string;
  implementationRequired: boolean;
  implementationNotes?: string;
  commercialNotes?: string;
  /** Proposta aceita usada como base dos itens (quando houver). */
  proposalId?: string;
  closedAt: string;
  closedBy: string;
  // Renovação (D26) — opcionais: vendas antigas não têm.
  autoRenew?: boolean;
  renewalTermMonths?: number;
  readjustment?: ContractReadjustment;
  noticeDays?: number;
}

/**
 * Reajuste anual do contrato (na data-base = aniversário da assinatura do contrato): nenhum, percentual fixo ou índice do cadastro
 * «Índices de reajuste» (acumulado de 12 meses buscado no Banco Central/IPEA).
 */
export interface ContractReadjustment {
  type: "nenhum" | "percentual" | "indice";
  percent?: number;
  /** Id do índice no cadastro (`readjustment_indices`): "ipca", "igpm", "inpc", "igpdi", "icti" ou um cadastrado. */
  index?: string;
  /** Nome do índice quando foi escolhido (documento, portal e «de → para» mostram o nome, não o id). */
  indexName?: string;
  /** Renovação aplicada antes de o índice do período sair: o reajuste entra sozinho quando o índice for publicado. */
  pending?: boolean;
}

/** Cálculo do reajuste de uma data-base (percentual fixo ou acumulado de 12 meses do índice). */
export interface ReadjustmentQuote {
  type: "percentual" | "indice";
  /** Percentual aplicado (0 quando o índice ficou negativo e a regra do índice é manter o valor). */
  percent: number;
  /** Acumulado bruto do índice no período (ou o percentual fixo). */
  rawPercent: number;
  indexId?: string;
  indexName?: string;
  /** Período do acumulado (AAAA-MM). */
  from?: string;
  to?: string;
  /** Índice negativo com a regra «manter o valor». */
  held?: boolean;
  /** Percentual informado à mão pelo Financeiro (no lugar do calculado). */
  manual?: boolean;
}

/** Reajuste aplicado por um aditivo (renovação ou reajuste anual) e a data-base que ele cobre. */
export interface AmendmentReadjust extends ReadjustmentQuote {
  /** Data-base coberta (AAAA-MM-DD). */
  anniversary: string;
  /** Renovação na data-base com «Sem reajuste» escolhido: a data-base fica decidida como dispensada (percent 0). */
  waived?: boolean;
}

/** Decisão sobre o reajuste de uma data-base (fora do snapshot: não entra no hash nem no «de → para»). */
/** Período sem regra de reajuste efetiva no contrato (ver `Contract.readjustmentGaps`). */
export interface ReadjustmentGap {
  from?: string;
  to?: string;
}

export interface ContractReadjustmentLogEntry {
  /** Data-base (AAAA-MM-DD). */
  anniversary: string;
  /** aplicado = aditivo; mantido = índice ≤ 0 sem reduzir o valor; dispensado = o Financeiro decidiu não reajustar. */
  outcome: "aplicado" | "mantido" | "dispensado";
  at: string;
  by: string;
  byName?: string;
  percent?: number;
  rawPercent?: number;
  indexId?: string;
  indexName?: string;
  from?: string;
  to?: string;
  manual?: boolean;
  amendmentId?: string;
  amendmentNumber?: string;
  monthlyBefore?: number;
  monthlyAfter?: number;
  reason?: string;
}

/** De onde vêm os valores mensais de um índice. */
export type ReadjustmentIndexSource = { kind: "bcb_sgs"; seriesCode: number } | { kind: "ipea_icti" } | { kind: "manual" };

/** Variação de um mês (%), com a origem do valor. */
export interface ReadjustmentIndexMonth {
  pct: number;
  source: ReadjustmentIndexSource["kind"];
  at: string;
  by?: string;
}

/**
 * Índice de reajuste (cadastro do Financeiro). Id estável: os padrões usam "ipca", "igpm", "inpc", "igpdi", "icti" (os
 * contratos guardam o id). `values` = variação mensal por competência (AAAA-MM); o acumulado de 12 meses é calculado.
 */
export interface ReadjustmentIndex extends BaseEntity {
  name: string;
  description?: string;
  source: ReadjustmentIndexSource;
  /** Acumulado negativo: manter o valor do contrato (padrão) ou reduzir. */
  negativePolicy: "manter" | "reduzir";
  values: Record<string, ReadjustmentIndexMonth>;
  /** Um dos índices que o INTEROS já traz (não troca de fonte). */
  builtIn?: boolean;
  archived?: boolean;
  archivedAt?: string;
  archivedBy?: string;
  archiveReason?: string;
  /** Última busca automática na fonte. */
  lastFetchAt?: string;
  lastFetchOk?: boolean;
  lastFetchError?: string;
  /** Desde quando a busca falha (some quando volta a funcionar). */
  failingSince?: string;
  updatedBy?: string;
}

export interface Visit extends BaseEntity {
  clientId?: string;
  opportunityId?: string;
  sellerId: string;
  address: Address;
  scheduledAt: string;
  durationMinutes: number;
  objective: string;
  notes?: string;
  result?: string;
  status: "agendada" | "realizada" | "cancelada" | "remarcada";
  /** Visita comercial (vendas) ou técnica (instalação, suporte presencial). Sem valor = comercial. */
  kind?: "comercial" | "tecnica";
}

export type ProposalStatus = "rascunho" | "enviada" | "visualizada" | "negociacao" | "aceita" | "recusada" | "vencida";

/**
 * Origem de um item incluído por aditivo (D25): a 1ª mensalidade que já o inclui e, quando houver, a cobrança avulsa
 * de adesão/hardware (nº da parcela) gerada pelo aditivo. O motor de comissões só planeja parcelas a partir daí —
 * mensalidades pagas antes do item não geram comissão sobre ele. Ausente = item no contrato desde a origem.
 */
export interface ItemSince {
  amendmentId: string;
  installment: number;
  setupInstallment?: number;
  hardwareInstallment?: number;
}

export interface ProposalItem {
  productId: string;
  productName: string;
  quantity: number;
  setupValue: number;
  monthlyValue: number;
  hardwareValue: number;
  discountPct: number;
  since?: ItemSince;
  /** Pacote do ERP vendido neste item (Gestão de Produtos; seção 7.9 do Portal do Contador): entra no documento assinado. */
  erp?: ContractErpRef;
  /** Plano comercial do item (commercial_plans), quando o produto é vendido por plano. */
  planId?: string;
  planName?: string;
}

/** O que foi vendido do ERP num item do contrato: um pacote ou um módulo avulso. */
export type ContractErpRef = ContractErpPackageRef | ContractErpModuleRef;

/** Pacote do ERP vendido: o pacote, a versão de preço e as unidades comerciais (códigos NN.SS). */
export interface ContractErpPackageRef {
  kind: "pacote";
  packageId: string;
  packageName: string;
  packageVersion: number;
  units: string[];
  /** Nomes dos módulos na venda (mesma ordem de `units`): o que o cliente lê no documento. */
  unitNames: string[];
}

/**
 * Módulo avulso do ERP, cobrado à parte (etapa 2b da seção 22.1 de docs/central-de-produtos.md): entra no contrato por
 * aditivo quando é ligado na aba Módulos ERP e o ERP confirma. Um item por módulo, com o produto do ERP do contrato.
 */
export interface ContractErpModuleRef {
  kind: "modulo";
  /** Código da unidade comercial (NN.SS). */
  unit: string;
  unitName: string;
  /** Versão do preço da ficha comercial usada (Gestão de Produtos). */
  priceVersion: number | null;
  /** Alteração do ERP que ligou o módulo. */
  changeId: string;
}

export interface Proposal extends BaseEntity {
  clientId: string;
  opportunityId: string;
  number: string;
  version: number;
  status: ProposalStatus;
  items: ProposalItem[];
  setupTotal: number;
  monthlyTotal: number;
  hardwareTotal: number;
  discountTotal: number;
  conditions?: string;
  validUntil: string;
  notes?: string;
  sentAt?: string;
  viewedAt?: string;
  acceptedAt?: string;
  rejectedAt?: string;
  ownerId: string;
}

// ---------------------------------------------------------------------------
// Financeiro (Onda 2)
// ---------------------------------------------------------------------------

export type ContractStatus =
  | "aguardando_contrato"
  | "aguardando_assinatura"
  | "assinado"
  | "aguardando_pagamento"
  | "pago"
  | "pendencia"
  | "liberado"
  | "cancelado";

/** Signatário do contrato, com a evidência quando a assinatura é registrada manualmente. */
export interface ContractSignerEntry {
  name: string;
  email: string;
  role: string;
  signedAt?: string;
  status: "pendente" | "assinado" | "recusado";
  /** "manual": registrada pelo Financeiro com evidência; "provedor": confirmada pelo provedor de assinatura. */
  method?: "manual" | "provedor";
  /** Descrição da evidência (papel digitalizado, e-mail de aceite etc.). */
  evidence?: string;
  /** Link do documento assinado. */
  evidenceUrl?: string;
  registeredBy?: string;
  registeredAt?: string;
  /** "contratada": quem assina pela Intercert (configuração em Financeiro › Assinaturas). Ausente = contratante. */
  party?: "contratante" | "contratada";
  /** Contato do cliente que é este signatário: editar o contato atualiza o signatário enquanto o contrato não foi enviado. */
  contactId?: string;
  /** Id do signatário no provedor de assinatura (Clicksign), para lembretes e para reconhecer o aviso de assinatura. */
  providerSignerId?: string;
  /** Recusa gravada e ainda sem nota/aviso registrados (refeito na reentrega do aviso da Clicksign). */
  refusalNoticePending?: boolean;
}

// ---------------------------------------------------------------------------
// Assinatura eletrônica: modelos de contrato e caixa de entrada da Clicksign
// ---------------------------------------------------------------------------

/** Como o signatário prova quem é na hora de assinar (o provedor pede o código/certificado). */
export const SIGNATURE_AUTH_METHODS = ["email", "whatsapp", "sms", "icp_brasil"] as const;
export type SignatureAuthMethod = (typeof SIGNATURE_AUTH_METHODS)[number];

/** interos: o INTEROS gera o PDF (dados do contrato + cláusulas do modelo). word: arquivo .docx com {{variáveis}}. */
export const CONTRACT_TEMPLATE_KINDS = ["interos", "word"] as const;
export type ContractTemplateKind = (typeof CONTRACT_TEMPLATE_KINDS)[number];

/** Variável {{nome}} do modelo ligada a um campo do contrato (CONTRACT_FIELDS) ou a um texto fixo. */
export interface ContractTemplateVariable {
  name: string;
  field?: string;
  fixed?: string;
}

export interface ContractTemplate extends BaseEntity {
  name: string;
  kind: ContractTemplateKind;
  description?: string;
  active: boolean;
  /** Modelo usado quando o contrato não escolhe outro (só um por vez). */
  isDefault?: boolean;
  /** Sobe a cada mudança de conteúdo (cláusulas, arquivo ou variáveis). */
  version: number;
  /** interos: título do documento e cláusulas (texto com {{variáveis}}), impressas depois dos dados do contrato. */
  title?: string;
  clauses?: string;
  /** word: arquivo da versão atual (o conteúdo fica em contract_template_files). */
  fileName?: string;
  fileSize?: number;
  variables: ContractTemplateVariable[];
  /** Chave do modelo registrado na Clicksign (preenchida quando a integração estiver ligada). */
  providerTemplateKey?: string;
  createdBy: string;
  createdByName?: string;
  updatedBy?: string;
  updatedByName?: string;
}

export interface ContractTemplateFile extends BaseEntity {
  templateId: string;
  version: number;
  fileName: string;
  size: number;
  /** "sha256:<hex>" do arquivo. */
  sha256: string;
  contentBase64: string;
}

/** Modelo fixado no contrato ao gerar o documento: o mesmo PDF/Word sai de novo mesmo se o modelo mudar depois. */
export interface ContractDocumentTemplate {
  id: string;
  name: string;
  kind: ContractTemplateKind;
  version: number;
  /** "sha256:<hex>" do conteúdo do modelo (cláusulas ou arquivo + ligações das variáveis). */
  contentHash: string;
  title?: string;
  clauses?: string;
  variables?: ContractTemplateVariable[];
}

export const SIGNATURE_INBOX_STATES = ["pendente", "vinculado", "ignorado"] as const;
export type SignatureInboxState = (typeof SIGNATURE_INBOX_STATES)[number];

/** Documento criado direto na Clicksign (sem contrato no INTEROS): alguém escolhe o cliente certo. */
export interface SignatureInboxItem extends BaseEntity {
  provider: "clicksign";
  envelopeId: string;
  documentKey?: string;
  name: string;
  providerStatus: "em_andamento" | "finalizado" | "cancelado" | "recusado";
  signers: { name: string; email: string; document?: string; signedAt?: string }[];
  receivedAt: string;
  finishedAt?: string;
  state: SignatureInboxState;
  /** Sugestão automática (e-mail ou CNPJ/CPF de um signatário bate com um cliente). */
  suggestedClientId?: string;
  suggestionReason?: string;
  clientId?: string;
  contractId?: string;
  documentId?: string;
  resolvedBy?: string;
  resolvedByName?: string;
  resolvedAt?: string;
  ignoreReason?: string;
  /** PDF assinado guardado em signed_files (id), quando a Clicksign devolveu o arquivo. */
  signedFileId?: string;
}

/** Arquivo assinado guardado no INTEROS: do contrato (uma versão) ou de um documento da caixa de entrada. */
export interface SignedFile extends BaseEntity {
  ownerType: "contract" | "inbox";
  ownerId: string;
  /** Versão do contrato assinada (ownerType "contract"). */
  version?: number;
  fileName: string;
  mimeType: string;
  size: number;
  /** "sha256:<hex>" do arquivo. */
  sha256: string;
  contentBase64: string;
  provider: "clicksign";
  receivedAt: string;
}

export interface Contract extends BaseEntity {
  clientId: string;
  opportunityId?: string;
  proposalId?: string;
  number: string;
  version: number;
  status: ContractStatus;
  items: ProposalItem[];
  setupTotal: number;
  monthlyTotal: number;
  hardwareTotal: number;
  billingDay: number;
  firstDueDate?: string;
  recurrence: "mensal" | "anual" | "unico";
  /** Prazo em meses; 0 = sem prazo final (vale até ser cancelado: sem `endDate`, sem renovação, cobrança mês a mês). */
  termMonths: number;
  startDate?: string;
  endDate?: string;
  /**
   * "anterior": assinado fora do INTEROS e trazido do sistema antigo já liberado — sem signatários nem documento gerado
   * aqui (as telas não mostram o documento do modelo, que não é o assinado). Ausente = nasceu no INTEROS.
   */
  origin?: "anterior";
  /** Números do contrato no sistema antigo (só no `origin` "anterior"; mais de um quando foram juntados). */
  legacyContractIds?: string[];
  signers: ContractSignerEntry[];
  /** "clicksign", "manual" (documento do INTEROS assinado à mão) ou "externo" (`signedOutside`). */
  signatureProvider?: string;
  signatureEnvelopeId?: string;
  /** Id do documento no provedor de assinatura (Clicksign): o aviso de assinatura chega por ele. */
  signatureDocumentId?: string;
  /** "Assinado por todos" já anunciado (documento na ficha + contract.signed) para o envio atual. */
  signedAnnouncedAt?: string;
  /** Reserva do anúncio (aviso da Clicksign em andamento); vence em 2 minutos se a execução cair. */
  signedAnnounceClaimAt?: string;
  signedAt?: string;
  documentHash?: string;
  /**
   * «Já assinado fora»: o arquivo assinado está nos documentos do cliente e é ele que vale, não o documento do modelo
   * (`signatureProvider` "externo"; `documentHash` é o SHA-256 do arquivo).
   */
  signedOutside?: { fileId: string; fileName: string; signedAt: string; note?: string; registeredBy: string; registeredByName: string; registeredAt: string };
  /**
   * «Cobrar agora, assinar depois»: cobranças liberadas antes da assinatura. `signBy` (AAAA-MM-DD) é o prazo para o
   * cliente assinar; vencido, vira tarefa do vendedor (as cobranças não param). Fica como registro depois de assinado.
   */
  billingBeforeSignature?: { reason: string; signBy: string; authorizedBy: string; authorizedByName: string; authorizedAt: string };
  paymentCondition?: string;
  financialStatus: "pendente" | "aprovado" | "pendencia";
  releasedAt?: string;
  releasedBy?: string;
  pendingReason?: string;
  ownerId?: string;
  documentIds: string[];
  // Campos do circuito Venda → Contrato (opcionais: contratos antigos não têm).
  /** Forma de pagamento combinada na venda (usada nas cobranças geradas). */
  paymentMethod?: SalePaymentMethod;
  /** Adesão dividida em N cobranças (1 = à vista). */
  setupInstallments?: number;
  /** false quando a venda não contratou implantação (o projeto é criado com aviso). */
  implementationRequired?: boolean;
  /**
   * "venda_simples": certificado digital (D1) — sem contrato para assinar (o aceite na compra é a assinatura do
   * comprador), cobrança gerada na hora e sem liberação para implantação. Ausente = contrato comum.
   */
  saleMode?: "venda_simples";
  /**
   * Escritório parceiro que fez a venda pelo Portal do Contador (seção 7.7): o motor de comissões atribui a venda a ele
   * (antes da indicação pelo lead) e não há vendedor interno.
   */
  partnerOfficeId?: string;
  /** Pessoa do escritório que registrou a venda pelo portal (seção 7.9). */
  partnerSellerName?: string;
  commercialNotes?: string;
  implementationNotes?: string;
  /** Número da venda (VEN-AAAA-NNNN) que originou o contrato. */
  saleNumber?: string;
  /** Vendedor da venda (dono da oportunidade). */
  sellerId?: string;
  /** Contato responsável do cliente (signatário principal). */
  contactId?: string;
  cancelledAt?: string;
  cancelReason?: string;
  cancelledBy?: string;
  // Renovação (D26) — opcionais: contratos antigos não têm (renovação pelo fluxo humano do CS).
  /** Renova automaticamente ao fim da vigência (varredura `renovacoes`). */
  autoRenew?: boolean;
  /** Prazo de cada renovação em meses (padrão: o prazo do contrato). */
  renewalTermMonths?: number;
  readjustment?: ContractReadjustment;
  /** Dias antes do fim da vigência em que a renovação automática é aplicada (padrão 30). */
  noticeDays?: number;
  /** Reajustes anuais decididos, por data-base (aplicado, mantido ou dispensado). Fora do snapshot e do hash. */
  readjustmentLog?: ContractReadjustmentLogEntry[];
  /**
   * Quando a regra de reajuste mudou por aditivo (AAAA-MM-DD). Data-base anterior a isso não é aplicada sozinha: o
   * Financeiro decide (a regra nova vale da próxima data-base em diante).
   */
  readjustmentRuleSince?: string;
  /**
   * Períodos em que o contrato ficou SEM regra de reajuste efetiva (AAAA-MM-DD; `from` ausente = desde o início, `to`
   * ausente = ainda sem regra). Gravados pelos aditivos: regra incluída num contrato que nunca teve → { to }; removida
   * (ou cobrança passou a única) → { from }; reincluída → fecha o período. Datas-base dentro deles não têm o que
   * decidir: não viram pendência nem travam as seguintes.
   */
  readjustmentGaps?: ReadjustmentGap[];
  // Aditivos e versões (D25) — opcionais.
  /** Aditivos APLICADOS a este contrato, na ordem (`contract_amendments`). */
  amendmentIds?: string[];
  /** Versões anteriores: snapshot completo de cada revisão pré-assinatura e de cada aditivo aplicado. */
  previousVersions?: ContractVersionEntry[];
  // Assinatura eletrônica — opcionais.
  /** Modelo escolhido para o documento (ausente = o modelo padrão). */
  templateId?: string;
  /** Como os signatários provam quem são (ausente = o padrão da configuração). */
  signatureAuth?: SignatureAuthMethod;
  /** Modelo fixado ao gerar o documento (entra no código de integridade). */
  documentTemplate?: ContractDocumentTemplate;
}

/**
 * Snapshot das cláusulas que o documento/hash cobre: itens, totais e condições (+ signatários e vigência).
 * Guardado em `previousVersions` (versão anterior) e em `ContractAmendment.before/after`.
 */
export interface ContractSnapshot {
  version: number;
  items: ProposalItem[];
  setupTotal: number;
  monthlyTotal: number;
  hardwareTotal: number;
  billingDay: number;
  recurrence: Contract["recurrence"];
  termMonths: number;
  firstDueDate?: string;
  startDate?: string;
  endDate?: string;
  paymentMethod?: SalePaymentMethod;
  setupInstallments?: number;
  paymentCondition?: string;
  documentHash?: string;
  signers?: { name: string; email: string; role: string }[];
  autoRenew?: boolean;
  renewalTermMonths?: number;
  readjustment?: ContractReadjustment;
  noticeDays?: number;
}

/** Entrada de `Contract.previousVersions`: como o contrato estava antes da revisão/aditivo. */
export interface ContractVersionEntry {
  version: number;
  kind: "revisao" | "aditivo";
  at: string;
  by: string;
  reason?: string;
  amendmentId?: string;
  /** Documento gerado para assinatura naquela versão (quando havia). */
  envelopeId?: string;
  snapshot: ContractSnapshot;
}

export type ContractAmendmentKind = "itens" | "condicoes" | "renovacao" | "reajuste" | "misto";
export type ContractAmendmentStatus = "rascunho" | "aguardando_assinatura" | "assinado" | "aplicado" | "cancelado";

/**
 * Aditivo do MESMO contrato (D25): id `cta_<contractId>_<n>`, número `<contrato>-A<nn>`. Fluxo
 * rascunho → aguardando_assinatura → assinado → aplicado (ou cancelado). `before/after` são snapshots completos;
 * `changes` = de → para (auditChanges). A assinatura do aditivo tem hash próprio e NÃO altera o hash do contrato.
 */
export interface ContractAmendment extends BaseEntity {
  number: string;
  contractId: string;
  clientId: string;
  kind: ContractAmendmentKind;
  status: ContractAmendmentStatus;
  /** Vigência do aditivo (AAAA-MM-DD): cobranças abertas com competência ≥ esta data são refeitas. */
  effectiveFrom: string;
  reason: string;
  requiresSignature: boolean;
  before: ContractSnapshot;
  after: ContractSnapshot;
  changes: Record<string, { from: unknown; to: unknown }>;
  signers?: ContractSignerEntry[];
  documentHash?: string;
  sentAt?: string;
  signedAt?: string;
  appliedAt?: string;
  appliedBy?: string;
  /** Versão do contrato depois da aplicação. */
  appliedVersion?: number;
  cancelledAt?: string;
  cancelledBy?: string;
  cancelReason?: string;
  /** Origem: página do contrato, renovação pelo CS, renovação automática, reajuste anual (varredura) ou módulo ligado/desligado no ERP. */
  source?: "financeiro" | "renovacao_cs" | "renovacao_automatica" | "reajuste_automatico" | "erp";
  renewalId?: string;
  /**
   * Aplicado na hora e assinado depois (módulo ligado no ERP, etapa 2b): o contrato e a cobrança já mudaram; o termo
   * fica aguardando a assinatura do cliente (envio manual pelo Financeiro). Todos assinaram → `signedAt`.
   */
  appliedBeforeSignature?: boolean;
  /** Alteração de módulos do ERP que originou o aditivo (`source: "erp"`). */
  erpChangeId?: string;
  /**
   * Aditivo de retirada (etapa 2c): unidades do ERP desligadas cujos módulos cobrados à parte saíram do contrato. Vale na
   * hora, sem assinatura do cliente (decisão 1 de 30/12/2026); o que já foi pago não é devolvido.
   */
  erpTurnedOff?: string[];
  /** Reajuste da renovação: aplicado (percentual/índice) ou pendente (índice do período ainda não publicado). */
  readjustment?: ContractReadjustment;
  /** Reajuste anual aplicado por este aditivo e a data-base que ele cobre. */
  readjust?: AmendmentReadjust;
  /**
   * Renovação numa data-base cujo reajuste NÃO entrou nela (acima do limite automático ou regra trocada depois da
   * data-base): por que fica para a rotina/Financeiro decidir. Só texto (evento e resultado da renovação).
   */
  readjustNote?: string;
  /**
   * Renovação criada com o reajuste anual por data-base (sem esta marca = renovação antiga, quando o reajuste era
   * decidido na própria renovação: conta como data-base decidida).
   */
  annualModel?: boolean;
  /** Renovação: meses acrescentados à vigência (mensalidades a gerar na aplicação). */
  renewalMonths?: number;
  /**
   * Cobranças refeitas na aplicação (canceladas → recriadas com a mesma numeração); `keptPaid`: mensalidades mantidas
   * com o valor antigo porque o boleto já estava pago no banco (2b-2c-2c; ausente nos aditivos antigos); `keptIssued`:
   * mensalidades que o aditivo do ERP não mexeu porque o boleto já tinha sido emitido (etapa 2c: a mudança entra na
   * seguinte).
   */
  billingsRebuilt?: { cancelled: string[]; created: string[]; keptPaid?: string[]; keptIssued?: string[] };
  /** Itens novos que exigem implantação: só aviso ao gestor (nenhum projeto automático). */
  implementationNoticeProductIds?: string[];
}

/**
 * Situação da cobrança no provedor (ou no controle manual do boleto). "emissao_agendada": com o provedor conectado, o
 * boleto vai ao banco N dias antes do vencimento (src/domain/billing-emission.ts).
 */
export type BillingChargeStatus = "aguardando_emissao_manual" | "emissao_agendada" | "pendente" | "pago" | "vencido" | "cancelado" | "desconhecido";

/** Origem da baixa: registro manual do Financeiro, webhook do provedor ou conciliação (varredura). */
export type PaymentSource = "manual" | "provedor" | "conciliacao";

/** Dados do boleto (emitido no banco/ERP e registrado à mão, ou devolvido pelo provedor). */
export interface BillingBoleto {
  linhaDigitavel?: string;
  nossoNumero?: string;
  codigoBarras?: string;
  pdfUrl?: string;
  /** Documento em `documents` (categoria "Boleto") quando há PDF. */
  documentId?: string;
  emitidoEm?: string;
  banco?: string;
  /**
   * Data-limite para pagamento (AAAA-MM-DD) que o banco informa na consulta do boleto emitido pelo INTEROS: depois dela
   * o banco baixa o boleto. A conciliação só volta a consultar o boleto vencido depois desta data (2b-2d-3).
   */
  paymentDeadline?: string;
  /** Última consulta deste boleto no banco: a conciliação consulta cada um no máximo uma vez por dia. */
  checkedAt?: string;
}

/**
 * Boleto que o banco baixou e saiu da cobrança em aberto (2b-2d-3): o prazo para pagar terminou ou houve outra baixa
 * (pedido no Net Empresa, medida judicial, registro duplicado). Fica como histórico: a conciliação ainda acha a
 * cobrança pelo nosso número e o portal explica ao cliente por que pedir a 2ª via.
 */
export interface BillingWrittenOffBoleto {
  /** Provedor de cobrança que emitiu o boleto. */
  provider: string;
  /** Nosso número (o id do boleto no provedor). */
  externalId: string;
  /** Situação no banco quando saiu da cobrança (ex.: "BAIXADO POR DECURSO DE PRAZO"). */
  bankStatus?: string;
  /** Data da baixa no banco (AAAA-MM-DD), quando informada. */
  writtenOffAt?: string;
  /** Data-limite para pagamento (AAAA-MM-DD) que o banco informou. */
  paymentDeadline?: string;
  /** Quando o boleto saiu da cobrança (ISO). */
  removedAt: string;
}

/** Pagamento estornado (a cobrança voltou a aberta/vencida). */
export interface BillingReversedPayment {
  paidAt: string;
  paidAmount: number;
  method?: string;
  source?: PaymentSource;
  externalPaymentId?: string;
  receiptDocumentId?: string;
  reversedAt: string;
  reversedBy: string;
  reason: string;
}

export interface Billing extends BaseEntity {
  clientId: string;
  /** Ausente na cobrança sem contrato (avulsa), ligada só ao cliente: ver src/domain/standalone-billing.ts. */
  contractId?: string;
  /** Cobrança sem contrato: o que está sendo cobrado (aparece na tela, no boleto e na mensagem). */
  description?: string;
  /** Cobrança sem contrato: o número dela (AV-2026-0001), igual nas criadas juntas (uma por mês). */
  reference?: string;
  type: "setup" | "mensalidade" | "hardware" | "servico";
  competence: string; // AAAA-MM
  installment?: number;
  amount: number;
  dueDate: string;
  paidAt?: string;
  paidAmount?: number;
  status: "aberta" | "paga" | "vencida" | "cancelada";
  method?: string;
  receiptDocumentId?: string;
  // Boleto, provedor e baixa (etapa 4) — opcionais: cobranças antigas não têm.
  /** "manual" (boleto registrado à mão) ou nome do provedor de cobrança. */
  provider?: string;
  /** Id da cobrança no provedor. */
  externalId?: string;
  chargeStatus?: BillingChargeStatus;
  /** Link de pagamento (boleto/PIX) devolvido pelo provedor. */
  paymentUrl?: string;
  boleto?: BillingBoleto;
  pix?: { copiaECola?: string; qrCodeUrl?: string };
  /** Origem da baixa registrada. */
  paymentSource?: PaymentSource;
  /** Id do pagamento no provedor (deduplicação da baixa automática). */
  externalPaymentId?: string;
  /** Pagamento parcial recebido automaticamente que NÃO baixou a cobrança (pendência registrada). */
  partialPaidAmount?: number;
  partialPaidAt?: string;
  reversedPayments?: BillingReversedPayment[];
  // Emissão no banco (Bradesco 2b-2c, src/domain/billing-emission.ts) — só com o provedor de cobrança conectado.
  /** Reserva da emissão em andamento (uma por vez: evita boleto em dobro); some quando a tentativa termina. */
  emissionClaimedAt?: string;
  /** Última recusa do banco (nada foi registrado lá); a varredura tenta de novo no dia seguinte. */
  emissionError?: string;
  emissionErrorAt?: string;
  /** Não se sabe se o boleto foi registrado: nada é reenviado até alguém conferir no Net Empresa. */
  emissionUncertain?: boolean;
  emissionUncertainAt?: string;
  /** O banco registrou o boleto, mas a conferência do INTEROS achou diferenças: não enviar antes de conferir. */
  emissionProblems?: string[];
  /** Avisos da emissão que não impedem o uso (ex.: boleto sem QR Code Pix). */
  emissionWarnings?: string[];
  /** Boletos que o banco baixou e saíram da cobrança (2b-2d-3), do mais antigo ao mais recente. */
  writtenOffBoletos?: BillingWrittenOffBoleto[];
  // Cancelamento (etapa 6B, D29) — opcionais: cobranças canceladas antes não têm.
  cancelledAt?: string;
  cancelledBy?: string;
  cancelReason?: string;
  // Faturamento — nota fiscal da cobrança (a nota vigente; cancelada some daqui e a cobrança volta à fila).
  invoiceId?: string;
  invoiceNumber?: string;
  invoiceKind?: InvoiceKind;
  invoiceSentAt?: string;
  /** Dispensada de nota (ex.: nota emitida fora do INTEROS antes do controle, cortesia): sai da fila. */
  invoiceWaived?: { reason: string; at: string; by: string; byName?: string };
  /** Envio do boleto ao cliente pelo WhatsApp (tela «Enviar boletos», src/domain/boleto-send.ts). */
  boletoSend?: BillingBoletoSend;
  /** Folha de um carnê impresso (src/domain/carne.ts): fora da lista «Enviar boletos», porque o cliente tem o papel. */
  carne?: BillingCarne;
}

/** Folha do carnê a que a cobrança pertence. */
export interface BillingCarne {
  /** Igual nas folhas do mesmo carnê. */
  id: string;
  sheet: number;
  total: number;
  at: string;
  by: string;
  byName?: string;
  /** Alguém marcou o carnê como impresso (igual em todas as folhas). */
  printedAt?: string;
  printedByName?: string;
}

/**
 * Envio do boleto pelo WhatsApp: "na_fila" (espera a vez pela Meta) → "enviando" → "enviada" → "entregue" → "lida";
 * "aberta" (conversa separada ou aberta no WhatsApp do aparelho, falta a pessoa confirmar) → "enviada"; "falha".
 */
export type BoletoSendStatus = "na_fila" | "enviando" | "aberta" | "enviada" | "entregue" | "lida" | "falha";

export interface BillingBoletoSend {
  /** "meta": o INTEROS envia pela API oficial; "aparelho": a pessoa envia pelo WhatsApp dela. */
  via: "meta" | "aparelho";
  status: BoletoSendStatus;
  /** Nosso número do boleto enviado: trocado o boleto, o novo volta a "a enviar". */
  ref: string;
  /** Quando entrou nesta situação. */
  at: string;
  /** Quem mandou enviar. */
  by: string;
  byName?: string;
  /** Celular que recebe (dígitos com DDI). */
  to?: string;
  /** Tentativas: cada uma tem a sua comunicação. */
  attempt: number;
  communicationId?: string;
  /** Pelo aparelho: link do portal que foi na mensagem e a hora em que a conversa foi aberta. */
  linkId?: string;
  openedAt?: string;
  /**
   * Pelo aparelho, enquanto ninguém diz se enviou: o texto com que a conversa foi separada, já com as palavras sorteadas
   * para ela (sem ele, o padrão). O registro do envio guarda o que o cliente recebeu, mesmo que alguém edite no meio.
   */
  text?: string;
  error?: string;
  /** Não dá para saber se a mensagem saiu (a conexão caiu no meio): mandar de novo pode repetir. */
  uncertain?: boolean;
  /** `to` foi escolhido por alguém: é ele que recebe, e não o número que o cadastro indica. */
  chosen?: boolean;
  /** Envios anteriores deste boleto (enviado de novo para outro número), do mais antigo ao mais recente. */
  before?: Omit<BillingBoletoSend, "before">[];
}

/** Tipo de nota: de serviço (municipal), de produto/mercadoria (estadual) ou nenhuma. */
export type InvoiceKind = "nfse" | "nfe";

/**
 * Nota fiscal de uma cobrança. Hoje a nota é emitida fora (emissor da prefeitura/SEFAZ/ERP) e REGISTRADA aqui com
 * número, chave e arquivos; o envio ao cliente e o controle (a faturar → emitida → enviada) ficam no INTEROS.
 * Cancelada não some: fica no histórico e a cobrança volta a "a faturar".
 */
export interface Invoice extends BaseEntity {
  clientId: string;
  /** Ausente na nota de cobrança sem contrato. */
  contractId?: string;
  billingId: string;
  kind: InvoiceKind;
  number: string;
  series?: string;
  /** Data de emissão (AAAA-MM-DD). */
  issuedAt: string;
  /** Chave de acesso da NF-e (44 dígitos). */
  accessKey?: string;
  /** Código de verificação da NFS-e. */
  verificationCode?: string;
  amount: number;
  status: "emitida" | "cancelada";
  pdfFileId?: string;
  pdfFileName?: string;
  xmlFileId?: string;
  xmlFileName?: string;
  notes?: string;
  sentAt?: string;
  sentBy?: string;
  sentChannels?: ("email" | "whatsapp")[];
  cancelledAt?: string;
  cancelledBy?: string;
  cancelReason?: string;
  createdBy: string;
  createdByName?: string;
}

/** Dono de um arquivo guardado em partes (cada dono tem as próprias rotas e regras de acesso). */
export type StoredFileOwnerKind = "lead_consent" | "client_document" | "conversation_media" | "sent_document";
/** enviando: partes chegando (descartado em 24 h se não concluir) · ativo: conferido · removido: conteúdo apagado. */
export type StoredFileStatus = "enviando" | "ativo" | "removido";

/** Arquivo guardado em partes (src/server/files/store.ts). */
export interface StoredFile extends BaseEntity {
  ownerKind: StoredFileOwnerKind;
  /** Lead ("lead_consent"), cliente ("client_document"), conversa da Central ("conversation_media") ou comunicação que levou o arquivo ("sent_document"). */
  ownerId: string;
  /** Nome seguro (safeFileName). */
  name: string;
  /** Tipo definido pela extensão (lista do dono), nunca pelo navegador. */
  mimeType: string;
  size: number;
  /** "sha256:<hex>" informado no início do envio e conferido pelo servidor ao concluir. */
  sha256: string;
  chunkSize: number;
  chunkCount: number;
  status: StoredFileStatus;
  /** Miniatura (data URL pequena gerada no navegador) para a lista. */
  thumbnail?: string;
  uploadedById: string;
  uploadedByName: string;
  completedAt?: string;
  removedAt?: string;
  removedById?: string;
  removedByName?: string;
  removedReason?: string;
  /** Removido com partes ainda por apagar (a limpeza diária procura por este campo). */
  purgePending?: boolean;
  /** Partes apagadas (a limpeza diária refaz se a remoção parou no meio). */
  purgedAt?: string;
  /** A conclusão já foi registrada no histórico do dono (evento): repetir a conclusão não registra de novo. */
  historyLoggedAt?: string;
  /** A remoção já foi registrada no histórico do dono (evento). */
  removalLoggedAt?: string;
  /** Partes já recebidas (índices): concluir sem todas recusa na hora, sem ler o conteúdo. */
  received?: number[];
}

/** Uma parte de um StoredFile. */
export interface StoredFileChunk extends BaseEntity {
  fileId: string;
  index: number;
  size: number;
  contentBase64: string;
}

export interface InvoiceFile extends BaseEntity {
  invoiceId: string;
  kind: "pdf" | "xml";
  fileName: string;
  mimeType: string;
  size: number;
  contentBase64: string;
}

/**
 * Link do Portal do Cliente (D31, etapa 6B): acesso somente leitura, sem login, aos contratos e cobranças de UM
 * cliente. Id = sha256(token) em hex (64 caracteres); o token aparece uma única vez (tela que gerou ou mensagem
 * enviada) e nunca é gravado, nem em claro nem cifrado. `origin`: "manual" (gerado pela tela, validade padrão 90 dias)
 * ou "mensagem" (gerado no envio de uma mensagem com `{linkPortal}`, validade 30 dias). Escritas do portal: só
 * `lastAccessAt`/`accessCount` (transação) e `lastAccessEventDay` (evento `portal.accessed` no máximo 1×/dia).
 */
export interface PortalLink extends BaseEntity {
  clientId: string;
  /** Contrato de onde o link foi gerado (informativo: o portal mostra todos os contratos do cliente). */
  contractId?: string | null;
  label?: string;
  origin: "manual" | "mensagem";
  /** Comunicação que levou o link (origem "mensagem"). */
  communicationId?: string;
  expiresAt: string;
  revokedAt?: string;
  revokedBy?: string;
  revokeReason?: string;
  createdBy: string;
  createdByName?: string;
  lastAccessAt?: string;
  accessCount: number;
  /** Dia (AAAA-MM-DD, São Paulo) do último evento `portal.accessed` — no máximo um por dia por link. */
  lastAccessEventDay?: string;
}

/**
 * Evento de pagamento recebido de fora (webhook do provedor ou conciliação). Id determinístico
 * `<provedor>_<eventId>`, criado com createIfAbsent ANTES da baixa: o reenvio do mesmo evento é "já processado".
 */
export interface PaymentEvent extends BaseEntity {
  provider: string;
  eventId: string;
  source: PaymentSource;
  billingId?: string;
  externalId?: string;
  externalPaymentId?: string;
  paidAmount?: number;
  paidAt?: string;
  receivedAt: string;
  result?: "processado" | "ja_processado" | "parcial" | "ignorado" | "erro";
  message?: string;
}

// ---------------------------------------------------------------------------
// Implantação (Onda 3)
// ---------------------------------------------------------------------------

export type ImplementationStatus =
  | "aguardando_inicio"
  | "em_implantacao"
  | "aguardando_cliente"
  | "bloqueada"
  | "pronta_para_go_live"
  | "concluida"
  | "cancelada";

export const IMPLEMENTATION_PHASES = [
  "kickoff",
  "validacao_escopo",
  "configuracao",
  "migracao",
  "integracao",
  "treinamento",
  "validacao",
  "go_live",
] as const;
export type ImplementationPhase = (typeof IMPLEMENTATION_PHASES)[number];

export interface ImplementationTemplate extends BaseEntity {
  name: string;
  productId?: string;
  phases: {
    key: ImplementationPhase;
    name: string;
    order: number;
    tasks: { title: string; description?: string; dueInDays: number; required: boolean; role?: RoleKey }[];
    checklist: { label: string; required: boolean }[];
  }[];
  totalDays: number;
  active: boolean;
}

export interface ImplementationProject extends BaseEntity {
  clientId: string;
  contractId?: string;
  workflowInstanceId?: string;
  name: string;
  productIds: string[];
  scope?: string;
  ownerId: string;
  teamIds: string[];
  status: ImplementationStatus;
  currentPhase: ImplementationPhase;
  startDate?: string;
  dueDate: string;
  completedAt?: string;
  goLiveAt?: string;
  progress: number;
  slaInstanceId?: string;
  waitingClient?: { reason: string; since: string; responsibleId: string; evidence?: string };
  /** Dias úteis pausados por dependência do cliente. */
  externalDelayDays: number;
  internalDelayDays: number;
  checklist: ChecklistItem[];
  acceptance?: { acceptedAt: string; acceptedBy: string; notes?: string };
  /** Validação interna da implantação antes do aceite (Onda 3). */
  validation?: { validatedBy: string; validatedAt: string; notes?: string };
  /** Bloqueio interno ativo (atraso contado em internalDelayDays ao desbloquear). */
  blocked?: { reason: string; since: string; byId: string };
  /** Dados da venda congelados na criação do projeto (handoff Vendas → Implantação). Projetos antigos não têm. */
  saleSnapshot?: SaleSnapshot;
}

/** Resumo da venda entregue à Implantação (fotografia no momento da liberação do contrato). */
export interface SaleSnapshot {
  opportunityId?: string;
  saleNumber?: string;
  contractNumber?: string;
  sellerId?: string;
  contactId?: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  paymentMethod?: SalePaymentMethod;
  commercialNotes?: string;
  implementationNotes?: string;
  /** false: a venda não contratou implantação (projeto criado apenas para não quebrar a jornada). */
  implementationRequired?: boolean;
  items: { productId: string; productName: string; quantity: number; setupValue: number; monthlyValue: number; hardwareValue: number }[];
  termMonths?: number;
  billingDay?: number;
  monthlyTotal: number;
  setupTotal: number;
  hardwareTotal: number;
  setupInstallments?: number;
  capturedAt: string;
}

export interface ImplementationTask extends BaseEntity {
  projectId: string;
  clientId: string;
  phase: ImplementationPhase;
  title: string;
  description?: string;
  assigneeId?: string;
  dueAt?: string;
  status: TaskStatus;
  required: boolean;
  dependsOn?: string[];
  evidence?: string;
  completedAt?: string;
  taskId?: string;
}

export interface Training extends BaseEntity {
  clientId: string;
  projectId?: string;
  productId?: string;
  subject: string;
  instructorId: string;
  scheduledAt: string;
  completedAt?: string;
  participants: string[];
  materialUrl?: string;
  evidence?: string;
  notes?: string;
  status: "agendado" | "realizado" | "cancelado";
}

// ---------------------------------------------------------------------------
// Customer Success (Onda 3)
// ---------------------------------------------------------------------------

export interface CsAccount extends BaseEntity {
  clientId: string;
  ownerId: string;
  activatedAt?: string;
  adoptionPct: number;
  satisfaction?: number;
  lastInteractionAt?: string;
  nextInteractionAt?: string;
  riskLevel: HealthLevel;
  riskReasons: string[];
  renewalDate?: string;
  notes?: string;
}

export interface HealthScore extends BaseEntity {
  clientId: string;
  score: number;
  level: HealthLevel;
  /** Explicação do cálculo, para drill-down. */
  factors: { key: string; label: string; weight: number; value: number; contribution: number; note?: string }[];
  computedAt: string;
  /** Primeiro cálculo com esta nota e este nível: os seguintes, enquanto o resultado se repete, atualizam o registro. */
  since?: string;
}

export interface SuccessPlan extends BaseEntity {
  clientId: string;
  ownerId: string;
  objective: string;
  actions: { id: string; description: string; responsibleId: string; dueAt: string; done: boolean; doneAt?: string; taskId?: string }[];
  checkpointAt?: string;
  result?: string;
  status: "ativo" | "concluido" | "cancelado";
  origin: "manual" | "automacao";
}

export interface Renewal extends BaseEntity {
  clientId: string;
  contractId: string;
  ownerId: string;
  dueDate: string;
  windowOpensAt: string;
  risk: HealthLevel;
  status: "aguardando" | "em_negociacao" | "renovado" | "perdido";
  result?: string;
  notes?: string;
}

export interface ChurnRecord extends BaseEntity {
  clientId: string;
  productIds: string[];
  lostMrr: number;
  reason: string;
  reasonCategory: "preco" | "concorrente" | "uso" | "tecnico" | "financeiro" | "fechamento" | "outro";
  responsibleId: string;
  date: string;
  context?: string;
  origin?: string;
}

// ---------------------------------------------------------------------------
// Suporte (Onda 3)
// ---------------------------------------------------------------------------

export type TicketPriority = "critico" | "alto" | "medio" | "baixo";
export type TicketStatus = "aberto" | "em_atendimento" | "aguardando_cliente" | "resolvido" | "fechado" | "reaberto";

export interface SupportTicket extends BaseEntity {
  number: string;
  clientId: string;
  contactId?: string;
  productId?: string;
  subject: string;
  description: string;
  channel: "whatsapp" | "telefone" | "email" | "portal" | "interno" | "instagram" | "messenger" | "telegram" | "chat";
  priority: TicketPriority;
  category?: string;
  assigneeId?: string;
  queue: string;
  status: TicketStatus;
  openedAt: string;
  firstResponseAt?: string;
  resolvedAt?: string;
  closedAt?: string;
  solution?: string;
  rootCause?: string;
  slaInstanceId?: string;
  reopenedFromId?: string;
  reopenCount: number;
  csatScore?: number;
  originatedOpportunityId?: string;
  trainingRelated?: boolean;
  customerConfirmation?: "sim" | "pendente";
  csatRequestedAt?: string;
}

export interface TicketInteraction extends BaseEntity {
  ticketId: string;
  clientId: string;
  authorId?: string;
  kind: "mensagem" | "nota_interna" | "ligacao" | "whatsapp" | "email" | "status";
  body: string;
  attachments?: string[];
  durationSeconds?: number;
  recordingUrl?: string;
  channel?: "whatsapp" | "email" | "portal";
  /** Contato feito fora do sistema (canal não conectado) e registrado à mão pelo atendente. */
  manual?: boolean;
}

export interface CsatResponse extends BaseEntity {
  ticketId: string;
  clientId: string;
  attendantId?: string;
  productId?: string;
  score: number; // escala 0-10
  comment?: string;
  respondedAt: string;
}

export interface KnowledgeArticle extends BaseEntity {
  title: string;
  productId?: string;
  category?: string;
  body: string;
  tags: string[];
  authorId: string;
  views: number;
  published: boolean;
  /** Módulo do produto (ex.: "PDV", "Fiscal", "Financeiro"). */
  module?: string;
  /** Problema/sintoma que o artigo resolve, como o cliente relata. */
  problem?: string;
  /** Palavras-chave de busca (termos que o cliente ou o atendente digitam). */
  keywords?: string[];
  /** Contadores do "Este artigo foi útil?". */
  helpful?: number;
  notHelpful?: number;
  /** Chamado que originou o artigo. */
  sourceTicketId?: string;
}

// ---------------------------------------------------------------------------
// Tarefas, comentários, documentos
// ---------------------------------------------------------------------------

export type TaskProcessType = "workflow" | "lead" | "opportunity" | "contract" | "project" | "ticket" | "cs" | "renewal" | "prospect";

export interface Task extends BaseEntity {
  title: string;
  description?: string;
  clientId?: string;
  clientName?: string;
  processType?: TaskProcessType;
  processId?: string;
  departmentId: DepartmentKey;
  assigneeId?: string;
  assigneeName?: string;
  creatorId: string;
  priority: Priority;
  dueAt?: string;
  startAt?: string;
  status: TaskStatus;
  checklist: ChecklistItem[];
  tags: string[];
  recurrence?: { freq: "diaria" | "semanal" | "mensal"; interval: number; until?: string };
  completedAt?: string;
  completedBy?: string;
  origin: "manual" | "workflow" | "automacao" | "evento";
  sourceEventId?: string;
  slaInstanceId?: string;
  order?: number;
}

export interface Comment extends BaseEntity {
  entityType: string;
  entityId: string;
  clientId?: string;
  authorId: string;
  authorName: string;
  body: string;
}

export interface Document extends BaseEntity {
  clientId?: string;
  entityType?: string;
  entityId?: string;
  name: string;
  /** Link externo (Drive, assinatura, ERP) ou, para arquivo enviado ao INTEROS, a rota interna do arquivo. */
  url: string;
  mimeType?: string;
  size?: number;
  version: number;
  uploadedBy: string;
  category?: string;
  /**
   * Arquivo enviado ao INTEROS (stored_files, dono "client_document"; o documento tem o mesmo id do arquivo). Sem ele,
   * o documento é um link.
   */
  fileId?: string;
  /** Nome original do arquivo enviado. */
  fileName?: string;
  /** SHA-256 do arquivo enviado ("sha256:<hex>"). */
  sha256?: string;
  /** Ausente = ativo. removido: link retirado ou conteúdo apagado — fica o registro (quem, quando e por quê). */
  status?: "ativo" | "removido";
  removedAt?: string;
  removedById?: string;
  removedByName?: string;
  removedReason?: string;
}

// ---------------------------------------------------------------------------
// Eventos, timeline, notificações
// ---------------------------------------------------------------------------

export interface DomainEvent extends BaseEntity {
  type: EventType;
  occurredAt: string;
  actorId: string;
  actorName: string;
  clientId?: string;
  entityType?: string;
  entityId?: string;
  title: string;
  description?: string;
  /** Dados do fato no momento da gravação. IMUTÁVEL depois de gravado (D29): nada reescreve o payload. */
  payload: Record<string, unknown>;
  department?: DepartmentKey;
  /** @deprecated formato antigo (antes da etapa 6B); erros novos ficam em `meta.handlerErrors`. */
  handlerErrors?: string[];
  /** Metadados de execução (erros de handlers, cadeia de automação, anotações de módulos) — o único trecho do evento escrito depois da criação. */
  meta?: DomainEventMeta;
}

/** Metadados de execução do evento (D29): fora do `payload`, que é imutável. */
export interface DomainEventMeta {
  /** Handlers que falharam ao processar o evento. */
  handlerErrors?: string[];
  /** Evento gerado dentro de uma automação: regra de origem e profundidade da cadeia (proteção contra laço). */
  automation?: { ruleId: string; depth: number };
  /** Anotações do Suporte (chamado nos 30 dias após o go-live). */
  support?: { postGoLive?: boolean; goLiveAt?: string; daysSinceGoLive?: number; suggestTrainingRelated?: boolean };
}

export interface TimelineEvent extends BaseEntity {
  clientId: string;
  eventId: string;
  type: EventType;
  occurredAt: string;
  actorId: string;
  actorName: string;
  title: string;
  description?: string;
  entityType?: string;
  entityId?: string;
  department?: DepartmentKey;
  icon?: string;
  /** Alterações "campo: de → para" do evento de origem (copiadas de `payload.changes` na gravação, D29). */
  changes?: Record<string, { from: unknown; to: unknown }>;
  /** Motivo informado na alteração (copiado de `payload.reason`). */
  reason?: string;
}

export interface Notification extends BaseEntity {
  userId: string;
  kind: NotificationKind;
  title: string;
  body?: string;
  href?: string;
  entityType?: string;
  entityId?: string;
  readAt?: string;
  eventId?: string;
}

// ---------------------------------------------------------------------------
// SLA
// ---------------------------------------------------------------------------

export interface SlaRule extends BaseEntity {
  key: string;
  name: string;
  appliesTo: "tarefa" | "workflow" | "chamado" | "implantacao" | "cs" | "oportunidade" | "conversa";
  department?: DepartmentKey;
  responseHours?: number;
  resolutionHours: number;
  businessHoursOnly: boolean;
  /** Percentual do prazo consumido em que entra em atenção / risco. */
  attentionPct: number;
  riskPct: number;
  active: boolean;
}

export interface SlaInstance extends BaseEntity {
  ruleKey: string;
  ruleName: string;
  entityType: "tarefa" | "workflow_step" | "chamado" | "projeto" | "cs" | "oportunidade" | "conversa";
  entityId: string;
  clientId?: string;
  ownerId?: string;
  department?: DepartmentKey;
  startedAt: string;
  responseDueAt?: string;
  respondedAt?: string;
  dueAt: string;
  status: "em_andamento" | "pausado" | "concluido" | "violado";
  pausedAt?: string;
  pausedTotalMs: number;
  pauseReason?: string;
  completedAt?: string;
  breachedAt?: string;
  attentionPct: number;
  riskPct: number;
  alertedRisk?: boolean;
  alertedBreach?: boolean;
  supersededBy?: string;
}

/** Estado de SLA calculado na leitura. */
export interface SlaView {
  state: SlaState;
  dueAt: string;
  remainingMs: number;
  consumedPct: number;
}

// ---------------------------------------------------------------------------
// Performance: KPIs, metas, bônus, comissões, gamificação (Onda 4)
// ---------------------------------------------------------------------------

export type KpiDirection = "maior_melhor" | "menor_melhor" | "faixa";

export interface Kpi extends BaseEntity {
  key: string;
  name: string;
  department: DepartmentKey | "empresa";
  description?: string;
  /** Identificador da função de cálculo em src/server/kpis/formulas.ts. */
  formula: string;
  source: string;
  period: "diario" | "semanal" | "mensal";
  unit: "numero" | "percentual" | "moeda" | "horas" | "dias";
  direction: KpiDirection;
  target?: number;
  targetMin?: number;
  targetMax?: number;
  attentionPct: number;
  weight: number;
  ownerId?: string;
  active: boolean;
}

export interface KpiSnapshot extends BaseEntity {
  kpiKey: string;
  period: string; // AAAA-MM ou AAAA-MM-DD
  scope: "empresa" | "departamento" | "usuario";
  scopeId?: string;
  value: number;
  target?: number;
  attainment?: number;
  status?: "atingida" | "atencao" | "critico";
  computedAt: string;
  /** IDs dos registros que compõem o número (drill-down). */
  sourceIds?: string[];
}

export interface Goal extends BaseEntity {
  kpiKey: string;
  scope: "empresa" | "departamento" | "usuario";
  scopeId?: string;
  period: string;
  target: number;
  weight: number;
}

export interface PerformanceResult extends BaseEntity {
  userId: string;
  period: string;
  results: { kpiKey: string; value: number; target: number; attainment: number; weight: number }[];
  overallAttainment: number;
}

export interface BonusRule extends BaseEntity {
  name: string;
  department: DepartmentKey;
  maxPctOfSalary: number;
  individualWeight: number;
  collectiveWeight: number;
  individualKpis: { kpiKey: string; weight: number; target: number }[];
  collectiveKpis: { kpiKey: string; weight: number; target: number }[];
  tiers: { minAttainment: number; payoutPct: number; label: string }[];
  blockers: { key: string; label: string }[];
  extras: { key: string; label: string; amount: number; unit: string }[];
  active: boolean;
  version: number;
}

export interface BonusResult extends BaseEntity {
  userId: string;
  ruleId: string;
  period: string;
  individualAttainment: number;
  collectiveAttainment: number;
  overallAttainment: number;
  tierLabel: string;
  payoutPct: number;
  projectedAmount: number;
  blocked: boolean;
  blockReason?: string;
  extrasAmount: number;
}

export interface BonusBlock extends BaseEntity {
  userId: string;
  period: string;
  blockerKey: string;
  reason: string;
  responsibleId: string;
  evidence?: string;
  notes?: string;
  status: "aberto" | "confirmado" | "revogado";
}

export type CommissionRevenueType = "setup" | "recorrencia" | "hardware";
/**
 * Abrangência da regra. Vendedor (precedência: contrato > vendedor > produto > padrão; regras antigas sem campo =
 * "padrao") e escritório parceiro do Portal do Contador (D4: exceção do escritório > todos os escritórios). As duas
 * famílias nunca se misturam: regra de vendedor não vale para escritório e vice-versa.
 */
export type CommissionRuleScope = "padrao" | "vendedor" | "contrato" | "parceiro" | "escritorio";
/** Quando a comissão fica elegível. Regras antigas derivam do `releaseCondition` (ver src/server/commissions/rules.ts). */
export type CommissionTrigger = "venda" | "contrato_assinado" | "primeiro_pagamento" | "pagamento" | "permanencia" | "pagamento_e_permanencia" | "mensalidade_n" | "licenca_aplicada" | "faturamento";
/** Base de cálculo: valor contratado (itens líquidos do contrato) ou valor efetivamente recebido na cobrança. */
export type CommissionBaseSource = "contratado" | "recebido";
/**
 * Natureza da base (motor v3): bruto (antes do desconto do item), líquido (depois do desconto e das deduções da regra)
 * ou valor fixo de referência (por unidade). Ausente = líquido sem deduções (comportamento anterior).
 */
export type CommissionBaseKind = "bruto" | "liquido" | "referencia";
/** Dedução aplicada à base líquida (impostos, taxas, descontos): percentual da base ou valor fixo por parcela. */
export interface CommissionDeduction {
  label: string;
  mode: "percentual" | "valor";
  value: number;
}
/** Combinação da regra com as de prioridade menor: exclusiva (substitui) ou cumulativa (soma). */
export type CommissionAccumulation = "exclusiva" | "cumulativa";

export interface CommissionRule extends BaseEntity {
  name: string;
  productId?: string;
  revenueType: CommissionRevenueType;
  mode: "percentual" | "valor";
  value: number;
  releaseCondition: "venda" | "contrato_assinado" | "pagamento" | "parcela";
  /**
   * N-ésima mensalidade paga. Recorrência: 1ª mensalidade que gera comissão (padrão 1; regras antigas "parcela": a N-ésima).
   * Gatilho "mensalidade_n": a comissão (de qualquer tipo) só é adquirida quando a N-ésima mensalidade é paga.
   */
  releaseInstallment?: number;
  active: boolean;
  // Motor v2 (D10) — todos opcionais: regras antigas continuam valendo como "padrão".
  scope?: CommissionRuleScope;
  /** Vendedor (scope "vendedor"). */
  userId?: string;
  /** Contrato da exceção (scope "contrato"). */
  contractId?: string;
  clientId?: string;
  /** Escritório parceiro da exceção (scope "escritorio"). */
  officeId?: string;
  /** Teto por contrato (R$): a soma das comissões desta regra no contrato não passa dele (ausente = sem teto). */
  maxAmount?: number;
  /** Categoria de produto (alternativa ao productId). */
  productCategory?: ProductCategory;
  trigger?: CommissionTrigger;
  /** Carência em dias a partir do início do contrato (startDate, ou releasedAt). */
  minTenureDays?: number;
  /** Recorrência: quantas competências geram comissão a partir de `releaseInstallment` (null/ausente = enquanto ativo). */
  recurringCompetences?: number | null;
  baseSource?: CommissionBaseSource;
  /** Vigência (AAAA-MM-DD) comparada com a data da venda. */
  validFrom?: string;
  validTo?: string;
  /** true (padrão): substitui as regras de nível inferior para o tipo de receita; false: soma-se a elas. */
  overridesDefault?: boolean;
  /** Motivo (obrigatório em exceção por contrato). */
  reason?: string;
  approvedBy?: string;
  updatedBy?: string;
  // Motor v3 — todos opcionais: regras anteriores continuam com o mesmo resultado.
  /** Código livre e único da regra (ex.: COM-ERP-STAR-03). */
  code?: string;
  description?: string;
  /** Plano comercial (commercial_plans) exigido no item. */
  planId?: string;
  /** Prioridade (menor = avaliada antes). Ausente = padrão pela especificidade (ver rules.ts#defaultPriority). */
  priority?: number;
  baseKind?: CommissionBaseKind;
  deductions?: CommissionDeduction[];
  /** Base "referencia": valor de referência por unidade. */
  referenceValue?: number;
  /** Teto da base de cálculo (por parcela/item): base = min(base elegível, teto). */
  baseCap?: number;
  /** Teto do valor final da comissão (por parcela/item), independente do teto da base. */
  amountCap?: number;
  /** Recorrência: mensalidades exatas que geram comissão (ex.: [1, 3, 6]); substitui a faixa inicial + competências. */
  installments?: number[];
  /** Contrato cancelado: comissões já elegíveis e ainda não pagas desta regra são estornadas. */
  reverseOnCancel?: boolean;
  /** Versão atual (commission_rule_versions). Ausente = regra anterior ao versionamento (vale para todas as vendas). */
  version?: number;
}

/**
 * Versão completa de uma regra de comissão. A regra aplicada a uma venda é a última versão com `effectiveFrom` até a
 * data da venda; versões `retroactive` (reaplicação autorizada) valem também para as vendas anteriores — sempre só para
 * comissões ainda não adquiridas (o motor nunca muda comissão elegível, paga, estornada ou cancelada).
 */
export interface CommissionRuleVersion extends BaseEntity {
  ruleId: string;
  version: number;
  /** Regra inteira como ficou nesta versão. */
  rule: Omit<CommissionRule, "id" | "organizationId" | "createdAt" | "updatedAt">;
  /** A partir de quando vale (ISO; comparado com a data da venda). */
  effectiveFrom: string;
  retroactive: boolean;
  reason?: string;
  changedBy: string;
  changedByName?: string;
  /** O que mudou em relação à versão anterior (rótulos de negócio). */
  summary?: string;
}

/**
 * Fechamento da remuneração variável de uma competência (conferência antes do pagamento): valores congelados por
 * colaborador. Refechar cria uma nova versão (`vpc_<AAAA-MM>_v<n>`); a tela compara o atual com o último fechamento.
 */
export interface VariablePayClosing extends BaseEntity {
  competence: string;
  version: number;
  lines: { userId: string; userName: string; commissions: number; bonus: number; prizes: number; total: number }[];
  total: number;
  closedBy: string;
  closedByName?: string;
  notes?: string;
}

/** Plano comercial de um produto (ex.: ERP › Star): escolhido em cada item da proposta e usado pelas regras de comissão. */
export interface CommercialPlan extends BaseEntity {
  code: string;
  name: string;
  /** Produto ao qual o plano pertence (ausente = plano que vale para qualquer produto). */
  productId?: string;
  description?: string;
  /** Preços de referência (sugeridos na proposta). */
  setupPrice?: number;
  monthlyPrice?: number;
  active: boolean;
  order: number;
  updatedBy?: string;
}

/**
 * Situação da comissão: prevista (projeção) → em_carencia / aguardando_recebimento → liberada ("Elegível") →
 * titulo_gerado → paga. cancelada (não adquirida), estornada (revertida manualmente) e bloqueada (retida pelo Financeiro).
 */
export type CommissionStatus = "prevista" | "em_carencia" | "aguardando_recebimento" | "liberada" | "titulo_gerado" | "paga" | "cancelada" | "bloqueada" | "estornada";

/** Passo da memória de cálculo (padrão do BonusBreakdown). */
export interface CommissionCalcStep {
  label: string;
  value: string;
  date?: string;
}

/** Regra efetiva congelada no documento da comissão. */
export interface CommissionRuleSnapshot {
  id: string;
  name: string;
  scope: CommissionRuleScope | "produto";
  revenueType: CommissionRevenueType;
  mode: "percentual" | "valor";
  value: number;
  trigger: CommissionTrigger;
  baseSource: CommissionBaseSource;
  minTenureDays: number;
  recurringCompetences: number | null;
  releaseInstallment: number;
  overridesDefault: boolean;
  userId?: string;
  contractId?: string;
  officeId?: string;
  productId?: string;
  productCategory?: string;
  reason?: string;
  /** Teto por contrato (R$); null = sem teto. */
  maxAmount?: number | null;
  /** Origem da regra: documento em commission_rules ou padrão do cadastro do produto. */
  source: "regra" | "produto";
  // Motor v3 (opcionais nas comissões antigas).
  code?: string;
  version?: number;
  priority?: number;
  planId?: string;
  baseKind?: CommissionBaseKind;
  deductions?: CommissionDeduction[];
  referenceValue?: number;
  baseCap?: number;
  amountCap?: number;
  installments?: number[];
  reverseOnCancel?: boolean;
}

export interface CommissionHistoryEntry {
  at: string;
  by: string;
  byName?: string;
  from?: CommissionStatus;
  to: CommissionStatus;
  note?: string;
}

export interface Commission extends BaseEntity {
  /** Vendedor beneficiário. Vazio na comissão de escritório parceiro (`officeId`). */
  userId: string;
  /** Escritório parceiro beneficiário (Portal do Contador, D4): a comissão é do escritório, não de um vendedor. */
  officeId?: string;
  clientId: string;
  contractId?: string;
  opportunityId?: string;
  productId?: string;
  revenueType: CommissionRevenueType;
  baseAmount: number;
  amount: number;
  competence: string;
  status: CommissionStatus;
  releaseAt?: string;
  paidAt?: string;
  ruleId?: string;
  // Motor v2 (D11) — opcionais: comissões antigas não têm.
  /** COM-AAAA-NNNNN (numeração transacional). */
  code?: string;
  /** Chave de idempotência: contractId|revenueType|productId|parcela|ruleId (o id é com_<hash>). */
  sourceKey?: string;
  /** Parcela da chave: "s1".."sN" (adesão), "hw" (hardware), "m<N>" (N-ésima mensalidade). */
  slot?: string;
  saleNumber?: string;
  productName?: string;
  ruleSnapshot?: CommissionRuleSnapshot;
  calc?: { steps: CommissionCalcStep[]; formula: string };
  /** Cobrança que originou/libera a comissão. */
  billingId?: string;
  installment?: number;
  /** Gatilho "N-ésima mensalidade paga" (D27): cobrança da N-ésima mensalidade e o vencimento dela (previsão). */
  gateBillingId?: string;
  expectedAt?: string;
  /** Data em que ficou (ou fica, na carência) elegível. */
  eligibleAt?: string;
  payableId?: string;
  /** Títulos anteriores cancelados (a comissão voltou a Elegível). */
  previousPayableIds?: string[];
  cancelledAt?: string;
  cancelReason?: string;
  blockedReason?: string;
  reversedAt?: string;
  reverseReason?: string;
  reversedBy?: string;
  /** Título negativo que registra o estorno de uma comissão já paga. */
  reversalPayableId?: string;
  history?: CommissionHistoryEntry[];
  /** Plano comercial do item que gerou a comissão. */
  planId?: string;
  planName?: string;
}

// ---------------------------------------------------------------------------
// Contas a pagar (D13)
// ---------------------------------------------------------------------------

export type PayableStatus = "previsto" | "aprovado" | "a_pagar" | "pago" | "cancelado";
/** Categorias fixas do circuito + qualquer categoria do setting `contas_a_pagar` (valores antigos preservados). */
export type PayableCategory = "comissao_comercial" | "comissao_parceiro" | "bonus" | "outros" | "estorno_comissao" | (string & {});
export type PayableOrigin = "comissao_automatica" | "bonus" | "manual" | "estorno" | "recorrencia";

/** Recorrência de um título manual: a varredura `contas_recorrentes` cria a próxima ocorrência 30 dias antes do vencimento. */
export interface PayableRecurrence {
  frequency: "mensal" | "anual";
  dayOfMonth: number;
  /** AAAA-MM-DD: nada é gerado depois desta data. */
  until?: string;
}

/** Fornecedor (credor de Contas a Pagar). Não é cliente. */
export interface Supplier extends BaseEntity {
  name: string;
  document?: string;
  email?: string;
  phone?: string;
  pixKey?: string;
  bank?: { banco?: string; agencia?: string; conta?: string };
  category?: string;
  notes?: string;
  active: boolean;
  updatedBy?: string;
}

export interface PayableHistoryEntry {
  at: string;
  by: string;
  byName?: string;
  action: string;
  from?: PayableStatus;
  to?: PayableStatus;
  reason?: string;
  changes?: Record<string, { from: unknown; to: unknown }>;
}

export interface Payable extends BaseEntity {
  /** PAG-AAAA-NNNNN (numeração transacional). */
  code?: string;
  creditorType: "colaborador" | "fornecedor";
  creditorId?: string;
  creditorName: string;
  category: PayableCategory;
  description: string;
  /** Negativo no estorno de comissão já paga (valor a recuperar). */
  amount: number;
  competence: string;
  dueDate: string;
  status: PayableStatus;
  origin: PayableOrigin;
  sourceIds: {
    commissionIds: string[];
    contractId?: string;
    opportunityId?: string;
    saleNumber?: string;
    billingId?: string;
    clientId?: string;
    /** Título original quando este registra um estorno. */
    reversalOf?: string;
  };
  approvedBy?: string;
  approvedAt?: string;
  scheduledBy?: string;
  scheduledAt?: string;
  paidAt?: string;
  paidBy?: string;
  paymentMethod?: string;
  receiptUrl?: string;
  cancelledAt?: string;
  cancelledBy?: string;
  cancelReason?: string;
  notes?: string;
  history: PayableHistoryEntry[];
  // Contas a Pagar geral (D28) — opcionais: títulos antigos não têm.
  supplierId?: string;
  costCenter?: string;
  /** Parcela n de N (títulos parcelados: `pag_<base>_p<n>`). */
  installment?: number;
  installments?: number;
  /** Série recorrente (`seriesId`) e regra; ocorrências: `pag_rec_<seriesId>_<AAAA-MM>`. */
  seriesId?: string;
  recurrence?: PayableRecurrence;
  /** Anexos em `documents` (entityType "payable"). */
  attachmentIds?: string[];
  /** Vencido: aviso ao Financeiro já enviado (1× por título). */
  overdueNotifiedAt?: string;
  /**
   * Cadastros financeiros (etapa CP/CR 1) — opcionais e ainda NÃO gravados pelo formulário (chegam na etapa 4).
   * `categoryId`: categoria OU subcategoria de `finance_categories`; `costCenterId`: centro próprio do título (vazio =
   * herda da categoria, ver `resolveEffectiveCostCenter`). Os campos antigos `category`/`costCenter` continuam valendo.
   */
  categoryId?: string;
  costCenterId?: string;
}

// ---------------------------------------------------------------------------
// Cadastros financeiros (etapa CP/CR 1): contas financeiras, centros de custo e categorias
// ---------------------------------------------------------------------------

export type FinancialAccountType = "corrente" | "poupanca" | "cartao" | "dinheiro" | "investimento" | "outro";
export type FinanceCategoryType = "receita" | "despesa";

/** Campos de arquivamento (cadastros não são excluídos: arquivar/reativar, com motivo e auditoria). */
export interface ArchiveInfo {
  archived: boolean;
  archivedAt?: string;
  archivedBy?: string;
  archiveReason?: string;
  updatedBy?: string;
}

/** Conta financeira: onde o dinheiro entra e sai. Saldo = saldo inicial + lançamentos (lançamentos: etapa 2). */
export interface FinancialAccount extends BaseEntity, ArchiveInfo {
  name: string;
  type: FinancialAccountType;
  /** Saldo na data de início do uso no INTEROS (reais, com centavos; pode ser negativo, ex.: cartão). */
  initialBalance: number;
  currency: "BRL";
  /** Dados bancários só informativos (texto livre). */
  bankName?: string;
  agency?: string;
  accountNumber?: string;
  notes?: string;
}

/** Centro de custo (negócio, cliente, unidade ou projeto). */
export interface CostCenter extends BaseEntity, ArchiveInfo {
  name: string;
  description?: string;
  /** Nome do centro no setting `contas_a_pagar.centrosDeCusto` (importação manual): mapeia `Payable.costCenter`. */
  legacyKey?: string;
}

/**
 * Categoria financeira (mesma entidade para os dois níveis): `parentId` null = categoria (nível 1, `costCenterId`
 * OBRIGATÓRIO); `parentId` = id da mãe = subcategoria (nível 2, SEM centro próprio: herda tipo e centro da mãe).
 */
export interface FinanceCategory extends BaseEntity, ArchiveInfo {
  name: string;
  type: FinanceCategoryType;
  parentId: string | null;
  costCenterId?: string;
  /** Chave da categoria no setting `contas_a_pagar.categorias` (importação manual): mapeia `Payable.category`. */
  legacyKey?: string;
  /** Mesclada em outra categoria (origem arquivada pela mesclagem). */
  mergedIntoId?: string;
}

export interface GamificationPoints extends BaseEntity {
  userId: string;
  points: number;
  reason: string;
  sourceType?: string;
  sourceId?: string;
  period: string;
}

export interface GamificationCampaign extends BaseEntity {
  name: string;
  description?: string;
  startDate: string;
  endDate: string;
  departments: DepartmentKey[];
  /** Métrica: chave do registro de KPIs ou contagem de eventos de um tipo. */
  metric: { kind: "kpi"; kpiKey: string } | { kind: "evento"; eventType: EventType };
  target: number;
  prize?: string;
  /** Valor do prêmio em R$ por ganhador (entra na Remuneração variável do mês em que a campanha termina). */
  prizeAmount?: number;
  /** Quantos ganham: os N primeiros que baterem a meta (ausente = todos que baterem). */
  prizeWinners?: number;
  participantIds: string[];
  status: "planejada" | "ativa" | "encerrada";
  ownerId: string;
}

export interface Achievement extends BaseEntity {
  userId: string;
  key: string;
  name: string;
  description?: string;
  icon?: string;
  unlockedAt: string;
}

// ---------------------------------------------------------------------------
// Workflow, gates, automações
// ---------------------------------------------------------------------------

export interface GateField {
  /** Caminho no contexto da instância (ex.: "lead.phone", "opportunity.billingData.document"). */
  path: string;
  label: string;
  type: "texto" | "numero" | "data" | "booleano" | "selecao";
  options?: string[];
}

export interface WorkflowStage {
  key: JourneyStage | string;
  name: string;
  department: DepartmentKey;
  order: number;
  description?: string;
  /** Papel padrão do responsável ao criar a etapa (usa gestor do departamento se vazio). */
  defaultAssigneeRole?: RoleKey;
  slaHours?: number;
  slaRuleKey?: string;
  gate: {
    name: string;
    requiredFields: GateField[];
    checklist: { key: string; label: string; required: boolean }[];
    requiresApproval: boolean;
    approverRole?: RoleKey;
    requiresDocuments?: boolean;
    exitCriteria: string;
  };
  autoTasks: { title: string; description?: string; dueInHours: number; priority: Priority }[];
}

export interface WorkflowTemplate extends BaseEntity {
  key: string;
  name: string;
  description?: string;
  version: number;
  published: boolean;
  stages: WorkflowStage[];
}

export interface WorkflowInstance extends BaseEntity {
  templateId: string;
  templateKey: string;
  templateVersion: number;
  clientId: string;
  clientName: string;
  title: string;
  currentStageKey: string;
  currentStepId?: string;
  status: "ativo" | "concluido" | "cancelado";
  startedAt: string;
  completedAt?: string;
  /** Referências para o gate ler campos (leadId, opportunityId, contractId, projectId...). */
  context: Record<string, string | undefined>;
  /** Valores preenchidos em gates, por etapa. */
  gateData: Record<string, Record<string, unknown>>;
}

export interface WorkflowStep extends BaseEntity {
  instanceId: string;
  clientId: string;
  clientName: string;
  templateKey: string;
  stageKey: string;
  stageName: string;
  department: DepartmentKey;
  order: number;
  status: WorkflowStepStatus;
  assigneeId?: string;
  assigneeName?: string;
  startedAt?: string;
  dueAt?: string;
  completedAt?: string;
  completedBy?: string;
  checklist: ChecklistItem[];
  fields: Record<string, unknown>;
  approval?: { requestedAt?: string; approvedAt?: string; approvedBy?: string; rejectedAt?: string; reason?: string };
  notes?: string;
  exceptionReason?: string;
  waitingClient?: { reason: string; since: string };
  slaInstanceId?: string;
  taskIds: string[];
}

export interface AutomationRule extends BaseEntity {
  name: string;
  description?: string;
  trigger: {
    type: "evento" | "agendado";
    eventType?: EventType;
    /** Frequência ("horaria" | "diaria" | "semanal"); regras antigas podem trazer expressão cron. */
    schedule?: string;
    /** Varredura nativa (src/server/automations/sweeps.ts) cuja frequência a regra agendada controla. */
    sweep?: string;
    /** Tipo de registro varrido por uma regra agendada (só registros em aberto). */
    entity?: "opportunity" | "lead" | "task" | "ticket" | "project" | "renewal" | "client";
  };
  conditions: { path: string; operator: "==" | "!=" | ">" | "<" | ">=" | "<=" | "contains" | "exists" | "older_than_hours"; value?: unknown }[];
  actions: {
    type: "criar_tarefa" | "notificar" | "mudar_status" | "iniciar_sla" | "criar_handoff" | "criar_plano_sucesso" | "webhook";
    params: Record<string, unknown>;
  }[];
  active: boolean;
  runCount: number;
  lastRunAt?: string;
  /** Última execução agendada (controle de frequência das regras agendadas). */
  lastScheduledAt?: string;
}

export interface AutomationRun extends BaseEntity {
  ruleId: string;
  ruleName: string;
  eventId?: string;
  status: "sucesso" | "erro" | "ignorada";
  detail?: string;
  ranAt: string;
  eventType?: string;
  entityType?: string;
  entityId?: string;
  clientId?: string;
  trigger?: "evento" | "agendado" | "manual";
  actions?: {
    type: AutomationRule["actions"][number]["type"];
    status: "sucesso" | "ignorada" | "erro" | "simulada";
    detail: string;
    effect?: string;
    clientId?: string;
    href?: string;
  }[];
  conditions?: { path: string; operator: AutomationRule["conditions"][number]["operator"]; expected?: unknown; actual: unknown; ok: boolean }[];
  depth?: number;
}

// ---------------------------------------------------------------------------
// Comunicação (adaptadores) e configurações
// ---------------------------------------------------------------------------

export const WHATSAPP_MEDIA_KINDS = ["image", "audio", "video", "document", "sticker"] as const;
export type WhatsappMediaKind = (typeof WHATSAPP_MEDIA_KINDS)[number];

/**
 * Arquivo de uma mensagem do WhatsApp. O conteúdo fica em stored_files (dono "conversation_media" = conversa). Recebido
 * nasce "pendente" (só o id da Meta) e vira "pronta" quando o INTEROS baixa o arquivo; a Meta apaga em 7 dias.
 */
export interface CommunicationMedia {
  kind: WhatsappMediaKind;
  status: "pendente" | "pronta" | "falha";
  /** Nome do arquivo (documento). */
  name?: string;
  mimeType?: string;
  size?: number;
  /** Id do arquivo na Meta (recebido). */
  providerId?: string;
  /** Arquivo guardado (stored_files). */
  fileId?: string;
  /** Por que o arquivo não foi baixado (mostrado ao operador). */
  error?: string;
  /** Tentativas de baixar e quando tentar de novo (também é a reserva de quem está baixando agora). */
  attempts?: number;
  nextAttemptAt?: string;
}

export interface Communication extends BaseEntity {
  clientId?: string;
  contactId?: string;
  channel: "whatsapp" | "voip" | "email" | "interno" | "instagram" | "messenger" | "telegram" | "chat";
  direction: "entrada" | "saida";
  userId?: string;
  entityType?: string;
  entityId?: string;
  body?: string;
  templateKey?: string;
  /**
   * "manual": contato feito fora do sistema (canal não conectado) e registrado à mão.
   * "simulada": legado de registros antigos; não é mais gravado.
   */
  status: "enviada" | "entregue" | "lida" | "falha" | "simulada" | "recebida" | "manual" | "nao_enviada";
  durationSeconds?: number;
  recordingUrl?: string;
  externalId?: string;
  /** WhatsApp: código de quem escreveu ou recebeu. Com ele se acha o telefone de quem deixou de mostrar o número. */
  whatsappUserId?: string;
  /** "manual" = sem provedor (registro manual); "resend" = e-mail transacional; "mock" = legado. */
  provider: "mock" | "meta" | "twilio" | "outro" | "manual" | "resend" | "telegram" | "interos";
  /** Última atualização de status vinda do provedor (webhook: entregue/lida/falha). */
  statusUpdatedAt?: string;
  /** Motivo de "falha"/"nao_enviada" (erro do provedor, opt-out, canal não conectado). */
  error?: string;
  /** Conversa da Central de Atendimento a que a mensagem pertence. */
  conversationId?: string;
  /** Telefone ou e-mail do outro lado (de quem veio ou para quem foi), como o provedor informou. */
  address?: string;
  /**
   * Texto como o cliente recebeu, cifrado (vault.ts), quando `body` leva o link do portal mascarado. O link abre o portal
   * sem senha: só aparece no chat para quem tem `comunicacao.central.link-cliente.ver`.
   */
  sealedBody?: string;
  /** Arquivo da mensagem do WhatsApp (foto, áudio, vídeo, documento, figurinha), recebido ou enviado. */
  media?: CommunicationMedia;
  /** WhatsApp: id (wamid) da mensagem que esta responde (citação). */
  replyToExternalId?: string;
  // --- Ligações (channel "voip"; fase 3 da Central) ---
  /** Resultado da ligação. Registros antigos sem o campo: deduzido de durationSeconds (ver callStatusOf). */
  callStatus?: CallStatus;
  /** Id da ligação no provedor (Twilio CallSid da ligação principal). */
  callSid?: string;
  fromNumber?: string;
  toNumber?: string;
  /** Fila do número que recebeu a ligação. */
  queueId?: string;
  /** Recado deixado no correio de voz. */
  voicemail?: boolean;
  /** Recado ouvido/tratado (correio de voz). */
  handledAt?: string;
  handledById?: string;
  /** Ligação perdida já retornada (por quem e quando). */
  returnedAt?: string;
  returnedById?: string;
  /** Gravação no provedor (o áudio é servido pelo INTEROS, com registro de acesso). */
  recordingSid?: string;
  /** A gravação foi apagada pelo prazo da política de gravação. */
  recordingDeletedAt?: string;
  /** Partes seguintes da gravação (a ligação passou para a conferência da supervisão). */
  recordingParts?: string[];
  /** Supervisão da ligação (fase 4): a ligação vira conferência para o gerente ouvir, sussurrar ou entrar. */
  monitor?: CallMonitor;
}

export const CALL_MONITOR_MODES = ["ouvir", "sussurrar", "intervir"] as const;
export type CallMonitorMode = (typeof CALL_MONITOR_MODES)[number];

export interface CallMonitor {
  /** Nome da conferência no provedor. */
  conference: string;
  /** movendo = as pernas estão entrando na conferência; ativa = em conferência; encerrada = ligação terminou. */
  state: "movendo" | "ativa" | "encerrada";
  supervisorId: string;
  supervisorName: string;
  mode: CallMonitorMode;
  since: string;
  /** Perna do atendente (quem recebe o sussurro). */
  agentLegSid: string;
  /** Perna do gerente na conferência (enquanto está nela). */
  supervisorCallSid?: string;
  /** Quando a ligação passou para a conferência e quanto já tinha durado antes. */
  movedAt?: string;
  partialSeconds?: number;
}

export const CALL_STATUSES = ["em_andamento", "atendida", "perdida", "sem_resposta", "ocupado", "falha"] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

// ---------------------------------------------------------------------------
// Central de Atendimento (módulo Comunicação)
// ---------------------------------------------------------------------------

export const CONVERSATION_CHANNELS = ["whatsapp", "email", "instagram", "messenger", "telegram", "chat"] as const;
export type ConversationChannel = (typeof CONVERSATION_CHANNELS)[number];

/**
 * nova: acabou de chegar, ainda sem fila decidida · na_fila: esperando operador · em_atendimento: com responsável ·
 * aguardando_cliente: a equipe respondeu e espera o cliente · encerrada.
 */
export const CONVERSATION_STATUSES = ["nova", "na_fila", "em_atendimento", "aguardando_cliente", "encerrada"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

/** Quem é o contato, pela identificação única (telefone/e-mail). */
export type ConversationIdentity = "cliente" | "lead" | "desconhecido";

export interface Conversation extends BaseEntity {
  /** Número de exibição (AT-AAAA-NNNN). */
  number: string;
  channel: ConversationChannel;
  status: ConversationStatus;
  /** Chave canônica do contato (telefone sem DDI e sem o 9 extra, ou e-mail minúsculo). Ver src/domain/phone.ts. */
  contactKey: string;
  /** Para onde vai a resposta: telefone, e-mail ou o código da pessoa no canal (no WhatsApp, só sem telefone). */
  address: string;
  /** Nome que a pessoa usa no canal (perfil do WhatsApp), quando não identificada. */
  displayName?: string;
  /** Nome de usuário no WhatsApp, sem o "@". */
  username?: string;
  identity: ConversationIdentity;
  /**
   * Telefone/e-mail de mais de um cliente (ex.: o contador de vários): quantos eram quando a conversa abriu. Ela chega
   * sem cliente e o atendente escolhe em «Quem é?» (src/server/conversations/identity.ts).
   */
  sharedClientCount?: number;
  clientId?: string;
  contactId?: string;
  leadId?: string;
  queueId?: string;
  assigneeId?: string;
  /** Chamado ligado à conversa (aberto a partir dela ou já aberto quando ela começou). */
  ticketId?: string;
  openedAt: string;
  lastMessageAt: string;
  lastMessagePreview?: string;
  lastMessageDirection?: "entrada" | "saida";
  /** Última mensagem do cliente: abre a janela de 24 h do WhatsApp. */
  lastInboundAt?: string;
  lastOutboundAt?: string;
  /** Primeira resposta humana. */
  firstResponseAt?: string;
  /** A última mensagem é do cliente e ninguém respondeu ainda. */
  awaitingReply: boolean;
  assignedAt?: string;
  slaInstanceId?: string;
  closedAt?: string;
  closedById?: string;
  closeReason?: ConversationCloseReason;
  closeSummary?: string;
  /** Quantas vezes a conversa foi transferida. */
  transfers?: number;
  /** Desde quando espera na fila atual (transbordo e aviso de posição). */
  queuedAt?: string;
  /** Menu de boas-vindas enviado; a próxima resposta do cliente escolhe a fila. */
  menuPending?: boolean;
  menuAttempts?: number;
  /** Última vez que cada mensagem automática foi enviada nesta conversa. */
  autoSentAt?: Partial<Record<AutoMessageKind, string>>;
  /** E-mail: assunto da conversa (o da primeira mensagem); as respostas saem com «Re: <assunto>». */
  subject?: string;
  /** E-mail: Message-ID da última mensagem do cliente (a resposta sai «em resposta a» ela e cai na mesma conversa dele). */
  lastInboundMessageId?: string;
  /** Reaberta a partir do histórico. */
  reopenedAt?: string;
  reopenCount?: number;
  /** Escalada pelo gerente (prioridade): vai para o topo da lista e da fila. */
  escalatedAt?: string;
  escalatedById?: string;
}

/** Acesso a gravação de ligação: quem ouviu ou baixou, quando e por quê (política de gravação). */
export interface RecordingAccessLog extends BaseEntity {
  userId: string;
  communicationId: string;
  action: "ouvir" | "baixar";
  reason?: string;
  at: string;
}

/** Por que o WhatsApp da Meta parou de enviar (regras e textos em src/domain/whatsapp-health.ts). */
export interface WhatsappProblem {
  kind: "token" | "permissao" | "bloqueio" | "registro" | "nome" | "numero" | "conta" | "pagamento";
  /** Só a mensagem que a empresa manda primeiro (modelo) está parada: a resposta nas 24 h sai. */
  templatesOnly?: boolean;
  at: string;
}

/** Canal conectado pela tela. O token nunca sai do servidor e fica cifrado (src/server/integrations/vault.ts). */
export interface ChannelConnection extends BaseEntity {
  kind: "meta" | "meta_pendente" | "telegram" | "whatsapp";
  /** Meta: página do Facebook (Messenger) e a conta do Instagram ligada a ela. */
  pageId?: string;
  pageName?: string;
  instagramId?: string;
  instagramUsername?: string;
  /** Telegram: o bot. */
  botId?: string;
  botUsername?: string;
  /** WhatsApp (src/server/integrations/whatsapp-credentials.ts): os dados da Meta digitados na tela. */
  label?: string;
  displayPhone?: string;
  /** App da Meta que recebe (o que tem o webhook). */
  appId?: string;
  businessAccountId?: string;
  phoneNumberId?: string;
  verifyTokenSealed?: string;
  paused?: boolean;
  /** WhatsApp: ausente enquanto a Meta não aponta problema. */
  problem?: WhatsappProblem;
  /**
   * Token cifrado (página da Meta, bot do Telegram ou WhatsApp); meta_pendente: lista de páginas cifrada. Só falta no
   * WhatsApp preenchido em partes.
   */
  tokenSealed?: string;
  /** Segredo cifrado: o que o Telegram manda em cada aviso, ou o App Secret do WhatsApp. */
  secretSealed?: string;
  /** meta_pendente: validade da escolha da página. */
  expiresAt?: string;
  connectedAt: string;
  connectedById: string;
  connectedByName: string;
}

/** Visitante do chat do site: sessão anônima (o token assinado guarda o id) e o que ele informou. */
export interface ChatVisitor extends BaseEntity {
  name: string;
  email?: string;
  phone?: string;
  /** Hash do IP (limite de novas sessões por hora; o IP em si não é gravado). */
  ipHash: string;
  /** Página do site onde começou a conversa. */
  pageUrl?: string;
  lastMessageAt?: string;
  /** Limite de mensagens por minuto. */
  windowStart?: string;
  windowCount?: number;
}

export const REPORT_SCHEDULE_FREQUENCIES = ["diaria", "semanal", "mensal"] as const;
export type ReportScheduleFrequency = (typeof REPORT_SCHEDULE_FREQUENCIES)[number];
export const REPORT_SCHEDULE_PERIODS = ["ontem", "ultimos_7", "semana_anterior", "mes_atual", "mes_anterior", "ultimos_3_meses", "ultimos_6_meses", "atual"] as const;
export type ReportSchedulePeriod = (typeof REPORT_SCHEDULE_PERIODS)[number];

/** Envio agendado de um relatório por e-mail para pessoas do INTEROS (cada uma recebe com o próprio acesso). */
export interface ReportSchedule extends BaseEntity {
  reportKey: string;
  ownerId: string;
  recipientIds: string[];
  /** Filtros fixos do relatório (colaborador, status, cliente…); o período vem de `period`. */
  filters: Record<string, string>;
  period: ReportSchedulePeriod;
  format: "xlsx" | "pdf" | "csv";
  frequency: ReportScheduleFrequency;
  /** Semanal: dia da semana (0 = domingo). */
  weekday?: number;
  /** Mensal: dia do mês (1 a 28). */
  monthDay?: number;
  /** Hora do envio (horário de Brasília). */
  hour: number;
  active: boolean;
  nextRunAt: string;
  lastRunAt?: string;
  lastOk?: boolean;
  lastResult?: string;
}

/** Registro de supervisão: quem acompanhou, sussurrou, assumiu ou escalou qual conversa, e por quanto tempo. */
export interface SupervisionLog extends BaseEntity {
  supervisorId: string;
  operatorId?: string;
  /** Conversa digital supervisionada (ou communicationId, quando é ligação). */
  conversationId?: string;
  communicationId?: string;
  action: "acompanhar" | "sussurro" | "assumir" | "transferir" | "escalar" | "ligacao_ouvir" | "ligacao_sussurrar" | "ligacao_intervir";
  startedAt: string;
  /** Acompanhar: última vez que a tela do gerente estava aberta na conversa. */
  endedAt?: string;
  detail?: string;
}

export const AUTO_MESSAGE_KINDS = ["menu", "foraDoHorario", "encerramento", "aguardandoFila", "lembrete", "encerramentoSemResposta"] as const;
export type AutoMessageKind = (typeof AUTO_MESSAGE_KINDS)[number];

export const CONVERSATION_CLOSE_REASONS = ["resolvida", "virou_chamado", "proposta_enviada", "sem_resposta", "engano"] as const;
export type ConversationCloseReason = (typeof CONVERSATION_CLOSE_REASONS)[number];

export const QUEUE_STRATEGIES = ["menor_carga", "rodizio", "responsavel_primeiro", "manual"] as const;
export type QueueStrategy = (typeof QUEUE_STRATEGIES)[number];

export interface ServiceQueue extends BaseEntity {
  name: string;
  department: DepartmentKey;
  channels: ConversationChannel[];
  /** Operadores (usuários do INTEROS). */
  memberIds: string[];
  strategy: QueueStrategy;
  /** Conversas abertas por operador ao mesmo tempo. */
  maxConcurrent: number;
  /** Regra de SLA (sla_rules.key) aplicada às conversas da fila. Sem regra = sem SLA. */
  slaRuleKey?: string;
  /** Sem operador por `overflowAfterMinutes`, a conversa vai para esta fila. */
  overflowQueueId?: string;
  overflowAfterMinutes?: number;
  /** Fila de destino quando nada mais se aplica (há exatamente uma). */
  isDefault?: boolean;
  /** Ponteiro do rodízio (último operador escolhido). */
  lastAssignedId?: string;
  active: boolean;
  order: number;
}

export type ChannelEventResult = "processado" | "duplicado" | "ignorado" | "falha" | "recusado";

/** Registro técnico de um aviso do provedor (mensagem, status de entrega, assinatura inválida, erro de envio). */
export interface ChannelEvent extends BaseEntity {
  /** "voz" = telefonia (avisos da Twilio). */
  channel: ConversationChannel | "voz";
  kind: "mensagem_recebida" | "status" | "envio" | "autenticacao";
  result: ChannelEventResult;
  /** Explicação em português do que aconteceu. */
  detail: string;
  externalId?: string;
  /** Contato mascarado (nunca o número completo). */
  contactMasked?: string;
  conversationId?: string;
  communicationId?: string;
  /** Código de erro do provedor (ex.: 131047 da Meta). */
  providerCode?: string;
  durationMs?: number;
  occurredAt: string;
}

export const TEMPLATE_STATUSES = ["aprovado", "em_analise", "rejeitado", "pausado", "desativado", "rascunho"] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];
export const TEMPLATE_CATEGORIES = ["utilidade", "marketing"] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];
/** Onde o modelo pode ser usado: conversa da Central ou cobrança (régua/Financeiro). */
export const TEMPLATE_CONTEXTS = ["conversa", "cobranca"] as const;
export type TemplateContext = (typeof TEMPLATE_CONTEXTS)[number];

/** Modelo de mensagem do WhatsApp (a única forma de escrever fora da janela de 24 h). */
export interface MessageTemplate extends BaseEntity {
  /** Nome técnico na Meta (minúsculas, números e _). */
  name: string;
  /** Idioma na Meta (ex.: pt_BR). */
  language: string;
  category: TemplateCategory;
  status: TemplateStatus;
  /** Corpo com {{1}}, {{2}}… */
  body: string;
  /** Boletos em lote: o corpo como o INTEROS mandou para análise (a leitura da Meta não mexe nele). */
  sentBody?: string;
  /** Boletos em lote: o texto da tela que gerou o corpo, com {chave} no lugar de {{n}}. */
  sourceText?: string;
  footer?: string;
  /** Cabeçalho na Meta, em minúsculas: "text", "document", "image", "video". Com arquivo, o envio precisa levar um. */
  header?: string;
  buttons?: { type: string; text: string; url?: string }[];
  /** Variável do INTEROS que preenche cada {{n}}, na ordem (chaves de src/domain/message-variables.ts). */
  variables: string[];
  context: TemplateContext;
  rejectedReason?: string;
  /** Qualidade informada pela Meta (GREEN, YELLOW, RED). */
  quality?: string;
  metaId?: string;
  syncedAt?: string;
}

/** Resposta rápida: o operador digita «/atalho» e o texto vem com as variáveis preenchidas. */
export interface QuickReply extends BaseEntity {
  /** Sem a barra: "segunda-via". */
  shortcut: string;
  body: string;
  /** Só para quem atende esta fila; ausente = toda a empresa. */
  queueId?: string;
  active: boolean;
  usageCount?: number;
}

export interface Settings extends BaseEntity {
  key: string;
  value: Record<string, unknown>;
  description?: string;
}

/** Contador de numeração (coleção `counters`): último número emitido para prefixo + ano. */
export interface Counter extends BaseEntity {
  prefix: string;
  year?: string;
  value: number;
}

/** Usuário autenticado com dados de sessão. */
export interface CurrentUser extends User {
  isAdmin: boolean;
  isManager: boolean;
  isDirector: boolean;
  /** Permissões efetivas (catálogo + perfil + exceções + módulos ativos), resolvidas em getCurrentUser. */
  permissions: EffectivePermissions;
  /**
   * Trava de sessão em vigor (src/server/auth/session-lock.ts): presente, em produção, em toda sessão que não veio
   * de um login verificado — acesso rápido, ou cookie anterior à marca (`sessao-antiga`). `keys` = o que o perfil
   * concede e esta sessão não pode usar (já fora de `permissions`). Ausente em login verificado e em CurrentUser
   * montado para outra pessoa.
   */
  sessionLock?: { reason: "acesso-rapido" | "sessao-antiga"; keys: ReadonlySet<PermissionKey> };
}

// ---------------------------------------------------------------------------
// Estoque de equipamentos (fase 2 do circuito hardware; regras em src/domain/stock.ts)
// ---------------------------------------------------------------------------

export interface StockItem extends BaseEntity {
  name: string;
  /** Código interno (SKU). */
  sku?: string;
  manufacturer?: string;
  model?: string;
  /** Unidade de medida exibida (padrão "un"). */
  unit: string;
  /** Exige número de série em cada unidade (entrada, saída e devolução). */
  serialControlled: boolean;
  origin: StockOrigin;
  /** Estoque mínimo: abaixo dele (disponível) o responsável é avisado. 0 = sem mínimo. */
  minQuantity: number;
  /** Produtos vendidos que usam este item (e quantas unidades por produto): a assinatura reserva por eles. */
  products: StockProductLink[];
  onHand: number;
  reserved: number;
  avgCost: number;
  location?: string;
  notes?: string;
  active: boolean;
  /** Aviso de mínimo já enviado (limpo quando o disponível volta ao mínimo). */
  lowStockAlertAt?: string;
  createdBy: string;
}

export interface StockMovement extends BaseEntity {
  itemId: string;
  itemName: string;
  type: StockMovementType;
  /** Unidades movimentadas (sempre positiva; no ajuste, o sinal está em `delta`). */
  quantity: number;
  /** Ajuste: + entrou, − saiu. */
  delta?: number;
  /** Custo unitário (entrada; nas saídas, o custo médio do momento). */
  unitCost?: number;
  onHandAfter: number;
  reservedAfter: number;
  avgCostAfter: number;
  serials?: string[];
  reservationId?: string;
  contractId?: string;
  contractNumber?: string;
  clientId?: string;
  clientName?: string;
  /** Documento de referência (NF de compra, pedido, romaneio). */
  document?: string;
  supplier?: string;
  reason?: string;
  /** Entrada vinda do recebimento de um pedido de compra. */
  purchaseOrderId?: string;
  purchaseOrderNumber?: string;
  /** Movimento gerado pelo sistema (assinatura/cancelamento de contrato, entrada que preencheu reservas). */
  automatic?: boolean;
  createdBy: string;
  createdByName?: string;
}

export interface StockSerial extends BaseEntity {
  itemId: string;
  itemName: string;
  serial: string;
  status: StockSerialStatus;
  contractId?: string;
  contractNumber?: string;
  clientId?: string;
  clientName?: string;
  reservationId?: string;
  unitCost?: number;
  enteredAt: string;
  deliveredAt?: string;
  returnedAt?: string;
  writtenOffAt?: string;
  writeOffReason?: string;
}

export interface StockReservation extends BaseEntity {
  itemId: string;
  itemName: string;
  contractId: string;
  contractNumber: string;
  clientId: string;
  clientName: string;
  origin: StockOrigin;
  /** Pedida pelo contrato. */
  quantity: number;
  /** Separada do estoque (ainda não saiu). */
  reserved: number;
  /** Já saiu para o cliente. */
  delivered: number;
  /** Voltou depois do cancelamento. */
  returned?: number;
  status: "ativa" | "atendida" | "cancelada";
  source: "contrato" | "manual";
  cancelledAt?: string;
  cancelReason?: string;
  createdBy: string;
  createdByName?: string;
}

// ---------------------------------------------------------------------------
// Compras (fase 3 do circuito hardware; regras em src/domain/purchases.ts)
// ---------------------------------------------------------------------------

export interface PurchaseHistoryEntry {
  at: string;
  by: string;
  byName?: string;
  action: string;
  from?: PurchaseStatus;
  to?: PurchaseStatus;
  reason?: string;
}

export interface PurchaseOrder extends BaseEntity {
  /** PC-AAAA-NNNN. */
  number: string;
  supplierId?: string;
  supplierName: string;
  status: PurchaseStatus;
  lines: PurchaseLine[];
  total: number;
  /** Previsão de chegada (AAAA-MM-DD). */
  expectedAt?: string;
  /** Prazo de pagamento (dias depois do recebimento) e parcelas do título. */
  paymentDays: number;
  installments: number;
  notes?: string;
  /** O pedido exigiu aprovação (valor acima do limite configurado quando foi enviado). */
  approvalRequired?: boolean;
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: string;
  rejectedReason?: string;
  cancelledAt?: string;
  cancelReason?: string;
  history: PurchaseHistoryEntry[];
  createdBy: string;
  createdByName?: string;
}

export interface PurchaseReceiptLine {
  itemId: string;
  itemName: string;
  quantity: number;
  unitCost: number;
  serials?: string[];
  /** Entrada feita no estoque (movimento). */
  movementId?: string;
  error?: string;
}

export interface PurchaseReceipt extends BaseEntity {
  orderId: string;
  orderNumber: string;
  supplierName: string;
  receivedAt: string;
  /** NF do fornecedor. */
  document?: string;
  lines: PurchaseReceiptLine[];
  amount: number;
  status: "processando" | "concluido" | "com_erro";
  payableId?: string;
  payableCode?: string;
  payableError?: string;
  createdBy: string;
  createdByName?: string;
}

