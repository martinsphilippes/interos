/**
 * Contrato anterior ao INTEROS no banco (npm run test:db), no formato da carga de 29/12/2026: já liberado, sem
 * signatários nem prazo final, com os produtos do cliente ligados a ele e mensalidades que esperam alguém emitir o
 * boleto (o banco está conectado).
 * - mudar o preço por aditivo, sem assinatura: refaz as mensalidades em aberto (mesma parcela, competência e
 *   vencimento, ainda à espera de alguém), os produtos do cliente e o MRR; a paga fica; o contrato segue sem prazo final;
 * - aditivo de condições não inventa prazo nem renovação; exigir assinatura sem signatários é recusado, sem rascunho;
 * - tela Contratos: o contrato vem marcado e o painel não mostra os marcos de assinatura.
 *
 * Isolamento: cliente, contratos e o que nasce deles com prefixo próprio, apagados no fim.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Billing, Client, ClientProduct, Contract, ContractAmendment, DomainEvent } from "@/domain/types";

// Banco conectado: a cobrança nova nasce agendada (nenhuma chamada sai daqui: nenhuma cobrança do teste tem boleto).
vi.mock("@/server/integrations/billing-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/integrations/billing-provider")>()),
  billingProviderConnected: () => true,
}));

const { closeDocdb, docdb } = await import("@/server/docdb");
const { create, getById, list } = await import("@/server/db");
const { COLLECTIONS } = await import("@/domain/types");
const { addDaysKey } = await import("@/domain/readjustment");
const { applyAmendment, createAmendment } = await import("@/server/finance/amendments");
const { initialChargeStatus } = await import("@/server/finance/bank-emission");
const { billingDocId, dueIso, todayKey } = await import("@/server/finance/billing");
const { getContractsWorkspace } = await import("@/server/finance/workspace");

const RUN = `ca${Date.now().toString(36)}`;
const ACTOR = { id: `${RUN}_fin`, name: "Financeiro Teste" };
const CLIENT_ID = `${RUN}_cli`;
const TODAY = todayKey();
const START = "2020-09-11T12:00:00.000Z";
const item = (productId: string, monthlyValue: number) => ({ productId: `${RUN}_${productId}`, productName: `Produto ${productId}`, quantity: 1, setupValue: 0, monthlyValue, hardwareValue: 0, discountPct: 0 });

/** Contrato, produtos e `months` mensalidades (a 1ª vence em 10 dias), como a carga e o horizonte de cobranças deixam. */
async function prior(suffix: string, months = 3): Promise<Contract> {
  const id = `${RUN}_ct_${suffix}`;
  const items = [item("sistema", 100), item("fiscal", 43.99)];
  await create<Contract>(
    COLLECTIONS.contracts,
    {
      clientId: CLIENT_ID,
      number: `CT-${RUN}-${suffix}`,
      version: 1,
      status: "liberado",
      items,
      setupTotal: 0,
      monthlyTotal: 143.99,
      hardwareTotal: 0,
      billingDay: 5,
      recurrence: "mensal",
      termMonths: 0,
      startDate: START,
      releasedAt: START,
      signers: [],
      financialStatus: "aprovado",
      documentIds: [],
      paymentMethod: "boleto",
      origin: "anterior",
      legacyContractIds: ["44"],
    } as unknown as Omit<Contract, "id" | "organizationId" | "createdAt" | "updatedAt">,
    id,
  );
  for (const i of items) {
    await create<ClientProduct>(COLLECTIONS.clientProducts, { clientId: CLIENT_ID, contractId: id, productId: i.productId, productName: i.productName, quantity: 1, setupValue: 0, monthlyValue: i.monthlyValue, hardwareValue: 0, status: "ativo", startedAt: START } as never);
  }
  for (let n = 1; n <= months; n++) {
    const due = addDaysKey(TODAY, 10 + (n - 1) * 30);
    await create<Billing>(
      COLLECTIONS.billing,
      { clientId: CLIENT_ID, contractId: id, type: "mensalidade", competence: due.slice(0, 7), installment: n, amount: 143.99, dueDate: dueIso(due), status: "aberta", method: "boleto", chargeStatus: "aguardando_emissao_manual" } as never,
      billingDocId(id, "mensalidade", n),
    );
  }
  return (await getById<Contract>(COLLECTIONS.contracts, id))!;
}
const billingsOf = async (contractId: string) => (await list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", contractId]] })).sort((a, b) => a.id.localeCompare(b.id));

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  await create<Client>(COLLECTIONS.clients, { legalName: `Cosméticos ${RUN} LTDA`, tradeName: `Cosméticos ${RUN}`, document: "35176948000187", status: "ativo", email: `${RUN}@acme-teste.com.br`, mrr: 0, tags: [] } as never, CLIENT_ID);
});

afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.notifications where data->>'entityId' like ${`${RUN}%`} or data->>'entityId' like ${`cta_${RUN}%`}`;
  for (const table of ["contract_amendments", "billing", "contracts", "client_products", "events", "timeline_events"]) await sql`delete from ${sql(`interos.${table}`)} where data->>'clientId' = ${CLIENT_ID}`;
  await sql`delete from interos.clients where id = ${CLIENT_ID}`;
  await closeDocdb();
});

describe("contrato anterior ao INTEROS", () => {
  it("aditivo de preço sem assinatura: refaz as mensalidades em aberto, os produtos e o MRR; continua sem prazo final", async () => {
    const c = await prior("preco");
    await docdb.sql()`update interos.billing set data = data || '{"status":"paga"}' where id = ${billingDocId(c.id, "mensalidade", 1)}`;
    const a = await createAmendment({ contractId: c.id, effectiveFrom: TODAY, reason: "Novo preço combinado com o cliente", items: [item("sistema", 130), item("fiscal", 43.99)] }, ACTOR);
    // Sem signatários, o padrão é não exigir assinatura (num contrato assinado, mudar valores exigiria).
    expect(a).toMatchObject({ status: "rascunho", requiresSignature: false, signers: [] });
    await applyAmendment(a.id, ACTOR);

    const after = (await getById<Contract>(COLLECTIONS.contracts, c.id))!;
    expect(after).toMatchObject({ version: 2, status: "liberado", monthlyTotal: 173.99, termMonths: 0, origin: "anterior" });
    expect(after.endDate).toBeUndefined();

    // Com o banco conectado, a cobrança nova nasceria agendada; estas continuam esperando alguém conferir e emitir.
    expect(initialChargeStatus()).toBe("emissao_agendada");
    const billings = await billingsOf(c.id);
    expect(billings.find((b) => b.installment === 1)).toMatchObject({ status: "paga", amount: 143.99 });
    for (const n of [2, 3]) {
      const id = billingDocId(c.id, "mensalidade", n);
      const old = billings.find((b) => b.id === id)!;
      expect(old).toMatchObject({ status: "cancelada", amount: 143.99 });
      expect(billings.find((b) => b.id === `${id}_r2`)).toMatchObject({ status: "aberta", amount: 173.99, installment: n, competence: old.competence, dueDate: old.dueDate, method: "boleto", chargeStatus: "aguardando_emissao_manual" });
    }
    expect(billings).toHaveLength(5);

    const products = await list<ClientProduct>(COLLECTIONS.clientProducts, { where: [["contractId", "==", c.id]] });
    expect(products.map((p) => [p.productName, p.status, p.monthlyValue]).sort()).toEqual([["Produto fiscal", "ativo", 43.99], ["Produto sistema", "ativo", 130]]);
    expect((await getById<Client>(COLLECTIONS.clients, CLIENT_ID))!.mrr).toBe(173.99);
  });

  it("aditivo de condições: muda a forma de pagamento e liga o reajuste sem inventar prazo nem renovação", async () => {
    const c = await prior("condicoes", 1);
    const a = await createAmendment({ contractId: c.id, effectiveFrom: TODAY, reason: "Passa a pagar por Pix, com reajuste", conditions: { billingDay: 5, recurrence: "mensal", paymentMethod: "pix", readjustment: { type: "percentual", percent: 5 } } }, ACTOR);
    expect(a.requiresSignature).toBe(false);
    expect(Object.keys(a.changes).sort()).toEqual(["paymentMethod", "readjustment"]);
    await applyAmendment(a.id, ACTOR);
    const after = (await getById<Contract>(COLLECTIONS.contracts, c.id))!;
    expect(after).toMatchObject({ termMonths: 0, paymentMethod: "pix", readjustment: { type: "percentual", percent: 5 } });
    for (const field of ["endDate", "autoRenew", "renewalTermMonths"]) expect(after, field).not.toHaveProperty(field);
  });

  it("exigir assinatura sem signatários é recusado, sem deixar aditivo em rascunho", async () => {
    const c = await prior("assina", 1);
    await expect(createAmendment({ contractId: c.id, effectiveFrom: TODAY, reason: "Novo preço combinado", requiresSignature: true, items: [item("sistema", 200)] }, ACTOR)).rejects.toThrow(/não tem signatários no INTEROS/);
    expect(await list<ContractAmendment>(COLLECTIONS.contractAmendments, { where: [["contractId", "==", c.id]] })).toEqual([]);
  });

  it("tela Contratos: linha marcada e painel com a nota, sem envio, visualização e assinatura na linha do tempo", async () => {
    const c = await prior("tela", 1);
    const ws = await getContractsWorkspace({ clientId: CLIENT_ID }, c.id);
    expect(ws.rows.find((r) => r.id === c.id)).toMatchObject({ prior: true, signersTotal: 0 });
    expect(ws.selected).toMatchObject({ id: c.id, prior: { legacyNumbers: ["44"] }, summary: { prior: true, termMonths: 0 } });
    expect(ws.selected!.milestones.map((m) => m.key)).toEqual(["criado", "cobranca", "pagamento"]);
    expect(ws.selected!.milestones[0].label).toBe("Contrato trazido do sistema antigo");
  });

  it("o histórico registra o aditivo aplicado e as cobranças refeitas", async () => {
    const events = await list<DomainEvent>(COLLECTIONS.events, { where: [["clientId", "==", CLIENT_ID]] });
    expect(events.some((e) => e.type === "contract.updated" && e.title.includes(`CT-${RUN}-preco`))).toBe(true);
    expect(events.some((e) => e.type === "billing.created" && e.description?.includes("2 mensalidade(s) em aberto cancelada(s)"))).toBe(true);
  });
});
