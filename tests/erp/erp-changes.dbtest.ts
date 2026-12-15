/**
 * Alterações de módulos no banco (npm run test:db), contra um ERP simulado com as regras do real:
 * - primeira licença parte do que a empresa usa hoje (nada é desligado por omissão) e não sai sem leitura do ERP;
 * - dois usuários na mesma empresa: um envia, o outro recebe "versão mudou" (nada duplicado), também ao mesmo tempo;
 * - desligamento com pendência exige aprovação de OUTRA pessoa; alteração aberta bloqueia a próxima; cancelamento;
 * - queda de rede e empresa ocupada: fica aguardando sincronização e a rotina reenvia com a MESMA chave e o MESMO corpo;
 * - resposta perdida (o ERP aplicou): reconciliação pelo histórico do ERP, sem reenviar;
 * - a segunda empresa fica isolada e o histórico guarda quem, quando, motivo, antes/depois e a referência no ERP.
 *
 * Isolamento: clientes, vínculos, licenças, alterações, eventos e avisos com prefixo próprio, apagados no fim.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docdb } from "@/server/docdb";
import { create, getById, list, update } from "@/server/db";
import { COLLECTIONS, type Client, type DomainEvent } from "@/domain/types";
import type { ErpChangeRequest, ErpLicenseRecord } from "@/domain/erp/types";
import { setErpFetch } from "@/server/erp/http";
import { importErpCatalog, resetCatalogCache } from "@/server/erp/catalog-store";
import { linkClientToErp } from "@/server/erp/links";
import { ErpChangeBlocked, approveLicenseChange, cancelLicenseChange, getChange, listClientChanges, processPendingErpChanges, reconcileChange, reviewLicenseChange, sendLicenseChange, submitLicenseChange } from "@/server/erp/changes";
import { RUNTIME_KEYS, createFakeErp, type FakeErp } from "./fake-erp";

const RUN = `erp${Date.now().toString(36)}`;
const CLIENT_A = `${RUN}_a`;
const CLIENT_B = `${RUN}_b`;
const CLIENT_C = `${RUN}_c`;
const CLIENTS = [CLIENT_A, CLIENT_B, CLIENT_C];
const COMPANY_A = `${RUN}companyA`;
const COMPANY_B = `${RUN}companyB`;
const COMPANY_C = `${RUN}companyC`;
const ANA = { id: `${RUN}_ana`, name: "Ana Comercial" };
const BRUNO = { id: `${RUN}_bruno`, name: "Bruno Diretor" };
const ENV_KEYS = ["ERP_INTERCERT_URL", "ERP_INTERCERT_AMBIENTE", "ERP_INTERCERT_TOKEN_LICENCAS", "ERP_INTERCERT_SEGREDO_ASSINATURA"] as const;
const savedEnv: Record<string, string | undefined> = {};
let erp: FakeErp;

const licenseOf = (clientId: string) => getById<ErpLicenseRecord>(COLLECTIONS.erpLicenses, `homologacao__${clientId}`);
const putsOf = (eventId: string) => erp.calls.filter((c) => c.method === "PUT" && c.eventId === eventId);
async function blockedError(promise: Promise<unknown>): Promise<ErpChangeBlocked> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ErpChangeBlocked) return error;
    throw error;
  }
  throw new Error("esperava ErpChangeBlocked");
}
const blocked = async (promise: Promise<unknown>) => (await blockedError(promise)).code;
/** Unidades com chave no runtime que não estão contratadas no INTEROS nem ligadas no ERP (para "ligar direto no ERP"). */
async function spareUnits(clientId: string, company: string): Promise<[string, string][]> {
  const record = await licenseOf(clientId);
  const contracted = new Set((record?.current?.items ?? []).filter((i) => ["active", "trial", "suspension_scheduled"].includes(i.state)).map((i) => i.code));
  const c = erp.companies.get(company)!;
  return Object.entries(RUNTIME_KEYS).filter(([unit, key]) => !contracted.has(unit) && c.modules.get(key) !== "enabled" && c.modules.get(key) !== "draining");
}

