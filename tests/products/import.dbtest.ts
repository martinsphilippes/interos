/**
 * Importação da planilha de cadastro de produtos no banco (npm run test:db): a planilha cria roteiro de implantação,
 * produtos (com perfil fiscal), equipamento vinculado, ficha e preço de módulo e um pacote à venda pelo portal; a mesma
 * planilha importada de novo não muda nada (idempotente); uma alteração vira atualização, com versão de preço nova; e o
 * modelo baixado com o cadastro atual (botão "Baixar modelo") volta sem mudar os registros gravados. A planilha não
 * mostra os adicionais sugeridos do pacote: não os apaga, e a versão que ela cria herda os da versão que valia.
 *
 * Isolamento: códigos, nomes e SKU com o sufixo da execução; módulos 98.xx que não existem no catálogo (o mapa de
 * unidades é do próprio teste). Tudo o que foi criado é apagado no fim, junto com os eventos.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docdb } from "@/server/docdb";
import { list } from "@/server/db";
import { COLLECTIONS, type DomainEvent, type ImplementationTemplate, type Product, type StockItem } from "@/domain/types";
import type { QuoteUnit } from "@/domain/products/quote";
import { dateKey } from "@/lib/format";
import { packageAddons } from "@/domain/products/commercial";
import { addProductPackageVersion, listCommercialModules, listProductPackages } from "@/server/products/service";
import { EQUIPMENT, IMPLEMENTATION, MODULES } from "@/server/products/import/layout";
import { buildImportPlan, planDigest, planHasErrors, type ImportState } from "@/server/products/import/plan";
import { loadImportContext, loadImportState } from "@/server/products/import/state";
import { applyImportPlan } from "@/server/products/import/apply";
import { currentTemplateContent } from "@/server/products/import/export";
import { buildProductTemplate } from "@/server/products/import/template";
import { readImportWorkbook } from "@/server/products/import/workbook";
import type { ImportPlan } from "@/server/products/import/types";
import { Sheet } from "./import-fixtures";

const RUN = Date.now().toString(36).toUpperCase();
const ERP = `T${RUN}-ERP`;
const HW = `T${RUN}-HW`;
const TEMPLATE = `Roteiro teste ${RUN}`;
const SKU = `T${RUN}-IMP`;
const PACKAGE = `Pacote teste ${RUN}`;
const PDV = "98.01";
const CAIXA = "98.02";
/** Só existe no mapa de unidades do teste (não ganha ficha nem linha na planilha): é o adicional sugerido do pacote. */
const LOJA = "98.03";
const MODULE_CODES = [PDV, CAIXA];
const user = { id: `imp_${RUN}`, name: "Ana Produtos", departmentId: "administrativo" as const };
const units = new Map<string, QuoteUnit>(
  [
    { code: PDV, name: "PDV de teste", requires: [CAIXA] },
    { code: CAIXA, name: "Caixa de teste", requires: [] },
    { code: LOJA, name: "Loja de teste", requires: [] },
  ].map((u) => [u.code, { module: "98", moduleName: "Testes", sellable: true, ...u }]),
);

function day(offset: number): string {
  return dateKey(new Date(Date.now() + offset * 86_400_000));
}

