/**
 * Leitura do estado da empresa no ERP (readErpState, src/server/erp/changes.ts): a licença v2 primeiro e o runtime v1
 * depois dela, nunca ao mesmo tempo.
 *
 * No ERP, cada leitura do INTEROS aplica o que venceu sob uma trava por empresa; quem encontra a trava ocupada
 * (`license_busy`, que o ERP não repassa) segue com o estado gravado. Em paralelo, na primeira leitura depois do
 * instante devido, uma das duas voltaria com o estado de antes da transição (a aba mostraria uma divergência falsa).
 * O ERP simulado abaixo segue essa regra.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setErpFetch, type ErpFetch } from "@/server/erp/http";
import { readErpState } from "@/server/erp/changes";

const ENV = {
  ERP_INTERCERT_URL: "https://erp.example",
  ERP_INTERCERT_AMBIENTE: "homologacao",
  ERP_INTERCERT_TOKEN_LICENCAS: "interos-lic-hml.SEGREDO-LIC",
} as const;
const saved: Record<string, string | undefined> = {};

const COMPANY = "empresa-b";
/** 10.17 (Curva ABC) com desligamento agendado já vencido: a primeira leitura do dia aplica. */
const KEY = "estoque.curva_abc";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function fakeErp(options: { license?: "timeout" | "not_found" } = {}) {
  const state = { due: true, locked: false, on: true, calls: [] as string[] };
  async function applyDue(): Promise<void> {
    if (!state.due || state.locked) return; // trava ocupada: segue com o estado gravado
    state.locked = true;
    await new Promise((r) => setTimeout(r, 30));
    state.on = false;
    state.due = false;
    state.locked = false;
  }
  const fetch: ErpFetch = async (url) => {
    const path = new URL(url).pathname;
    const kind = path.endsWith("/license") ? "license" : path.endsWith("/modules") ? "modules" : "other";
    state.calls.push(kind);
    if (kind === "license" && options.license === "timeout") throw Object.assign(new Error("tempo esgotado"), { name: "TimeoutError" });
    if (kind === "license" && options.license === "not_found") return json({ error: { code: "company_not_found", message: "Empresa não encontrada." } }, 404);
    await applyDue();
    if (kind === "license") {
      return json({ data: { companyId: COMPANY, appliedVersion: 1, nextTransitionAt: state.due ? "2026-12-13T03:00:00.000Z" : null, effective: { [KEY]: { unit: "10.17", on: state.on, state: state.on ? "suspension_scheduled" : "suspended" } } } });
    }
    if (kind === "modules") {
      return json({ data: { companyId: COMPANY, version: state.on ? 2 : 3, modules: [{ module: KEY, state: state.on ? "enabled" : "disabled" }] } });
    }
    return json({ error: { code: "not_found", message: "Rota desconhecida." } }, 404);
  };
  return { state, fetch };
}

beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
});

afterEach(() => {
  setErpFetch(null);
  for (const k of Object.keys(ENV)) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("readErpState: licença primeiro, módulos depois", () => {
  it("na primeira leitura depois do vencimento, a licença aplica a transição e os módulos já saem desligados", async () => {
    const erp = fakeErp();
    setErpFetch(erp.fetch);
    const reading = await readErpState(COMPANY, 2_000);
    expect(erp.state.calls).toEqual(["license", "modules"]);
    expect(reading.error).toBeNull();
    expect(reading.status?.effective?.[KEY]?.on).toBe(false);
    expect(reading.runtime?.modules).toEqual([{ module: KEY, state: "disabled" }]);
  });

  it("licença sem resposta (tempo esgotado): os módulos não são tentados e a leitura volta com o erro", async () => {
    const erp = fakeErp({ license: "timeout" });
    setErpFetch(erp.fetch);
    const reading = await readErpState(COMPANY, 2_000);
    expect(erp.state.calls.filter((c) => c === "modules")).toEqual([]);
    expect(reading.status).toBeNull();
    expect(reading.runtime).toBeNull();
    expect(reading.error?.code).toBe("timeout");
  });

  it("licença recusada pelo ERP (ele respondeu): os módulos ainda são lidos, e o erro é o da licença", async () => {
    const erp = fakeErp({ license: "not_found" });
    setErpFetch(erp.fetch);
    const reading = await readErpState(COMPANY, 2_000);
    expect(erp.state.calls).toEqual(["license", "modules"]);
    expect(reading.status).toBeNull();
    expect(reading.runtime?.modules).toEqual([{ module: KEY, state: "disabled" }]);
    expect(reading.error?.status).toBe(404);
    expect(reading.error?.code).toBe("company_not_found");
  });
});
