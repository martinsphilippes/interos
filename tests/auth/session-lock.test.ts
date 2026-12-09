/**
 * Trava de sessão (src/server/auth/session-lock.ts, aplicada em getCurrentUser):
 * - em produção, toda sessão que não é login verificado (acesso rápido, ou cookie antigo sem a marca) perde as chaves
 *   do ERP e as de logins/papéis/perfis — em `has()` e em `keys` —, QUALQUER que seja o ERP ligado (produção,
 *   homologação ou nenhum): um login fabricado antes da virada valeria depois;
 * - login verificado mantém tudo; fora de produção (desenvolvimento e testes) a trava não vale;
 * - a negação tem mensagem e destino próprios (não é "sem permissão");
 * - o clique no acesso rápido emite mesmo um cookie "demo" e o login pelo Supabase Auth emite "auth";
 * - toda chave do catálogo que fala de ERP, e toda chave que guarda uma função de src/server/erp, está na lista
 *   travada; e toda action do ERP é recusada para a sessão travada;
 * - entrar por um link de e-mail ("Esqueci minha senha") derruba as sessões abertas antes, inclusive uma senha
 *   plantada por outra pessoa e um cookie emitido um instante antes, no mesmo segundo;
 * - a hora da sessão é o início da entrada, em milissegundos: quem fica entrando de novo (com ou sem o pedido de
 *   encerrar as outras sessões) não escapa de um corte posterior, e um corte gravado enquanto a entrada acontecia
 *   (ou no futuro) recusa a entrada (409) em vez de emitir um cookie que já nasceria encerrado.
 * (A edição de usuário pela sessão travada fica em tests/admin/update-user.test.ts.)
 */
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@/domain/types";
import { NODE_BY_KEY, PERMISSION_KEYS, SCREENS, nodeViewKey, type PermissionKey, type ScreenNodeKey } from "@/domain/permissions";
import { sessionLockText } from "@/lib/session-lock-text";

const cookieJar = { value: null as string | null };
const users = new Map<string, User>();
const access = { poisoned: false };

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: () => (cookieJar.value ? { value: cookieJar.value } : undefined),
    set: (_name: string, value: string) => {
      cookieJar.value = value;
    },
    delete: () => {
      cookieJar.value = null;
    },
  })),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/db", () => ({
  getById: vi.fn(async (_collection: string, id: string) => users.get(id) ?? null),
  list: vi.fn(async () => [...users.values()]),
  update: vi.fn(async (_collection: string, id: string, data: Partial<User>) => {
    const user = users.get(id);
    if (user) users.set(id, { ...user, ...data });
  }),
}));
vi.mock("@/server/auth/permission-store", () => ({
  loadAccessDocs: vi.fn(async () => {
    const docs = { roleProfile: null, userOverride: null, organization: null, degraded: false };
    // Leitura dos ajustes que quebra ao ser usada: getCurrentUser cai na matriz padrão (modo degradado).
    if (access.poisoned) Object.defineProperty(docs, "roleProfile", { get: () => { throw new Error("falha simulada"); } });
    return docs;
  }),
  permissionsForUser: vi.fn(),
  resolvePermissionsForUser: vi.fn(),
}));
vi.mock("@/lib/demo-mode", () => ({ isDemoMode: () => true }));
// Corte das sessões sobre o mapa de usuários, com as regras do real (hora exata, nunca para trás); o real é testado no
// banco (tests/auth/session-revocation.dbtest.ts).
const revocation = { fail: false };
vi.mock("@/server/auth/session-revocation", () => ({
  revokeSessionsBefore: vi.fn(async (uid: string, cutoffMs: number) => {
    if (revocation.fail) throw new Error("banco fora do ar (simulado)");
    const user = users.get(uid);
    if (!user) return cutoffMs;
    const current = Date.parse(user.sessionsRevokedAt ?? "") || 0;
    if (current >= cutoffMs) return current;
    users.set(uid, { ...user, sessionsRevokedAt: new Date(cutoffMs).toISOString() });
    return cutoffMs;
  }),
}));
vi.mock("@/server/auth/supabase-identity", async () => {
  // Real: authMethodsOf, enteredByEmailLink e IdentityError. Simulado: a ida ao Supabase ("token-de-<uid>[#método]").
  const actual = await vi.importActual<typeof import("@/server/auth/supabase-identity")>("@/server/auth/supabase-identity");
  return {
    ...actual,
    verifyAccessToken: vi.fn(async (token: string) => {
      const [base, method] = token.split("#");
      return { uid: base.replace(/^token-de-/, ""), email: "x@teste.local", provider: "email", methods: [method ?? "password"] };
    }),
  };
});

