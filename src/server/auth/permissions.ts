/**
 * Resolução das permissões efetivas (A4) e helpers de consulta (can, canSeeHref).
 *
 * Precedência (determinística, documentada em docs/arquitetura.md › Autorização):
 *   0. Público (Portal do Contador): o parceiro só enxerga o módulo `contador`; o interno nunca o enxerga ("publico").
 *      Para o parceiro, tela de submódulo desligado no escritório nega ("submodulo-inativo") e a função consulta
 *      nunca recebe ação que grava ("funcao"). Perfil e exceção de papel interno não se aplicam ao parceiro.
 *   1. Módulo inativo na empresa → nega tudo do módulo, para todos (inicio e admin não são desativáveis).
 *   2. Hierarquia por E lógico: efetivo(ação) = própria(ação) ∧ efetivo(seção) ∧ efetivo(tela) ∧ efetivo(módulo);
 *      tela com `moduleGate: "ativo"` exige só o módulo ativo; tela com `modules` exige QUALQUER um dos módulos.
 *   3. Valor próprio de cada nó = exceção individual ?? ajuste do perfil ?? regra padrão do catálogo.
 *   4. Escopo por tela = exceção ?? perfil ?? padrão da tela para o papel, sempre dentro de `scope.allowed`.
 *   5. Sem curto-circuito de administrador: o admin tem tudo porque as regras padrão o incluem.
 *   6. Modo restrito das exceções (`restricted`): o valor próprio de um nó NÃO marcado deixa de vir do perfil e passa
 *      a ser: liberado quando está no caminho até um item marcado como Permitir ("caminho"); o do perfil quando fica
 *      dentro de um item marcado como Permitir; bloqueado nos demais casos ("restrito"). O módulo Início segue sempre
 *      o perfil (Meu Dia é o destino de todo acesso negado). "Caminho" e "dentro" seguem a árvore exibida na
 *      administração (módulo › tela › seção › ação; ver displayParentOf); tela aberta por mais de um módulo fica
 *      "dentro" de qualquer um deles (enclosingKeysOf).
 *
 * Módulo sem dependências de servidor (testável isoladamente). A leitura dos perfis fica em permission-store.ts e a
 * anexação ao usuário em session.ts.
 */
import {
  NODE_BY_KEY,
  PERMISSION_NODES,
  SCOPE_KINDS,
  SCREENS,
  SCREEN_BY_KEY,
  MODULE_KEYS,
  MODULE_BY_KEY,
  PORTAL_MODULE_KEY,
  deriveSubject,
  evaluateRule,
  type EffectivePermissions,
  type ModuleKey,
  type PermissionKey,
  type PermissionOrigin,
  type RuleSubject,
  type ScopeDef,
  type ScopeKind,
  type ScreenDef,
  type ScreenKey,
  type ActionDef,
  type PortalPermissionKey,
} from "@/domain/permissions";
import type { PartnerExtra, PartnerRole } from "@/domain/partners/types";
import { DEPARTMENT_KEYS, type DepartmentKey, type RoleKey } from "@/domain/constants";
import { compileRoute, findRoute, hrefTab, sortRoutes, type RoutePattern } from "@/domain/permissions/href";

/** Ajustes de acesso (perfil do papel ou exceções do usuário) como gravados em permission_profiles. */
export interface PermissionAdjustments {
  grants?: Readonly<Partial<Record<string, boolean>>>;
  scopes?: Readonly<Partial<Record<string, ScopeKind>>>;
  /** Só nas exceções do usuário: liberar só o que foi marcado como Permitir (ver precedência, item 6). */
  restricted?: boolean;
}

export interface ResolveOptions {
  /** Documento `role_<papel>` (ajustes do perfil). */
  roleProfile?: PermissionAdjustments | null;
  /** Documento `user_<uid>` (exceções individuais). */
  userOverride?: PermissionAdjustments | null;
  /** Organização (módulos ativos). Ausente = todos os módulos ativos. */
  organization?: { activeModules?: readonly string[] } | null;
  /** Marca que a leitura dos ajustes falhou e a matriz padrão está em uso (A4.6). */
  degraded?: boolean;
  /**
   * Público (Portal do Contador). Ausente = interno. Passo zero da precedência: o parceiro só enxerga o módulo
   * `contador`; o interno nunca o enxerga (origem "publico").
   */
  audience?: "interno" | "parceiro";
  /** Só público parceiro: função no escritório ativo, o liberado à pessoa e os submódulos que valem (já com as dependências). */
  partner?: { role: PartnerRole; extras?: readonly PartnerExtra[]; submodules: readonly string[] };
}

