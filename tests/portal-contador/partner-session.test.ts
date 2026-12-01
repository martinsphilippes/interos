/**
 * Portal do Contador — sessão e guardas do parceiro (src/server/auth/partner-session.ts e partner-session-token.ts):
 * - cookie próprio, assinado com rótulo próprio: um cookie do parceiro nunca vale como interno, nem o contrário;
 *   adulterado, vencido ou com pessoa fora do prefixo `pu_` = sem sessão;
 * - em produção só login verificado (`auth`) abre o portal; acesso rápido (`demo`) só fora de produção;
 * - a cada requisição: pessoa ativa, cookie posterior ao corte de sessões, vínculo ativo NO escritório do cookie,
 *   escritório ativo e documentos da própria organização; falha de leitura nega (lança, nenhum dado sai);
 * - regra 1: a guarda interna (getCurrentUser) trata a pessoa do portal como não autenticada;
 * - guardas: sem sessão → login; escritório trocado em outra aba → recusa antes de gravar; API → 401/403 em JSON;
 * - um público por navegador: emitir um cookie apaga o outro.
 */
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => {
      jar.set(name, value);
    },
    delete: (name: string) => {
      jar.delete(name);
    },
  })),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

/** Banco simulado: documentos por "coleção/id"; `fail` derruba a leitura. */
const store = { docs: new Map<string, Record<string, unknown>>(), fail: false, reads: 0 };
vi.mock("@/server/db", () => ({
  ORG_ID: "intercert",
  col: (name: string) => ({ doc: (id: string) => ({ name, id }) }),
  getById: vi.fn(async (name: string, id: string) => {
    store.reads += 1;
    const doc = store.docs.get(`${name}/${id}`);
    return doc ? { ...doc, id } : null;
  }),
}));
vi.mock("@/server/docdb", () => ({
  docdb: {
    getAll: vi.fn(async (...refs: { name: string; id: string }[]) => {
      store.reads += 1;
      if (store.fail) throw new Error("banco fora do ar (simulado)");
      return refs.map((r) => ({ id: r.id, data: () => store.docs.get(`${r.name}/${r.id}`) }));
    }),
  },
}));
vi.mock("@/server/auth/permission-store", () => ({
  loadAccessDocs: vi.fn(async () => ({ roleProfile: null, userOverride: null, organization: null, degraded: false })),
  permissionsForUser: vi.fn(),
  resolvePermissionsForUser: vi.fn(),
}));

const SECRET = "segredo-de-sessao-dos-testes-com-mais-de-32-caracteres";
const partner = await import("@/server/auth/partner-session");
const token = await import("@/server/auth/partner-session-token");
const session = await import("@/server/auth/session");
const { BusinessError, PermissionError } = await import("@/server/auth/errors");
const { PORTAL_DENIED_REDIRECT } = await import("@/domain/partners/redirects");

const ORG = "intercert";
const iso = "2026-12-01T12:00:00.000Z";

/** Pessoa `pu_ana`, operadora no Escritório A (ativo, com a carteira ligada); `over` muda cada documento. */
function seed(over: { user?: Record<string, unknown>; membership?: Record<string, unknown>; office?: Record<string, unknown> } = {}) {
  store.docs.clear();
  store.docs.set("partner_users/pu_ana", { organizationId: ORG, createdAt: iso, updatedAt: iso, name: "Ana", email: "ana@escritorio-a.test", active: true, ...over.user });
  store.docs.set("partner_memberships/off_a__pu_ana", {
    organizationId: ORG,
    createdAt: iso,
    updatedAt: iso,
    officeId: "off_a",
    partnerUserId: "pu_ana",
    role: "operador",
    status: "ativo",
    invitedAt: iso,
    invitedBy: "user_admin",
    invitedByKind: "interno",
    ...over.membership,
  });
  store.docs.set("partner_offices/off_a", { organizationId: ORG, createdAt: iso, updatedAt: iso, name: "Escritório A", document: "11222333000181", kind: "contabil", status: "ativo", submodules: ["escritorio", "carteira"], ...over.office });
  // Outro escritório, da mesma pessoa, sem vínculo: o cookie apontando para ele não vale.
  store.docs.set("partner_offices/off_b", { organizationId: ORG, createdAt: iso, updatedAt: iso, name: "Escritório B", document: "44555666000181", kind: "contabil", status: "ativo", submodules: ["escritorio"] });
}

