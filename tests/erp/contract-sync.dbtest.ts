/**
 * Módulo ligado no ERP → contrato e cobrança (etapa 2b da seção 22.1 de docs/central-de-produtos.md), no banco
 * (npm run test:db) e contra o ERP simulado:
 * - módulo cobrado: aditivo aplicado na hora (o cliente assina depois), item novo com a origem do módulo e o início para
 *   as comissões, mensalidade em aberto refeita com o novo valor e implantação cobrada à parte, uma vez;
 * - a assinatura registrada depois mantém o aditivo aplicado; a mesma alteração não gera outro aditivo;
 * - licença inicial, cortesia e cliente sem contrato não mexem no contrato;
 * - outro aditivo em andamento vira tarefa do Financeiro;
 * - etapa 2c: módulo com implantação vira tarefa da Implantação; módulo cobrado à parte desligado sai do contrato por
 *   aditivo de retirada sem assinatura; nos aditivos do ERP, a mensalidade com boleto já emitido fica como está e a
 *   mudança entra na seguinte; implantação em aberto do módulo que saiu vira tarefa do Financeiro;
 * - etapa 2c-2 (rotina diária das licenças): o desligamento agendado sai do contrato na data, com o autor e o motivo da
 *   alteração que agendou; o teste grátis que acaba e o que acabou sem contratar viram tarefas do vendedor, sem repetir.
 *
 * Isolamento: clientes, contratos, cobranças, aditivos, fichas comerciais, tarefas e eventos com prefixo próprio,
 * apagados no fim.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docdb } from "@/server/docdb";
import { create, getById, list } from "@/server/db";
import { dateKey } from "@/lib/format";
import { COLLECTIONS, type Billing, type Client, type Contract, type ContractAmendment, type Task } from "@/domain/types";
import type { ErpChangeRequest, ErpLicenseRecord } from "@/domain/erp/types";
import type { PriceVersion } from "@/domain/products/commercial";
import { setErpFetch } from "@/server/erp/http";
import { importErpCatalog, resetCatalogCache } from "@/server/erp/catalog-store";
import { linkClientToErp } from "@/server/erp/links";
import { getChange, submitLicenseChange } from "@/server/erp/changes";
import { syncContractForErpChange } from "@/server/erp/contract-sync";
import { erpLicenseSweep } from "@/server/erp/license-sweep";
import { applyAmendment, cancelAmendment, createAmendment, registerAmendmentSignature } from "@/server/finance/amendments";
import { erpRefKey } from "@/domain/erp/contract-items";
import { billingDocId } from "@/server/finance/billing";
import { createFakeErp, type FakeErp } from "./fake-erp";

const RUN = `ecs${Date.now().toString(36)}`;
const CLIENT_D = `${RUN}_d`;
const CLIENT_E = `${RUN}_e`;
const CLIENTS = [CLIENT_D, CLIENT_E];
const COMPANY_D = `${RUN}companyD`;
const COMPANY_E = `${RUN}companyE`;
const CONTRACT_D = `${RUN}_ctd`;
const ERP_PRODUCT = `${RUN}_erp`;
const ANA = { id: `${RUN}_ana`, name: "Ana Suporte" };
const SIGNER = { name: "Carla Cliente", email: `carla.${RUN}@cliente-teste.com.br`, role: "Sócia" };
// Fichas comerciais (id = código da unidade): cotações com implantação, notas de entrada sem; etiquetas sem ficha.
const PRICED = { "05.06": { name: "Cotações (teste)", monthly: 49.9, setup: 120 }, "05.19": { name: "Notas de entrada (teste)", monthly: 30, setup: 0 } } as const;
const BASE_UNITS = ["01.03", "01.04", "05.04", "07.01", "07.02"];
const ENV_KEYS = ["ERP_INTERCERT_URL", "ERP_INTERCERT_AMBIENTE", "ERP_INTERCERT_TOKEN_LICENCAS", "ERP_INTERCERT_SEGREDO_ASSINATURA"] as const;
const savedEnv: Record<string, string | undefined> = {};
let erp: FakeErp;

const TODAY = dateKey(new Date());
const nextMonth = (() => {
  const [y, m] = TODAY.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
})();
const issued = async (clientId: string) => (await getById<ErpLicenseRecord>(COLLECTIONS.erpLicenses, `homologacao__${clientId}`))?.issuedVersion ?? 0;
const amendmentsOf = (contractId: string) => list<ContractAmendment>(COLLECTIONS.contractAmendments, { where: [["contractId", "==", contractId]] });
const tasksOf = async (clientId: string, department: string) => (await list<Task>(COLLECTIONS.tasks, { where: [["clientId", "==", clientId]] })).filter((t) => t.departmentId === department);
const financeTasks = (clientId: string) => tasksOf(clientId, "financeiro");
const monthAfter = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};
const openMonthly = async (contractId: string) =>
  (await list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", contractId]] }))
    .filter((b) => b.type === "mensalidade" && b.status === "aberta")
    .sort((x, y) => (x.installment ?? 0) - (y.installment ?? 0));
const turnOn = async (clientId: string, code: string, reason: string) => submitLicenseChange({ clientId, draft: [{ code, state: "active" }], baseVersion: await issued(clientId), reason, actor: ANA, canApprove: false });
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00.000Z`) + n * 86_400_000).toISOString().slice(0, 10);
const brDay = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
/** Muda a data de um item da licença confirmada (o tempo «passa» sem esperar o dia chegar). */
async function moveLicenseDate(clientId: string, code: string, patch: { until?: string; effectiveAt?: string }) {
  const id = `homologacao__${clientId}`;
  const record = (await getById<ErpLicenseRecord>(COLLECTIONS.erpLicenses, id))!;
  const items = record.current!.items.map((i) => (i.code === code ? { ...i, ...patch } : i));
  await docdb.collection(COLLECTIONS.erpLicenses).doc(id).update({ current: { ...record.current!, items } });
}