export interface PermissionSubjectInput {
  id?: string;
  role: RoleKey;
  departmentId?: DepartmentKey | string;
  managedDepartments?: readonly DepartmentKey[];
}

const ALWAYS_ACTIVE: readonly ModuleKey[] = MODULE_KEYS.filter((m) => !MODULE_BY_KEY.get(m)?.deactivatable);

/** Módulos que seguem o perfil mesmo no modo restrito (Meu Dia, notificações, menu e barra superior). */
export const RESTRICTED_EXEMPT_MODULES: readonly ModuleKey[] = ["inicio"];

/**
 * Pai de cada chave na árvore exibida na administração: módulo → tela → seção → ação. A tela fica sob o próprio
 * módulo mesmo quando abre por outros (`modules`) ou só exige o módulo ativo (`moduleGate`).
 */
export function displayParentOf(key: string): string | null {
  const node = NODE_BY_KEY.get(key);
  if (!node || node.kind === "modulo") return null;
  if (node.kind === "tela") return `${node.module}.acessar`;
  return node.requires.keys[0] ?? `${node.module}.acessar`;
}

const displayAncestorsCache = new Map<string, readonly string[]>();

const enclosingCache = new Map<string, readonly string[]>();

/**
 * Itens que "contêm" a chave no modo restrito: os ancestrais na árvore exibida e, quando a chave é (ou fica sob) uma
 * tela aberta por mais de um módulo (`modules`, ex.: Comissões por Vendas ou Financeiro), também esses módulos.
 */
export function enclosingKeysOf(key: string): readonly string[] {
  let out = enclosingCache.get(key);
  if (!out) {
    const ancestors = displayAncestorsOf(key);
    const list = [...ancestors];
    for (const k of [key, ...ancestors]) {
      const node = NODE_BY_KEY.get(k);
      if (node?.kind === "tela" && node.requires.mode === "any") for (const r of node.requires.keys) if (!list.includes(r)) list.push(r);
    }
    out = list;
    enclosingCache.set(key, out);
  }
  return out;
}

/** Ancestrais de uma chave na árvore exibida, do pai ao módulo. */
export function displayAncestorsOf(key: string): readonly string[] {
  let out = displayAncestorsCache.get(key);
  if (!out) {
    const list: string[] = [];
    for (let p = displayParentOf(key); p && list.length < 8; p = displayParentOf(p)) list.push(p);
    out = list;
    displayAncestorsCache.set(key, out);
  }
  return out;
}

function asDepartment(value: string | undefined): DepartmentKey | undefined {
  return value && (DEPARTMENT_KEYS as readonly string[]).includes(value) ? (value as DepartmentKey) : undefined;
}

/** Módulos ativos: ausente = todos; chaves desconhecidas ignoradas; inicio e admin sempre ativos. */
export function normalizeActiveModules(activeModules: readonly string[] | undefined): Set<ModuleKey> {
  if (!activeModules) return new Set(MODULE_KEYS);
  const set = new Set<ModuleKey>(activeModules.filter((m): m is ModuleKey => (MODULE_KEYS as readonly string[]).includes(m)));
  for (const m of ALWAYS_ACTIVE) set.add(m);
  return set;
}

/**
 * Lista de módulos ATIVOS a partir do documento da organização (A8). `inactiveModules` (os desligados) tem prioridade:
 * com ele, um módulo novo do catálogo nasce ligado. Sem ele, vale `activeModules` (forma antiga); sem nenhum dos dois,
 * `undefined` = todos ativos.
 */
