/**
 * Lado do navegador da entrada (src/components/auth/session-client.ts):
 * - establishSession descarta a sessão do Supabase quando o INTEROS respondeu de vez (entrou, ou recusou com 403/409),
 *   mas a mantém em erro do servidor (5xx) e em token recusado no caminho (401), para dar para tentar de novo — na tela
 *   de nova senha o link não serve duas vezes;
 * - "definir nova senha" grava a senha uma vez só: se a entrada falhar, a nova tentativa só refaz a entrada, com a
 *   sessão do link (token renovado por getSession), e sempre pede para encerrar as outras sessões;
 * - a sessão do link é aberta uma vez (se o Supabase disser que ela acabou, "link inválido"); resposta da gravação
 *   perdida + "igual à atual" com a MESMA senha = senha gravada (com outra, é recusa);
 * - senha gravada sem entrada concluída deixa a marca de corte pendente neste navegador (uma por pessoa): a próxima
 *   entrada da mesma pessoa (e só dela) pede o corte e apaga a marca; um 409 também a apaga (o corte já existe);
 * - mensagens: erro do lado do Supabase (5xx, ex.: o SMTP recusou o envio) não aparece como "sem conexão" — essa fica
 *   para quando nenhuma resposta chegou.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const discardSupabaseSession = vi.fn(async () => undefined);
vi.mock("@/lib/supabase/client", () => ({ discardSupabaseSession, getSupabaseBrowser: vi.fn() }));

const { establishSession, completePasswordReset, SessionError, tokenSubject, authErrorMessage, authUnavailable, passwordEmailError } = await import(
  "@/components/auth/session-client"
);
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

/** Token com a forma de um JWT do Supabase (só o meio importa aqui). */
const jwt = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