beforeAll(async () => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  process.env.ERP_INTERCERT_URL = "http://localhost:9";
  process.env.ERP_INTERCERT_AMBIENTE = "homologacao";
  process.env.ERP_INTERCERT_TOKEN_LICENCAS = "token-de-teste";
  process.env.ERP_INTERCERT_SEGREDO_ASSINATURA = "segredo-de-teste-com-mais-de-32-caracteres!";
  erp = createFakeErp();
  setErpFetch(erp.fetch);
  resetCatalogCache();
  await importErpCatalog(null);
  // A: PDV, caixa, produtos, fornecedores e pedidos de compra ligados hoje. B: só produtos.
  erp.addCompany(COMPANY_A, "Loja A", ["01.03", "01.04", "05.04", "07.01", "07.02"]);
  erp.addCompany(COMPANY_B, "Loja B", ["01.04"]);
  // C: criada agora pelo INTEROS (nada ligado ainda)
  erp.addCompany(COMPANY_C, "Loja C", []);
  for (const [id, name] of [
    [CLIENT_A, "Loja A Teste"],
    [CLIENT_B, "Loja B Teste"],
    [CLIENT_C, "Loja C Teste"],
  ]) {
    await create<Client>(COLLECTIONS.clients, { legalName: name, tradeName: name, status: "ativo", address: {}, mrr: 0, tags: [] } as unknown as Parameters<typeof create<Client>>[1], id);
  }
  await linkClientToErp({ clientId: CLIENT_A, environment: "homologacao", erpCompanyId: COMPANY_A, erpCompanyName: "Loja A", cnpj: null, erpKind: "varejo", method: "identificacao", actor: ANA });
  await linkClientToErp({ clientId: CLIENT_B, environment: "homologacao", erpCompanyId: COMPANY_B, erpCompanyName: "Loja B", cnpj: null, erpKind: "varejo", method: "identificacao", actor: ANA });
  await linkClientToErp({ clientId: CLIENT_C, environment: "homologacao", erpCompanyId: COMPANY_C, erpCompanyName: "Loja C", cnpj: null, erpKind: "varejo", method: "identificacao", actor: ANA });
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
  const ids = changes.map((c) => c.id);
  if (ids.length) await sql`delete from interos.notifications where data->>'entityId' = any(${ids})`;
  await sql`delete from interos.erp_change_requests where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.erp_licenses where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.erp_links where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.erp_links where id like ${`__empresa__homologacao__${RUN}%`}`;
  await sql`delete from interos.events where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.clients where id = any(${CLIENTS})`;
});

describe("primeira licença", () => {
  it("sem leitura do ERP não monta retrato (desligaria o que a empresa usa)", async () => {
    // Fora do ar de verdade: as leituras falham também nas repetições automáticas.
    erp.downReads(100);
    try {
      expect(await blocked(submitLicenseChange({ clientId: CLIENT_B, draft: [{ code: "05.04", state: "active" }], baseVersion: 0, reason: "Teste ERP fora do ar", actor: ANA, canApprove: false }))).toBe("erp_indisponivel");
    } finally {
      erp.downReads(0);
    }
    expect(erp.calls.some((c) => c.method === "PUT")).toBe(false);
    expect(await licenseOf(CLIENT_B)).toBeNull();
  });

  it("parte do que a empresa usa hoje: liga cotações (com a dependência já ligada) sem desligar nada", async () => {
    const review = await reviewLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.02", state: "active" }] });
    expect(review.initial).toBe(true);
    expect(review.baseVersion).toBe(0);
    expect(review.plan.changes.map((c) => c.code)).toEqual(["05.02"]);
    const change = await submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.02", state: "active" }], baseVersion: 0, reason: "Aditivo 2026-118: cotações", contractReference: "2026-118", actor: ANA, canApprove: false });
    expect(change.status).toBe("aplicada");
    expect(change.licenseVersion).toBe(1);
    expect(change.snapshot?.items.map((i) => i.code).sort()).toEqual(["01.03", "01.04", "05.02", "05.04", "07.01", "07.02"]);
    const record = await licenseOf(CLIENT_A);
    expect([record?.issuedVersion, record?.appliedVersion, record?.openChangeId]).toEqual([1, 1, null]);
    expect(erp.companies.get(COMPANY_A)?.modules.get("vendas.pdv")).toBe("enabled");
    const events = (await list<DomainEvent>(COLLECTIONS.events, { where: [["clientId", "==", CLIENT_A]] })).filter((e) => e.type === "erp.license_changed");
    expect(events).toHaveLength(1);
  });
});

