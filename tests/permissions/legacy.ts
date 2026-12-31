/**
 * Oráculo da equivalência T0: cópia CONGELADA dos predicados de acesso como estavam antes do catálogo (commit
 * 7a885f5). Não importe estas funções no código da aplicação — elas existem só para provar que as regras padrão do
 * catálogo reproduzem o comportamento anterior.
 */
import type { DepartmentKey, RoleKey } from "@/domain/constants";
import { LEGACY_MOBILE_NAV as MOBILE_NAV, LEGACY_NAVIGATION as NAVIGATION, LEGACY_QUICK_ACTIONS as QUICK_ACTIONS } from "./legacy-navigation";
import { REPORT_DEFINITIONS, type ReportKey } from "@/server/reports/definitions";

/**
 * Módulos criados DEPOIS do catálogo (não existiam no commit congelado): não têm comportamento anterior para comparar.
 * O T0 compara só o que já existia; as regras padrão destes módulos são provadas nos testes próprios
 * (tests/permissions/comunicacao.test.ts; Portal do Contador, só do público parceiro: tests/portal-contador/).
 */
export const MODULES_AFTER_T0: readonly string[] = ["comunicacao", "contador"];

/** Chaves avulsas criadas depois do T0 em módulos antigos (provadas em comunicacao.test.ts e assinatura.test.ts). */
export const KEYS_AFTER_T0: readonly string[] = [
  "gestao.relatorios.agendar",
  // Assinatura eletrônica (Clicksign): abas novas de Financeiro › Assinaturas.
  "financeiro.assinaturas.entrada.ver",
  "financeiro.assinaturas.modelos.ver",
  "financeiro.assinaturas.configuracao.ver",
  "financeiro.assinaturas.entrada.vincular",
  "financeiro.assinaturas.modelos.editar",
  "financeiro.assinaturas.configuracao.editar",
  "financeiro.assinaturas.configuracao.testar",
  // Faturamento (notas fiscais): tela nova de Financeiro (item novo no menu, depois de Cobranças).
  "financeiro.carnes.ver",
  "financeiro.faturamento.ver",
  "financeiro.faturamento.configuracao.ver",
  "financeiro.faturamento.registrar",
  "financeiro.faturamento.enviar",
  "financeiro.faturamento.cancelar",
  "financeiro.faturamento.dispensar",
  "financeiro.faturamento.dados.consultar",
  "financeiro.faturamento.arquivos.baixar",
  "financeiro.faturamento.configuracao.editar",
  // Estoque de equipamentos: tela nova de Operação (item novo no menu, depois de SLA).
  "operacao.estoque.ver",
  "operacao.estoque.custos.ver",
  "operacao.estoque.configuracao.ver",
  "operacao.estoque.itens.editar",
  "operacao.estoque.entrada.registrar",
  "operacao.estoque.saida.registrar",
  "operacao.estoque.reservas.gerenciar",
  "operacao.estoque.ajustar",
  "operacao.estoque.configuracao.editar",
  // Compras: tela nova de Operação (item novo no menu, depois de Estoque).
  "operacao.compras.ver",
  "operacao.compras.configuracao.ver",
  "operacao.compras.pedidos.editar",
  "operacao.compras.aprovar",
  "operacao.compras.receber",
  "operacao.compras.configuracao.editar",
  // Comprovantes do consentimento LGPD (Marketing › Leads): anexar (todos com o módulo) e remover (gestores).
  "marketing.leads.consentimento.anexar",
  "marketing.leads.consentimento.remover",
  // Documentos do cliente enviados ao INTEROS (Clientes 360º › Documentos): remover de qualquer pessoa (gestores).
  "operacao.clientes.documentos.remover",
  // Módulos do ERP Intercert por empresa (Clientes 360º › Módulos ERP) e a integração em Administração › Integrações.
  "operacao.clientes.erp.ver",
  "operacao.clientes.erp-historico.ver",
  "operacao.clientes.erp-torre.ver",
  "operacao.clientes.erp.alterar",
  "operacao.clientes.erp.aprovar",
  "operacao.clientes.erp.provisionar",
  // Documentos do cliente: editar nome e categoria de qualquer documento da aba.
  "operacao.clientes.documentos.editar",
  // Gestão de Produtos (fases 7 e 8): abas Módulos, Pacotes e Simulador em Administração › Produtos.
  "admin.produtos.modulos.ver",
  "admin.produtos.pacotes.ver",
  "admin.produtos.simulador.ver",
  "admin.produtos.modulos.editar",
  "admin.produtos.modulos.precificar",
  "admin.produtos.pacotes.editar",
  "admin.integracoes.erp-catalogo",
  "admin.integracoes.erp-reprocessar",
  "admin.integracoes.erp-testar",
  // Administração › Empresas ERP: lista central das empresas vinculadas ao ERP (tela nova, item novo no menu).
  "admin.empresas-erp",
  // Administração › Parceiros: escritórios do Portal do Contador (tela nova, item novo no menu; só administrador).
  "admin.parceiros",
  "admin.parceiros.ver",
  "admin.parceiros.criar",
  "admin.parceiros.editar",
  "admin.parceiros.submodulos.editar",
  "admin.parceiros.equipe.convidar",
  "admin.parceiros.equipe.editar",
  "admin.parceiros.equipe.desligar",
  "admin.parceiros.carteira.editar",
  "admin.parceiros.solicitacoes.decidir",
  // Certificados digitais (seção 7.6): tela nova de Operação (item novo no menu, depois de Compras); regras provadas em
  // tests/certificates/certificates.test.ts.
  "operacao.certificados.ver",
  "operacao.certificados.vender",
  "operacao.certificados.agendar",
  "operacao.certificados.emitir",
  "operacao.certificados.cancelar",
  // Ponto eletrônico (integração PontoGO, docs/integracao-ponto.md): tela nova do CS (item novo no menu, depois de
  // Churn), só leitura; a configuração é de gestores. Regras provadas em tests/ponto/ponto.test.ts.
  "cs.ponto.ver",
  "cs.ponto.configuracao.ver",
  // Comissões v3: simulador e reaplicação retroativa das regras; Remuneração variável (tela nova de Financeiro, item
  // novo no menu depois de Comissões); planos comerciais (seção nova em Administração › Produtos).
  "financeiro.comissoes.regras.simular",
  "financeiro.comissoes.regras.reaplicar",
  "financeiro.remuneracao-variavel.ver",
  "financeiro.remuneracao-variavel.fechar",
  "admin.produtos.planos.ver",
  "admin.produtos.planos.criar",
  "admin.produtos.planos.editar",
  "admin.produtos.planos.ativar",
];

