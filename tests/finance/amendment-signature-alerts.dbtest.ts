/**
 * Aditivo que já vale e segue sem a assinatura do cliente (etapa 2b-2 da seção 22.1 de docs/central-de-produtos.md), no
 * banco (npm run test:db): a varredura diária `contratos_alertas` (contractAlerts) cria UMA tarefa de follow-up para o
 * vendedor depois de N dias (padrão 7) desde o envio para assinatura.
 * - dentro do prazo, assinado ou de contrato cancelado: nada;
 * - o vendedor do contrato; sem ele, o dono comercial do cliente;
 * - rodar de novo não repete a tarefa (nem depois de concluída);
 * - a ficha do cliente (Cliente 360º) recebe só os aditivos pendentes, sem valores nem retratos do contrato.
 *
 * Isolamento: clientes, usuários, contratos, aditivos e tarefas com prefixo próprio, apagados no fim. A varredura é
 * global: as conferências olham só as tarefas dos clientes deste teste.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docdb } from "@/server/docdb";
import { create, list, update } from "@/server/db";
import { COLLECTIONS, type Client, type Contract, type ContractAmendment, type Task, type User } from "@/domain/types";
import { contractAlerts } from "@/server/finance/alerts";
import { formatDateKey } from "@/lib/format";
import { getClient360 } from "@/server/clients/queries";
import { ALL_CLIENT_SECTIONS } from "@/components/clients/access-model";

const RUN = `asa${Date.now().toString(36)}`;
const CLIENT = `${RUN}_cli`;
const CLIENTS = [CLIENT];
const SELLER_A = `${RUN}_vendedora`;
const SELLER_B = `${RUN}_dono`;
const USERS = [SELLER_A, SELLER_B];
const CONTRACT_SOLD = `${RUN}_ct1`;
const CONTRACT_OWNER = `${RUN}_ct2`;
const CONTRACT_CANCELLED = `${RUN}_ct3`;
const NOW = new Date();
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const SIGNER = { name: "Carla Cliente", email: `carla.${RUN}@cliente-teste.com.br`, role: "Sócia" };

const ourTasks = async () => (await list<Task>(COLLECTIONS.tasks, { where: [["clientId", "==", CLIENT]] })).filter((t) => t.title.startsWith("Assinatura do aditivo"));

async function contract(id: string, status: Contract["status"], sellerId?: string) {
  await create<Contract>(
    COLLECTIONS.contracts,
    { clientId: CLIENT, number: `CT-${id}`, version: 2, status, sellerId, items: [], setupTotal: 0, monthlyTotal: 300, hardwareTotal: 0, billingDay: 10, recurrence: "mensal", termMonths: 12, paymentMethod: "boleto", signers: [{ ...SIGNER, status: "assinado" }], financialStatus: "aprovado", documentIds: [] } as never,
    id,
  );
}

/** Aditivo aplicado antes da assinatura (como o da etapa 2b-1), enviado para assinatura há `sentDaysAgo` dias. */
async function amendment(contractId: string, seq: number, sentDaysAgo: number, extra: Partial<ContractAmendment> = {}) {
  const id = `${contractId}_a${seq}`;
  await create<ContractAmendment>(
    COLLECTIONS.contractAmendments,
    {
      number: `CT-${contractId}-A0${seq}`,
      contractId,
      clientId: CLIENT,
      kind: "itens",
      status: "aplicado",
      effectiveFrom: daysAgo(sentDaysAgo).slice(0, 10),
      reason: "Módulo ligado no ERP (teste)",
      requiresSignature: true,
      before: {},
      after: {},
      changes: {},
      signers: [{ ...SIGNER, status: "pendente" }],
      documentHash: `sha256:${RUN}${seq}`,
      sentAt: daysAgo(sentDaysAgo),
      appliedAt: daysAgo(sentDaysAgo),
      appliedBeforeSignature: true,
      source: "erp",
      erpChangeId: `${RUN}_chg${seq}`,
      ...extra,
    } as never,
    id,
  );
  return id;
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  for (const [id, name] of [
    [SELLER_A, "Vera Vendedora"],
    [SELLER_B, "Davi Dono"],
  ]) {
    await create<User>(COLLECTIONS.users, { name, email: `${id}@teste.local`, role: "vendas", departmentId: "vendas", active: true } as never, id);
  }
  await create<Client>(COLLECTIONS.clients, { legalName: "Loja Aditivo Teste", tradeName: "Loja Aditivo", status: "ativo", address: {}, mrr: 0, tags: [], ownerSalesId: SELLER_B } as never, CLIENT);
  await contract(CONTRACT_SOLD, "liberado", SELLER_A);
  await contract(CONTRACT_OWNER, "liberado");
  await contract(CONTRACT_CANCELLED, "cancelado", SELLER_A);
  await amendment(CONTRACT_SOLD, 1, 10); // vencido: vira tarefa da vendedora
  await amendment(CONTRACT_SOLD, 2, 3); // dentro do prazo
  await amendment(CONTRACT_SOLD, 3, 12, { signedAt: daysAgo(1), signers: [{ ...SIGNER, status: "assinado" }] }); // já assinado
  await amendment(CONTRACT_OWNER, 1, 8); // contrato sem vendedor: dono comercial do cliente
  await amendment(CONTRACT_CANCELLED, 1, 20); // contrato cancelado
});

afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.notifications where data->>'entityId' in (select id from interos.tasks where data->>'clientId' = any(${CLIENTS}))`;
  await sql`delete from interos.notifications where data->>'userId' = any(${USERS})`;
  await sql`delete from interos.tasks where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.events where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.timeline_events where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.contract_amendments where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.contracts where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.clients where id = any(${CLIENTS})`;
  await sql`delete from interos.users where id = any(${USERS})`;
});

describe("aditivo que já vale sem a assinatura do cliente", () => {
  it("depois de 7 dias vira uma tarefa para o vendedor (só os vencidos, assinado e cancelado ficam de fora)", async () => {
    const r = await contractAlerts(NOW);
    expect(r.amendmentsAwaitingSignature).toBeGreaterThanOrEqual(2);
    const tasks = await ourTasks();
    expect(tasks.map((t) => t.title).sort()).toEqual([`Assinatura do aditivo: Loja Aditivo (CT-${CONTRACT_SOLD}-A01)`, `Assinatura do aditivo: Loja Aditivo (CT-${CONTRACT_OWNER}-A01)`]);

    const sold = tasks.find((t) => t.processId === CONTRACT_SOLD)!;
    expect(sold.assigneeId).toBe(SELLER_A);
    expect(sold).toMatchObject({ departmentId: "vendas", processType: "contract", origin: "automacao", priority: "alta" });
    expect(sold.tags).toEqual(expect.arrayContaining(["aditivo", "assinatura", "follow-up"]));
    expect(sold.description).toContain("há 10 dia(s)");
    expect(sold.description).toContain("(módulo ligado no ERP) foi aplicado em");
    expect(sold.description).toContain(`vale a partir de ${formatDateKey(daysAgo(10).slice(0, 10))}`);
    expect(sold.description).toContain("Pendentes: Carla Cliente");
    // Tarefa do vendedor: sem valores.
    expect(sold.description).not.toMatch(/R\$/);

    const owner = tasks.find((t) => t.processId === CONTRACT_OWNER)!;
    expect(owner.assigneeId).toBe(SELLER_B);
  });

  it("rodar de novo não repete a tarefa, nem depois de concluída", async () => {
    const [first] = await ourTasks();
    await update<Task>(COLLECTIONS.tasks, first.id, { status: "concluida", completedAt: new Date().toISOString() });
    const r = await contractAlerts(NOW);
    expect(await ourTasks()).toHaveLength(2);
    expect(r.amendmentFollowupTasks).toBe(0);
  });

  it("o prazo conta do envio para assinatura: o aditivo de 3 dias vira tarefa só quando passa de 7", async () => {
    await contractAlerts(new Date(NOW.getTime() + 5 * 86_400_000));
    const titles = (await ourTasks()).map((t) => t.title);
    expect(titles).toHaveLength(3);
    expect(titles).toContain(`Assinatura do aditivo: Loja Aditivo (CT-${CONTRACT_SOLD}-A02)`);
  });

  it("a ficha do cliente recebe só os aditivos que já valem sem assinatura, sem valores", async () => {
    const view = await getClient360(CLIENT);
    const pending = view!.amendmentsAwaitingSignature;
    expect(pending.map((a) => a.number).sort()).toEqual([`CT-${CONTRACT_SOLD}-A01`, `CT-${CONTRACT_SOLD}-A02`, `CT-${CONTRACT_OWNER}-A01`].sort());
    for (const a of pending) expect(Object.keys(a).sort()).toEqual(["contractId", "id", "number", "pendingSigners", "since"]);
    expect(pending.find((a) => a.number === `CT-${CONTRACT_SOLD}-A01`)).toMatchObject({ contractId: CONTRACT_SOLD, pendingSigners: 1, since: daysAgo(10) });
    // Sem a seção Financeiro, nada é lido.
    const denied = await getClient360(CLIENT, { sections: { ...ALL_CLIENT_SECTIONS, financeiro: false } });
    expect(denied!.amendmentsAwaitingSignature).toEqual([]);
  });
});
