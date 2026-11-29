/**
 * Edição de usuário (updateUser, src/server/admin/actions.ts) com a trava de sessão:
 * - a sessão de acesso rápido mantém a chave de editar cadastro, mas não troca papel nem situação (ativar/desativar,
 *   inclusive documento sem a situação) — recusa com a mensagem da trava, sem gravar nada;
 * - a edição chega à gravação conferida (replaceUserChecked): login verificado troca papel; sessão travada edita nome;
 * - salário: quem não vê não grava (o valor fica fora do patch, vale o do documento atual).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@/domain/types";

const cookieJar = { value: null as string | null };
const users = new Map<string, User>();
const actorOverride = { grants: null as Record<string, boolean> | null };

vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => (cookieJar.value ? { value: cookieJar.value } : undefined), set: vi.fn(), delete: vi.fn() })) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/db", () => ({
  ORG_ID: "intercert",
  getById: vi.fn(async (collection: string, id: string) => (collection === "users" ? (users.get(id) ?? null) : null)),
  list: vi.fn(async (collection: string) => (collection === "users" ? [...users.values()] : [])),
}));
vi.mock("@/server/auth/permission-store", () => ({
  loadAccessDocs: vi.fn(async () => ({ roleProfile: null, userOverride: actorOverride.grants ? { grants: actorOverride.grants } : null, organization: null, degraded: false })),
  permissionsForUser: vi.fn(),
  resolvePermissionsForUser: vi.fn(),
}));
const replaceUserChecked = vi.fn(async (read: User, patch: Partial<User>) => {
  users.set(read.id, { ...users.get(read.id)!, ...patch });
});
vi.mock("@/server/admin/user-store", async () => {
  const actual = await vi.importActual<typeof import("@/server/admin/user-store")>("@/server/admin/user-store");
  return { ...actual, replaceUserChecked };
});
const authAdmin = { updateUser: vi.fn(async () => undefined), revokeRefreshTokens: vi.fn(async () => undefined), createUser: vi.fn(), deleteUser: vi.fn(), listUsers: vi.fn() };
vi.mock("@/server/auth/auth-admin", () => ({ authAdmin }));
vi.mock("@/server/events", () => ({ emitEvent: vi.fn(async () => undefined) }));

const session = await import("@/server/auth/session");
const { updateUser } = await import("@/server/admin/actions");

const SECRET = "segredo-de-sessao-dos-testes-com-mais-de-32-caracteres";
const iso = "2026-11-29T12:00:00.000Z";
function addUser(id: string, role: User["role"], departmentId: User["departmentId"], extra: Partial<User> = {}): User {
  const user = { id, organizationId: "intercert", createdAt: iso, updatedAt: iso, name: id === "user_alvo" ? "Vendedor Teste" : "Administrador", email: `${id}@teste.local`, role, departmentId, active: true, baseSalary: 5000, ...extra } as User;
  users.set(id, user);
  return user;
}
function signIn(uid: string, via: "auth" | "demo") {
  cookieJar.value = session.encodeSession(uid, via);
}
const edit = (extra: Record<string, unknown> = {}) => ({ id: "user_alvo", name: "Vendedor Teste", role: "vendas", departmentId: "vendas", monthlyGoals: {}, active: true, baseSalary: 5000, ...extra });

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("SESSION_COOKIE_SECRET", SECRET);
  users.clear();
  actorOverride.grants = null;
  replaceUserChecked.mockClear();
  authAdmin.revokeRefreshTokens.mockClear();
  addUser("user_admin", "admin", "diretoria");
  addUser("user_alvo", "vendas", "vendas");
});
afterEach(() => vi.unstubAllEnvs());

describe("edição de usuário × trava de sessão", () => {
  it("login verificado troca o papel: passa pelas chaves e chega à gravação conferida", async () => {
    signIn("user_admin", "auth");
    expect(await updateUser(edit({ role: "gestor" }))).toEqual({ ok: true, data: { id: "user_alvo" } });
    expect(replaceUserChecked).toHaveBeenCalledTimes(1);
    const [read, patch] = replaceUserChecked.mock.calls[0];
    expect(read.role).toBe("vendas"); // a leitura em que as chaves foram conferidas
    expect(patch.role).toBe("gestor");
    expect(authAdmin.revokeRefreshTokens).toHaveBeenCalledWith("user_alvo"); // papel novo derruba as sessões dele
  });

  it("acesso rápido: trocar o papel é recusado com a mensagem da trava e nada é gravado", async () => {
    signIn("user_admin", "demo");
    expect(session.can((await session.getCurrentUser())!, "admin.usuarios.editar")).toBe(true);
    expect(await updateUser(edit({ role: "admin" }))).toEqual({ ok: false, error: session.SESSION_LOCK_MESSAGE });
    expect(replaceUserChecked).not.toHaveBeenCalled();
  });

  it("acesso rápido: ativar conta desativada, ou documento sem a situação, também é recusado", async () => {
    signIn("user_admin", "demo");
    users.set("user_alvo", { ...users.get("user_alvo")!, active: false });
    expect(await updateUser(edit({ active: true }))).toEqual({ ok: false, error: session.SESSION_LOCK_MESSAGE });
    const legacy = { ...users.get("user_alvo")! } as Partial<User>;
    delete legacy.active;
    users.set("user_alvo", legacy as User);
    expect(await updateUser(edit({ active: true }))).toEqual({ ok: false, error: session.SESSION_LOCK_MESSAGE });
    expect(replaceUserChecked).not.toHaveBeenCalled();
  });

  it("acesso rápido: editar só o cadastro (nome) continua possível e grava sem mexer no papel", async () => {
    signIn("user_admin", "demo");
    expect(await updateUser(edit({ name: "Vendedor Renomeado" }))).toEqual({ ok: true, data: { id: "user_alvo" } });
    const [, patch] = replaceUserChecked.mock.calls[0];
    expect(patch.name).toBe("Vendedor Renomeado");
    expect(patch.role).toBe("vendas");
    expect(patch.active).toBe(true);
  });

  it("salário: quem não vê não grava (fica fora do patch); quem vê grava", async () => {
    signIn("user_admin", "auth");
    actorOverride.grants = { "admin.usuarios.remuneracao.ver": false };
    expect(session.can((await session.getCurrentUser())!, "admin.usuarios.remuneracao.ver")).toBe(false);
    expect((await updateUser(edit({ name: "Outro Nome", baseSalary: undefined }))).ok).toBe(true);
    expect("baseSalary" in replaceUserChecked.mock.calls[0][1]).toBe(false);
    actorOverride.grants = null;
    replaceUserChecked.mockClear();
    expect((await updateUser(edit({ baseSalary: 6000 }))).ok).toBe(true);
    expect(replaceUserChecked.mock.calls[0][1].baseSalary).toBe(6000);
  });
});
