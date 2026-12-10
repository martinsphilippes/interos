/**
 * Portal do Contador — senha sem e-mail, no banco (npm run test:db):
 * - a Intercert define a senha provisória: grava no login (Supabase Auth), liga a troca obrigatória, encerra as sessões
 *   da pessoa e registra o evento (sem a senha); recusa senha curta e quem não está na equipe;
 * - primeiro acesso: enquanto a provisória está pendente, só criar a senha ou seguir com a provisória passa (ações e APIs
 *   do portal recusam); ao criar, a troca obrigatória sai e este navegador segue com o cookie reemitido; ao seguir com a
 *   provisória (botão ou repetindo-a), nada é gravado, nenhuma sessão cai e o cookie não é reemitido;
 * - Perfil e segurança: troca direta exige a senha atual correta e uma nova diferente; as outras sessões caem.
 * A conferência da senha no Supabase Auth (checkPassword) é simulada contra o próprio auth.users do banco de teste.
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

/** Trocada no beforeAll pela conferência contra o auth.users do banco de teste. */
const passwordCheck = vi.hoisted(() => ({ run: (async () => "indisponivel") as (email: string, password: string) => Promise<string> }));
vi.mock("@/server/auth/supabase-identity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/supabase-identity")>()),
  checkPassword: (email: string, password: string) => passwordCheck.run(email, password),
}));

const { create, getById, list } = await import("@/server/db");
const { closeDocdb, docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const service = await import("@/server/partners/service");
const offices = await import("@/server/partners/offices");
const teamActions = await import("@/server/accountant-portal/team-actions");
const passwordActions = await import("@/server/accountant-portal/password-actions");
const sessionActions = await import("@/server/auth/partner-session");
const token = await import("@/server/auth/partner-session-token");
const { authAdmin } = await import("@/server/auth/auth-admin");
type PartnerOffice = import("@/domain/partners/types").PartnerOffice;
type PartnerUser = import("@/domain/partners/types").PartnerUser;
type DomainEvent = import("@/domain/types").DomainEvent;

const RUN = `pw${Date.now().toString(36)}`;
const ADMIN = { kind: "interno" as const, id: `${RUN}_admin`, name: "Admin Teste" };
const people = new Set<string>();
const officeIds: string[] = [];
let admin: postgres.Sql;

/** CNPJs válidos e distintos por execução (dígitos verificadores calculados). */
function cnpj(seed: number): string {
  const base = `${String((Date.now() + 7) % 1e8).padStart(8, "0")}${String(seed).padStart(4, "0")}`;
  const digit = (d: string, weights: number[]) => {
    const rest = weights.reduce((s, w, i) => s + Number(d[i]) * w, 0) % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const d1 = digit(base, w1);
  const d2 = digit(`${base}${d1}`, [6, ...w1]);
  return `${base}${d1}${d2}`;
}

/** Escritório ativo com um responsável que já entrou (vínculo ativo). */
async function activeOffice(name: string, seed: number): Promise<{ office: PartnerOffice; pu: string; email: string }> {
  const office = await service.createPartnerOffice({ name, document: cnpj(seed) }, ADMIN);
  officeIds.push(office.id);
  const email = `${RUN}.${name.split(" ")[0].toLowerCase()}@escritorio.test`;
  const invited = await service.invitePartnerMember({ officeId: office.id, name, email, role: "responsavel" }, ADMIN);
  people.add(invited.partnerUserId);
  await service.changePartnerOfficeStatus(office.id, "ativo", undefined, ADMIN);
  await offices.activateInvitedMemberships({ id: invited.partnerUserId, name }, await offices.loginOfficesOf(invited.partnerUserId));
  return { office, pu: invited.partnerUserId, email };
}

const signIn = (uid: string, oid: string, issuedMs = Date.now()) => jar.set(token.PARTNER_SESSION_COOKIE, token.encodePartnerSession(uid, oid, "auth", issuedMs, false));
const person = (pu: string) => getById<PartnerUser>(COLLECTIONS.partnerUsers, pu);
const eventsOf = async (officeId: string) => list<DomainEvent>(COLLECTIONS.events, { where: [["entityType", "==", "partner_office"], ["entityId", "==", officeId]] });

/** A senha gravada no login (auth.users) é esta? */
async function passwordIs(pu: string, password: string): Promise<boolean> {
  const rows = await admin<{ ok: boolean }[]>`
    select case when coalesce(encrypted_password, '') = '' then false else encrypted_password = extensions.crypt(${password}, encrypted_password) end as ok
    from auth.users where raw_app_meta_data ->> 'interos_uid' = ${pu}`;
  return rows[0]?.ok === true;
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL || !process.env.DATABASE_ADMIN_URL) throw new Error("Defina DATABASE_URL e DATABASE_ADMIN_URL (veja scripts/db-local.sh)");
  admin = postgres(process.env.DATABASE_ADMIN_URL, { onnotice: () => undefined });
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://interos.test");
  vi.stubEnv("SESSION_COOKIE_SECRET", "segredo-de-sessao-dos-testes-com-mais-de-32-caracteres");
  // O Supabase Auth de verdade confere e-mail e senha; aqui, o mesmo crypt do login gravado no banco de teste.
  passwordCheck.run = async (email, password) => {
    const rows = await admin<{ ok: boolean }[]>`
      select case when coalesce(encrypted_password, '') = '' then false else encrypted_password = extensions.crypt(${password}, encrypted_password) end as ok
      from auth.users where lower(email) = lower(${email})`;
    return rows[0]?.ok === true ? "confere" : "nao-confere";
  };
  await create(COLLECTIONS.users, { name: "Interno Teste", email: `${RUN}.interno@intercert.test`, role: "colaborador", departmentId: "vendas", active: true } as never, `${RUN}_interno`);
});

