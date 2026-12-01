/**
 * Portal do Contador — avisos no banco (npm run test:db; docs/portal-contador/03-especificacao.md, seção 7.5; D-A5):
 * - cada pessoa com vínculo ativo que pode ver o assunto recebe o aviso; convidado, consulta (em comissão), escritório
 *   suspenso e submódulo desligado não;
 * - um aviso por evento e pessoa e um e-mail por evento (repetir não duplica);
 * - a pessoa lê e marca como lidos só os próprios avisos do escritório ativo;
 * - gatilhos: pedido decidido, comissão do escritório (a de vendedor não avisa) e licenças a vencer (varredura).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const { create, getById, list } = await import("@/server/db");
const { closeDocdb, docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { clientLinkId, membershipId } = await import("@/domain/partners/types");
const { noticeOffice } = await import("@/server/partners/notices");
const { noticeCommission, noticeLicensesDue, noticeRequestDecision } = await import("@/server/partners/notice-triggers");
const { markMyNoticesRead, myNotices } = await import("@/server/accountant-portal/scope");
const { getMyNotices } = await import("@/server/accountant-portal/notices");
type PartnerNotice = import("@/domain/partners/types").PartnerNotice;
type Communication = import("@/domain/types").Communication;

const RUN = `pnt${Date.now().toString(36)}`;
const A = `${RUN}_off_a`;
const B = `${RUN}_off_b`;
const SUSP = `${RUN}_off_s`;
const ANA = `pu_${RUN}_ana`;
const BRUNO = `pu_${RUN}_bruno`;
const CARLA = `pu_${RUN}_carla`;
const DAVI = `pu_${RUN}_davi`;
const now = new Date().toISOString();

async function office(id: string, status: string, submodules: string[], email?: string) {
  await create(COLLECTIONS.partnerOffices, { name: `Escritório ${id}`, document: "11222333000181", kind: "contabil", status, submodules, email } as never, id);
}
async function member(officeId: string, pu: string, role: string, status = "ativo") {
  await create(COLLECTIONS.partnerMemberships, { officeId, partnerUserId: pu, role, status, invitedAt: now, invitedBy: "user_admin", invitedByKind: "interno" } as never, membershipId(officeId, pu));
}
const scope = (officeId: string, pu: string, role: "responsavel" | "operador" | "consulta" = "responsavel") => ({ officeId, partnerUserId: pu, role, submodules: new Set(["escritorio"] as const) });
const noticesOf = async (officeId: string) => (await list<PartnerNotice>(COLLECTIONS.partnerNotices, { where: [["officeId", "==", officeId]] })).filter((n) => n.officeId === officeId);
const mail = (eventKey: string) => getById<Communication>(COLLECTIONS.communications, `pnt_email_${eventKey.replace(/[^A-Za-z0-9_-]/g, "_")}`);

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  await office(A, "ativo", ["escritorio", "carteira", "licencas", "comissoes"], "contato@escritorio-a.test");
  await office(B, "ativo", ["escritorio", "carteira"]);
  await office(SUSP, "suspenso", ["escritorio", "carteira", "licencas", "comissoes"], "contato@suspenso.test");
  await member(A, ANA, "responsavel");
  await member(A, BRUNO, "operador");
  await member(A, CARLA, "consulta");
  await member(A, DAVI, "operador", "convidado");
  await member(B, BRUNO, "responsavel");
  await member(SUSP, ANA, "responsavel");
});

afterAll(async () => {
  const sql = docdb.sql();
  const like = RUN + "%";
  await sql`delete from interos.partner_notices where data->>'officeId' like ${like}`;
  await sql`delete from interos.communications where id like ${"pnt_email_%" + RUN + "%"}`;
  await sql`delete from interos.partner_memberships where id like ${like}`;
  await sql`delete from interos.partner_offices where id like ${like}`;
  await sql`delete from interos.partner_requests where id like ${like}`;
  await sql`delete from interos.partner_client_links where id like ${like}`;
  await sql`delete from interos.commissions where id like ${like}`;
  await sql`delete from interos.client_products where id like ${like}`;
  await sql`delete from interos.contracts where id like ${like}`;
  await sql`delete from interos.clients where id like ${like}`;
  await closeDocdb();
});

describe("quem recebe", () => {
  it("comissão: responsável e operador ativos (não consulta, não convidado); e-mail ao escritório uma vez", async () => {
    const input = { officeId: A, kind: "comissao_liberada" as const, title: "Comissão liberada: R$ 10,00", href: "/portal-contador/comissoes", eventKey: `${RUN}_com1`, email: { subject: "Comissão liberada", text: "Teste" } };
    const first = await noticeOffice(input);
    expect(first.recipients.sort()).toEqual([ANA, BRUNO].sort());
    expect(first).toMatchObject({ created: 2, emailed: true });
    expect((await mail(`${RUN}_com1`))?.address).toBe("contato@escritorio-a.test");
    const again = await noticeOffice(input);
    expect(again).toMatchObject({ created: 0, emailed: false });
    expect((await noticesOf(A)).filter((n) => n.eventKey === `${RUN}_com1`)).toHaveLength(2);
  });

  it("licença: as três funções ativas recebem", async () => {
    const r = await noticeOffice({ officeId: A, kind: "licenca_a_vencer", title: "Licença a vencer", href: "/portal-contador/licencas", eventKey: `${RUN}_lic1`, email: null });
    expect(r.recipients.sort()).toEqual([ANA, BRUNO, CARLA].sort());
  });

  it("escritório suspenso e submódulo desligado: ninguém recebe, nem e-mail", async () => {
    expect(await noticeOffice({ officeId: SUSP, kind: "pedido_aprovado", title: "x", href: "/portal-contador/clientes", eventKey: `${RUN}_susp`, email: { subject: "x", text: "x" } })).toMatchObject({ created: 0, emailed: false });
    expect(await noticeOffice({ officeId: B, kind: "comissao_paga", title: "x", href: "/portal-contador/comissoes", eventKey: `${RUN}_semcom`, email: { subject: "x", text: "x" } })).toMatchObject({ created: 0, recipients: [] });
  });
});

describe("leitura no portal", () => {
  it("cada pessoa vê só os próprios avisos do escritório ativo e marca só os dela", async () => {
    const mine = await myNotices(scope(A, ANA));
    expect(mine.length).toBeGreaterThanOrEqual(2);
    expect(mine.every((n) => n.partnerUserId === ANA && n.officeId === A)).toBe(true);
    // Bruno no escritório B não vê os avisos dele do escritório A.
    expect(await myNotices(scope(B, BRUNO))).toEqual([]);
    const brunoInA = await myNotices(scope(A, BRUNO, "operador"));
    // Marcar ids de outra pessoa não faz nada.
    expect(await markMyNoticesRead(scope(A, ANA), brunoInA.map((n) => n.id))).toBe(0);
    const before = await getMyNotices(scope(A, ANA));
    expect(before.unread).toBe(mine.length);
    expect(await markMyNoticesRead(scope(A, ANA), "todos")).toBe(mine.length);
    expect((await getMyNotices(scope(A, ANA))).unread).toBe(0);
    expect((await getMyNotices(scope(A, BRUNO, "operador"))).unread).toBe(brunoInA.length);
  });
});

describe("gatilhos", () => {
  it("pedido recusado: aviso com o motivo para quem vê Clientes", async () => {
    await create(COLLECTIONS.partnerRequests, { officeId: A, kind: "cadastro", status: "recusada", requestedBy: ANA, requestedByName: "Ana", registration: { tradeName: "Padaria Pão Bom", document: "11222333000181", contactName: "Zé" }, decisionNote: "Cliente já atendido pela Intercert", createdAt: now } as never, `${RUN}_req1`);
    const r = await noticeRequestDecision(`${RUN}_req1`, false);
    expect(r?.recipients.sort()).toEqual([ANA, BRUNO, CARLA].sort());
    const n = (await noticesOf(A)).find((x) => x.eventKey === `pedido_${RUN}_req1_recusado` && x.partnerUserId === CARLA);
    expect(n).toMatchObject({ kind: "pedido_recusado", title: "Cadastro de Padaria Pão Bom recusado pela Intercert", body: "Motivo: Cliente já atendido pela Intercert" });
    // O pedido não foi aprovado: o aviso de aprovado não sai.
    expect(await noticeRequestDecision(`${RUN}_req1`, true)).toBeNull();
    // Correção aprovada: concordância no feminino.
    await create(COLLECTIONS.partnerRequests, { officeId: A, kind: "correcao", status: "aprovada", requestedBy: ANA, requestedByName: "Ana", clientId: `${RUN}_x`, clientName: "Mercado Bom Preço", correction: { phone: "8899" }, createdAt: now } as never, `${RUN}_req2`);
    await noticeRequestDecision(`${RUN}_req2`, true);
    const c = (await noticesOf(A)).find((x) => x.eventKey === `pedido_${RUN}_req2_aprovado`);
    expect(c?.title).toBe("Correção do cadastro de Mercado Bom Preço aprovada pela Intercert");
  });

  it("comissão do escritório avisa (sem base nem regra no texto); a de vendedor não", async () => {
    await create(COLLECTIONS.clients, { tradeName: `Cliente ${RUN}`, status: "ativo", document: "11222333000181" } as never, `${RUN}_cli`);
    await create(COLLECTIONS.commissions, { userId: "", officeId: A, clientId: `${RUN}_cli`, productName: "Gestão", revenueType: "recorrencia", slot: "m2", competence: "2026-11", amount: 35, baseAmount: 350.5, status: "paga", ruleSnapshot: { id: "regra_x", name: "Regra secreta" } } as never, `${RUN}_c1`);
    await create(COLLECTIONS.commissions, { userId: "user_vendedor", clientId: `${RUN}_cli`, productName: "Gestão", revenueType: "recorrencia", competence: "2026-11", amount: 99, baseAmount: 990, status: "paga" } as never, `${RUN}_c2`);
    const r = await noticeCommission(`${RUN}_c1`, "comissao_paga");
    expect(r?.recipients.sort()).toEqual([ANA, BRUNO].sort());
    const n = (await noticesOf(A)).find((x) => x.eventKey === `com_${RUN}_c1_comissao_paga`);
    expect(n?.title).toMatch(/^Comissão paga: R\$\s35,00$/);
    expect(`${n?.title} ${n?.body}`).not.toMatch(/350|Regra secreta|regra_x/);
    expect(n?.href).toBe("/portal-contador/comissoes?situacao=paga");
    expect(await noticeCommission(`${RUN}_c2`, "comissao_paga")).toBeNull();
  });

  it("varredura: licença que entrou em 'a vencer' vira aviso uma vez e o escritório recebe um resumo por dia", async () => {
    const at = new Date();
    const end = new Date(at.getTime() + 10 * 86_400_000).toISOString();
    await create(COLLECTIONS.clients, { tradeName: `Mercado ${RUN}`, status: "ativo", document: "11222333000181" } as never, `${RUN}_cli_lic`);
    await create(COLLECTIONS.partnerClientLinks, { officeId: A, clientId: `${RUN}_cli_lic`, status: "ativo", origin: "cadastro_intercert", grants: [{ category: "licencas", authorizedBy: "Teste", authorizedByKind: "intercert", authorizedAt: now }], startedAt: now } as never, clientLinkId(A, `${RUN}_cli_lic`));
    await create(COLLECTIONS.contracts, { clientId: `${RUN}_cli_lic`, number: `CT-${RUN}`, status: "liberado", endDate: end, autoRenew: false } as never, `${RUN}_ct`);
    await create(COLLECTIONS.clientProducts, { clientId: `${RUN}_cli_lic`, productId: "p_gestao", productName: "Gestão", quantity: 1, setupValue: 0, monthlyValue: 100, hardwareValue: 0, status: "ativo", contractId: `${RUN}_ct` } as never, `${RUN}_cp`);
    const first = await noticeLicensesDue(at, { officeIds: [A, B, SUSP] });
    const mine = (await noticesOf(A)).filter((n) => n.kind === "licenca_a_vencer" && n.title.includes(`Mercado ${RUN}`));
    expect(mine.map((n) => n.partnerUserId).sort()).toEqual([ANA, BRUNO, CARLA].sort());
    expect(mine[0].body).toMatch(/vence em 10 dias/);
    expect(first.notices).toBeGreaterThanOrEqual(3);
    const again = await noticeLicensesDue(at, { officeIds: [A, B, SUSP] });
    expect((await noticesOf(A)).filter((n) => n.kind === "licenca_a_vencer" && n.title.includes(`Mercado ${RUN}`))).toHaveLength(3);
    expect(again.notices).toBe(0);
  });
});
