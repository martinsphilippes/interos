/**
 * Conferência do token no Supabase Auth (src/server/auth/supabase-identity.ts): o usuário vem do Supabase (GET
 * /auth/v1/user, com o próprio token) e o método de entrada vem da claim `amr` do MESMO token — é isso que decide se a
 * entrada por link de e-mail encerra as outras sessões.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ getSupabaseConfig: () => ({ url: "https://projeto.supabase.example", publishableKey: "chave-publica" }) }));

const { verifyAccessToken, enteredByEmailLink, IdentityError } = await import("@/server/auth/supabase-identity");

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