describe("edição concorrente", () => {
  it("dois usuários com a mesma versão: o primeiro envia, o segundo recebe 'versão mudou' e nada é duplicado", async () => {
    const reviewAna = await reviewLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.06", state: "active" }] });
    const reviewBruno = await reviewLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.08", state: "active" }] });
    expect(reviewAna.baseVersion).toBe(reviewBruno.baseVersion);
    const putsBefore = erp.calls.filter((c) => c.method === "PUT").length;
    const first = await submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.06", state: "active" }], baseVersion: reviewAna.baseVersion, reason: "Pedido da Ana", actor: ANA, canApprove: false });
    expect(first.status).toBe("aplicada");
    expect(await blocked(submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.08", state: "active" }], baseVersion: reviewBruno.baseVersion, reason: "Pedido do Bruno", actor: BRUNO, canApprove: true }))).toBe("versao_mudou");
    expect(erp.calls.filter((c) => c.method === "PUT").length).toBe(putsBefore + 1);
  });

  it("ao mesmo tempo: só um passa; o outro é recusado sem gravar alteração", async () => {
    const base = (await licenseOf(CLIENT_A))!.issuedVersion;
    const before = (await listClientChanges(CLIENT_A)).length;
    // Qualquer um dos dois pode passar: nenhuma das duas unidades é pedida pelos testes seguintes (com 05.19 aqui, o
    // teste da resposta perdida, que liga 05.19, falhava sempre que este envio ganhava a corrida).
    const results = await Promise.allSettled([
      submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.08", state: "active" }], baseVersion: base, reason: "Simultâneo 1", actor: ANA, canApprove: false }),
      submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "01.02", state: "active" }], baseVersion: base, reason: "Simultâneo 2", actor: BRUNO, canApprove: false }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(ErpChangeBlocked);
    expect(["versao_mudou", "alteracao_aberta"]).toContain((rejected.reason as ErpChangeBlocked).code);
    expect((await listClientChanges(CLIENT_A)).length).toBe(before + 1);
  });
});

describe("desligamento com pendência", () => {
  let pendingId = "";
  it("caixa aberto: o desligamento do caixa (e do PDV em cascata) aguarda aprovação e nada vai ao ERP", async () => {
    erp.companies.get(COMPANY_A)!.blockers.set("caixa.operacao", [{ key: "open_cash_sessions", label: "Caixas abertos", count: 1 }]);
    const base = (await licenseOf(CLIENT_A))!.issuedVersion;
    const change = await submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "07.02", state: "inactive" }], baseVersion: base, reason: "Cliente pediu para tirar o caixa", actor: ANA, canApprove: false });
    pendingId = change.id;
    expect(change.status).toBe("aguardando_aprovacao");
    expect(change.licenseVersion).toBeNull();
    expect(change.plan.map((p) => [p.code, p.origin])).toEqual(
      expect.arrayContaining([
        ["07.02", "pedido"],
        ["07.01", "cascata"],
      ]),
    );
    expect(change.approvalReasons.join(" ")).toContain("Caixas abertos");
    expect(putsOf(change.id)).toHaveLength(0);
  });

  it("com alteração aberta, outra não é enviada", async () => {
    const base = (await licenseOf(CLIENT_A))!.issuedVersion;
    expect(await blocked(submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.20", state: "active" }], baseVersion: base, reason: "Outra coisa", actor: BRUNO, canApprove: true }))).toBe("alteracao_aberta");
  });

  it("quem pediu não aprova; outra pessoa aprova e o ERP põe o caixa em encerramento (só conclui pendências)", async () => {
    expect(await blocked(approveLicenseChange(pendingId, ANA))).toBe("estado_invalido");
    const approved = await approveLicenseChange(pendingId, BRUNO);
    expect(approved.status).toBe("aplicada");
    expect(approved.approval?.by.id).toBe(BRUNO.id);
    expect(erp.companies.get(COMPANY_A)?.modules.get("caixa.operacao")).toBe("draining");
    expect(putsOf(pendingId)).toHaveLength(1);
    expect((await licenseOf(CLIENT_A))?.openChangeId).toBeNull();
  });

  it("cancelar uma alteração aguardando aprovação: nada vai ao ERP e a empresa fica livre", async () => {
    const base = (await licenseOf(CLIENT_A))!.issuedVersion;
    erp.companies.get(COMPANY_A)!.blockers.set("compras.pedidos", [{ key: "open_orders", label: "Pedidos de compra abertos", count: 2 }]);
    const change = await submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.04", state: "inactive" }], baseVersion: base, reason: "Tirar compras", actor: ANA, canApprove: false });
    expect(change.status).toBe("aguardando_aprovacao");
    const cancelled = await cancelLicenseChange(change.id, BRUNO, "Cliente desistiu");
    expect(cancelled.status).toBe("cancelada");
    expect(cancelled.cancelled?.reason).toBe("Cliente desistiu");
    expect(putsOf(change.id)).toHaveLength(0);
    expect((await licenseOf(CLIENT_A))?.openChangeId).toBeNull();
    erp.companies.get(COMPANY_A)!.blockers.delete("compras.pedidos");
  });

  it("virada de ambiente: alteração aguardando aprovação que sobrou do outro ambiente não é aprovada nem cancelada", async () => {
    const base = (await licenseOf(CLIENT_A))!.issuedVersion;
    erp.companies.get(COMPANY_A)!.blockers.set("compras.pedidos", [{ key: "open_orders", label: "Pedidos de compra abertos", count: 2 }]);
    const change = await submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.04", state: "inactive" }], baseVersion: base, reason: "Sobra da homologação", actor: ANA, canApprove: false });
    expect(change.status).toBe("aguardando_aprovacao");
    const callsBefore = erp.calls.length;
    // O INTEROS passa a apontar para a produção: a alteração (de homologação) não pode ser reaproveitada.
    process.env.ERP_INTERCERT_AMBIENTE = "producao";
    try {
      // Pela mensagem, e não só pelo código: sem a guarda, aprovar pararia em "sem vínculo" e cancelar passaria.
      expect((await blockedError(approveLicenseChange(change.id, BRUNO))).message).toMatch(/outro ambiente do ERP/);
      expect((await blockedError(cancelLicenseChange(change.id, BRUNO, "Virada de ambiente"))).message).toMatch(/outro ambiente do ERP/);
    } finally {
      process.env.ERP_INTERCERT_AMBIENTE = "homologacao";
    }
    expect(erp.calls.length).toBe(callsBefore);
    expect((await getChange(change.id))?.status).toBe("aguardando_aprovacao");
    // De volta ao ambiente dela, segue o fluxo normal.
    expect((await cancelLicenseChange(change.id, BRUNO, "Fim do teste de ambiente")).status).toBe("cancelada");
    expect((await licenseOf(CLIENT_A))?.openChangeId).toBeNull();
    erp.companies.get(COMPANY_A)!.blockers.delete("compras.pedidos");
  });
});