afterAll(async () => {
  const sql = docdb.sql();
  for (const uid of people) await authAdmin.deleteUser(uid).catch(() => undefined);
  await sql`delete from interos.partner_memberships where data->>'officeId' = any(${officeIds})`;
  await sql`delete from interos.partner_offices where id = any(${officeIds})`;
  await sql`delete from interos.partner_users where id = any(${[...people]})`;
  await sql`delete from interos.events where data->>'entityId' = any(${officeIds})`;
  await sql`delete from interos.communications where data->>'entityId' = any(${officeIds})`;
  await sql`delete from interos.users where id like ${RUN + "%"}`;
  vi.unstubAllEnvs();
  await closeDocdb();
  await admin?.end();
});

beforeEach(() => jar.clear());

describe("senha provisória definida pela Intercert", () => {
  it("grava no login, liga a troca obrigatória, encerra as sessões e registra sem a senha; recusa senha curta e quem não é da equipe", async () => {
    const { office, pu, email } = await activeOffice("Alfa Senha", 41);
    await expect(service.setPartnerMemberPassword(office.id, pu, "curta", ADMIN)).rejects.toThrow("pelo menos 8 caracteres");
    await expect(service.setPartnerMemberPassword(office.id, `${RUN}_ninguem`, "Provisoria9", ADMIN)).rejects.toThrow("não encontrada na equipe");
    expect((await person(pu))?.mustChangePassword).toBeUndefined();

    const before = Date.now();
    expect(await service.setPartnerMemberPassword(office.id, pu, "Provisoria9", ADMIN)).toEqual({ name: "Alfa Senha", email });
    const after = await person(pu);
    expect(after).toMatchObject({ mustChangePassword: true, passwordSetBy: ADMIN.id });
    expect(Date.parse(after!.sessionsRevokedAt!)).toBeGreaterThanOrEqual(before);
    // A marca nasce depois do corte: nenhuma sessão antiga chega a ver a troca obrigatória ligada.
    expect(Date.parse(after!.passwordSetAt!)).toBeGreaterThanOrEqual(Date.parse(after!.sessionsRevokedAt!));
    expect(await passwordIs(pu, "Provisoria9")).toBe(true);
    // Sessão aberta antes da senha provisória caiu.
    signIn(pu, office.id, before - 1_000);
    expect(await sessionActions.getCurrentPartner()).toBeNull();

    const events = await eventsOf(office.id);
    expect(events.find((e) => e.type === "partner.password_set")).toMatchObject({ payload: expect.objectContaining({ partnerUserId: pu }) });
    expect(JSON.stringify(events)).not.toContain("Provisoria9");
  });
});

