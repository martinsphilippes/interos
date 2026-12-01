/**
 * Portal do Contador — Minhas comissões no banco (npm run test:db; docs/portal-contador/03-especificacao.md, seção 7.4):
 * - cada escritório vê só as comissões dele (regra 2), nunca as de vendedor nem as de outro escritório;
 * - a projeção leva cliente, sistema, parcela, competência, valor, situação e datas — nunca a base de cálculo, a regra,
 *   o contrato, o vendedor ou o título interno.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const { create } = await import("@/server/db");
const { closeDocdb, docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { getOfficeCommissions } = await import("@/server/accountant-portal/commissions");

const RUN = `pcc${Date.now().toString(36)}`;
const OFFICE_A = `${RUN}_off_a`;
const OFFICE_B = `${RUN}_off_b`;
const CLIENT = `${RUN}_cli`;

async function commission(id: string, over: Record<string, unknown>) {
  await create(
    COLLECTIONS.commissions,
    {
      userId: "",
      clientId: CLIENT,
      contractId: `${RUN}_ct`,
      productId: "p_gestao",
      productName: "Gestão Intercert",
      revenueType: "recorrencia",
      baseAmount: 777.77,
      amount: 77.78,
      competence: "2026-07",
      status: "prevista",
      sourceKey: `${RUN}_ct|recorrencia|p_gestao|m1|regra_secreta|esc:${OFFICE_A}`,
      slot: "m1",
      saleNumber: "VENDA-SECRETA",
      ruleSnapshot: { id: "regra_secreta", name: "Regra interna secreta" },
      calc: { steps: [{ label: "Base", value: "R$ 777,77 contratados" }], formula: "base × 10%" },
      ...over,
    } as never,
    `${RUN}_${id}`,
  );
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  await create(COLLECTIONS.clients, { tradeName: `Padaria Indicada ${RUN}`, status: "ativo", document: "11222333000181", mrr: 9999 } as never, CLIENT);
  await create(COLLECTIONS.payables, { creditorType: "fornecedor", creditorId: "sup_x", creditorName: "Fornecedor interno", category: "comissao_parceiro", description: "Título interno", amount: 50, competence: "2026-08", dueDate: "2026-08-10T12:00:00.000Z", status: "previsto", origin: "comissao_automatica", sourceIds: { commissionIds: [] } } as never, `${RUN}_pag`);
  await commission("a_prev", { officeId: OFFICE_A, status: "prevista", slot: "m2", competence: "2026-08", expectedAt: "2026-08-10T12:00:00.000Z" });
  await commission("a_tit", { officeId: OFFICE_A, status: "titulo_gerado", amount: 50, eligibleAt: "2026-07-15T12:00:00.000Z", payableId: `${RUN}_pag` });
  await commission("a_paga", { officeId: OFFICE_A, status: "paga", amount: 30, competence: "2026-06", slot: "m1", paidAt: "2026-07-10T12:00:00.000Z" });
  await commission("a_cancel", { officeId: OFFICE_A, status: "cancelada", amount: 10, competence: "2026-09", slot: "m3" });
  await commission("b_prev", { officeId: OFFICE_B, status: "liberada", amount: 999 });
  await commission("vendedor", { userId: "user_vendedor", status: "liberada", amount: 555 });
});

afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.commissions where id like ${RUN + "%"}`;
  await sql`delete from interos.payables where id like ${RUN + "%"}`;
  await sql`delete from interos.clients where id like ${RUN + "%"}`;
  await closeDocdb();
});

const scopeOf = (officeId: string) => ({ officeId, partnerUserId: "pu_x", role: "responsavel" as const, submodules: new Set(["escritorio", "carteira", "comissoes"] as const) });

describe("Minhas comissões", () => {
  it("só as do escritório ativo (nem de outro escritório, nem de vendedor), em grupos e com as datas certas", async () => {
    const { rows, totals, competences } = await getOfficeCommissions(scopeOf(OFFICE_A));
    expect(rows.map((r) => [r.id.replace(`${RUN}_`, ""), r.group, r.amount])).toEqual([
      ["a_tit", "a_receber", 50],
      ["a_prev", "prevista", 77.78],
      ["a_paga", "paga", 30],
      ["a_cancel", "cancelada", 10],
    ]);
    expect(totals).toMatchObject({ a_receber: { count: 1, amount: 50 }, prevista: { count: 1, amount: 77.78 }, paga: { count: 1, amount: 30 }, cancelada: { count: 1, amount: 10 } });
    expect(competences).toEqual(["2026-09", "2026-08", "2026-07", "2026-06"]);
    const byId = Object.fromEntries(rows.map((r) => [r.id.replace(`${RUN}_`, ""), r]));
    expect(byId.a_tit).toMatchObject({ statusLabel: "Pagamento agendado", paymentDueAt: "2026-08-10T12:00:00.000Z", clientName: `Padaria Indicada ${RUN}`, system: "Gestão Intercert", slotLabel: "1ª mensalidade" });
    expect(byId.a_paga).toMatchObject({ statusLabel: "Paga", paidAt: "2026-07-10T12:00:00.000Z" });
    expect(byId.a_prev).toMatchObject({ statusLabel: "Prevista", expectedAt: "2026-08-10T12:00:00.000Z", slotLabel: "2ª mensalidade" });

    const other = await getOfficeCommissions(scopeOf(OFFICE_B));
    expect(other.rows.map((r) => r.id)).toEqual([`${RUN}_b_prev`]);
  });

  it("nenhum dado interno sai na projeção", async () => {
    const text = JSON.stringify(await getOfficeCommissions(scopeOf(OFFICE_A)));
    for (const word of ["777", "regra_secreta", "Regra interna secreta", "VENDA-SECRETA", "_ct", "sourceKey", "baseAmount", "ruleSnapshot", "calc", "Fornecedor interno", "Título interno", "sup_x", "9999", "user_vendedor", "555"]) {
      expect(text, word).not.toContain(word);
    }
  });
});
