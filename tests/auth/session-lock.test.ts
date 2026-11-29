/**
 * Trava do acesso rápido × ERP de produção (src/server/auth/session-lock.ts, aplicada em getCurrentUser):
 * - sessão de login verificado (via "auth") mantém tudo, em qualquer ambiente do ERP;
 * - sessão de acesso rápido (via "demo") ou cookie antigo (sem marca) perde, SÓ com o ERP em produção, as chaves do ERP
 *   e as de logins/papéis/perfis — em `has()` e em `keys`, e o resto fica idêntico;
 * - em homologação ou com a integração desligada nada muda;
 * - a negação tem mensagem e destino próprios (não é "sem permissão");
 * - toda chave do catálogo que fala de ERP está na lista travada (chave nova de ERP fora da lista quebra aqui).
 */
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@/domain/types";
import { NODE_BY_KEY, PERMISSION_KEYS, type PermissionKey } from "@/domain/permissions";

const cookieJar = { value: null as string | null };
const users = new Map<string, User>();

vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => (cookieJar.value ? { value: cookieJar.value } : undefined) })) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));
vi.mock("@/server/db", () => ({ getById: vi.fn(async (_collection: string, id: string) => users.get(id) ?? null) }));
vi.mock("@/server/auth/permission-store", () => ({
  loadAccessDocs: vi.fn(async () => ({ roleProfile: null, userOverride: null, organization: null, degraded: false })),
  permissionsForUser: vi.fn(),
  resolvePermissionsForUser: vi.fn(),
}));

const session = await import("@/server/auth/session");
const { ERP_SESSION_LOCKED_KEYS, IDENTITY_SESSION_LOCKED_KEYS, SESSION_LOCKED_KEYS, SESSION_LOCK_MESSAGE, SESSION_LOCK_REDIRECT, lockPermissions, sessionLockApplies } = await import("@/server/auth/session-lock");
const { resolvePermissions, canSeeHref } = await import("@/server/auth/permissions");
const { hrefAccessMap, filterNavigation } = await import("@/server/auth/navigation");
const { PermissionError } = await import("@/server/auth/errors");

const iso = "2026-11-29T12:00:00.000Z";
function addUser(id: string, role: User["role"], departmentId: User["departmentId"] = "diretoria"): User {
  const user = { id, organizationId: "intercert", createdAt: iso, updatedAt: iso, name: id, email: `${id}@teste.local`, role, departmentId, active: true } as User;
  users.set(id, user);
  return user;
}

const ENV_KEYS = ["ERP_INTERCERT_URL", "ERP_INTERCERT_AMBIENTE"] as const;
const saved: Record<string, string | undefined> = {};
function erp(environment: "producao" | "homologacao" | null) {
  if (environment) {
    process.env.ERP_INTERCERT_URL = "https://erp.example";
    process.env.ERP_INTERCERT_AMBIENTE = environment;
  } else {
    delete process.env.ERP_INTERCERT_URL;
    delete process.env.ERP_INTERCERT_AMBIENTE;
  }
}

/** Entra como o usuário pelo caminho indicado (null = cookie antigo, sem a marca). */
function signIn(uid: string, via: "auth" | "demo" | null) {
  if (via) {
    cookieJar.value = session.encodeSession(uid, via);
    return;
  }
  const withMark = session.encodeSession(uid, "demo");
  const data = JSON.parse(Buffer.from(withMark.split(".")[0], "base64url").toString("utf8")) as Record<string, unknown>;
  delete data.via;
  cookieJar.value = resign(data);
}

function resign(payload: Record<string, unknown>): string {
  // Mesma derivação de chave do servidor com o segredo de desenvolvimento dos testes.
  const key = createHmac("sha256", process.env.SESSION_COOKIE_SECRET ?? "dev-only-secret").update("interos-session-v1").digest();
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
}

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  users.clear();
  cookieJar.value = null;
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("regra da trava (pura)", () => {
  it("vale só com o ERP em produção e para sessão que não é login verificado", () => {
    expect(sessionLockApplies("demo", "producao")).toBe(true);
    expect(sessionLockApplies(undefined, "producao")).toBe(true); // cookie antigo: na dúvida, fecha
    expect(sessionLockApplies("auth", "producao")).toBe(false);
    expect(sessionLockApplies("demo", "homologacao")).toBe(false);
    expect(sessionLockApplies("demo", null)).toBe(false);
    expect(sessionLockApplies(undefined, undefined)).toBe(false);
  });

  it("lockPermissions tira as chaves de `keys` e de `has()` e diz o que tirou", () => {
    const full = resolvePermissions({ role: "admin", departmentId: "diretoria" });
    const { permissions, removed } = lockPermissions(full);
    for (const key of SESSION_LOCKED_KEYS) {
      expect(full.has(key), `${key} no perfil do admin`).toBe(true);
      expect(permissions.has(key), `${key} has()`).toBe(false);
      expect(permissions.keys.has(key), `${key} keys`).toBe(false);
      expect(removed.has(key), `${key} removed`).toBe(true);
    }
    expect(removed.size).toBe(SESSION_LOCKED_KEYS.size);
    // Todo o resto fica idêntico.
    expect([...permissions.keys].sort()).toEqual([...full.keys].filter((k) => !SESSION_LOCKED_KEYS.has(k)).sort());
    expect(permissions.scopes).toBe(full.scopes);
    expect(permissions.activeModules).toBe(full.activeModules);
    // O objeto original não é alterado (a matriz padrão fica em cache por papel).
    expect(full.has("operacao.clientes.erp.alterar")).toBe(true);
  });

  it("quem não tem as chaves não perde nada", () => {
    const vendas = resolvePermissions({ role: "colaborador", departmentId: "vendas" });
    const { permissions, removed } = lockPermissions(vendas);
    expect(removed.size).toBe(0);
    expect([...permissions.keys].sort()).toEqual([...vendas.keys].sort());
  });
});

