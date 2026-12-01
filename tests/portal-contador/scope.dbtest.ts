/**
 * Portal do Contador no banco (npm run test:db), regra 2 da spec (docs/portal-contador/03-especificacao.md, 1.1):
 * - a camada de dados do portal (src/server/accountant-portal/scope.ts) só devolve registros do escritório ativo:
 *   listar nunca mistura escritórios; ler por id um registro de outro escritório devolve null ("não encontrado");
 * - a Visão geral conta só o escritório ativo;
 * - a sessão do parceiro lê, numa ida ao banco, pessoa + vínculo + escritório reais das coleções novas (migration
 *   20261201000000_portal_contador.sql) e nega quando o vínculo ou o escritório deixam de estar ativos.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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

const { create, update } = await import("@/server/db");
const { closeDocdb, docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { clientLinkId, membershipId } = await import("@/domain/partners/types");
const { getOwn, listOwn, scopeOf } = await import("@/server/accountant-portal/scope");
const { getOfficeOverview } = await import("@/server/accountant-portal/overview");
const { getPortfolioClient, listPortfolio } = await import("@/server/accountant-portal/portfolio");
const { getCurrentPartner } = await import("@/server/auth/partner-session");
const { PARTNER_SESSION_COOKIE, encodePartnerSession } = await import("@/server/auth/partner-session-token");
type PartnerOffice = import("@/domain/partners/types").PartnerOffice;
type PartnerUser = import("@/domain/partners/types").PartnerUser;
type PartnerMembership = import("@/domain/partners/types").PartnerMembership;
type PartnerClientLink = import("@/domain/partners/types").PartnerClientLink;

const RUN = `pc${Date.now().toString(36)}`;
const OFFICE_A = `${RUN}_off_a`;
const OFFICE_B = `${RUN}_off_b`;
const ANA = `pu_${RUN}_ana`;
const BRUNO = `pu_${RUN}_bruno`;
const CARLA = `pu_${RUN}_carla`;
const now = new Date().toISOString();

type Input<T> = Parameters<typeof create<T & { id: string; organizationId: string; createdAt: string; updatedAt: string }>>[1];

async function office(id: string, name: string, submodules: string[]) {
  await create<PartnerOffice>(COLLECTIONS.partnerOffices, { name, document: "11222333000181", kind: "contabil", status: "ativo", submodules } as Input<PartnerOffice>, id);
}
async function person(id: string, name: string) {
  await create<PartnerUser>(COLLECTIONS.partnerUsers, { name, email: `${id}@escritorio.test`, active: true } as Input<PartnerUser>, id);
}
async function member(officeId: string, partnerUserId: string, role: PartnerMembership["role"], status: PartnerMembership["status"] = "ativo") {
  await create<PartnerMembership>(
    COLLECTIONS.partnerMemberships,
    { officeId, partnerUserId, role, status, invitedAt: now, invitedBy: "user_admin", invitedByKind: "interno" } as Input<PartnerMembership>,
    membershipId(officeId, partnerUserId),
  );
}
async function clientLink(officeId: string, clientId: string, status: PartnerClientLink["status"] = "ativo") {
  await create<PartnerClientLink>(
    COLLECTIONS.partnerClientLinks,
    { officeId, clientId, status, origin: "cadastro_intercert", grants: [], startedAt: now } as unknown as Input<PartnerClientLink>,
    clientLinkId(officeId, clientId),
  );
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  for (const n of [1, 2, 3, 9]) {
    await create(COLLECTIONS.clients, { tradeName: `Cliente ${n} ${RUN}`, legalName: `Cliente ${n} Ltda`, status: "ativo", document: "11222333000181", address: { city: "Crato", state: "CE" }, mrr: 4321, notes: "nota interna", tags: [], ownerSalesId: "user_x" } as never, `${RUN}_cli_${n}`);
    await create(COLLECTIONS.contacts, { clientId: `${RUN}_cli_${n}`, name: `Contato ${n}`, email: `contato${n}@cliente.example`, isPrimary: true } as never, `${RUN}_ct_${n}`);
  }
  await office(OFFICE_A, "Alfa Contabilidade", ["escritorio", "carteira"]);
  await office(OFFICE_B, "Beta Contábil", ["escritorio"]);
  await person(ANA, "Ana");
  await person(BRUNO, "Bruno");
  await person(CARLA, "Carla");
  // A: Ana (responsável) e Bruno (consulta); B: Carla (operadora) e Bruno (suspenso).
  await member(OFFICE_A, ANA, "responsavel");
  await member(OFFICE_A, BRUNO, "consulta");
  await member(OFFICE_B, CARLA, "operador");
  await member(OFFICE_B, BRUNO, "operador", "suspenso");
  // Carteiras: A com 2 ativos e 1 encerrado; B com 1 ativo.
  await clientLink(OFFICE_A, `${RUN}_cli_1`);
  await clientLink(OFFICE_A, `${RUN}_cli_2`);
  await clientLink(OFFICE_A, `${RUN}_cli_3`, "encerrado");
  await clientLink(OFFICE_B, `${RUN}_cli_9`);
});

afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.partner_client_links where id like ${RUN + "%"}`;
  await sql`delete from interos.partner_memberships where id like ${RUN + "%"}`;
  await sql`delete from interos.partner_offices where id like ${RUN + "%"}`;
  await sql`delete from interos.partner_users where id like ${"pu_" + RUN + "%"}`;
  await sql`delete from interos.contacts where id like ${RUN + "%"}`;
  await sql`delete from interos.clients where id like ${RUN + "%"}`;
  await closeDocdb();
});

beforeEach(() => jar.clear());

const scopeA = { officeId: OFFICE_A, partnerUserId: ANA, role: "responsavel" as const, submodules: new Set(["escritorio", "carteira"] as const) };
const scopeB = { officeId: OFFICE_B, partnerUserId: CARLA, role: "operador" as const, submodules: new Set(["escritorio"] as const) };

describe("regra 2 — cada escritório só vê o que é dele", () => {
  it("listar nunca mistura escritórios (vínculos de pessoas e carteira)", async () => {
    const membersA = await listOwn<PartnerMembership>(COLLECTIONS.partnerMemberships, scopeA);
    expect(membersA.map((m) => m.partnerUserId).sort()).toEqual([ANA, BRUNO].sort());
    expect(membersA.every((m) => m.officeId === OFFICE_A)).toBe(true);
    const linksB = await listOwn<PartnerClientLink>(COLLECTIONS.partnerClientLinks, scopeB);
    expect(linksB.map((l) => l.clientId)).toEqual([`${RUN}_cli_9`]);
  });

  it("filtro extra soma ao do escritório (nunca o substitui)", async () => {
    const active = await listOwn<PartnerClientLink>(COLLECTIONS.partnerClientLinks, scopeA, [["status", "==", "ativo"]]);
    expect(active.map((l) => l.clientId).sort()).toEqual([`${RUN}_cli_1`, `${RUN}_cli_2`]);
    // Um filtro tentando apontar para outro escritório só restringe mais: nada volta.
    const crossed = await listOwn<PartnerClientLink>(COLLECTIONS.partnerClientLinks, scopeA, [["officeId", "==", OFFICE_B]]);
    expect(crossed).toEqual([]);
  });

  it("ler por id um registro de outro escritório devolve null (não encontrado); o próprio, o registro", async () => {
    expect(await getOwn<PartnerClientLink>(COLLECTIONS.partnerClientLinks, scopeA, clientLinkId(OFFICE_B, `${RUN}_cli_9`))).toBeNull();
    expect(await getOwn<PartnerMembership>(COLLECTIONS.partnerMemberships, scopeA, membershipId(OFFICE_B, CARLA))).toBeNull();
    expect((await getOwn<PartnerClientLink>(COLLECTIONS.partnerClientLinks, scopeA, clientLinkId(OFFICE_A, `${RUN}_cli_1`)))?.clientId).toBe(`${RUN}_cli_1`);
    expect(await getOwn<PartnerClientLink>(COLLECTIONS.partnerClientLinks, scopeA, `${RUN}_inexistente`)).toBeNull();
  });

  it("Visão geral conta só o escritório ativo (pessoas ativas e clientes da carteira ativa, da mesma leitura da tela)", async () => {
    expect(await getOfficeOverview(scopeA)).toMatchObject({ activeMembers: 2, activeClients: 2 });
    expect(await getOfficeOverview(scopeB)).toMatchObject({ activeMembers: 1, activeClients: 1 });
  });

  it("carteira (consulta): só vínculo ativo do próprio escritório; ficha de outro escritório ou de vínculo encerrado = não encontrado", async () => {
    expect((await listPortfolio(scopeA)).map((r) => r.id).sort()).toEqual([`${RUN}_cli_1`, `${RUN}_cli_2`]);
    expect((await listPortfolio(scopeB)).map((r) => r.id)).toEqual([`${RUN}_cli_9`]);
    expect(await getPortfolioClient(scopeA, `${RUN}_cli_9`)).toBeNull(); // do escritório B
    expect(await getPortfolioClient(scopeA, `${RUN}_cli_3`)).toBeNull(); // vínculo encerrado
    expect(await getPortfolioClient(scopeA, `${RUN}_inexistente`)).toBeNull();
  });

  it("carteira: sem a categoria cadastro não há cadastro nem contato; com ela, sim — e nada interno", async () => {
    // Os vínculos do beforeAll não têm categorias: autoriza "cadastro" só no cliente 1.
    await update<PartnerClientLink>(COLLECTIONS.partnerClientLinks, clientLinkId(OFFICE_A, `${RUN}_cli_1`), {
      grants: [{ category: "cadastro", authorizedBy: "Teste", authorizedByKind: "intercert", authorizedAt: now }],
    });
    const withRegistration = await getPortfolioClient(scopeA, `${RUN}_cli_1`);
    expect(withRegistration?.registration).toMatchObject({ legalName: "Cliente 1 Ltda", primaryContact: { name: "Contato 1" } });
    const without = await getPortfolioClient(scopeA, `${RUN}_cli_2`);
    expect(without).not.toBeNull();
    expect(without?.registration).toBeUndefined();
    const text = JSON.stringify([withRegistration, without, await listPortfolio(scopeA)]);
    for (const word of ["4321", "nota interna", "user_x", "mrr", "ownerSalesId"]) expect(text, word).not.toContain(word);
  });
});

describe("sessão do parceiro no banco real", () => {
  const signIn = (uid: string, oid: string) => jar.set(PARTNER_SESSION_COOKIE, encodePartnerSession(uid, oid, "auth"));

  it("pessoa com vínculo ativo: contexto do escritório do cookie, com o escopo certo", async () => {
    signIn(ANA, OFFICE_A);
    const ctx = await getCurrentPartner();
    expect(ctx?.office.id).toBe(OFFICE_A);
    expect(ctx?.role).toBe("responsavel");
    expect(scopeOf(ctx!)).toMatchObject({ officeId: OFFICE_A, partnerUserId: ANA, role: "responsavel" });
    expect([...ctx!.submodules].sort()).toEqual(["carteira", "escritorio"]);
  });

  it("a mesma pessoa em dois escritórios: o cookie escolhe; vínculo suspenso no outro não abre", async () => {
    signIn(BRUNO, OFFICE_A);
    expect((await getCurrentPartner())?.role).toBe("consulta");
    signIn(BRUNO, OFFICE_B);
    expect(await getCurrentPartner()).toBeNull();
  });

  it("cookie para escritório sem vínculo da pessoa: sem sessão", async () => {
    signIn(CARLA, OFFICE_A);
    expect(await getCurrentPartner()).toBeNull();
  });

  it("vínculo desligado e escritório suspenso derrubam a sessão já emitida (conferência a cada requisição)", async () => {
    signIn(ANA, OFFICE_A);
    expect(await getCurrentPartner()).not.toBeNull();
    await update<PartnerMembership>(COLLECTIONS.partnerMemberships, membershipId(OFFICE_A, ANA), { status: "desligado" });
    expect(await getCurrentPartner()).toBeNull();
    await update<PartnerMembership>(COLLECTIONS.partnerMemberships, membershipId(OFFICE_A, ANA), { status: "ativo" });
    expect(await getCurrentPartner()).not.toBeNull();
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, OFFICE_A, { status: "suspenso" });
    expect(await getCurrentPartner()).toBeNull();
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, OFFICE_A, { status: "ativo" });
  });
});
