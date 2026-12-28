/**
 * Portal do Contador — isolamento por público, derivado do catálogo (docs/portal-contador/03-especificacao.md, 1.1):
 * - regra 1: a pessoa do portal nunca recebe nada interno — toda chave fora do módulo `contador` é negada (origem
 *   "publico"), para as três funções e com todos os submódulos ligados; e nada do menu, dos atalhos ou do mapa de
 *   rotas internos aponta para o portal;
 * - regra 4: submódulo desligado nega as telas dele (origem "submodulo-inativo") e as esconde do menu; dependências
 *   desligadas derrubam os dependentes; a base (Meu escritório) nunca cai, então a Visão geral — destino de todo
 *   acesso negado no portal — nunca é negada;
 * - regra 5: a equipe interna não opera o portal — nenhuma chave `contador.*` vale para pessoa interna, nem com perfil
 *   ou exceção que tentem conceder;
 * - integridade: rotas do portal só em /portal-contador (e nenhuma rota interna lá); regras do portal só com "all" e
 *   a função do escritório; toda ação do portal declara se grava; a função consulta nunca recebe ação que grava;
 * - destino depois do login (e do retorno do OAuth) por público.
 * A sessão do parceiro e as guardas estão em partner-session.test.ts; o escopo por escritório no banco, em
 * scope.dbtest.ts.
 */
import { describe, expect, it } from "vitest";
import {
  NODE_BY_KEY,
  PERMISSION_NODES,
  PORTAL_MODULE_KEY,
  SCREENS,
  type AccessRule,
  type ActionDef,
  type PermissionKey,
  type ScreenDef,
} from "@/domain/permissions";
import { MOBILE_NAV, NAVIGATION, QUICK_ACTIONS } from "@/domain/navigation";
import { PARTNER_EXTRAS, PARTNER_ROLES, type PartnerExtra, type PartnerRole } from "@/domain/partners/types";
import { BASE_SUBMODULE, PORTAL_SUBMODULES, PORTAL_SUBMODULE_KEYS, defaultSubmodules, dependentsOf, effectiveSubmodules } from "@/domain/partners/submodules";
import { INTERNAL_HOME, PORTAL_DENIED_REDIRECT, PORTAL_HOME, isPortalPath, safeNextFor } from "@/domain/partners/redirects";
import { derivePortalNavigation } from "@/domain/partners/navigation";
import { canPortal, canSeeHref, resolvePartnerPermissions, resolvePermissions } from "@/server/auth/permissions";
import { ALL_USERS } from "../permissions/fixtures";

const PORTAL_NODES = PERMISSION_NODES.filter((n) => n.module === PORTAL_MODULE_KEY);
const INTERNAL_NODES = PERMISSION_NODES.filter((n) => n.module !== PORTAL_MODULE_KEY);
const PORTAL_SCREENS = (SCREENS as readonly ScreenDef[]).filter((s) => s.module === PORTAL_MODULE_KEY);
const INTERNAL_SCREENS = (SCREENS as readonly ScreenDef[]).filter((s) => s.module !== PORTAL_MODULE_KEY);
const ALL_SUBMODULES = [...PORTAL_SUBMODULE_KEYS];

