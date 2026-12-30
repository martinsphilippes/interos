/**
 * Portal do Contador — registro único dos submódulos (ativação comercial por escritório) e dos grupos do menu.
 * Puro. Desenho em docs/portal-contador/03-especificacao.md, seção 2.
 *
 * - Cada tela do módulo `contador` do catálogo declara a que submódulo pertence (`ScreenDef.submodule`).
 * - O escritório guarda a lista dos ligados (`PartnerOffice.submodules`); o resolvedor nega as telas dos desligados
 *   (origem "submodulo-inativo"), o menu as esconde e os registros continuam gravados.
 * - Dependência é explícita: um submódulo ligado cuja dependência está desligada conta como desligado.
 */

export const PORTAL_SUBMODULE_KEYS = [
  "escritorio",
  "meus-clientes",
  "tarefas",
  "documentos",
  "app-cliente",
  "conversas",
  "xml",
  "carteira",
  "licencas",
  "comissoes",
  "notas",
  "notas-dados",
  "acesso-delegado",
  "certificados",
  "vendas",
  "financeiro-escritorio",
  "assistente",
] as const;
export type PortalSubmoduleKey = (typeof PORTAL_SUBMODULE_KEYS)[number];

/** Base do portal: sempre ligado (Visão geral, Perfil, Equipe); não aparece como interruptor. */
export const BASE_SUBMODULE: PortalSubmoduleKey = "escritorio";

/** Situação de construção (o que a interface diz quando o submódulo ainda não está pronto). */
export type SubmoduleStage = "disponivel" | "em-construcao";

export interface PortalSubmoduleDef {
  readonly key: PortalSubmoduleKey;
  readonly label: string;
  readonly description: string;
  readonly icon: string;
  /** Submódulos que precisam estar ligados para este valer. */
  readonly dependsOn: readonly PortalSubmoduleKey[];
  /** Ligado ao criar um escritório. */
  readonly defaultEnabled: boolean;
  readonly stage: SubmoduleStage;
  /** O que falta de fora para o submódulo ter dados (exibido na administração). */
  readonly externalDependency?: string;
}

export const PORTAL_SUBMODULES: readonly PortalSubmoduleDef[] = [
  {
    key: "escritorio",
    label: "Meu escritório",
    description: "Visão geral, perfil e equipe do escritório. Sempre ligado.",
    icon: "Building2",
    dependsOn: [],
    defaultEnabled: true,
    stage: "disponivel",
  },
  {
    key: "meus-clientes",
    label: "Meus clientes",
    description: "Base própria de clientes do escritório, com importação por planilha. É a base dos módulos de trabalho; a Intercert não a vê.",
    icon: "ContactRound",
    dependsOn: ["escritorio"],
    defaultEnabled: true,
    stage: "disponivel",
  },
  {
    key: "tarefas",
    label: "TaskInter",
    description: "Tarefas e rotinas do escritório: prazos calculados, um responsável por etapa, calendário e quadro da equipe. Vendido à parte.",
    icon: "ListChecks",
    dependsOn: ["meus-clientes"],
    defaultEnabled: false,
    stage: "disponivel",
  },
  {
    key: "documentos",
    label: "DriveInter",
    description: "Arquivos do escritório por cliente, pasta e mês: reconhece o lugar pelo nome, mostra de quem falta documento e manda o link ao cliente. Vendido à parte.",
    icon: "FolderOpen",
    dependsOn: ["meus-clientes"],
    defaultEnabled: false,
    stage: "disponivel",
  },
  {
    key: "app-cliente",
    label: "AppInter",
    description: "App do cliente final com a marca do escritório: ele recebe guias e documentos, manda o que foi pedido e abre solicitações, sem senha. Vendido à parte.",
    icon: "Smartphone",
    dependsOn: ["documentos"],
    defaultEnabled: false,
    stage: "disponivel",
  },
  {
    key: "conversas",
    label: "ConnectInter",
    description: "O WhatsApp do escritório atendido pela equipe inteira, com o mesmo número: cada conversa com dono e cliente, e as guias do mês mandadas de uma vez. O escritório paga as mensagens direto à Meta. A quantidade de números é ajustável na ficha do escritório. Vendido à parte.",
    icon: "MessagesSquare",
    dependsOn: ["documentos"],
    defaultEnabled: false,
    stage: "disponivel",
    externalDependency: "Aplicativo da Intercert aprovado na Meta (CONNECTINTER_META_… na Vercel).",
  },
  {
    key: "xml",
    label: "XMLInter",
    description: "XML das notas dos clientes do escritório: importa tudo de uma vez, separa por cliente e mês, mostra os números que faltam e exporta para o sistema contábil. Tem limite de notas guardadas, ajustável na ficha do escritório. Vendido à parte.",
    icon: "ReceiptText",
    dependsOn: ["meus-clientes"],
    defaultEnabled: false,
    stage: "disponivel",
  },
  {
    key: "carteira",
    label: "Carteira de clientes",
    description: "Clientes vinculados ao escritório, com as categorias autorizadas (consulta). Cadastro, importação e indicações chegam depois.",
    icon: "Briefcase",
    dependsOn: ["escritorio"],
    defaultEnabled: true,
    stage: "disponivel",
  },
  {
    key: "licencas",
    label: "Licenças",
    description: "Licenças dos clientes da carteira: ativas, a vencer, vencidas e suspensas, por sistema, pela vigência do contrato.",
    icon: "KeyRound",
    dependsOn: ["carteira"],
    defaultEnabled: true,
    stage: "disponivel",
  },
  {
    key: "comissoes",
    label: "Minhas comissões",
    description: "Comissões do escritório pelas indicações que viraram venda: previstas, a receber e pagas. Certificação entra com a decisão D1.",
    icon: "HandCoins",
    dependsOn: ["carteira"],
    defaultEnabled: false,
    stage: "disponivel",
  },
  {
    key: "notas",
    label: "Notas: venda e gestão",
    description: "Planos liberados, clientes do Notas, venda de planos e painel financeiro do escritório.",
    icon: "FileText",
    dependsOn: ["carteira"],
    defaultEnabled: false,
    stage: "em-construcao",
    externalDependency: "Definição do Notas (D9) e do provedor de pagamento (D10).",
  },
  {
    key: "notas-dados",
    label: "Notas: dados dos clientes",
    description: "Notas fiscais, XMLs, DRE e financeiro dos clientes, só com a categoria autorizada no vínculo.",
    icon: "FileSpreadsheet",
    dependsOn: ["carteira"],
    defaultEnabled: false,
    stage: "em-construcao",
    externalDependency: "Rotas novas do ERP (fichas P1 a P4 e P8 em docs/portal-contador/contrato-erp-contabil.md).",
  },
  {
    key: "acesso-delegado",
    label: "Acessar como cliente",
    description: "Sessão curta e auditada na empresa do cliente, sem a senha dele.",
    icon: "LogIn",
    dependsOn: ["notas"],
    defaultEnabled: false,
    stage: "em-construcao",
    externalDependency: "Sessão delegada no ERP (ficha P6).",
  },
  {
    key: "certificados",
    label: "Certificado digital",
    description: "Venda de certificado digital pelo escritório e os pedidos e validades da carteira (seção 7.7; D1).",
    icon: "BadgeCheck",
    dependsOn: ["carteira"],
    defaultEnabled: false,
    stage: "disponivel",
  },
  {
    key: "vendas",
    label: "Venda de sistemas",
    description: "Venda de pacotes do ERP Intercert aos clientes da carteira e a novos clientes: o contrato vai para a assinatura do cliente e a comissão é do escritório (seção 7.9; D9).",
    icon: "ShoppingCart",
    dependsOn: ["carteira"],
    defaultEnabled: false,
    stage: "disponivel",
  },
  {
    key: "financeiro-escritorio",
    label: "Financeiro do escritório",
    description: "Contas a receber e a pagar do próprio escritório: honorários de cada cliente, cobrança com Pix, saldo e resultado do mês. Vendido à parte.",
    icon: "Wallet",
    dependsOn: ["meus-clientes"],
    defaultEnabled: false,
    stage: "disponivel",
  },
  {
    key: "assistente",
    label: "Assistente de IA",
    description: "Dúvidas fiscais, contábeis e de departamento pessoal respondidas na hora, com o link da fonte oficial. Tem limite de perguntas por mês, ajustável na ficha do escritório.",
    icon: "Sparkles",
    dependsOn: ["escritorio"],
    defaultEnabled: false,
    stage: "disponivel",
    externalDependency: "Chave da API da Anthropic na Vercel (ANTHROPIC_API_KEY).",
  },
];

