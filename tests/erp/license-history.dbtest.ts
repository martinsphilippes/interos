/**
 * Histórico de licença no ERP conferido pela instância (getErpLicenseHistoryCheck, src/server/erp/license-history.ts),
 * contra o ERP simulado e o banco: a versão enviada pelo INTEROS confere pelo Event-Id; a transição na data casa com o
 * aviso license.transition recebido pelo webhook; outra empresa não se mistura; sem vínculo e ERP fora do ar viram
 * estado, sem erro.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docdb } from "@/server/docdb";
import { create } from "@/server/db";
import { COLLECTIONS, type Client } from "@/domain/types";
import { setErpFetch } from "@/server/erp/http";
import { signBody } from "@/server/erp/signature";
import { importErpCatalog, resetCatalogCache } from "@/server/erp/catalog-store";
import { linkClientToErp } from "@/server/erp/links";
import { reviewLicenseChange, submitLicenseChange } from "@/server/erp/changes";
import { receiveErpEvent } from "@/server/erp/inbound";
import { getErpLicenseHistoryCheck } from "@/server/erp/license-history";
import { createFakeErp, type FakeErp } from "./fake-erp";

const RUN = `erphist${Date.now().toString(36)}`;
const CLIENT_A = `${RUN}_a`;
const CLIENT_B = `${RUN}_b`;
const CLIENT_SEM = `${RUN}_sem`;
const CLIENTS = [CLIENT_A, CLIENT_B, CLIENT_SEM];
const COMPANY_A = `${RUN}companyA`;
const COMPANY_B = `${RUN}companyB`;
const ANA = { id: `${RUN}_ana`, name: "Ana Comercial" };
const SECRET = "segredo-dos-eventos-de-teste-com-mais-de-32-caracteres";
const ENV_KEYS = ["ERP_INTERCERT_URL", "ERP_INTERCERT_AMBIENTE", "ERP_INTERCERT_TOKEN_LICENCAS", "ERP_INTERCERT_SEGREDO_ASSINATURA", "ERP_INTERCERT_SEGREDO_EVENTOS"] as const;
const savedEnv: Record<string, string | undefined> = {};
let erp: FakeErp;

async function deliverTransition(companyId: string, at: string, data: Record<string, unknown>) {
  const raw = JSON.stringify({ type: "license.transition", companyId, at, data, eventId: `license.transition:${companyId}:${at}` });
  const res = await receiveErpEvent({ rawBody: raw, signature: signBody(SECRET, raw, Date.now()), now: new Date() });
  expect(res.status).toBe(200);
}

beforeAll(async () => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  process.env.ERP_INTERCERT_URL = "http://localhost:9";
  process.env.ERP_INTERCERT_AMBIENTE = "homologacao";
  process.env.ERP_INTERCERT_TOKEN_LICENCAS = "token-de-teste";
  process.env.ERP_INTERCERT_SEGREDO_ASSINATURA = "segredo-de-teste-com-mais-de-32-caracteres!";
  process.env.ERP_INTERCERT_SEGREDO_EVENTOS = SECRET;
  erp = createFakeErp();
  setErpFetch(erp.fetch);
  resetCatalogCache();
  await importErpCatalog(null);
  erp.addCompany(COMPANY_A, "Loja A", ["01.03", "01.04", "05.04", "07.01", "07.02"]);
  erp.addCompany(COMPANY_B, "Loja B", ["01.04"]);
  for (const [id, name] of [[CLIENT_A, "Loja A Histórico"], [CLIENT_B, "Loja B Histórico"], [CLIENT_SEM, "Loja sem vínculo"]]) {
    await create<Client>(COLLECTIONS.clients, { legalName: name, tradeName: name, status: "ativo", address: {}, mrr: 0, tags: [] } as unknown as Parameters<typeof create<Client>>[1], id);
  }
  await linkClientToErp({ clientId: CLIENT_A, environment: "homologacao", erpCompanyId: COMPANY_A, erpCompanyName: "Loja A", cnpj: null, erpKind: "varejo", method: "identificacao", actor: ANA });
  await linkClientToErp({ clientId: CLIENT_B, environment: "homologacao", erpCompanyId: COMPANY_B, erpCompanyName: "Loja B", cnpj: null, erpKind: "varejo", method: "identificacao", actor: ANA });
});

afterAll(async () => {
  setErpFetch(null);
  resetCatalogCache();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  const sql = docdb.sql();
  const changes = (await sql`select id from interos.erp_change_requests where data->>'clientId' = any(${CLIENTS})`) as unknown as { id: string }[];
  if (changes.length) await sql`delete from interos.notifications where data->>'entityId' = any(${changes.map((c) => c.id)})`;
  await sql`delete from interos.erp_events where data->>'erpCompanyId' like ${`${RUN}%`}`;
  await sql`delete from interos.erp_change_requests where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.erp_licenses where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.erp_links where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.erp_links where id like ${`__empresa__homologacao__${RUN}%`}`;
  await sql`delete from interos.timeline_events where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.events where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.clients where id = any(${CLIENTS})`;
});

describe("histórico de licença no ERP, conferido pela instância", () => {
  it("versão enviada confere pelo Event-Id; a transição casa com o aviso recebido; a outra empresa não entra", async () => {
    const review = await reviewLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.02", state: "active" }] });
    const change = await submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.02", state: "active" }], baseVersion: review.baseVersion, reason: "Aditivo de cotações", actor: ANA, canApprove: false });
    expect(change.status).toBe("aplicada");

    // D+1: o ERP aplica o agendado (linha "transition" com a versão aplicada) e manda o aviso, quase no mesmo instante
    const transitionAt = new Date(Date.now() + 60_000).toISOString();
    const transition = { licenseVersion: change.licenseVersion, companyState: "active", companyNotice: null, changes: [{ code: "07.02", module: "estoque.transferencias", action: "disable" }], units: [] };
    (erp.companies.get(COMPANY_A)!.history as unknown[]).push({ kind: "transition", status: "applied", source: "local", eventId: null, at: transitionAt, ...transition });
    // aviso da outra empresa, mesma versão e mesma hora: não casa com a transição da A
    await deliverTransition(COMPANY_B, transitionAt, { ...transition });
    const before = await getErpLicenseHistoryCheck(CLIENT_A);
    expect(before.rows[0]).toMatchObject({ kind: "transition", check: "aviso_nao_recebido", receivedAt: null });
    expect(before.summary?.ok).toBe(false);

    await deliverTransition(COMPANY_A, new Date(Date.parse(transitionAt) + 400).toISOString(), transition);
    const view = await getErpLicenseHistoryCheck(CLIENT_A);
    expect(view.state).toBe("ok");
    expect(view.rows.map((r) => [r.kind, r.licenseVersion, r.check])).toEqual([
      ["transition", change.licenseVersion, "aviso_recebido"],
      ["snapshot", change.licenseVersion, "confere"],
    ]);
    expect(view.rows[0].detail).toBe("07.02 desligado · situação da empresa: ativa");
    expect(view.rows[0].receivedAt).not.toBeNull();
    expect(view.rows[1]).toMatchObject({ eventId: change.id, changeId: change.id, interosStatus: "aplicada" });
    expect(view.summary).toMatchObject({ snapshots: 1, confere: 1, transitions: 1, avisosRecebidos: 1, ok: true });
    expect(view.text).toContain(`Event-Id ${change.id} · confere`);
    expect(view.text?.split("\n")[0]).toContain(`Loja A (${COMPANY_A})`);
  });

  it("sem vínculo e ERP fora do ar viram estado na tela, sem lançar", async () => {
    expect((await getErpLicenseHistoryCheck(CLIENT_SEM)).state).toBe("sem_vinculo");
    setErpFetch(async () => {
      throw new TypeError("fetch failed");
    });
    try {
      const view = await getErpLicenseHistoryCheck(CLIENT_B);
      expect(view).toMatchObject({ state: "erro", erpCompanyId: COMPANY_B, rows: [], summary: null });
      expect(view.error).toBeTruthy();
    } finally {
      setErpFetch(erp.fetch);
    }
  });
});