export function activeModulesOfOrganization(organization: { activeModules?: unknown; inactiveModules?: unknown } | null | undefined): ModuleKey[] | undefined {
  if (!organization) return undefined;
  if (Array.isArray(organization.inactiveModules)) {
    const inactive = organization.inactiveModules as unknown[];
    return MODULE_KEYS.filter((m) => !inactive.includes(m));
  }
  if (Array.isArray(organization.activeModules)) return (organization.activeModules as unknown[]).filter((m): m is ModuleKey => (MODULE_KEYS as readonly string[]).includes(m as string));
  return undefined;
}

const SCOPE_ORDER: Record<ScopeKind, number> = { meus: 0, equipe: 1, departamento: 2, unidades: 3, empresa: 4 };

/** Mantém o escopo dentro dos permitidos: "unidades" vale "empresa"; fora da lista, o maior permitido abaixo dele. */
export function clampScope(kind: ScopeKind, allowed: readonly ScopeKind[] | undefined): ScopeKind {
  const wanted: ScopeKind = kind === "unidades" ? "empresa" : kind;
  const list = (allowed?.length ? allowed : SCOPE_KINDS).filter((k) => k !== "unidades");
  if (list.includes(wanted)) return wanted;
  const below = list.filter((k) => SCOPE_ORDER[k] < SCOPE_ORDER[wanted]).sort((a, b) => SCOPE_ORDER[b] - SCOPE_ORDER[a]);
  if (below.length) return below[0];
  return [...list].sort((a, b) => SCOPE_ORDER[a] - SCOPE_ORDER[b])[0] ?? "meus";
}

function isScopeKind(value: unknown): value is ScopeKind {
  return typeof value === "string" && (SCOPE_KINDS as readonly string[]).includes(value);
}

/** Escopo padrão da tela para o sujeito: regras de `overrides` primeiro, depois o padrão do papel. */
export function defaultScopeFor(scope: ScopeDef, subject: RuleSubject): ScopeKind {
  for (const o of scope.overrides ?? []) if (evaluateRule(o.when, subject)) return clampScope(o.scope, scope.allowed);
  const byRole = scope.defaultByRole?.[subject.role];
  if (byRole) return clampScope(byRole, scope.allowed);
  const allowed = (scope.allowed ?? ["meus"]).filter((k) => k !== "unidades");
  return [...allowed].sort((a, b) => SCOPE_ORDER[a] - SCOPE_ORDER[b])[0] ?? "meus";
}

/**
 * Ajustes saneados: só chaves PRÓPRIAS do documento (Object.keys ignora a cadeia de protótipos — um mapa gravado com
 * a chave "__proto__" vira protótipo no SDK do Firestore e não pode conceder nada), só chaves do catálogo com valor
 * booleano e só escopos válidos de telas existentes. Devolve objetos sem protótipo.
 */
export function sanitizeAdjustments(adjustments: PermissionAdjustments | null | undefined): { grants: Record<string, boolean>; scopes: Record<string, ScopeKind>; restricted: boolean } {
  const grants = Object.create(null) as Record<string, boolean>;
  const scopes = Object.create(null) as Record<string, ScopeKind>;
  const rawGrants = adjustments?.grants;
  if (rawGrants && typeof rawGrants === "object") {
    for (const key of Object.keys(rawGrants)) {
      const value = rawGrants[key];
      if (NODE_BY_KEY.has(key) && typeof value === "boolean") grants[key] = value;
    }
  }
  const rawScopes = adjustments?.scopes;
  if (rawScopes && typeof rawScopes === "object") {
    for (const key of Object.keys(rawScopes)) {
      const value = rawScopes[key];
      if (SCREEN_BY_KEY.has(key) && isScopeKind(value)) scopes[key] = value;
    }
  }
  return { grants, scopes, restricted: adjustments?.restricted === true };
}

