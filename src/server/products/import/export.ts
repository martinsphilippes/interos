/**
 * Conteúdo do modelo de planilha de cadastro de produtos: em branco ou com o cadastro atual do INTEROS.
 *
 * Cada registro sai no vocabulário que a importação lê de volta (rótulos das listas, percentual como fração, datas,
 * códigos), de modo que baixar a planilha e importá-la sem mudar nada não altera nada (a prévia dá "sem mudança" em
 * tudo). O que a planilha não comporta, ou não conseguiria trazer de volta igual, fica de fora — e o registro, como está
 * no INTEROS — e vira um aviso no Leia-me; o mesmo vale para o que o perfil de quem baixa não pode ver.
 */
import { PRODUCT_CATEGORY_LABELS, ROLE_LABELS } from "@/domain/constants";
import { CERTIFICATE_HOLDER_LABELS, CERTIFICATE_MEDIA_LABELS } from "@/domain/certificates";
import { PRODUCT_FISCAL_NATURE_LABELS } from "@/domain/fiscal";
import { normalizeProductCode, suggestProductCode } from "@/domain/products/code";
import {
  COMMERCIAL_SEGMENTS,
  COMMERCIAL_SEGMENT_LABELS,
  COMMERCIAL_STATUS_LABELS,
  PACKAGE_STATUS_LABELS,
  PRICE_MODEL_LABELS,
  type CommercialModule,
  type PackageStatus,
  type PriceVersion,
  type ProductPackage,
} from "@/domain/products/commercial";
import { packageUnitProblems, type QuoteUnit } from "@/domain/products/quote";
import { catalogCompanyKind } from "@/domain/erp/areas";
import { ERP_DEV_STATUS_LABELS, compareCodes, isUnitSellable, normalizeSearch, type ErpCatalogIndex } from "@/domain/erp/catalog";
import { ERP_PACKAGES, type ErpPackage } from "@/domain/erp/packages";
import { STOCK_ORIGIN_LABELS } from "@/domain/stock";
import { IMPLEMENTATION_PHASES, type ImplementationPhase, type ImplementationTemplate, type Product, type StockItem } from "@/domain/types";
import { IMPLEMENTATION_PHASE_LABELS } from "@/components/clients/labels";
import { BILLING_LABELS, EQUIPMENT, IMPLEMENTATION, ITEM_KIND_LABELS, PACKAGES, PRODUCTS, type PackageRowKey } from "./layout";
import type { ImportState } from "./plan";
import { unitCapacity, type CatalogUnitRow, type ModuleFill, type PackageFill, type RowFill, type TemplateContent } from "./template";
import type { EquipmentKey, ImplementationKey, ModuleKey, ProductKey } from "./template-sheets";
import type { FillValue } from "./template-kit";

/** Catálogo do ERP em uso (getCommercialCatalog). */
export interface ExportCatalog {
  version: string;
  source: "erp" | "referencia";
  index: ErpCatalogIndex;
}

/** O que o perfil de quem baixa pode ver além dos produtos (cada parte vem vazia sem a permissão de ver a tela dela). */
export interface ExportVisibility {
  /** Operação › Estoque (operacao.estoque.ver). */
  equipment: boolean;
  /** Implantação › Roteiros (implantacao.checklists.ver). */
  implementation: boolean;
  /** Financeiro › Faturamento › Configuração (financeiro.faturamento.configuracao.ver): colunas da nota fiscal. */
  fiscal: boolean;
  /** Admin › Produtos › Módulos do ERP (admin.produtos.modulos.ver). */
  modules: boolean;
  /** Admin › Produtos › Pacotes (admin.produtos.pacotes.ver). */
  packages: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const pct = (value: number | undefined | null): number | null => (value === undefined || value === null ? null : value / 100);
const yesNo = (value: boolean): string => (value ? "Sim" : "Não");
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "pt-BR");
const intIn = (value: number | null | undefined, min: number, max: number): number | null => (typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null);

