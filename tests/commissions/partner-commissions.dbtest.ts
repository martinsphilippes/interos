/**
 * Comissão de escritório parceiro no banco (npm run test:db; docs/portal-contador/03-especificacao.md, seção 7.4):
 * indicação (lead.partnerReferral) → venda (oportunidade, contrato) → mensalidade paga → licença aplicada pelo ERP
 * (D-C4) → comissão do escritório elegível → título em Contas a Pagar com o escritório como fornecedor. Também: teto
 * por contrato, a comissão do vendedor do mesmo contrato intacta e o escritório encerrado.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { create, getById, list, update } = await import("@/server/db");
const { closeDocdb, docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { reconcileCommissions } = await import("@/server/commissions/engine");
type Commission = import("@/domain/types").Commission;
type Payable = import("@/domain/types").Payable;
type Supplier = import("@/domain/types").Supplier;
type PartnerOffice = import("@/domain/partners/types").PartnerOffice;

const RUN = `pcm${Date.now().toString(36)}`;
const OFFICE = `${RUN}_off`;
const CLIENT = `${RUN}_cli`;
const LEAD = `${RUN}_lead`;
const OPP = `${RUN}_opp`;
const CONTRACT = `${RUN}_ct`;
const RULE = `${RUN}_rule`;
const SELLER = `${RUN}_seller`;
const CNPJ = "11444777000161";

const at = (iso: string) => new Date(iso);
const reconcile = (now: string) => reconcileCommissions({ contractIds: [CONTRACT], now: at(now), emit: false });
const ofContract = async () => list<Commission>(COLLECTIONS.commissions, { where: [["contractId", "==", CONTRACT]] });
const partnerOnes = async () => (await ofContract()).filter((c) => c.officeId === OFFICE).sort((a, b) => (a.installment ?? 0) - (b.installment ?? 0));

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  // ERP de homologação "ligado" (só o ambiente importa para o gatilho; nenhuma chamada sai).
  vi.stubEnv("ERP_INTERCERT_URL", "https://erp.example.test");
  vi.stubEnv("ERP_INTERCERT_AMBIENTE", "homologacao");
  await create(COLLECTIONS.partnerOffices, { name: `Escritório ${RUN}`, legalName: `Escritório ${RUN} Ltda`, document: CNPJ, email: "financeiro@escritorio.test", kind: "contabil", status: "ativo", submodules: ["escritorio", "carteira", "comissoes"] } as never, OFFICE);
  await create(COLLECTIONS.clients, { tradeName: `Cliente indicado ${RUN}`, status: "ativo", document: "11222333000181", leadId: LEAD } as never, CLIENT);
  await create(COLLECTIONS.leads, { name: "Contato", company: `Cliente indicado ${RUN}`, origin: "contador", status: "convertido", partnerReferral: { officeId: OFFICE, requestId: `${RUN}_req` }, clientId: CLIENT, opportunityId: OPP } as never, LEAD);
  await create(COLLECTIONS.opportunities, { title: "Venda indicada", clientId: CLIENT, leadId: LEAD, ownerId: SELLER, wonAt: "2026-06-01T12:00:00.000Z", monthlyTotal: 300 } as never, OPP);
  await create(
    COLLECTIONS.contracts,
    {
      clientId: CLIENT,
      opportunityId: OPP,
      sellerId: SELLER,
      number: `CT-${RUN}`,
      version: 1,
      status: "liberado",
      items: [{ productId: `${RUN}_prod`, productName: "Gestão", quantity: 1, setupValue: 0, monthlyValue: 300, hardwareValue: 0, discountPct: 0 }],
      setupTotal: 0,
      monthlyTotal: 300,
      hardwareTotal: 0,
      billingDay: 10,
      firstDueDate: "2026-07-10T12:00:00.000Z",
      recurrence: "mensal",
      termMonths: 12,
      endDate: "2027-06-10T12:00:00.000Z",
      createdAt: "2026-06-01T12:00:00.000Z",
    } as never,
    CONTRACT,
  );
  await create(COLLECTIONS.billing, { clientId: CLIENT, contractId: CONTRACT, type: "mensalidade", installment: 1, competence: "2026-07", amount: 300, dueDate: "2026-07-10T12:00:00.000Z", status: "paga", paidAt: "2026-07-09T12:00:00.000Z" } as never, `${RUN}_b1`);
  // Exceção do escritório (vale só para ele; outras regras de escritório não interferem): 10% da mensalidade, 3
  // mensalidades, na licença aplicada pelo ERP, teto de R$ 50 por contrato.
  await create(
    COLLECTIONS.commissionRules,
    { name: `Escritório ${RUN}`, scope: "escritorio", officeId: OFFICE, revenueType: "recorrencia", mode: "percentual", value: 10, releaseCondition: "parcela", trigger: "licenca_aplicada", baseSource: "contratado", minTenureDays: 0, recurringCompetences: 3, releaseInstallment: 1, overridesDefault: true, maxAmount: 50, active: true } as never,
    RULE,
  );
});

afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.payables where data->'sourceIds'->>'contractId' = ${CONTRACT}`;
  await sql`delete from interos.commissions where data->>'contractId' = ${CONTRACT}`;
  await sql`delete from interos.suppliers where id like ${"sup_parceiro_" + RUN + "%"}`;
  await sql`delete from interos.events where data->>'clientId' = ${CLIENT} or data->>'entityId' like ${"sup_parceiro_" + RUN + "%"}`;
  const like = RUN + "%";
  await sql`delete from interos.billing where id like ${like}`;
  await sql`delete from interos.contracts where id like ${like}`;
  await sql`delete from interos.opportunities where id like ${like}`;
  await sql`delete from interos.leads where id like ${like}`;
  await sql`delete from interos.clients where id like ${like}`;
  await sql`delete from interos.commission_rules where id like ${like}`;
  await sql`delete from interos.partner_offices where id like ${like}`;
  await sql`delete from interos.erp_change_requests where id like ${like}`;
  vi.unstubAllEnvs();
  await closeDocdb();
});

describe("comissão de escritório parceiro", () => {
  it("sem a licença aplicada pelo ERP: previstas do escritório (sem vendedor), limitadas pelo teto", async () => {
    await reconcile("2026-07-20T12:00:00.000Z");
    const mine = await partnerOnes();
    // 10% de R$ 300 = R$ 30 por mensalidade; teto de R$ 50: a 1ª com 30, a 2ª com 20, a 3ª não nasce.
    expect(mine.map((c) => [c.slot, c.amount, c.status])).toEqual([
      ["m1", 30, "prevista"],
      ["m2", 20, "prevista"],
    ]);
    expect(mine.every((c) => c.userId === "" && c.sourceKey?.endsWith(`|esc:${OFFICE}`))).toBe(true);
    expect(mine[1].calc?.steps.map((s) => s.label)).toContain("Teto");
    // As do vendedor (se houver regra de vendedor no banco) nunca carregam o escritório.
    expect((await ofContract()).filter((c) => !c.officeId).every((c) => c.userId === SELLER)).toBe(true);
  });

  it("licença aplicada + mensalidade paga: elegível e título em Contas a Pagar para o escritório como fornecedor", async () => {
    await create(COLLECTIONS.erpChangeRequests, { kind: "licenca", clientId: CLIENT, linkId: `${RUN}_link`, environment: "homologacao", status: "aplicada", result: { status: "applied", at: "2026-07-15T12:00:00.000Z" } } as never, `${RUN}_chg`);
    await reconcile("2026-07-20T12:00:00.000Z");
    const [m1, m2] = await partnerOnes();
    expect(m1).toMatchObject({ status: "titulo_gerado", eligibleAt: "2026-07-15T12:00:00.000Z", amount: 30 });
    expect(m2.status).toBe("prevista"); // a 2ª mensalidade ainda não foi paga

    const payable = await getById<Payable>(COLLECTIONS.payables, m1.payableId!);
    const office = await getById<PartnerOffice>(COLLECTIONS.partnerOffices, OFFICE);
    expect(payable).toMatchObject({ creditorType: "fornecedor", creditorId: office?.supplierId, category: "comissao_parceiro", amount: 30, origin: "comissao_automatica" });
    const supplier = await getById<Supplier>(COLLECTIONS.suppliers, office!.supplierId!);
    expect(supplier).toMatchObject({ document: CNPJ, category: "Escritório parceiro", active: true });

    // Rodar de novo não duplica nada (idempotência do motor e do fornecedor).
    await reconcile("2026-07-21T12:00:00.000Z");
    expect((await partnerOnes()).length).toBe(2);
    expect((await list<Supplier>(COLLECTIONS.suppliers)).filter((s) => s.document === CNPJ)).toHaveLength(1);
  });

  it("escritório encerrado: a pendente é cancelada; a adquirida fica", async () => {
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, OFFICE, { status: "encerrado" });
    await reconcile("2026-07-22T12:00:00.000Z");
    const [m1, m2] = await partnerOnes();
    expect(m1.status).toBe("titulo_gerado");
    expect(m2).toMatchObject({ status: "cancelada" });
    expect(m2.cancelReason).toContain("encerrado");
  });
});
