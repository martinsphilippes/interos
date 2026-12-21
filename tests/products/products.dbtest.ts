/**
 * Gestão de Produtos no banco (npm run test:db): ficha comercial (padrões, gravação sem mudança não registra, à venda só
 * se o ERP vende, dependências), versões de preço (a primeira cria a ficha, agendada fecha a anterior, cancelada devolve
 * a vigência, número nunca reaproveitado, duas ao mesmo tempo para a mesma data: uma vale) e pacotes (nome único sem
 * acento/caixa, unidades do catálogo, à venda com versão, nova versão com diferença registrada, cancelamento) e os
 * adicionais sugeridos do pacote (ordem de código, recusas, avisos, diferença registrada, herança quando quem grava não
 * trata deles — a planilha —, e versão antiga, gravada sem o campo, que vale como lista vazia).
 *
 * Isolamento: códigos 98.xx que não existem no catálogo (o mapa de unidades é do próprio teste) e pacotes criados aqui,
 * apagados no fim junto com os eventos.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docdb } from "@/server/docdb";
import { list } from "@/server/db";
import { COLLECTIONS, type DomainEvent } from "@/domain/types";
import type { QuoteUnit } from "@/domain/products/quote";
import { packageAddons, versionAt } from "@/domain/products/commercial";
import { dateKey } from "@/lib/format";
import {
  addModulePrice,
  addProductPackageVersion,
  cancelModulePrice,
  cancelProductPackageVersion,
  createProductPackage,
  listCommercialModules,
  listProductPackages,
  saveCommercialModule,
  updateProductPackage,
} from "@/server/products/service";

const RUN = Date.now().toString(36);
const A = "98.01";
const B = "98.02";
const C = "98.03";
const OFF = "98.09";
const CODES = [A, B, C, OFF];
const actor = { id: `pd_${RUN}`, name: "Ana Produtos", departmentId: "administrativo" };
const units = new Map<string, QuoteUnit>(
  [
    { code: A, name: "PDV de teste", requires: [B] },
    { code: B, name: "Caixa de teste", requires: [] },
    { code: C, name: "Loja de teste", requires: [] },
    { code: OFF, name: "Não homologado", requires: [], sellable: false },
  ].map((u) => [u.code, { module: "98", moduleName: "Testes", sellable: true, ...u }]),
);
const packageIds: string[] = [];

function day(offset: number): string {
  return dateKey(new Date(Date.now() + offset * 86_400_000));
}
const today = day(0);

async function events(entityId: string, type: string): Promise<DomainEvent[]> {
  return (await list<DomainEvent>(COLLECTIONS.events, { where: [["entityId", "==", entityId]] })).filter((e) => e.type === type);
}

async function moduleOf(code: string) {
  return (await listCommercialModules()).find((m) => m.code === code);
}

const fixo = (monthly: number, validFrom: string, reason = "Tabela") => ({ code: A, model: "fixo" as const, monthly, unitPrice: 0, includedQuantity: 0, unitLabel: null, tiers: [], setup: 0, validFrom, reason });

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  const sql = docdb.sql();
  await sql`delete from interos.product_modules where id = any(${CODES})`;
});

afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.product_modules where id = any(${CODES})`;
  if (packageIds.length) await sql`delete from interos.product_packages where id = any(${packageIds})`;
  await sql`delete from interos.events where data->>'entityId' = any(${[...CODES, ...packageIds]})`;
});

describe("ficha comercial", () => {
  it("cria com o que foi informado; gravar igual não registra de novo", async () => {
    const input = { code: C, name: "Loja virtual", summary: "Venda on-line integrada ao estoque.", status: "a_venda" as const, segments: ["varejo" as const], requiresCommercial: [], notes: null };
    const saved = await saveCommercialModule(input, actor, units);
    expect(saved).toMatchObject({ code: C, name: "Loja virtual", status: "a_venda", segments: ["varejo"], prices: [] });
    await saveCommercialModule(input, actor, units);
    expect(await events(C, "product_module.updated")).toHaveLength(1);
  });

  it("à venda só se o ERP vende; dependência fora do catálogo ou dele mesmo é recusada", async () => {
    await expect(saveCommercialModule({ code: OFF, name: "X", summary: null, status: "a_venda", segments: [], requiresCommercial: [], notes: null }, actor, units)).rejects.toThrow(/ainda não vende/);
    await expect(saveCommercialModule({ code: C, name: "Loja", summary: null, status: "rascunho", segments: [], requiresCommercial: ["97.01"], notes: null }, actor, units)).rejects.toThrow(/fora do catálogo: 97\.01/);
    await expect(saveCommercialModule({ code: C, name: "Loja", summary: null, status: "rascunho", segments: [], requiresCommercial: [C], notes: null }, actor, units)).rejects.toThrow(/dele mesmo/);
    await expect(saveCommercialModule({ code: "97.01", name: "Fora", summary: null, status: "rascunho", segments: [], requiresCommercial: [], notes: null }, actor, units)).rejects.toThrow(/não é uma unidade comercial/);
  });
});

describe("versões de preço", () => {
  it("a primeira versão cria a ficha em definição; agendar fecha a anterior na véspera", async () => {
    const v1 = await addModulePrice(fixo(100, today, "Lançamento"), actor, units);
    expect(v1.version).toBe(1);
    expect(await moduleOf(A)).toMatchObject({ name: "PDV de teste", status: "rascunho" });
    const v2 = await addModulePrice(fixo(120, day(10), "Reajuste"), actor, units);
    expect(v2.version).toBe(2);
    const m = await moduleOf(A);
    expect(m?.prices.map((p) => [p.version, p.validFrom, p.validTo])).toEqual([
      [1, today, day(9)],
      [2, day(10), null],
    ]);
    expect(versionAt(m!.prices, day(9))?.monthly).toBe(100);
    expect(versionAt(m!.prices, day(10))?.monthly).toBe(120);
    expect((await events(A, "product_price.created")).map((e) => e.payload?.version).sort()).toEqual([1, 2]);
  });

  it("não volta no tempo nem intercala: data passada ou antes da agendada é recusada", async () => {
    await expect(addModulePrice(fixo(90, day(-1)), actor, units)).rejects.toThrow(/dia que já passou/);
    await expect(addModulePrice(fixo(110, day(5)), actor, units)).rejects.toThrow(/agendada/);
  });

  it("cancelar a agendada devolve a vigência; o número não é reaproveitado", async () => {
    await cancelModulePrice({ code: A, version: 2, reason: "Reajuste adiado" }, actor);
    let m = await moduleOf(A);
    expect(m?.prices.find((p) => p.version === 1)?.validTo).toBeNull();
    expect(m?.prices.find((p) => p.version === 2)?.cancelReason).toBe("Reajuste adiado");
    const v3 = await addModulePrice(fixo(115, day(15)), actor, units);
    expect(v3.version).toBe(3);
    m = await moduleOf(A);
    expect(versionAt(m!.prices, day(20))?.monthly).toBe(115);
    expect(await events(A, "product_price.cancelled")).toHaveLength(1);
  });

  it("duas versões para a mesma data ao mesmo tempo: uma vale, a outra é recusada", async () => {
    const results = await Promise.allSettled([addModulePrice({ ...fixo(130, day(30)), code: B }, actor, units), addModulePrice({ ...fixo(140, day(30)), code: B }, actor, units)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const m = await moduleOf(B);
    expect(m?.prices).toHaveLength(1);
  });

  it("código fora do catálogo em uso não recebe preço novo", async () => {
    await expect(addModulePrice({ ...fixo(10, today), code: "97.01" }, actor, units)).rejects.toThrow(/não recebe preço novo/);
  });

  it("modelo por faixa com faixas fora de ordem é recusado com a explicação", async () => {
    await expect(
      addModulePrice({ code: C, model: "por_faixa", monthly: 0, unitPrice: 0, includedQuantity: 0, unitLabel: "usuário", tiers: [{ upTo: 5, monthly: 10 }, { upTo: 3, monthly: 20 }, { upTo: null, monthly: 30 }], setup: 0, validFrom: today, reason: "Faixas" }, actor, units),
    ).rejects.toThrow(/Faixa 2/);
  });
});

describe("pacotes", () => {
  it("cria em definição com a primeira versão; nome repetido (sem acento/caixa) e unidade fora do catálogo são recusados", async () => {
    const modules = new Map((await listCommercialModules()).map((m) => [m.code, m]));
    const r = await createProductPackage({ name: `Varejo Básico ${RUN}`, segment: "varejo", description: null, basedOn: "varejo_essencial", units: [B, A], monthly: 150, setup: 300, validFrom: today, reason: "Lançamento" }, actor, units, modules);
    packageIds.push(r.id);
    expect(r.warnings).toEqual([]);
    const pkg = (await listProductPackages()).find((p) => p.id === r.id);
    expect(pkg).toMatchObject({ status: "rascunho", basedOn: "varejo_essencial" });
    expect(pkg?.versions[0]).toMatchObject({ version: 1, units: [A, B], monthly: 150, setup: 300, validTo: null });
    await expect(createProductPackage({ name: `VAREJO basico ${RUN}`, segment: "varejo", description: null, basedOn: null, units: [A, B], monthly: 1, setup: 0, validFrom: today, reason: "Outro" }, actor, units, modules)).rejects.toThrow(/Já existe o pacote/);
    await expect(createProductPackage({ name: `Outro ${RUN}`, segment: "varejo", description: null, basedOn: null, units: ["97.01"], monthly: 1, setup: 0, validFrom: today, reason: "Outro" }, actor, units, modules)).rejects.toThrow(/97\.01 não é uma unidade comercial/);
  });

  it("dependência fora do pacote e unidade não homologada viram aviso, não bloqueio", async () => {
    const modules = new Map((await listCommercialModules()).map((m) => [m.code, m]));
    const r = await createProductPackage({ name: `Só PDV ${RUN}`, segment: "varejo", description: null, basedOn: null, units: [A, OFF], monthly: 90, setup: 0, validFrom: today, reason: "Teste" }, actor, units, modules);
    packageIds.push(r.id);
    expect(r.warnings.join(" | ")).toMatch(/exige 98\.02/);
    expect(r.warnings.join(" | ")).toMatch(/98\.09 Não homologado: o ERP ainda não vende/);
  });

  it("à venda, nova versão com a diferença registrada e cancelamento da agendada", async () => {
    const id = packageIds[0];
    await updateProductPackage({ id, name: `Varejo Básico ${RUN}`, segment: "varejo", description: "Para começar", status: "a_venda" }, actor, units);
    const modules = new Map((await listCommercialModules()).map((m) => [m.code, m]));
    const v2 = await addProductPackageVersion({ id, units: [A, B, C], monthly: 180, setup: 300, validFrom: day(7), reason: "Inclui a loja" }, actor, units, modules);
    expect(v2.version).toBe(2);
    const [created] = await events(id, "product_package.version_created");
    expect(created.payload?.changes).toMatchObject({ Módulos: { from: "2 módulos", to: `3 módulos (+${C})` } });
    await cancelProductPackageVersion({ id, version: 2, reason: "Loja fica avulsa" }, actor);
    const pkg = (await listProductPackages()).find((p) => p.id === id);
    expect(pkg?.status).toBe("a_venda");
    expect(versionAt(pkg!.versions, day(8))?.version).toBe(1);
    expect(await events(id, "product_package.updated")).toHaveLength(1);
    expect(await events(id, "product_package.version_cancelled")).toHaveLength(1);
    // À venda: a única versão ativa (a de hoje) não pode ser cancelada.
    await expect(cancelProductPackageVersion({ id, version: 1, reason: "Teste" }, actor)).rejects.toThrow(/única versão/);
  });
});

describe("adicionais sugeridos do pacote", () => {
  let id = "";
  const modulesNow = async () => new Map((await listCommercialModules()).map((m) => [m.code, m]));
  const versionsOf = async () => (await listProductPackages()).find((p) => p.id === id)!.versions;

  it("grava em ordem de código e sem repetição; não homologado vira aviso; no pacote ou fora do catálogo é recusado", async () => {
    const modules = await modulesNow();
    const r = await createProductPackage({ name: `Com adicionais ${RUN}`, segment: "varejo", description: null, basedOn: null, units: [B], addons: [OFF, C, C], monthly: 80, setup: 0, validFrom: today, reason: "Lançamento" }, actor, units, modules);
    id = r.id;
    packageIds.push(id);
    expect(r.warnings).toEqual([`Adicional ${OFF} Não homologado: o ERP ainda não vende (não homologado).`]);
    const [v1] = await versionsOf();
    expect(v1).toMatchObject({ version: 1, units: [B], addons: [C, OFF], monthly: 80 });
    const [created] = await events(id, "product_package.created");
    expect(created.description).toMatch(/^1 módulos \+ 2 adicionais sugeridos · /);
    expect(created.payload).toMatchObject({ units: [B], addons: [C, OFF] });

    const base = { segment: "varejo" as const, description: null, basedOn: null, monthly: 1, setup: 0, validFrom: today, reason: "Outro" };
    await expect(createProductPackage({ ...base, name: `Repete ${RUN}`, units: [B], addons: [B] }, actor, units, modules)).rejects.toThrow(/98\.02 Caixa de teste já está no pacote: não pode ser também adicional/);
    await expect(createProductPackage({ ...base, name: `Fora ${RUN}`, units: [B], addons: ["97.01"] }, actor, units, modules)).rejects.toThrow(/Adicional 97\.01 não é uma unidade comercial/);
    // Adicional que exige algo fora do pacote e dos adicionais: aviso, como nas unidades do pacote.
    const alone = await createProductPackage({ ...base, name: `Sozinho ${RUN}`, units: [C], addons: [A] }, actor, units, modules);
    packageIds.push(alone.id);
    expect(alone.warnings.join(" | ")).toMatch(/Adicional 98\.01 PDV de teste exige 98\.02 Caixa de teste, que não está no pacote nem nos adicionais/);
  });

  it("pacote sem adicionais: o campo fica vazio e nada muda no que já existia", async () => {
    const modules = await modulesNow();
    const r = await createProductPackage({ name: `Sem adicionais ${RUN}`, segment: "varejo", description: null, basedOn: null, units: [A, B], monthly: 70, setup: 0, validFrom: today, reason: "Lançamento" }, actor, units, modules);
    packageIds.push(r.id);
    expect(r.warnings).toEqual([]);
    const pkg = (await listProductPackages()).find((p) => p.id === r.id)!;
    expect(pkg.versions[0].addons).toEqual([]);
    const [created] = await events(r.id, "product_package.created");
    expect(created.description).toMatch(/^2 módulos · /);
  });

  it("versão nova pela tela (adicionais informados): troca a lista e registra a diferença", async () => {
    const modules = await modulesNow();
    const v2 = await addProductPackageVersion({ id, units: [B], addons: [C, A], monthly: 80, setup: 0, validFrom: day(3), reason: "Troca de adicionais" }, actor, units, modules);
    expect(v2).toEqual({ version: 2, warnings: [] });
    expect((await versionsOf()).map((v) => [v.version, v.units, packageAddons(v)])).toEqual([
      [1, [B], [C, OFF]],
      [2, [B], [A, C]],
    ]);
    const created = (await events(id, "product_package.version_created")).find((e) => e.payload?.version === 2)!;
    expect(created.payload?.changes).toMatchObject({ "Adicionais sugeridos": { from: `${C}, ${OFF}`, to: `${A}, ${C}` } });
    expect(created.payload?.changes).not.toHaveProperty("Módulos");
    expect(created.payload).toMatchObject({ addons: [A, C] });
    // Informado e inválido: recusa, e nada é gravado.
    await expect(addProductPackageVersion({ id, units: [B, C], addons: [C], monthly: 90, setup: 0, validFrom: day(4), reason: "Errado" }, actor, units, modules)).rejects.toThrow(/já está no pacote/);
    expect(await versionsOf()).toHaveLength(2);
  });

  it("versão nova sem o campo (planilha): herda da versão que valia, menos o que entrou no pacote, com aviso", async () => {
    const modules = await modulesNow();
    const v3 = await addProductPackageVersion({ id, units: [B, C], monthly: 95, setup: 0, validFrom: day(6), reason: "Loja entra no pacote" }, actor, units, modules);
    expect(v3.version).toBe(3);
    expect(v3.warnings).toEqual([`${C} era adicional sugerido e agora está no pacote: saiu dos adicionais.`]);
    const versions = await versionsOf();
    expect(versions.find((v) => v.version === 3)).toMatchObject({ units: [B, C], addons: [A] });
    const created = (await events(id, "product_package.version_created")).find((e) => e.payload?.version === 3)!;
    expect(created.payload?.changes).toMatchObject({
      Módulos: { from: "1 módulos", to: `2 módulos (+${C})` },
      "Adicionais sugeridos": { from: `${A}, ${C}`, to: A },
    });
    expect(created.description).toMatch(/^2 módulos \+ 1 adicionais sugeridos · /);

    // Sem mudança nos adicionais: herda igual e não registra a linha «Adicionais sugeridos».
    const v4 = await addProductPackageVersion({ id, units: [B, C], monthly: 99, setup: 0, validFrom: day(9), reason: "Reajuste" }, actor, units, modules);
    expect(v4).toEqual({ version: 4, warnings: [] });
    expect(packageAddons((await versionsOf()).find((v) => v.version === 4))).toEqual([A]);
    const reajuste = (await events(id, "product_package.version_created")).find((e) => e.payload?.version === 4)!;
    expect(reajuste.payload?.changes).not.toHaveProperty("Adicionais sugeridos");
    expect(reajuste.payload?.changes).toMatchObject({ Mensalidade: { from: expect.stringContaining("95"), to: expect.stringContaining("99") } });
  });

  it("herança nunca bloqueia: adicional que deixou de ser unidade do catálogo sai, com aviso", async () => {
    const modules = await modulesNow();
    const withoutA = new Map([...units].filter(([code]) => code !== A));
    const v5 = await addProductPackageVersion({ id, units: [B, C], monthly: 105, setup: 0, validFrom: day(12), reason: "Catálogo novo" }, actor, withoutA, modules);
    expect(v5.version).toBe(5);
    expect(v5.warnings).toEqual([`${A} era adicional sugerido e não é mais unidade comercial do catálogo do ERP: saiu dos adicionais.`]);
    expect((await versionsOf()).find((v) => v.version === 5)?.addons).toEqual([]);
  });

  it("versão antiga, gravada antes de o campo existir: vale como lista vazia e a versão seguinte nasce sem adicionais", async () => {
    const modules = await modulesNow();
    await docdb.sql()`
      update interos.product_packages
         set data = jsonb_set(data, '{versions}', (select jsonb_agg(v - 'addons' order by (v->>'version')::int) from jsonb_array_elements(data->'versions') v))
       where id = ${id}`;
    const before = await versionsOf();
    expect(before).toHaveLength(5);
    expect(before.every((v) => v.addons === undefined)).toBe(true);
    expect(before.map((v) => packageAddons(v))).toEqual([[], [], [], [], []]);
    const v6 = await addProductPackageVersion({ id, units: [B, C], monthly: 110, setup: 0, validFrom: day(15), reason: "Reajuste" }, actor, units, modules);
    expect(v6).toEqual({ version: 6, warnings: [] });
    expect((await versionsOf()).find((v) => v.version === 6)?.addons).toEqual([]);
    const created = (await events(id, "product_package.version_created")).find((e) => e.payload?.version === 6)!;
    expect(created.payload?.changes).not.toHaveProperty("Adicionais sugeridos");
  });
});
