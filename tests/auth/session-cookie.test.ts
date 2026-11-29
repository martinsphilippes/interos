/**
 * Cookie de sessão do INTEROS (substitui o session cookie do Firebase): assinatura HMAC, validade, recusa de
 * adulteração e a marca de como a sessão foi criada (`via`: login verificado × acesso rápido), que vai dentro do
 * trecho assinado; e a hora da sessão em milissegundos (`iatMs`), também assinada. A revogação por
 * users.sessionsRevokedAt e a trava de sessão são conferidas em getCurrentUser (tests/auth/session-lock.test.ts).
 */
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("@/server/db", () => ({ getById: vi.fn() }));
vi.mock("@/server/auth/permission-store", () => ({ loadAccessDocs: vi.fn(), permissionsForUser: vi.fn(), resolvePermissionsForUser: vi.fn() }));

const { decodeSession, encodeSession, sessionIssuedMs } = await import("@/server/auth/session");

/** Assina um payload qualquer com a mesma chave do servidor (segredo de desenvolvimento nos testes). */
function signed(payload: Record<string, unknown>): string {
  const key = createHmac("sha256", process.env.SESSION_COOKIE_SECRET ?? "dev-only-secret").update("interos-session-v1").digest();
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
}

describe("cookie de sessão", () => {
  it("decodifica o que foi emitido", () => {
    const now = Date.UTC(2026, 9, 1, 12);
    const payload = decodeSession(encodeSession("user_igor", "auth", now), now + 1000);
    expect(payload?.uid).toBe("user_igor");
    expect(payload?.iat).toBe(Math.floor(now / 1000));
    expect(payload?.iatMs).toBe(now);
  });

  it("guarda a hora da sessão em milissegundos; sem ela (cookie antigo) ou com valor inválido, vale o segundo do iat", () => {
    const now = Date.UTC(2026, 10, 29, 12, 0, 0, 750);
    expect(sessionIssuedMs(decodeSession(encodeSession("user_igor", "auth", now), now)!)).toBe(now);
    const iat = Math.floor(now / 1000);
    for (const iatMs of [undefined, "750", Number.NaN, null]) {
      const payload = decodeSession(signed({ uid: "user_igor", iat, ...(iatMs === undefined ? {} : { iatMs }), exp: iat + 3600 }), now)!;
      expect(payload.iatMs, String(iatMs)).toBeUndefined();
      expect(sessionIssuedMs(payload), String(iatMs)).toBe(iat * 1000);
    }
    // Mexer na hora invalida a assinatura (não dá para "rejuvenescer" um cookie para escapar de um corte).
    const [body, mac] = encodeSession("user_igor", "auth", now).split(".");
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    const later = Buffer.from(JSON.stringify({ ...data, iatMs: now + 60_000 })).toString("base64url");
    expect(decodeSession(`${later}.${mac}`, now)).toBeNull();
  });

  it("expira em 14 dias", () => {
    const now = Date.UTC(2026, 9, 1, 12);
    const token = encodeSession("user_igor", "auth", now);
    expect(decodeSession(token, now + 13 * 86_400_000)).not.toBeNull();
    expect(decodeSession(token, now + 14 * 86_400_000 + 1000)).toBeNull();
  });

  it("recusa payload adulterado, assinatura trocada e formato inválido", () => {
    const token = encodeSession("user_vendas", "demo");
    const [, mac] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ uid: "user_admin", iat: Math.floor(Date.now() / 1000), exp: 9_999_999_999 })).toString("base64url");
    expect(decodeSession(`${forged}.${mac}`)).toBeNull();
    expect(decodeSession(`${token}x`)).toBeNull();
    expect(decodeSession("abc")).toBeNull();
    expect(decodeSession(`${token}.extra`)).toBeNull();
  });

  it("guarda como a sessão foi criada, dentro do trecho assinado", () => {
    expect(decodeSession(encodeSession("user_igor", "auth"))?.via).toBe("auth");
    expect(decodeSession(encodeSession("user_igor", "demo"))?.via).toBe("demo");
    // Trocar "demo" por "auth" no payload invalida a assinatura: não dá para se promover a login verificado.
    const [payload, mac] = encodeSession("user_igor", "demo").split(".");
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
    const promoted = Buffer.from(JSON.stringify({ ...data, via: "auth" })).toString("base64url");
    expect(decodeSession(`${promoted}.${mac}`)).toBeNull();
    // Tirar a marca também invalida.
    const { via: _via, ...rest } = data;
    void _via;
    expect(decodeSession(`${Buffer.from(JSON.stringify(rest)).toString("base64url")}.${mac}`)).toBeNull();
  });

  it("cookie antigo (sem a marca) ou com marca desconhecida continua válido, mas não conta como login verificado", () => {
    const iat = Math.floor(Date.now() / 1000);
    const legacy = decodeSession(signed({ uid: "user_igor", iat, exp: iat + 3600 }));
    expect(legacy?.uid).toBe("user_igor");
    expect(legacy?.via).toBeUndefined();
    expect(decodeSession(signed({ uid: "user_igor", iat, exp: iat + 3600, via: "senha" }))?.via).toBeUndefined();
    expect(decodeSession(signed({ uid: "user_igor", iat, exp: iat + 3600, via: ["auth"] }))?.via).toBeUndefined();
  });
});