describe("falha e retomada sem duplicar", () => {
  it("queda de rede: aguarda sincronização; a rotina reenvia com a mesma chave e o mesmo corpo", async () => {
    const base = (await licenseOf(CLIENT_A))!.issuedVersion;
    erp.failNextPut("network");
    const change = await submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.20", state: "active" }], baseVersion: base, reason: "Teste de queda", actor: ANA, canApprove: false });
    expect(change.status).toBe("falhou");
    expect(change.lastError?.retryable).toBe(true);
    expect(change.nextAttemptAt).not.toBeNull();
    const res = await processPendingErpChanges(new Date(Date.parse(change.nextAttemptAt!) + 1000));
    expect(res.applied).toBeGreaterThanOrEqual(1);
    expect((await getChange(change.id))?.status).toBe("aplicada");
    const puts = putsOf(change.id);
    expect(puts.length).toBeGreaterThanOrEqual(1);
    expect(new Set(puts.map((p) => JSON.stringify(p.body))).size).toBe(1);
  });

  it("virada de ambiente: alteração aguardando sincronização (com retrato) não é reenviada ao ERP do outro ambiente", async () => {
    const base = (await licenseOf(CLIENT_A))!.issuedVersion;
    erp.failNextPut("network");
    // Uma unidade livre qualquer (o teste devolve a unidade no fim: cancela em vez de aplicar).
    const [[unit]] = await spareUnits(CLIENT_A, COMPANY_A);
    const change = await submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: unit, state: "active" }], baseVersion: base, reason: "Sobra da homologação com retrato", actor: ANA, canApprove: false });
    expect(change.status).toBe("falhou");
    expect(change.snapshot).not.toBeNull(); // é o corpo que seria reenviado
    const putsBefore = putsOf(change.id).length;
    const callsBefore = erp.calls.length;
    process.env.ERP_INTERCERT_AMBIENTE = "producao";
    try {
      // "Tentar de novo" e o reenvio por id: recusados pela guarda de ambiente (o retrato existe, então nada mais barraria).
      expect((await blockedError(sendLicenseChange(change.id))).message).toMatch(/outro ambiente do ERP/);
      expect((await blockedError(cancelLicenseChange(change.id, BRUNO, "Virada de ambiente"))).message).toMatch(/outro ambiente do ERP/);
      // A rotina do ambiente novo não enxerga alteração do outro, nem com "reenviar agora".
      await processPendingErpChanges(new Date(Date.parse(change.nextAttemptAt!) + 86_400_000), 50, { includeUnscheduled: true });
    } finally {
      process.env.ERP_INTERCERT_AMBIENTE = "homologacao";
    }
    // Nada foi ao ERP enquanto o ambiente era outro, e a alteração continua como estava.
    expect(erp.calls.length).toBe(callsBefore);
    expect(putsOf(change.id).length).toBe(putsBefore);
    expect((await getChange(change.id))?.status).toBe("falhou");
    // De volta ao ambiente dela, volta a poder ser usada (aqui: cancelada, para não gastar a unidade livre).
    expect((await cancelLicenseChange(change.id, BRUNO, "Fim do teste de ambiente")).status).toBe("cancelada");
    expect((await licenseOf(CLIENT_A))?.openChangeId).toBeNull();
    expect(putsOf(change.id).length).toBe(putsBefore);
  });

  it("empresa ocupada no ERP (license_busy) é temporário: nova tentativa aplica", async () => {
    const base = (await licenseOf(CLIENT_A))!.issuedVersion;
    erp.failNextPut("busy");
    const change = await submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.05", state: "active" }], baseVersion: base, reason: "Teste ocupado", actor: ANA, canApprove: false });
    expect([change.status, change.lastError?.code, change.lastError?.retryable]).toEqual(["falhou", "license_busy", true]);
    await processPendingErpChanges(new Date(Date.parse(change.nextAttemptAt!) + 1000));
    expect((await getChange(change.id))?.status).toBe("aplicada");
  });

  it("resposta perdida: o ERP aplicou; a reconciliação pelo histórico conclui sem reenviar", async () => {
    const base = (await licenseOf(CLIENT_A))!.issuedVersion;
    erp.failNextPut("lost_response");
    const change = await submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "05.19", state: "active" }], baseVersion: base, reason: "Teste resposta perdida", actor: ANA, canApprove: false });
    expect(change.status).toBe("falhou");
    expect(erp.companies.get(COMPANY_A)?.appliedVersion).toBe(change.licenseVersion);
    const putsBefore = putsOf(change.id).length;
    expect(await reconcileChange((await getChange(change.id))!)).toBe(true);
    const done = await getChange(change.id);
    expect(done?.status).toBe("aplicada");
    expect(putsOf(change.id).length).toBe(putsBefore);
    expect((await licenseOf(CLIENT_A))?.appliedVersion).toBe(change.licenseVersion);
  });
});

