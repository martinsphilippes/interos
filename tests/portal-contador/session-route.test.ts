/**
 * Portal do Contador — entrada pela mesma rota do login (src/app/api/auth/session/route.ts):
 * - identidade do portal (`pu_…`, gravada no Supabase Auth pelo Interos) entra com cookie próprio, login verificado
 *   (`auth`), no escritório ativo escolhido (o último usado, se ainda vale; senão o primeiro por nome);
 * - pessoa desativada, ou sem vínculo ativo num escritório ativo: 403 sem cookie;
 * - o destino (`next`) é decidido no servidor por público: parceiro só no portal, interno nunca no portal;
 * - entrada por link de e-mail encerra as sessões anteriores da pessoa do portal (em partner_users), e um corte
 *   gravado durante a entrada recusa (409) em vez de emitir cookie que já nasceria encerrado;
 * - a saída apaga os dois cookies.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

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

type Doc = Record<string, unknown> & { id: string };
/** Banco simulado por coleção. */
const db = new Map<string, Map<string, Doc>>();
const table = (name: string) => {
  let t = db.get(name);
  if (!t) db.set(name, (t = new Map()));
  return t;
};
const updates: { collection: string; id: string; data: Record<string, unknown> }[] = [];
vi.mock("@/server/db", () => ({
  ORG_ID: "intercert",
  col: (name: string) => ({ doc: (id: string) => ({ name, id }) }),
  getById: vi.fn(async (name: string, id: string) => table(name).get(id) ?? null),
  list: vi.fn(async (name: string, options: { where?: [string, string, unknown][] } = {}) =>
    [...table(name).values()].filter((d) =>
      (options.where ?? []).every(([field, op, value]) => (op === "==" ? d[field] === value : op === "in" ? (value as unknown[]).includes(d[field]) : false)),
    ),
  ),
  getManyByIds: vi.fn(async (name: string, ids: string[]) => new Map(ids.filter((id) => table(name).has(id)).map((id) => [id, table(name).get(id)!]))),
  update: vi.fn(async (name: string, id: string, data: Record<string, unknown>) => {
    updates.push({ collection: name, id, data });
    const doc = table(name).get(id);
    if (doc) table(name).set(id, { ...doc, ...data });
  }),
}));
vi.mock("@/server/docdb", () => ({ docdb: { getAll: vi.fn(async () => []) } }));
vi.mock("@/server/auth/permission-store", () => ({
  loadAccessDocs: vi.fn(async () => ({ roleProfile: null, userOverride: null, organization: null, degraded: false })),
  permissionsForUser: vi.fn(),
  resolvePermissionsForUser: vi.fn(),
}));
/** Corte das sessões: grava no documento da coleção pedida (o real é testado no banco). */
const revocations: { uid: string; collection: string }[] = [];
const revocation = { forcedCutMs: null as number | null };
vi.mock("@/server/auth/session-revocation", () => ({
  revokeSessionsBefore: vi.fn(async (uid: string, cutoffMs: number, collection = "users") => {
    revocations.push({ uid, collection });
    const cut = revocation.forcedCutMs ?? cutoffMs;
    const doc = table(collection).get(uid);
    if (doc) table(collection).set(uid, { ...doc, sessionsRevokedAt: new Date(cut).toISOString() });
    return cut;
  }),
}));
/** Aceite do convite na entrada: o real (transação + evento) é provado no banco (partners.dbtest.ts). */
const activations: string[][] = [];
vi.mock("@/server/partners/offices", async () => {
  const actual = await vi.importActual<typeof import("@/server/partners/offices")>("@/server/partners/offices");
  return {
    ...actual,
    activateInvitedMemberships: vi.fn(async (_person: unknown, choices: { membership: { id: string; status: string } }[]) => {
      const ids = choices.filter((c) => c.membership.status === "convidado").map((c) => c.membership.id);
      for (const id of ids) {
        const doc = table("partner_memberships").get(id);
        if (doc) table("partner_memberships").set(id, { ...doc, status: "ativo" });
      }
      activations.push(ids);
      return ids;
    }),
  };
});
vi.mock("@/server/auth/supabase-identity", async () => {
  // Real: enteredByEmailLink e IdentityError. Simulado: a ida ao Supabase ("token-de-<uid>[#método]").
  const actual = await vi.importActual<typeof import("@/server/auth/supabase-identity")>("@/server/auth/supabase-identity");
  return {
    ...actual,
    verifyAccessToken: vi.fn(async (token: string) => {
      const [base, method] = token.split("#");
      return { uid: base.replace(/^token-de-/, ""), email: "pessoa@teste.local", provider: "email", methods: [method ?? "password"] };
    }),
  };
});

