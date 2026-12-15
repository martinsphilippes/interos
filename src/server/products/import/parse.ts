/**
 * Leitura de cada aba do modelo 1.0 em registros validados linha a linha (sem olhar o banco). As regras espelham a
 * coluna Conferência da planilha: o que ela marca como "Corrigir" vira erro aqui e o que marca como "Atenção", aviso.
 * O cruzamento entre abas e com o que já está no sistema fica em plan.ts.
 */
import { PRODUCT_CATEGORY_LABELS, ROLE_LABELS, type ProductCategory, type RoleKey } from "@/domain/constants";
import { CERTIFICATE_HOLDER_LABELS, CERTIFICATE_MEDIA_LABELS } from "@/domain/certificates";
import { PRODUCT_FISCAL_NATURE_LABELS } from "@/domain/fiscal";
import { normalizeProductCode, productCodeProblem } from "@/domain/products/code";
import {
  COMMERCIAL_SEGMENT_LABELS,
  COMMERCIAL_STATUS_LABELS,
  MONEY_MAX,
  NAME_MAX,
  NOTES_MAX,
  PACKAGE_STATUS_LABELS,
  PRICE_MODEL_LABELS,
  QUANTITY_MAX,
  SUMMARY_MAX,
  type CommercialSegment,
  type CommercialStatus,
  type PackageStatus,
  type PriceModel,
  type PriceTier,
} from "@/domain/products/commercial";
import { ERP_PACKAGES } from "@/domain/erp/packages";
import { STOCK_ORIGIN_LABELS, type StockOrigin } from "@/domain/stock";
import type { ImplementationPhase } from "@/domain/types";
import { IMPLEMENTATION_PHASE_LABELS } from "@/components/clients/labels";
import { productFieldsSchema } from "@/server/admin/schemas";
import { productFiscalProfileSchema, type ProductFiscalProfileInput } from "@/server/finance/schemas";
import { SheetReader, cellText, matchChoice, normalizeLabel, type FieldRef } from "./cells";
import { BILLING_LABELS, EQUIPMENT, IMPLEMENTATION, ITEM_KIND_LABELS, MODULES, NO_STARTER, PACKAGES, PRODUCTS, type ItemKind, type PackageRowKey } from "./layout";
import type { ImportIssue, ProductFieldsInput, WorkbookData } from "./types";

const UNIT_CODE = /^\d{2}\.\d{2}$/;

function refOf<K extends string>(layout: { columns: Record<K, { col: string; header: string }> }, row: number) {
  return (key: K): FieldRef => ({ row, col: layout.columns[key].col, label: layout.columns[key].header.replace(/ \*$/, "") });
}

function rowUsed<K extends string>(reader: SheetReader, layout: { columns: Record<K, { col: string }>; usedWhen: readonly K[] }, row: number): boolean {
  return layout.usedWhen.some((key) => !reader.blank({ row, col: layout.columns[key].col }));
}

function readerFor(wb: WorkbookData, sheet: string, issues: ImportIssue[]): SheetReader {
  return new SheetReader(sheet, wb.sheets[sheet], issues, wb.date1904);
}

// ---------------------------------------------------------------------------
// Implantação
// ---------------------------------------------------------------------------

export interface TemplateItemRow {
  row: number;
  ok: boolean;
  templateName: string;
  phase?: ImplementationPhase;
  kind?: ItemKind;
  description?: string;
  details?: string;
  due?: number;
  required?: boolean;
  role?: RoleKey;
}

