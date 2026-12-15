/**
 * Venda de pacotes do ERP pelo Portal do Contador no banco (npm run test:db; docs/portal-contador/03-especificacao.md,
 * seção 7.9; D9-V1 a D9-V4):
 * - a configuração do pacote (venda pelo portal, produto do contrato da categoria ERP, desconto máximo) é conferida;
 * - só os pacotes à venda e liberados para o portal, com versão vigente, são oferecidos;
 * - a venda vira o contrato de sempre (aguardando contrato, signatário do cliente, implantação contratada), com o pacote,
 *   a versão e os módulos no item, o escritório no contrato e SEM vendedor; produtos do cliente em implantação e a
 *   tarefa do Financeiro; comissão só do escritório;
 * - recusa neutra fora da carteira, desconto acima do limite, pacote fora do portal e venda repetida em andamento;
 * - cliente novo nasce na venda e entra na carteira com cadastro e licenças.
 *
 * Isolamento: escritórios, clientes, produtos, pacotes, módulos (códigos 98.xx), vínculos e a regra com prefixo próprio;
 * o que a venda cria é apagado pelo cliente e pelo contrato.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const { create, getById, list } = await import("@/server/db");
const { closeDocdb, docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { clientLinkId } = await import("@/domain/partners/types");
const { todayKey } = await import("@/server/finance/billing");
const { contractSnapshot } = await import("@/domain/contract-snapshot");
const { updatePackagePartnerSale } = await import("@/server/products/service");
const { PORTAL_ERP_SALE_REFUSAL, portalErpOffers, sellErpPackageFromPortal } = await import("@/server/partner-sales/service");
const { getErpSaleOptions, getOfficeSales } = await import("@/server/accountant-portal/sales");
const { updateContractItems } = await import("@/server/finance/service");
type PortalSubmoduleKey = import("@/domain/partners/submodules").PortalSubmoduleKey;
type Client = import("@/domain/types").Client;
type Contract = import("@/domain/types").Contract;
type Commission = import("@/domain/types").Commission;
type ClientProduct = import("@/domain/types").ClientProduct;
type Task = import("@/domain/types").Task;
type PartnerClientLink = import("@/domain/partners/types").PartnerClientLink;

const RUN = `pes${Date.now().toString(36)}`;
const OFFICE = `${RUN}_off`;
const OFFICE_S = `${RUN}_off_s`;
const ERP = `${RUN}_erp`;
const ERP_OFF = `${RUN}_erp_inativo`;
const TEF = `${RUN}_tef`;
const PKG = `${RUN}_pkg`;
const PKG_NOPORTAL = `${RUN}_pkg_noportal`;
const PKG_DRAFT = `${RUN}_pkg_draft`;
const CA = `${RUN}_ca`;
const CX = `${RUN}_cx`;
const RULE = `${RUN}_rule`;
const UNITS = ["98.01", "98.02"];
const ANA = { id: `pu_${RUN}_ana`, name: "Ana Teste" };
const ADMIN = { id: `${RUN}_admin`, name: "Admin Teste" };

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
const DOC_CX = cnpj(`${SEED.slice(-8)}0002`);
const DOC_NEW = cnpj(`${SEED.slice(-8)}0003`);
const today = todayKey();
const clientIds = new Set<string>([CA, CX]);
const contractIds = new Set<string>();

const office = (id = OFFICE, status = "ativo") => ({ id, name: `Escritório ${RUN}`, status }) as never;
const base = { packageId: PKG, discountPct: 0, signer: { name: "Sócio do Cliente", email: `${RUN}@cliente-teste.com.br` }, billingDay: 10, termMonths: 12, paymentMethod: "boleto" as const };
const sell = async (over: Partial<Parameters<typeof sellErpPackageFromPortal>[0]>, officeId = OFFICE, status = "ativo") => {
  const contract = await sellErpPackageFromPortal({ ...base, ...over }, { office: office(officeId, status), actor: ANA });
  contractIds.add(contract.id);
  clientIds.add(contract.clientId);
  return contract;
};

function pkgDoc(name: string, status: string, partnerSale?: Record<string, unknown>) {
  return {
    name,
    segment: "varejo",
    description: null,
    status,
    basedOn: null,
    versions: [{ version: 1, validFrom: "2026-01-01", validTo: null, reason: "Preço de lançamento", createdAt: "2026-01-01T12:00:00.000Z", createdBy: ADMIN, units: UNITS, monthly: 300, setup: 900 }],
    partnerSale,
    createdAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
    updatedBy: ADMIN,
  };
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  await create(COLLECTIONS.partnerOffices, { name: `Escritório ${RUN}`, document: "11222333000181", kind: "contabil", status: "ativo", submodules: ["escritorio", "carteira"] } as never, OFFICE);
  await create(COLLECTIONS.partnerOffices, { name: `Suspenso ${RUN}`, document: "11222333000181", kind: "contabil", status: "suspenso", submodules: ["escritorio", "carteira"] } as never, OFFICE_S);
  const product = { setupPrice: 0, monthlyPrice: 0, hardwarePrice: 0, billingType: "recorrente", commission: { setupPct: 0, recurringPct: 0, hardwarePct: 0, recurringReleaseInstallment: 1 }, order: 99 };
  await create(COLLECTIONS.products, { ...product, name: `ERP Intercert ${RUN}`, category: "erp", active: true } as never, ERP);
  await create(COLLECTIONS.products, { ...product, name: `ERP antigo ${RUN}`, category: "erp", active: false } as never, ERP_OFF);
  await create(COLLECTIONS.products, { ...product, name: `TEF ${RUN}`, category: "tef", active: true } as never, TEF);
  for (const [code, name] of [
    ["98.01", "Frente de caixa (teste)"],
    ["98.02", "Estoque (teste)"],
  ]) {
    await create(COLLECTIONS.productModules, { code, name, summary: null, status: "a_venda", segments: [], requiresCommercial: [], notes: null, prices: [], createdAt: "2026-01-01T12:00:00.000Z", updatedAt: "2026-01-01T12:00:00.000Z", updatedBy: ADMIN } as never, code);
  }
  await create(COLLECTIONS.productPackages, pkgDoc(`Varejo Essencial ${RUN}`, "a_venda") as never, PKG);
  await create(COLLECTIONS.productPackages, pkgDoc(`Sem portal ${RUN}`, "a_venda", { enabled: false, contractProductId: ERP, maxDiscountPct: 0 }) as never, PKG_NOPORTAL);
  await create(COLLECTIONS.productPackages, pkgDoc(`Rascunho ${RUN}`, "rascunho", { enabled: true, contractProductId: ERP, maxDiscountPct: 10 }) as never, PKG_DRAFT);
  await create(COLLECTIONS.clients, { tradeName: `Mercado da carteira ${RUN}`, legalName: `Mercado da carteira ${RUN} Ltda`, status: "ativo", document: DOC_CA, mrr: 0, tags: [] } as never, CA);
  await create(COLLECTIONS.clients, { tradeName: `Fora da carteira ${RUN}`, status: "ativo", document: DOC_CX, mrr: 0, tags: [] } as never, CX);
  await create(
    COLLECTIONS.partnerClientLinks,
    { officeId: OFFICE, clientId: CA, status: "ativo", origin: "cadastro_intercert", grants: ["cadastro", "licencas"].map((category) => ({ category, authorizedBy: "Teste", authorizedByKind: "intercert", authorizedAt: "2026-11-01T12:00:00.000Z" })), startedAt: "2026-11-01T12:00:00.000Z" } as never,
    clientLinkId(OFFICE, CA),
  );
  // Exceção só deste escritório: 10% da mensalidade contratada da categoria ERP.
  await create(
    COLLECTIONS.commissionRules,
    { name: `ERP ${RUN}`, scope: "escritorio", officeId: OFFICE, productCategory: "erp", revenueType: "recorrencia", mode: "percentual", value: 10, releaseCondition: "parcela", trigger: "pagamento", baseSource: "contratado", minTenureDays: 0, recurringCompetences: 3, releaseInstallment: 1, overridesDefault: true, active: true } as never,
    RULE,
  );
});

afterAll(async () => {
  const sql = docdb.sql();
  const clients = [...clientIds];
  const contracts = [...contractIds];
  if (contracts.length > 0) {
    await sql`delete from interos.tasks where data->>'processId' = any(${contracts})`;
    await sql`delete from interos.client_products where data->>'contractId' = any(${contracts})`;
    await sql`delete from interos.commissions where data->>'contractId' = any(${contracts})`;
    await sql`delete from interos.notifications where data->>'entityId' = any(${contracts})`;
    await sql`delete from interos.contracts where id = any(${contracts})`;
  }
  await sql`delete from interos.timeline_events where data->>'clientId' = any(${clients})`;
  await sql`delete from interos.events where data->>'clientId' = any(${clients}) or data->'payload'->>'packageId' like ${RUN + "%"} or data->'payload'->>'officeId' like ${RUN + "%"}`;
  await sql`delete from interos.partner_client_links where data->>'officeId' like ${RUN + "%"}`;
  await sql`delete from interos.clients where id = any(${clients})`;
  await sql`delete from interos.partner_offices where id like ${RUN + "%"}`;
  await sql`delete from interos.commission_rules where id = ${RULE}`;
  await sql`delete from interos.product_packages where id like ${RUN + "%"}`;
  await sql`delete from interos.product_modules where id = any(${UNITS})`;
  await sql`delete from interos.products where id like ${RUN + "%"}`;
  await closeDocdb();
});

describe("configuração do pacote", () => {
  it("ligar exige o produto do contrato ativo e da categoria ERP; o desconto máximo fica no pacote", async () => {
    const actor = { ...ADMIN, departmentId: "diretoria" } as never;
    await expect(updatePackagePartnerSale({ id: PKG, enabled: true, contractProductId: null, maxDiscountPct: 10 }, actor)).rejects.toThrow(/produto do contrato/);
    await expect(updatePackagePartnerSale({ id: PKG, enabled: true, contractProductId: TEF, maxDiscountPct: 10 }, actor)).rejects.toThrow(/categoria ERP/);
    await expect(updatePackagePartnerSale({ id: PKG, enabled: true, contractProductId: ERP_OFF, maxDiscountPct: 10 }, actor)).rejects.toThrow(/ativo/);
    await updatePackagePartnerSale({ id: PKG, enabled: true, contractProductId: ERP, maxDiscountPct: 10 }, actor);
    const offers = await portalErpOffers(today);
    const mine = offers.filter((o) => o.package.id.startsWith(RUN));
    expect(mine.map((o) => o.package.id)).toEqual([PKG]);
    expect(mine[0]).toMatchObject({ version: { version: 1, monthly: 300, setup: 900 }, product: { id: ERP }, unitNames: ["Frente de caixa (teste)", "Estoque (teste)"] });
  });
});

let sold: Contract;

describe("venda pelo escritório", () => {
  it("cliente da carteira: contrato aguardando contrato, pacote no item, escritório sem vendedor, produtos em implantação e a tarefa do Financeiro", async () => {
    sold = await sell({ clientId: CA, discountPct: 10, notes: "Cliente quer começar em janeiro" });
    expect(sold).toMatchObject({ status: "aguardando_contrato", partnerOfficeId: OFFICE, partnerSellerName: "Ana Teste", monthlyTotal: 270, setupTotal: 810, recurrence: "mensal", termMonths: 12, billingDay: 10, implementationRequired: true, paymentMethod: "boleto" });
    expect(sold.sellerId).toBeUndefined();
    expect(sold.opportunityId).toBeUndefined();
    expect(sold.items).toHaveLength(1);
    expect(sold.items[0]).toMatchObject({ productId: ERP, productName: `ERP Intercert ${RUN} — Varejo Essencial ${RUN}`, monthlyValue: 300, setupValue: 900, discountPct: 10, erp: { kind: "pacote", packageId: PKG, packageVersion: 1, units: UNITS, unitNames: ["Frente de caixa (teste)", "Estoque (teste)"] } });
    expect(sold.signers.find((s) => s.role === "Contratante")).toMatchObject({ name: "Sócio do Cliente", email: `${RUN}@cliente-teste.com.br`, status: "pendente" });
    expect(sold.commercialNotes).toContain(`Venda pelo Portal do Contador · Escritório ${RUN} (Ana Teste)`);
    // O pacote vai para o que é assinado.
    expect(contractSnapshot(sold).items[0].erp).toMatchObject({ packageId: PKG, units: UNITS });

    const products = await list<ClientProduct>(COLLECTIONS.clientProducts, { where: [["contractId", "==", sold.id]] });
    expect(products.map((p) => [p.productId, p.status])).toEqual([[ERP, "em_implantacao"]]);
    const tasks = await list<Task>(COLLECTIONS.tasks, { where: [["processId", "==", sold.id]] });
    expect(tasks.map((t) => t.title)).toEqual([`Emitir contrato e cobrança: Mercado da carteira ${RUN}`]);

    const commissions = await list<Commission>(COLLECTIONS.commissions, { where: [["contractId", "==", sold.id]] });
    expect(commissions.length).toBeGreaterThan(0);
    expect(commissions.every((c) => c.officeId === OFFICE && c.userId === "")).toBe(true);
    expect(commissions[0].amount).toBe(27);
  });

  it("uma venda em andamento por cliente e pacote", async () => {
    await expect(sell({ clientId: CA })).rejects.toThrow(new RegExp(`${sold.number} em andamento`));
  });

  it("recusas: fora da carteira (pelo id ou pelo documento), desconto acima do limite, pacote fora do portal, escritório inativo", async () => {
    await expect(sell({ clientId: CX })).rejects.toThrow(PORTAL_ERP_SALE_REFUSAL);
    await expect(sell({ newClient: { document: DOC_CX, name: "Qualquer" } })).rejects.toThrow(PORTAL_ERP_SALE_REFUSAL);
    await expect(sell({ clientId: CA, discountPct: 15, packageId: PKG })).rejects.toThrow(/Desconto máximo deste pacote: 10%/);
    for (const packageId of [PKG_NOPORTAL, PKG_DRAFT, `${RUN}_nao_existe`]) await expect(sell({ clientId: CA, packageId })).rejects.toThrow(/não está à venda pelo portal/);
    await expect(sell({ clientId: CA }, OFFICE_S, "suspenso")).rejects.toThrow(/não está ativo/);
    await expect(sell({ newClient: { document: DOC_NEW, name: "Novo" }, signer: { name: "X", email: "sem-arroba" } })).rejects.toThrow(/e-mail válido/);
    // A recusa acima veio antes de criar o cliente novo.
    expect(await list<Client>(COLLECTIONS.clients, { where: [["document", "==", DOC_NEW]] })).toEqual([]);
  });

  it("cliente novo: nasce na venda e entra na carteira do escritório com cadastro e licenças", async () => {
    const fresh = await sell({ newClient: { document: DOC_NEW, name: `Loja nova ${RUN}`, email: `${RUN}@loja-nova.com.br` } });
    const client = (await getById<Client>(COLLECTIONS.clients, fresh.clientId))!;
    expect(client).toMatchObject({ document: DOC_NEW, status: "prospect" });
    expect(client.tags).toContain("portal_contador");
    const link = (await getById<PartnerClientLink>(COLLECTIONS.partnerClientLinks, clientLinkId(OFFICE, fresh.clientId)))!;
    expect(link).toMatchObject({ status: "ativo", origin: "venda_portal" });
    expect(link.grants.map((g) => g.category)).toEqual(["cadastro", "licencas"]);
    expect(link.grants[0].authorizedBy).toContain(`contrato ${fresh.number}`);
  });
});

describe("tela do portal", () => {
  const scope = (officeId = OFFICE) => ({ officeId, partnerUserId: ANA.id, role: "responsavel" as const, submodules: new Set<PortalSubmoduleKey>(["escritorio", "carteira", "vendas"]) });

  it("as vendas do escritório pela etapa, sem dado interno; a venda de certificado fica de fora; outro escritório não vê nada", async () => {
    await create(COLLECTIONS.contracts, { clientId: CA, number: `CT-${RUN}-CERT`, version: 1, status: "aguardando_pagamento", saleMode: "venda_simples", partnerOfficeId: OFFICE, items: [], setupTotal: 200, monthlyTotal: 0, hardwareTotal: 0, billingDay: 10, recurrence: "unico", termMonths: 12, signers: [], financialStatus: "pendente", documentIds: [] } as never, `${RUN}_ct_cert`);
    contractIds.add(`${RUN}_ct_cert`);
    const { rows, summary, monthlyTotal } = await getOfficeSales(scope());
    const mine = rows.filter((r) => r.number !== `CT-${RUN}-CERT`);
    expect(rows.some((r) => r.number === `CT-${RUN}-CERT`)).toBe(false);
    const row = mine.find((r) => r.id === sold.id)!;
    expect(row).toMatchObject({ clientName: `Mercado da carteira ${RUN}`, packageName: `Varejo Essencial ${RUN}`, modules: ["Frente de caixa (teste)", "Estoque (teste)"], monthly: 270, setup: 810, discountPct: 10, stage: "preparacao", stageLabel: "Contrato em preparação", soldBy: "Ana Teste", termMonths: 12 });
    expect(summary.preparacao).toBe(rows.length);
    expect(monthlyTotal).toBe(rows.reduce((sum, r) => sum + r.monthly, 0));
    const text = JSON.stringify(rows);
    for (const secret of [`${RUN}@cliente-teste.com.br`, "Cliente quer começar em janeiro", "Sócio do Cliente"]) expect(text, secret).not.toContain(secret);
    expect((await getOfficeSales(scope(`${RUN}_outro`))).rows).toEqual([]);
  });

  it("opções da venda: os pacotes liberados e os clientes da carteira", async () => {
    const options = await getErpSaleOptions(scope());
    expect(options.packages.filter((p) => p.id.startsWith(RUN)).map((p) => p.id)).toEqual([PKG]);
    expect(options.packages.find((p) => p.id === PKG)).toMatchObject({ monthly: 300, setup: 900, maxDiscountPct: 10, segmentLabel: "Varejo", modules: ["Frente de caixa (teste)", "Estoque (teste)"] });
    expect(options.clients.map((c) => c.id)).toEqual(expect.arrayContaining([CA]));
    expect(options.clients.map((c) => c.id)).not.toContain(CX);
  });

  it("editar os itens no Financeiro mantém o pacote do item (a tela não manda o pacote)", async () => {
    const { erp: _erp, ...withoutPackage } = sold.items[0];
    void _erp;
    const { contract } = await updateContractItems(sold.id, [{ ...withoutPackage, monthlyValue: 320 }], ADMIN);
    expect(contract.items[0]).toMatchObject({ monthlyValue: 320, erp: { packageId: PKG, packageVersion: 1, units: UNITS } });
    const stored = (await getById<Contract>(COLLECTIONS.contracts, sold.id))!;
    expect(stored.items[0].erp).toMatchObject({ kind: "pacote", unitNames: ["Frente de caixa (teste)", "Estoque (teste)"] });
  });
});