describe("primeiro acesso com a senha provisória", () => {
  it("só a criação da senha passa; ao criar, segue com o cookie reemitido", async () => {
    const { office, pu } = await activeOffice("Beta Senha", 42);
    await service.setPartnerMemberPassword(office.id, pu, "Provisoria9", ADMIN);
    signIn(pu, office.id);
    expect((await sessionActions.getCurrentPartner())?.user.mustChangePassword).toBe(true);

    // Enquanto não troca: as páginas vão para "Sua senha de acesso" (sem rodar), e as demais ações e as APIs recusam.
    await expect(sessionActions.requirePortalScreen("contador.perfil")).rejects.toThrow("REDIRECT /portal-contador/criar-senha");
    const invite = await teamActions.invitePortalMemberAction({ officeId: office.id, name: "Nova Pessoa", email: `${RUN}.nova@escritorio.test`, role: "consulta" });
    expect(invite).toEqual({ ok: false, error: "Escolha sua senha de acesso para continuar." });
    const api = await sessionActions.requirePortalApiPermission("contador.perfil.senha");
    expect(api).toBeInstanceOf(Response);
    expect((api as Response).status).toBe(403);

    expect(await passwordActions.savePortalPasswordAction({ password: "curta" })).toEqual({ ok: false, error: expect.stringContaining("pelo menos 8 caracteres") });
    expect(await passwordActions.savePortalPasswordAction({ password: "MinhaSenha123" })).toEqual({ ok: true, data: null });

    expect(await passwordIs(pu, "MinhaSenha123")).toBe(true);
    expect(await passwordIs(pu, "Provisoria9")).toBe(false);
    const changed = await person(pu);
    expect(changed?.mustChangePassword).toBe(false);
    expect(changed?.passwordChangedAt).toBeTruthy();
    // Este navegador segue entrando (cookie reemitido depois do corte) e o portal volta a valer.
    const ctx = await sessionActions.getCurrentPartner();
    expect(ctx?.user.id).toBe(pu);
    expect((await sessionActions.requirePortalScreen("contador.perfil")).user.id).toBe(pu);
    expect(await sessionActions.requirePortalApiPermission("contador.perfil.senha")).not.toBeInstanceOf(Response);
    const events = await eventsOf(office.id);
    expect(events.find((e) => e.type === "partner.password_changed")).toMatchObject({ payload: expect.objectContaining({ partnerUserId: pu, firstAccess: true }) });
    expect(JSON.stringify(events)).not.toContain("MinhaSenha123");
  });
});

describe("primeiro acesso: só quem entrou com a senha provisória", () => {
  it("sessão aberta antes da senha provisória não cria senha sem a atual; a provisória continua valendo", async () => {
    const { office, pu } = await activeOffice("Delta Senha", 44);
    const oldSession = Date.now() - 5_000;
    await service.setPartnerMemberPassword(office.id, pu, "Provisoria9", ADMIN);
    const flagged = (await person(pu))!;
    await expect(service.changeOwnPartnerPassword(flagged, office, { password: "Invasora123" }, { issuedAtMs: oldSession })).rejects.toThrow(
      "Entre de novo com a senha provisória para criar a sua.",
    );
    await expect(service.keepProvisionalPartnerPassword(flagged, office, { issuedAtMs: oldSession })).rejects.toThrow("Entre de novo com a senha provisória para continuar.");
    expect(await passwordIs(pu, "Provisoria9")).toBe(true);
    expect((await person(pu))?.mustChangePassword).toBe(true);
    expect((await eventsOf(office.id)).some((e) => e.type === "partner.password_kept")).toBe(false);
  });

  it("senha definida pelo link de e-mail (Ativar minha conta / Esqueci minha senha) desliga a troca obrigatória", async () => {
    const { office, pu } = await activeOffice("Épsilon Senha", 45);
    await service.setPartnerMemberPassword(office.id, pu, "Provisoria9", ADMIN);
    await service.clearPasswordChangeAfterEmailLink((await person(pu))!);
    const after = await person(pu);
    expect(after?.mustChangePassword).toBe(false);
    expect(after?.passwordChangedAt).toBeTruthy();
  });
});