/** Resolve as permissões efetivas de um usuário (puro). */
export function resolvePermissions(user: PermissionSubjectInput, options: ResolveOptions = {}): EffectivePermissions {
  const audience: "interno" | "parceiro" = options.audience === "parceiro" ? "parceiro" : "interno";
  const partnerRole = audience === "parceiro" ? options.partner?.role : undefined;
  const enabledSubmodules = new Set(audience === "parceiro" ? (options.partner?.submodules ?? []) : []);
  const subject = { ...deriveSubject({ id: user.id, role: user.role, departmentId: asDepartment(user.departmentId), managedDepartments: user.managedDepartments }), audience, partnerRole, partnerExtras: audience === "parceiro" ? options.partner?.extras : undefined };
  const active = normalizeActiveModules(options.organization?.activeModules);
  // Portal do Contador: funções fixas (decisão D-A2) — perfil e exceção de papel interno não se aplicam ao parceiro.
  const exception = sanitizeAdjustments(audience === "parceiro" ? null : options.userOverride);
  const profile = sanitizeAdjustments(audience === "parceiro" ? null : options.roleProfile);
  const exceptionGrants = exception.grants;
  const profileGrants = profile.grants;
  const restricted = exception.restricted;
  // Modo restrito: tudo que está no caminho até um item marcado como Permitir.
  const pathKeys = new Set<string>();
  if (restricted) {
    for (const key of Object.keys(exceptionGrants)) if (exceptionGrants[key] === true) for (const a of displayAncestorsOf(key)) pathKeys.add(a);
  }

  const values = new Map<string, boolean>();
  const origins = new Map<string, PermissionOrigin>();
  const visiting = new Set<string>();
  /** Submódulo da tela ligado no escritório (nós sem tela = o próprio módulo). Tela do portal sem submódulo nega. */
  const submoduleOn = (screenKey: string | undefined): boolean => {
    if (!screenKey) return true;
    const sub = SCREEN_BY_KEY.get(screenKey)?.submodule;
    return sub !== undefined && enabledSubmodules.has(sub);
  };

  const own = (key: string): { value: boolean; origin: PermissionOrigin } => {
    if (Object.hasOwn(exceptionGrants, key)) return { value: exceptionGrants[key], origin: "excecao" };
    if (restricted) {
      const moduleKey = NODE_BY_KEY.get(key)?.module;
      if (moduleKey && !RESTRICTED_EXEMPT_MODULES.includes(moduleKey)) {
        if (pathKeys.has(key)) return { value: true, origin: "caminho" };
        const inside = enclosingKeysOf(key).some((a) => exceptionGrants[a] === true);
        if (!inside) return { value: false, origin: "restrito" };
      }
    }
    if (Object.hasOwn(profileGrants, key)) return { value: profileGrants[key], origin: "perfil" };
    const node = NODE_BY_KEY.get(key);
    return { value: node ? evaluateRule(node.rule, subject, { can: effective }) : false, origin: "padrao" };
  };

  function effective(key: string): boolean {
    const cached = values.get(key);
    if (cached !== undefined) return cached;
    const node = NODE_BY_KEY.get(key);
    if (!node) return false;
    if (visiting.has(key)) {
      // Ciclo em regras `{ can }` (o teste de integridade impede): falha fechada.
      console.error(`[permissoes] ciclo ao resolver ${key}`);
      return false;
    }
    visiting.add(key);
    let value: boolean;
    let origin: PermissionOrigin;
    if ((node.module === PORTAL_MODULE_KEY) !== (audience === "parceiro")) {
      // Passo zero: nó de outro público. O parceiro nunca recebe chave interna; o interno nunca recebe chave do portal.
      value = false;
      origin = "publico";
    } else if (!active.has(node.module)) {
      value = false;
      origin = "modulo-inativo";
    } else if (audience === "parceiro" && !submoduleOn(node.screen)) {
      value = false;
      origin = "submodulo-inativo";
    } else if (audience === "parceiro" && node.kind === "acao" && partnerRole === "consulta" && isMutation(node.key)) {
      // A função consulta nunca grava (recusa estrutural, independente de qualquer regra).
      value = false;
      origin = "funcao";
    } else {
      const mine = own(key);
      if (!mine.value) {
        value = false;
        origin = mine.origin;
      } else {
        const { mode, keys } = node.requires;
        const parentsOk = keys.length === 0 || (mode === "all" ? keys.every(effective) : keys.some(effective));
        value = parentsOk;
        origin = parentsOk ? mine.origin : "hierarquia";
      }
    }
    visiting.delete(key);
    values.set(key, value);
    origins.set(key, origin);
    return value;
  }

  const keys = new Set<PermissionKey>();
  const origin = {} as Record<PermissionKey, PermissionOrigin>;
  for (const node of PERMISSION_NODES) {
    if (effective(node.key)) keys.add(node.key);
    origin[node.key] = origins.get(node.key) ?? "padrao";
  }

  const scopes: Partial<Record<ScreenKey, ScopeKind>> = {};
  const screenScope = (screen: ScreenDef, depth = 0): ScopeKind | undefined => {
    const def = screen.scope;
    if (!def) return undefined;
    if (def.sameAs && depth < 3) {
      const target = SCREENS.find((s) => s.key === def.sameAs);
      if (target) return screenScope(target, depth + 1);
    }
    if (!def.allowed) return undefined;
    const fallback = defaultScopeFor(def, subject);
    if (def.fixed) return fallback;
    const fromException = Object.hasOwn(exception.scopes, screen.key) ? exception.scopes[screen.key] : undefined;
    const fromProfile = Object.hasOwn(profile.scopes, screen.key) ? profile.scopes[screen.key] : undefined;
    const chosen = fromException ?? fromProfile ?? fallback;
    return clampScope(chosen, def.allowed);
  };
  for (const screen of SCREENS) {
    // Escopo só das telas do próprio público (o parceiro não recebe nada das telas internas).
    if ((screen.module === PORTAL_MODULE_KEY) !== (audience === "parceiro")) continue;
    const kind = screenScope(screen);
    if (kind) scopes[screen.key as ScreenKey] = kind;
  }

  return {
    has: (key: PermissionKey) => keys.has(key),
    keys,
    scopes,
    origin,
    activeModules: active,
    degraded: Boolean(options.degraded),
  };
}

