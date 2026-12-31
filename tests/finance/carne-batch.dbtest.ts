/**
 * Tela «Carnês» no banco de dados (npm run test:db), com um provedor de cobrança de mentira (nada sai para a rede): a
 * fila emite sozinha, retoma o que ficou no meio sem repetir boleto, um cliente com problema não segura os outros, e a
 * lista mostra o que está pronto, impresso ou parado.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Billing, Client, Contract, CurrentUser, Notification, Settings } from "@/domain/types";

const bank = vi.hoisted(() => ({ charged: [] as string[], refuse: new Set<string>(), doubt: false, delay: 0, blocker: null as string | null }));
vi.mock("@/server/integrations/billing-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/integrations/billing-provider")>();
  const provider = {
    name: "bradesco",
    blocker: async () => bank.blocker,
    createCharge: async (billing: { id: string; clientId: string }) => {
      if (bank.delay) await new Promise((r) => setTimeout(r, bank.delay));
      if (bank.refuse.has(billing.clientId)) throw new Error("CEP do pagador inválido");
      if (bank.doubt) throw new actual.ChargeUncertainError("Sem resposta do banco");
      bank.charged.push(billing.id);
      const nossoNumero = String(72_000_000_000 + bank.charged.length);
      return { provider: "bradesco", externalId: nossoNumero, status: "pendente" as const, boleto: { linhaDigitavel: `23793 ${nossoNumero}`, nossoNumero, codigoBarras: `2379${nossoNumero}`, banco: "Bradesco", emitidoEm: new Date().toISOString() } };
    },
    chargeProblems: async (items: unknown[]) => items.map(() => ({ billing: [], clientMissing: [] })),
    getChargeStatus: async () => "pendente" as const,
    cancelCharge: async () => ({ ok: true }),
    handleWebhook: async () => ({ handled: false, billingIds: [], message: "" }),
  };
  return { ...actual, billingProviderConnected: () => true, getBillingProvider: () => provider };
});
vi.mock("@/server/auth/scope", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/server/auth/scope")>()), resolveDataScope: async () => ({ kind: "empresa", userIds: null, departmentKeys: null }) }));

const { create, getById, list, update } = await import("@/server/db");
const { docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { addDaysKey } = await import("@/domain/readjustment");
const { carneScreen, clearCarneQueue, continueCarne, pauseCarneQueue, previewCarneBatch, queueCarnes, resumeCarneQueue, runCarneQueue, setCarnePrinted } = await import("@/server/finance/carne-batch");
const { undoCarne } = await import("@/server/finance/carne");
const { dueIso, todayKey } = await import("@/server/finance/billing");

const RUN = `cl${Date.now().toString(36)}`;
const USER = { id: `${RUN}_fin`, name: "Financeiro Teste", role: "admin", isAdmin: true, isManager: true, departmentId: "financeiro" } as unknown as CurrentUser;
const QUEUE = "setting_carnes_em_lote";
const contractId = (n: number) => `${RUN}_ct${n}`;
const clientId = (n: number) => `${RUN}_cli${n}`;
const sheetsOf = async (n: number) => (await list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", contractId(n)]] })).sort((a, b) => a.installment! - b.installment!);
const rowOf = async (n: number) => (await carneScreen(USER)).carnes.filter((c) => c.contractId === contractId(n));
const queue = async () => (await getById<Settings>(COLLECTIONS.settings, QUEUE))?.value as { pending?: { contractId: string }[]; lease?: unknown; paused?: { reason: string } } | undefined;
const ask = async (...ns: number[]) => {
  const p = await previewCarneBatch(USER, { contractIds: ns.map(contractId), months: 3 });
  return queueCarnes(USER, { items: p.items.filter((i) => !i.problem).map((i) => ({ contractId: i.contractId, start: i.start })), months: 3 });
};

async function addContract(n: number, extra: Partial<Billing> = {}) {
  await create<Client>(COLLECTIONS.clients, { legalName: `Lote ${n} ${RUN} LTDA`, tradeName: `Lote ${n} ${RUN}`, status: "ativo", mrr: 0, tags: [] } as never, clientId(n));
  await create<Contract>(COLLECTIONS.contracts, { clientId: clientId(n), number: `CT-${RUN}-${n}`, version: 1, status: "liberado", items: [], setupTotal: 0, monthlyTotal: 100, hardwareTotal: 0, billingDay: 5, recurrence: "mensal", termMonths: 0, signers: [], financialStatus: "aprovado", documentIds: [], createdBy: USER.id, ownerId: USER.id } as never, contractId(n));
  const due = addDaysKey(todayKey(), 10);
  await create<Billing>(COLLECTIONS.billing, { clientId: clientId(n), contractId: contractId(n), type: "mensalidade", competence: due.slice(0, 7), installment: 1, amount: 100, dueDate: dueIso(due), status: "aberta", chargeStatus: "emissao_agendada", ...extra } as never, `${contractId(n)}_b1`);
}

let before: Settings["value"] | undefined;
beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  before = (await getById<Settings>(COLLECTIONS.settings, QUEUE))?.value;
});
beforeEach(async () => {
  Object.assign(bank, { charged: [], refuse: new Set(), doubt: false, delay: 0, blocker: null });
  if (await getById<Settings>(COLLECTIONS.settings, QUEUE)) await update<Settings>(COLLECTIONS.settings, QUEUE, { value: {} });
});
afterAll(async () => {
  const sql = docdb.sql();
  const mine = `${RUN}%`;
  await sql`delete from interos.notifications where data->>'userId' like ${mine} or data->>'entityId' like ${mine}`;
  for (const table of ["events", "timeline_events", "billing", "contracts"]) await sql`delete from interos.${sql(table)} where data->>'clientId' like ${mine}`;
  await sql`delete from interos.clients where id like ${mine}`;
  if (before) await update<Settings>(COLLECTIONS.settings, QUEUE, { value: before });
  else await sql`delete from interos.settings where id = ${QUEUE}`;
});

describe("carnês em lote", () => {
  it("gera para vários: a rodada monta e emite tudo sem a tela, avisa no fim, e o banco recebe cada folha uma vez", async () => {
    await Promise.all([1, 2].map((n) => addContract(n)));
    expect(await ask(1, 2)).toEqual({ queued: 2 });
    expect((await rowOf(1))[0]).toMatchObject({ situation: "emitindo", sheets: 3 });
    // Duas rodadas juntas (tela e agendador): só uma emite.
    const notes = await Promise.all([runCarneQueue(60_000), runCarneQueue(60_000)]);
    expect(notes).toContain("fila concluída");
    expect(bank.charged).toHaveLength(6);
    expect(new Set(bank.charged).size).toBe(6);
    for (const n of [1, 2]) expect(await rowOf(n)).toMatchObject([{ situation: "pronto", sheets: 3, missing: 0, amount: 300 }]);
    const notices = await list<Notification>(COLLECTIONS.notifications, { where: [["userId", "==", USER.id]] });
    expect(notices.map((n) => n.title)).toContain("2 carnês prontos para imprimir");
    expect((await previewCarneBatch(USER, { contractIds: [contractId(1)], months: 3 })).items[0].problem).toContain("Já tem carnê");
  });

  it("começa no primeiro mês ainda não enviado pelo WhatsApp, ou no mês pedido", async () => {
    await addContract(3, { boleto: { nossoNumero: "9", linhaDigitavel: "1", emitidoEm: new Date().toISOString() }, boletoSend: { via: "meta", status: "lida", ref: "9", at: new Date().toISOString(), by: USER.id } } as never);
    expect((await previewCarneBatch(USER, { contractIds: [contractId(3)], months: 3 })).items[0]).toMatchObject({ start: 2, sheets: 3, toEmit: 3 });
    await addContract(4);
    const month = (await sheetsOf(4))[0].dueDate.slice(0, 7);
    expect((await previewCarneBatch(USER, { contractIds: [contractId(4)], months: 3, month })).items[0]).toMatchObject({ start: 1 });
    expect((await previewCarneBatch(USER, { contractIds: [contractId(4)], months: 3, month: "2099-01" })).items[0].problem).toContain("comece antes");
  });

  it("recusa de um cliente não segura o outro; corrigido o motivo, «Emitir o que falta» completa", async () => {
    await Promise.all([5, 6].map((n) => addContract(n)));
    bank.refuse.add(clientId(5));
    await ask(5, 6);
    await runCarneQueue(60_000);
    expect(await rowOf(6)).toMatchObject([{ situation: "pronto" }]);
    const [stuck] = await rowOf(5);
    expect(stuck).toMatchObject({ situation: "problema", missing: 3 });
    expect(stuck.note).toContain("CEP do pagador inválido");
    bank.refuse.clear();
    await continueCarne(contractId(5), stuck.carneId!, USER);
    await runCarneQueue(60_000);
    expect(await rowOf(5)).toMatchObject([{ situation: "pronto", id: stuck.id }]);
  });

  it("parou no meio: a próxima rodada retoma o mesmo carnê sem repetir boleto", async () => {
    await addContract(7);
    await ask(7);
    bank.delay = 400;
    const run = runCarneQueue(60_000);
    await vi.waitFor(() => expect(bank.charged.length).toBeGreaterThan(0), { timeout: 10_000, interval: 20 });
    await pauseCarneQueue(USER);
    await run;
    expect(bank.charged.length).toBeLessThan(3);
    expect(await runCarneQueue(60_000)).toBe("1 na fila · parada");
    await resumeCarneQueue();
    bank.delay = 0;
    await runCarneQueue(60_000);
    expect(bank.charged).toHaveLength(3);
    expect(new Set(bank.charged).size).toBe(3);
    const sheets = await sheetsOf(7);
    expect(sheets).toHaveLength(3);
    expect(new Set(sheets.map((b) => b.carne?.id)).size).toBe(1);
  });

  it("carnê desfeito enquanto espera não é montado de novo, e «Cancelar o que falta» esvazia a fila", async () => {
    await addContract(8);
    bank.refuse.add(clientId(8));
    await ask(8);
    await runCarneQueue(60_000);
    const [row] = await rowOf(8);
    bank.refuse.clear();
    await continueCarne(contractId(8), row.carneId!, USER);
    await undoCarne(contractId(8), row.carneId!, USER);
    await runCarneQueue(60_000);
    expect(bank.charged).toEqual([]);
    expect(await rowOf(8)).toEqual([]);
    await ask(8);
    await clearCarneQueue();
    expect(await runCarneQueue(60_000)).toBe("nada na fila");
  });

  it("dúvida do banco em dois clientes para a fila; banco sem certificado deixa tudo esperando", async () => {
    await Promise.all([9, 10, 11, 12, 13, 14].map((n) => addContract(n)));
    await ask(9, 10, 11, 12, 13, 14);
    bank.blocker = "Certificado vencido";
    expect(await runCarneQueue(60_000)).toBe("6 na fila · Certificado vencido");
    bank.blocker = null;
    bank.doubt = true;
    await runCarneQueue(60_000);
    const state = await queue();
    expect(state?.paused?.reason).toContain("Net Empresa");
    expect(state?.pending!.length).toBeGreaterThan(0);
    expect(state?.lease).toBeNull();
    await clearCarneQueue();
  });

  it("cobrança para emissão manual fica de fora e vai para a página do contrato", async () => {
    await addContract(15, { chargeStatus: "aguardando_emissao_manual" });
    expect((await previewCarneBatch(USER, { contractIds: [contractId(15)], months: 3 })).items[0].problem).toContain("Net Empresa");
    // Mesmo pulando a prévia: nada é emitido, e o motivo aparece na lista.
    await queueCarnes(USER, { items: [{ contractId: contractId(15), start: 1 }], months: 3 });
    await runCarneQueue(60_000);
    expect(bank.charged).toEqual([]);
    expect(await sheetsOf(15)).toHaveLength(1);
    expect((await rowOf(15))[0]).toMatchObject({ situation: "problema", note: expect.stringContaining("Net Empresa") });
  });

  it("marca e desmarca como impresso; sem todos os boletos, não marca", async () => {
    const [ready] = await rowOf(1);
    await setCarnePrinted(ready.contractId, ready.carneId!, true, USER);
    expect((await rowOf(1))[0]).toMatchObject({ situation: "impresso", printedByName: USER.name });
    await setCarnePrinted(ready.contractId, ready.carneId!, false, USER);
    expect((await rowOf(1))[0]).toMatchObject({ situation: "pronto" });
    const missing = (await sheetsOf(1))[2];
    await docdb.sql()`update interos.billing set data = data - 'boleto' - 'externalId' where id = ${missing.id}`;
    await expect(setCarnePrinted(ready.contractId, ready.carneId!, true, USER)).rejects.toThrow("não está pronto");
  });
});