describe("primeiro acesso: seguir com a senha provisória", () => {
  it("\"Continuar com a senha atual\" desliga a troca obrigatória sem mexer na senha nem nas sessões; repetir não faz nada", async () => {
    const { office, pu } = await activeOffice("Zeta Senha", 46);
    await service.setPartnerMemberPassword(office.id, pu, "Provisoria9", ADMIN);
    signIn(pu, office.id);
    const otherDevice = token.encodePartnerSession(pu, office.id, "auth", Date.now(), false);

    expect(await passwordActions.keepPortalPasswordAction()).toEqual({ ok: true, data: null });
    expect(await passwordIs(pu, "Provisoria9")).toBe(true);
    const after = await person(pu);
    expect(after?.mustChangePassword).toBe(false);
    expect(after?.passwordChangedAt).toBeUndefined();
    // O portal volta a valer nesta sessão e nas outras abertas com a provisória (nada foi cortado).
    expect((await sessionActions.requirePortalScreen("contador.perfil")).user.id).toBe(pu);
    jar.set(token.PARTNER_SESSION_COOKIE, otherDevice);
    expect((await sessionActions.getCurrentPartner())?.user.id).toBe(pu);

    expect(await passwordActions.keepPortalPasswordAction()).toEqual({ ok: true, data: null });
    const kept = (await eventsOf(office.id)).filter((e) => e.type === "partner.password_kept");
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ payload: { partnerUserId: pu } });
    expect(JSON.stringify(kept)).not.toContain("Provisoria9");

    // Outra aba ainda em "Sua senha de acesso": salvar sem a senha atual explica o que fazer (e não troca nada).
    expect(await passwordActions.savePortalPasswordAction({ password: "NovaSenha789" })).toEqual({ ok: false, error: expect.stringContaining("Sua senha já está definida.") });
    expect(await passwordIs(pu, "Provisoria9")).toBe(true);
    // Depois, a troca em Perfil e segurança usa a provisória como senha atual.
    expect(await passwordActions.savePortalPasswordAction({ password: "NovaSenha789", currentPassword: "Provisoria9" })).toEqual({ ok: true, data: null });
    expect(await passwordIs(pu, "NovaSenha789")).toBe(true);
  });

  it("se a Intercert definiu outra provisória no meio do pedido, não desliga a troca obrigatória da nova", async () => {
    const { office, pu } = await activeOffice("Teta Senha", 48);
    await service.setPartnerMemberPassword(office.id, pu, "Provisoria9", ADMIN);
    const stale = (await person(pu))!;
    const issuedAtMs = Date.now();
    await service.setPartnerMemberPassword(office.id, pu, "OutraProvisoria8", ADMIN);
    await expect(service.keepProvisionalPartnerPassword(stale, office, { issuedAtMs })).rejects.toThrow("Entre de novo com a senha provisória para continuar.");
    expect((await person(pu))?.mustChangePassword).toBe(true);
    expect((await eventsOf(office.id)).some((e) => e.type === "partner.password_kept")).toBe(false);
  });

  it("repetir a provisória enquanto a Intercert define outra: recusa, o cookie não volta a valer e a troca obrigatória da nova fica", async () => {
    const { office, pu } = await activeOffice("Iota Senha", 49);
    await service.setPartnerMemberPassword(office.id, pu, "Provisoria9", ADMIN);
    signIn(pu, office.id);
    const cookie = jar.get(token.PARTNER_SESSION_COOKIE);
    const check = passwordCheck.run;
    // A Intercert redefine a provisória no meio do pedido: depois da conferência ("confere") e antes de seguir com ela.
    passwordCheck.run = async (email, password) => {
      const result = await check(email, password);
      await service.setPartnerMemberPassword(office.id, pu, "OutraProvisoria8", ADMIN);
      return result;
    };
    try {
      expect(await passwordActions.savePortalPasswordAction({ password: "Provisoria9" })).toEqual({ ok: false, error: "Entre de novo com a senha provisória para continuar." });
    } finally {
      passwordCheck.run = check;
    }
    expect(jar.get(token.PARTNER_SESSION_COOKIE)).toBe(cookie);
    expect(await sessionActions.getCurrentPartner()).toBeNull();
    expect((await person(pu))?.mustChangePassword).toBe(true);
    expect(await passwordIs(pu, "OutraProvisoria8")).toBe(true);
    expect((await eventsOf(office.id)).some((e) => e.type === "partner.password_kept")).toBe(false);
  });

  it("digitar a própria senha provisória em \"Sua senha de acesso\" também segue com ela, sem gravar senha", async () => {
    const { office, pu } = await activeOffice("Eta Senha", 47);
    await service.setPartnerMemberPassword(office.id, pu, "Provisoria9", ADMIN);
    signIn(pu, office.id);
    const cookie = jar.get(token.PARTNER_SESSION_COOKIE);
    expect(await passwordActions.savePortalPasswordAction({ password: "Provisoria9" })).toEqual({ ok: true, data: null });
    // Nada foi encerrado: segue o mesmo cookie (reemitir faria valer uma sessão cortada no meio do pedido).
    expect(jar.get(token.PARTNER_SESSION_COOKIE)).toBe(cookie);
    expect(await passwordIs(pu, "Provisoria9")).toBe(true);
    expect((await person(pu))?.mustChangePassword).toBe(false);
    expect((await sessionActions.getCurrentPartner())?.user.id).toBe(pu);
    const events = await eventsOf(office.id);
    expect(events.some((e) => e.type === "partner.password_kept")).toBe(true);
    expect(events.some((e) => e.type === "partner.password_changed")).toBe(false);
  });
});