/** localStorage de mentira, num `window` de mentira (os testes rodam no Node). */
function fakeStorage() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  vi.stubGlobal("window", { localStorage: storage });
  return data;
}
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
      updateUser: vi.fn(async (): Promise<{ data: { user: null }; error: Error | null }> => ({ data: { user: null }, error: null })),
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

  it("senha recusada (ex.: fraca) e nova tentativa: reaproveita a sessão do link, sem abri-la de novo", async () => {
    const auth = fakeAuth();
    auth.updateUser.mockResolvedValueOnce({ data: { user: null }, error: new AuthApiError("Password is too weak", 422, "weak_password") });
    const state = { saved: false };
    await expect(completePasswordReset(auth as never, link, "fraca", state)).rejects.toBeInstanceOf(AuthApiError);
    respondWith(200);
    expect(await completePasswordReset(auth as never, link, "senha-forte-1", state)).toBe("entrou");
    expect(auth.setSession).toHaveBeenCalledTimes(1);
    expect(auth.getSession).toHaveBeenCalledTimes(1);
    expect(auth.updateUser).toHaveBeenCalledTimes(2);
  });

  it("resposta da gravação perdida: na nova tentativa, 'igual à atual' prova que a senha foi gravada e a entrada segue", async () => {
    const auth = fakeAuth();
    auth.updateUser
      .mockResolvedValueOnce({ data: { user: null }, error: new AuthRetryableFetchError("Failed to fetch", 0) })
      .mockResolvedValueOnce({ data: { user: null }, error: new AuthApiError("New password should be different from the old password.", 422, "same_password") });
    const state = { saved: false };
    await expect(completePasswordReset(auth as never, link, "senha-nova-1", state)).rejects.toBeInstanceOf(AuthRetryableFetchError);
    expect(state.saved).toBe(false);
    respondWith(200);
    expect(await completePasswordReset(auth as never, link, "senha-nova-1", state)).toBe("entrou");
    expect(state.saved).toBe(true);
    expect(posted[0]).toMatchObject({ revokeOtherSessions: true });
  });

  it("resposta perdida e, na nova tentativa, OUTRA senha (ex.: a antiga) 'igual à atual': continua sendo recusa", async () => {
    const auth = fakeAuth();
    auth.updateUser
      .mockResolvedValueOnce({ data: { user: null }, error: new AuthRetryableFetchError("Failed to fetch", 0) })
      .mockResolvedValueOnce({ data: { user: null }, error: new AuthApiError("New password should be different from the old password.", 422, "same_password") });
    const state = { saved: false };
    await expect(completePasswordReset(auth as never, link, "senha-nova-1", state)).rejects.toBeInstanceOf(AuthRetryableFetchError);
    await expect(completePasswordReset(auth as never, link, "SenhaAntiga-0", state)).rejects.toBeInstanceOf(AuthApiError);
    expect(state.saved).toBe(false);
    expect(posted).toHaveLength(0);
  });

  it("sessão do link encerrada no Supabase entre uma tentativa e outra: 'link inválido', não um erro genérico", async () => {
    const endings = [
      new AuthApiError("Session from session_id claim in JWT does not exist", 403, "session_not_found"),
      new AuthApiError("invalid JWT", 401, "bad_jwt"),
      new AuthApiError("JWT expired", 401, undefined),
    ];
    for (const ended of endings) {
      const auth = fakeAuth();
      auth.updateUser
        .mockResolvedValueOnce({ data: { user: null }, error: new AuthApiError("Password is too weak", 422, "weak_password") })
        .mockResolvedValueOnce({ data: { user: null }, error: ended });
      const state = { saved: false };
      await expect(completePasswordReset(auth as never, link, "fraca", state)).rejects.toBeInstanceOf(AuthApiError);
      expect(await completePasswordReset(auth as never, link, "senha-forte-1", state), ended.message).toBe("link_invalido");
      expect(state.saved).toBe(false);
    }
  });

  it("'igual à atual' sem resposta perdida antes é recusa de verdade (a pessoa escolheu a senha que já tinha)", async () => {
    const auth = fakeAuth();
    auth.updateUser.mockResolvedValueOnce({ data: { user: null }, error: new AuthApiError("New password should be different from the old password.", 422, "same_password") });
    const state = { saved: false };
    await expect(completePasswordReset(auth as never, link, "a-mesma", state)).rejects.toBeInstanceOf(AuthApiError);
    expect(state.saved).toBe(false);
    expect(posted).toHaveLength(0);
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

describe("corte pendente neste navegador", () => {
  const link = { accessToken: "do-link", refreshToken: "refresh-do-link" };
  const linkSession = { access_token: jwt({ sub: "pessoa-1", amr: [{ method: "recovery" }] }) };
  function fakeAuth() {
    return {
      setSession: vi.fn(async () => ({ data: { session: linkSession, user: null }, error: null })),
      updateUser: vi.fn(async () => ({ data: { user: null }, error: null })),
      getSession: vi.fn(async () => ({ data: { session: linkSession }, error: null })),
      refreshSession: vi.fn(async () => ({ data: { session: linkSession, user: null }, error: null })),
    };
  }

  it("lê o id da pessoa do token (sem e-mail); token sem a forma de JWT não tem id", () => {
    expect(tokenSubject(jwt({ sub: "pessoa-1", email: "x@y" }))).toBe("pessoa-1");
    expect(tokenSubject(jwt({ email: "x@y" }))).toBeNull();
    expect(tokenSubject("tok")).toBeNull();
    expect(tokenSubject("a.%%%.c")).toBeNull();
  });

  it("senha gravada e entrada que falhou: a próxima entrada da MESMA pessoa aqui pede o corte e apaga a marca; a de outra, não", async () => {
    const data = fakeStorage();
    respondWith(503);
    await expect(completePasswordReset(fakeAuth() as never, link, "senha-nova-1", { saved: false })).rejects.toThrow("erro 503");
    expect([...data.keys()]).toEqual(["interos.corte-pendente:pessoa-1"]);
    expect([...data.entries()].join()).not.toMatch(/@/); // nada de e-mail no navegador
    respondWith(200);
    await establishSession(jwt({ sub: "outra-pessoa" }));
    expect(posted.at(-1)).not.toHaveProperty("revokeOtherSessions");
    expect(data.has("interos.corte-pendente:pessoa-1")).toBe(true);
    // A pessoa voltou para a tela de login e entrou com a senha nova (sem a tela de nova senha).
    await establishSession(jwt({ sub: "pessoa-1", amr: [{ method: "password" }] }));
    expect(posted.at(-1)).toMatchObject({ revokeOtherSessions: true });
    expect(data.has("interos.corte-pendente:pessoa-1")).toBe(false);
  });

  it("entrada concluída na própria tela de nova senha: a marca é apagada", async () => {
    const data = fakeStorage();
    respondWith(200);
    expect(await completePasswordReset(fakeAuth() as never, link, "senha-nova-1", { saved: false })).toBe("entrou");
    expect(data.size).toBe(0);
  });

  it("uma marca por pessoa: a troca de senha de uma não apaga o corte pendente de outra no mesmo navegador", async () => {
    const data = fakeStorage();
    data.set("interos.corte-pendente:pessoa-2", JSON.stringify({ until: Date.now() + 60_000 }));
    respondWith(503);
    await expect(completePasswordReset(fakeAuth() as never, link, "senha-nova-1", { saved: false })).rejects.toThrow("erro 503");
    expect([...data.keys()].sort()).toEqual(["interos.corte-pendente:pessoa-1", "interos.corte-pendente:pessoa-2"]);
    respondWith(200);
    await establishSession(jwt({ sub: "pessoa-2" }));
    expect(posted.at(-1)).toMatchObject({ revokeOtherSessions: true });
    expect([...data.keys()]).toEqual(["interos.corte-pendente:pessoa-1"]);
  });

  it("409 (já existe um corte posterior ao início da entrada): o corte pendente está cumprido e a marca sai", async () => {
    const data = fakeStorage();
    data.set("interos.corte-pendente:pessoa-1", JSON.stringify({ until: Date.now() + 60_000 }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "As sessões desta conta acabaram de ser encerradas.", code: "sessions_revoked" }), { status: 409 })),
    );
    await expect(establishSession(jwt({ sub: "pessoa-1" }))).rejects.toMatchObject({ status: 409, retryable: false });
    expect(data.size).toBe(0);
  });

  it("marca vencida (mais de 24 h) é ignorada e apagada", async () => {
    const data = fakeStorage();
    data.set("interos.corte-pendente:pessoa-1", JSON.stringify({ until: Date.now() - 1 }));
    respondWith(200);
    await establishSession(jwt({ sub: "pessoa-1" }));
    expect(posted.at(-1)).not.toHaveProperty("revokeOtherSessions");
    expect(data.size).toBe(0);
  });

  it("sem armazenamento (aba privada, bloqueado): nada quebra", async () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new Error("SecurityError");
      },
    });
    respondWith(503, 200);
    await expect(completePasswordReset(fakeAuth() as never, link, "senha-nova-1", { saved: false })).rejects.toThrow("erro 503");
    await establishSession(jwt({ sub: "pessoa-1" }));
    expect(posted.at(-1)).not.toHaveProperty("revokeOtherSessions");
  });
});

