/**
 * Portal do Contador — proxy (src/proxy.ts): proteção leve por presença de cookie, por público.
 * - /portal-contador só com o cookie do parceiro; sem ele, login com `next` (a equipe interna, de lá, vai ao Meu Dia);
 * - o parceiro numa rota interna volta ao portal (ele não tem sessão interna);
 * - /login com sessão de um público leva ao início dele; `sessao=expirada` apaga os dois cookies (sem laço);
 * - /portal (Portal do Cliente, público por token) continua público e não se confunde com /portal-contador;
 * - /app (app do cliente do escritório) tem sessão e tela de entrada próprias;
 * - o nome do cookie do parceiro no proxy é o mesmo do servidor (o proxy não importa código de servidor).
 */
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { PARTNER_SESSION_COOKIE } from "@/server/auth/partner-session-token";

const SESSION_COOKIE = "interos_session";

function run(path: string, cookies: string[] = []) {
  const headers = new Headers();
  if (cookies.length) headers.set("cookie", cookies.map((c) => `${c}=x`).join("; "));
  return proxy(new NextRequest(new URL(path, "https://interos.test"), { headers }));
}

/** Destino do redirecionamento (caminho + busca), ou null quando a requisição segue. */
function target(response: Response): string | null {
  const location = response.headers.get("location");
  if (!location) return null;
  const url = new URL(location);
  return `${url.pathname}${url.search}`;
}

describe("proxy por público", () => {
  it("portal: segue com o cookie do parceiro; sem ele, login com o destino pedido", () => {
    expect(target(run("/portal-contador", [PARTNER_SESSION_COOKIE]))).toBeNull();
    expect(target(run("/portal-contador/perfil?x=1", [PARTNER_SESSION_COOKIE]))).toBeNull();
    expect(target(run("/portal-contador/perfil?x=1"))).toBe(`/login?next=${encodeURIComponent("/portal-contador/perfil?x=1")}`);
  });

  it("a equipe interna (só cookie interno) não entra no portal pelo proxy: vai ao login, e de lá ao Meu Dia", () => {
    expect(target(run("/portal-contador", [SESSION_COOKIE]))).toBe(`/login?next=${encodeURIComponent("/portal-contador")}`);
    expect(target(run("/login", [SESSION_COOKIE]))).toBe("/meu-dia");
  });

  it("o parceiro numa rota interna (ou na raiz) volta ao portal", () => {
    for (const path of ["/", "/meu-dia", "/clientes/123", "/admin/usuarios", "/comunicacao"]) {
      expect(target(run(path, [PARTNER_SESSION_COOKIE])), path).toBe("/portal-contador");
    }
  });

  it("login com sessão do parceiro leva ao portal; sessão recusada pelo servidor apaga os dois cookies", () => {
    expect(target(run("/login", [PARTNER_SESSION_COOKIE]))).toBe("/portal-contador");
    const expired = run("/login?sessao=expirada", [SESSION_COOKIE, PARTNER_SESSION_COOKIE]);
    expect(target(expired)).toBeNull();
    const cleared = expired.headers.getSetCookie().map((c) => c.split("=")[0]);
    expect(cleared).toEqual(expect.arrayContaining([SESSION_COOKIE, PARTNER_SESSION_COOKIE]));
  });

  it("Portal do Cliente (/portal) segue público e não é o Portal do Contador", () => {
    expect(target(run("/portal/token-do-cliente"))).toBeNull();
    expect(target(run("/portal/token-do-cliente", [PARTNER_SESSION_COOKIE]))).toBeNull();
    // Prefixo parecido não é o portal: é rota interna comum (sem sessão, login).
    expect(target(run("/portal-contadorx"))).toBe(`/login?next=${encodeURIComponent("/portal-contadorx")}`);
  });

  it("links que o escritório manda ao cliente (arquivos e cobrança) abrem sem login, com ou sem sessão", () => {
    for (const path of ["/compartilhado/token", "/cobranca/token"]) for (const cookies of [[], [SESSION_COOKIE], [PARTNER_SESSION_COOKIE]]) expect(target(run(path, cookies)), path).toBeNull();
    expect(target(run("/cobrancas"))).toBe(`/login?next=${encodeURIComponent("/cobrancas")}`);
  });

  it("app do cliente do escritório (/app) tem entrada própria: não passa pelo login, com ou sem outra sessão", () => {
    for (const cookies of [[], [SESSION_COOKIE], [PARTNER_SESSION_COOKIE]]) {
      expect(target(run("/app/alfa-contabilidade/documentos?q=das", cookies)), cookies.join()).toBeNull();
      expect(target(run("/app/alfa-contabilidade/entrar", cookies)), cookies.join()).toBeNull();
    }
    expect(target(run("/aplicativos"))).toBe(`/login?next=${encodeURIComponent("/aplicativos")}`);
  });

  it("sem sessão nenhuma, rota interna vai ao login como sempre", () => {
    expect(target(run("/meu-dia"))).toBe(`/login?next=${encodeURIComponent("/meu-dia")}`);
    expect(target(run("/"))).toBe("/login");
  });
});
