/**
 * Recálculo da saúde no banco (npm run test:db): nota repetida atualiza o último registro do histórico, nota nova cria
 * outro; cliente e conta de CS só são gravados quando algo muda; e uma rodada interrompida não perde aviso.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { create, getById, list, update } from "@/server/db";
import { closeDocdb, docdb } from "@/server/docdb";
import { COLLECTIONS, type Billing, type Client, type CsAccount, type DomainEvent, type HealthScore } from "@/domain/types";

/** Liga uma queda ao emitir o aviso do cliente informado. */
const crash = vi.hoisted(() => ({ on: "" }));
vi.mock("@/server/events", async (original) => {
  const real = await original<typeof import("@/server/events")>();
  return {
    ...real,
    emitEvent: (input: Parameters<typeof real.emitEvent>[0]) => (crash.on && input.clientId === crash.on ? Promise.reject(new Error("queda no meio da rodada")) : real.emitEvent(input)),
  };
});

const { recalculateAllHealth, recalculateClientHealth } = await import("@/server/cs/service");

const RUN = `saude${Date.now().toString(36)}`;
const [A, B, C] = ["a", "b", "c"].map((k) => `${RUN}_${k}`);
const ACCOUNT = `${RUN}_conta`;
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

const sweep = () => recalculateAllHealth(undefined, { include: (c) => c.id.startsWith(RUN) });
const recordsOf = async (clientId: string) => (await list<HealthScore>(COLLECTIONS.healthScores, { where: [["clientId", "==", clientId]] })).sort((a, b) => a.computedAt.localeCompare(b.computedAt));
const clientOf = async (id: string) => (await getById<Client>(COLLECTIONS.clients, id))!;
const noticesOf = async (clientId: string) => (await list<DomainEvent>(COLLECTIONS.events, { where: [["clientId", "==", clientId]] })).filter((e) => e.type === "customer.health_changed").map((e) => [e.payload?.from, e.payload?.to]);
/** Cobrança muito vencida: o fator financeiro vai a zero e o cliente sai de saudável. */
const overdue = (clientId: string) =>
  create<Billing>(COLLECTIONS.billing, { clientId, contractId: `${clientId}_ct`, type: "mensalidade", competence: ago(90).slice(0, 7), amount: 5000, status: "aberta", dueDate: ago(90) }, `${clientId}_cob`);

beforeAll(async () => {
  for (const id of [A, B, C]) {
    await create<Client>(COLLECTIONS.clients, { tradeName: `Cliente ${id}`, legalName: `Cliente ${id}`, status: "ativo", mrr: 100, lastInteractionAt: ago(1) } as Parameters<typeof create<Client>>[1], id);
  }
  await create<CsAccount>(COLLECTIONS.csAccounts, { clientId: B, ownerId: "ninguem", adoptionPct: 50, riskLevel: "saudavel", riskReasons: ["Reclamou do prazo"] }, ACCOUNT);
});

afterAll(async () => {
  for (const table of ["health_scores", "events", "timeline_events", "billing", "cs_accounts", "tasks", "notifications", "success_plans"]) {
    await docdb.sql().unsafe(`delete from interos.${table} where data->>'clientId' like $1`, [`${RUN}%`]);
  }
  await docdb.sql()`delete from interos.clients where id like ${RUN + "%"}`;
  await closeDocdb();
});

describe("histórico da saúde", () => {
  it("o primeiro cálculo cria um registro por cliente, sem aviso para quem está saudável", async () => {
    expect(await sweep()).toMatchObject({ count: 3, changed: 3, risk: 0 });
    for (const id of [A, B, C]) {
      const [record, ...rest] = await recordsOf(id);
      expect(rest).toEqual([]);
      expect(record).toMatchObject({ score: 83, level: "saudavel" });
      expect(record.since).toBeUndefined();
      expect(await clientOf(id)).toMatchObject({ healthScore: 83, healthLevel: "saudavel" });
      expect(await noticesOf(id)).toEqual([]);
    }
  });

  it("nota repetida atualiza o mesmo registro e não toca no cliente nem na conta de CS", async () => {
    const [first] = await recordsOf(A);
    const client = await clientOf(A);
    const account = await getById<CsAccount>(COLLECTIONS.csAccounts, ACCOUNT);
    expect(await sweep()).toMatchObject({ count: 3, changed: 0 });
    await recalculateClientHealth(A);
    const records = await recordsOf(A);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ id: first.id, since: first.computedAt, createdAt: first.createdAt, createdBy: first.createdBy });
    expect(records[0].computedAt > first.computedAt).toBe(true);
    expect(await clientOf(A)).toEqual(client);
    expect(await getById<CsAccount>(COLLECTIONS.csAccounts, ACCOUNT)).toEqual(account);
  });

  it("registros antigos, um por dia, ficam como estão: só o último é atualizado", async () => {
    const { score, level, factors } = (await recordsOf(C))[0];
    for (const d of [5, 4, 3]) await create<HealthScore>(COLLECTIONS.healthScores, { clientId: C, score, level, factors, computedAt: ago(d) }, `${C}_antigo${d}`);
    const before = await recordsOf(C);
    await sweep();
    const after = await recordsOf(C);
    expect(after).toHaveLength(4);
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
    expect(after[3].id).toBe(before[3].id);
  });

  it("nota nova no mesmo nível cria outro registro e atualiza o cliente, sem aviso", async () => {
    await update<Client>(COLLECTIONS.clients, A, { lastInteractionAt: ago(25) });
    expect(await recalculateClientHealth(A)).toMatchObject({ previousScore: 83, previousLevel: "saudavel", level: "saudavel", changed: false });
    const [old, now] = await recordsOf(A);
    expect(old.score).toBe(83);
    expect(now.score).toBeLessThan(83);
    expect(now.since).toBeUndefined();
    expect((await clientOf(A)).healthScore).toBe(now.score);
    expect(await noticesOf(A)).toEqual([]);
  });

  it("rodada interrompida: quem faltou continua com o nível antigo e é avisado na próxima, uma vez só", async () => {
    for (const id of [B, C]) await overdue(id);
    crash.on = B;
    await expect(sweep()).rejects.toThrow("queda no meio da rodada");
    // B caiu depois de gravado; C, que vinha depois, não foi tocado.
    expect((await clientOf(C)).healthLevel).toBe("saudavel");
    crash.on = "";
    expect(await sweep()).toMatchObject({ count: 3, changed: 1 });
    expect((await clientOf(C)).healthLevel).toBe("atencao");
    expect(await noticesOf(C)).toEqual([["saudavel", "atencao"]]);
    expect(await sweep()).toMatchObject({ changed: 0 });
    expect(await noticesOf(C)).toHaveLength(1);
    expect((await recordsOf(C)).at(-1)).toMatchObject({ level: "atencao" });
  });

  it("os motivos do cálculo entram na conta de CS e os escritos à mão continuam", async () => {
    const account = (await getById<CsAccount>(COLLECTIONS.csAccounts, ACCOUNT))!;
    expect(account.riskLevel).toBe("atencao");
    expect(account.riskReasons).toHaveLength(2);
    expect(account.riskReasons[0]).toMatch(/^Financeiro: 1 cobrança vencida/);
    expect(account.riskReasons[1]).toBe("Reclamou do prazo");
  });
});
