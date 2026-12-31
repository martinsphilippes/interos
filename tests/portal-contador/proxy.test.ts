/**
 * Portal do Contador — proxy (src/proxy.ts): proteção leve por presença de cookie, por público.
 * - /portal-contador só com o cookie do parceiro; sem ele, login com `next` (a equipe interna, de lá, vai ao Meu Dia);
 * - o parceiro numa rota interna volta ao portal (ele não tem sessão interna);
 * - /login com sessão de um público leva ao início dele; `sessao=expirada` apaga os dois cookies (sem laço);
 * - /portal (Portal do Cliente, público por token) continua público e não se confunde com /portal-contador;
 * - /app (app do cliente do escritório) tem sessão e tela de entrada próprias;
 * - a validade do cookie se renova ao abrir uma página inteira, no máximo uma vez por dia.
 */
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { PARTNER_SESSION_COOKIE, decodePartnerSession, encodePartnerSession } from "@/server/auth/partner-session-token";
import { decodeSession, encodeSession } from "@/server/auth/session-token";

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
    expect(target(expired)).toBe("/login");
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

  it("quem já entrou em outra aba segue para o destino pedido (só do próprio público); a marca de expirada sai do endereço", () => {
    const file = "/api/financeiro/contratos/c1/carne?carne=x";
    expect(target(run(`/login?next=${encodeURIComponent(file)}`, [SESSION_COOKIE]))).toBe(file);
    expect(target(run(`/login?next=${encodeURIComponent("https://fora.test")}`, [SESSION_COOKIE]))).toBe("/meu-dia");
    expect(target(run(`/login?next=${encodeURIComponent(file)}`, [PARTNER_SESSION_COOKIE]))).toBe("/portal-contador");
    const portalFile = "/api/portal-contador/financeiro?mes=2026-12";
    expect(target(run(`/login?next=${encodeURIComponent(portalFile)}`, [PARTNER_SESSION_COOKIE]))).toBe(portalFile);
    expect(target(run(`/login?next=${encodeURIComponent(portalFile)}`, [SESSION_COOKIE]))).toBe("/meu-dia");
    expect(target(run(`/login?sessao=expirada&next=${encodeURIComponent(file)}`, [SESSION_COOKIE]))).toBe(`/login?${new URLSearchParams({ next: file })}`);
  });
});

describe("renovação da sessão pelo uso", () => {
  const DAY = 86_400_000;
  const open = (cookie: string, headers: Record<string, string> = { accept: "text/html,application/xhtml+xml" }) =>
    proxy(new NextRequest("https://interos.test/meu-dia", { headers: { cookie, ...headers } }));
  const cookieOf = (response: Response, name: string) => response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));

  it("renova por mais 14 dias quem pediu para lembrar, sem mudar a hora da entrada (um corte continua valendo)", () => {
    const entered = Date.now() - 13 * DAY;
    const set = cookieOf(open(`${SESSION_COOKIE}=${encodeSession("user_1", "auth", entered, true)}`), SESSION_COOKIE)!;
    expect(set).toMatch(/Max-Age=1209600/i);
    expect(set).toMatch(/HttpOnly/i);
    const renewed = decodeSession(set.split(";")[0].slice(SESSION_COOKIE.length + 1))!;
    expect(renewed).toMatchObject({ uid: "user_1", via: "auth", iatMs: entered, rem: true });
    expect(renewed.exp * 1000).toBeGreaterThan(Date.now() + 13.9 * DAY);
  });

  it("não renova: entrada recente, sem lembrar, vencida, adulterada ou pedido de fundo", () => {
    const old = Date.now() - 5 * DAY;
    const remembered = encodeSession("user_1", "auth", old, true);
    for (const token of [encodeSession("user_1", "auth", Date.now() - DAY / 2, true), encodeSession("user_1", "auth", old), encodeSession("user_1", "auth", Date.now() - 15 * DAY, true), `${remembered}x`])
      expect(open(`${SESSION_COOKIE}=${token}`).headers.getSetCookie()).toEqual([]);
    expect(open(`${SESSION_COOKIE}=${remembered}`, { accept: "*/*", rsc: "1" }).headers.getSetCookie()).toEqual([]);
  });

  it("vale também para o Portal do Contador", () => {
    const entered = Date.now() - 5 * DAY;
    const get = (remember: boolean) =>
      cookieOf(proxy(new NextRequest("https://interos.test/portal-contador", { headers: { accept: "text/html", cookie: `${PARTNER_SESSION_COOKIE}=${encodePartnerSession("pu_1", "of_1", "auth", entered, remember)}` } })), PARTNER_SESSION_COOKIE);
    expect(decodePartnerSession(get(true)!.split(";")[0].slice(PARTNER_SESSION_COOKIE.length + 1))).toMatchObject({ uid: "pu_1", oid: "of_1", iatMs: entered });
    expect(get(false)).toBeUndefined();
  });
});
