/**
 * Agendador das varreduras: as de horário próprio (`ownTime`) são mensagens para gente de fora. A rodada geral (às 6h, ou
 * pelo botão "Executar varreduras agora") nunca as dispara: só a entrada delas em vercel.json.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SWEEP_DEFINITIONS, SWEEP_KEYS, type SweepKey } from "@/server/automations/schemas";

const ran: SweepKey[] = [];
let setting: { value: { automacoes: Record<string, object> } };
vi.mock("@/server/db", () => ({ list: async () => [], col: () => ({}), nowIso: () => new Date().toISOString() }));
vi.mock("@/server/automations/sweeps", async () => {
  const { SWEEP_KEYS: keys } = await import("@/server/automations/schemas");
  return {
    LEGACY_LAST_RUN_FIELDS: {},
    SWEEPS: Object.fromEntries(keys.map((key) => [key, async () => (ran.push(key), { summary: "feito" })])),
    readSweepsSetting: async () => setting,
    mergeSweepsSetting: async (patch: { automacoes: Record<string, object> }) => {
      for (const [key, state] of Object.entries(patch.automacoes)) setting.value.automacoes[key] = { ...setting.value.automacoes[key], ...state };
    },
  };
});

import { GET } from "@/app/api/cron/avisos-app/route";
import { runSweeps } from "@/server/automations/scheduler";

const OWN_TIME = SWEEP_KEYS.filter((key) => SWEEP_DEFINITIONS[key].ownTime);

beforeEach(() => {
  ran.length = 0;
  setting = { value: { automacoes: {} } };
});

describe("varreduras de horário próprio", () => {
  it("a rodada geral faz todas as outras, e nunca essas, nem a pedida pelo botão", async () => {
    expect(OWN_TIME).toEqual(["avisos_app"]);
    await runSweeps();
    expect(ran).toEqual(SWEEP_KEYS.filter((key) => !OWN_TIME.includes(key)));
    ran.length = 0;
    await runSweeps({ force: true });
    expect(ran).not.toContain("avisos_app");
    expect(ran).toHaveLength(SWEEP_KEYS.length - OWN_TIME.length);
  });

  it("a rota delas roda só elas, uma vez por dia, com o segredo do agendador", async () => {
    const call = (headers: Record<string, string>) => GET(new Request("https://interos.example/api/cron/avisos-app", { headers }));
    vi.stubEnv("CRON_SECRET", "segredo");
    expect((await call({})).status).toBe(401);
    expect(ran).toEqual([]);
    expect((await call({ authorization: "Bearer segredo" })).status).toBe(200);
    expect(ran).toEqual(["avisos_app"]);
    // A segunda chamada do dia (repetição da Vercel) não manda de novo.
    expect((await call({ authorization: "Bearer segredo" })).status).toBe(200);
    expect(ran).toEqual(["avisos_app"]);
    vi.unstubAllEnvs();
  });

  it("vercel.json as agenda para as 9h de Brasília", () => {
    const { crons } = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(crons).toContainEqual({ path: "/api/cron/avisos-app", schedule: "0 12 * * *" });
  });
});
