/** Ações em lote do Financeiro (regras puras): quem pode ser marcado, limite do pedido e quando o lote para sozinho. */
import { describe, expect, it, vi } from "vitest";
import { BULK_LIMIT, bulkEmissionCandidate } from "@/domain/billing-emission";
import { runBulk } from "@/components/finance/bulk-run";
import { bulkBillingsSchema } from "@/server/finance/schemas";

describe("cobrança que pode ir ao lote", () => {
  const base = { status: "aberta", amount: 290, chargeStatus: "emissao_agendada" } as const;
  it("agendada ou aguardando emissão manual, sem boleto e ainda não vencida", () => {
    expect(bulkEmissionCandidate(base, 10)).toBe(true);
    expect(bulkEmissionCandidate({ ...base, chargeStatus: "aguardando_emissao_manual" }, 0)).toBe(true);
  });
  it.each([
    ["vencida", { status: "vencida" as const }, -1],
    ["paga", { status: "paga" as const }, 10],
    ["cancelada", { status: "cancelada" as const }, 10],
    ["com boleto", { externalId: "123" }, 10],
    ["em dúvida", { emissionUncertain: true }, 10],
    ["emitindo", { emissionClaimedAt: "2026-12-22T10:00:00.000Z" }, 10],
    ["sem valor", { amount: 0 }, 10],
  ])("%s não entra", (_label, patch, days) => {
    expect(bulkEmissionCandidate({ ...base, ...patch }, days)).toBe(false);
  });
});

it("o pedido do lote tira repetidos e tem limite", () => {
  expect(bulkBillingsSchema.parse({ billingIds: ["a", "a", "b"] }).billingIds).toEqual(["a", "b"]);
  expect(bulkBillingsSchema.safeParse({ billingIds: [] }).success).toBe(false);
  expect(bulkBillingsSchema.safeParse({ billingIds: Array.from({ length: BULK_LIMIT + 1 }, (_, i) => `b${i}`) }).success).toBe(false);
});

describe("runBulk", () => {
  const ok = { tone: "ok" as const, message: "feito" };
  const refused = { tone: "erro" as const, message: "recusado", refused: true };

  it("um por vez, na ordem; a recusa de um não impede os outros", async () => {
    let running = 0;
    const one = vi.fn(async (id: string) => {
      expect(++running).toBe(1);
      await Promise.resolve();
      running--;
      return id === "b" ? refused : ok;
    });
    const r = await runBulk(["a", "b", "c"], one);
    expect(r.results.map((x) => [x.id, x.tone])).toEqual([["a", "ok"], ["b", "erro"], ["c", "ok"]]);
    expect(r.note).toBeNull();
  });
  it("para na dúvida: as seguintes não vão ao banco", async () => {
    const one = vi.fn(async () => ({ tone: "atencao" as const, message: "dúvida", stop: "parou" }));
    const r = await runBulk(["a", "b"], one);
    expect(one).toHaveBeenCalledTimes(1);
    expect(r.note).toBe("parou");
  });
  it("para quando a conexão cai, sem dizer que falhou", async () => {
    const one = vi.fn(async () => Promise.reject(new Error("rede")));
    const r = await runBulk(["a", "b"], one);
    expect(one).toHaveBeenCalledTimes(1);
    expect(r.results[0]).toMatchObject({ tone: "atencao" });
    expect(r.note).toMatch(/conexão caiu/);
  });
  it("para depois de 3 recusas seguidas; uma emitida no meio zera a conta", async () => {
    const seq = [refused, refused, ok, refused, refused, refused, ok];
    const r = await runBulk(["1", "2", "3", "4", "5", "6", "7"], async (id) => seq[Number(id) - 1]);
    expect(r.results).toHaveLength(6);
    expect(r.note).toMatch(/3 seguidas não foram feitas/);
  });
  it("«Parar» termina o item em andamento e não começa outro", async () => {
    let stop = false;
    const r = await runBulk(["a", "b"], async () => { stop = true; return ok; }, { stopped: () => stop });
    expect(r.results.map((x) => x.id)).toEqual(["a"]);
    expect(r.note).toMatch(/Você parou/);
  });
});