export const SUBMODULE_BY_KEY: ReadonlyMap<PortalSubmoduleKey, PortalSubmoduleDef> = new Map(PORTAL_SUBMODULES.map((s) => [s.key, s]));

export function isPortalSubmoduleKey(value: unknown): value is PortalSubmoduleKey {
  return typeof value === "string" && (PORTAL_SUBMODULE_KEYS as readonly string[]).includes(value);
}

/**
 * Submódulos que valem para o escritório: os conhecidos da lista gravada, mais a base, menos os que dependem de um
 * submódulo desligado (repetido até estabilizar). Lista gravada ausente ou inválida = só a base (falha fechada).
 */
export function effectiveSubmodules(stored: unknown): Set<PortalSubmoduleKey> {
  const list = Array.isArray(stored) ? stored : [];
  const on = new Set<PortalSubmoduleKey>(list.filter(isPortalSubmoduleKey));
  on.add(BASE_SUBMODULE);
  let changed = true;
  while (changed) {
    changed = false;
    for (const key of [...on]) {
      const def = SUBMODULE_BY_KEY.get(key);
      if (def && def.dependsOn.some((d) => !on.has(d))) {
        on.delete(key);
        changed = true;
      }
    }
  }
  return on;
}

/** Submódulos que caem junto quando `key` é desligado (dependentes diretos e indiretos). */
export function dependentsOf(key: PortalSubmoduleKey): PortalSubmoduleKey[] {
  const out = new Set<PortalSubmoduleKey>();
  const visit = (k: PortalSubmoduleKey) => {
    for (const s of PORTAL_SUBMODULES) if (s.dependsOn.includes(k) && !out.has(s.key)) {
      out.add(s.key);
      visit(s.key);
    }
  };
  visit(key);
  return [...out];
}

/** Submódulos ligados por padrão num escritório novo. */
export function defaultSubmodules(): PortalSubmoduleKey[] {
  return PORTAL_SUBMODULES.filter((s) => s.defaultEnabled).map((s) => s.key);
}

/** Grupos do menu do portal, na ordem. */
export const PORTAL_NAV_GROUPS = ["trabalho", "escritorio", "certificados", "notas", "configuracoes"] as const;
export type PortalNavGroup = (typeof PORTAL_NAV_GROUPS)[number];

export const PORTAL_NAV_GROUP_LABELS: Record<PortalNavGroup, string> = {
  trabalho: "Trabalho",
  escritorio: "Meu escritório",
  certificados: "Certificado digital",
  notas: "Notas",
  configuracoes: "Configurações",
};