/** Rotas de telas novas em módulos antigos (itens de menu criados depois do T0). */
export const HREFS_AFTER_T0: readonly string[] = ["/financeiro/carnes", "/financeiro/faturamento", "/estoque", "/compras", "/admin/empresas-erp", "/admin/parceiros", "/certificados", "/cs/ponto", "/financeiro/remuneracao-variavel"];

/** A chave (ou tela) pertence a um módulo criado depois do T0 (ou é uma chave nova)? */
export function isAfterT0Key(key: string): boolean {
  return MODULES_AFTER_T0.includes(key.split(".")[0]) || KEYS_AFTER_T0.includes(key);
}

/** O href é de uma tela de módulo criado depois do T0? (prefixo da rota = módulo) */
export function isAfterT0Href(href: string): boolean {
  if (HREFS_AFTER_T0.some((h) => href === h || href.startsWith(`${h}?`) || href.startsWith(`${h}/`))) return true;
  return MODULES_AFTER_T0.some((m) => href === `/${m}` || href.startsWith(`/${m}/`) || href.startsWith(`/${m}?`));
}

export interface LegacyUser {
  id: string;
  role: RoleKey;
  departmentId: DepartmentKey;
  isAdmin: boolean;
  isManager: boolean;
  isDirector: boolean;
}

export function legacyUser(u: { id: string; role: RoleKey; departmentId: DepartmentKey }): LegacyUser {
  return {
    ...u,
    isAdmin: u.role === "admin",
    isManager: u.role === "gestor" || u.role === "admin" || u.role === "diretoria",
    isDirector: u.role === "diretoria" || u.role === "admin",
  };
}

/** constants.ts:57-69 (antes do catálogo). */
export const LEGACY_MODULE_ACCESS: Record<string, readonly RoleKey[] | "all"> = {
  inicio: "all",
  operacao: "all",
  marketing: ["diretoria", "gestor", "marketing", "vendas"],
  vendas: ["diretoria", "gestor", "vendas", "marketing", "cs", "suporte"],
  financeiro: ["diretoria", "gestor", "financeiro", "vendas"],
  implantacao: ["diretoria", "gestor", "implantacao", "suporte", "cs"],
  cs: ["diretoria", "gestor", "cs", "vendas", "suporte"],
  suporte: ["diretoria", "gestor", "suporte", "implantacao", "cs"],
  performance: "all",
  gestao: ["diretoria", "gestor"],
  admin: ["admin"],
};

/** session.ts:79-85. */
export function legacyCanAccessModule(user: LegacyUser, moduleKey: string): boolean {
  if (user.isAdmin) return true;
  const allowed = LEGACY_MODULE_ACCESS[moduleKey];
  if (!allowed) return false;
  if (allowed === "all") return true;
  return allowed.includes(user.role);
}

/** session.ts:73-77 (requireRole). */
export function legacyRequireRole(user: LegacyUser, ...roles: RoleKey[]): boolean {
  return user.isAdmin || roles.includes(user.role);
}