const session = await import("@/server/auth/session");
const { ERP_SESSION_LOCKED_KEYS, IDENTITY_SESSION_LOCKED_KEYS, SESSION_LOCKED_KEYS, SESSION_LOCK_MESSAGE, SESSION_LOCK_REDIRECT, lockPermissions, sessionLockApplies, sessionLockLosses, sessionLockReason } = await import("@/server/auth/session-lock");
const { resolvePermissions, canSeeHref } = await import("@/server/auth/permissions");
const { hrefAccessMap, filterNavigation } = await import("@/server/auth/navigation");
const { PermissionError } = await import("@/server/auth/errors");

const iso = "2026-11-29T12:00:00.000Z";
function addUser(id: string, role: User["role"], departmentId: User["departmentId"] = "diretoria"): User {
  const user = { id, organizationId: "intercert", createdAt: iso, updatedAt: iso, name: id, email: `${id}@teste.local`, role, departmentId, active: true } as User;
  users.set(id, user);
  return user;
}

const SECRET = "segredo-de-sessao-dos-testes-com-mais-de-32-caracteres";
function signed(payload: Record<string, unknown>): string {
  const key = createHmac("sha256", SECRET).update("interos-session-v1").digest();
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
}

/** Entra como o usuário pelo caminho indicado (null = cookie antigo, sem a marca). */
function signIn(uid: string, via: "auth" | "demo" | null) {
  const iat = Math.floor(Date.now() / 1000);
  cookieJar.value = via ? session.encodeSession(uid, via) : signed({ uid, iat, exp: iat + 3600 });
}

function erp(environment: "producao" | "homologacao" | null) {
  if (environment) {
    vi.stubEnv("ERP_INTERCERT_URL", "https://erp.example");
    vi.stubEnv("ERP_INTERCERT_AMBIENTE", environment);
  } else {
    vi.stubEnv("ERP_INTERCERT_URL", "");
    vi.stubEnv("ERP_INTERCERT_AMBIENTE", "");
  }
}