describe("exibição do desligado (fase A)", () => {
  const display = { companyDefault: "locked" as const, units: [{ code: "05.20", display: "upsell" as const }] };

  it("mudar só a exibição não pede aprovação, não liga nem desliga nada e vai no retrato; o padrão do ERP não vira escolha", async () => {
    const before = await licenseOf(CLIENT_A);
    expect(before?.openChangeId ?? null).toBeNull();
    expect(before?.current?.display ?? null).toBeNull();
    const modulesBefore = [...erp.companies.get(COMPANY_A)!.modules.entries()];
    const review = await reviewLicenseChange({ clientId: CLIENT_A, draft: [], display });
    expect(review.requiresApproval).toBe(false);
    expect(review.erpOnlyOff).toEqual([]);
    expect(review.plan.changes).toEqual([]);
    expect(review.displayPlan.changes).toEqual([
      { code: null, from: "hidden", to: "locked" },
      { code: "05.20", from: null, to: "upsell" },
    ]);
    // só a unidade: o padrão que o ERP calcula ("hidden") aparece na tela, mas não vai no retrato como escolha
    const unitsOnly = await submitLicenseChange({ clientId: CLIENT_A, draft: [], display: { units: display.units }, baseVersion: before!.issuedVersion, reason: "Oferta: precificação com contratar", actor: ANA, canApprove: false });
    expect(unitsOnly.status).toBe("aplicada");
    expect(unitsOnly.approval).toBeNull();
    expect(unitsOnly.snapshot).toMatchObject({ display: null, displays: [{ code: "05.20", display: "upsell" }] });
    // depois o padrão da empresa, escolhido de propósito
    const change = await submitLicenseChange({ clientId: CLIENT_A, draft: [], display, baseVersion: (await licenseOf(CLIENT_A))!.issuedVersion, reason: "Oferta: o resto com cadeado", actor: ANA, canApprove: false });
    expect(change.status).toBe("aplicada");
    expect(change.snapshot).toMatchObject({ display: "locked", displays: [{ code: "05.20", display: "upsell" }] });
    expect(change.displayChanges).toEqual([{ code: null, from: "hidden", to: "locked" }]);
    expect([...erp.companies.get(COMPANY_A)!.modules.entries()]).toEqual(modulesBefore);
    expect((await licenseOf(CLIENT_A))?.current).toMatchObject({ display: "locked", displays: [{ code: "05.20", display: "upsell" }] });
    // linha do tempo do cliente: a mudança de exibição aparece no título e nos dados
    const events = await list<DomainEvent>(COLLECTIONS.events, { where: [["clientId", "==", CLIENT_A]] });
    const ev = events.find((e) => e.type === "erp.license_changed" && e.entityId === unitsOnly.id);
    expect(ev?.title).toMatch(/\(1 de exibição, versão \d+\)/);
    expect(Object.keys((ev?.payload.changes ?? {}) as Record<string, unknown>)).toEqual([expect.stringMatching(/^Exibição · 05\.20/)]);
  });

  it("a próxima alteração de módulos leva a exibição junto; pedir a mesma exibição de novo não é mudança", async () => {
    const record = await licenseOf(CLIENT_A);
    expect(await blocked(submitLicenseChange({ clientId: CLIENT_A, draft: [], display, baseVersion: record!.issuedVersion, reason: "Repetição", actor: ANA, canApprove: false }))).toBe("sem_mudanca");
    const change = await submitLicenseChange({ clientId: CLIENT_A, draft: [{ code: "24.13", state: "active" }], baseVersion: record!.issuedVersion, reason: "Implantação: importação de dados", actor: ANA, canApprove: false });
    expect(change.status).toBe("aplicada");
    expect(change.snapshot).toMatchObject({ display: "locked", displays: [{ code: "05.20", display: "upsell" }] });
    expect(change.displayChanges).toEqual([]);
    expect(erp.companies.get(COMPANY_A)?.current?.displays).toEqual([{ code: "05.20", display: "upsell" }]);
  });

  it("revisão: ERP sem a exibição por unidade não aceita escolha por unidade (o padrão da empresa continua)", async () => {
    const b = erp.companies.get(COMPANY_B)!;
    b.noPhaseA = true;
    try {
      const perUnit = await reviewLicenseChange({ clientId: CLIENT_B, draft: [], display: { units: [{ code: "05.20", display: "upsell" }] } });
      expect(perUnit.displaySupported).toBe(false);
      expect(perUnit.plan.errors.map((e) => e.reason)).toContain("exibicao_sem_suporte");
      const companyOnly = await reviewLicenseChange({ clientId: CLIENT_B, draft: [], display: { companyDefault: "upsell" } });
      expect(companyOnly.plan.errors).toEqual([]);
    } finally {
      b.noPhaseA = false;
    }
  });

  it("revisão: sem a simulação do ERP nenhum envio segue, nem só de exibição", async () => {
    const record = await licenseOf(CLIENT_A);
    const puts = erp.calls.filter((c) => c.method === "PUT").length;
    erp.failSimulations(2); // a simulação tenta duas vezes
    try {
      const error = await blockedError(submitLicenseChange({ clientId: CLIENT_A, draft: [], display: { units: [{ code: "05.20", display: null }] }, baseVersion: record!.issuedVersion, reason: "Teste sem simulação", actor: ANA, canApprove: false }));
      expect(error.code).toBe("erp_indisponivel");
      expect(error.message).toMatch(/^Sem a simulação do ERP o envio não segue .+ Tente de novo em instantes\.$/);
    } finally {
      erp.failSimulations(0);
    }
    expect(erp.calls.filter((c) => c.method === "PUT").length).toBe(puts);
    expect((await licenseOf(CLIENT_A))?.issuedVersion).toBe(record!.issuedVersion);
  });

  it("revisão: retrato confirmado entre a revisão e a gravação faz o envio parar (versão mudou), sem desfazê-lo", async () => {
    const record = (await licenseOf(CLIENT_A))!;
    const current = record.current!;
    // como se a alteração anterior ainda não estivesse confirmada quando a pessoa revisou...
    await update<ErpLicenseRecord>(COLLECTIONS.erpLicenses, record.id, { current: { ...current, licenseVersion: current.licenseVersion - 1 } });
    // ...e o ERP a confirmasse entre a revisão e a gravação
    erp.duringNextSimulation(async () => {
      await update<ErpLicenseRecord>(COLLECTIONS.erpLicenses, record.id, { current });
    });
    const changesBefore = (await listClientChanges(CLIENT_A)).length;
    expect(await blocked(submitLicenseChange({ clientId: CLIENT_A, draft: [], display: { units: [{ code: "05.04", display: "locked" }] }, baseVersion: record.issuedVersion, reason: "Teste de corrida", actor: ANA, canApprove: false }))).toBe("versao_mudou");
    expect((await listClientChanges(CLIENT_A)).length).toBe(changesBefore);
    expect((await licenseOf(CLIENT_A))?.current).toEqual(current);
  });

  it("revisão: unidade ligada só no ERP — qualquer envio a desligaria: aparece na revisão e pede aprovação", async () => {
    const a = erp.companies.get(COMPANY_A)!;
    const record = (await licenseOf(CLIENT_A))!;
    // Unidade livre = fora do contrato e desligada no ERP, sem encerramento em curso (desligada de novo, ela voltaria a
    // encerrar, não a desligar).
    const [[unit1, key1], [, key2]] = await spareUnits(CLIENT_A, COMPANY_A);
    const prev2 = a.modules.get(key2);
    a.modules.set(key1, "enabled"); // alguém ligou direto no ERP
    const display = { units: [{ code: "05.04", display: "locked" as const }] };
    const review = await reviewLicenseChange({ clientId: CLIENT_A, draft: [], display });
    expect(review.erpOnlyOff).toEqual([{ module: key1, unit: unit1, name: expect.any(String) }]);
    expect(review.requiresApproval).toBe(true);
    expect(review.approvalReasons.some((r) => r.startsWith(unit1) && r.includes("está ligado no ERP"))).toBe(true);
    const change = await submitLicenseChange({ clientId: CLIENT_A, draft: [], display, baseVersion: record.issuedVersion, reason: "Exibição com algo ligado só no ERP", actor: ANA, canApprove: false });
    expect(change.status).toBe("aguardando_aprovacao");
    expect(change.erpOnlyOff).toEqual(review.erpOnlyOff);
    expect(putsOf(change.id)).toHaveLength(0);
    expect(a.modules.get(key1)).toBe("enabled");
    // entre o pedido e a aprovação, outra unidade é ligada direto no ERP: a aprovação não segue (a pessoa não viu)
    a.modules.set(key2, "enabled");
    expect(await blocked(approveLicenseChange(change.id, BRUNO))).toBe("estado_invalido");
    expect((await getChange(change.id))?.status).toBe("aguardando_aprovacao");
    if (prev2 === undefined) a.modules.delete(key2);
    else a.modules.set(key2, prev2);
    // aprovada por outra pessoa: o ERP desliga a unidade que estava ligada só lá
    const approved = await approveLicenseChange(change.id, BRUNO);
    expect(approved.status).toBe("aplicada");
    expect(a.modules.get(key1)).toBe("disabled");
    expect((await licenseOf(CLIENT_A))?.current?.displays).toEqual([
      { code: "05.04", display: "locked" },
      { code: "05.20", display: "upsell" },
    ]);
  });
});