// commissions/permissions.ts:18-58
export const legacyIsFinanceTeam = (u: LegacyUser) => u.isAdmin || u.isDirector || u.role === "diretoria" || u.role === "financeiro" || u.departmentId === "financeiro";
export const legacyIsFinanceManager = (u: LegacyUser) => u.isAdmin || u.isDirector || u.role === "diretoria" || (u.isManager && (u.role === "financeiro" || u.departmentId === "financeiro"));
export const legacyCanViewCommissionRules = (u: LegacyUser) => legacyIsFinanceTeam(u) || u.isManager;
export const legacyCanViewPayables = (u: LegacyUser) => legacyIsFinanceTeam(u) || u.isManager;
export const legacyCanOperatePayables = (u: LegacyUser) => legacyIsFinanceTeam(u);

// finance/schemas.ts:45-47; implementation/schemas.ts:47-49; support/schemas.ts:82-88
export const legacyCanOperateFinance = (u: LegacyUser) => u.isAdmin || u.isManager || u.role === "financeiro" || u.departmentId === "financeiro";
export const legacyCanOperateImplementation = (u: LegacyUser) => u.isAdmin || u.isManager || u.role === "implantacao" || u.departmentId === "implantacao";
export const legacyCanOperateSupport = (u: LegacyUser) => u.isAdmin || u.isManager || u.role === "suporte" || u.departmentId === "suporte" || u.role === "implantacao";
export const legacyCanEditArticles = (u: LegacyUser) => u.isAdmin || u.isManager || u.role === "suporte" || u.departmentId === "suporte";

/** reports/build.ts:59-81. */
const OPERATIONAL_OWNER: Partial<Record<ReportKey, DepartmentKey>> = { oportunidades: "vendas", comissoes: "vendas", contratos: "financeiro", chamados: "suporte", clientes: "cs", contas_a_pagar: "financeiro" };
export function legacyCanAccessReport(user: LegacyUser, key: ReportKey): boolean {
  if (user.isManager) return true;
  const def = REPORT_DEFINITIONS[key];
  if (key === "tarefas") return true;
  if (key === "comissoes" && (user.role === "financeiro" || user.departmentId === "financeiro")) return true;
  if (key === "contas_a_pagar" && (user.role === "financeiro" || user.departmentId === "financeiro")) return true;
  if (key === "diretoria") return false;
  const owner = def.department ?? OPERATIONAL_OWNER[key];
  return owner === user.departmentId;
}

/** Guarda de cada página ANTES do catálogo (catalogo-acessos: viewCurrentGuard). */
export function legacyScreenAccess(user: LegacyUser, screen: string): boolean {
  const M = (m: string) => legacyCanAccessModule(user, m);
  const [module] = screen.split(".");
  switch (screen) {
    case "financeiro.comissoes":
      return M("financeiro") || M("vendas");
    case "financeiro.contas-a-pagar":
      return M("financeiro") && legacyCanViewPayables(user);
    case "financeiro.valores":
      return true; // capacidade nova, padrão = todos que veem hoje
    case "financeiro.cadastros":
      // Tela NOVA (etapa CP/CR 1, sem página anterior): padrão = o mesmo público de Contas a Pagar.
      return M("financeiro") && legacyCanViewPayables(user);
    case "financeiro.configuracoes":
      return legacyRequireRole(user, "admin");
    case "gestao.dashboard":
      return legacyRequireRole(user, "gestor", "diretoria");
    case "gestao.cockpit":
      return legacyRequireRole(user, "diretoria");
    case "gestao.relatorios":
      return true; // requireUser (relatorios/page.tsx:25)
    case "admin.usuarios":
    case "admin.departamentos":
      return legacyRequireRole(user, "admin", "gestor", "diretoria");
  }
  if (module === "admin") return legacyRequireRole(user, "admin");
  if (module === "marketing") return true; // só requireUser (A14: passa a exigir o módulo)
  if (["inicio", "operacao", "performance"].includes(module)) return true;
  return M(module);
}

/** (app)/layout.tsx:11-17 e menu/page.tsx:16-19 (antes do catálogo). */
export function legacyMenu(user: LegacyUser): { section: string; hrefs: string[] }[] {
  return NAVIGATION.filter((section) => legacyCanAccessModule(user, section.key))
    .map((section) => ({ section: section.key, hrefs: section.items.filter((item) => user.isAdmin || !item.roles || item.roles.includes(user.role)).map((i) => i.href) }))
    .filter((s) => s.hrefs.length > 0);
}

export function legacyQuickActions(user: LegacyUser): string[] {
  return QUICK_ACTIONS.filter((a) => legacyCanAccessModule(user, a.module) && (user.isAdmin || !a.roles || a.roles.includes(user.role))).map((a) => a.key);
}

/** MOBILE_NAV sem filtro (mobile-nav.tsx:42-44). */
export function legacyMobileNav(): string[] {
  return MOBILE_NAV.map((i) => i.href);
}