describe("mensagens de erro do Supabase Auth", () => {
  const SEND_FAILED = "Não foi possível enviar o e-mail agora. Tente de novo em alguns minutos; se continuar, avise a Intercert.";
  const SERVER_FAILED = "O servidor de autenticação teve um problema. Tente de novo em alguns minutos.";
  const NO_CONNECTION = "Sem conexão com o servidor de autenticação.";

  it("o Supabase respondeu com erro do lado dele (5xx, ex.: o Gmail recusou o login do SMTP): falha do servidor, não 'sem conexão'", () => {
    // O supabase-js em uso entrega o 500 como AuthRetryableFetchError, o mesmo tipo da falta de rede.
    const smtp = new AuthRetryableFetchError("Error sending recovery email", 500);
    expect(authUnavailable(smtp)).toBe("servidor");
    expect(passwordEmailError(smtp)).toBe(SEND_FAILED);
    expect(authErrorMessage(smtp)).toBe(SERVER_FAILED);
    expect(authErrorMessage(new AuthRetryableFetchError("Service Unavailable", 503), "Não foi possível definir a senha.")).toBe(SERVER_FAILED);
    // Versões antigas entregavam o 500 como AuthApiError: mesma leitura.
    expect(authUnavailable(new AuthApiError("Error sending recovery email", 500, "unexpected_failure"))).toBe("servidor");
  });

  it("nenhuma resposta chegou (rede, bloqueio): 'sem conexão'", () => {
    const offline = new AuthRetryableFetchError("Failed to fetch", 0);
    expect(authUnavailable(offline)).toBe("sem_conexao");
    expect(passwordEmailError(offline)).toBe(NO_CONNECTION);
    expect(authErrorMessage(offline)).toBe(NO_CONNECTION);
  });

  it("pedido do e-mail de senha: formato e limite aparecem; o resto é resposta neutra (não revela se o e-mail existe)", () => {
    expect(passwordEmailError(new AuthApiError("Invalid email", 400, "email_address_invalid"))).toBe("Informe um e-mail válido.");
    expect(passwordEmailError(new AuthApiError("Rate limit exceeded", 429, "over_email_send_rate_limit"))).toBe(
      "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
    );
    expect(passwordEmailError(new AuthApiError("User not found", 404, "user_not_found"))).toBeNull();
    expect(passwordEmailError(new Error("qualquer outra coisa"))).toBeNull();
    expect(passwordEmailError(undefined)).toBeNull();
  });

  it("resposta do próprio INTEROS (SessionError) mantém a mensagem do servidor, mesmo com 5xx ou 0", () => {
    // A ordem importa: a SessionError carrega o status do /api/auth/session e vem antes da leitura do status.
    expect(authErrorMessage(new SessionError("Mensagem do servidor", 503))).toBe("Mensagem do servidor");
    expect(authErrorMessage(new SessionError("Login com Microsoft desligado", 0))).toBe("Login com Microsoft desligado");
  });

  it("erros conhecidos continuam com a mensagem própria; o resto cai no texto da tela", () => {
    expect(authErrorMessage(new AuthApiError("Invalid login credentials", 400, "invalid_credentials"))).toBe("E-mail ou senha inválidos.");
    expect(authErrorMessage(new AuthApiError("Rate limit", 429, "over_request_rate_limit"))).toBe("Muitas tentativas. Aguarde alguns minutos e tente novamente.");
    expect(authErrorMessage(new AuthApiError("Bad request", 400, "algo_novo"), "Texto da tela.")).toBe("Texto da tela.");
    expect(authUnavailable(new AuthApiError("Bad request", 400, "algo_novo"))).toBeNull();
  });
});
