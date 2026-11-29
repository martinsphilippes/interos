/**
 * Ordem do encerramento de sessões nas ações do administrador (src/server/auth/auth-admin.ts):
 * - primeiro as sessões do Supabase Auth, depois o corte do INTEROS (users.sessionsRevokedAt). Nessa ordem, uma entrada
 *   conferida no Supabase antes da exclusão tem hora de sessão anterior ao corte e cai;
 * - senha nova ou login desativado cortam; nome ou reativação não;
 * - encerrar as sessões (troca de papel, desativação) grava o corte do INTEROS mesmo sem login no Auth (ou com falha
 *   nele), e o erro sobe depois.
 * As funções SQL e o corte no banco são testados em tests/docdb/docdb.dbtest.ts e tests/auth/session-revocation.dbtest.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const sql = { failure: null as Error | null };

vi.mock("@/server/docdb", () => ({
  autoId: () => "user_auto",
  docdb: {
    sql: () => (strings: TemplateStringsArray) => {
      calls.push(/interos\.(\w+)/.exec(strings.join(""))?.[1] ?? "sql");
      return sql.failure ? Promise.reject(sql.failure) : Promise.resolve([]);
    },
  },
}));
vi.mock("@/server/auth/session-revocation", () => ({
  revokeSessionsBefore: vi.fn(async (uid: string, cutoffMs: number) => {
    calls.push(`corte:${uid}`);
    return cutoffMs;
  }),
}));

const { authAdmin, AuthAdminError } = await import("@/server/auth/auth-admin");

beforeEach(() => {
  calls.length = 0;
  sql.failure = null;
});

describe("encerrar sessões: Supabase Auth primeiro, corte do INTEROS depois", () => {
  it("senha redefinida e login desativado: a função SQL (que encerra as sessões no Auth) roda antes do corte", async () => {
    await authAdmin.updateUser("user_x", { password: "senha-nova-123" });
    expect(calls).toEqual(["auth_update_user", "corte:user_x"]);
    calls.length = 0;
    await authAdmin.updateUser("user_x", { disabled: true });
    expect(calls).toEqual(["auth_update_user", "corte:user_x"]);
  });

  it("só o nome, ou reativar o login: não corta", async () => {
    await authAdmin.updateUser("user_x", { displayName: "Novo nome" });
    await authAdmin.updateUser("user_x", { disabled: false });
    expect(calls).toEqual(["auth_update_user", "auth_update_user"]);
  });

  it("falha ao trocar a senha no Auth: nada é cortado (a senha não mudou) e o erro sobe", async () => {
    sql.failure = new Error("auth/invalid-password");
    await expect(authAdmin.updateUser("user_x", { password: "123" })).rejects.toBeInstanceOf(AuthAdminError);
    expect(calls).toEqual(["auth_update_user"]);
  });

  it("encerrar as sessões (troca de papel, desativação): exclui as do Auth e só depois corta as do INTEROS", async () => {
    await authAdmin.revokeRefreshTokens("user_x");
    expect(calls).toEqual(["auth_revoke_sessions", "corte:user_x"]);
  });

  it("sem login no Auth, ou com falha nele: o corte do INTEROS é gravado e o erro sobe depois", async () => {
    sql.failure = new Error("auth/user-not-found");
    await expect(authAdmin.revokeRefreshTokens("user_doc")).rejects.toMatchObject({ code: "auth/user-not-found" });
    expect(calls).toEqual(["auth_revoke_sessions", "corte:user_doc"]);
    calls.length = 0;
    sql.failure = new Error("conexão perdida");
    await expect(authAdmin.revokeRefreshTokens("user_doc")).rejects.toThrow("conexão perdida");
    expect(calls).toEqual(["auth_revoke_sessions", "corte:user_doc"]);
  });
});