const { POST, DELETE } = await import("@/app/api/auth/session/route");
const token = await import("@/server/auth/partner-session-token");
const session = await import("@/server/auth/session");

const ORG = "intercert";
const iso = "2026-12-01T12:00:00.000Z";
const base = { organizationId: ORG, createdAt: iso, updatedAt: iso };

function addPartner(id: string, extra: Record<string, unknown> = {}) {
  table("partner_users").set(id, { ...base, id, name: id, email: `${id}@escritorio.test`, active: true, ...extra });
}
function addOffice(id: string, name: string, status = "ativo") {
  table("partner_offices").set(id, { ...base, id, name, document: "11222333000181", kind: "contabil", status, submodules: ["escritorio"] });
}
function link(officeId: string, partnerUserId: string, status = "ativo", role = "responsavel") {
  const id = `${officeId}__${partnerUserId}`;
  table("partner_memberships").set(id, { ...base, id, officeId, partnerUserId, role, status, invitedAt: iso, invitedBy: "user_admin", invitedByKind: "interno" });
}

async function login(accessToken: string, extra: Record<string, unknown> = {}) {
  const response = await POST(new Request("https://interos.test/api/auth/session", { method: "POST", body: JSON.stringify({ accessToken, remember: true, ...extra }) }));
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

const partnerCookie = () => (jar.has(token.PARTNER_SESSION_COOKIE) ? token.decodePartnerSession(jar.get(token.PARTNER_SESSION_COOKIE)!) : null);

beforeEach(() => {
  vi.unstubAllEnvs();
  db.clear();
  jar.clear();
  updates.length = 0;
  revocations.length = 0;
  activations.length = 0;
  revocation.forcedCutMs = null;
  addOffice("off_a", "Alfa Contabilidade");
  addOffice("off_b", "Beta Contábil");
  addPartner("pu_ana");
  link("off_a", "pu_ana");
});

describe("entrada da pessoa do portal", () => {
  it("entra com cookie próprio (login verificado) no escritório ativo; a sessão interna é apagada", async () => {
    jar.set(session.SESSION_COOKIE, session.encodeSession("user_admin", "auth"));
    const { status, body } = await login("token-de-pu_ana");
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, uid: "pu_ana", redirectTo: "/portal-contador" });
    expect(partnerCookie()).toMatchObject({ uid: "pu_ana", oid: "off_a", via: "auth" });
    expect(jar.has(session.SESSION_COOKIE)).toBe(false);
    expect(updates.find((u) => u.collection === "partner_users" && u.id === "pu_ana")?.data).toMatchObject({ lastOfficeId: "off_a" });
  });

  it("destino pedido: só caminho do portal vale; rota interna vai para a Visão geral", async () => {
    expect((await login("token-de-pu_ana", { next: "/portal-contador/perfil" })).body.redirectTo).toBe("/portal-contador/perfil");
    expect((await login("token-de-pu_ana", { next: "/admin/usuarios" })).body.redirectTo).toBe("/portal-contador");
    expect((await login("token-de-pu_ana", { next: "//evil.example" })).body.redirectTo).toBe("/portal-contador");
  });

  it("vários escritórios: o último usado, se ainda vale; senão o primeiro por nome", async () => {
    link("off_b", "pu_ana");
    expect((await login("token-de-pu_ana")).status).toBe(200);
    expect(partnerCookie()?.oid).toBe("off_a"); // Alfa antes de Beta
    addPartner("pu_ana", { lastOfficeId: "off_b" });
    await login("token-de-pu_ana");
    expect(partnerCookie()?.oid).toBe("off_b");
    // O último usado foi suspenso: volta ao primeiro ativo.
    addOffice("off_b", "Beta Contábil", "suspenso");
    await login("token-de-pu_ana");
    expect(partnerCookie()?.oid).toBe("off_a");
  });

  const refused: [string, () => void, RegExp][] = [
    ["pessoa desativada", () => addPartner("pu_ana", { active: false }), /desativado/],
    ["pessoa inexistente em partner_users", () => table("partner_users").delete("pu_ana"), /desativado/],
    ["vínculo suspenso", () => link("off_a", "pu_ana", "suspenso"), /nenhum escritório ativo/],
    ["escritório suspenso", () => addOffice("off_a", "Alfa Contabilidade", "suspenso"), /nenhum escritório ativo/],
    ["escritório em implantação", () => addOffice("off_a", "Alfa Contabilidade", "implantacao"), /nenhum escritório ativo/],
  ];
  for (const [label, arrange, message] of refused) {
    it(`recusa sem cookie: ${label}`, async () => {
      arrange();
      const { status, body } = await login("token-de-pu_ana");
      expect(status).toBe(403);
      expect(String(body.error)).toMatch(message);
      expect(jar.has(token.PARTNER_SESSION_COOKIE)).toBe(false);
      expect(jar.has(session.SESSION_COOKIE)).toBe(false);
    });
  }

  it("convite pendente: a primeira entrada aceita o convite (vínculo convidado → ativo) e entra no escritório", async () => {
    link("off_a", "pu_ana", "convidado");
    const { status } = await login("token-de-pu_ana");
    expect(status).toBe(200);
    expect(activations).toEqual([["off_a__pu_ana"]]);
    expect(partnerCookie()?.oid).toBe("off_a");
  });

  it("convite em escritório que não está ativo não conta: sem escritório, sem cookie e sem aceite", async () => {
    link("off_a", "pu_ana", "convidado");
    addOffice("off_a", "Alfa Contabilidade", "implantacao");
    const { status } = await login("token-de-pu_ana");
    expect(status).toBe(403);
    expect(activations).toEqual([]);
    expect(jar.has(token.PARTNER_SESSION_COOKIE)).toBe(false);
  });

  it("identidade sem o prefixo do portal e fora de users: recusa como login sem acesso (nunca vira parceiro)", async () => {
    const { status } = await login("token-de-alguem_sem_cadastro");
    expect(status).toBe(403);
    expect(jar.size).toBe(0);
  });

  it("entrada por link de e-mail encerra as sessões anteriores da pessoa do portal (em partner_users)", async () => {
    const { status } = await login("token-de-pu_ana#recovery");
    expect(status).toBe(200);
    expect(revocations).toEqual([{ uid: "pu_ana", collection: "partner_users" }]);
    expect(table("partner_users").get("pu_ana")?.sessionsRevokedAt).toBeTruthy();
  });

  it("corte gravado durante a entrada: 409, sem cookie", async () => {
    revocation.forcedCutMs = Date.now() + 60_000;
    const { status, body } = await login("token-de-pu_ana#recovery");
    expect(status).toBe(409);
    expect(body.code).toBe("sessions_revoked");
    expect(jar.has(token.PARTNER_SESSION_COOKIE)).toBe(false);
  });
});