describe("regra 1 — a pessoa do portal nunca recebe nada interno (derivado do catálogo)", () => {
  it("as três funções, com todos os submódulos e tudo o que se libera a um operador: toda chave interna negada pelo público", () => {
    expect(INTERNAL_NODES.length).toBeGreaterThan(500);
    for (const role of PARTNER_ROLES) {
      const perms = resolvePartnerPermissions({ id: "pu_teste", role, extras: [...PARTNER_EXTRAS], submodules: effectiveSubmodules(ALL_SUBMODULES) });
      const leaked = INTERNAL_NODES.filter((n) => perms.has(n.key));
      expect(leaked.map((n) => n.key), role).toEqual([]);
      const wrongOrigin = INTERNAL_NODES.filter((n) => perms.origin[n.key] !== "publico");
      expect(wrongOrigin.map((n) => n.key), role).toEqual([]);
      // Nenhum escopo de dados de tela interna chega ao parceiro.
      expect(Object.keys(perms.scopes).filter((k) => !k.startsWith(`${PORTAL_MODULE_KEY}.`)), role).toEqual([]);
    }
  });

  it("o papel interno usado no núcleo não importa: nem admin abre chave interna para a pessoa do portal", () => {
    for (const role of PARTNER_ROLES) {
      const perms = resolvePermissions({ id: "pu_teste", role: "admin", departmentId: "diretoria" }, { audience: "parceiro", partner: { role, submodules: ALL_SUBMODULES } });
      expect(INTERNAL_NODES.filter((n) => perms.has(n.key)).map((n) => n.key), role).toEqual([]);
    }
  });

  it("perfil e exceção de papel interno não se aplicam ao parceiro (funções fixas, D-A2)", () => {
    const grants = Object.fromEntries(INTERNAL_NODES.slice(0, 40).map((n) => [n.key, true]));
    const perms = resolvePermissions(
      { id: "pu_teste", role: "colaborador" },
      { audience: "parceiro", partner: { role: "responsavel", submodules: ALL_SUBMODULES }, userOverride: { grants }, roleProfile: { grants } },
    );
    expect(INTERNAL_NODES.filter((n) => perms.has(n.key)).map((n) => n.key)).toEqual([]);
  });

  it("menu, navegação móvel, atalhos e mapa de rotas internos nunca apontam para o portal", () => {
    const hrefs = [
      ...NAVIGATION.flatMap((s) => s.items.map((i) => i.href)),
      ...MOBILE_NAV.map((i) => i.href),
      ...QUICK_ACTIONS.map((q) => q.href),
    ];
    expect(hrefs.filter(isPortalPath)).toEqual([]);
  });

  it("rota do portal no mapa de rotas interno (canSeeHref) é sempre invisível para pessoa interna", () => {
    const portalRoutes = PORTAL_SCREENS.flatMap((s) => s.routes);
    expect(portalRoutes.length).toBeGreaterThan(0);
    for (const u of ALL_USERS) {
      const holder = { role: u.role, departmentId: u.departmentId, permissions: resolvePermissions({ id: u.id, role: u.role, departmentId: u.departmentId }) };
      for (const r of portalRoutes) expect(canSeeHref(holder, r), `${u.id} ${r}`).toBe(false);
    }
  });
});

describe("regra 5 — a equipe interna não opera o portal", () => {
  it("nenhuma pessoa interna (seed, sintéticos e combinações de papel × departamento) recebe chave do portal", () => {
    expect(ALL_USERS.length).toBeGreaterThan(20);
    for (const u of ALL_USERS) {
      const perms = resolvePermissions({ id: u.id, role: u.role, departmentId: u.departmentId });
      const leaked = PORTAL_NODES.filter((n) => perms.has(n.key));
      expect(leaked.map((n) => n.key), u.id).toEqual([]);
      for (const n of PORTAL_NODES) expect(perms.origin[n.key], `${u.id} ${n.key}`).toBe("publico");
    }
  });

  it("nem exceção nem perfil concedem o portal a uma pessoa interna (o passo de público vem antes)", () => {
    const grants = Object.fromEntries(PORTAL_NODES.map((n) => [n.key, true]));
    const perms = resolvePermissions({ id: "user_admin", role: "admin", departmentId: "diretoria" }, { userOverride: { grants }, roleProfile: { grants } });
    expect(PORTAL_NODES.filter((n) => perms.has(n.key)).map((n) => n.key)).toEqual([]);
  });

  it("canPortal lê só as permissões anexadas: com as de uma pessoa interna, sempre falso", () => {
    const perms = resolvePermissions({ id: "user_admin", role: "admin", departmentId: "diretoria" });
    expect(canPortal({ permissions: perms }, "contador.visao-geral.ver")).toBe(false);
    expect(canPortal({ permissions: perms }, "contador.acessar")).toBe(false);
  });
});