beforeEach(() => {
  // A trava só vale em produção: os testes do caminho real ligam NODE_ENV=production (e o segredo que ela exige).
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("SESSION_COOKIE_SECRET", SECRET);
  erp(null);
  users.clear();
  cookieJar.value = null;
  access.poisoned = false;
  revocation.fail = false;
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("regra da trava (pura)", () => {
  it("vale em produção para toda sessão que não é login verificado; fora de produção, não vale", () => {
    expect(sessionLockApplies("demo", true)).toBe(true);
    expect(sessionLockApplies(undefined, true)).toBe(true); // cookie antigo: na dúvida, fecha
    expect(sessionLockApplies("auth", true)).toBe(false);
    expect(sessionLockApplies("demo", false)).toBe(false);
    expect(sessionLockApplies(undefined, false)).toBe(false);
    expect(sessionLockReason("demo")).toBe("acesso-rapido");
    expect(sessionLockReason(undefined)).toBe("sessao-antiga");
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
    expect(full.keys.has("admin.usuarios.criar")).toBe(true);
  });

  it("quem não tem as chaves não perde nada; as perdas são contadas em duas metades", () => {
    const vendas = resolvePermissions({ role: "colaborador", departmentId: "vendas" });
    const { permissions, removed } = lockPermissions(vendas);
    expect(removed.size).toBe(0);
    expect([...permissions.keys].sort()).toEqual([...vendas.keys].sort());
    expect(sessionLockLosses({ keys: removed })).toEqual({ erp: false, identity: false });
    expect(sessionLockLosses(undefined)).toEqual({ erp: false, identity: false });
    expect(sessionLockLosses({ keys: new Set<PermissionKey>(["operacao.clientes.erp.ver"]) })).toEqual({ erp: true, identity: false });
    expect(sessionLockLosses({ keys: new Set<PermissionKey>(["admin.acessos.gerir"]) })).toEqual({ erp: false, identity: true });
    expect(sessionLockLosses({ keys: lockPermissions(resolvePermissions({ role: "admin", departmentId: "diretoria" })).removed })).toEqual({ erp: true, identity: true });
  });
});

describe("lista travada × catálogo", () => {
  it("toda chave travada existe no catálogo, e as duas listas não se misturam", () => {
    for (const key of SESSION_LOCKED_KEYS) expect(NODE_BY_KEY.has(key), key).toBe(true);
    expect(SESSION_LOCKED_KEYS.size).toBe(ERP_SESSION_LOCKED_KEYS.length + IDENTITY_SESSION_LOCKED_KEYS.length);
  });

  it("toda chave do catálogo que fala de ERP está travada (chave nova de ERP tem de entrar na lista)", () => {
    const erpKeys = PERMISSION_KEYS.filter((k) => /(^|[.-])erp([.-]|$)/.test(k));
    expect(erpKeys.length).toBeGreaterThanOrEqual(10);
    const locked = new Set<string>(ERP_SESSION_LOCKED_KEYS);
    expect(erpKeys.filter((k) => !locked.has(k))).toEqual([]);
    // E nada na lista do ERP que não seja do ERP.
    expect(ERP_SESSION_LOCKED_KEYS.filter((k) => !erpKeys.includes(k))).toEqual([]);
  });

  it("toda chave que guarda uma função de src/server/erp está travada, qualquer que seja o nome da chave", () => {
    const inErp = (ref: string) => ref.startsWith("src/server/erp/");
    const owners = new Map<string, string[]>(); // chave → funções do ERP que ela guarda
    const note = (key: string, refs: readonly string[]) => {
      const hits = refs.filter(inErp);
      if (hits.length) owners.set(key, [...(owners.get(key) ?? []), ...hits]);
    };
    for (const screen of SCREENS) {
      note(nodeViewKey(screen.key as ScreenNodeKey), (screen.viewGuards ?? []).map((g) => g.guard));
      for (const section of screen.sections) note(nodeViewKey(section.key as ScreenNodeKey), (section.viewGuards ?? []).map((g) => g.guard));
      for (const action of screen.actions) note(action.key, [...action.guards, ...(action.checkedIn ?? [])]);
    }
    // O catálogo conhece as funções do ERP (se isto zerar, o formato dos guards mudou e o teste deixou de conferir).
    expect([...owners.values()].flat().length).toBeGreaterThanOrEqual(10);
    const locked = new Set<string>(ERP_SESSION_LOCKED_KEYS);
    expect([...owners.keys()].filter((k) => !locked.has(k))).toEqual([]);
  });

  it("os caminhos para fabricar (ou destruir) um login verificado estão travados", () => {
    expect([...IDENTITY_SESSION_LOCKED_KEYS].sort()).toEqual([
      "admin.acessos.gerir",
      "admin.parceiros.carteira.editar",
      "admin.parceiros.criar",
      "admin.parceiros.editar",
      "admin.parceiros.equipe.convidar",
      "admin.parceiros.equipe.desligar",
      "admin.parceiros.equipe.editar",
      "admin.parceiros.equipe.senha",
      "admin.parceiros.solicitacoes.decidir",
      "admin.parceiros.submodulos.editar",
      "admin.usuarios.alterar-papel",
      "admin.usuarios.ativar",
      "admin.usuarios.criar",
      "admin.usuarios.excluir",
      "admin.usuarios.redefinir-senha",
    ]);
    // Toda action de src/server/admin/actions.ts que grava login, papel, situação ou perfil é guardada por uma delas.
    const identity = new Set<string>(IDENTITY_SESSION_LOCKED_KEYS);
    const guardedByIdentity = SCREENS.flatMap((s) => s.actions)
      .filter((a) => identity.has(a.key))
      .flatMap((a) => [...a.guards, ...(a.checkedIn ?? [])]);
    for (const fn of ["createUser", "resetUserPassword", "setUserActive", "deleteUser", "savePermissionProfile", "saveUserPermissionOverrides"]) {
      expect(guardedByIdentity.some((ref) => ref.startsWith(`src/server/admin/actions.ts#${fn}`)), fn).toBe(true);
    }
    // Portal do Contador: toda action da Administração › Parceiros (escritório, submódulos, convite e login das
    // pessoas do portal, carteira com dados de clientes) é guardada por uma chave travada.
    const partnerAdmin = SCREENS.find((s) => s.key === "admin.parceiros")!;
    const partnerGuards = partnerAdmin.actions.flatMap((a) => a.guards);
    expect(partnerGuards.length).toBeGreaterThanOrEqual(11);
    for (const ref of partnerGuards) expect(guardedByIdentity, ref).toContain(ref);
  });
});

describe("sessão em produção (getCurrentUser)", () => {
  const ERP_WRITE: PermissionKey = "operacao.clientes.erp.alterar";

  it("login verificado: mantém tudo, sem trava, com o ERP em produção", async () => {
    addUser("user_admin", "admin");
    erp("producao");
    signIn("user_admin", "auth");
    const user = await session.getCurrentUser();
    expect(user?.sessionLock).toBeUndefined();
    for (const key of SESSION_LOCKED_KEYS) expect(user?.permissions.has(key), key).toBe(true);
    expect((await session.requirePermission(ERP_WRITE)).id).toBe("user_admin");
  });

  it("acesso rápido: perde exatamente as chaves travadas, QUALQUER que seja o ERP ligado (produção, homologação ou nenhum)", async () => {
    const admin = addUser("user_admin", "admin");
    const full = resolvePermissions(admin, { roleProfile: null, userOverride: null, organization: null });
    for (const environment of ["producao", "homologacao", null] as const) {
      erp(environment);
      signIn("user_admin", "demo");
      const user = await session.getCurrentUser();
      expect(user?.sessionLock?.reason, String(environment)).toBe("acesso-rapido");
      expect([...(user?.sessionLock?.keys ?? [])].sort(), String(environment)).toEqual([...SESSION_LOCKED_KEYS].sort());
      for (const key of SESSION_LOCKED_KEYS) {
        expect(user?.permissions.has(key), `${environment} ${key} has()`).toBe(false);
        expect(user?.permissions.keys.has(key), `${environment} ${key} keys`).toBe(false);
        expect(session.can(user!, key), `${environment} ${key} can()`).toBe(false);
      }
      expect([...user!.permissions.keys].sort()).toEqual([...full.keys].filter((k) => !SESSION_LOCKED_KEYS.has(k)).sort());
      // Continua administrador para o resto (ex.: a tela de Integrações e a edição de usuários).
      expect(session.can(user!, "admin.integracoes.ver")).toBe(true);
      expect(session.can(user!, "admin.usuarios.editar")).toBe(true);
    }
  });

  it("rótulo errado não abre o ERP: homologação apontando para qualquer endereço continua travada", async () => {
    addUser("user_admin", "admin");
    vi.stubEnv("ERP_INTERCERT_URL", "https://intercerterp.vercel.app");
    vi.stubEnv("ERP_INTERCERT_AMBIENTE", "homologacao");
    signIn("user_admin", "demo");
    await expect(session.requirePermission("operacao.clientes.erp.provisionar")).rejects.toThrow(SESSION_LOCK_MESSAGE);
  });

  it("cookie antigo (sem a marca): continua logado, travado, com o motivo próprio", async () => {
    addUser("user_admin", "admin");
    signIn("user_admin", null);
    const user = await session.getCurrentUser();
    expect(user?.id).toBe("user_admin");
    expect(user?.sessionLock?.reason).toBe("sessao-antiga");
    expect(user?.permissions.has(ERP_WRITE)).toBe(false);
    expect(user?.permissions.has("admin.usuarios.redefinir-senha")).toBe(false);
  });

  it("modo degradado (ajustes de acesso ilegíveis): a trava vale do mesmo jeito", async () => {
    addUser("user_admin", "admin");
    access.poisoned = true;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    signIn("user_admin", "demo");
    const user = await session.getCurrentUser();
    expect(user?.permissions.degraded).toBe(true);
    expect(user?.sessionLock?.keys.size).toBe(SESSION_LOCKED_KEYS.size);
    expect(user?.permissions.has(ERP_WRITE)).toBe(false);
    signIn("user_admin", "auth");
    expect((await session.getCurrentUser())?.permissions.has(ERP_WRITE)).toBe(true);
    quiet.mockRestore();
  });

  it("quem não tem as chaves entra pelo acesso rápido sem perder nada (trava presente, lista vazia)", async () => {
    addUser("user_vendas", "colaborador", "vendas");
    signIn("user_vendas", "demo");
    const user = await session.getCurrentUser();
    expect(user?.sessionLock?.keys.size).toBe(0);
    expect(session.sessionLockLosses(user?.sessionLock)).toEqual({ erp: false, identity: false });
  });

  it("diretoria no acesso rápido perde só a leitura do ERP (aba, histórico e Torre)", async () => {
    addUser("user_dir", "diretoria");
    signIn("user_dir", "demo");
    const user = await session.getCurrentUser();
    expect([...(user?.sessionLock?.keys ?? [])].sort()).toEqual(["operacao.clientes.erp-historico.ver", "operacao.clientes.erp-torre.ver", "operacao.clientes.erp.ver"]);
    expect(session.sessionLockLosses(user?.sessionLock)).toEqual({ erp: true, identity: false });
  });

  it("fora de produção (desenvolvimento e testes) a trava não vale", async () => {
    addUser("user_admin", "admin");
    erp("producao");
    for (const env of ["development", "test"]) {
      vi.stubEnv("NODE_ENV", env);
      signIn("user_admin", "demo");
      const user = await session.getCurrentUser();
      expect(user?.sessionLock, env).toBeUndefined();
      expect(user?.permissions.has(ERP_WRITE), env).toBe(true);
    }
  });
});

describe("do clique ao cookie: quem marca a sessão", () => {
  it("o acesso rápido emite um cookie 'demo' e a sessão dele fica travada", async () => {
    addUser("user_admin", "admin");
    const { demoSignInAction } = await import("@/server/auth/demo-actions");
    const result = await demoSignInAction({ userId: "user_admin" });
    expect(result).toEqual({ ok: true, data: { uid: "user_admin" } });
    expect(session.decodeSession(cookieJar.value!)?.via).toBe("demo");
    const user = await session.getCurrentUser();
    expect(user?.sessionLock?.reason).toBe("acesso-rapido");
    await expect(session.requirePermission("admin.usuarios.criar")).rejects.toThrow(SESSION_LOCK_MESSAGE);
  });

  it("o login conferido no Supabase Auth emite um cookie 'auth' e a sessão dele não tem trava", async () => {
    addUser("user_admin", "admin");
    const { POST } = await import("@/app/api/auth/session/route");
    const response = await POST(new Request("https://interos.example/api/auth/session", { method: "POST", body: JSON.stringify({ accessToken: "token-de-user_admin", remember: true }) }));
    expect(response.status).toBe(200);
    expect(session.decodeSession(cookieJar.value!)?.via).toBe("auth");
    const user = await session.getCurrentUser();
    expect(user?.sessionLock).toBeUndefined();
    expect((await session.requirePermission("admin.usuarios.criar")).id).toBe("user_admin");
  });
});

describe("link de e-mail derruba as sessões abertas antes", () => {
  const login = async (token: string, extra: Record<string, unknown> = {}) => {
    const { POST } = await import("@/app/api/auth/session/route");
    return POST(new Request("https://interos.example/api/auth/session", { method: "POST", body: JSON.stringify({ accessToken: token, remember: true, ...extra }) }));
  };

  it("'Esqueci minha senha': a sessão aberta antes (ex.: com uma senha plantada) deixa de valer; a nova vale", async () => {
    addUser("user_admin", "admin");
    // Sessão verificada aberta há 5 segundos (por exemplo, por quem sabia a senha antiga).
    const old = session.encodeSession("user_admin", "auth", Date.now() - 5000);
    cookieJar.value = old;
    expect((await session.getCurrentUser())?.id).toBe("user_admin");
    // A pessoa troca a senha pelo link do e-mail.
    expect((await login("token-de-user_admin#recovery")).status).toBe(200);
    const fresh = cookieJar.value!;
    expect(users.get("user_admin")?.sessionsRevokedAt).toBeTruthy();
    expect((await session.getCurrentUser())?.id).toBe("user_admin"); // a nova sessão vale
    cookieJar.value = old;
    expect(await session.getCurrentUser()).toBeNull(); // a antiga, não
    cookieJar.value = fresh;
    expect((await session.getCurrentUser())?.sessionLock).toBeUndefined();
  });

  it("cookie emitido um instante antes, no MESMO segundo, também cai (sem janela de 1 segundo para quem fica renovando)", async () => {
    addUser("user_admin", "admin");
    const sameSecond = session.encodeSession("user_admin", "auth", Date.now() - 1);
    expect((await login("token-de-user_admin#recovery")).status).toBe(200);
    const fresh = cookieJar.value!;
    cookieJar.value = sameSecond;
    expect(await session.getCurrentUser()).toBeNull();
    cookieJar.value = fresh;
    expect((await session.getCurrentUser())?.id).toBe("user_admin");
  });

  it("corte gravado no futuro (relógio adiantado, edição manual): não volta, e nenhuma entrada sai — 409, sem cookie", async () => {
    const future = "2099-01-01T00:00:00.000Z";
    users.set("user_admin", { ...addUser("user_admin", "admin"), sessionsRevokedAt: future });
    const attempts: [string, Record<string, unknown>][] = [
      ["token-de-user_admin#password", {}],
      ["token-de-user_admin#recovery", {}],
      ["token-de-user_admin#password", { revokeOtherSessions: true }],
    ];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const [token, extra] of attempts) {
      cookieJar.value = null;
      const response = await login(token, extra);
      expect(response.status, token).toBe(409);
      expect(((await response.json()) as { code?: string }).code).toBe("sessions_revoked");
      expect(cookieJar.value, token).toBeNull();
    }
    warn.mockRestore();
    expect(users.get("user_admin")?.sessionsRevokedAt).toBe(future);
  });

  it("a tela de nova senha pede para encerrar as outras sessões: vale mesmo se o token não disser que veio do e-mail", async () => {
    addUser("user_admin", "admin");
    const other = session.encodeSession("user_admin", "auth", Date.now() - 5000);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await login("token-de-user_admin#password", { revokeOtherSessions: true })).status).toBe(200);
    expect(warn).toHaveBeenCalled(); // o token deveria dizer "recovery": a falta fica registrada
    warn.mockRestore();
    cookieJar.value = other;
    expect(await session.getCurrentUser()).toBeNull();
  });

  it("se o corte não puder ser gravado, ninguém entra (503) e nenhum cookie novo sai", async () => {
    addUser("user_admin", "admin");
    revocation.fail = true;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    cookieJar.value = null;
    expect((await login("token-de-user_admin#recovery")).status).toBe(503);
    quiet.mockRestore();
    expect(cookieJar.value).toBeNull();
  });

  it("login comum com senha (ou Microsoft) não derruba as outras sessões", async () => {
    addUser("user_admin", "admin");
    const other = session.encodeSession("user_admin", "auth", Date.now() - 5000);
    expect((await login("token-de-user_admin#password")).status).toBe(200);
    expect((await login("token-de-user_admin#oauth")).status).toBe(200);
    expect(users.get("user_admin")?.sessionsRevokedAt).toBeUndefined();
    cookieJar.value = other;
    expect((await session.getCurrentUser())?.id).toBe("user_admin");
  });

  describe("hora da sessão: o início da entrada, em milissegundos", () => {
    const at = (when: string | number) => vi.setSystemTime(new Date(when));
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("quem sabe a senha e fica entrando pedindo para encerrar as outras sessões não escapa da troca pelo e-mail no mesmo segundo", async () => {
      addUser("user_admin", "admin");
      at("2026-11-29T12:00:00.100Z");
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      expect((await login("token-de-user_admin#password", { revokeOtherSessions: true })).status).toBe(200);
      warn.mockRestore();
      const intruder = cookieJar.value!;
      expect(session.decodeSession(intruder)?.iatMs).toBe(Date.parse("2026-11-29T12:00:00.100Z"));
      // A dona da conta troca a senha pelo link do e-mail meio segundo depois.
      at("2026-11-29T12:00:00.600Z");
      expect((await login("token-de-user_admin#recovery")).status).toBe(200);
      const owner = cookieJar.value!;
      cookieJar.value = intruder;
      expect(await session.getCurrentUser()).toBeNull();
      cookieJar.value = owner;
      expect((await session.getCurrentUser())?.id).toBe("user_admin");
    });

    it("corte do administrador logo depois (senha redefinida, papel trocado) derruba a entrada anterior, com ou sem o pedido", async () => {
      addUser("user_admin", "admin");
      const { revokeSessionsBefore } = await import("@/server/auth/session-revocation");
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      for (const extra of [{ revokeOtherSessions: true }, {}]) {
        users.set("user_admin", { ...users.get("user_admin")!, sessionsRevokedAt: undefined });
        at("2026-11-29T12:00:00.100Z");
        expect((await login("token-de-user_admin#password", extra)).status).toBe(200);
        const earlier = cookieJar.value!;
        at("2026-11-29T12:00:00.140Z");
        await revokeSessionsBefore("user_admin", Date.now());
        cookieJar.value = earlier;
        expect(await session.getCurrentUser(), JSON.stringify(extra)).toBeNull();
      }
      warn.mockRestore();
    });

    it("conferida no Supabase antes de um corte e terminada depois dele: a entrada é recusada (409) e nenhum cookie sai", async () => {
      addUser("user_admin", "admin");
      const identity = await import("@/server/auth/supabase-identity");
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      for (const extra of [{}, { revokeOtherSessions: true }]) {
        users.set("user_admin", { ...users.get("user_admin")!, sessionsRevokedAt: undefined });
        at("2026-11-29T12:00:00.100Z");
        // Enquanto o Supabase confere o token, um administrador encerra as sessões desta pessoa.
        vi.mocked(identity.verifyAccessToken).mockImplementationOnce(async () => {
          users.set("user_admin", { ...users.get("user_admin")!, sessionsRevokedAt: "2026-11-29T12:00:00.105Z" });
          at("2026-11-29T12:00:00.130Z");
          return { uid: "user_admin", email: "x@teste.local", provider: "email", methods: ["password"] };
        });
        cookieJar.value = null;
        const response = await login("token-de-user_admin", extra);
        expect(response.status, JSON.stringify(extra)).toBe(409);
        expect(cookieJar.value, JSON.stringify(extra)).toBeNull();
        expect(users.get("user_admin")?.sessionsRevokedAt).toBe("2026-11-29T12:00:00.105Z"); // não volta
      }
      warn.mockRestore();
    });

    it("corte gravado entre a conferência e a emissão do cookie: o cookie tem a hora do início da entrada e cai", async () => {
      addUser("user_admin", "admin");
      const { revokeSessionsBefore } = await import("@/server/auth/session-revocation");
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const variants: [string, Record<string, unknown>][] = [
        ["token-de-user_admin#recovery", {}],
        ["token-de-user_admin#password", { revokeOtherSessions: true }],
      ];
      for (const [token, extra] of variants) {
        users.set("user_admin", { ...users.get("user_admin")!, sessionsRevokedAt: undefined });
        at("2026-11-29T12:00:00.100Z");
        vi.mocked(revokeSessionsBefore).mockImplementationOnce(async (_uid: string, cutoffMs: number) => {
          // O corte desta entrada é gravado; logo em seguida, antes de o cookie sair, um administrador encerra as sessões.
          users.set("user_admin", { ...users.get("user_admin")!, sessionsRevokedAt: "2026-11-29T12:00:00.120Z" });
          at("2026-11-29T12:00:00.130Z");
          return cutoffMs;
        });
        expect((await login(token, extra)).status, token).toBe(200);
        expect(session.decodeSession(cookieJar.value!)?.iatMs, token).toBe(Date.parse("2026-11-29T12:00:00.100Z"));
        expect(await session.getCurrentUser(), token).toBeNull();
      }
      warn.mockRestore();
    });

    it("cookie emitido com o início da entrada cai num corte gravado um instante depois, ainda que chegue depois dele", () => {
      const started = Date.parse("2026-11-29T12:00:00.100Z");
      const cookie = session.decodeSession(session.encodeSession("user_admin", "auth", started), started + 1000)!;
      expect(session.sessionIssuedMs(cookie)).toBe(started);
      expect(session.sessionIssuedMs(cookie) < Date.parse("2026-11-29T12:00:00.101Z")).toBe(true);
    });

    it("a hora da sessão nunca fica no futuro", async () => {
      at("2026-11-29T12:00:00.100Z");
      await session.createSession("user_admin", { via: "auth", issuedAtMs: Date.parse("2026-11-29T13:00:00.000Z") });
      expect(session.decodeSession(cookieJar.value!)?.iatMs).toBe(Date.parse("2026-11-29T12:00:00.100Z"));
    });

    it("cookie antigo (sem a hora em ms) usa o segundo do iat: cai também se for do mesmo segundo do corte", async () => {
      addUser("user_admin", "admin");
      at("2026-11-29T12:00:00.600Z");
      users.set("user_admin", { ...users.get("user_admin")!, sessionsRevokedAt: "2026-11-29T12:00:00.600Z" });
      const legacy = (second: string) => {
        const iat = Date.parse(second) / 1000;
        return signed({ uid: "user_admin", iat, exp: iat + 3600, via: "auth" });
      };
      cookieJar.value = legacy("2026-11-29T12:00:00.000Z"); // emitido às 12:00:00.9, por exemplo
      expect(await session.getCurrentUser()).toBeNull();
      cookieJar.value = legacy("2026-11-29T12:00:01.000Z");
      expect((await session.getCurrentUser())?.id).toBe("user_admin");
    });
  });

  it("lê o método de entrada do token (claim amr do Supabase), sem confiar em nada além disso", async () => {
    const { authMethodsOf, enteredByEmailLink } = await vi.importActual<typeof import("@/server/auth/supabase-identity")>("@/server/auth/supabase-identity");
    const jwt = (claims: unknown) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
    expect(authMethodsOf(jwt({ amr: [{ method: "recovery", timestamp: 1 }] }))).toEqual(["recovery"]);
    expect(authMethodsOf(jwt({ amr: [{ method: "password", timestamp: 1 }, { method: "otp", timestamp: 2 }] }))).toEqual(["password", "otp"]);
    expect(authMethodsOf(jwt({ amr: ["invite"] }))).toEqual(["invite"]);
    expect(authMethodsOf(jwt({ sub: "x" }))).toEqual([]);
    expect(authMethodsOf("não-é-jwt")).toEqual([]);
    expect(authMethodsOf("a.%%%.c")).toEqual([]);
    expect(enteredByEmailLink({ methods: ["recovery"] })).toBe(true);
    expect(enteredByEmailLink({ methods: ["invite"] })).toBe(true);
    expect(enteredByEmailLink({ methods: ["password"] })).toBe(false);
    expect(enteredByEmailLink({ methods: ["oauth"] })).toBe(false);
    expect(enteredByEmailLink({ methods: [] })).toBe(false);
  });
});

