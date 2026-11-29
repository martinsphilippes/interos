/**
 * Lado do navegador da entrada (src/components/auth/session-client.ts):
 * - establishSession descarta a sessão do Supabase quando o INTEROS respondeu de vez (entrou, ou recusou com 403/409),
 *   mas a mantém em erro do servidor (5xx) e em token recusado no caminho (401), para dar para tentar de novo — na tela
 *   de nova senha o link não serve duas vezes;
 * - "definir nova senha" grava a senha uma vez só: se a entrada falhar, a nova tentativa só refaz a entrada, com a
 *   sessão do link (token renovado por getSession), e sempre pede para encerrar as outras sessões.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const discardSupabaseSession = vi.fn(async () => undefined);
vi.mock("@/lib/supabase/client", () => ({ discardSupabaseSession, getSupabaseBrowser: vi.fn() }));

const { establishSession, completePasswordReset, SessionError } = await import("@/components/auth/session-client");
const { AuthApiError, AuthRetryableFetchError } = await import("@supabase/supabase-js");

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

  it("recusa definitiva (403, 409): descarta e mostra a mensagem do servidor", async () => {
    for (const status of [403, 409]) {
      discardSupabaseSession.mockClear();
      respondWith(status);
      const error = (await establishSession("tok").catch((e: unknown) => e)) as InstanceType<typeof SessionError>;
      expect(error, String(status)).toBeInstanceOf(SessionError);
      expect(error.message).toBe(`erro ${status}`);
      expect(error.status).toBe(status);
      expect(error.retryable).toBe(false);
      expect(discardSupabaseSession).toHaveBeenCalledTimes(1);
    }
  });

  it("erro do servidor (5xx) ou token recusado no caminho (401): mantém a sessão do Supabase para tentar de novo", async () => {
    for (const status of [503, 500, 401]) {
      respondWith(status);
      const error = (await establishSession("tok").catch((e: unknown) => e)) as InstanceType<typeof SessionError>;
      expect(error.message, String(status)).toBe(`erro ${status}`);
      expect(error.retryable, String(status)).toBe(true);
    }
    expect(discardSupabaseSession).not.toHaveBeenCalled();
  });

  it("erro montado na própria tela (sem resposta do servidor) não conta como tentável", () => {
    expect(new SessionError("Microsoft desligado").retryable).toBe(false);
  });
});

describe("definir nova senha pelo link do e-mail", () => {
  const link = { accessToken: "do-link", refreshToken: "refresh-do-link" };
  function fakeAuth(session: { access_token: string } | null = { access_token: "do-link" }) {
    return {
      setSession: vi.fn(async (): Promise<{ data: { session: { access_token: string } | null; user: null }; error: Error | null }> => ({ data: { session, user: null }, error: session ? null : new Error("link expirado") })),
      updateUser: vi.fn(async () => ({ data: { user: null }, error: null })),
      getSession: vi.fn(async () => ({ data: { session }, error: null })),
      refreshSession: vi.fn(async (): Promise<{ data: { session: { access_token: string } | null; user: null }; error: Error | null }> => ({ data: { session: { access_token: "renovado" }, user: null }, error: null })),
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
    expect(auth.refreshSession).not.toHaveBeenCalled(); // token válido: sem ida ao Supabase (que pode estar fora)
    expect(posted.map((p) => p.revokeOtherSessions)).toEqual([true, true]);
  });

  it("token recusado no caminho (401) depois de gravar a senha: a nova tentativa força a renovação e usa o token novo", async () => {
    const auth = fakeAuth();
    const state = { saved: false };
    respondWith(401, 200);
    await expect(completePasswordReset(auth as never, link, "senha-nova-1", state)).rejects.toMatchObject({ retryable: true });
    expect(discardSupabaseSession).not.toHaveBeenCalled();
    expect(await completePasswordReset(auth as never, link, "senha-nova-1", state)).toBe("entrou");
    expect(auth.updateUser).toHaveBeenCalledTimes(1);
    expect(auth.refreshSession).toHaveBeenCalledTimes(1); // getSession devolveria o mesmo token (relógio atrasado)
    expect(posted.map((p) => [p.accessToken, p.revokeOtherSessions])).toEqual([
      ["do-link", true],
      ["renovado", true],
    ]);
  });

  it("renovação recusada (sessão do link encerrada no Supabase): entrar pela tela de login; sem rede: tentar de novo", async () => {
    const ended = fakeAuth();
    ended.refreshSession.mockResolvedValue({ data: { session: null, user: null }, error: new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found") });
    respondWith(401);
    expect(await completePasswordReset(ended as never, link, "senha-nova-1", { saved: true, tokenRejected: true })).toBe("senha_salva_sem_sessao");
    const offline = fakeAuth();
    offline.refreshSession.mockResolvedValue({ data: { session: null, user: null }, error: new AuthRetryableFetchError("Failed to fetch", 0) });
    await expect(completePasswordReset(offline as never, link, "senha-nova-1", { saved: true, tokenRejected: true })).rejects.toBeInstanceOf(AuthRetryableFetchError);
    expect(posted).toHaveLength(0);
  });

  it("sem rede ao abrir a sessão do link: erro para tentar de novo, não 'link inválido' (e nada é gravado)", async () => {
    const auth = fakeAuth();
    auth.setSession.mockResolvedValue({ data: { session: null, user: null }, error: new AuthRetryableFetchError("Failed to fetch", 0) });
    const state = { saved: false };
    await expect(completePasswordReset(auth as never, link, "senha-nova-1", state)).rejects.toBeInstanceOf(AuthRetryableFetchError);
    expect(state.saved).toBe(false);
    expect(auth.updateUser).not.toHaveBeenCalled();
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