export function parseImplementation(wb: WorkbookData, issues: ImportIssue[]): TemplateItemRow[] {
  const reader = readerFor(wb, IMPLEMENTATION.sheet, issues);
  const rows: TemplateItemRow[] = [];
  for (let row = IMPLEMENTATION.firstRow; row <= IMPLEMENTATION.lastRow; row++) {
    if (!rowUsed(reader, IMPLEMENTATION, row)) continue;
    const ref = refOf(IMPLEMENTATION, row);
    const before = reader.errors;
    const templateName = reader.text(ref("template"), { required: true, min: 2, max: 120 }) ?? "";
    const phase = reader.choice(ref("phase"), IMPLEMENTATION_PHASE_LABELS, { required: true });
    const kind = reader.choice(ref("kind"), ITEM_KIND_LABELS, { required: true });
    const description = reader.text(ref("description"), { required: true, max: kind === "task" ? 160 : 200 });
    const required = reader.yesNo(ref("required"), { required: true });
    let details: string | undefined;
    let due: number | undefined;
    let role: RoleKey | undefined;
    if (kind === "task") {
      details = reader.text(ref("details"), { max: 1000 });
      due = reader.number(ref("due"), { required: true, integer: true, min: 0, max: 120 });
      role = reader.choice(ref("role"), ROLE_LABELS);
    } else if (kind === "checklist" && (["details", "due", "role"] as const).some((k) => !reader.blank(ref(k)))) {
      reader.warning({ row }, "Como fazer, prazo e papel valem só para tarefa: ignorados no item de checklist.");
    }
    rows.push({ row, ok: reader.errors === before, templateName, phase, kind, description, details, due, required, role });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Produtos
// ---------------------------------------------------------------------------

export interface ProductRow {
  row: number;
  ok: boolean;
  /** Código normalizado ("" quando faltou). */
  code: string;
  name: string;
  category?: ProductCategory;
  fields?: Omit<ProductFieldsInput, "implementationTemplateId">;
  templateName: string | null;
  fiscal: ProductFiscalProfileInput | null;
  /** Alguma coluna da nota fiscal foi preenchida. */
  fiscalGiven: boolean;
  notes?: string;
}

const FISCAL_KEYS = ["nature", "serviceCode", "issRate", "ncm", "cfop", "invoiceDescription"] as const;
const CERT_KEYS = ["certValidity", "certMedia", "certHolder"] as const;

/** Código do serviço da LC 116 digitado como número (1,05 → "1.05"; 7,1 → "7.10"). */
function serviceCodeOf(reader: SheetReader, ref: FieldRef): string | undefined {
  const raw = reader.value(ref.row, ref.col);
  if (typeof raw === "number") return raw.toFixed(2);
  return reader.text(ref, { max: 20 });
}

function digitsOf(reader: SheetReader, ref: FieldRef, size: number, message: string): string | undefined {
  const text = cellText(reader.value(ref.row, ref.col));
  if (!text) return undefined;
  const digits = text.replace(/\D/g, "");
  if (digits.length !== size || /[^\d.\-/\s]/.test(text)) {
    reader.error(ref, message);
    return undefined;
  }
  return digits;
}

export function parseProducts(wb: WorkbookData, issues: ImportIssue[]): ProductRow[] {
  const reader = readerFor(wb, PRODUCTS.sheet, issues);
  const rows: ProductRow[] = [];
  for (let row = PRODUCTS.firstRow; row <= PRODUCTS.lastRow; row++) {
    if (!rowUsed(reader, PRODUCTS, row)) continue;
    const ref = refOf(PRODUCTS, row);
    const before = reader.errors;
    const rawCode = reader.text(ref("code"), { required: true });
    const code = rawCode ? normalizeProductCode(rawCode) : "";
    const codeProblem = code ? productCodeProblem(code) : null;
    if (codeProblem) reader.error(ref("code"), `${codeProblem}.`);
    const name = reader.text(ref("name"), { required: true, min: 2, max: NAME_MAX }) ?? "";
    const category = reader.choice(ref("category"), PRODUCT_CATEGORY_LABELS, { required: true });
    const description = reader.text(ref("description"), { max: 500 });
    const billingType = reader.choice(ref("billing"), BILLING_LABELS, { required: true });
    const setupPrice = reader.money(ref("setup"), { required: true, max: 10_000_000 });
    const monthlyPrice = reader.money(ref("monthly"), { required: true, max: 10_000_000 });
    const hardwarePrice = reader.money(ref("hardware"), { required: true, max: 10_000_000 });
    const setupPct = reader.percent(ref("commissionSetup"), { required: true });
    const recurringPct = reader.percent(ref("commissionMonthly"), { required: true });
    const installment = reader.number(ref("commissionInstallment"), { required: true, integer: true, min: 1, max: 36 });
    const hardwarePct = reader.percent(ref("commissionHardware"), { required: true });
    const templateName = reader.text(ref("template"), { max: 120 }) ?? null;
    const implementationDays = reader.number(ref("implementationDays"), { integer: true, min: 0, max: 365 });

    // Nota fiscal: só grava o perfil quando alguma coluna foi preenchida (e então a natureza é obrigatória).
    const fiscalGiven = FISCAL_KEYS.some((k) => !reader.blank(ref(k)));
    let fiscal: ProductFiscalProfileInput | null = null;
    if (fiscalGiven) {
      const nature = reader.choice(ref("nature"), PRODUCT_FISCAL_NATURE_LABELS);
      if (!nature && reader.blank(ref("nature"))) reader.error(ref("nature"), "Informe a natureza fiscal para gravar os dados da nota (ou deixe as colunas da nota vazias).");
      const profile = {
        nature,
        serviceCode: serviceCodeOf(reader, ref("serviceCode")),
        issRate: reader.percent(ref("issRate")),
        ncm: digitsOf(reader, ref("ncm"), 8, "O NCM tem 8 dígitos (pontos são aceitos, ex.: 8471.50.10)."),
        cfop: digitsOf(reader, ref("cfop"), 4, "O CFOP tem 4 dígitos (ex.: 5102)."),
        invoiceDescription: reader.text(ref("invoiceDescription"), { max: 200 }),
      };
      const parsed = productFiscalProfileSchema.safeParse(profile);
      if (nature && parsed.success) fiscal = parsed.data;
      else if (nature && !parsed.success) reader.error({ row }, `Nota fiscal: ${parsed.error.issues[0]?.message ?? "dados inválidos"}.`);
    }

    let certificate: ProductFieldsInput["certificate"];
    if (category === "certificado") {
      const validityMonths = reader.number(ref("certValidity"), { required: true, integer: true, min: 1, max: 60 });
      const media = reader.choice(ref("certMedia"), CERTIFICATE_MEDIA_LABELS, { required: true });
      const holder = reader.choice(ref("certHolder"), CERTIFICATE_HOLDER_LABELS, { required: true });
      if (validityMonths !== undefined && media && holder) certificate = { validityMonths, media, holder };
    } else if (CERT_KEYS.some((k) => !reader.blank(ref(k)))) {
      reader.warning({ row, col: "U", label: "Certificado digital" }, "Validade, mídia e titular valem só na categoria Certificado digital: ignorados.");
    }

    const portal = reader.yesNo(ref("portal"), { fallback: false });
    const maxDiscountPct = reader.percent(ref("portalDiscount")) ?? 0;
    const active = reader.yesNo(ref("active"), { fallback: true });
    const order = reader.number(ref("order"), { integer: true, min: 1, max: 999 });
    const notes = cellText(reader.value(row, PRODUCTS.columns.notes.col)) || undefined;

    // Avisos da coluna Conferência (não impedem a importação).
    if (billingType === "unico" && (monthlyPrice ?? 0) > 0) reader.warning({ row }, "Cobrança Único com mensalidade preenchida: confira o tipo de cobrança.");
    if ((billingType === "recorrente" || billingType === "ambos") && monthlyPrice === 0) reader.warning({ row }, "Cobrança recorrente com mensalidade zero: confira.");
    if (billingType === "ambos" && setupPrice === 0) reader.warning({ row }, "Setup + recorrente com setup zero: confira.");
    if ((hardwarePrice ?? 0) > 0 && fiscal && (!fiscal.ncm || !fiscal.cfop)) reader.warning({ row }, "Hardware sem NCM ou CFOP: a nota usa o padrão da empresa.");
    if ((recurringPct ?? 0) > 0 && monthlyPrice === 0) reader.warning({ row }, "Comissão sobre a mensalidade sem mensalidade: confira.");

    let fields: ProductRow["fields"];
    if (reader.errors === before && category && billingType && setupPrice !== undefined && monthlyPrice !== undefined && hardwarePrice !== undefined && setupPct !== undefined && recurringPct !== undefined && installment !== undefined && hardwarePct !== undefined) {
      const candidate = {
        code,
        name,
        category,
        description,
        setupPrice,
        monthlyPrice,
        hardwarePrice,
        billingType,
        commission: { setupPct, recurringPct, hardwarePct, recurringReleaseInstallment: installment },
        implementationDays,
        active: active ?? true,
        order,
        certificate,
        partnerSale: { enabled: portal ?? false, maxDiscountPct },
      };
      const parsed = productFieldsSchema.safeParse(candidate);
      if (parsed.success) fields = candidate;
      else reader.error({ row }, `Produto inválido: ${parsed.error.issues[0]?.message ?? "confira os campos"}.`);
    }
    rows.push({ row, ok: reader.errors === before, code, name, category, fields, templateName, fiscal, fiscalGiven, notes });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Equipamentos
// ---------------------------------------------------------------------------

export interface EquipmentRow {
  row: number;
  ok: boolean;
  productCode: string;
  name: string;
  sku?: string;
  manufacturer?: string;
  model?: string;
  unit?: string;
  units?: number;
  serialControlled?: boolean;
  origin?: StockOrigin;
  minQuantity: number;
  location?: string;
  notes?: string;
}

export function parseEquipment(wb: WorkbookData, issues: ImportIssue[]): EquipmentRow[] {
  const reader = readerFor(wb, EQUIPMENT.sheet, issues);
  const rows: EquipmentRow[] = [];
  for (let row = EQUIPMENT.firstRow; row <= EQUIPMENT.lastRow; row++) {
    if (!rowUsed(reader, EQUIPMENT, row)) continue;
    const ref = refOf(EQUIPMENT, row);
    const before = reader.errors;
    const product = reader.text(ref("product"), { required: true });
    const name = reader.text(ref("item"), { required: true, min: 2, max: 120 }) ?? "";
    const sku = reader.text(ref("sku"), { max: 60 });
    const manufacturer = reader.text(ref("manufacturer"), { max: 80 });
    const model = reader.text(ref("model"), { max: 80 });
    const unit = reader.text(ref("unit"), { max: 10 });
    const units = reader.number(ref("units"), { required: true, integer: true, min: 1, max: 1000 });
    const serialControlled = reader.yesNo(ref("serial"), { required: true });
    const origin = reader.choice(ref("origin"), STOCK_ORIGIN_LABELS, { required: true });
    const minQuantity = reader.number(ref("min"), { integer: true, min: 0, max: 1_000_000 }) ?? 0;
    const location = reader.text(ref("location"), { max: 80 });
    const notes = reader.text(ref("notes"), { max: 500 });
    rows.push({
      row,
      ok: reader.errors === before,
      productCode: product ? normalizeProductCode(product) : "",
      name,
      sku: sku ? sku.toUpperCase() : undefined,
      manufacturer,
      model,
      unit,
      units,
      serialControlled,
      origin,
      minQuantity,
      location,
      notes,
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Módulos ERP
// ---------------------------------------------------------------------------

export interface ModulePriceInput {
  model: PriceModel;
  monthly: number;
  unitPrice: number;
  includedQuantity: number;
  unitLabel: string | null;
  tiers: PriceTier[];
  setup: number;
  validFrom: string;
}

export interface ModuleRow {
  row: number;
  ok: boolean;
  code: string;
  /** Nome comercial informado (vazio = nome do catálogo do ERP). */
  name?: string;
  summary: string | null;
  status?: CommercialStatus;
  segments: CommercialSegment[];
  requiresCommercial: string[];
  rules: string | null;
  price: ModulePriceInput | null;
  notes?: string;
}

/** Segmentos de "Oferecer para" ("Varejo + Escritório contábil"; vazio = todos). */
function segmentsOf(reader: SheetReader, ref: FieldRef): CommercialSegment[] {
  const text = cellText(reader.value(ref.row, ref.col));
  if (!text) return [];
  const result: CommercialSegment[] = [];
  for (const part of text.split(/[+,;]/).map((p) => p.trim()).filter(Boolean)) {
    const key = matchChoice(part, COMMERCIAL_SEGMENT_LABELS);
    if (!key) {
      reader.error(ref, `"${part}" não é um segmento (${Object.values(COMMERCIAL_SEGMENT_LABELS).join(", ")}).`);
      return [];
    }
    if (!result.includes(key)) result.push(key);
  }
  return result;
}

const PRICE_KEYS = ["monthly", "included", "unitPrice", "unitLabel", "tier1", "tier1Monthly", "tier2", "tier2Monthly", "tier3", "tier3Monthly", "above", "setup"] as const;

export function parseModules(wb: WorkbookData, issues: ImportIssue[], today: string): ModuleRow[] {
  const reader = readerFor(wb, MODULES.sheet, issues);
  const rows: ModuleRow[] = [];
  for (let row = MODULES.firstRow; row <= MODULES.lastRow; row++) {
    if (!rowUsed(reader, MODULES, row)) continue;
    const ref = refOf(MODULES, row);
    const before = reader.errors;
    const code = cellText(reader.value(row, MODULES.columns.code.col));
    if (!UNIT_CODE.test(code)) reader.error(ref("code"), "Código do módulo alterado ou apagado: a coluna A vem do catálogo e não deve ser mudada.");
    const name = reader.text(ref("name"), { min: 2, max: NAME_MAX });
    const summary = reader.text(ref("summary"), { max: SUMMARY_MAX }) ?? null;
    const status = reader.choice(ref("status"), COMMERCIAL_STATUS_LABELS, { required: true });
    const segments = segmentsOf(reader, ref("segments"));
    const requiresText = cellText(reader.value(row, MODULES.columns.requires.col));
    const requiresCommercial: string[] = [];
    for (const part of requiresText.split(/[\s,;]+/).filter(Boolean)) {
      if (!UNIT_CODE.test(part)) reader.error(ref("requires"), `"${part}" não é um código de módulo (use o formato 07.01, separado por vírgula).`);
      else if (part === code) reader.error(ref("requires"), "O módulo não pode depender dele mesmo.");
      else if (!requiresCommercial.includes(part)) requiresCommercial.push(part);
    }
    if (requiresCommercial.length > 30) reader.error(ref("requires"), "No máximo 30 módulos em \"Só vende junto com\".");
    const rules = reader.text(ref("rules"), { max: NOTES_MAX }) ?? null;
    const notes = cellText(reader.value(row, MODULES.columns.notes.col)) || undefined;

    // Preço
    const model = reader.choice(ref("model"), PRICE_MODEL_LABELS);
    let price: ModulePriceInput | null = null;
    const filled = (keys: readonly (typeof PRICE_KEYS)[number][]) => keys.some((k) => !reader.blank(ref(k)));
    if (!model && reader.blank(ref("model"))) {
      if (filled(PRICE_KEYS)) reader.error(ref("model"), "Escolha o modelo de preço: há valores de preço preenchidos na linha.");
      else if (!reader.blank(ref("validFrom"))) reader.warning(ref("validFrom"), "Data de vigência sem preço: ignorada.");
    } else if (model) {
      const setup = reader.money(ref("setup"), { max: MONEY_MAX }) ?? 0;
      const validFrom = reader.date(ref("validFrom")) ?? today;
      if (validFrom < today) reader.error(ref("validFrom"), "Data no passado: o preço vale de hoje em diante.");
      if (model === "fixo") {
        const monthly = reader.money(ref("monthly"), { required: true, max: MONEY_MAX });
        if (filled(["included", "unitPrice", "unitLabel", "tier1", "tier1Monthly", "tier2", "tier2Monthly", "tier3", "tier3Monthly", "above"])) {
          reader.warning({ row }, "Quantidade e faixas são ignoradas na mensalidade fixa.");
        }
        if (monthly !== undefined) price = { model, monthly, unitPrice: 0, includedQuantity: 0, unitLabel: null, tiers: [], setup, validFrom };
      } else if (model === "por_quantidade") {
        const monthly = reader.money(ref("monthly"), { max: MONEY_MAX }) ?? 0;
        const includedQuantity = reader.number(ref("included"), { integer: true, min: 0, max: QUANTITY_MAX }) ?? 0;
        const unitPrice = reader.money(ref("unitPrice"), { max: MONEY_MAX }) ?? 0;
        const unitLabel = reader.text(ref("unitLabel"), { required: true, max: 40 }) ?? null;
        if (monthly === 0 && unitPrice === 0) reader.error(ref("monthly"), "Informe a mensalidade base ou o valor por unidade adicional.");
        if (filled(["tier1", "tier1Monthly", "tier2", "tier2Monthly", "tier3", "tier3Monthly", "above"])) reader.warning({ row }, "Faixas são ignoradas no preço por quantidade.");
        price = { model, monthly, unitPrice, includedQuantity, unitLabel, tiers: [], setup, validFrom };
      } else {
        const unitLabel = reader.text(ref("unitLabel"), { required: true, max: 40 }) ?? null;
        const tiers: PriceTier[] = [];
        const tier = (upKey: "tier1" | "tier2" | "tier3", valueKey: "tier1Monthly" | "tier2Monthly" | "tier3Monthly", required: boolean) => {
          const upTo = reader.number(ref(upKey), { required, integer: true, min: 1, max: QUANTITY_MAX });
          if (upTo === undefined) {
            if (!reader.blank(ref(valueKey))) reader.error(ref(upKey), "Informe até quantas unidades vai a faixa.");
            return false;
          }
          const monthly = reader.money(ref(valueKey), { required: true, max: MONEY_MAX });
          const previous = tiers[tiers.length - 1]?.upTo ?? 0;
          if (previous && upTo <= previous) reader.error(ref(upKey), `A faixa precisa ir além da anterior (até ${previous}).`);
          if (monthly !== undefined) tiers.push({ upTo, monthly });
          return true;
        };
        const has1 = tier("tier1", "tier1Monthly", true);
        const has2 = has1 && tier("tier2", "tier2Monthly", false);
        if (!has2 && !reader.blank(ref("tier3"))) reader.error(ref("tier3"), "Preencha a faixa 2 antes da 3.");
        else if (has2) tier("tier3", "tier3Monthly", false);
        const above = reader.money(ref("above"), { required: true, max: MONEY_MAX });
        if (above !== undefined) tiers.push({ upTo: null, monthly: above });
        if (filled(["monthly", "included", "unitPrice"])) reader.warning({ row }, "Mensalidade e unidades são ignoradas no preço por faixa.");
        price = { model, monthly: 0, unitPrice: 0, includedQuantity: 0, unitLabel, tiers, setup, validFrom };
      }
    }
    rows.push({ row, ok: reader.errors === before, code, name, summary, status, segments, requiresCommercial, rules, price, notes });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Pacotes ERP
// ---------------------------------------------------------------------------

export interface PackageColumn {
  column: string;
  ok: boolean;
  name: string;
  segment?: CommercialSegment;
  description: string | null;
  status?: PackageStatus;
  basedOn: string | null;
  monthly?: number;
  setup: number;
  validFrom: string;
  portal: boolean;
  contractCode: string | null;
  maxDiscountPct: number;
  units: string[];
  notes?: string;
}

const STARTER_LABELS: Record<string, string> = Object.fromEntries(ERP_PACKAGES.map((p) => [p.key, p.name]));

export function parsePackages(wb: WorkbookData, issues: ImportIssue[], today: string): PackageColumn[] {
  const reader = readerFor(wb, PACKAGES.sheet, issues);
  const columns: PackageColumn[] = [];
  const unitRows: { row: number; code: string }[] = [];
  for (let row = PACKAGES.matrixFirstRow; row <= PACKAGES.matrixLastRow; row++) {
    const code = cellText(reader.value(row, PACKAGES.labelCol));
    if (UNIT_CODE.test(code)) unitRows.push({ row, code });
  }
  for (const col of PACKAGES.columns) {
    const ref = (key: PackageRowKey): FieldRef => ({ row: PACKAGES.rows[key].row, col, label: PACKAGES.rows[key].label.replace(/ \*$/, "") });
    if (reader.yesNo(ref("use"), { fallback: true }) === false) continue;
    const marked = unitRows.filter((u) => !reader.blank({ row: u.row, col }));
    const attributes = (Object.keys(PACKAGES.rows) as PackageRowKey[]).filter((k) => k !== "use");
    if (!marked.length && attributes.every((k) => reader.blank(ref(k)))) continue;

    const before = reader.errors;
    const name = reader.text(ref("name"), { required: true, min: 2, max: NAME_MAX }) ?? "";
    const segment = reader.choice(ref("segment"), COMMERCIAL_SEGMENT_LABELS, { required: true });
    const description = reader.text(ref("description"), { max: SUMMARY_MAX }) ?? null;
    const status = reader.choice(ref("status"), PACKAGE_STATUS_LABELS, { required: true });
    let basedOn: string | null = null;
    const starterText = cellText(reader.value(ref("basedOn").row, col));
    if (starterText && normalizeLabel(starterText) !== normalizeLabel(NO_STARTER)) {
      basedOn = matchChoice(starterText, STARTER_LABELS) ?? null;
      if (!basedOn) reader.error(ref("basedOn"), `"${starterText}" não é um pacote de partida do ERP.`);
    }
    if (reader.blank(ref("monthly"))) reader.error(ref("monthly"), 'Informe a mensalidade do pacote (ou responda Não em "Usar este pacote?" para deixá-lo de fora).');
    const monthly = reader.money(ref("monthly"), { max: MONEY_MAX });
    const setup = reader.money(ref("setup"), { max: MONEY_MAX }) ?? 0;
    const validFrom = reader.date(ref("validFrom")) ?? today;
    if (validFrom < today) reader.error(ref("validFrom"), "Data no passado: o preço vale de hoje em diante.");
    const portal = reader.yesNo(ref("portal"), { fallback: false }) ?? false;
    const contract = reader.text(ref("contract"), { max: 30 });
    const maxDiscountPct = reader.percent(ref("discount")) ?? 0;
    if (portal && !contract) reader.error(ref("contract"), "Informe o código do produto do contrato para vender pelo portal.");
    const notes = cellText(reader.value(ref("notes").row, col)) || undefined;

    const units: string[] = [];
    for (const u of marked) {
      const mark = cellText(reader.value(u.row, col));
      if (normalizeLabel(mark) === "x") units.push(u.code);
      else reader.error({ row: u.row, col, label: `Módulo ${u.code}` }, `"${mark}": marque o módulo com X ou deixe a célula vazia.`);
    }
    if (!marked.length) reader.error({ row: PACKAGES.matrixFirstRow, col, label: "Módulos" }, "Nenhum módulo marcado com X.");
    columns.push({
      column: col,
      ok: reader.errors === before,
      name,
      segment,
      description,
      status,
      basedOn,
      monthly,
      setup,
      validFrom,
      portal,
      contractCode: contract ? normalizeProductCode(contract) : null,
      maxDiscountPct,
      units,
      notes,
    });
  }
  return columns;
}
