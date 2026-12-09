/**
 * Conferência do token no Supabase Auth (src/server/auth/supabase-identity.ts): o usuário vem do Supabase (GET
 * /auth/v1/user, com o próprio token) e o método de entrada vem da claim `amr` do MESMO token — é isso que decide se a
 * entrada por link de e-mail encerra as outras sessões.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ getSupabaseConfig: () => ({ url: "https://projeto.supabase.example", publishableKey: "chave-publica" }) }));

const { verifyAccessToken, enteredByEmailLink, IdentityError, checkPassword } = await import("@/server/auth/supabase-identity");

const jwt = (claims: unknown) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.assinatura`;

function supabaseAnswers(status: number, body: unknown) {
  const calls: { url: string; auth: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, auth: String((init.headers as Record<string, string>).Authorization) });
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("verifyAccessToken", () => {
  it("usuário do Supabase + método de entrada do próprio token", async () => {
    const token = jwt({ sub: "uuid-1", amr: [{ method: "recovery", timestamp: 1 }] });
    const calls = supabaseAnswers(200, { id: "uuid-1", email: "a@t", app_metadata: { provider: "email", interos_uid: "user_admin" } });
    const identity = await verifyAccessToken(token);
    expect(identity).toEqual({ uid: "user_admin", email: "a@t", provider: "email", methods: ["recovery"] });
    expect(enteredByEmailLink(identity)).toBe(true);
    expect(calls[0]).toEqual({ url: "https://projeto.supabase.example/auth/v1/user", auth: `Bearer ${token}` });
  });

  it("login com senha: não é link de e-mail", async () => {
    supabaseAnswers(200, { id: "uuid-1", app_metadata: { interos_uid: "user_admin" } });
    const identity = await verifyAccessToken(jwt({ amr: [{ method: "password", timestamp: 1 }] }));
    expect(identity.methods).toEqual(["password"]);
    expect(enteredByEmailLink(identity)).toBe(false);
  });

  it("token recusado pelo Supabase: erro 401, nada é lido do token", async () => {
    supabaseAnswers(401, { message: "invalid JWT" });
    await expect(verifyAccessToken(jwt({ amr: [{ method: "recovery" }] }))).rejects.toBeInstanceOf(IdentityError);
  });
});

describe("checkPassword (troca de senha no Portal do Contador)", () => {
  function answers(status: number, body: unknown = status === 200 ? { access_token: "x" } : { code: status, error_code: "invalid_credentials", msg: "Invalid login credentials" }) {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      }),
    );
    return calls;
  }

  it("confere e-mail e senha no próprio Supabase Auth (grant password, chave publicável)", async () => {
    const calls = answers(200);
    expect(await checkPassword("contador@escritorio.test", "MinhaSenha123")).toBe("confere");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://projeto.supabase.example/auth/v1/token?grant_type=password");
    expect(calls[0].init.method).toBe("POST");
    expect((calls[0].init.headers as Record<string, string>).apikey).toBe("chave-publica");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ email: "contador@escritorio.test", password: "MinhaSenha123" });
  });

  it("senha recusada, limite de tentativas e Supabase fora do ar têm respostas próprias", async () => {
    answers(400);
    expect(await checkPassword("a@b.test", "errada")).toBe("nao-confere");
    // Formato antigo do Supabase Auth para senha errada.
    answers(400, { error: "invalid_grant", error_description: "Invalid login credentials" });
    expect(await checkPassword("a@b.test", "errada")).toBe("nao-confere");
    // Outro 400 não diz nada sobre a senha: não pode virar "não confere" (nem pular a conferência do primeiro acesso).
    answers(400, { code: 400, error_code: "email_not_confirmed", msg: "Email not confirmed" });
    expect(await checkPassword("a@b.test", "qualquer")).toBe("indisponivel");
    answers(400, { code: 400, error_code: "over_request_rate_limit" });
    expect(await checkPassword("a@b.test", "qualquer")).toBe("limite");
    answers(429);
    expect(await checkPassword("a@b.test", "errada")).toBe("limite");
    answers(503);
    expect(await checkPassword("a@b.test", "errada")).toBe("indisponivel");
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
    expect(await checkPassword("a@b.test", "errada")).toBe("indisponivel");
  });
});