function price(monthly: number, setup: number): PriceVersion {
  return { version: 1, validFrom: "2026-01-01", validTo: null, model: "fixo", monthly, unitPrice: 0, includedQuantity: 0, unitLabel: null, tiers: [], setup, reason: "Tabela de teste", createdAt: "2026-01-01T12:00:00.000Z", createdBy: ANA } as PriceVersion;
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  process.env.ERP_INTERCERT_URL = "http://localhost:9";
  process.env.ERP_INTERCERT_AMBIENTE = "homologacao";
  process.env.ERP_INTERCERT_TOKEN_LICENCAS = "token-de-teste";
  process.env.ERP_INTERCERT_SEGREDO_ASSINATURA = "segredo-de-teste-com-mais-de-32-caracteres!";
  erp = createFakeErp();
  setErpFetch(erp.fetch);
  resetCatalogCache();
  await importErpCatalog(null);
  erp.addCompany(COMPANY_D, "Loja D", BASE_UNITS);
  erp.addCompany(COMPANY_E, "Loja E", BASE_UNITS);
  const sql = docdb.sql();
  await sql`delete from interos.product_modules where id = any(${Object.keys(PRICED)})`;
  for (const [code, p] of Object.entries(PRICED)) {
    await create(COLLECTIONS.productModules, { code, name: p.name, summary: null, status: "a_venda", segments: [], requiresCommercial: [], notes: null, prices: [price(p.monthly, p.setup)], updatedBy: ANA } as never, code);
  }
  await create(COLLECTIONS.products, { name: `ERP Intercert ${RUN}`, category: "erp", active: true, setupPrice: 0, monthlyPrice: 0, hardwarePrice: 0, billingType: "recorrente", commission: { setupPct: 0, recurringPct: 0, hardwarePct: 0, recurringReleaseInstallment: 1 }, order: 99 } as never, ERP_PRODUCT);
  for (const [id, name] of [
    [CLIENT_D, "Loja D Teste"],
    [CLIENT_E, "Loja E Teste"],
  ]) {
    await create<Client>(COLLECTIONS.clients, { legalName: name, tradeName: name, status: "ativo", address: {}, mrr: 0, tags: [] } as never, id);
  }
  await linkClientToErp({ clientId: CLIENT_D, environment: "homologacao", erpCompanyId: COMPANY_D, erpCompanyName: "Loja D", cnpj: null, erpKind: "varejo", method: "identificacao", actor: ANA });
  await linkClientToErp({ clientId: CLIENT_E, environment: "homologacao", erpCompanyId: COMPANY_E, erpCompanyName: "Loja E", cnpj: null, erpKind: "varejo", method: "identificacao", actor: ANA });
  // D: contrato liberado com o pacote do ERP (assinado pela cliente) e a mensalidade do mês que vem em aberto.
  await create<Contract>(
    COLLECTIONS.contracts,
    {
      clientId: CLIENT_D,
      number: `CT-${RUN}`,
      version: 1,
      status: "liberado",
      items: [{ productId: ERP_PRODUCT, productName: "ERP Intercert", quantity: 1, setupValue: 0, monthlyValue: 300, hardwareValue: 0, discountPct: 0, erp: { kind: "pacote", packageId: `${RUN}_pkg`, packageName: "Varejo", packageVersion: 1, units: BASE_UNITS, unitNames: BASE_UNITS } }],
      setupTotal: 0,
      monthlyTotal: 300,
      hardwareTotal: 0,
      billingDay: 10,
      recurrence: "mensal",
      termMonths: 12,
      paymentMethod: "boleto",
      signers: [{ ...SIGNER, status: "assinado" }],
      financialStatus: "aprovado",
      documentIds: [],
    } as never,
    CONTRACT_D,
  );
  await create<Billing>(COLLECTIONS.billing, { clientId: CLIENT_D, contractId: CONTRACT_D, type: "mensalidade", competence: nextMonth, installment: 2, amount: 300, dueDate: `${nextMonth}-10T12:00:00.000Z`, status: "aberta", method: "boleto" } as never, billingDocId(CONTRACT_D, "mensalidade", 2));
});

