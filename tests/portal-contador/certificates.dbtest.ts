/**
 * Portal do Contador — venda e consulta de certificados no banco (npm run test:db; docs/portal-contador/03-especificacao.md,
 * seção 7.7):
 * - cliente novo nasce na venda e entra na carteira do escritório (origem "venda pelo portal", cadastro e certificados);
 * - o contrato leva o escritório (sem vendedor interno) e a comissão é do escritório, pela regra dele;
 * - cliente da carteira sem a categoria certificados, fora da carteira ou pelo documento: recusa neutra;
 * - o escritório vê os pedidos que vendeu e os dos clientes da carteira (preço só nos dele); outro escritório, nada.
 *
 * Isolamento: escritórios, clientes, produtos, vínculos e a regra com prefixo próprio (regra só do escritório do teste);
 * o que a venda cria é apagado pelo cliente e pelo contrato.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const { create, getById, list } = await import("@/server/db");
const { closeDocdb, docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { clientLinkId } = await import("@/domain/partners/types");
const { todayKey } = await import("@/server/finance/billing");
const { registerPayment } = await import("@/server/finance/service");
const { PORTAL_SALE_REFUSAL, emitCertificate, sellCertificate, sellCertificateFromPortal } = await import("@/server/certificates/service");
const { getCertificateSaleOptions, getOfficeCertificates } = await import("@/server/accountant-portal/certificates");
type Client = import("@/domain/types").Client;
type Contract = import("@/domain/types").Contract;
type Commission = import("@/domain/types").Commission;
type CertificateOrder = import("@/domain/certificates").CertificateOrder;
type PartnerClientLink = import("@/domain/partners/types").PartnerClientLink;
type PortalSubmoduleKey = import("@/domain/partners/submodules").PortalSubmoduleKey;

const RUN = `pce${Date.now().toString(36)}`;
const OFFICE_A = `${RUN}_off_a`;
const OFFICE_B = `${RUN}_off_b`;
const OFFICE_S = `${RUN}_off_s`;
const PRODUCT = `${RUN}_a1`;
const NO_PORTAL = `${RUN}_a3`;
const CA = `${RUN}_ca`;
const CL = `${RUN}_cl`;
const CX = `${RUN}_cx`;
const RULE = `${RUN}_rule`;
const ANA = { id: `pu_${RUN}_ana`, name: "Ana Teste" };
const SELLER = { id: `${RUN}_vend`, name: "Vendedor Interno" };
const FIN = { id: `${RUN}_fin`, name: "Financeiro Teste" };

// Documentos válidos gerados na hora (os mesmos dígitos verificadores de src/domain/documents.ts).
const SEED = String(Date.now());
function cnpj(base12: string): string {
  const d = base12.split("").map(Number);
  const digit = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < len; i++) sum += d[i] * weights[i];
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  d.push(digit(12));
  d.push(digit(13));
  return d.join("");
}
const DOC_CA = cnpj(`${SEED.slice(-8)}0001`);
const DOC_CL = cnpj(`${SEED.slice(-8)}0002`);
const DOC_CX = cnpj(`${SEED.slice(-8)}0003`);
const DOC_NEW = cnpj(`${SEED.slice(-8)}0004`);
const masked = (d: string) => `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;

const due = (() => {
  const d = new Date(`${todayKey()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 3);
  return d.toISOString().slice(0, 10);
})();
const clientIds = new Set<string>([CA, CL, CX]);
const contractIds = new Set<string>();

const office = (id: string, status = "ativo") => ({ id, name: id === OFFICE_A ? `Escritório A ${RUN}` : `Escritório ${id}`, status }) as never;
const scopeOf = (officeId: string) => ({ officeId, partnerUserId: ANA.id, role: "responsavel" as const, submodules: new Set<PortalSubmoduleKey>(["escritorio", "carteira", "certificados"]) });
const holder = (document: string, name = "Titular Teste") => ({ document, name, email: `${RUN}@titular-teste.com.br` });
const track = (o: CertificateOrder) => {
  clientIds.add(o.clientId);
  contractIds.add(o.contractId);
  return o;
};
const portalSale = async (over: Partial<Parameters<typeof sellCertificateFromPortal>[0]>, doc: string, officeId = OFFICE_A, status = "ativo") =>
  track(await sellCertificateFromPortal({ holder: holder(doc), productId: PRODUCT, discountPct: 0, dueDate: due, paymentMethod: "pix", ...over }, { office: office(officeId, status), actor: ANA }));

async function link(officeId: string, clientId: string, categories: string[]) {
  await create(
    COLLECTIONS.partnerClientLinks,
    {
      officeId,
      clientId,
      status: "ativo",
      origin: "cadastro_intercert",
      grants: categories.map((category) => ({ category, authorizedBy: "Teste", authorizedByKind: "intercert", authorizedAt: "2026-11-01T12:00:00.000Z" })),
      startedAt: "2026-11-01T12:00:00.000Z",
    } as never,
    clientLinkId(officeId, clientId),
  );
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  for (const [id, status] of [
    [OFFICE_A, "ativo"],
    [OFFICE_B, "ativo"],
    [OFFICE_S, "suspenso"],
  ] as const) {
    await create(COLLECTIONS.partnerOffices, { name: id === OFFICE_A ? `Escritório A ${RUN}` : `Escritório ${id}`, legalName: `${id} Ltda`, document: "11222333000181", kind: "contabil", status, submodules: ["escritorio", "carteira", "certificados"] } as never, id);
  }
  const product = { category: "certificado", setupPrice: 200, monthlyPrice: 0, hardwarePrice: 0, billingType: "unico", commission: { setupPct: 0, recurringPct: 0, hardwarePct: 0, recurringReleaseInstallment: 1 }, active: true, order: 99, certificate: { validityMonths: 12, media: "arquivo", holder: "ambos" } };
  await create(COLLECTIONS.products, { ...product, name: `A1 ${RUN}`, partnerSale: { enabled: true, maxDiscountPct: 10 } } as never, PRODUCT);
  await create(COLLECTIONS.products, { ...product, name: `A3 ${RUN}`, partnerSale: { enabled: false, maxDiscountPct: 0 } } as never, NO_PORTAL);
  await create(COLLECTIONS.clients, { tradeName: `Carteira com certificados ${RUN}`, status: "ativo", document: DOC_CA, mrr: 0, tags: [] } as never, CA);
  await create(COLLECTIONS.clients, { tradeName: `Carteira só cadastro ${RUN}`, status: "ativo", document: DOC_CL, mrr: 0, tags: [] } as never, CL);
  await create(COLLECTIONS.clients, { tradeName: `Fora da carteira ${RUN}`, status: "ativo", document: DOC_CX, mrr: 0, tags: [] } as never, CX);
  await link(OFFICE_A, CA, ["cadastro", "certificados"]);
  await link(OFFICE_A, CL, ["cadastro"]);
  // Exceção só do escritório A: 15% da adesão contratada dos certificados.
  await create(
    COLLECTIONS.commissionRules,
    { name: `Certificado ${RUN}`, scope: "escritorio", officeId: OFFICE_A, productCategory: "certificado", revenueType: "setup", mode: "percentual", value: 15, releaseCondition: "pagamento", trigger: "pagamento", baseSource: "contratado", minTenureDays: 0, overridesDefault: true, active: true } as never,
    RULE,
  );
});

afterAll(async () => {
  const sql = docdb.sql();
  const clients = [...clientIds];
  const contracts = [...contractIds];
  if (contracts.length > 0) {
    const billings = (await sql`select id from interos.billing where data->>'contractId' = any(${contracts})`) as unknown as { id: string }[];
    await sql`delete from interos.payment_events where data->>'billingId' = any(${billings.map((b) => b.id)})`;
    await sql`delete from interos.billing where data->>'contractId' = any(${contracts})`;
    await sql`delete from interos.payables where data->'sourceIds'->>'contractId' = any(${contracts})`;
    await sql`delete from interos.commissions where data->>'contractId' = any(${contracts})`;
    await sql`delete from interos.notifications where data->>'entityId' = any(${contracts})`;
    await sql`delete from interos.contracts where id = any(${contracts})`;
  }
  await sql`delete from interos.certificate_orders where data->>'clientId' = any(${clients})`;
  await sql`delete from interos.timeline_events where data->>'clientId' = any(${clients})`;
  await sql`delete from interos.events where data->>'clientId' = any(${clients}) or data->'payload'->>'officeId' like ${RUN + "%"}`;
  await sql`delete from interos.partner_client_links where data->>'officeId' like ${RUN + "%"}`;
  await sql`delete from interos.suppliers where id like ${"sup_parceiro_" + RUN + "%"}`;
  await sql`delete from interos.clients where id = any(${clients})`;
  await sql`delete from interos.partner_offices where id like ${RUN + "%"}`;
  await sql`delete from interos.commission_rules where id = ${RULE}`;
  await sql`delete from interos.products where id like ${RUN + "%"}`;
  await closeDocdb();
});

let fresh: CertificateOrder;
let fromPortfolio: CertificateOrder;

describe("venda pelo escritório", () => {
  it("cliente novo: nasce na venda, entra na carteira pela venda e o contrato e a comissão são do escritório", async () => {
    fresh = await portalSale({ newClient: { document: masked(DOC_NEW), name: `Cliente novo ${RUN}`, email: `${RUN}@cliente-novo.com.br` }, discountPct: 10 }, DOC_NEW);
    expect(fresh).toMatchObject({ channel: "portal", officeId: OFFICE_A, officeName: `Escritório A ${RUN}`, price: 180, status: "aguardando_pagamento" });
    expect(fresh.sellerId).toBeUndefined();
    expect(fresh.acceptance).toMatchObject({ byId: ANA.id, byName: "Ana Teste", channel: "portal" });

    const client = (await getById<Client>(COLLECTIONS.clients, fresh.clientId))!;
    expect(client).toMatchObject({ document: DOC_NEW, status: "prospect" });
    expect(client.origin).toContain(`Escritório A ${RUN}`);

    const contract = (await getById<Contract>(COLLECTIONS.contracts, fresh.contractId))!;
    expect(contract).toMatchObject({ saleMode: "venda_simples", partnerOfficeId: OFFICE_A, setupTotal: 180 });
    expect(contract.sellerId).toBeUndefined();
    expect(contract.signers[0].evidence).toContain(`Portal do Contador · Escritório A ${RUN}`);

    const portfolioLink = (await getById<PartnerClientLink>(COLLECTIONS.partnerClientLinks, clientLinkId(OFFICE_A, fresh.clientId)))!;
    expect(portfolioLink).toMatchObject({ status: "ativo", origin: "venda_portal" });
    expect(portfolioLink.grants.map((g) => g.category)).toEqual(["cadastro", "certificados"]);

    const commissions = await list<Commission>(COLLECTIONS.commissions, { where: [["contractId", "==", fresh.contractId]] });
    expect(commissions.map((c) => [c.officeId, c.userId, c.revenueType, c.amount])).toEqual([[OFFICE_A, "", "setup", 27]]);
  });

  it("cliente da carteira com a categoria: vende; o mesmo documento digitado como novo usa o cliente da carteira", async () => {
    fromPortfolio = await portalSale({ clientId: CA }, DOC_CA);
    expect(fromPortfolio).toMatchObject({ clientId: CA, officeId: OFFICE_A, price: 200 });
    const typed = await portalSale({ newClient: { document: masked(DOC_CA), name: "Outro nome" }, productId: PRODUCT }, "52998224725");
    expect(typed.clientId).toBe(CA);
  });

  it("recusa neutra para cliente fora da carteira, sem a categoria ou pelo documento; escritório inativo; certificado fora do portal", async () => {
    for (const attempt of [() => portalSale({ clientId: CX }, DOC_CX), () => portalSale({ clientId: CL }, DOC_CL), () => portalSale({ newClient: { document: DOC_CX, name: "Qualquer" } }, DOC_CX), () => portalSale({ clientId: CA }, DOC_CA, OFFICE_B)]) {
      await expect(attempt()).rejects.toThrow(PORTAL_SALE_REFUSAL);
    }
    await expect(portalSale({ clientId: CA }, DOC_CA, OFFICE_S, "suspenso")).rejects.toThrow(/não está ativo/);
    await expect(portalSale({ clientId: CA, productId: NO_PORTAL }, DOC_CA)).rejects.toThrow(/não está à venda pelo portal/);
    await expect(portalSale({ clientId: CA, discountPct: 12 }, "39053344705")).rejects.toThrow(/Desconto máximo deste certificado: 10%/);
    // Nada foi criado nas recusas: nenhum cliente com o documento de fora da carteira além do que já existia.
    expect((await list<Client>(COLLECTIONS.clients, { where: [["document", "==", DOC_CX]] })).map((c) => c.id)).toEqual([CX]);
  });

  it("renovação: só de certificado emitido que o escritório vê", async () => {
    await registerPayment({ billingId: fromPortfolio.billingId!, paidAt: todayKey(), amount: 200, method: "pix" }, FIN);
    await emitCertificate({ orderId: fromPortfolio.id, protocol: "PRT-RENOVA", emittedAt: todayKey() }, FIN);
    const renewal = await portalSale({ clientId: CA, renewalOf: fromPortfolio.id }, DOC_CA);
    expect(renewal).toMatchObject({ renewalOf: fromPortfolio.id, officeId: OFFICE_A });
    // Outro titular (sem pedido em andamento): o que barra é a renovação de um pedido que ainda não foi emitido.
    await expect(portalSale({ clientId: CA, renewalOf: fresh.id }, "39053344705")).rejects.toThrow(/parte de um certificado emitido/);
  });
});

describe("consulta pelo escritório", () => {
  it("vê os que vendeu e os da carteira (preço só nos dele); outro escritório não vê nada", async () => {
    const internal = track(await sellCertificate({ clientId: CA, holder: { ...holder("11144477735", "Sócio da carteira"), email: `${RUN}-interno@titular-teste.com.br` }, productId: NO_PORTAL, discountPct: 0, dueDate: due, paymentMethod: "boleto" }, { channel: "interno", actor: SELLER, sellerId: SELLER.id }));
    const { rows, summary } = await getOfficeCertificates(scopeOf(OFFICE_A));
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(fresh.id)).toMatchObject({ soldByOffice: true, soldBy: "Ana Teste", price: 180, situation: "em_andamento", statusLabel: "Aguardando pagamento" });
    expect(byId.get(fromPortfolio.id)).toMatchObject({ soldByOffice: true, situation: "valido", protocol: "PRT-RENOVA" });
    expect(byId.get(internal.id)).toMatchObject({ soldByOffice: false, clientId: CA, situation: "em_andamento" });
    expect(byId.get(internal.id)?.price).toBeUndefined();
    expect(byId.get(internal.id)?.soldBy).toBeUndefined();
    expect(summary.em_andamento + summary.valido + summary.a_vencer + summary.vencido + summary.cancelado).toBe(rows.length);

    const text = JSON.stringify(rows);
    for (const secret of [SELLER.id, SELLER.name, internal.contractId, `${RUN}-interno@titular-teste.com.br`]) expect(text, secret).not.toContain(secret);

    expect((await getOfficeCertificates(scopeOf(OFFICE_B))).rows).toEqual([]);
  });

  it("opções da venda: só os certificados liberados para o portal e os clientes da carteira com a categoria", async () => {
    const options = await getCertificateSaleOptions(scopeOf(OFFICE_A));
    expect(options.products.map((p) => p.id)).toContain(PRODUCT);
    expect(options.products.map((p) => p.id)).not.toContain(NO_PORTAL);
    expect(options.products.find((p) => p.id === PRODUCT)).toMatchObject({ price: 200, maxDiscountPct: 10, validityMonths: 12 });
    const ids = options.clients.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining([CA, fresh.clientId]));
    expect(ids).not.toContain(CL);
    expect(ids).not.toContain(CX);
  });
});
