/**
 * Portal do Contador — avisos de certificado no banco (npm run test:db; docs/portal-contador/03-especificacao.md,
 * seção 7.8):
 * - emitido e cancelado avisam quem acompanha o pedido: o escritório que vendeu e os que têm o cliente na carteira com a
 *   categoria certificados (sem a categoria, não); um aviso por pessoa e um e-mail por escritório, sem duplicar;
 * - o cancelamento não leva o motivo interno;
 * - a varredura lembra nos marcos de 30, 15 e 7 dias (uma vez por marco), pula o que já foi renovado e manda um e-mail de
 *   resumo por escritório e dia.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const { create, getById, list } = await import("@/server/db");
const { closeDocdb, docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { clientLinkId, membershipId } = await import("@/domain/partners/types");
const { addDaysKey } = await import("@/domain/certificates");
const { dateKey } = await import("@/lib/format");
const { noticeCertificateOrder, noticeCertificatesDue } = await import("@/server/partners/notice-triggers");
type PartnerNotice = import("@/domain/partners/types").PartnerNotice;
type Communication = import("@/domain/types").Communication;

const RUN = `pcn${Date.now().toString(36)}`;
const SOLD = `${RUN}_off_sold`;
const CART = `${RUN}_off_cart`;
const NOCAT = `${RUN}_off_nocat`;
const ANA = `pu_${RUN}_ana`;
const BIA = `pu_${RUN}_bia`;
const CAIO = `pu_${RUN}_caio`;
const CLIENT = `${RUN}_cli`;
const now = new Date();
const today = dateKey(now);
const SUBS = ["escritorio", "carteira", "certificados"];

async function office(id: string, email?: string) {
  await create(COLLECTIONS.partnerOffices, { name: `Escritório ${id}`, document: "11222333000181", kind: "contabil", status: "ativo", submodules: SUBS, email } as never, id);
}
async function member(officeId: string, pu: string, role: string) {
  await create(COLLECTIONS.partnerMemberships, { officeId, partnerUserId: pu, role, status: "ativo", invitedAt: now.toISOString(), invitedBy: "user_admin", invitedByKind: "interno" } as never, membershipId(officeId, pu));
}
async function link(officeId: string, categories: string[]) {
  await create(
    COLLECTIONS.partnerClientLinks,
    { officeId, clientId: CLIENT, status: "ativo", origin: "cadastro_intercert", grants: categories.map((category) => ({ category, authorizedBy: "Teste", authorizedByKind: "intercert", authorizedAt: now.toISOString() })), startedAt: now.toISOString() } as never,
    clientLinkId(officeId, CLIENT),
  );
}
async function order(id: string, over: Record<string, unknown>) {
  await create(
    COLLECTIONS.certificateOrders,
    {
      code: `CERT-${id.toUpperCase()}`,
      clientId: CLIENT,
      holder: { document: "52998224725", name: `Titular ${id}`, email: "titular@exemplo.test" },
      holderDocument: "52998224725",
      productId: "prod_x",
      productName: "Certificado A1",
      media: "arquivo",
      validityMonths: 12,
      listPrice: 200,
      discountPct: 0,
      price: 200,
      channel: "portal",
      officeId: SOLD,
      contractId: `${RUN}_ct_${id}`,
      status: "emitido",
      acceptance: { at: now.toISOString(), byId: ANA, byName: "Ana", channel: "portal" },
      history: [],
      ...over,
    } as never,
    `${RUN}_${id}`,
  );
}
const noticesOf = async (officeId: string) => (await list<PartnerNotice>(COLLECTIONS.partnerNotices, { where: [["officeId", "==", officeId]] })).filter((n) => n.officeId === officeId);
const mail = (eventKey: string) => getById<Communication>(COLLECTIONS.communications, `pnt_email_${eventKey.replace(/[^A-Za-z0-9_-]/g, "_")}`);

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  await office(SOLD, "contato@vendeu.test");
  await office(CART, "contato@carteira.test");
  await office(NOCAT);
  await member(SOLD, ANA, "responsavel");
  await member(CART, BIA, "consulta");
  await member(NOCAT, CAIO, "responsavel");
  await create(COLLECTIONS.clients, { tradeName: `Cliente ${RUN}`, status: "ativo", document: "11444777000161" } as never, CLIENT);
  await link(CART, ["cadastro", "certificados"]);
  await link(NOCAT, ["cadastro", "licencas"]);
  await order("emitido", { validUntil: addDaysKey(today, 200), protocol: "PRT-1", emittedAt: today });
  await order("andamento", { status: "pago" });
  await order("cancelado", { status: "cancelado", cancelReason: "Motivo interno sigiloso do Financeiro", cancelledAt: now.toISOString() });
  await order("v20", { validUntil: addDaysKey(today, 20), officeId: undefined, channel: "interno" });
  await order("v10", { validUntil: addDaysKey(today, 10) });
  await order("v3", { validUntil: addDaysKey(today, 3) });
  await order("v40", { validUntil: addDaysKey(today, 40) });
  await order("renovado", { validUntil: addDaysKey(today, 5) });
  await order("renovacao", { status: "aguardando_pagamento", renewalOf: `${RUN}_renovado` });
});

afterAll(async () => {
  const sql = docdb.sql();
  const like = RUN + "%";
  await sql`delete from interos.partner_notices where data->>'officeId' like ${like}`;
  await sql`delete from interos.communications where id like ${"pnt_email_%" + RUN + "%"}`;
  await sql`delete from interos.partner_memberships where id like ${like}`;
  await sql`delete from interos.partner_client_links where id like ${like}`;
  await sql`delete from interos.partner_offices where id like ${like}`;
  await sql`delete from interos.certificate_orders where id like ${like}`;
  await sql`delete from interos.clients where id like ${like}`;
  await closeDocdb();
});

describe("emitido e cancelado", () => {
  it("emitido avisa o escritório que vendeu e o da carteira com a categoria (não o sem a categoria); sem duplicar", async () => {
    const results = await noticeCertificateOrder(`${RUN}_emitido`, "certificado_emitido");
    expect(results.flatMap((r) => r.recipients).sort()).toEqual([ANA, BIA].sort());
    expect((await noticesOf(SOLD)).map((n) => [n.partnerUserId, n.kind, n.title])).toEqual([[ANA, "certificado_emitido", `Certificado emitido: Titular emitido`]]);
    expect((await noticesOf(CART)).map((n) => n.partnerUserId)).toEqual([BIA]);
    expect(await noticesOf(NOCAT)).toEqual([]);
    expect((await noticesOf(SOLD))[0].body).toContain("protocolo PRT-1");
    expect(await mail(`cert_${RUN}_emitido_certificado_emitido_${SOLD}`)).toMatchObject({ address: "contato@vendeu.test" });
    expect(await mail(`cert_${RUN}_emitido_certificado_emitido_${CART}`)).toMatchObject({ address: "contato@carteira.test" });

    const again = await noticeCertificateOrder(`${RUN}_emitido`, "certificado_emitido");
    expect(again.reduce((n, r) => n + r.created, 0)).toBe(0);
    expect(again.some((r) => r.emailed)).toBe(false);
  });

  it("pedido que não está na situação do aviso não avisa; o cancelamento não leva o motivo interno", async () => {
    expect(await noticeCertificateOrder(`${RUN}_andamento`, "certificado_emitido")).toEqual([]);
    expect(await noticeCertificateOrder(`${RUN}_emitido`, "certificado_cancelado")).toEqual([]);
    await noticeCertificateOrder(`${RUN}_cancelado`, "certificado_cancelado");
    const cancelled = (await noticesOf(SOLD)).filter((n) => n.kind === "certificado_cancelado");
    expect(cancelled).toHaveLength(1);
    expect(JSON.stringify(cancelled)).not.toContain("sigiloso");
  });
});

describe("varredura de certificados a vencer", () => {
  const due = async (officeId: string) => (await noticesOf(officeId)).filter((n) => n.kind === "certificado_a_vencer");

  it("marcos de 30, 15 e 7 dias, uma vez cada; o renovado e o de 40 dias ficam de fora; um e-mail de resumo por escritório", async () => {
    const first = await noticeCertificatesDue(now, { officeIds: [SOLD, CART, NOCAT] });
    // SOLD não tem o cliente na carteira: vê só os que vendeu (v10, v3 e o renovado, que fica de fora).
    expect((await due(SOLD)).map((n) => n.eventKey).sort()).toEqual([`cert_vence_${SOLD}_${RUN}_v10_15`, `cert_vence_${SOLD}_${RUN}_v3_7`].sort());
    // CART vê todos os do cliente (carteira com certificados): v20 (30), v10 (15), v3 (7); renovado e v40 não.
    expect((await due(CART)).map((n) => n.eventKey).sort()).toEqual([`cert_vence_${CART}_${RUN}_v10_15`, `cert_vence_${CART}_${RUN}_v20_30`, `cert_vence_${CART}_${RUN}_v3_7`].sort());
    expect(await due(NOCAT)).toEqual([]);
    expect(first).toMatchObject({ offices: 2, notices: 5, emails: 2 });
    expect(await mail(`cert_resumo_${CART}_${today}`)).toMatchObject({ address: "contato@carteira.test" });

    const again = await noticeCertificatesDue(now, { officeIds: [SOLD, CART, NOCAT] });
    expect(again).toMatchObject({ notices: 0, emails: 0 });
  });

  it("dias depois, o certificado que cruzou o marco seguinte avisa de novo (uma vez)", async () => {
    const later = new Date(now.getTime() + 6 * 86_400_000); // v20 → 14 dias (marco 15); v10 → 4 dias (marco 7)
    const r = await noticeCertificatesDue(later, { officeIds: [CART] });
    expect(r.notices).toBe(2);
    expect((await due(CART)).map((n) => n.eventKey)).toEqual(expect.arrayContaining([`cert_vence_${CART}_${RUN}_v20_15`, `cert_vence_${CART}_${RUN}_v10_7`]));
  });
});