describe("lista travada × catálogo", () => {
  it("toda chave travada existe no catálogo", () => {
    for (const key of SESSION_LOCKED_KEYS) expect(NODE_BY_KEY.has(key), key).toBe(true);
  });

  it("toda chave do catálogo que fala de ERP está travada (chave nova de ERP tem de entrar na lista)", () => {
    const erpKeys = PERMISSION_KEYS.filter((k) => /(^|[.-])erp([.-]|$)/.test(k));
    expect(erpKeys.length).toBeGreaterThanOrEqual(10);
    const locked = new Set<string>(ERP_SESSION_LOCKED_KEYS);
    expect(erpKeys.filter((k) => !locked.has(k))).toEqual([]);
    // E nada na lista do ERP que não seja do ERP.
    expect(ERP_SESSION_LOCKED_KEYS.filter((k) => !erpKeys.includes(k))).toEqual([]);
  });

  it("os caminhos para fabricar um login verificado estão travados", () => {
    expect([...IDENTITY_SESSION_LOCKED_KEYS].sort()).toEqual(["admin.acessos.gerir", "admin.usuarios.alterar-papel", "admin.usuarios.ativar", "admin.usuarios.criar", "admin.usuarios.redefinir-senha"]);
  });
});

describe("sessão × ambiente do ERP (getCurrentUser)", () => {
  const ERP_WRITE: PermissionKey = "operacao.clientes.erp.alterar";

  it("login verificado + produção: mantém tudo, sem trava", async () => {
    addUser("user_admin", "admin");
    erp("producao");
    signIn("user_admin", "auth");
    const user = await session.getCurrentUser();
    expect(user?.sessionLock).toBeUndefined();
    for (const key of SESSION_LOCKED_KEYS) expect(user?.permissions.has(key), key).toBe(true);
    expect((await session.requirePermission(ERP_WRITE)).id).toBe("user_admin");
  });

  it("acesso rápido + produção: perde exatamente as chaves travadas", async () => {
    const admin = addUser("user_admin", "admin");
    erp("producao");
    signIn("user_admin", "demo");
    const user = await session.getCurrentUser();
    const full = resolvePermissions(admin, { roleProfile: null, userOverride: null, organization: null });
    expect(user?.sessionLock?.reason).toBe("acesso-rapido");
    expect([...(user?.sessionLock?.keys ?? [])].sort()).toEqual([...SESSION_LOCKED_KEYS].sort());
    for (const key of SESSION_LOCKED_KEYS) {
      expect(user?.permissions.has(key), `${key} has()`).toBe(false);
      expect(user?.permissions.keys.has(key), `${key} keys`).toBe(false);
      expect(session.can(user!, key), `${key} can()`).toBe(false);
    }
    expect([...user!.permissions.keys].sort()).toEqual([...full.keys].filter((k) => !SESSION_LOCKED_KEYS.has(k)).sort());
    // Continua administrador para o resto (ex.: a tela de Integrações e a edição de usuários).
    expect(session.can(user!, "admin.integracoes.ver")).toBe(true);
    expect(session.can(user!, "admin.usuarios.editar")).toBe(true);
  });

  it("cookie antigo (sem a marca) + produção: tratado como acesso rápido", async () => {
    addUser("user_admin", "admin");
    erp("producao");
    signIn("user_admin", null);
    const user = await session.getCurrentUser();
    expect(user?.sessionLock).toBeDefined();
    expect(user?.permissions.has(ERP_WRITE)).toBe(false);
  });

  it("acesso rápido em homologação ou com a integração desligada: nada muda", async () => {
    addUser("user_admin", "admin");
    for (const environment of ["homologacao", null] as const) {
      erp(environment);
      signIn("user_admin", "demo");
      const user = await session.getCurrentUser();
      expect(user?.sessionLock, String(environment)).toBeUndefined();
      for (const key of SESSION_LOCKED_KEYS) expect(user?.permissions.has(key), `${environment} ${key}`).toBe(true);
    }
  });

  it("ambiente de produção sem URL válida = integração desligada (nada a proteger, sem trava)", async () => {
    addUser("user_admin", "admin");
    process.env.ERP_INTERCERT_AMBIENTE = "producao";
    delete process.env.ERP_INTERCERT_URL;
    signIn("user_admin", "demo");
    expect((await session.getCurrentUser())?.sessionLock).toBeUndefined();
  });

  it("quem não tem chave do ERP entra pelo acesso rápido sem perder nada (trava presente, lista vazia)", async () => {
    addUser("user_vendas", "colaborador", "vendas");
    erp("producao");
    signIn("user_vendas", "demo");
    const user = await session.getCurrentUser();
    expect(user?.sessionLock?.keys.size).toBe(0);
  });

  it("diretoria no acesso rápido perde a leitura do ERP (aba, histórico e Torre)", async () => {
    addUser("user_dir", "diretoria");
    erp("producao");
    signIn("user_dir", "demo");
    const user = await session.getCurrentUser();
    for (const key of ["operacao.clientes.erp.ver", "operacao.clientes.erp-historico.ver", "operacao.clientes.erp-torre.ver"] as const) {
      expect(user?.sessionLock?.keys.has(key), key).toBe(true);
      expect(user?.permissions.has(key), key).toBe(false);
    }
  });
});