afterAll(async () => {
  setErpFetch(null);
  resetCatalogCache();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  const sql = docdb.sql();
  await sql`delete from interos.notifications where data->>'entityId' in (select id from interos.tasks where data->>'clientId' = any(${CLIENTS}))`;
  await sql`delete from interos.notifications where data->>'entityId' in (select id from interos.erp_change_requests where data->>'clientId' = any(${CLIENTS}))`;
  await sql`delete from interos.tasks where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.contract_amendments where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.billing where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.documents where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.client_products where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.contracts where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.erp_change_requests where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.erp_licenses where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.erp_links where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.events where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.timeline_events where data->>'clientId' = any(${CLIENTS})`;
  await sql`delete from interos.product_modules where id = any(${Object.keys(PRICED)})`;
  await sql`delete from interos.products where id = ${ERP_PRODUCT}`;
  await sql`delete from interos.clients where id = any(${CLIENTS})`;
});

describe("módulo cobrado ligado no ERP", () => {
  it("a licença inicial não mexe no contrato (é o que a empresa já usava)", async () => {
    const change = await turnOn(CLIENT_D, "05.02", "Primeira licença pelo INTEROS");
    expect(change.status).toBe("aplicada");
    expect(change.initial).toBe(true);
    expect((await getChange(change.id))?.contractSync ?? null).toBeNull();
    expect(await amendmentsOf(CONTRACT_D)).toHaveLength(0);
  });

  let changeId = "";
  it("vira aditivo aplicado na hora: item do módulo, mensalidade refeita e implantação à parte", async () => {
    const change = await turnOn(CLIENT_D, "05.06", "Cliente pediu cotações");
    changeId = change.id;
    expect(change.status).toBe("aplicada");
    expect(change.contractSync).toMatchObject({ status: "aditivo", contractId: CONTRACT_D, amendmentNumber: `CT-${RUN}-A01`, monthly: 49.9, setup: 120 });

    const [a] = await amendmentsOf(CONTRACT_D);
    expect(a).toMatchObject({ status: "aplicado", source: "erp", erpChangeId: change.id, appliedBeforeSignature: true, requiresSignature: true, effectiveFrom: TODAY, kind: "itens" });
    expect(a.documentHash).toMatch(/^sha256:/);
    expect(a.signers?.map((s) => s.status)).toEqual(["pendente"]);

    const contract = (await getById<Contract>(COLLECTIONS.contracts, CONTRACT_D))!;
    expect(contract.version).toBe(2);
    expect([contract.monthlyTotal, contract.setupTotal]).toEqual([349.9, 120]);
    expect(contract.items).toHaveLength(2);
    // O pacote continua com a sua origem e sem início por aditivo; o módulo entra com a origem e o início.
    expect(contract.items[0].erp?.kind).toBe("pacote");
    expect(contract.items[0].since).toBeUndefined();
    expect(contract.items[1]).toMatchObject({ productId: ERP_PRODUCT, productName: `ERP Intercert ${RUN} — módulo Cotações (teste)`, quantity: 1, monthlyValue: 49.9, setupValue: 120, erp: { kind: "modulo", unit: "05.06", unitName: "Cotações (teste)", priceVersion: 1, changeId: change.id } });
    expect(contract.items[1].since).toMatchObject({ amendmentId: a.id, installment: 2 });

    const billings = await list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", CONTRACT_D]] });
    expect(billings.find((b) => b.id === billingDocId(CONTRACT_D, "mensalidade", 2))?.status).toBe("cancelada");
    expect(billings.filter((b) => b.type === "mensalidade" && b.status === "aberta").map((b) => [b.installment, b.amount])).toEqual([[2, 349.9]]);
    expect(billings.filter((b) => b.type === "setup" && b.status === "aberta").map((b) => b.amount)).toEqual([120]);
  });

  it("módulo com implantação: tarefa para a Implantação agendar com o cliente (sem valores, uma por alteração)", async () => {
    const tasks = await tasksOf(CLIENT_D, "implantacao");
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ title: "Agendar a implantação: Cotações (teste) — Loja D Teste", processType: "contract", processId: CONTRACT_D, origin: "automacao" });
    expect(tasks[0].description).toContain("05.06 Cotações (teste) tem implantação");
    expect(tasks[0].description).toContain("Cliente pediu cotações");
    expect(tasks[0].description).not.toMatch(/R\$/);
  });

  it("a mesma alteração não gera outro aditivo", async () => {
    expect(await syncContractForErpChange(changeId)).toBeNull();
    expect(await amendmentsOf(CONTRACT_D)).toHaveLength(1);
  });

  it("a assinatura registrada depois mantém o aditivo aplicado", async () => {
    const [a] = await amendmentsOf(CONTRACT_D);
    const r = await registerAmendmentSignature({ amendmentId: a.id, email: SIGNER.email, signedAt: TODAY, description: "Termo assinado e devolvido por e-mail" }, ANA);
    expect(r.allSigned).toBe(true);
    expect(r.amendment.status).toBe("aplicado");
    const saved = (await getById<ContractAmendment>(COLLECTIONS.contractAmendments, a.id))!;
    expect(saved.status).toBe("aplicado");
    expect(saved.signedAt).toBeTruthy();
    await expect(registerAmendmentSignature({ amendmentId: a.id, email: SIGNER.email, signedAt: TODAY, description: "Registro repetido do termo" }, ANA)).rejects.toThrow("não espera assinatura");
  });

  it("item sem preço liga como cortesia: sem aditivo", async () => {
    const change = await turnOn(CLIENT_D, "05.08", "Etiquetas como cortesia");
    expect(change.contractSync).toMatchObject({ status: "sem_cobranca", message: "Nada a cobrar: 1 sem preço (cortesia)." });
    expect(await amendmentsOf(CONTRACT_D)).toHaveLength(1);
  });

  it("com outro aditivo em andamento, fica com o Financeiro (tarefa com o valor)", async () => {
    const draft = await createAmendment({ contractId: CONTRACT_D, effectiveFrom: TODAY, reason: "Troca do dia de vencimento", conditions: { billingDay: 15 } }, ANA);
    const change = await turnOn(CLIENT_D, "05.19", "Notas de entrada");
    expect(change.contractSync).toMatchObject({ status: "manual", amendmentId: null });
    const tasks = await financeTasks(CLIENT_D);
    const task = tasks.find((t) => t.title.startsWith("Incluir no contrato o módulo ligado no ERP"));
    expect(task?.description).toContain(draft.number);
    // formatCurrency separa «R$» do valor com espaço não separável
    expect(task?.description).toMatch(/R\$\s30,00\/mês/);
    expect(await amendmentsOf(CONTRACT_D)).toHaveLength(2);
    await cancelAmendment(draft.id, "Teste: cancelar o rascunho", ANA);
  });

  it("aditivo do Financeiro depois: cada item mantém a sua origem do ERP e o módulo, o início por aditivo", async () => {
    const before = (await getById<Contract>(COLLECTIONS.contracts, CONTRACT_D))!;
    const since = before.items[1].since;
    // Tela nova: as linhas levam a chave da origem (aqui fora de ordem) e o pacote sobe para R$ 320,00.
    const rows = [...before.items].reverse().map((i) => ({ productId: i.productId, productName: i.productName, quantity: i.quantity, setupValue: i.setupValue, monthlyValue: i.erp?.kind === "pacote" ? 320 : i.monthlyValue, hardwareValue: i.hardwareValue, discountPct: i.discountPct, erpKey: erpRefKey(i.erp) }));
    const a = await createAmendment({ contractId: CONTRACT_D, effectiveFrom: TODAY, reason: "Reajuste combinado do pacote", requiresSignature: false, items: rows }, ANA);
    await applyAmendment(a.id, ANA);
    const after = (await getById<Contract>(COLLECTIONS.contracts, CONTRACT_D))!;
    const pkg = after.items.find((i) => i.erp?.kind === "pacote");
    const mod = after.items.find((i) => i.erp?.kind === "modulo");
    expect(pkg).toMatchObject({ monthlyValue: 320 });
    expect(pkg?.since).toBeUndefined();
    expect(mod).toMatchObject({ monthlyValue: 49.9, erp: { unit: "05.06" } });
    expect(mod?.since).toEqual(since);
  });

  it("módulo cobrado à parte desligado: aditivo de retirada sem assinatura; boleto já emitido fica e a seguinte vem sem ele", async () => {
    const before = (await getById<Contract>(COLLECTIONS.contracts, CONTRACT_D))!;
    // A mensalidade do mês que vem já tem boleto (emitido à mão) e a do outro mês ainda não.
    const [issuedBill] = await openMonthly(CONTRACT_D);
    await docdb.collection(COLLECTIONS.billing).doc(issuedBill.id).update({ provider: "manual", boleto: { linhaDigitavel: "23790.00000 00000.000000 00000.000000 1 00000000036990" } });
    const third = monthAfter(nextMonth);
    await create<Billing>(COLLECTIONS.billing, { clientId: CLIENT_D, contractId: CONTRACT_D, type: "mensalidade", competence: third, installment: 3, amount: before.monthlyTotal, dueDate: `${third}-10T12:00:00.000Z`, status: "aberta", method: "boleto" } as never, billingDocId(CONTRACT_D, "mensalidade", 3));

    const change = await submitLicenseChange({ clientId: CLIENT_D, draft: [{ code: "05.06", state: "inactive" }], baseVersion: await issued(CLIENT_D), reason: "Cliente não usa mais cotações", actor: ANA, canApprove: true });
    expect(change.status).toBe("aplicada");
    expect(change.contractSync).toMatchObject({ status: "aditivo", message: "1 módulo cobrado à parte saiu do contrato por aditivo, sem assinatura.", removalAmendmentNumber: `CT-${RUN}-A04` });

    const removal = (await amendmentsOf(CONTRACT_D)).find((a) => a.number === `CT-${RUN}-A04`)!;
    expect(removal).toMatchObject({ status: "aplicado", source: "erp", erpChangeId: change.id, erpTurnedOff: ["05.06"], requiresSignature: false, effectiveFrom: TODAY, createdBy: ANA.id });
    expect(removal.appliedBeforeSignature).toBeUndefined();
    expect(removal.reason).toContain("Módulo desligado no ERP: 05.06 Cotações (teste)");
    expect(removal.reason).toContain("Cliente não usa mais cotações");
    expect(removal.billingsRebuilt?.keptIssued).toEqual([issuedBill.id]);

    const after = (await getById<Contract>(COLLECTIONS.contracts, CONTRACT_D))!;
    expect(after.version).toBe(before.version + 1);
    expect(after.items.map((i) => i.erp?.kind)).toEqual(["pacote"]);
    expect(after.monthlyTotal).toBe(320);
    // O boleto emitido fica com o módulo (o cliente paga esse com ele); a mensalidade seguinte já vem sem.
    expect((await openMonthly(CONTRACT_D)).map((b) => [b.id === issuedBill.id, b.installment, b.amount])).toEqual([
      [true, 2, before.monthlyTotal],
      [false, 3, 320],
    ]);

    // Tirar sozinho dispensa a tarefa de antes; a implantação ainda em aberto fica para o Financeiro conferir.
    const tasks = await financeTasks(CLIENT_D);
    expect(tasks.find((t) => t.title.startsWith("Tirar do contrato o módulo desligado no ERP"))).toBeUndefined();
    const setup = tasks.find((t) => t.title.startsWith("Conferir a implantação do módulo desligado no ERP"));
    expect(setup?.description).toContain("05.06 Cotações (teste)");
    expect(setup?.description).toMatch(/Adesão 1 de R\$\s120,00/);
    expect(setup?.processId).toBe(CONTRACT_D);
  });

  it("ligar de novo com o boleto já emitido: entra na mensalidade seguinte (início do item também)", async () => {
    const change = await turnOn(CLIENT_D, "05.06", "Cliente voltou a usar cotações");
    expect(change.contractSync).toMatchObject({ status: "aditivo", amendmentNumber: `CT-${RUN}-A05` });
    expect(change.contractSync?.message).toBe("1 módulo cobrado entrou no contrato por aditivo. O cliente assina depois.");
    const contract = (await getById<Contract>(COLLECTIONS.contracts, CONTRACT_D))!;
    const mod = contract.items.find((i) => i.erp?.kind === "modulo");
    expect(mod?.since).toMatchObject({ installment: 3 });
    expect((await openMonthly(CONTRACT_D)).map((b) => [b.installment, b.amount])).toEqual([
      [2, 369.9],
      [3, 369.9],
    ]);
    // Outra alteração com implantação: outra tarefa da Implantação.
    expect(await tasksOf(CLIENT_D, "implantacao")).toHaveLength(2);
  });

  it("desligamento agendado de módulo cobrado à parte: fica até a data e a rotina diária tira na data (2c-2)", async () => {
    const day = `${monthAfter(nextMonth)}-01`;
    const change = await submitLicenseChange({ clientId: CLIENT_D, draft: [{ code: "05.06", state: "suspension_scheduled", effectiveAt: `${day}T12:00:00.000Z` }], baseVersion: await issued(CLIENT_D), reason: "Cotações até o fim do mês que vem", actor: ANA, canApprove: true });
    expect(change.status).toBe("aplicada");
    expect(change.contractSync?.message).toBe(`1 módulo cobrado à parte sai do contrato na data do desligamento agendado (${brDay(day)}), por aditivo sem assinatura.`);
    expect((await getById<Contract>(COLLECTIONS.contracts, CONTRACT_D))!.items.some((i) => i.erp?.kind === "modulo")).toBe(true);
    expect((await financeTasks(CLIENT_D)).filter((t) => t.title.includes("desligamento agendado"))).toEqual([]);

    // Antes da data, a rotina não mexe no contrato.
    await erpLicenseSweep();
    expect((await amendmentsOf(CONTRACT_D)).map((a) => a.number)).not.toContain(`CT-${RUN}-A06`);

    // A data chegou: aditivo de retirada sem assinatura, com o autor e o motivo da alteração que agendou.
    await moveLicenseDate(CLIENT_D, "05.06", { effectiveAt: `${TODAY}T00:00:00-03:00` });
    const run = await erpLicenseSweep();
    expect(run.skipped).toBe(false);
    expect(run.errors).toEqual([]);
    const removal = (await amendmentsOf(CONTRACT_D)).find((a) => a.number === `CT-${RUN}-A06`)!;
    expect(removal).toMatchObject({ status: "aplicado", source: "erp", erpChangeId: change.id, erpTurnedOff: ["05.06"], requiresSignature: false, effectiveFrom: TODAY, createdBy: ANA.id });
    expect(removal.reason).toContain(`Módulo desligado no ERP (desligamento agendado para ${brDay(TODAY)}): 05.06 Cotações (teste)`);
    expect(removal.reason).toContain("Cotações até o fim do mês que vem");
    const contract = (await getById<Contract>(COLLECTIONS.contracts, CONTRACT_D))!;
    expect(contract.items.map((i) => i.erp?.kind)).toEqual(["pacote"]);
    expect(contract.monthlyTotal).toBe(320);
    // A mensalidade com boleto emitido fica; a seguinte vem sem o módulo. A implantação que ficou em aberto vai ao Financeiro.
    expect((await openMonthly(CONTRACT_D)).map((b) => [b.installment, b.amount])).toEqual([
      [2, 369.9],
      [3, 320],
    ]);
    const setupTasks = async () => (await financeTasks(CLIENT_D)).filter((t) => t.title.startsWith("Conferir a implantação do módulo desligado no ERP"));
    expect(await setupTasks()).toHaveLength(2);

    // Rodar de novo não repete nada.
    await erpLicenseSweep();
    expect((await amendmentsOf(CONTRACT_D)).filter((a) => a.erpTurnedOff?.length)).toHaveLength(2);
    expect(await setupTasks()).toHaveLength(2);
  });
});

