/**
 * Portal do Contador — Licenças no banco (npm run test:db; docs/portal-contador/03-especificacao.md, seção 7.3):
 * - só os produtos dos clientes da carteira ATIVA do escritório ativo com a categoria licenças (regras 2 e 3);
 * - produto cancelado, ou de contrato cancelado, não aparece; contrato de outro cliente não empresta a vigência;
 * - situação pela vigência do contrato e a janela do escritório; ordem vencida → a vencer → suspensa → ativa;
 * - a projeção nunca leva valores (mensalidade, adesão, equipamentos) nem dados do contrato além da vigência.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const { create } = await import("@/server/db");
const { closeDocdb, docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { clientLinkId } = await import("@/domain/partners/types");
const { getOfficeLicenses } = await import("@/server/accountant-portal/licenses");
type PartnerClientLink = import("@/domain/partners/types").PartnerClientLink;
type PartnerLinkCategory = import("@/domain/partners/types").PartnerLinkCategory;

const RUN = `lic${Date.now().toString(36)}`;
const OFFICE_A = `${RUN}_off_a`;
const OFFICE_B = `${RUN}_off_b`;
const TODAY = new Date("2026-06-15T15:00:00.000Z"); // 15/06/2026 no fuso da operação
const day = (key: string) => `${key}T15:00:00.000Z`;
const now = new Date().toISOString();

const cli = (n: number) => `${RUN}_cli_${n}`;

async function client(n: number) {
  await create(COLLECTIONS.clients, { tradeName: `Cliente ${n} ${RUN}`, status: "ativo", document: "11222333000181", mrr: 98765, notes: "nota interna" } as never, cli(n));
}
async function link(officeId: string, n: number, categories: PartnerLinkCategory[], status: PartnerClientLink["status"] = "ativo") {
  const grants = categories.map((category) => ({ category, authorizedBy: "Teste", authorizedByKind: "intercert", authorizedAt: now }));
  await create(COLLECTIONS.partnerClientLinks, { officeId, clientId: cli(n), status, origin: "cadastro_intercert", grants, startedAt: now } as never, clientLinkId(officeId, cli(n)));
}
async function contract(id: string, clientN: number, endDate: string | undefined, extra: Record<string, unknown> = {}) {
  await create(COLLECTIONS.contracts, { clientId: cli(clientN), number: `CT-${id}`, status: "liberado", endDate, autoRenew: false, monthlyTotal: 4567.89, setupTotal: 1234.56, ...extra } as never, `${RUN}_${id}`);
}
async function product(id: string, clientN: number, productName: string, status: string, contractId?: string) {
  await create(
    COLLECTIONS.clientProducts,
    { clientId: cli(clientN), productId: `prod_${productName.toLowerCase()}`, productName, plan: "Plano Teste", quantity: 1, setupValue: 1234.56, monthlyValue: 4567.89, hardwareValue: 321.09, status, contractId: contractId ? `${RUN}_${contractId}` : undefined } as never,
    `${RUN}_${id}`,
  );
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  for (const n of [1, 2, 3, 9]) await client(n);
  // A: cliente 1 com licenças; cliente 2 só com cadastro; cliente 3 com licenças, mas vínculo encerrado. B: cliente 9.
  await link(OFFICE_A, 1, ["cadastro", "licencas"]);
  await link(OFFICE_A, 2, ["cadastro"]);
  await link(OFFICE_A, 3, ["licencas"], "encerrado");
  await link(OFFICE_B, 9, ["licencas"]);

  await contract("k_a_vencer", 1, day("2026-06-25"), { autoRenew: true }); // 10 dias
  await contract("k_vencido", 1, day("2026-06-10"));
  await contract("k_cancelado", 1, day("2027-06-10"), { status: "cancelado" });
  await contract("k_outro_cliente", 9, day("2026-06-16"));

  await product("p_a_vencer", 1, "Gestão", "ativo", "k_a_vencer");
  await product("p_suspenso", 1, "Notas", "suspenso");
  await product("p_cancelado", 1, "Gestão", "cancelado", "k_a_vencer");
  await product("p_vencido", 1, "Ponto", "ativo", "k_vencido");
  await product("p_contrato_cancelado", 1, "Notas", "ativo", "k_cancelado");
  await product("p_contrato_alheio", 1, "Gestão", "em_implantacao", "k_outro_cliente");
  await product("p_sem_categoria", 2, "Gestão", "ativo");
  await product("p_vinculo_encerrado", 3, "Gestão", "ativo");
  await product("p_escritorio_b", 9, "Notas", "ativo", "k_outro_cliente");
});

afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.client_products where id like ${RUN + "%"}`;
  await sql`delete from interos.contracts where id like ${RUN + "%"}`;
  await sql`delete from interos.partner_client_links where id like ${RUN + "%"}`;
  await sql`delete from interos.clients where id like ${RUN + "%"}`;
  await closeDocdb();
});

const scopeA = { officeId: OFFICE_A, partnerUserId: "pu_a", role: "consulta" as const, submodules: new Set(["escritorio", "carteira", "licencas"] as const) };
const scopeB = { officeId: OFFICE_B, partnerUserId: "pu_b", role: "responsavel" as const, submodules: new Set(["escritorio", "carteira", "licencas"] as const) };

describe("Licenças do escritório", () => {
  it("só a carteira ativa com a categoria licenças; cancelados fora; ordem vencida → a vencer → suspensa → ativa", async () => {
    const { rows, windowDays } = await getOfficeLicenses(scopeA, undefined, TODAY);
    expect(windowDays).toBe(30);
    expect(rows.map((r) => [r.productId, r.system, r.situation, r.endDateKey ?? null])).toEqual([
      ["prod_ponto", "Ponto", "vencida", "2026-06-10"],
      ["prod_gestão", "Gestão", "a_vencer", "2026-06-25"],
      ["prod_notas", "Notas", "suspensa", null],
      // O contrato de outro cliente não empresta a vigência: sem prazo, em implantação, conta como ativa.
      ["prod_gestão", "Gestão", "ativa", null],
    ]);
    expect(rows.every((r) => r.clientId === cli(1))).toBe(true);
    expect(rows.find((r) => r.situation === "a_vencer")).toMatchObject({ autoRenew: true, implementing: false, daysToEnd: 10 });
    expect(rows.find((r) => r.situation === "vencida")?.daysToEnd).toBe(-5);
    expect(rows.find((r) => r.situation === "ativa")).toMatchObject({ implementing: true, autoRenew: false });
  });

  it("resumo da mesma leitura (o que a Visão geral mostra)", async () => {
    const { summary } = await getOfficeLicenses(scopeA, undefined, TODAY);
    expect(summary.totals).toEqual({ ativa: 1, a_vencer: 1, vencida: 1, suspensa: 1 });
    expect(summary.systems.map((s) => [s.system, s.total])).toEqual([
      ["Gestão", 2],
      ["Notas", 1],
      ["Ponto", 1],
    ]);
  });

  it("a janela do escritório decide o que é 'a vencer' (5 dias: o de 10 dias volta a ativa)", async () => {
    const { rows, windowDays } = await getOfficeLicenses(scopeA, 5, TODAY);
    expect(windowDays).toBe(5);
    expect(rows.filter((r) => r.situation === "a_vencer")).toEqual([]);
    expect(rows.filter((r) => r.situation === "ativa")).toHaveLength(2);
  });

  it("cada escritório só vê os seus clientes", async () => {
    const { rows } = await getOfficeLicenses(scopeB, undefined, TODAY);
    expect(rows.map((r) => [r.clientId, r.situation, r.endDateKey])).toEqual([[cli(9), "a_vencer", "2026-06-16"]]);
  });

  it("nenhum valor nem dado interno sai na projeção", async () => {
    const text = JSON.stringify(await getOfficeLicenses(scopeA, undefined, TODAY));
    for (const word of ["4567", "1234", "321.09", "98765", "nota interna", "monthlyValue", "setupValue", "hardwareValue", "monthlyTotal", "CT-", "contractId", RUN + "_k_"]) {
      expect(text, word).not.toContain(word);
    }
  });
});
