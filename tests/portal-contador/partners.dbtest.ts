/**
 * Portal do Contador no banco (npm run test:db) — fundação parte 2, de ponta a ponta no Postgres com as migrations:
 * - escritório: CNPJ válido e único; nasce em implantação com os submódulos padrão; ativar exige responsável (P1);
 * - convite: cria a pessoa (`pu_…`) e o login sem senha no Supabase Auth (interos_uid), vínculo convidado; recusa e-mail
 *   de usuário interno e convite repetido; a mesma pessoa em outro escritório reaproveita a identidade; desligado pode
 *   ser convidado de novo;
 * - primeira entrada aceita o convite (convidado → ativo) com evento;
 * - P1/P2 na função e no desligamento; sem vínculo restante, a pessoa e o login são desativados;
 * - submódulos com dependência; carteira (criar, categorias, suspender, encerrar, reabrir) com eventos na timeline do
 *   cliente; regra 3 (só vínculo ativo e categoria autorizada; outro escritório nunca);
 * - ações do portal: só o responsável convida; escritório trocado em outra aba recusa; troca de escritório reemite o
 *   cookie com a mesma hora de sessão.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";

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

const { create, getById, list } = await import("@/server/db");
const { closeDocdb, docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { clientLinkId, membershipId } = await import("@/domain/partners/types");
const service = await import("@/server/partners/service");
const offices = await import("@/server/partners/offices");
const scope = await import("@/server/accountant-portal/scope");
const teamActions = await import("@/server/accountant-portal/team-actions");
const sessionActions = await import("@/server/auth/partner-session");
const switchActions = await import("@/server/accountant-portal/session-actions");
const token = await import("@/server/auth/partner-session-token");
const { authAdmin } = await import("@/server/auth/auth-admin");
type PartnerOffice = import("@/domain/partners/types").PartnerOffice;
type PartnerUser = import("@/domain/partners/types").PartnerUser;
type PartnerMembership = import("@/domain/partners/types").PartnerMembership;
type PartnerClientLink = import("@/domain/partners/types").PartnerClientLink;
type DomainEvent = import("@/domain/types").DomainEvent;
type PartnerActor = import("@/server/partners/service").PartnerActor;

const RUN = `pt${Date.now().toString(36)}`;
const ADMIN = { kind: "interno" as const, id: `${RUN}_admin`, name: "Admin Teste" };
const people = new Set<string>();
const officeIds: string[] = [];
const clientIds = [`${RUN}_cli_1`, `${RUN}_cli_2`, `${RUN}_cli_3`];
let admin: postgres.Sql;

/** CNPJs válidos e distintos por execução (dígitos verificadores calculados). */
function cnpj(seed: number): string {
  const base = `${String(Date.now() % 1e8).padStart(8, "0")}${String(seed).padStart(4, "0")}`;
  const digit = (d: string, weights: number[]) => {
    const rest = weights.reduce((s, w, i) => s + Number(d[i]) * w, 0) % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const d1 = digit(base, w1);
  const d2 = digit(`${base}${d1}`, [6, ...w1]);
  return `${base}${d1}${d2}`;
}

async function newOffice(name: string, seed: number): Promise<PartnerOffice> {
  const office = await service.createPartnerOffice({ name, document: cnpj(seed) }, ADMIN);
  officeIds.push(office.id);
  return office;
}

async function invite(officeId: string, who: string, role: "responsavel" | "operador" | "consulta", actor: PartnerActor = ADMIN) {
  const outcome = await service.invitePartnerMember({ officeId, name: who, email: `${RUN}.${who.toLowerCase()}@escritorio.test`, role }, actor);
  people.add(outcome.partnerUserId);
  return outcome;
}

const membership = (officeId: string, pu: string) => getById<PartnerMembership>(COLLECTIONS.partnerMemberships, membershipId(officeId, pu));
const eventsOf = async (officeId: string) => list<DomainEvent>(COLLECTIONS.events, { where: [["entityType", "==", "partner_office"], ["entityId", "==", officeId]] });

beforeAll(async () => {
  if (!process.env.DATABASE_URL || !process.env.DATABASE_ADMIN_URL) throw new Error("Defina DATABASE_URL e DATABASE_ADMIN_URL (veja scripts/db-local.sh)");
  admin = postgres(process.env.DATABASE_ADMIN_URL, { onnotice: () => undefined });
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://interos.test");
  vi.stubEnv("SESSION_COOKIE_SECRET", "segredo-de-sessao-dos-testes-com-mais-de-32-caracteres");
  for (const id of clientIds) await create(COLLECTIONS.clients, { tradeName: `Cliente ${id}`, status: "ativo", document: "11222333000181" } as never, id);
  await create(COLLECTIONS.users, { name: "Interno Teste", email: `${RUN}.interno@intercert.test`, role: "colaborador", departmentId: "vendas", active: true } as never, `${RUN}_interno`);
});

afterAll(async () => {
  const sql = docdb.sql();
  for (const uid of people) await authAdmin.deleteUser(uid).catch(() => undefined);
  await sql`delete from interos.partner_client_links where data->>'officeId' = any(${officeIds})`;
  await sql`delete from interos.partner_memberships where data->>'officeId' = any(${officeIds})`;
  await sql`delete from interos.partner_offices where id = any(${officeIds})`;
  await sql`delete from interos.partner_users where id = any(${[...people]})`;
  await sql`delete from interos.events where data->>'entityId' = any(${officeIds})`;
  await sql`delete from interos.timeline_events where data->>'clientId' = any(${clientIds})`;
  await sql`delete from interos.communications where data->>'entityId' = any(${officeIds})`;
  await sql`delete from interos.clients where id = any(${clientIds})`;
  await sql`delete from interos.users where id like ${RUN + "%"}`;
  vi.unstubAllEnvs();
  await closeDocdb();
  await admin?.end();
});

beforeEach(() => jar.clear());

describe("escritório", () => {
  it("CNPJ inválido e repetido são recusados; nasce em implantação com os submódulos padrão e evento", async () => {
    await expect(service.createPartnerOffice({ name: "Errado", document: "11.111.111/1111-11" }, ADMIN)).rejects.toThrow("CNPJ inválido");
    const office = await newOffice("Alfa Teste", 1);
    expect(office.status).toBe("implantacao");
    expect(office.submodules).toEqual(["escritorio", "carteira", "licencas"]);
    await expect(service.createPartnerOffice({ name: "Outro", document: office.document }, ADMIN)).rejects.toThrow("Já existe um escritório parceiro");
    expect((await eventsOf(office.id)).map((e) => e.type)).toContain("partner.office_created");
  });

  it("ativar sem responsável é recusado (P1); com o responsável só convidado, ativa", async () => {
    const office = await newOffice("Beta Teste", 2);
    await expect(service.changePartnerOfficeStatus(office.id, "ativo", undefined, ADMIN)).rejects.toThrow("convide antes ao menos um responsável");
    await invite(office.id, "Resp", "responsavel");
    await service.changePartnerOfficeStatus(office.id, "ativo", undefined, ADMIN);
    expect((await getById<PartnerOffice>(COLLECTIONS.partnerOffices, office.id))?.status).toBe("ativo");
  });

  it("submódulos: dependência desligada é recusada; seleção válida grava com a base", async () => {
    const office = await newOffice("Gama Teste", 3);
    await expect(service.setPartnerOfficeSubmodules(office.id, ["licencas"], ADMIN)).rejects.toThrow("depende de Carteira");
    await service.setPartnerOfficeSubmodules(office.id, ["carteira"], ADMIN);
    expect((await getById<PartnerOffice>(COLLECTIONS.partnerOffices, office.id))?.submodules).toEqual(["escritorio", "carteira"]);
    expect((await eventsOf(office.id)).map((e) => e.type)).toContain("partner.office_submodules_changed");
  });
});

describe("convite, aceite e equipe", () => {
  it("convite cria a pessoa e o login sem senha no Supabase Auth, com vínculo convidado e mensagem registrada", async () => {
    const office = await newOffice("Delta Teste", 4);
    const outcome = await invite(office.id, "Maria", "responsavel");
    expect(outcome.partnerUserId).toMatch(/^pu_/);
    expect(outcome.createdPerson).toBe(true);
    expect(["enviada", "manual"]).toContain(outcome.delivery);
    const person = await getById<PartnerUser>(COLLECTIONS.partnerUsers, outcome.partnerUserId);
    expect(person).toMatchObject({ email: `${RUN}.maria@escritorio.test`, active: true });
    const [login] = await admin<{ uid: string; pw: string }[]>`select raw_app_meta_data->>'interos_uid' as uid, encrypted_password as pw from auth.users where lower(email) = ${person!.email}`;
    expect(login).toEqual({ uid: outcome.partnerUserId, pw: "" });
    expect((await membership(office.id, outcome.partnerUserId))?.status).toBe("convidado");
    const [comm] = await docdb.sql()<{ body: string }[]>`select data->>'body' as body from interos.communications where data->>'entityId' = ${office.id} limit 1`;
    expect(comm.body).toContain("https://interos.test/ativar-conta");
  });

  it("e-mail de usuário interno e convite repetido são recusados", async () => {
    const office = await newOffice("Épsilon Teste", 5);
    await expect(service.invitePartnerMember({ officeId: office.id, name: "Interno", email: `${RUN}.interno@intercert.test`, role: "operador" }, ADMIN)).rejects.toThrow("usuário interno");
    await invite(office.id, "Joao", "operador");
    await expect(invite(office.id, "Joao", "consulta")).rejects.toThrow("já tem acesso");
  });

  it("a mesma pessoa em outro escritório reaproveita a identidade (um login só)", async () => {
    const a = await newOffice("Zeta Teste", 6);
    const b = await newOffice("Eta Teste", 7);
    const first = await invite(a.id, "Paula", "responsavel");
    const second = await invite(b.id, "Paula", "operador");
    expect(second.partnerUserId).toBe(first.partnerUserId);
    expect(second.createdPerson).toBe(false);
  });

  it("primeira entrada aceita os convites dos escritórios ativos (evento), e o escritório inativo fica de fora", async () => {
    const a = await newOffice("Teta Teste", 8);
    const b = await newOffice("Iota Teste", 9);
    const ana = await invite(a.id, "Anaclara", "responsavel");
    await invite(b.id, "Anaclara", "responsavel");
    await service.changePartnerOfficeStatus(a.id, "ativo", undefined, ADMIN);
    const choices = await offices.loginOfficesOf(ana.partnerUserId);
    expect(choices.map((c) => c.office.id)).toEqual([a.id]);
    expect(await offices.activateInvitedMemberships({ id: ana.partnerUserId, name: "Anaclara" }, choices)).toEqual([membershipId(a.id, ana.partnerUserId)]);
    expect((await membership(a.id, ana.partnerUserId))?.status).toBe("ativo");
    expect((await membership(b.id, ana.partnerUserId))?.status).toBe("convidado");
    expect((await eventsOf(a.id)).map((e) => e.type)).toContain("partner.user_activated");
    // Repetir não reativa nada (já está ativo).
    expect(await offices.activateInvitedMemberships({ id: ana.partnerUserId, name: "Anaclara" }, await offices.loginOfficesOf(ana.partnerUserId))).toEqual([]);
  });

  it("função: P1 no último responsável; P2 pelo portal; troca registrada", async () => {
    const office = await newOffice("Kappa Teste", 10);
    const resp = await invite(office.id, "Chefe", "responsavel");
    const op = await invite(office.id, "Oper", "operador");
    await service.changePartnerOfficeStatus(office.id, "ativo", undefined, ADMIN);
    await expect(service.changePartnerMemberRole(office.id, resp.partnerUserId, "operador", ADMIN)).rejects.toThrow("ao menos um responsável");
    await service.changePartnerMemberRole(office.id, op.partnerUserId, "responsavel", ADMIN);
    const self = { kind: "parceiro" as const, id: resp.partnerUserId, name: "Chefe" };
    await expect(service.changePartnerMemberRole(office.id, resp.partnerUserId, "consulta", self)).rejects.toThrow("não pode mudar a própria função");
    await service.changePartnerMemberRole(office.id, resp.partnerUserId, "consulta", { kind: "parceiro", id: op.partnerUserId, name: "Oper" });
    expect((await membership(office.id, resp.partnerUserId))?.role).toBe("consulta");
    expect((await eventsOf(office.id)).filter((e) => e.type === "partner.membership_changed")).toHaveLength(2);
  });

  it("desligar: P1/P2; sem outro vínculo a pessoa e o login são desativados; desligado pode ser convidado de novo", async () => {
    const office = await newOffice("Lambda Teste", 11);
    const resp = await invite(office.id, "Dona", "responsavel");
    const op = await invite(office.id, "Ajudante", "operador");
    await service.changePartnerOfficeStatus(office.id, "ativo", undefined, ADMIN);
    await expect(service.endPartnerMembership(office.id, resp.partnerUserId, undefined, ADMIN)).rejects.toThrow("ao menos um responsável");
    await expect(service.endPartnerMembership(office.id, op.partnerUserId, undefined, { kind: "parceiro", id: op.partnerUserId, name: "Ajudante" })).rejects.toThrow("nem se desligar");
    const ended = await service.endPartnerMembership(office.id, op.partnerUserId, "saiu do escritório", { kind: "parceiro", id: resp.partnerUserId, name: "Dona" });
    expect(ended.personDeactivated).toBe(true);
    expect((await membership(office.id, op.partnerUserId))).toMatchObject({ status: "desligado", endReason: "saiu do escritório", endedBy: resp.partnerUserId });
    expect((await getById<PartnerUser>(COLLECTIONS.partnerUsers, op.partnerUserId))?.active).toBe(false);
    const [banned] = await admin<{ banned: boolean }[]>`select banned_until > now() as banned from auth.users where raw_app_meta_data->>'interos_uid' = ${op.partnerUserId}`;
    expect(banned.banned).toBe(true);
    // Convidar de novo: o vínculo volta a convidado e a pessoa e o login são religados.
    await invite(office.id, "Ajudante", "consulta");
    expect((await membership(office.id, op.partnerUserId))).toMatchObject({ status: "convidado", role: "consulta" });
    expect((await membership(office.id, op.partnerUserId))?.endedAt).toBeUndefined();
    expect((await getById<PartnerUser>(COLLECTIONS.partnerUsers, op.partnerUserId))?.active).toBe(true);
    const [unbanned] = await admin<{ banned: boolean | null }[]>`select coalesce(banned_until > now(), false) as banned from auth.users where raw_app_meta_data->>'interos_uid' = ${op.partnerUserId}`;
    expect(unbanned.banned).toBe(false);
  });
});

describe("limite de convites pelo portal", () => {
  it("o escritório dispara no máximo 20 convites (e reenvios) por dia pelo portal; a Intercert não tem limite", async () => {
    const office = await newOffice("Quota Teste", 18);
    const resp = await invite(office.id, "Quotaresp", "responsavel");
    const now = new Date().toISOString();
    for (let i = 0; i < service.PORTAL_INVITES_PER_DAY; i++) {
      await create(COLLECTIONS.events, { type: "partner.user_invited", occurredAt: now, actorId: resp.partnerUserId, actorName: "Quotaresp", entityType: "partner_office", entityId: office.id, title: "convite", payload: { actorKind: "parceiro" } } as never);
    }
    const partner = { kind: "parceiro" as const, id: resp.partnerUserId, name: "Quotaresp" };
    await expect(invite(office.id, "Excedente", "consulta", partner)).rejects.toThrow("Limite de 20 convites por dia");
    await expect(service.resendPartnerInvite(office.id, resp.partnerUserId, partner)).rejects.toThrow("Limite de 20 convites por dia");
    // A equipe Intercert continua convidando.
    expect((await invite(office.id, "Excedente", "consulta")).partnerUserId).toMatch(/^pu_/);
  });
});

describe("carteira e regra 3", () => {
  it("vínculo: criar, categorias, suspender, encerrar e reabrir; eventos na timeline do cliente; só ativo + categoria aparece no portal", async () => {
    const a = await newOffice("Mi Teste", 12);
    const b = await newOffice("Ni Teste", 13);
    const [c1, c2, c3] = clientIds;
    await service.createPartnerClientLink({ officeId: a.id, clientId: c1, categories: ["cadastro", "licencas"], authorizedBy: "Fulano (sócio), e-mail" }, ADMIN);
    await service.createPartnerClientLink({ officeId: a.id, clientId: c2, categories: ["cadastro"], authorizedBy: "Beltrano" }, ADMIN);
    await service.createPartnerClientLink({ officeId: b.id, clientId: c3, categories: ["cadastro", "licencas"], authorizedBy: "Ciclano" }, ADMIN);
    await expect(service.createPartnerClientLink({ officeId: a.id, clientId: c1, categories: ["cadastro"], authorizedBy: "X" }, ADMIN)).rejects.toThrow("já está na carteira");

    const scopeA = { officeId: a.id, partnerUserId: "pu_x", role: "responsavel" as const, submodules: new Set(["escritorio", "carteira"] as const) };
    expect((await scope.linkedClientIds(scopeA, "cadastro")).sort()).toEqual([c1, c2].sort());
    expect(await scope.linkedClientIds(scopeA, "licencas")).toEqual([c1]);
    expect(await scope.linkedClientIds(scopeA, "fiscal")).toEqual([]);
    // Outro escritório nunca: c3 é do B.
    expect(await scope.clientLinkFor(scopeA, c3, "cadastro")).toBeNull();
    expect((await scope.linkedClientSummaries(scopeA, "licencas")).map((c) => c.id)).toEqual([c1]);

    // Categoria nova exige quem autorizou; tirar categoria vale na hora.
    await expect(service.updatePartnerClientLink({ officeId: a.id, clientId: c2, categories: ["cadastro", "fiscal"] }, ADMIN)).rejects.toThrow("Informe quem autorizou");
    await service.updatePartnerClientLink({ officeId: a.id, clientId: c2, categories: ["fiscal"], authorizedBy: "Beltrano, e-mail" }, ADMIN);
    expect(await scope.clientLinkFor(scopeA, c2, "cadastro")).toBeNull();
    expect(await scope.clientLinkFor(scopeA, c2, "fiscal")).not.toBeNull();

    // Suspenso some do portal; reativado volta; encerrado some e pode ser reaberto.
    await service.updatePartnerClientLink({ officeId: a.id, clientId: c1, status: "suspenso" }, ADMIN);
    expect(await scope.linkedClientIds(scopeA, "cadastro")).toEqual([]);
    await service.updatePartnerClientLink({ officeId: a.id, clientId: c1, status: "ativo" }, ADMIN);
    expect(await scope.linkedClientIds(scopeA, "cadastro")).toEqual([c1]);
    await service.endPartnerClientLink({ officeId: a.id, clientId: c1, reason: "trocou de contador" }, ADMIN);
    expect(await scope.clientLinkFor(scopeA, c1, "cadastro")).toBeNull();
    expect((await getById<PartnerClientLink>(COLLECTIONS.partnerClientLinks, clientLinkId(a.id, c1)))).toMatchObject({ status: "encerrado", endReason: "trocou de contador" });
    await service.createPartnerClientLink({ officeId: a.id, clientId: c1, categories: ["cadastro"], authorizedBy: "Fulano, de novo" }, ADMIN);
    expect(await scope.clientLinkFor(scopeA, c1, "cadastro")).not.toBeNull();

    const timeline = await docdb.sql()<{ type: string }[]>`select data->>'type' as type from interos.timeline_events where data->>'clientId' = ${c1}`;
    expect(timeline.map((t) => t.type)).toEqual(expect.arrayContaining(["partner.client_link_created", "partner.client_link_changed", "partner.client_link_ended"]));
  });
});

describe("ações do portal (sessão do parceiro real)", () => {
  async function activeOffice(name: string, seed: number) {
    const office = await newOffice(name, seed);
    const resp = await invite(office.id, `${name.split(" ")[0]}Resp`, "responsavel");
    const op = await invite(office.id, `${name.split(" ")[0]}Op`, "operador");
    await service.changePartnerOfficeStatus(office.id, "ativo", undefined, ADMIN);
    for (const pu of [resp.partnerUserId, op.partnerUserId]) await offices.activateInvitedMemberships({ id: pu, name: pu }, await offices.loginOfficesOf(pu));
    return { office, resp: resp.partnerUserId, op: op.partnerUserId };
  }
  const signIn = (uid: string, oid: string, issuedMs = Date.now()) => jar.set(token.PARTNER_SESSION_COOKIE, token.encodePartnerSession(uid, oid, "auth", issuedMs, false));

  it("só o responsável convida; o operador recebe acesso negado; escritório trocado em outra aba recusa", async () => {
    const { office, resp, op } = await activeOffice("Omicron Teste", 14);
    signIn(op, office.id);
    const denied = await teamActions.invitePortalMemberAction({ officeId: office.id, name: "Nova", email: `${RUN}.nova@escritorio.test`, role: "consulta" });
    expect(denied).toEqual({ ok: false, error: expect.stringMatching(/acesso negado/i) });
    signIn(resp, office.id);
    const stale = await teamActions.invitePortalMemberAction({ officeId: "outro_escritorio", name: "Nova", email: `${RUN}.nova@escritorio.test`, role: "consulta" });
    expect(stale).toEqual({ ok: false, error: expect.stringContaining("escritório ativo mudou") });
    const ok = await teamActions.invitePortalMemberAction({ officeId: office.id, name: "Nova", email: `${RUN}.nova@escritorio.test`, role: "consulta" });
    expect(ok.ok).toBe(true);
    const created = (await list<PartnerUser>(COLLECTIONS.partnerUsers, { where: [["email", "==", `${RUN}.nova@escritorio.test`]] }))[0];
    people.add(created.id);
    expect(await membership(office.id, created.id)).toMatchObject({ status: "convidado", invitedBy: resp, invitedByKind: "parceiro" });
    // P2 pela ação do portal: o responsável não se rebaixa.
    const self = await teamActions.changePortalMemberRoleAction({ officeId: office.id, partnerUserId: resp, role: "operador" });
    expect(self).toEqual({ ok: false, error: expect.stringContaining("própria função") });
  });

  it("troca de escritório: só para escritório com vínculo; reemite o cookie com a mesma hora e o mesmo 'lembrar'", async () => {
    const a = await activeOffice("Pi Teste", 15);
    const b = await newOffice("Rô Teste", 16);
    await invite(b.id, "PiResp", "operador");
    const bResp = await invite(b.id, "RoResp", "responsavel");
    await service.changePartnerOfficeStatus(b.id, "ativo", undefined, ADMIN);
    people.add(bResp.partnerUserId);
    const issued = Date.now() - 60_000;
    signIn(a.resp, a.office.id, issued);
    const ctx = await sessionActions.getCurrentPartner();
    expect(ctx?.office.id).toBe(a.office.id);
    expect(ctx?.remember).toBe(false);
    const result = await switchActions.switchOfficeAction({ officeId: b.id });
    expect(result).toEqual({ ok: true, data: { officeId: b.id } });
    const payload = token.decodePartnerSession(jar.get(token.PARTNER_SESSION_COOKIE)!);
    expect(payload).toMatchObject({ uid: a.resp, oid: b.id, iatMs: issued, rem: false, via: "auth" });
    // O convite no escritório B foi aceito na troca.
    expect((await membership(b.id, a.resp))?.status).toBe("ativo");
    expect((await getById<PartnerUser>(COLLECTIONS.partnerUsers, a.resp))?.lastOfficeId).toBe(b.id);
    // Escritório sem vínculo da pessoa: recusa.
    const c = await newOffice("Sigma Teste", 17);
    const refused = await switchActions.switchOfficeAction({ officeId: c.id });
    expect(refused).toEqual({ ok: false, error: "Você não tem acesso ativo a esse escritório." });
  });
});