let mutationKeys: ReadonlySet<string> | null = null;

/** Ação marcada como `mutation: true` no catálogo (Portal do Contador). */
function isMutation(key: string): boolean {
  mutationKeys ??= new Set(SCREENS.flatMap((s) => (s.actions as readonly ActionDef[]).filter((a) => a.mutation === true).map((a) => a.key)));
  return mutationKeys.has(key);
}

/**
 * Permissões efetivas de uma pessoa do Portal do Contador no escritório ativo (puro). O papel interno passado ao
 * núcleo não importa: o passo de público nega todo nó interno antes de qualquer regra, e as regras do portal só usam
 * "all", `partnerRole` e `partnerExtra` (garantido pelo teste de integridade do catálogo). "colaborador" é o papel de
 * menor alcance. `extras`: o que o responsável liberou à pessoa (`PartnerMembership.extras`).
 */
export function resolvePartnerPermissions(input: { id?: string; role: PartnerRole; extras?: readonly PartnerExtra[]; submodules: Iterable<string> }): EffectivePermissions {
  return resolvePermissions({ id: input.id, role: "colaborador" }, { audience: "parceiro", partner: { role: input.role, extras: input.extras, submodules: [...input.submodules] } });
}

/** Permissão do Portal do Contador: lê só as permissões anexadas (nunca cai na matriz padrão de um papel interno). */
export function canPortal(holder: { permissions: EffectivePermissions }, key: PortalPermissionKey): boolean {
  return holder.permissions.has(key);
}

// ---------------------------------------------------------------------------
// Consulta
// ---------------------------------------------------------------------------

/** Qualquer objeto com papel (e departamento); quando traz `permissions` (CurrentUser), elas valem. */
export interface PermissionHolder {
  role: RoleKey;
  departmentId?: DepartmentKey | string;
  permissions?: EffectivePermissions;
}

const defaultsCache = new Map<string, EffectivePermissions>();

/**
 * Matriz padrão (sem perfil, sem exceção, todos os módulos ativos) para um papel/departamento. Usada quando o
 * objeto recebido não é um CurrentUser (predicados antigos que recebem `Pick<…>`): o resultado é o mesmo de antes.
 */
export function defaultPermissionsFor(role: RoleKey, departmentId?: DepartmentKey | string): EffectivePermissions {
  const cacheKey = `${role}|${departmentId ?? ""}`;
  let perms = defaultsCache.get(cacheKey);
  if (!perms) {
    perms = resolvePermissions({ role, departmentId });
    defaultsCache.set(cacheKey, perms);
  }
  return perms;
}