/** A data como a equipe digita na planilha (dd/mm/aaaa). */
function typed(key: string): string {
  return `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;
}

/** Estado do banco com o catálogo de teste (os módulos 98.xx não existem no catálogo do ERP). */
async function state(): Promise<ImportState> {
  return { ...(await loadImportState()), units, unitKinds: new Map() };
}

function planOf(sheet: Sheet, current: ImportState): ImportPlan {
  return buildImportPlan(sheet.data, current, { fileName: `cadastro-${RUN}.xlsx`, fileHash: "a".repeat(64), can: () => true });
}

const errors = (plan: ImportPlan) => plan.issues.filter((i) => i.severity === "error").map((i) => `${i.sheet}:${i.row ?? ""}:${i.column ?? ""} ${i.message}`);
const kinds = (plan: ImportPlan) => [...plan.templates, ...plan.products, ...plan.items, ...plan.modules, ...plan.packages].map((e) => `${e.kind} ${e.label}`);

/** A planilha preenchida pela equipe (as alterações da segunda rodada entram por `changes`). */
function filledSheet(changes: { erpMonthly?: number; pdvMonthly?: number; pdvValidFrom?: string; packageMonthly?: number; packageValidFrom?: string } = {}): Sheet {
  return new Sheet()
    .product(6, { code: ERP, name: `ERP teste ${RUN}`, description: "ERP completo para o varejo.", monthly: changes.erpMonthly ?? 350, template: TEMPLATE, implementationDays: 20, serviceCode: "1.05", issRate: 0.02 })
    .product(7, { code: HW, name: `Kit PDV teste ${RUN}`, category: "Outro", billing: "Único", setup: 0, monthly: 0, hardware: 2400, commissionSetup: 0, commissionMonthly: 0, commissionHardware: 0.03, nature: "Equipamento (hardware)", ncm: "8470.50.10", cfop: "5102" })
    .row(IMPLEMENTATION, 8, { template: TEMPLATE, phase: "Kickoff", kind: "Tarefa", description: "Reunião de início", due: 1, required: "Sim" })
    .row(IMPLEMENTATION, 9, { template: TEMPLATE, phase: "Configuração", kind: "Tarefa", description: "Cadastrar produtos", details: "Importar a lista do cliente", due: 3, required: "Sim", role: "Implantação" })
    .row(IMPLEMENTATION, 10, { template: TEMPLATE, phase: "Kickoff", kind: "Item de checklist", description: "Contrato assinado", required: "Não" })
    .row(EQUIPMENT, 5, { product: HW, item: `Impressora teste ${RUN}`, sku: SKU.toLowerCase(), manufacturer: "Elgin", model: "i9", units: 1, serial: "Sim", origin: "Estoque próprio", min: 2 })
    .row(MODULES, 7, { code: PDV, name: "PDV", summary: "Frente de caixa com TEF.", status: "À venda", model: "Mensalidade fixa", monthly: changes.pdvMonthly ?? 49.9, setup: 100, ...(changes.pdvValidFrom ? { validFrom: changes.pdvValidFrom } : {}) })
    .row(MODULES, 8, { code: CAIXA, status: "Em definição", model: "Mensalidade fixa", monthly: 19.9 })
    .pkg("F", { name: PACKAGE, segment: "Varejo", description: "PDV e caixa.", status: "À venda", monthly: changes.packageMonthly ?? 299, setup: 500, portal: "Sim", contract: ERP, discount: 0.1, ...(changes.packageValidFrom ? { validFrom: changes.packageValidFrom } : {}) }, [PDV, CAIXA]);
}

let planHash = "";

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  await docdb.sql()`delete from interos.product_modules where id = any(${MODULE_CODES})`;
});

afterAll(async () => {
  const sql = docdb.sql();
  const products = (await list<Product>(COLLECTIONS.products)).filter((p) => p.code?.startsWith(`T${RUN}`)).map((p) => p.id);
  const items = (await list<StockItem>(COLLECTIONS.stockItems)).filter((i) => i.sku === SKU).map((i) => i.id);
  const templates = (await list<ImplementationTemplate>(COLLECTIONS.implementationTemplates)).filter((t) => t.name === TEMPLATE).map((t) => t.id);
  const packages = (await listProductPackages()).filter((p) => p.name === PACKAGE).map((p) => p.id);
  const ids = [...products, ...items, ...templates, ...packages, ...MODULE_CODES, planHash.slice(0, 16)].filter(Boolean);
  await sql`delete from interos.products where id = any(${products})`;
  await sql`delete from interos.stock_items where id = any(${items})`;
  await sql`delete from interos.implementation_templates where id = any(${templates})`;
  await sql`delete from interos.product_packages where id = any(${packages})`;
  await sql`delete from interos.product_modules where id = any(${MODULE_CODES})`;
  await sql`delete from interos.events where data->>'entityId' = any(${ids}) or data->>'actorId' = ${user.id}`;
});

describe("importação da planilha de cadastro de produtos", () => {
  it("cadastro vazio: grava tudo pelos serviços, com o vínculo entre os registros e o resumo na auditoria", async () => {
    const current = await state();
    const plan = planOf(filledSheet(), current);
    expect(errors(plan)).toEqual([]);
    expect(planHasErrors(plan)).toBe(false);
    expect(kinds(plan)).toEqual([
      `create ${TEMPLATE}`,
      `create ${ERP} · ERP teste ${RUN}`,
      `create ${HW} · Kit PDV teste ${RUN}`,
      `create Impressora teste ${RUN}`,
      `create ${PDV} · PDV`,
      `create ${CAIXA} · Caixa de teste`,
      `create ${PACKAGE}`,
    ]);

    planHash = planDigest(plan);
    const report = await applyImportPlan(plan, current, user, planHash);
    expect(report.failures).toEqual([]);
    expect(report).toMatchObject({ created: 7, updated: 0, unchanged: 0 });

    const products = (await list<Product>(COLLECTIONS.products)).filter((p) => p.code?.startsWith(`T${RUN}`));
    const erp = products.find((p) => p.code === ERP)!;
    const hw = products.find((p) => p.code === HW)!;
    const template = (await list<ImplementationTemplate>(COLLECTIONS.implementationTemplates)).find((t) => t.name === TEMPLATE)!;
    expect(template).toMatchObject({ totalDays: 20, active: true });
    expect(template.phases.map((p) => [p.key, p.tasks.map((t) => t.title), p.checklist.map((c) => c.label)])).toEqual([
      ["kickoff", ["Reunião de início"], ["Contrato assinado"]],
      ["configuracao", ["Cadastrar produtos"], []],
    ]);
    expect(erp).toMatchObject({ name: `ERP teste ${RUN}`, category: "erp", billingType: "ambos", setupPrice: 1500, monthlyPrice: 350, implementationTemplateId: template.id, implementationDays: 20, active: true });
    expect(erp.fiscal).toMatchObject({ nature: "software", serviceCode: "1.05", issRate: 2, updatedBy: user.id });
    expect(hw).toMatchObject({ category: "outro", billingType: "unico", hardwarePrice: 2400, commission: { hardwarePct: 3 } });
    expect(hw.fiscal).toMatchObject({ nature: "equipamento", ncm: "84705010", cfop: "5102" });

    const item = (await list<StockItem>(COLLECTIONS.stockItems)).find((i) => i.sku === SKU)!;
    expect(item).toMatchObject({ name: `Impressora teste ${RUN}`, manufacturer: "Elgin", model: "i9", serialControlled: true, origin: "estoque", minQuantity: 2, active: true });
    expect(item.products.map((l) => [l.productId, l.units])).toEqual([[hw.id, 1]]);

    const modules = (await listCommercialModules()).filter((m) => MODULE_CODES.includes(m.code));
    expect(modules.map((m) => [m.code, m.name, m.status, m.prices.map((v) => [v.version, v.monthly, v.setup, v.validFrom])])).toEqual([
      [PDV, "PDV", "a_venda", [[1, 49.9, 100, current.today]]],
      [CAIXA, "Caixa de teste", "rascunho", [[1, 19.9, 0, current.today]]],
    ]);

    const pkg = (await listProductPackages()).find((p) => p.name === PACKAGE)!;
    expect(pkg).toMatchObject({ segment: "varejo", description: "PDV e caixa.", status: "a_venda", partnerSale: { enabled: true, contractProductId: erp.id, maxDiscountPct: 10 } });
    expect(pkg.versions.map((v) => [v.version, v.units, v.monthly, v.setup, v.validFrom])).toEqual([[1, [PDV, CAIXA], 299, 500, current.today]]);

    const summary = (await list<DomainEvent>(COLLECTIONS.events, { where: [["entityId", "==", planHash.slice(0, 16)]] })).filter((e) => e.type === "product_import.applied");
    expect(summary).toHaveLength(1);
    expect(summary[0]).toMatchObject({ actorId: user.id, title: `Planilha de produtos importada: cadastro-${RUN}.xlsx`, payload: { created: 7, planHash, sections: { products: { created: 2 }, packages: { created: 1 } } } });
  });

  it("a mesma planilha de novo: nada muda (casa por código, SKU e nome) e a prévia não tem o que gravar", async () => {
    const plan = planOf(filledSheet(), await state());
    expect(errors(plan)).toEqual([]);
    const changed = [...plan.templates, ...plan.products, ...plan.items, ...plan.modules, ...plan.packages].filter((e) => e.kind !== "unchanged");
    expect(changed.map((e) => ({ label: e.label, changes: e.changes }))).toEqual([]);
  });

  it("alteração: preço do produto e versão de preço nova do módulo (a de hoje não se sobrepõe: data futura)", async () => {
    const sameDay = planOf(filledSheet({ pdvMonthly: 59.9 }), await state());
    expect(errors(sameDay)).toEqual([expect.stringMatching(/^Módulos ERP:7:Z .*Para corrigir a versão de hoje, cancele-a e crie de novo\.$/)]);

    const from = day(30);
    const current = await state();
    const plan = planOf(filledSheet({ erpMonthly: 390, pdvMonthly: 59.9, pdvValidFrom: `${from.slice(8, 10)}/${from.slice(5, 7)}/${from.slice(0, 4)}` }), current);
    expect(errors(plan)).toEqual([]);
    expect(kinds(plan).filter((k) => !k.startsWith("unchanged"))).toEqual([`update ${ERP} · ERP teste ${RUN}`, `update ${PDV} · PDV`]);

    const report = await applyImportPlan(plan, current, user, planDigest(plan));
    expect(report).toMatchObject({ created: 0, updated: 2, unchanged: 5, failures: [] });
    expect((await list<Product>(COLLECTIONS.products)).find((p) => p.code === ERP)).toMatchObject({ monthlyPrice: 390, fiscal: { nature: "software" } });
    const pdv = (await listCommercialModules()).find((m) => m.code === PDV)!;
    expect(pdv.prices.map((v) => [v.version, v.monthly, v.validFrom])).toEqual([
      [1, 49.9, current.today],
      [2, 59.9, from],
    ]);

    expect(kinds(planOf(filledSheet({ erpMonthly: 390, pdvMonthly: 59.9, pdvValidFrom: `${from.slice(8, 10)}/${from.slice(5, 7)}/${from.slice(0, 4)}` }), await state())).every((k) => k.startsWith("unchanged"))).toBe(true);
  });

  it("adicionais sugeridos do pacote: a planilha não os mostra nem apaga, e a versão que ela cria herda os da versão que valia", async () => {
    // As mesmas alterações da rodada anterior, para o resto da planilha não ter o que gravar.
    const kept = { erpMonthly: 390, pdvMonthly: 59.9, pdvValidFrom: typed(day(30)) };
    const pkg = (await listProductPackages()).find((p) => p.name === PACKAGE)!;
    expect(pkg.versions.map((v) => [v.version, v.addons])).toEqual([[1, []]]);

    // Pela tela de Pacotes: versão 2 com um adicional sugerido (mesmos módulos e preço).
    const modules = new Map((await listCommercialModules()).map((m) => [m.code, m]));
    await addProductPackageVersion({ id: pkg.id, units: [PDV, CAIXA], addons: [LOJA], monthly: 299, setup: 500, validFrom: day(10), reason: "Adicional sugerido" }, user, units, modules);

    // A mesma planilha: módulos e preço iguais aos da última versão. Nada a gravar; o adicional continua lá.
    const same = planOf(filledSheet(kept), await state());
    expect(errors(same)).toEqual([]);
    expect(kinds(same).every((k) => k.startsWith("unchanged"))).toBe(true);

    // Mensalidade nova na planilha: a importação cria a versão 3 sem tratar de adicionais, e ela herda o da versão 2.
    const current = await state();
    const plan = planOf(filledSheet({ ...kept, packageMonthly: 319, packageValidFrom: typed(day(40)) }), current);
    expect(errors(plan)).toEqual([]);
    expect(kinds(plan).filter((k) => !k.startsWith("unchanged"))).toEqual([`update ${PACKAGE}`]);
    const report = await applyImportPlan(plan, current, user, planDigest(plan));
    expect(report).toMatchObject({ created: 0, updated: 1, unchanged: 6, failures: [] });
    const after = (await listProductPackages()).find((p) => p.id === pkg.id)!;
    expect(after.versions.map((v) => [v.version, v.units, v.monthly, v.validFrom, packageAddons(v)])).toEqual([
      [1, [PDV, CAIXA], 299, current.today, []],
      [2, [PDV, CAIXA], 299, day(10), [LOJA]],
      [3, [PDV, CAIXA], 319, day(40), [LOJA]],
    ]);
  });

  it("modelo baixado com o cadastro atual: importado de volta, os registros gravados não mudam", async () => {
    // O cadastro como a rota GET /api/produtos/modelo o lê, só com os registros desta execução (o banco pode ter outros).
    // Módulos e pacotes (98.xx) não estão no catálogo do ERP, que define as linhas da aba Módulos ERP: a ida e volta
    // deles é coberta em template.test.ts, com o catálogo de referência.
    const { state: loaded, catalog } = await loadImportContext();
    const mine: ImportState = {
      ...loaded,
      products: loaded.products.filter((p) => p.code?.startsWith(`T${RUN}`)),
      templates: loaded.templates.filter((t) => t.name === TEMPLATE),
      stockItems: loaded.stockItems.filter((i) => i.sku === SKU),
    };
    const content = currentTemplateContent(mine, catalog, { equipment: true, implementation: true, fiscal: true, modules: false, packages: false }, "15/12/2026 10:00");
    expect(content.products).toHaveLength(2);
    expect(content.equipment).toHaveLength(1);

    const data = await readImportWorkbook(await buildProductTemplate(content));
    const plan = buildImportPlan(data, loaded, { fileName: `cadastro-baixado-${RUN}.xlsx`, fileHash: "b".repeat(64), can: () => true });
    expect(errors(plan)).toEqual([]);
    expect(kinds(plan)).toEqual([`unchanged ${TEMPLATE}`, `unchanged ${ERP} · ERP teste ${RUN}`, `unchanged ${HW} · Kit PDV teste ${RUN}`, `unchanged Impressora teste ${RUN}`]);
  });
});