function signIn(uid = "pu_ana", oid = "off_a", via: "auth" | "demo" = "auth", nowMs = Date.now()) {
  jar.clear();
  jar.set(token.PARTNER_SESSION_COOKIE, token.encodePartnerSession(uid, oid, via, nowMs));
}

beforeEach(() => {
  vi.stubEnv("SESSION_COOKIE_SECRET", SECRET);
  jar.clear();
  store.fail = false;
  store.reads = 0;
  seed();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("cookie do parceiro", () => {
  it("decodifica o que foi emitido (pessoa, escritório, hora em milissegundos e como entrou)", () => {
    const now = Date.UTC(2026, 11, 1, 12, 0, 0, 250);
    const payload = token.decodePartnerSession(token.encodePartnerSession("pu_ana", "off_a", "auth", now), now + 1000);
    expect(payload).toMatchObject({ uid: "pu_ana", oid: "off_a", iatMs: now, iat: Math.floor(now / 1000), via: "auth" });
  });

  it("adulterado (qualquer byte), com outra assinatura ou fora do formato: sem sessão", () => {
    const t = token.encodePartnerSession("pu_ana", "off_a", "auth");
    const [body, mac] = t.split(".");
    const bytes = Buffer.from(body, "base64url");
    bytes[bytes.length - 2] ^= 0x01;
    expect(token.decodePartnerSession(`${bytes.toString("base64url")}.${mac}`)).toBeNull();
    // Trocar o escritório do cookie invalida a assinatura (não dá para "pular" para o escritório de outra pessoa).
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    const other = Buffer.from(JSON.stringify({ ...data, oid: "off_b" })).toString("base64url");
    expect(token.decodePartnerSession(`${other}.${mac}`)).toBeNull();
    expect(token.decodePartnerSession(`${t}x`)).toBeNull();
    expect(token.decodePartnerSession(`${t}.extra`)).toBeNull();
    expect(token.decodePartnerSession("")).toBeNull();
  });

  it("expira em 14 dias", () => {
    const now = Date.UTC(2026, 11, 1, 12);
    const t = token.encodePartnerSession("pu_ana", "off_a", "auth", now);
    expect(token.decodePartnerSession(t, now + 13 * 86_400_000)).not.toBeNull();
    expect(token.decodePartnerSession(t, now + 14 * 86_400_000 + 1000)).toBeNull();
  });

  it("pessoa fora do prefixo pu_ (ex.: id interno) é recusada mesmo com assinatura válida", () => {
    const key = createHmac("sha256", SECRET).update("interos-partner-session-v1").digest();
    const iat = Math.floor(Date.now() / 1000);
    const body = Buffer.from(JSON.stringify({ uid: "user_admin", oid: "off_a", iat, iatMs: iat * 1000, exp: iat + 3600, via: "auth" })).toString("base64url");
    const forged = `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
    expect(token.decodePartnerSession(forged)).toBeNull();
  });

  it("um público não vale pelo outro: cookie do parceiro não é sessão interna, nem o contrário (rótulos de chave distintos)", () => {
    const partnerToken = token.encodePartnerSession("pu_ana", "off_a", "auth");
    expect(session.decodeSession(partnerToken)).toBeNull();
    const internalToken = session.encodeSession("pu_ana", "auth");
    expect(token.decodePartnerSession(internalToken)).toBeNull();
  });

  it("em produção só login verificado abre o portal; o acesso rápido só fora de produção; cookie sem marca nunca", () => {
    expect(token.partnerSessionAllowed("auth", true)).toBe(true);
    expect(token.partnerSessionAllowed("demo", true)).toBe(false);
    expect(token.partnerSessionAllowed(undefined, true)).toBe(false);
    expect(token.partnerSessionAllowed("auth", false)).toBe(true);
    expect(token.partnerSessionAllowed("demo", false)).toBe(true);
    expect(token.partnerSessionAllowed(undefined, false)).toBe(false);
  });
});

describe("conferência a cada requisição (getCurrentPartner)", () => {
  it("sessão válida: pessoa, vínculo, escritório e permissões do portal (nenhuma interna)", async () => {
    signIn();
    const ctx = await partner.getCurrentPartner();
    expect(ctx).not.toBeNull();
    expect(ctx!.user.id).toBe("pu_ana");
    expect(ctx!.office.id).toBe("off_a");
    expect(ctx!.role).toBe("operador");
    expect([...ctx!.submodules].sort()).toEqual(["carteira", "escritorio"]);
    expect(ctx!.permissions.has("contador.visao-geral.ver")).toBe(true);
    expect(ctx!.permissions.has("inicio.meu-dia.ver")).toBe(false);
    expect([...ctx!.permissions.keys].every((k) => k.startsWith("contador."))).toBe(true);
  });

  const denied: [string, Parameters<typeof seed>[0], (() => void)?][] = [
    ["pessoa inexistente", {}, () => store.docs.delete("partner_users/pu_ana")],
    ["pessoa desativada", { user: { active: false } }],
    ["pessoa sem `active` (documento incompleto)", { user: { active: undefined } }],
    ["cookie anterior ao corte de sessões", { user: { sessionsRevokedAt: new Date(Date.now() + 60_000).toISOString() } }],
    ["vínculo inexistente", {}, () => store.docs.delete("partner_memberships/off_a__pu_ana")],
    ["vínculo convidado (ainda não aceito)", { membership: { status: "convidado" } }],
    ["vínculo suspenso", { membership: { status: "suspenso" } }],
    ["vínculo desligado", { membership: { status: "desligado" } }],
    ["vínculo gravado para outro escritório", { membership: { officeId: "off_b" } }],
    ["vínculo gravado para outra pessoa", { membership: { partnerUserId: "pu_outra" } }],
    ["escritório em implantação", { office: { status: "implantacao" } }],
    ["escritório suspenso", { office: { status: "suspenso" } }],
    ["escritório encerrado", { office: { status: "encerrado" } }],
    ["escritório inexistente", {}, () => store.docs.delete("partner_offices/off_a")],
    ["documentos de outra organização", { user: { organizationId: "outra" } }],
    ["escritório de outra organização", { office: { organizationId: "outra" } }],
  ];
  for (const [label, over, mutate] of denied) {
    it(`sem sessão: ${label}`, async () => {
      seed(over);
      mutate?.();
      signIn();
      expect(await partner.getCurrentPartner()).toBeNull();
    });
  }

  it("cookie apontando para um escritório sem vínculo da pessoa: sem sessão", async () => {
    signIn("pu_ana", "off_b");
    expect(await partner.getCurrentPartner()).toBeNull();
  });

  it("cookie posterior ao corte de sessões vale (o corte só derruba o que veio antes)", async () => {
    seed({ user: { sessionsRevokedAt: new Date(Date.now() - 60_000).toISOString() } });
    signIn();
    expect(await partner.getCurrentPartner()).not.toBeNull();
  });

  it("falha de leitura nega: lança (tela de erro), nunca libera", async () => {
    signIn();
    store.fail = true;
    await expect(partner.getCurrentPartner()).rejects.toThrow("Sistema temporariamente indisponível");
  });

  it("acesso rápido: vale fora de produção; em produção, nem chega ao banco", async () => {
    signIn("pu_ana", "off_a", "demo");
    expect(await partner.getCurrentPartner()).not.toBeNull();
    vi.stubEnv("NODE_ENV", "production");
    signIn("pu_ana", "off_a", "demo");
    store.reads = 0;
    expect(await partner.getCurrentPartner()).toBeNull();
    expect(store.reads).toBe(0);
    signIn("pu_ana", "off_a", "auth");
    expect(await partner.getCurrentPartner()).not.toBeNull();
  });

  it("cookie interno no lugar do do parceiro: sem sessão do parceiro", async () => {
    jar.set(token.PARTNER_SESSION_COOKIE, session.encodeSession("user_admin", "auth"));
    expect(await partner.getCurrentPartner()).toBeNull();
  });
});

describe("regra 1 — guarda interna não reconhece a pessoa do portal", () => {
  it("só com o cookie do parceiro, getCurrentUser é null (sem ida ao banco)", async () => {
    signIn();
    store.reads = 0;
    expect(await session.getCurrentUser()).toBeNull();
    expect(store.reads).toBe(0);
  });

  it("nem com o cookie do parceiro copiado para o nome do cookie interno", async () => {
    jar.set(session.SESSION_COOKIE, token.encodePartnerSession("pu_ana", "off_a", "auth"));
    expect(await session.getCurrentUser()).toBeNull();
  });

  it("requireUser/requireScreen mandam a pessoa do portal para o login (o proxy a devolve ao portal)", async () => {
    signIn();
    await expect(session.requireUser()).rejects.toThrow(/^REDIRECT \/login/);
    await expect(session.requireScreen("inicio.meu-dia")).rejects.toThrow(/^REDIRECT \/login/);
  });
});

describe("guardas do portal", () => {
  it("sem sessão: login com aviso de sessão expirada (o proxy apaga os cookies)", async () => {
    await expect(partner.requirePartner()).rejects.toThrow("REDIRECT /login?sessao=expirada");
    await expect(partner.requirePortalScreen("contador.visao-geral")).rejects.toThrow("REDIRECT /login?sessao=expirada");
    await expect(partner.requirePortalPermission("contador.visao-geral.ver")).rejects.toThrow("REDIRECT /login?sessao=expirada");
  });

  it("tela permitida devolve o contexto; o destino de negação é a Visão geral com aviso", async () => {
    signIn();
    expect((await partner.requirePortalScreen("contador.perfil")).office.id).toBe("off_a");
    expect(PORTAL_DENIED_REDIRECT).toBe("/portal-contador?erro=sem-permissao");
  });

  it("escritório trocado em outra aba: a ação recusa antes de gravar", async () => {
    signIn();
    await expect(partner.requirePortalPermission("contador.visao-geral.ver", { officeId: "off_b" })).rejects.toBeInstanceOf(BusinessError);
    await expect(partner.requirePortalPermission("contador.visao-geral.ver", { officeId: "off_b" })).rejects.toThrow("O escritório ativo mudou");
    expect((await partner.requirePortalPermission("contador.visao-geral.ver", { officeId: "off_a" })).office.id).toBe("off_a");
  });

  it("chave negada vira PermissionError (com a chave), nunca grava", async () => {
    // Toda tela real do portal vale para um vínculo ativo (a base nunca cai); uma chave interna, nunca: serve de chave
    // negada (e prova que a guarda do portal não cai na matriz interna).
    signIn();
    await expect(partner.requirePortalPermission("inicio.meu-dia.ver" as never)).rejects.toBeInstanceOf(PermissionError);
  });

  it("API do portal: 401 sem sessão, 403 sem permissão, contexto com permissão", async () => {
    const none = await partner.requirePortalApiPermission("contador.visao-geral.ver");
    expect(none).toBeInstanceOf(Response);
    expect((none as Response).status).toBe(401);
    signIn();
    const forbidden = await partner.requirePortalApiPermission("inicio.meu-dia.ver" as never);
    expect((forbidden as Response).status).toBe(403);
    const ok = await partner.requirePortalApiPermission("contador.visao-geral.ver");
    expect(ok).not.toBeInstanceOf(Response);
  });
});

describe("um público por navegador", () => {
  it("entrar no portal apaga a sessão interna; entrar no interno apaga a do portal", async () => {
    jar.set(session.SESSION_COOKIE, session.encodeSession("user_admin", "auth"));
    await partner.createPartnerSession("pu_ana", "off_a", { via: "auth" });
    expect(jar.has(session.SESSION_COOKIE)).toBe(false);
    expect(token.decodePartnerSession(jar.get(token.PARTNER_SESSION_COOKIE)!)).toMatchObject({ uid: "pu_ana", oid: "off_a", via: "auth" });

    await session.createSession("user_admin", { via: "auth" });
    expect(jar.has(token.PARTNER_SESSION_COOKIE)).toBe(false);
    expect(session.decodeSession(jar.get(session.SESSION_COOKIE)!)?.uid).toBe("user_admin");
  });

  it("a hora da sessão do parceiro nunca fica no futuro", async () => {
    const before = Date.now();
    await partner.createPartnerSession("pu_ana", "off_a", { via: "auth", issuedAtMs: before + 3_600_000 });
    const payload = token.decodePartnerSession(jar.get(token.PARTNER_SESSION_COOKIE)!)!;
    expect(payload.iatMs).toBeLessThanOrEqual(Date.now());
  });

  it("sair apaga o cookie do parceiro", async () => {
    signIn();
    await partner.clearPartnerSession();
    expect(jar.has(token.PARTNER_SESSION_COOKIE)).toBe(false);
  });
});