describe("negação pela trava: mensagem, destino, menu e rotas", () => {
  beforeEach(() => {
    addUser("user_admin", "admin");
    erp("producao");
    signIn("user_admin", "demo");
  });

  it("server action: PermissionError com a mensagem da trava, em todas as chaves travadas", async () => {
    for (const key of SESSION_LOCKED_KEYS) {
      const error = await session.requirePermission(key).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error, key).toBeInstanceOf(PermissionError);
      expect((error as Error).message, key).toBe(SESSION_LOCK_MESSAGE);
    }
  });

  it("chave adicional (requireAlso) usa a mesma mensagem; chave que a pessoa não tem segue genérica", async () => {
    const user = (await session.getCurrentUser())!;
    expect(() => session.requireAlso(user, "admin.usuarios.alterar-papel")).toThrow(SESSION_LOCK_MESSAGE);
    expect(() => session.requireAlso(user, "admin.usuarios.editar")).not.toThrow();
    users.clear();
    addUser("user_vendas", "colaborador", "vendas");
    signIn("user_vendas", "demo");
    await expect(session.requirePermission("operacao.clientes.erp.alterar")).rejects.toThrow(session.ACCESS_DENIED_MESSAGE);
  });

  it("route handler: 403 com a mensagem da trava", async () => {
    const res = await session.requireApiPermission("admin.integracoes.erp-catalogo");
    expect(res).toBeInstanceOf(Response);
    expect((res as Response).status).toBe(403);
    expect(((await (res as Response).json()) as { error: string }).error).toBe(SESSION_LOCK_MESSAGE);
  });

  it("página: redireciona para o aviso próprio do Meu Dia", async () => {
    await expect(session.requireScreen("admin.empresas-erp")).rejects.toThrow(`REDIRECT ${SESSION_LOCK_REDIRECT}`);
    // Tela que a sessão continua podendo abrir.
    expect((await session.requireScreen("admin.integracoes")).id).toBe("user_admin");
  });

  it("menu e mapa de rotas escondem Empresas ERP e a aba Módulos ERP", async () => {
    const user = (await session.getCurrentUser())!;
    expect(canSeeHref(user, "/admin/empresas-erp")).toBe(false);
    expect(canSeeHref(user, "/admin/integracoes")).toBe(true);
    const hrefs = filterNavigation(user).flatMap((s) => s.items.map((i) => i.href));
    expect(hrefs).not.toContain("/admin/empresas-erp");
    expect(hrefs).toContain("/admin/integracoes");
    // Mapa que vai ao navegador para esconder links: a rota de Empresas ERP e a aba Módulos ERP saem.
    const erpEntries = (u: typeof user) => JSON.stringify(hrefAccessMap(u)).match(/empresas-erp|"erp"/g) ?? [];
    signIn("user_admin", "auth");
    const verified = (await session.getCurrentUser())!;
    expect(erpEntries(verified).length).toBeGreaterThan(0);
    expect(JSON.stringify(hrefAccessMap(user))).not.toBe(JSON.stringify(hrefAccessMap(verified)));
  });

  it("a mesma pessoa, com login verificado, abre tudo de novo", async () => {
    signIn("user_admin", "auth");
    expect((await session.requireScreen("admin.empresas-erp")).sessionLock).toBeUndefined();
    const user = (await session.getCurrentUser())!;
    expect(canSeeHref(user, "/admin/empresas-erp")).toBe(true);
  });
});