describe("regra 4 — submódulos por escritório", () => {
  it("lista ausente, inválida ou vazia = só a base; chave desconhecida ignorada", () => {
    for (const stored of [undefined, null, "carteira", 42, {}, [], ["inexistente"], [null, 3]]) {
      expect([...effectiveSubmodules(stored)], JSON.stringify(stored)).toEqual([BASE_SUBMODULE]);
    }
  });

  it("dependência desligada derruba o dependente (inclusive em cadeia)", () => {
    expect([...effectiveSubmodules(["licencas"])].sort()).toEqual(["escritorio"]);
    expect([...effectiveSubmodules(["carteira", "licencas"])].sort()).toEqual(["carteira", "escritorio", "licencas"]);
    // acesso-delegado depende de notas, que depende de carteira.
    expect(effectiveSubmodules(["acesso-delegado", "notas"]).has("acesso-delegado")).toBe(false);
    expect(effectiveSubmodules(["acesso-delegado", "notas", "carteira"]).has("acesso-delegado")).toBe(true);
    expect(dependentsOf("carteira").sort()).toEqual(["acesso-delegado", "certificados", "comissoes", "licencas", "notas", "notas-dados", "vendas"]);
  });

  it("registro coerente: dependências conhecidas e sem ciclo; a base não depende de nada e vem ligada por padrão", () => {
    for (const s of PORTAL_SUBMODULES) {
      for (const d of s.dependsOn) expect(PORTAL_SUBMODULE_KEYS, `${s.key} → ${d}`).toContain(d);
      expect(dependentsOf(s.key), s.key).not.toContain(s.key);
    }
    expect(PORTAL_SUBMODULES.find((s) => s.key === BASE_SUBMODULE)?.dependsOn).toEqual([]);
    expect(defaultSubmodules()).toContain(BASE_SUBMODULE);
    expect([...effectiveSubmodules(defaultSubmodules())].sort()).toEqual([...defaultSubmodules()].sort());
  });

  it("toda tela do portal declara um submódulo conhecido e um item do menu do portal (e nenhum do menu interno)", () => {
    expect(PORTAL_SCREENS.length).toBeGreaterThan(0);
    for (const s of PORTAL_SCREENS) {
      expect(PORTAL_SUBMODULE_KEYS, s.key).toContain(s.submodule);
      expect(s.portalNav, s.key).toBeDefined();
      expect(s.nav, s.key).toBeUndefined();
    }
    for (const s of INTERNAL_SCREENS) {
      expect(s.submodule, s.key).toBeUndefined();
      expect(s.portalNav, s.key).toBeUndefined();
    }
  });

  it("submódulo desligado nega a tela (origem própria) e a tira do menu; ligado, concede", () => {
    for (const role of PARTNER_ROLES) {
      // Sem a base (só possível chamando o núcleo direto): toda tela do portal cai por submódulo.
      const off = resolvePermissions({ id: "pu_teste", role: "colaborador" }, { audience: "parceiro", partner: { role, submodules: [] } });
      for (const s of PORTAL_SCREENS) {
        const key = `${s.key}.ver` as PermissionKey;
        expect(off.has(key), `${role} ${key}`).toBe(false);
        expect(off.origin[key], `${role} ${key}`).toBe("submodulo-inativo");
      }
      expect(derivePortalNavigation((k) => off.has(k)).flatMap((g) => g.items)).toEqual([]);

      // Cada tela com só o submódulo dela (e as dependências) ligado.
      for (const s of PORTAL_SCREENS) {
        const on = resolvePartnerPermissions({ role, submodules: effectiveSubmodules([s.submodule!, ...PORTAL_SUBMODULE_KEYS]) });
        const key = `${s.key}.ver` as PermissionKey;
        const rule = NODE_BY_KEY.get(key)!.rule;
        if (rule === "all") expect(on.has(key), `${role} ${key}`).toBe(true);
      }
    }
  });

  it("a Visão geral (destino de todo acesso negado no portal) nunca é negada a um vínculo ativo", () => {
    expect(PORTAL_DENIED_REDIRECT.startsWith(`${PORTAL_HOME}?`)).toBe(true);
    for (const role of PARTNER_ROLES) {
      for (const stored of [undefined, [], ["lixo"], defaultSubmodules(), ALL_SUBMODULES]) {
        const perms = resolvePartnerPermissions({ role, submodules: effectiveSubmodules(stored) });
        expect(perms.has("contador.visao-geral.ver"), `${role} ${JSON.stringify(stored)}`).toBe(true);
        expect(perms.has("contador.perfil.ver"), `${role} ${JSON.stringify(stored)}`).toBe(true);
      }
    }
  });
});

/** A regra usa só o que vale para o parceiro ("all", a função do escritório e o liberado a um operador, combinados)? */
function portalOnlyRule(rule: AccessRule): boolean {
  if (rule === "all") return true;
  if ("partnerRole" in rule || "partnerExtra" in rule) return true;
  if ("any" in rule) return rule.any.every(portalOnlyRule);
  if ("all" in rule) return rule.all.every(portalOnlyRule);
  return false;
}