describe("cliente sem contrato", () => {
  it("liga sem cobrança e registra o motivo (sem tarefa do Financeiro; a implantação, sim)", async () => {
    await turnOn(CLIENT_E, "05.02", "Primeira licença pelo INTEROS");
    const change = await turnOn(CLIENT_E, "05.06", "Cotações para teste");
    expect(change.contractSync).toMatchObject({ status: "sem_contrato", message: "Cliente sem contrato valendo: ligou sem cobrança." });
    const stored = (await getById<ErpChangeRequest>(COLLECTIONS.erpChangeRequests, change.id))!;
    expect(stored.contractSync?.status).toBe("sem_contrato");
    expect(await financeTasks(CLIENT_E)).toHaveLength(0);
    expect((await tasksOf(CLIENT_E, "implantacao")).map((t) => t.title)).toEqual(["Agendar a implantação: Cotações (teste) — Loja E Teste"]);
  });
});

describe("teste grátis (rotina diária, 2c-2)", () => {
  const vendas = async () => (await tasksOf(CLIENT_E, "vendas")).map((t) => ({ title: t.title, dueAt: t.dueAt, origin: t.origin }));

  it("acaba em até 3 dias: tarefa para o vendedor com prazo no fim do teste, uma só", async () => {
    const last = addDays(TODAY, 2);
    const until = `${last}T23:59:59-03:00`;
    const change = await submitLicenseChange({ clientId: CLIENT_E, draft: [{ code: "05.19", state: "trial", until }], baseVersion: await issued(CLIENT_E), reason: "Teste de notas de entrada", actor: ANA, canApprove: false });
    expect(change.status).toBe("aplicada");
    await erpLicenseSweep();
    await erpLicenseSweep();
    expect(await vendas()).toEqual([{ title: `Teste grátis de Notas de entrada (teste) acaba em ${brDay(last)} — Loja E Teste`, dueAt: new Date(until).toISOString(), origin: "automacao" }]);
    const task = (await tasksOf(CLIENT_E, "vendas"))[0];
    expect(task.description).toContain("(em 2 dias)");
    expect(task.description).not.toMatch(/R\$/);
  });

  it("acabou sem contratar: outra tarefa, no dia, uma só", async () => {
    const last = addDays(TODAY, -1);
    await moveLicenseDate(CLIENT_E, "05.19", { until: `${last}T23:59:59-03:00` });
    await erpLicenseSweep();
    await erpLicenseSweep();
    const titles = (await vendas()).map((t) => t.title);
    expect(titles).toHaveLength(2);
    expect(titles).toContain("Teste grátis de Notas de entrada (teste) acabou sem contratar — Loja E Teste");
    const ended = (await tasksOf(CLIENT_E, "vendas")).find((t) => t.title.includes("acabou"))!;
    expect(ended.description).toContain(`acabou em ${brDay(last)} e o cliente não contratou`);
  });
});