describe("negação pela trava: mensagem, destino, menu e rotas", () => {
  beforeEach(() => {
    addUser("user_admin", "admin");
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

  it("toda action do ERP (src/server/erp/actions.ts) é recusada com a mensagem da trava, antes de qualquer leitura", async () => {
    const actions = (await import("@/server/erp/actions")) as Record<string, unknown>;
    const names = Object.keys(actions).filter((name) => typeof actions[name] === "function");
    expect(names.length).toBeGreaterThanOrEqual(15);
    for (const name of names) {
      const result = (await (actions[name] as (input?: unknown) => Promise<{ ok: boolean; error?: string }>)({})) as { ok: boolean; error?: string };
      expect(result, name).toMatchObject({ ok: false, error: SESSION_LOCK_MESSAGE });
    }
  });

  it("chave adicional (requireAlso) usa a mesma mensagem; chave que a pessoa não tem segue genérica", async () => {
    const user = (await session.getCurrentUser())!;
    expect(() => session.requireAlso(user, "admin.usuarios.alterar-papel")).toThrow(SESSION_LOCK_MESSAGE);
    expect(() => session.requireAlso(user, "admin.usuarios.ativar")).toThrow(SESSION_LOCK_MESSAGE);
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

  it("página: redireciona para o aviso próprio do Meu Dia (tela única e tela compartilhada)", async () => {
    await expect(session.requireScreen("admin.empresas-erp")).rejects.toThrow(`REDIRECT ${SESSION_LOCK_REDIRECT}`);
    await expect(session.requireScreenAny(["admin.empresas-erp"])).rejects.toThrow(`REDIRECT ${SESSION_LOCK_REDIRECT}`);
    // Tela que a sessão continua podendo abrir, e o destino do aviso nunca é travado (sem laço).
    expect((await session.requireScreen("admin.integracoes")).id).toBe("user_admin");
    expect((await session.requireScreenAny(["admin.empresas-erp", "admin.integracoes"])).id).toBe("user_admin");
    expect((await session.requireScreen("inicio.meu-dia")).id).toBe("user_admin");
    expect(SESSION_LOCKED_KEYS.has("inicio.meu-dia.ver" as PermissionKey)).toBe(false);
  });

  it("menu e mapa de rotas: Empresas ERP e a aba Módulos ERP saem; com login verificado voltam", async () => {
    const locked = (await session.getCurrentUser())!;
    signIn("user_admin", "auth");
    const verified = (await session.getCurrentUser())!;
    expect(canSeeHref(locked, "/admin/empresas-erp")).toBe(false);
    expect(canSeeHref(verified, "/admin/empresas-erp")).toBe(true);
    expect(canSeeHref(locked, "/admin/integracoes")).toBe(true);
    const hrefs = (u: typeof locked) => filterNavigation(u).flatMap((s) => s.items.map((i) => i.href));
    expect(hrefs(locked)).not.toContain("/admin/empresas-erp");
    expect(hrefs(verified)).toContain("/admin/empresas-erp");
    expect(hrefs(locked)).toContain("/admin/integracoes");
    // Mapa que vai ao navegador para esconder links: a rota de Empresas ERP e a aba "erp" da ficha do cliente.
    const route = (u: typeof locked, test: (pattern: string) => boolean) => hrefAccessMap(u).routes.filter((r) => test(r.p));
    const companies = (u: typeof locked) => route(u, (p) => p.includes("empresas-erp"));
    expect(companies(verified).length).toBeGreaterThan(0);
    expect(companies(verified).every((r) => r.v)).toBe(true);
    expect(companies(locked).every((r) => !r.v)).toBe(true);
    const erpTab = (u: typeof locked) => hrefAccessMap(u).routes.filter((r) => r.t && "erp" in r.t).map((r) => r.t!.erp);
    expect(erpTab(verified).length).toBeGreaterThan(0);
    expect(erpTab(verified).every((open) => open === true)).toBe(true);
    expect(erpTab(locked).length).toBe(erpTab(verified).length);
    expect(erpTab(locked).every((open) => open === false)).toBe(true);
    expect(verified.sessionLock).toBeUndefined();
  });
});

describe("texto do aviso: só o que é verdade para a pessoa", () => {
  it("cita só a metade que a pessoa perdeu, e a causa certa", () => {
    const both = sessionLockText({ reason: "acesso-rapido", erp: true, identity: true });
    expect(both.cause).toMatch(/acesso rápido/);
    expect(both.closed).toMatch(/ERP/);
    expect(both.closed).toMatch(/usuários e acessos/);
    const onlyErp = sessionLockText({ reason: "acesso-rapido", erp: true, identity: false });
    expect(onlyErp.closed).toMatch(/ERP/);
    expect(onlyErp.closed).not.toMatch(/usuários/);
    const onlyIdentity = sessionLockText({ reason: "sessao-antiga", erp: false, identity: true });
    expect(onlyIdentity.cause).not.toMatch(/acesso rápido/);
    expect(onlyIdentity.closed).toMatch(/excluir/);
    expect(onlyIdentity.closed).toMatch(/ativar ou desativar/);
    expect(onlyIdentity.closed).not.toMatch(/ERP/);
    expect(both.how).toMatch(/Microsoft/);
  });
});