export function permissionsOf(user: PermissionHolder): EffectivePermissions {
  return user.permissions ?? defaultPermissionsFor(user.role, user.departmentId);
}

/** O usuário tem a permissão efetiva? Único ponto de decisão (sem atalho para administrador). */
export function can(user: PermissionHolder, key: PermissionKey): boolean {
  return permissionsOf(user).has(key);
}

/** Tem ao menos uma das permissões. */
export function canAny(user: PermissionHolder, keys: readonly PermissionKey[]): boolean {
  const perms = permissionsOf(user);
  return keys.some((k) => perms.has(k));
}

// ---------------------------------------------------------------------------
// Rotas → nó do catálogo (canSeeHref)
// ---------------------------------------------------------------------------

export interface RouteEntry extends RoutePattern {
  /** Chaves aceitas (qualquer uma). */
  keys: PermissionKey[];
}

function buildRouteTable(): RouteEntry[] {
  const entries: RouteEntry[] = [];
  const add = (pattern: string, keys: PermissionKey[]) => {
    // Catch-all não é tela: href sem página própria não é "visível".
    const route = compileRoute(pattern);
    if (route) entries.push({ ...route, keys });
  };
  for (const screen of SCREENS) {
    const view = `${screen.key}.ver` as PermissionKey;
    const keys = screen.requireScreenAny ? screen.requireScreenAny.map((k) => `${k}.ver` as PermissionKey) : [view];
    for (const r of screen.routes) add(r, keys);
    if (screen.nav?.href && !screen.routes.length && !screen.virtual) add(screen.nav.href.split("?")[0], keys);
    for (const section of screen.sections) for (const r of section.routes ?? []) add(r, [section.key as PermissionKey]);
  }
  return sortRoutes(entries);
}

let routeTable: RouteEntry[] | null = null;

/** Tabela de rotas do catálogo, da mais específica à mais genérica. */
export function routeTableEntries(): readonly RouteEntry[] {
  routeTable ??= buildRouteTable();
  return routeTable;
}

/** Nó do catálogo dono de um href interno (a query e o hash não entram no casamento), ou null. */
export function screenForHref(href: string): { pattern: string; keys: readonly PermissionKey[] } | null {
  const entry = findRoute(routeTableEntries(), href);
  return entry ? { pattern: entry.pattern, keys: entry.keys } : null;
}

/** Seções (das telas aceitas pela rota) que controlam a aba informada. */
export function sectionKeysForTab(keys: readonly PermissionKey[], tab: string): PermissionKey[] {
  const out: PermissionKey[] = [];
  for (const key of keys) {
    const screen = key.endsWith(".ver") ? SCREEN_BY_KEY.get(key.slice(0, -".ver".length)) : undefined;
    for (const section of screen?.sections ?? []) if (section.tab === tab) out.push(section.key as PermissionKey);
  }
  return out;
}

/** Abas (`?aba=`) com seções no catálogo entre as telas aceitas pela rota. */
export function tabsForKeys(keys: readonly PermissionKey[]): string[] {
  const tabs = new Set<string>();
  for (const key of keys) {
    const screen = key.endsWith(".ver") ? SCREEN_BY_KEY.get(key.slice(0, -".ver".length)) : undefined;
    for (const section of screen?.sections ?? []) if (section.tab) tabs.add(section.tab);
  }
  return [...tabs];
}

/**
 * O usuário pode abrir este href interno? Href sem tela no catálogo = não visível. Com `?aba=<x>`, quando a tela tem
 * seção dessa aba (SectionDef.tab), exige também uma das seções; aba sem seção no catálogo vale como a própria tela.
 */
export function canSeeHref(user: PermissionHolder, href: string): boolean {
  const found = screenForHref(href);
  if (!found || !canAny(user, found.keys)) return false;
  const tab = hrefTab(href);
  if (!tab) return true;
  const sections = sectionKeysForTab(found.keys, tab);
  return sections.length === 0 || canAny(user, sections);
}