describe("troca de senha em Perfil e segurança", () => {
  it("exige a senha atual correta e uma nova diferente; troca, mantém este navegador e derruba as outras sessões", async () => {
    const { office, pu } = await activeOffice("Gama Senha", 43);
    await service.setPartnerMemberPassword(office.id, pu, "Provisoria9", ADMIN);
    signIn(pu, office.id);
    expect((await passwordActions.savePortalPasswordAction({ password: "MinhaSenha123" })).ok).toBe(true);

    const otherDevice = token.encodePartnerSession(pu, office.id, "auth", Date.now() - 1_000, false);
    expect(await passwordActions.savePortalPasswordAction({ password: "OutraSenha456" })).toEqual({ ok: false, error: expect.stringContaining("Sua senha já está definida.") });
    expect(await passwordActions.savePortalPasswordAction({ password: "OutraSenha456", currentPassword: "errada-123" })).toEqual({ ok: false, error: "Senha atual incorreta." });
    expect(await passwordActions.savePortalPasswordAction({ password: "MinhaSenha123", currentPassword: "MinhaSenha123" })).toEqual({ ok: false, error: "A nova senha precisa ser diferente da atual." });
    expect(await passwordActions.savePortalPasswordAction({ password: "OutraSenha456", currentPassword: "MinhaSenha123" })).toEqual({ ok: true, data: null });

    expect(await passwordIs(pu, "OutraSenha456")).toBe(true);
    expect((await sessionActions.getCurrentPartner())?.user.id).toBe(pu);
    jar.set(token.PARTNER_SESSION_COOKIE, otherDevice);
    expect(await sessionActions.getCurrentPartner()).toBeNull();
  });
});