describe("integridade do catálogo do portal", () => {
  it("rotas: tela do portal só em /portal-contador; tela interna nunca lá (e /portal do cliente não é o portal)", () => {
    for (const s of PORTAL_SCREENS) for (const r of [...s.routes, ...s.sections.flatMap((x) => x.routes ?? [])]) expect(isPortalPath(r), `${s.key} ${r}`).toBe(true);
    for (const s of INTERNAL_SCREENS) for (const r of [...s.routes, ...s.sections.flatMap((x) => x.routes ?? [])]) expect(isPortalPath(r), `${s.key} ${r}`).toBe(false);
    expect(isPortalPath("/portal")).toBe(false);
    expect(isPortalPath("/portal/abc")).toBe(false);
    expect(isPortalPath("/portal-contadorx")).toBe(false);
    expect(isPortalPath("/portal-contador")).toBe(true);
    expect(isPortalPath("/portal-contador/perfil?x=1")).toBe(true);
  });

  it("regras do portal só com 'all', a função do escritório e o liberado a um operador (nada de papel, departamento ou liderança interna)", () => {
    for (const n of PORTAL_NODES) expect(portalOnlyRule(n.rule), `${n.key} ${JSON.stringify(n.rule)}`).toBe(true);
    // E a regra da função nunca vale para pessoa interna.
    const internal = resolvePermissions({ id: "user_admin", role: "admin", departmentId: "diretoria" });
    expect(PORTAL_NODES.some((n) => internal.has(n.key))).toBe(false);
  });

  it("o liberado a um operador vale só para operador, e nunca abre o que é só do responsável", () => {
    const keys = (role: PartnerRole, extras?: PartnerExtra[]) => PORTAL_NODES.filter((n) => resolvePartnerPermissions({ role, extras, submodules: ALL_SUBMODULES }).has(n.key)).map((n) => n.key);
    const gained = keys("operador", ["financeiro"]).filter((k) => !keys("operador").includes(k));
    expect(gained).toEqual(["contador.financeiro.ver", "contador.financeiro.lancar", "contador.financeiro.honorarios", "contador.financeiro.ajustar", "contador.financeiro.exportar"]);
    // Gravado por engano em quem não é operador, não muda nada.
    expect(keys("consulta", ["financeiro"])).toEqual(keys("consulta"));
    expect(keys("responsavel", ["financeiro"])).toEqual(keys("responsavel"));
    expect(keys("operador", ["outra-coisa" as PartnerExtra])).toEqual(keys("operador"));
    // Módulo desligado: a liberação não abre a tela.
    expect(resolvePartnerPermissions({ role: "operador", extras: ["financeiro"], submodules: effectiveSubmodules(["meus-clientes"]) }).has("contador.financeiro.ver")).toBe(false);
  });

  it("toda ação do portal declara se grava; a consulta nunca recebe ação que grava", () => {
    const actions = PORTAL_SCREENS.flatMap((s) => s.actions as readonly ActionDef[]);
    for (const a of actions) expect(typeof a.mutation, `${a.key}: declare mutation: true | false`).toBe("boolean");
    const consulta = resolvePartnerPermissions({ role: "consulta", submodules: effectiveSubmodules(ALL_SUBMODULES) });
    for (const a of actions.filter((x) => x.mutation === true)) {
      expect(consulta.has(a.key as PermissionKey), a.key).toBe(false);
      expect(consulta.origin[a.key as PermissionKey], a.key).toBe("funcao");
    }
  });
});

describe("destino depois da entrada (login e retorno do OAuth), por público", () => {
  it("parceiro: só caminho do portal; o resto vai para a Visão geral", () => {
    expect(safeNextFor("parceiro", "/portal-contador/perfil")).toBe("/portal-contador/perfil");
    expect(safeNextFor("parceiro", "/portal-contador?aba=1")).toBe("/portal-contador?aba=1");
    for (const raw of ["/meu-dia", "/clientes/123", "/portal/abc", "/", "/portal-contadorx"]) expect(safeNextFor("parceiro", raw), raw).toBe(PORTAL_HOME);
  });

  it("interno: nunca o portal; caminho interno seguro vale", () => {
    expect(safeNextFor("interno", "/clientes?status=ativo")).toBe("/clientes?status=ativo");
    expect(safeNextFor("interno", "/portal/abc")).toBe("/portal/abc");
    for (const raw of ["/portal-contador", "/portal-contador/perfil", "/portal-contador?x=1"]) expect(safeNextFor("interno", raw), raw).toBe(INTERNAL_HOME);
  });

  it("redirecionamento aberto e lixo caem no início do público", () => {
    const bad = ["//evil.example", "/\\evil.example", "https://evil.example", "evil", "/login", "/login?next=/meu-dia", "/login/microsoft", "/x\u0000y", "/x\ny", `/${"a".repeat(2100)}`, "", undefined, null, 42, {}];
    for (const raw of bad) {
      expect(safeNextFor("parceiro", raw), String(raw)).toBe(PORTAL_HOME);
      expect(safeNextFor("interno", raw), String(raw)).toBe(INTERNAL_HOME);
    }
  });
});