describe("revisão 2: simulação, confirmação e novas tentativas", () => {
  it("licença inicial da empresa criada pelo INTEROS fica registrada sem a simulação, e a sincronização envia depois", async () => {
    erp.failSimulations(4); // revisão e envio tentam duas vezes cada
    let change: ErpChangeRequest;
    try {
      change = await submitLicenseChange({ clientId: CLIENT_C, draft: [{ code: "05.04", state: "active" }], controlMode: "enforced", baseVersion: 0, reason: "Licença inicial da implantação", actor: ANA, canApprove: true, startEmpty: true });
    } finally {
      erp.failSimulations(0);
    }
    expect(change.status).toBe("falhou");
    expect(change.lastError?.retryable).toBe(true);
    expect(putsOf(change.id)).toHaveLength(0);
    await processPendingErpChanges(new Date(Date.parse(change.nextAttemptAt!) + 1000));
    const done = await getChange(change.id);
    expect(done?.status).toBe("aplicada");
    expect(done?.snapshot?.items.map((i) => i.code)).toContain("05.04");
    expect(done?.snapshot?.controlMode).toBe("enforced");
    expect(erp.companies.get(COMPANY_C)?.mode).toBe("enforced");
  });

  it("quem pode aprovar também não desliga o que não viu: o ERP ligou outra unidade depois da revisão", async () => {
    const a = erp.companies.get(COMPANY_A)!;
    const record = (await licenseOf(CLIENT_A))!;
    const [[unit, key]] = await spareUnits(CLIENT_A, COMPANY_A);
    const display = { units: [{ code: "05.04", display: "upsell" as const }] };
    const review = await reviewLicenseChange({ clientId: CLIENT_A, draft: [], display });
    expect(review.erpOnlyOff).toEqual([]);
    a.modules.set(key, "enabled"); // ligada direto no ERP com a revisão aberta
    const input = { clientId: CLIENT_A, draft: [], display, baseVersion: record.issuedVersion, reason: "Aprovador confirmando", actor: BRUNO, canApprove: true };
    expect(await blocked(submitLicenseChange({ ...input, reviewedErpOnlyOff: review.erpOnlyOff.map((o) => o.module) }))).toBe("versao_mudou");
    expect(a.modules.get(key)).toBe("enabled");
    // revisada de novo (agora a revisão mostra), segue aprovada por quem pode aprovar
    const again = await reviewLicenseChange({ clientId: CLIENT_A, draft: [], display });
    expect(again.erpOnlyOff.map((o) => o.unit)).toEqual([unit]);
    const change = await submitLicenseChange({ ...input, reviewedErpOnlyOff: again.erpOnlyOff.map((o) => o.module) });
    expect(change.status).toBe("aplicada");
    expect(change.approval).toMatchObject({ self: true });
    expect(a.modules.get(key)).toBe("disabled");
  });

  it("nova tentativa simula de novo: se o ERP ligou algo só lá desde o pedido, não envia e para de tentar", async () => {
    const a = erp.companies.get(COMPANY_A)!;
    const record = (await licenseOf(CLIENT_A))!;
    erp.failNextPut("network");
    const change = await submitLicenseChange({ clientId: CLIENT_A, draft: [], display: { units: [{ code: "05.04", display: null }] }, baseVersion: record.issuedVersion, reason: "Teste de nova tentativa", actor: ANA, canApprove: false });
    expect(change.status).toBe("falhou");
    const [[, key]] = await spareUnits(CLIENT_A, COMPANY_A);
    const before = a.modules.get(key);
    a.modules.set(key, "enabled"); // ligada direto no ERP depois do pedido
    const puts = putsOf(change.id).length;
    await processPendingErpChanges(new Date(Date.parse(change.nextAttemptAt!) + 1000));
    const after = await getChange(change.id);
    expect(after?.status).toBe("falhou");
    expect(after?.lastError).toMatchObject({ code: "erp_mudou", retryable: false });
    expect(after?.nextAttemptAt).toBeNull();
    expect(putsOf(change.id).length).toBe(puts);
    expect(a.modules.get(key)).toBe("enabled");
    // a pessoa cancela; a empresa fica livre para um pedido novo
    expect((await cancelLicenseChange(change.id, BRUNO, "O ERP mudou desde o pedido")).status).toBe("cancelada");
    expect((await licenseOf(CLIENT_A))?.openChangeId ?? null).toBeNull();
    if (before === undefined) a.modules.delete(key);
    else a.modules.set(key, before);
  });
});

