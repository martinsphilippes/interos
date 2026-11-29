/**
 * Lado do navegador da entrada (src/components/auth/session-client.ts):
 * - establishSession descarta a sessão do Supabase quando o INTEROS respondeu de vez (entrou, ou recusou com 4xx), mas
 *   a mantém em erro do servidor (5xx), para dar para tentar de novo — na tela de nova senha o link não serve duas vezes;
 * - "definir nova senha" grava a senha uma vez só: se a entrada falhar, a nova tentativa só refaz a entrada, com a
 *   sessão do link, e sempre pede para encerrar as outras sessões.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const discardSupabaseSession = vi.fn(async () => undefined);
vi.mock("@/lib/supabase/client", () => ({ discardSupabaseSession, getSupabaseBrowser: vi.fn() }));

const { establishSession, completePasswordReset, SessionError } = await import("@/components/auth/session-client");

const posted: Record<string, unknown>[] = [];
function respondWith(...statuses: number[]) {
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      posted.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      const status = statuses[Math.min(i++, statuses.length - 1)];
      return new Response(JSON.stringify(status === 200 ? { ok: true } : { error: `erro ${status}` }), { status, headers: { "content-type": "application/json" } });
    }),
  );
}

beforeEach(() => {
  posted.length = 0;
  discardSupabaseSession.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("establishSession", () => {
  it("entrou: descarta a sessão do Supabase; o pedido de encerrar sessões só vai quando pedido", async () => {
    respondWith(200);
    await establishSession("tok");
    expect(discardSupabaseSession).toHaveBeenCalledTimes(1);
    expect(posted[0]).toEqual({ accessToken: "tok", remember: true });
    await establishSession("tok", false, { revokeOtherSessions: true });
    expect(posted[1]).toEqual({ accessToken: "tok", remember: false, revokeOtherSessions: true });
  });

  it("recusa definitiva (4xx): descarta e mostra a mensagem do servidor", async () => {
    respondWith(403);
    await expect(establishSession("tok")).rejects.toThrow(SessionError);
    expect(discardSupabaseSession).toHaveBeenCalledTimes(1);
  });

  it("erro do servidor (5xx): mantém a sessão do Supabase para tentar de novo", async () => {
    respondWith(503);
    await expect(establishSession("tok")).rejects.toThrow("erro 503");
    expect(discardSupabaseSession).not.toHaveBeenCalled();
  });
});

describe("definir nova senha pelo link do e-mail", () => {
  const link = { accessToken: "do-link", refreshToken: "refresh-do-link" };
  function fakeAuth(session: { access_token: string } | null = { access_token: "do-link" }) {
    return {
      setSession: vi.fn(async () => ({ data: { session, user: null }, error: session ? null : new Error("link expirado") })),
      updateUser: vi.fn(async () => ({ data: { user: null }, error: null })),
      getSession: vi.fn(async () => ({ data: { session }, error: null })),
    };
  }

  it("entrada falhou no servidor: a senha foi gravada uma vez; a nova tentativa só refaz a entrada", async () => {
    const auth = fakeAuth();
    const state = { saved: false };
    respondWith(503, 200);
    await expect(completePasswordReset(auth as never, link, "senha-nova-1", state)).rejects.toThrow();
    expect(state.saved).toBe(true);
    expect(auth.updateUser).toHaveBeenCalledTimes(1);
    expect(await completePasswordReset(auth as never, link, "senha-nova-1", state)).toBe("entrou");
    expect(auth.updateUser).toHaveBeenCalledTimes(1); // não grava de novo
    expect(auth.setSession).toHaveBeenCalledTimes(1);
    expect(posted.map((p) => p.revokeOtherSessions)).toEqual([true, true]);
  });

  it("link inválido ou expirado: não grava nada", async () => {
    const auth = fakeAuth(null);
    respondWith(200);
    expect(await completePasswordReset(auth as never, link, "senha-nova-1", { saved: false })).toBe("link_invalido");
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect(posted).toHaveLength(0);
  });

  it("senha já gravada e sessão do link perdida: avisa para entrar com a senha nova", async () => {
    const auth = fakeAuth(null);
    respondWith(200);
    expect(await completePasswordReset(auth as never, link, "senha-nova-1", { saved: true })).toBe("senha_salva_sem_sessao");
    expect(posted).toHaveLength(0);
  });
});