/** "A, B e C" (os primeiros `max`, com "e mais N" quando há mais). */
function listText(items: readonly string[], max = 10): string {
  if (items.length > max) return `${items.slice(0, max).join(", ")} e mais ${items.length - max}`;
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} e ${items[items.length - 1]}` : (items[0] ?? "");
}

/** Concordância de "continua como está" com a quantidade. */
const staysAsIs = (n: number) => (n === 1 ? "continua como está" : "continuam como estão");

/** Data AAAA-MM-DD como data da planilha (meia-noite UTC: o leitor devolve as datas assim). */
function sheetDate(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatNcm(ncm: string): string {
  return /^\d{8}$/.test(ncm) ? `${ncm.slice(0, 4)}.${ncm.slice(4, 6)}.${ncm.slice(6)}` : ncm;
}

/** Última versão ativa (a de início mais tarde): a mesma com que a importação compara. */
function lastActive<V extends { validFrom: string; version: number; cancelledAt?: string | null }>(versions: readonly V[]): V | null {
  return versions.filter((v) => !v.cancelledAt).reduce<V | null>((acc, v) => (!acc || v.validFrom > acc.validFrom || (v.validFrom === acc.validFrom && v.version > acc.version) ? v : acc), null);
}

// ---------------------------------------------------------------------------
// Catálogo do ERP
// ---------------------------------------------------------------------------

const OPERATIONAL = new Set(["OP", "PARC", "FALHA"]);

function segmentLabelOfKind(kind: string): string {
  const segment = COMMERCIAL_SEGMENTS.find((s) => catalogCompanyKind(s) === kind);
  return segment ? COMMERCIAL_SEGMENT_LABELS[segment] : kind;
}

/** Unidades do catálogo como aparecem na aba Módulos ERP e na matriz da aba Pacotes ERP. */
export function catalogUnitRows(index: ErpCatalogIndex): CatalogUnitRow[] {
  return [...index.units]
    .sort((a, b) => compareCodes(a.code, b.code))
    .map((u) => {
      const sellable = isUnitSellable(u);
      const status = ERP_DEV_STATUS_LABELS[u.devStatus];
      return {
        code: u.code,
        area: index.byCode.get(u.module)?.name ?? u.module,
        name: u.name,
        sellable,
        sellableText: sellable ? "Sim" : status && !OPERATIONAL.has(u.devStatus) ? `Não (${status.toLowerCase()})` : "Não",
        kinds: u.kinds && u.kinds.length ? u.kinds.map(segmentLabelOfKind) : Object.values(COMMERCIAL_SEGMENT_LABELS),
        requires: [...index.requiredUnitsOf(u.code)].sort(compareCodes),
        requiresAny: index.requiredAnyUnitsOf(u.code).map((group) => [...group]),
      };
    });
}

/** Pacote de partida do ERP com "Usar este pacote?" = Não: só os módulos que estão na planilha. */
function starterFill(starter: ErpPackage, inSheet: (code: string) => boolean): PackageFill {
  return {
    values: { use: "Não", name: starter.name, segment: COMMERCIAL_SEGMENT_LABELS[starter.kind], description: starter.description, status: PACKAGE_STATUS_LABELS.rascunho, basedOn: starter.name },
    units: starter.units.filter(inSheet),
    highlight: true,
  };
}

function capacityWarnings(units: readonly CatalogUnitRow[]): string[] {
  const capacity = unitCapacity(units);
  return capacity < units.length ? [`O catálogo do ERP tem ${units.length} módulos e a planilha comporta ${capacity}: os demais ficaram de fora das abas Módulos ERP e Pacotes ERP e ${staysAsIs(units.length - capacity)} no INTEROS.`] : [];
}

// ---------------------------------------------------------------------------
// Modelo em branco
// ---------------------------------------------------------------------------

export function blankTemplateContent(catalog: ExportCatalog, generatedAt: string): TemplateContent {
  const units = catalogUnitRows(catalog.index);
  const shown = new Set(units.slice(0, unitCapacity(units)).map((u) => u.code));
  return {
    generatedAt,
    catalog: { version: catalog.version, source: catalog.source },
    units,
    products: [],
    equipment: [],
    implementation: [],
    modules: new Map(),
    packages: ERP_PACKAGES.slice(0, PACKAGES.columns.length).map((p) => starterFill(p, (code) => shown.has(code))),
    summary: null,
    warnings: capacityWarnings(units),
  };
}

// ---------------------------------------------------------------------------
// Cadastro atual
// ---------------------------------------------------------------------------

const PACKAGE_STATUS_ORDER: Record<PackageStatus, number> = { a_venda: 0, rascunho: 1, descontinuado: 2 };
const TIER_KEYS = [
  ["tier1", "tier1Monthly"],
  ["tier2", "tier2Monthly"],
  ["tier3", "tier3Monthly"],
] as const;

/** Preço do módulo nas colunas da planilha, ou null quando as faixas não cabem (1 a 3 faixas com limite + acima). */
function priceValues(price: PriceVersion, today: string): Partial<Record<ModuleKey, FillValue>> | null {
  // Vigência passada fica vazia (= dia da importação): a importação compara o preço, não a data.
  const common = { model: PRICE_MODEL_LABELS[price.model], setup: price.setup, validFrom: price.validFrom > today ? sheetDate(price.validFrom) : null };
  if (price.model === "fixo") return { ...common, monthly: price.monthly };
  if (price.model === "por_quantidade") return { ...common, monthly: price.monthly, included: price.includedQuantity, unitPrice: price.unitPrice, unitLabel: price.unitLabel };
  const bounded = price.tiers.filter((t) => t.upTo !== null);
  const above = price.tiers[price.tiers.length - 1];
  if (bounded.length < 1 || bounded.length > TIER_KEYS.length || !above || above.upTo !== null) return null;
  const values: Partial<Record<ModuleKey, FillValue>> = { ...common, unitLabel: price.unitLabel, above: above.monthly };
  bounded.forEach((t, i) => {
    values[TIER_KEYS[i][0]] = t.upTo;
    values[TIER_KEYS[i][1]] = t.monthly;
  });
  return values;
}

/** Linhas da aba Implantação de um roteiro: fases na ordem do processo; em cada uma, tarefas e depois checklist. */
function templateRows(template: ImplementationTemplate): RowFill<ImplementationKey>[] {
  const order = (key: string) => IMPLEMENTATION_PHASES.indexOf(key as ImplementationPhase);
  const rows: RowFill<ImplementationKey>[] = [];
  for (const phase of [...template.phases].sort((a, b) => order(a.key) - order(b.key))) {
    const base = { template: template.name, phase: IMPLEMENTATION_PHASE_LABELS[phase.key] };
    for (const t of phase.tasks) {
      rows.push({ values: { ...base, kind: ITEM_KIND_LABELS.task, description: t.title, details: t.description || null, due: t.dueInDays, required: yesNo(t.required), role: t.role ? ROLE_LABELS[t.role] : null } });
    }
    for (const c of phase.checklist) rows.push({ values: { ...base, kind: ITEM_KIND_LABELS.checklist, description: c.label, required: yesNo(c.required) } });
  }
  return rows;
}

/** Linhas da aba Equipamentos de um item: uma por produto da planilha que o usa (os dados do item em cada uma). */
function itemRows(item: StockItem, codeOf: (productId: string) => string | null): RowFill<EquipmentKey>[] {
  const rows: RowFill<EquipmentKey>[] = [];
  for (const link of item.products) {
    const code = codeOf(link.productId);
    if (!code) continue;
    rows.push({
      values: {
        product: code,
        item: item.name,
        sku: item.sku || null,
        manufacturer: item.manufacturer || null,
        model: item.model || null,
        unit: item.unit || null,
        units: link.units,
        serial: yesNo(item.serialControlled),
        origin: STOCK_ORIGIN_LABELS[item.origin],
        min: item.minQuantity > 0 ? item.minQuantity : null,
        location: item.location || null,
        notes: item.notes || null,
      },
    });
  }
  return rows;
}

function productValues(p: Product, code: string | null, templateName: string | null, fiscal: boolean): Partial<Record<ProductKey, FillValue>> {
  const values: Partial<Record<ProductKey, FillValue>> = {
    code,
    name: p.name,
    category: PRODUCT_CATEGORY_LABELS[p.category],
    description: p.description || null,
    billing: BILLING_LABELS[p.billingType],
    setup: p.setupPrice,
    monthly: p.monthlyPrice,
    hardware: p.hardwarePrice,
    commissionSetup: pct(p.commission.setupPct),
    commissionMonthly: pct(p.commission.recurringPct),
    commissionInstallment: p.commission.recurringReleaseInstallment,
    commissionHardware: pct(p.commission.hardwarePct),
    template: templateName,
    implementationDays: intIn(p.implementationDays, 0, 365),
    portal: yesNo(p.partnerSale?.enabled ?? false),
    portalDiscount: p.partnerSale?.maxDiscountPct ? pct(p.partnerSale.maxDiscountPct) : null,
    active: yesNo(p.active),
    // Fora de 1 a 999 fica vazia: a importação só compara a ordem quando ela vem preenchida.
    order: intIn(p.order, 1, 999),
  };
  if (fiscal && p.fiscal) {
    Object.assign(values, {
      nature: PRODUCT_FISCAL_NATURE_LABELS[p.fiscal.nature],
      serviceCode: p.fiscal.serviceCode || null,
      issRate: pct(p.fiscal.issRate),
      ncm: p.fiscal.ncm ? formatNcm(p.fiscal.ncm) : null,
      cfop: p.fiscal.cfop || null,
      invoiceDescription: p.fiscal.invoiceDescription || null,
    });
  }
  if (p.category === "certificado" && p.certificate) {
    Object.assign(values, { certValidity: p.certificate.validityMonths, certMedia: CERTIFICATE_MEDIA_LABELS[p.certificate.media], certHolder: CERTIFICATE_HOLDER_LABELS[p.certificate.holder] });
  }
  return values;
}

/**
 * Ficha e último preço do módulo. Sem ficha (fill null) quando a importação a recusaria como está no INTEROS: à venda
 * sem o ERP vender, à venda sem preço ou dependência fora do catálogo em uso.
 */
function moduleFill(m: CommercialModule, unit: QuoteUnit, units: ReadonlyMap<string, QuoteUnit>, today: string): { fill: ModuleFill | null; problem: string | null; priceLeftOut: boolean } {
  const last = lastActive(m.prices);
  const foreign = m.requiresCommercial.filter((code) => !units.has(code));
  let problem: string | null = null;
  if (m.status === "a_venda" && !unit.sellable) problem = "está À venda, mas o catálogo do ERP em uso não o vende";
  else if (m.status === "a_venda" && !last) problem = "está À venda sem preço";
  else if (foreign.length) problem = `só vende junto com ${listText(foreign)}, fora do catálogo do ERP em uso`;
  if (problem) return { fill: null, problem, priceLeftOut: false };
  const values: Partial<Record<ModuleKey, FillValue>> = {
    // Vazio = nome do catálogo do ERP (acompanha o catálogo quando ele muda).
    name: m.name !== unit.name ? m.name : null,
    summary: m.summary || null,
    status: COMMERCIAL_STATUS_LABELS[m.status],
    segments: COMMERCIAL_SEGMENTS.filter((s) => m.segments.includes(s)).map((s) => COMMERCIAL_SEGMENT_LABELS[s]).join(" + ") || null,
    requires: [...m.requiresCommercial].sort(compareCodes).join(", ") || null,
    rules: m.notes || null,
  };
  const price = last ? priceValues(last, today) : null;
  if (price) Object.assign(values, price);
  return { fill: { values, hasPrice: Boolean(last) }, problem: null, priceLeftOut: Boolean(last && !price) };
}

/**
 * Pacote cadastrado na sua coluna. O que a importação não traria de volta igual (sem versão ativa, versão com módulo
 * fora do catálogo em uso, produto do contrato que a planilha não reconhece ou que não pode levar o pacote) vem com
 * "Usar este pacote?" = Não, uma nota e um aviso.
 */
function packageFill(pkg: ProductPackage, state: ImportState, modules: ReadonlyMap<string, CommercialModule>, inSheet: (code: string) => boolean, codeOf: (productId: string) => string | null): { fill: PackageFill; warning: string | null } {
  const last = lastActive(pkg.versions);
  const partner = pkg.partnerSale;
  const contract = partner?.contractProductId ? codeOf(partner.contractProductId) : null;
  const contractProduct = partner?.contractProductId ? state.products.find((x) => x.id === partner.contractProductId) : undefined;
  const starter = ERP_PACKAGES.find((s) => s.key === pkg.basedOn);
  const values: Partial<Record<PackageRowKey, FillValue>> = {
    use: "Sim",
    name: pkg.name,
    segment: COMMERCIAL_SEGMENT_LABELS[pkg.segment],
    description: pkg.description || null,
    status: PACKAGE_STATUS_LABELS[pkg.status],
    basedOn: starter?.name ?? null,
    monthly: last ? last.monthly : null,
    setup: last ? last.setup : null,
    validFrom: last && last.validFrom > state.today ? sheetDate(last.validFrom) : null,
    portal: yesNo(partner?.enabled ?? false),
    // O código vai mesmo sem venda pelo portal: a importação compara o produto do contrato também nesse caso.
    contract,
    discount: partner?.maxDiscountPct ? pct(partner.maxDiscountPct) : null,
  };
  const units = last ? [...last.units].sort(compareCodes) : [];
  const outside = units.filter((u) => !inSheet(u));
  let problem: string | null = null;
  if (!last) problem = "não tem versão de preço ativa";
  else if (outside.length) problem = `tem na versão atual ${plural(outside.length, "módulo", "módulos")} fora do catálogo do ERP em uso (${listText(outside)})`;
  else if (packageUnitProblems(units, state.units, modules).errors.length) problem = "tem na versão atual módulos que a importação não aceita";
  else if (partner?.contractProductId && !contract) problem = "aponta para um produto do contrato que não está na planilha nem tem código no INTEROS";
  else if (partner?.enabled && contractProduct && (contractProduct.category !== "erp" || !contractProduct.active)) problem = `vende pelo portal com o produto do contrato "${contractProduct.name}", que precisa ser da categoria ERP e estar ativo`;
  const fill: PackageFill = { values, units: units.filter(inSheet), highlight: true };
  if (!problem) return { fill, warning: null };
  values.use = "Não";
  fill.notes = { use: "Veio com Não para este pacote não mudar: veja os avisos no Leia-me." };
  return { fill, warning: `O pacote "${pkg.name}" ${problem}: veio com "Usar este pacote?" = Não e continua como está. Para atualizá-lo pela planilha, acerte a coluna dele e troque para Sim.` };
}

export function currentTemplateContent(state: ImportState, catalog: ExportCatalog, visibility: ExportVisibility, generatedAt: string): TemplateContent {
  const warnings: string[] = [];
  const units = catalogUnitRows(catalog.index);
  warnings.push(...capacityWarnings(units));
  const unitsInSheet = new Set(units.slice(0, unitCapacity(units)).map((u) => u.code));
  const inSheetUnit = (code: string) => unitsInSheet.has(code);

  // Produtos: na ordem do catálogo, até a capacidade da aba
  const productCapacity = PRODUCTS.lastRow - PRODUCTS.firstRow + 1;
  const sorted = [...state.products].sort((a, b) => a.order - b.order || byName(a, b));
  const shown = sorted.slice(0, productCapacity);
  if (sorted.length > shown.length) warnings.push(`Há ${sorted.length} produtos e a aba Produtos comporta ${productCapacity}: vieram os ${productCapacity} primeiros da ordem do catálogo; os demais ${staysAsIs(sorted.length - productCapacity)} no INTEROS.`);

  // Código de cada produto: o do INTEROS ou, para quem ainda não tem, uma sugestão a partir do nome
  const taken = new Set(state.products.filter((p) => p.code).map((p) => normalizeProductCode(p.code as string)));
  const codeOf = new Map<string, string>();
  for (const p of state.products) if (p.code) codeOf.set(p.id, normalizeProductCode(p.code));
  const suggested: string[] = [];
  for (const p of shown) {
    if (p.code) continue;
    const code = suggestProductCode(p.name, taken);
    taken.add(code);
    codeOf.set(p.id, code);
    suggested.push(`${p.name} → ${code}`);
  }
  if (suggested.length) {
    warnings.push(
      `${plural(suggested.length, "produto ainda não tinha código e recebeu", "produtos ainda não tinham código e receberam")} uma sugestão a partir do nome (${listText(suggested)}). Confira na aba Produtos antes de importar: ao importar, cada um passa a ter o código da planilha.`,
    );
  }
  const inSheet = new Set(shown.map((p) => p.id));
  const sheetCode = (productId: string) => (inSheet.has(productId) ? (codeOf.get(productId) ?? null) : null);
  /** Código que a importação reconhece: o de um produto da planilha ou o já gravado no INTEROS. */
  const knownCode = (productId: string) => sheetCode(productId) ?? (state.products.some((p) => p.id === productId && p.code) ? (codeOf.get(productId) ?? null) : null);

  const templateById = new Map(state.templates.map((t) => [t.id, t]));
  const products: RowFill<ProductKey>[] = shown.map((p) => {
    const templateName = p.implementationTemplateId ? (templateById.get(p.implementationTemplateId)?.name ?? null) : null;
    const notes: Partial<Record<ProductKey, string>> = {};
    if (!p.code) notes.code = "Código sugerido pelo INTEROS a partir do nome (o produto ainda não tinha código). Confira ou troque antes de importar: ao importar, o produto passa a ter este código.";
    return { values: productValues(p, codeOf.get(p.id) ?? null, templateName, visibility.fiscal), notes };
  });
  const missingTemplate = shown.filter((p) => p.implementationTemplateId && !templateById.has(p.implementationTemplateId)).map((p) => p.name);
  if (missingTemplate.length) warnings.push(`${plural(missingTemplate.length, "produto aponta", "produtos apontam")} para um roteiro de implantação que não existe mais (${listText(missingTemplate)}): a coluna Roteiro veio vazia e, ao importar, o vínculo é desfeito.`);
  const certificateGaps = shown.filter((p) => p.category === "certificado" && !p.certificate).map((p) => p.name);
  if (certificateGaps.length) warnings.push(`Certificado digital sem validade, mídia ou titular no INTEROS (${listText(certificateGaps)}): preencha essas colunas antes de importar.`);
  if (!visibility.fiscal) warnings.push("Seu perfil não vê a configuração fiscal: as colunas da nota fiscal vieram vazias e, ao importar, o perfil fiscal dos produtos não muda.");

  // Roteiros de implantação: os ativos e os usados pelos produtos da planilha (só roteiros inteiros)
  const implementation: RowFill<ImplementationKey>[] = [];
  let templatesShown = 0;
  if (visibility.implementation) {
    const used = new Set(shown.map((p) => p.implementationTemplateId).filter(Boolean));
    const candidates = state.templates.filter((t) => t.active || used.has(t.id)).sort(byName);
    const capacity = IMPLEMENTATION.lastRow - IMPLEMENTATION.firstRow + 1;
    const left: string[] = [];
    const empty: string[] = [];
    for (const template of candidates) {
      const rows = templateRows(template);
      if (!rows.length) empty.push(template.name);
      else if (implementation.length + rows.length > capacity) left.push(template.name);
      else {
        implementation.push(...rows);
        templatesShown += 1;
      }
    }
    if (left.length) warnings.push(`A aba Implantação comporta ${capacity} linhas: ${plural(left.length, "roteiro ficou", "roteiros ficaram")} de fora (${listText(left)}) e ${staysAsIs(left.length)} no INTEROS.`);
    if (empty.length) warnings.push(`${plural(empty.length, "roteiro não tem", "roteiros não têm")} tarefa nem item de checklist (${listText(empty)}) e ${empty.length === 1 ? "ficou" : "ficaram"} de fora da aba Implantação, que tem uma linha por item: ${staysAsIs(empty.length)} no INTEROS.`);
  } else {
    warnings.push("Seu perfil não vê os roteiros de implantação: a aba Implantação veio vazia e, ao importar, os roteiros não mudam.");
  }

  // Equipamentos: itens ativos ligados a produtos da planilha (só itens inteiros)
  const equipment: RowFill<EquipmentKey>[] = [];
  let itemsShown = 0;
  if (visibility.equipment) {
    const capacity = EQUIPMENT.lastRow - EQUIPMENT.firstRow + 1;
    const unlinked: string[] = [];
    const left: string[] = [];
    for (const item of state.stockItems.filter((i) => i.active).sort(byName)) {
      const rows = itemRows(item, sheetCode);
      if (!rows.length) unlinked.push(item.name);
      else if (equipment.length + rows.length > capacity) left.push(item.name);
      else {
        equipment.push(...rows);
        itemsShown += 1;
      }
    }
    if (unlinked.length) warnings.push(`${plural(unlinked.length, "item de estoque ativo não está ligado", "itens de estoque ativos não estão ligados")} a nenhum produto da planilha e ${unlinked.length === 1 ? "ficou" : "ficaram"} de fora da aba Equipamentos (${listText(unlinked)}).`);
    if (left.length) warnings.push(`A aba Equipamentos comporta ${capacity} linhas: ${plural(left.length, "item ficou", "itens ficaram")} de fora (${listText(left)}) e ${staysAsIs(left.length)} no INTEROS.`);
  } else {
    warnings.push("Seu perfil não vê o estoque: a aba Equipamentos veio vazia e, ao importar, os itens de estoque não mudam.");
  }

  // Módulos: ficha e último preço de cada unidade do catálogo que já tem ficha no INTEROS
  const modules = new Map<string, ModuleFill>();
  if (visibility.modules) {
    const outside: string[] = [];
    const priceLeftOut: string[] = [];
    for (const m of [...state.modules].sort((a, b) => compareCodes(a.code, b.code))) {
      const unit = state.units.get(m.code);
      if (!unit || !inSheetUnit(m.code)) {
        outside.push(m.code);
        continue;
      }
      const result = moduleFill(m, unit, state.units, state.today);
      if (result.problem) warnings.push(`O módulo ${m.code} ${m.name} ${result.problem}: a linha dele veio sem a ficha e ele continua como está. Acerte a ficha na tela de Módulos do ERP ou preencha a linha.`);
      if (result.priceLeftOut) priceLeftOut.push(`${m.code} ${m.name}`);
      if (result.fill) modules.set(m.code, result.fill);
    }
    if (outside.length) warnings.push(`${plural(outside.length, "módulo com ficha no INTEROS não está", "módulos com ficha no INTEROS não estão")} no catálogo do ERP em uso (${listText(outside)}) e ${outside.length === 1 ? "ficou" : "ficaram"} de fora da aba Módulos ERP.`);
    if (priceLeftOut.length) warnings.push(`O preço de ${listText(priceLeftOut)} tem faixas que a planilha não comporta (de 1 a 3 faixas com limite, mais a de cima): as colunas de preço vieram vazias e o preço atual continua valendo. Para mudá-lo, use a tela de Módulos do ERP.`);
  } else {
    warnings.push("Seu perfil não vê as fichas dos módulos do ERP: a aba Módulos ERP veio só com o catálogo e, ao importar, fichas e preços não mudam.");
  }

  // Pacotes: os cadastrados (à venda, em definição e descontinuados) e os de partida do ERP ainda não criados
  const packages: PackageFill[] = [];
  let packagesShown = 0;
  if (visibility.packages) {
    const columns = PACKAGES.columns.length;
    const moduleMap = new Map(state.modules.map((m) => [m.code, m]));
    const sortedPackages = [...state.packages].sort((a, b) => PACKAGE_STATUS_ORDER[a.status] - PACKAGE_STATUS_ORDER[b.status] || byName(a, b));
    if (sortedPackages.length > columns) warnings.push(`Há ${sortedPackages.length} pacotes e a aba Pacotes ERP comporta ${columns}: vieram os ${columns} primeiros (à venda, depois em definição e descontinuados); os demais ${staysAsIs(sortedPackages.length - columns)} no INTEROS.`);
    for (const pkg of sortedPackages.slice(0, columns)) {
      const { fill, warning } = packageFill(pkg, state, moduleMap, inSheetUnit, knownCode);
      packages.push(fill);
      if (warning) warnings.push(warning);
      else packagesShown += 1;
    }
    for (const starter of ERP_PACKAGES) {
      if (packages.length >= columns) break;
      const created = state.packages.some((p) => p.basedOn === starter.key || normalizeSearch(p.name) === normalizeSearch(starter.name));
      if (!created) packages.push(starterFill(starter, inSheetUnit));
    }
  } else {
    warnings.push("Seu perfil não vê os pacotes: a aba Pacotes ERP veio vazia e, ao importar, os pacotes não mudam.");
  }

  const parts = [
    plural(products.length, "produto", "produtos"),
    visibility.equipment ? plural(itemsShown, "equipamento", "equipamentos") : null,
    visibility.implementation ? plural(templatesShown, "roteiro de implantação", "roteiros de implantação") : null,
    visibility.modules ? plural(modules.size, "ficha de módulo", "fichas de módulos") : null,
    visibility.packages ? plural(packagesShown, "pacote", "pacotes") : null,
  ].filter((part): part is string => part !== null);

  return {
    generatedAt,
    catalog: { version: catalog.version, source: catalog.source },
    units,
    products,
    equipment,
    implementation,
    modules,
    packages,
    summary: listText(parts, parts.length),
    warnings,
  };
}