describe("isolamento e histórico", () => {
  it("a outra empresa não muda e não tem histórico desta", async () => {
    expect([...erp.companies.get(COMPANY_B)!.modules.entries()]).toEqual([["cadastros.produtos", "enabled"]]);
    expect(erp.calls.filter((c) => c.method === "PUT" && c.path.includes(COMPANY_B))).toHaveLength(0);
    expect(await licenseOf(CLIENT_B)).toBeNull();
    expect(await listClientChanges(CLIENT_B)).toEqual([]);
  });

  it("o histórico guarda quem, quando, motivo, antes e depois, aprovação e a referência no ERP", async () => {
    const history = await listClientChanges(CLIENT_A);
    const applied = history.filter((c) => c.status === "aplicada");
    expect(applied.length).toBeGreaterThanOrEqual(5);
    for (const c of applied) {
      expect(c.requestedBy.id).toBeTruthy();
      expect(c.reason.length).toBeGreaterThanOrEqual(3);
      expect(c.before.length + c.after.length).toBeGreaterThan(0);
      expect(c.result?.at).toBeTruthy();
    }
    const approvedOne = applied.find((c) => c.approval && !c.approval.self) as ErpChangeRequest;
    expect(approvedOne.approval?.by.name).toBe(BRUNO.name);
    expect(history.some((c) => c.status === "cancelada" && c.cancelled?.by.id === BRUNO.id)).toBe(true);
    const versions = applied.map((c) => c.licenseVersion as number).sort((a, b) => a - b);
    expect(new Set(versions).size).toBe(versions.length);
  });
});