describe("entrada da equipe interna (mesma rota)", () => {
  beforeEach(() => {
    table("users").set("user_admin", { ...base, id: "user_admin", name: "Admin", email: "admin@teste.local", role: "admin", departmentId: "diretoria", active: true });
  });

  it("destino interno vale; o portal nunca (vai ao Meu Dia); a sessão do portal é apagada", async () => {
    jar.set(token.PARTNER_SESSION_COOKIE, token.encodePartnerSession("pu_ana", "off_a", "auth"));
    expect((await login("token-de-user_admin", { next: "/clientes?status=ativo" })).body.redirectTo).toBe("/clientes?status=ativo");
    expect(jar.has(token.PARTNER_SESSION_COOKIE)).toBe(false);
    expect((await login("token-de-user_admin", { next: "/portal-contador" })).body.redirectTo).toBe("/meu-dia");
    expect((await login("token-de-user_admin")).body.redirectTo).toBe("/meu-dia");
  });
});

describe("saída", () => {
  it("apaga os dois cookies", async () => {
    jar.set(session.SESSION_COOKIE, "a");
    jar.set(token.PARTNER_SESSION_COOKIE, "b");
    const response = await DELETE();
    expect(response.status).toBe(200);
    expect(jar.size).toBe(0);
  });
});
