/**
 * Plano da importação da planilha de cadastro de produtos (modelo 1.0).
 *
 * Cruza as abas entre si e com o que já está no INTEROS e decide, registro a registro, o que será criado, alterado
 * (com o de → para de cada campo) ou fica igual. É puro: recebe o estado lido do banco e a função de permissão de quem
 * importa, e não grava nada. A gravação (apply.ts) executa exatamente este plano, e a prévia mostra este plano.
 *
 * Regras de casamento (o que torna a importação repetível sem duplicar):
 * - produto: pelo código; sem código no INTEROS, pelo nome (e o produto recebe o código da planilha);
 * - roteiro de implantação: pelo nome; item de estoque: pelo SKU e, sem SKU, pelo nome entre os ativos;
 * - módulo do ERP: pelo código do catálogo; pacote: pelo nome (sem diferença de acento ou caixa).
 * O registro encontrado recebe os valores da planilha nas colunas que ela tem (o que a planilha não tem não muda).
 * Preço de módulo e versão de pacote iguais à última versão não geram versão nova.
 */
import { createHash } from "node:crypto";
import { PRODUCT_CATEGORY_LABELS, type ProductCategory, type RoleKey } from "@/domain/constants";
import { CERTIFICATE_HOLDER_LABELS, CERTIFICATE_MEDIA_LABELS } from "@/domain/certificates";
import { PRODUCT_FISCAL_NATURE_LABELS } from "@/domain/fiscal";
import { normalizeProductCode, sameProductName } from "@/domain/products/code";
import {
  COMMERCIAL_SEGMENT_LABELS,
  COMMERCIAL_STATUS_LABELS,
  CommercialRuleError,
  PACKAGE_STATUS_LABELS,
  appendVersion,
  describePrice,
  priceProblems,
  versionAt,
  type CommercialModule,
  type PackageVersion,
  type PriceVersion,
  type ProductPackage,
} from "@/domain/products/commercial";
import { packageUnitProblems, type QuoteUnit } from "@/domain/products/quote";
import { catalogCompanyKind } from "@/domain/erp/areas";
import { compareCodes, normalizeSearch } from "@/domain/erp/catalog";
import { STOCK_ORIGIN_LABELS } from "@/domain/stock";
import { NODE_BY_KEY, type PermissionKey } from "@/domain/permissions";
import { IMPLEMENTATION_PHASES, type ImplementationPhase, type ImplementationTemplate, type Product, type ProductFiscalProfile, type StockItem } from "@/domain/types";
import { IMPLEMENTATION_PHASE_LABELS } from "@/components/clients/labels";
import { formatCurrency, formatDateKey, formatDecimal } from "@/lib/format";
import { templateSchema } from "@/server/implementation/schemas";
import { STOCK_ITEM_MAX_PRODUCTS, stockItemSchema } from "@/server/stock/schemas";
import type { ProductFiscalProfileInput } from "@/server/finance/schemas";
import { cellText, normalizeLabel } from "./cells";
import { BILLING_LABELS, EQUIPMENT, IMPLEMENTATION, MAP_SHEET, MODULES, PACKAGES, PRODUCTS, TEMPLATE_VERSION, columnIndex, type TableLayout } from "./layout";
import { parseEquipment, parseImplementation, parseModules, parsePackages, parseProducts, type EquipmentRow, type ModuleRow, type PackageColumn, type ProductRow, type TemplateItemRow } from "./parse";
import type {
  EntryKind,
  FieldChange,
  ImportIssue,
  ImportPlan,
  ImportPreview,
  ItemLink,
  ModuleEntry,
  ModuleFicha,
  ModulePrice,
  PackageEntry,
  PreviewSection,
  ProductEntry,
  StockItemEntry,
  TemplateEntry,
  WorkbookData,
} from "./types";

/** O que já está no INTEROS (lido por state.ts). */
export interface ImportState {
  /** Hoje (AAAA-MM-DD) no fuso da operação: vigência dos preços e data padrão das versões. */
  today: string;
  catalogVersion: string;
  products: Product[];
  templates: ImplementationTemplate[];
  stockItems: StockItem[];
  modules: CommercialModule[];
  packages: ProductPackage[];
  /** Unidades comerciais do catálogo do ERP em uso. */
  units: ReadonlyMap<string, QuoteUnit>;
  /** Tipos de empresa em que cada unidade existe no ERP (null = todos). */
  unitKinds: ReadonlyMap<string, readonly string[] | null>;
}

export interface PlanOptions {
  fileName: string;
  fileHash: string;
  /** Permissão de quem importa (cada operação exige a mesma chave da tela correspondente). */
  can: (key: PermissionKey) => boolean;
}

type Where = { row?: number; column?: string; field?: string };

// ---------------------------------------------------------------------------
// Formatação do de → para
// ---------------------------------------------------------------------------

const money = (v: number | undefined | null) => (v === undefined || v === null ? "—" : formatCurrency(v));
const pct = (v: number | undefined | null) => (v === undefined || v === null ? "—" : `${formatDecimal(v, 2)}%`);
const yesNo = (v: boolean | undefined) => (v ? "Sim" : "Não");
const short = (v: string | null | undefined, max = 60) => (!v ? "—" : v.length > max ? `${v.slice(0, max - 1)}…` : v);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "linha 7", "linhas 8 a 10, 15". */
export function rowsText(rows: readonly number[]): string {
  const sorted = [...new Set(rows)].sort((a, b) => a - b);
  if (!sorted.length) return "";
  const parts: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (const r of [...sorted.slice(1), Number.POSITIVE_INFINITY]) {
    if (r === prev + 1) {
      prev = r;
      continue;
    }
    parts.push(start === prev ? String(start) : `${start} a ${prev}`);
    start = r;
    prev = r;
  }
  return `${sorted.length === 1 ? "linha" : "linhas"} ${parts.join(", ")}`;
}

function collectChanges() {
  const changes: FieldChange[] = [];
  const put = (field: string, from: string, to: string) => {
    if (from !== to) changes.push({ field, from, to });
  };
  /** Texto longo: compara o texto inteiro e mostra o começo (avisando quando a diferença está depois do trecho exibido). */
  const putText = (field: string, before: string | null | undefined, after: string | null | undefined) => {
    const a = (before ?? "").trim();
    const b = (after ?? "").trim();
    if (a === b) return;
    const from = short(a || null);
    const to = short(b || null);
    changes.push({ field, from, to: from === to ? `${to} (alterado mais adiante no texto)` : to });
  };
  return { changes, put, putText };
}

// ---------------------------------------------------------------------------
// Planejador
// ---------------------------------------------------------------------------

/** Produto conhecido pelo código: da planilha (planejado) ou do INTEROS. */
interface KnownProduct {
  code: string;
  id?: string;
  name: string;
  category?: ProductCategory;
  active: boolean;
}

class Planner {
  readonly issues: ImportIssue[] = [];
  readonly productsByCode = new Map<string, KnownProduct>();
  readonly modules = new Map<string, CommercialModule>();
  readonly reason: string;

  constructor(
    readonly state: ImportState,
    readonly options: PlanOptions,
  ) {
    for (const p of state.products) if (p.code) this.productsByCode.set(normalizeProductCode(p.code), { code: normalizeProductCode(p.code), id: p.id, name: p.name, category: p.category, active: p.active });
    for (const m of state.modules) this.modules.set(m.code, m);
    const name = options.fileName.replace(/[\u0000-\u001f]/g, "").slice(0, 200);
    this.reason = `Importação da planilha de cadastro de produtos (${name || "arquivo sem nome"})`.slice(0, 300);
  }

  error(sheet: string, at: Where, message: string): void {
    this.issues.push({ severity: "error", sheet, row: at.row, column: at.column, field: at.field, message });
  }

  warning(sheet: string, at: Where, message: string): void {
    this.issues.push({ severity: "warning", sheet, row: at.row, column: at.column, field: at.field, message });
  }

  /** Confere a permissão da operação; sem ela, a linha ganha um erro (a importação não grava pela metade). */
  checkPermission(sheet: string, at: Where, key: PermissionKey, action: string): void {
    if (this.options.can(key)) return;
    this.error(sheet, at, `Seu perfil não tem a permissão "${NODE_BY_KEY.get(key)?.label ?? key}" para ${action}.`);
  }

  errorsAt(sheet: string, rows: readonly number[]): boolean {
    return this.issues.some((i) => i.severity === "error" && i.sheet === sheet && i.row !== undefined && rows.includes(i.row));
  }
}

// ---------------------------------------------------------------------------
// Estrutura do arquivo
// ---------------------------------------------------------------------------

function sameHeader(found: string, expected: string): boolean {
  return normalizeLabel(found) === normalizeLabel(expected);
}

/** Confere a versão do modelo, as abas e os cabeçalhos. Sem isso, nada é lido. */
function checkStructure(wb: WorkbookData, p: Planner): { ok: boolean; catalogVersion: string | null } {
  const map = wb.sheets[MAP_SHEET];
  const cell = (row: number, col: string) => cellText(map?.rows[row - 1]?.[columnIndex(col)] ?? null);
  if (!map) {
    p.error("Arquivo", {}, "Este arquivo não é o modelo de cadastro de produtos do INTEROS (falta a aba de controle _mapa_importacao). Preencha o próprio modelo, sem copiar os dados para outro arquivo.");
    return { ok: false, catalogVersion: null };
  }
  const version = cell(1, "B");
  if (version !== TEMPLATE_VERSION) {
    p.error("Arquivo", {}, `Modelo de planilha na versão ${version || "desconhecida"}: este importador lê a versão ${TEMPLATE_VERSION}.`);
    return { ok: false, catalogVersion: null };
  }
  const catalogVersion = cell(1, "D") || null;
  let ok = true;
  const tables: TableLayout<string>[] = [PRODUCTS, EQUIPMENT, IMPLEMENTATION, MODULES];
  for (const layout of tables) {
    const sheet = wb.sheets[layout.sheet];
    if (!sheet) {
      p.error("Arquivo", {}, `A aba "${layout.sheet}" não foi encontrada. Não renomeie nem apague abas do modelo.`);
      ok = false;
      continue;
    }
    for (const { col, header } of Object.values(layout.columns)) {
      const found = cellText(sheet.rows[layout.headerRow - 1]?.[columnIndex(col)] ?? null);
      if (!sameHeader(found, header)) {
        p.error(layout.sheet, { row: layout.headerRow, column: col }, `Cabeçalho diferente do modelo: esperado "${header}", encontrado "${found || "(vazio)"}". Não mova, insira nem apague colunas.`);
        ok = false;
      }
    }
  }
  const packages = wb.sheets[PACKAGES.sheet];
  if (!packages) {
    p.error("Arquivo", {}, `A aba "${PACKAGES.sheet}" não foi encontrada. Não renomeie nem apague abas do modelo.`);
    ok = false;
  } else {
    const label = (row: number) => cellText(packages.rows[row - 1]?.[columnIndex(PACKAGES.labelCol)] ?? null);
    const expected = [...Object.values(PACKAGES.rows).map((r) => [r.row, r.label] as const), [PACKAGES.matrixHeaderRow, PACKAGES.matrixHeader] as const];
    for (const [row, text] of expected) {
      if (!sameHeader(label(row), text)) {
        p.error(PACKAGES.sheet, { row, column: PACKAGES.labelCol }, `Rótulo diferente do modelo: esperado "${text}", encontrado "${label(row) || "(vazio)"}". Não insira nem apague linhas.`);
        ok = false;
      }
    }
  }
  return { ok, catalogVersion };
}

// ---------------------------------------------------------------------------
// Roteiros de implantação
// ---------------------------------------------------------------------------

interface TemplateGroup {
  key: string;
  name: string;
  rows: TemplateItemRow[];
  ok: boolean;
}

function groupTemplates(rows: TemplateItemRow[], p: Planner): Map<string, TemplateGroup> {
  const groups = new Map<string, TemplateGroup>();
  for (const r of rows) {
    if (!r.templateName) continue;
    const key = normalizeLabel(r.templateName);
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { key, name: r.templateName, rows: [], ok: true }));
    else if (group.name !== r.templateName) p.warning(IMPLEMENTATION.sheet, { row: r.row, column: "A" }, `Grafia diferente do roteiro "${group.name}" (vale a da primeira linha).`);
    group.rows.push(r);
    if (!r.ok) group.ok = false;
  }
  return groups;
}

type TemplatePhases = TemplateEntry["input"]["phases"];

function phasesShape(phases: TemplatePhases | ImplementationTemplate["phases"]): string {
  const order = (key: string) => IMPLEMENTATION_PHASES.indexOf(key as ImplementationPhase);
  return JSON.stringify(
    [...phases].sort((a, b) => order(a.key) - order(b.key)).map((ph) => ({
      key: ph.key,
      tasks: ph.tasks.map((t) => ({ title: t.title, description: t.description ?? null, dueInDays: t.dueInDays, required: t.required, role: t.role ?? "implantacao" })),
      checklist: ph.checklist.map((c) => ({ label: c.label, required: c.required })),
    })),
  );
}

function phasesSummary(phases: TemplatePhases | ImplementationTemplate["phases"], totalDays: number): string {
  const tasks = phases.reduce((s, ph) => s + ph.tasks.length, 0);
  const checklist = phases.reduce((s, ph) => s + ph.checklist.length, 0);
  return [plural(phases.length, "fase", "fases"), plural(tasks, "tarefa", "tarefas"), plural(checklist, "item de checklist", "itens de checklist"), plural(totalDays, "dia útil", "dias úteis")].join(" · ");
}

function planTemplates(groups: Map<string, TemplateGroup>, productRows: ProductRow[], p: Planner): TemplateEntry[] {
  const sheet = IMPLEMENTATION.sheet;
  const entries: TemplateEntry[] = [];
  for (const group of groups.values()) {
    const rowNumbers = group.rows.map((r) => r.row);
    const usedBy = productRows.filter((r) => r.templateName && normalizeLabel(r.templateName) === group.key);
    if (!usedBy.length) p.warning(sheet, { row: rowNumbers[0], column: "A" }, `O roteiro "${group.name}" não é usado por nenhum produto da planilha.`);
    if (!group.ok) continue;

    const byPhase = new Map<ImplementationPhase, { tasks: TemplatePhases[number]["tasks"]; checklist: TemplatePhases[number]["checklist"]; rows: number[] }>();
    for (const r of group.rows) {
      const phase = r.phase as ImplementationPhase;
      let bucket = byPhase.get(phase);
      if (!bucket) byPhase.set(phase, (bucket = { tasks: [], checklist: [], rows: [] }));
      bucket.rows.push(r.row);
      const text = r.description as string;
      const list = r.kind === "task" ? bucket.tasks.map((t) => t.title) : bucket.checklist.map((c) => c.label);
      if (list.some((t) => normalizeLabel(t) === normalizeLabel(text))) p.warning(sheet, { row: r.row, column: "D" }, "Item repetido na mesma fase.");
      if (r.kind === "task") bucket.tasks.push({ title: text, description: r.details, dueInDays: r.due as number, required: r.required as boolean, role: r.role as RoleKey | undefined });
      else bucket.checklist.push({ label: text, required: r.required as boolean });
    }
    let tooMany = false;
    for (const [phase, bucket] of byPhase) {
      for (const [list, what] of [[bucket.tasks, "tarefas"], [bucket.checklist, "itens de checklist"]] as const) {
        if (list.length > 40) {
          p.error(sheet, { row: bucket.rows[0], column: "B" }, `Mais de 40 ${what} na fase ${IMPLEMENTATION_PHASE_LABELS[phase]} do roteiro "${group.name}".`);
          tooMany = true;
        }
      }
    }
    if (tooMany) continue;
    const existing = p.state.templates.find((t) => normalizeLabel(t.name) === group.key);
    // Fase vazia (sem tarefa nem checklist) do roteiro já cadastrado não cabe na planilha, que tem uma linha por item:
    // continua no roteiro. Cada fase mantém o nome que tem no INTEROS.
    const keptEmpty = new Set((existing?.phases ?? []).filter((ph) => !ph.tasks.length && !ph.checklist.length).map((ph) => ph.key));
    const phases: TemplatePhases = IMPLEMENTATION_PHASES.filter((k) => byPhase.has(k) || keptEmpty.has(k)).map((key, i) => {
      const bucket = byPhase.get(key);
      const name = existing?.phases.find((ph) => ph.key === key)?.name || IMPLEMENTATION_PHASE_LABELS[key];
      return { key, name, order: i + 1, tasks: bucket?.tasks ?? [], checklist: bucket?.checklist ?? [] };
    });

    // Prazo total: o roteiro já cadastrado mantém o seu (a planilha não tem essa coluna, e o prazo do projeto vem do
    // prazo de implantação dos produtos). O novo usa o maior prazo de implantação dos produtos que o usam ou, sem ele,
    // a soma dos maiores prazos de cada fase.
    const productDays = usedBy.map((r) => r.fields?.implementationDays ?? 0).filter((d) => d > 0);
    const fromPhases = phases.reduce((s, ph) => s + Math.max(0, ...ph.tasks.map((t) => t.dueInDays)), 0);
    const totalDays = Math.min(365, Math.max(1, existing ? existing.totalDays : productDays.length ? Math.max(...productDays) : fromPhases));
    const parsed = templateSchema.safeParse({ name: group.name, productId: existing?.productId, totalDays, active: existing?.active ?? true, phases });
    if (!parsed.success) {
      p.error(sheet, { row: rowNumbers[0] }, `Roteiro "${group.name}": ${parsed.error.issues[0]?.message ?? "dados inválidos"}.`);
      continue;
    }
    const { id: _id, ...input } = parsed.data;
    void _id;
    const { changes, put } = collectChanges();
    if (existing) {
      put("Nome", existing.name, input.name);
      put("Prazo total", plural(existing.totalDays, "dia útil", "dias úteis"), plural(input.totalDays, "dia útil", "dias úteis"));
      if (phasesShape(existing.phases) !== phasesShape(input.phases)) changes.push({ field: "Fases, tarefas e checklist", from: phasesSummary(existing.phases, existing.totalDays), to: phasesSummary(input.phases, input.totalDays) });
    }
    const kind: EntryKind = !existing ? "create" : changes.length ? "update" : "unchanged";
    if (kind === "create") p.checkPermission(sheet, { row: rowNumbers[0] }, "implantacao.checklists.criar", "criar roteiros de implantação");
    if (kind === "update") p.checkPermission(sheet, { row: rowNumbers[0] }, "implantacao.checklists.editar", "alterar roteiros de implantação");
    entries.push({ kind, key: group.key, id: existing?.id, input, where: rowsText(rowNumbers), label: group.name, changes, summary: phasesSummary(input.phases, input.totalDays) });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Produtos
// ---------------------------------------------------------------------------

function certificateText(c: Product["certificate"] | undefined): string {
  if (!c) return "—";
  return `${plural(c.validityMonths, "mês", "meses")} · ${CERTIFICATE_MEDIA_LABELS[c.media]} · ${CERTIFICATE_HOLDER_LABELS[c.holder]}`;
}

function partnerText(v: { enabled: boolean; maxDiscountPct: number } | undefined): string {
  if (!v) return "Não";
  const discount = v.maxDiscountPct ? ` (desconto até ${pct(v.maxDiscountPct)})` : "";
  return `${v.enabled ? "Sim" : "Não"}${discount}`;
}

const FISCAL_FIELDS = new Set(["Natureza fiscal", "Código do serviço (NFS-e)", "Alíquota de ISS", "NCM", "CFOP", "Descrição na nota"]);

function fiscalChanges(before: ProductFiscalProfile | undefined, after: ProductFiscalProfileInput, { put, putText }: ReturnType<typeof collectChanges>): void {
  put("Natureza fiscal", before ? PRODUCT_FISCAL_NATURE_LABELS[before.nature] : "—", PRODUCT_FISCAL_NATURE_LABELS[after.nature]);
  put("Código do serviço (NFS-e)", before?.serviceCode || "—", after.serviceCode || "—");
  put("Alíquota de ISS", pct(before?.issRate), pct(after.issRate));
  put("NCM", before?.ncm || "—", after.ncm || "—");
  put("CFOP", before?.cfop || "—", after.cfop || "—");
  putText("Descrição na nota", before?.invoiceDescription, after.invoiceDescription);
}

function templateKnown(name: string, groups: Map<string, TemplateGroup>, p: Planner): boolean {
  const key = normalizeLabel(name);
  return groups.has(key) || p.state.templates.some((t) => normalizeLabel(t.name) === key);
}

function planProducts(rows: ProductRow[], groups: Map<string, TemplateGroup>, p: Planner): ProductEntry[] {
  const sheet = PRODUCTS.sheet;
  const entries: ProductEntry[] = [];
  const firstByCode = new Map<string, number>();
  const firstByName: { name: string; row: number }[] = [];
  const claimed = new Map<string, number>();

  for (const r of rows) {
    const at = (column: string, field?: string): Where => ({ row: r.row, column, field });
    if (r.code) {
      const first = firstByCode.get(r.code);
      if (first !== undefined) p.error(sheet, at("A", "Código"), `Código repetido (já usado na linha ${first}).`);
      else firstByCode.set(r.code, r.row);
    }
    if (r.name) {
      const first = firstByName.find((f) => sameProductName(f.name, r.name));
      if (first) p.error(sheet, at("B", "Nome do produto"), `Nome repetido (já usado na linha ${first.row}).`);
      else firstByName.push({ name: r.name, row: r.row });
    }
    if (r.templateName && !templateKnown(r.templateName, groups, p)) {
      p.error(sheet, at("M", "Roteiro de implantação"), `O roteiro "${r.templateName}" não está na aba Implantação nem cadastrado no INTEROS (o nome precisa ser igual).`);
    }

    // Produto existente: pelo código; sem código no INTEROS, pelo nome.
    let existing: Product | undefined;
    let matchedBy: string | undefined;
    if (r.code) {
      existing = p.state.products.find((x) => x.code && normalizeProductCode(x.code) === r.code);
      const sameName = r.name ? p.state.products.filter((x) => sameProductName(x.name, r.name)) : [];
      if (existing) {
        const clash = sameName.find((x) => x.id !== existing?.id);
        if (clash) p.error(sheet, at("B", "Nome do produto"), `Já existe outro produto chamado "${clash.name}"${clash.code ? ` (código ${clash.code})` : ""}.`);
      } else if (sameName.length) {
        const candidate = sameName[0];
        if (candidate.code) p.error(sheet, at("A", "Código"), `Já existe o produto "${candidate.name}" com o código ${candidate.code}: use esse código na planilha ou outro nome.`);
        else {
          existing = candidate;
          matchedBy = `encontrado pelo nome; recebe o código ${r.code}`;
        }
      }
      if (existing) {
        const other = claimed.get(existing.id);
        if (other !== undefined) p.error(sheet, at("A", "Código"), `Esta linha e a linha ${other} apontam para o mesmo produto do INTEROS ("${existing.name}").`);
        else claimed.set(existing.id, r.row);
      }
      p.productsByCode.set(r.code, { code: r.code, id: existing?.id, name: r.name || existing?.name || r.code, category: r.category ?? existing?.category, active: r.fields?.active ?? existing?.active ?? true });
    }

    if (!r.ok || !r.fields || p.errorsAt(sheet, [r.row])) continue;
    const fields = r.fields;
    const diff = collectChanges();
    const { changes, put, putText } = diff;
    let fiscal: ProductFiscalProfileInput | null = r.fiscal;
    let fieldsChanged = !existing;
    if (existing) {
      const templateName = existing.implementationTemplateId ? (p.state.templates.find((t) => t.id === existing?.implementationTemplateId)?.name ?? "(roteiro removido)") : null;
      put("Código", existing.code ?? "—", fields.code ?? "—");
      put("Nome", existing.name, fields.name);
      put("Categoria", PRODUCT_CATEGORY_LABELS[existing.category], PRODUCT_CATEGORY_LABELS[fields.category]);
      putText("Descrição", existing.description, fields.description);
      put("Tipo de cobrança", BILLING_LABELS[existing.billingType], BILLING_LABELS[fields.billingType]);
      put("Setup / adesão", money(existing.setupPrice), money(fields.setupPrice));
      put("Mensalidade", money(existing.monthlyPrice), money(fields.monthlyPrice));
      put("Hardware", money(existing.hardwarePrice), money(fields.hardwarePrice));
      put("Comissão sobre o setup", pct(existing.commission.setupPct), pct(fields.commission.setupPct));
      put("Comissão sobre a mensalidade", pct(existing.commission.recurringPct), pct(fields.commission.recurringPct));
      put("Comissão paga na mensalidade nº", String(existing.commission.recurringReleaseInstallment), String(fields.commission.recurringReleaseInstallment));
      put("Comissão sobre o hardware", pct(existing.commission.hardwarePct), pct(fields.commission.hardwarePct));
      if (normalizeLabel(templateName ?? "") !== normalizeLabel(r.templateName ?? "")) put("Roteiro de implantação", templateName ?? "—", r.templateName ?? "—");
      put("Prazo de implantação", typeof existing.implementationDays !== "number" ? "—" : plural(existing.implementationDays, "dia útil", "dias úteis"), fields.implementationDays === undefined ? "—" : plural(fields.implementationDays, "dia útil", "dias úteis"));
      put("Certificado digital", certificateText(existing.category === "certificado" ? existing.certificate : undefined), certificateText(fields.certificate));
      put("Venda pelo portal", partnerText(existing.partnerSale), partnerText(fields.partnerSale));
      put("Ativo", yesNo(existing.active), yesNo(fields.active));
      if (fields.order !== undefined) put("Ordem no catálogo", String(existing.order), String(fields.order));
      fieldsChanged = changes.length > 0;
      if (fiscal) {
        fiscalChanges(existing.fiscal, fiscal, diff);
        // Perfil fiscal igual ao atual: não regrava.
        if (!changes.some((c) => FISCAL_FIELDS.has(c.field))) fiscal = null;
      }
      if (!r.fiscalGiven && !existing.fiscal) p.warning(sheet, { row: r.row, column: "O", field: "Natureza fiscal" }, "Natureza fiscal não informada: o produto fica sem perfil fiscal (na nota valem os códigos padrão da empresa).");
    } else if (!r.fiscalGiven) {
      p.warning(sheet, { row: r.row, column: "O", field: "Natureza fiscal" }, "Natureza fiscal não informada: o produto fica sem perfil fiscal (na nota valem os códigos padrão da empresa).");
    }
    const kind: EntryKind = !existing ? "create" : changes.length ? "update" : "unchanged";
    const at0: Where = { row: r.row };
    if (kind === "create") p.checkPermission(sheet, at0, "admin.produtos.criar", "criar produtos");
    if (kind === "update" && fieldsChanged) p.checkPermission(sheet, at0, "admin.produtos.editar", "alterar produtos");
    if (existing && existing.active !== fields.active) p.checkPermission(sheet, at0, "admin.produtos.ativar", fields.active ? "ativar produtos" : "desativar produtos");
    if (fiscal) p.checkPermission(sheet, { row: r.row, column: "O" }, "financeiro.faturamento.configuracao.editar", "gravar o perfil fiscal dos produtos");
    const summary = [PRODUCT_CATEGORY_LABELS[fields.category], BILLING_LABELS[fields.billingType], fields.monthlyPrice ? `${money(fields.monthlyPrice)}/mês` : null, fields.setupPrice ? `setup ${money(fields.setupPrice)}` : null, fields.active ? null : "inativo"]
      .filter(Boolean)
      .join(" · ");
    entries.push({ kind, row: r.row, code: r.code, id: existing?.id, fields, fieldsChanged, templateName: r.templateName, fiscal: kind === "create" ? r.fiscal : fiscal, where: rowsText([r.row]), label: `${r.code} · ${fields.name}`, changes, summary, matchedBy });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Equipamentos (itens de estoque)
// ---------------------------------------------------------------------------

interface ItemGroup {
  sku?: string;
  nameKey: string;
  rows: EquipmentRow[];
}

function groupItems(rows: EquipmentRow[], p: Planner): ItemGroup[] {
  const groups: ItemGroup[] = [];
  for (const r of rows.filter((x) => x.sku)) {
    const group = groups.find((g) => g.sku === r.sku);
    if (group) group.rows.push(r);
    else groups.push({ sku: r.sku, nameKey: normalizeLabel(r.name), rows: [r] });
  }
  for (const r of rows.filter((x) => !x.sku)) {
    const key = normalizeLabel(r.name);
    const group = groups.find((g) => g.nameKey === key);
    if (group) group.rows.push(r);
    else groups.push({ nameKey: key, rows: [r] });
  }
  // Nome do item é único entre os ativos: dois SKUs com o mesmo nome não cabem.
  const seen = new Map<string, ItemGroup>();
  for (const g of groups) {
    const other = seen.get(g.nameKey);
    if (other && g.nameKey) p.error(EQUIPMENT.sheet, { row: g.rows[0].row, column: "C", field: "Equipamento" }, `Já há um equipamento com este nome e outro SKU (linha ${other.rows[0].row}): o nome do item precisa ser único.`);
    else seen.set(g.nameKey, g);
  }
  return groups.sort((a, b) => a.rows[0].row - b.rows[0].row);
}

const ITEM_FIELD_LABELS = { name: "nome", manufacturer: "fabricante", model: "modelo", unit: "unidade", serialControlled: "controle de nº de série", origin: "origem", minQuantity: "estoque mínimo", location: "local", notes: "observações" } as const;
type ItemField = keyof typeof ITEM_FIELD_LABELS;

/**
 * Dados do item quando ele aparece em várias linhas (um por produto que o usa): cada campo vem da primeira linha que o
 * preencheu; valor diferente em outra linha vira aviso (vale o primeiro).
 */
function mergeItemRows(group: ItemGroup, p: Planner): { [K in ItemField]: EquipmentRow[K] } {
  const filled = (value: unknown, key: ItemField) => value !== undefined && value !== "" && !(key === "minQuantity" && value === 0);
  const same = (a: unknown, b: unknown) => (typeof a === "string" && typeof b === "string" ? normalizeLabel(a) === normalizeLabel(b) : a === b);
  const first = group.rows[0];
  const merged = { name: first.name, manufacturer: undefined, model: undefined, unit: undefined, serialControlled: undefined, origin: undefined, minQuantity: 0, location: undefined, notes: undefined } as { [K in ItemField]: EquipmentRow[K] };
  for (const key of Object.keys(ITEM_FIELD_LABELS) as ItemField[]) {
    const source = group.rows.find((r) => filled(r[key], key));
    if (!source) continue;
    (merged as Record<ItemField, unknown>)[key] = source[key];
    for (const r of group.rows) {
      if (r !== source && filled(r[key], key) && !same(r[key], source[key])) {
        p.warning(EQUIPMENT.sheet, { row: r.row }, `Equipamento "${first.name}": ${ITEM_FIELD_LABELS[key]} diferente da linha ${source.row} (vale o da linha ${source.row}).`);
      }
    }
  }
  return merged;
}

function linksText(links: { name: string; units: number }[]): string {
  return links.length ? links.map((l) => `${l.name} ×${l.units}`).join(", ") : "—";
}

function planItems(rows: EquipmentRow[], p: Planner): StockItemEntry[] {
  const sheet = EQUIPMENT.sheet;
  const entries: StockItemEntry[] = [];
  for (const group of groupItems(rows, p)) {
    const rowNumbers = group.rows.map((r) => r.row);
    const first = group.rows[0];
    const item = mergeItemRows(group, p);
    const links: ItemLink[] = [];
    const linkNames: { name: string; units: number }[] = [];
    for (const r of group.rows) {
      if (!r.productCode) continue;
      const product = p.productsByCode.get(r.productCode);
      if (!product) {
        p.error(sheet, { row: r.row, column: "A", field: "Código do produto" }, `O produto ${r.productCode} não está na aba Produtos nem cadastrado no INTEROS.`);
        continue;
      }
      if (links.some((l) => l.productCode === r.productCode)) {
        p.error(sheet, { row: r.row, column: "A", field: "Código do produto" }, "Linha repetida: o mesmo equipamento já está ligado a este produto.");
        continue;
      }
      links.push({ productCode: r.productCode, productId: product.id, units: r.units ?? 1 });
      linkNames.push({ name: product.name, units: r.units ?? 1 });
    }
    if (group.rows.some((r) => !r.ok) || p.errorsAt(sheet, rowNumbers)) continue;

    // Item existente: pelo SKU; sem SKU no INTEROS, pelo nome entre os ativos (e então recebe o SKU da planilha).
    const sameName = (i: StockItem) => i.active && normalizeLabel(i.name) === normalizeLabel(item.name);
    let existing: StockItem | undefined;
    let matchedBy: string | undefined;
    if (group.sku) existing = p.state.stockItems.find((i) => i.sku?.toUpperCase() === group.sku);
    if (!existing) {
      const byName = p.state.stockItems.find(sameName);
      if (byName?.sku && group.sku) {
        p.error(sheet, { row: first.row, column: "D", field: "SKU" }, `Já existe o item "${byName.name}" com o SKU ${byName.sku}: use esse SKU na planilha ou outro nome.`);
        continue;
      }
      existing = byName;
      if (existing && group.sku) matchedBy = `encontrado pelo nome; recebe o SKU ${group.sku}`;
    }
    const clash = p.state.stockItems.find((i) => i.id !== existing?.id && sameName(i));
    if (clash) {
      p.error(sheet, { row: first.row, column: "C", field: "Equipamento" }, `Já existe outro item ativo chamado "${clash.name}" no estoque${clash.sku ? ` (SKU ${clash.sku})` : ""}.`);
      continue;
    }
    if (existing && !existing.active) p.warning(sheet, { row: first.row }, `O item "${existing.name}" está inativo no estoque: os dados são atualizados e ele continua inativo.`);
    if (existing && existing.serialControlled !== item.serialControlled && (existing.onHand > 0 || existing.reserved > 0)) {
      p.error(sheet, { row: first.row, column: "I", field: "Controla nº de série?" }, `O item "${existing.name}" tem saldo ou reservas: o controle por nº de série só muda com o item zerado.`);
      continue;
    }
    const sheetProductIds = new Set(links.map((l) => l.productId).filter(Boolean));
    const keptLinks = (existing?.products ?? []).filter((l) => !sheetProductIds.has(l.productId)).map((l) => ({ productId: l.productId, units: l.units }));
    if (links.length + keptLinks.length > STOCK_ITEM_MAX_PRODUCTS) {
      p.error(sheet, { row: first.row }, `O equipamento "${item.name}" ficaria ligado a mais de ${STOCK_ITEM_MAX_PRODUCTS} produtos.`);
      continue;
    }
    const data: StockItemEntry["data"] = {
      name: item.name,
      // O SKU é identificador: vazio na planilha mantém o do INTEROS.
      sku: group.sku ?? existing?.sku,
      manufacturer: item.manufacturer,
      model: item.model,
      unit: item.unit,
      serialControlled: item.serialControlled as boolean,
      origin: item.origin as StockItemEntry["data"]["origin"],
      minQuantity: item.minQuantity,
      location: item.location,
      notes: item.notes,
      active: existing?.active ?? true,
    };
    const parsed = stockItemSchema.safeParse({ ...data, products: [] });
    if (!parsed.success) {
      p.error(sheet, { row: first.row }, `Equipamento "${item.name}": ${parsed.error.issues[0]?.message ?? "dados inválidos"}.`);
      continue;
    }
    const { changes, put, putText } = collectChanges();
    if (existing) {
      put("Nome", existing.name, data.name);
      put("SKU", existing.sku || "—", data.sku || "—");
      put("Fabricante", existing.manufacturer || "—", data.manufacturer || "—");
      put("Modelo", existing.model || "—", data.model || "—");
      put("Unidade", existing.unit || "un", data.unit || "un");
      put("Controla nº de série", yesNo(existing.serialControlled), yesNo(data.serialControlled));
      put("Origem", STOCK_ORIGIN_LABELS[existing.origin], STOCK_ORIGIN_LABELS[data.origin]);
      put("Estoque mínimo", String(existing.minQuantity), String(data.minQuantity));
      put("Local", existing.location || "—", data.location || "—");
      putText("Observações", existing.notes, data.notes);
      // Vínculos comparados pelo produto (o id; o produto novo, pelo código) e pela quantidade: o nome guardado no
      // vínculo pode estar desatualizado e não conta como mudança.
      const linkKey = (list: { id: string; units: number }[]) => list.map((l) => `${l.id}×${l.units}`).sort().join("|");
      const beforeKey = linkKey(existing.products.map((l) => ({ id: l.productId, units: l.units })));
      const afterKey = linkKey([...keptLinks.map((l) => ({ id: l.productId, units: l.units })), ...links.map((l) => ({ id: l.productId ?? `novo:${l.productCode}`, units: l.units }))]);
      if (beforeKey !== afterKey) {
        const nameOf = (id: string) => p.state.products.find((x) => x.id === id)?.name ?? existing?.products.find((l) => l.productId === id)?.productName ?? id;
        const before = existing.products.map((l) => ({ name: nameOf(l.productId), units: l.units }));
        const after = [...keptLinks.map((l) => ({ name: nameOf(l.productId), units: l.units })), ...linkNames];
        changes.push({ field: "Produtos vinculados", from: linksText(before), to: linksText(after) });
      }
    }
    const kind: EntryKind = !existing ? "create" : changes.length ? "update" : "unchanged";
    if (kind !== "unchanged") p.checkPermission(sheet, { row: first.row }, "operacao.estoque.itens.editar", kind === "create" ? "cadastrar itens de estoque" : "alterar itens de estoque");
    const summary = [data.sku ? `SKU ${data.sku}` : null, STOCK_ORIGIN_LABELS[data.origin], data.serialControlled ? "com nº de série" : null, `usado em ${linksText(linkNames)}`].filter(Boolean).join(" · ");
    entries.push({ kind, rows: rowNumbers, id: existing?.id, data, links, keptLinks, where: rowsText(rowNumbers), label: data.name, changes, summary, matchedBy });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Módulos do ERP (ficha comercial e preço)
// ---------------------------------------------------------------------------

type PriceFields = Pick<PriceVersion, "model" | "monthly" | "unitPrice" | "includedQuantity" | "unitLabel" | "tiers" | "setup">;

function samePrice(a: PriceFields, b: PriceFields): boolean {
  return (
    a.model === b.model &&
    a.monthly === b.monthly &&
    a.unitPrice === b.unitPrice &&
    a.includedQuantity === b.includedQuantity &&
    (a.unitLabel ?? null) === (b.unitLabel ?? null) &&
    a.setup === b.setup &&
    JSON.stringify(a.tiers.map((t) => [t.upTo, t.monthly])) === JSON.stringify(b.tiers.map((t) => [t.upTo, t.monthly]))
  );
}

/** Última versão ativa (a de início mais tarde): a que uma versão nova precisa suceder. */
function lastActive<V extends { validFrom: string; version: number; cancelledAt?: string | null }>(versions: readonly V[]): V | null {
  return versions.filter((v) => !v.cancelledAt).reduce<V | null>((acc, v) => (!acc || v.validFrom > acc.validFrom || (v.validFrom === acc.validFrom && v.version > acc.version) ? v : acc), null);
}

const SIMULATION_ACTOR = { id: "importacao", name: "Importação" };

function segmentLabels(list: readonly string[]): string {
  return list.map((s) => COMMERCIAL_SEGMENT_LABELS[s as keyof typeof COMMERCIAL_SEGMENT_LABELS] ?? s).join(", ") || "todos";
}

function planModules(rows: ModuleRow[], p: Planner): ModuleEntry[] {
  const sheet = MODULES.sheet;
  const entries: ModuleEntry[] = [];
  const seen = new Map<string, number>();
  for (const r of rows) {
    const at = (column: string, field?: string): Where => ({ row: r.row, column, field });
    const unit = p.state.units.get(r.code);
    if (r.code && seen.has(r.code)) p.error(sheet, at("A", "Código"), `Módulo repetido (já na linha ${seen.get(r.code)}).`);
    if (r.code) seen.set(r.code, r.row);
    if (/^\d{2}\.\d{2}$/.test(r.code) && !unit) p.error(sheet, at("A", "Código"), `O módulo ${r.code} não está no catálogo do ERP em uso (${p.state.catalogVersion}).`);
    for (const dep of r.requiresCommercial) if (!p.state.units.has(dep)) p.error(sheet, at("K", "Só vende junto com"), `${dep} não está no catálogo do ERP em uso.`);
    if (r.status === "a_venda" && unit && !unit.sellable) p.error(sheet, at("I", "Situação comercial"), "O ERP ainda não vende este módulo (não homologado): use Em definição ou Sob consulta.");
    const kinds = p.state.unitKinds.get(r.code);
    for (const s of r.segments) {
      const kind = catalogCompanyKind(s);
      if (kinds && kind && !kinds.includes(kind)) p.warning(sheet, at("J", "Oferecer para"), `O módulo não existe para ${COMMERCIAL_SEGMENT_LABELS[s]} no ERP.`);
    }
    const existing = p.modules.get(r.code) ?? null;
    if (!r.ok || !unit || !r.status || p.errorsAt(sheet, [r.row])) continue;

    const ficha: ModuleFicha = {
      code: r.code,
      name: r.name ?? unit.name,
      summary: r.summary,
      status: r.status,
      segments: r.segments,
      requiresCommercial: [...r.requiresCommercial].sort(compareCodes),
      notes: r.rules,
    };
    const { changes, put, putText } = collectChanges();
    put("Nome comercial", existing?.name ?? "—", ficha.name);
    put("Situação", existing ? COMMERCIAL_STATUS_LABELS[existing.status] : "—", COMMERCIAL_STATUS_LABELS[ficha.status]);
    put("Oferecer para", existing ? segmentLabels([...existing.segments].sort()) : "—", segmentLabels([...ficha.segments].sort()));
    put("Só vende junto com", existing ? [...existing.requiresCommercial].sort(compareCodes).join(", ") || "—" : "—", ficha.requiresCommercial.join(", ") || "—");
    putText("Texto para proposta", existing?.summary, ficha.summary);
    putText("Regras internas", existing?.notes, ficha.notes);
    const fichaChanged = !existing || changes.length > 0;

    let price: ModulePrice | null = null;
    const last = existing ? lastActive(existing.prices) : null;
    if (r.price) {
      const fields: PriceFields = { model: r.price.model, monthly: r.price.monthly, unitPrice: r.price.unitPrice, includedQuantity: r.price.includedQuantity, unitLabel: r.price.unitLabel, tiers: r.price.tiers, setup: r.price.setup };
      const problems = priceProblems(fields);
      for (const problem of problems) p.error(sheet, at("M", "Modelo de preço"), problem);
      if (!problems.length && !(last && samePrice(last, fields))) {
        try {
          appendVersion<PriceVersion>(existing?.prices ?? [], { ...fields, validFrom: r.price.validFrom, reason: p.reason, createdAt: "", createdBy: SIMULATION_ACTOR }, p.state.today);
          price = { code: r.code, ...fields, validFrom: r.price.validFrom, reason: p.reason };
          changes.push({ field: "Preço", from: last ? `${describePrice(last, formatCurrency)} (desde ${formatDateKey(last.validFrom)})` : "sem preço", to: `${describePrice(fields, formatCurrency)} a partir de ${formatDateKey(r.price.validFrom)}` });
        } catch (error) {
          if (!(error instanceof CommercialRuleError)) throw error;
          p.error(sheet, at("Z", "Preço vale a partir de"), error.message);
        }
      }
    } else if (ficha.status === "a_venda" && !last) {
      p.error(sheet, at("M", "Modelo de preço"), "Obrigatório para À venda: o módulo ainda não tem preço no INTEROS.");
    }
    if (p.errorsAt(sheet, [r.row])) continue;
    const kind: EntryKind = !existing ? "create" : changes.length ? "update" : "unchanged";
    if (fichaChanged) p.checkPermission(sheet, at("I"), "admin.produtos.modulos.editar", "alterar a ficha comercial dos módulos");
    if (price) p.checkPermission(sheet, at("M"), "admin.produtos.modulos.precificar", "criar versões de preço dos módulos");
    // Situação planejada: os pacotes da planilha são conferidos contra ela (ex.: módulo descontinuado).
    p.modules.set(r.code, { ...(existing ?? { id: r.code, prices: [], createdAt: "", updatedAt: "", updatedBy: SIMULATION_ACTOR }), ...ficha });
    const summary = [COMMERCIAL_STATUS_LABELS[ficha.status], price ? describePrice(price, formatCurrency) : last ? `preço atual: ${describePrice(last, formatCurrency)}` : "sem preço"].join(" · ");
    entries.push({ kind, row: r.row, code: r.code, ficha: fichaChanged ? ficha : null, price, where: rowsText([r.row]), label: `${r.code} · ${ficha.name}`, changes: existing ? changes : [], summary });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Pacotes
// ---------------------------------------------------------------------------

function planPackages(columns: PackageColumn[], p: Planner): PackageEntry[] {
  const sheet = PACKAGES.sheet;
  const entries: PackageEntry[] = [];
  const firstByName = new Map<string, string>();
  const rowOf = (key: keyof typeof PACKAGES.rows) => PACKAGES.rows[key].row;
  for (const c of columns) {
    const at = (key: keyof typeof PACKAGES.rows): Where => ({ row: rowOf(key), column: c.column, field: PACKAGES.rows[key].label.replace(/ \*$/, "") });
    const errorsBefore = p.issues.filter((i) => i.severity === "error").length;
    const nameKey = normalizeSearch(c.name);
    if (c.name) {
      const first = firstByName.get(nameKey);
      if (first) p.error(sheet, at("name"), `Nome repetido (também na coluna ${first}).`);
      else firstByName.set(nameKey, c.column);
    }
    const contract = c.contractCode ? p.productsByCode.get(c.contractCode) : undefined;
    if (c.contractCode && !contract) p.error(sheet, at("contract"), `O produto ${c.contractCode} não está na aba Produtos nem cadastrado no INTEROS.`);
    if (c.portal && contract) {
      if (contract.category !== "erp") p.error(sheet, at("contract"), `O produto do contrato (${contract.name}) precisa ser da categoria ERP.`);
      if (!contract.active) p.error(sheet, at("contract"), `O produto do contrato (${contract.name}) precisa estar ativo.`);
    }
    const units = [...new Set(c.units)].sort(compareCodes);
    const problems = packageUnitProblems(units, p.state.units, p.modules);
    for (const e of problems.errors) p.error(sheet, { row: PACKAGES.matrixFirstRow, column: c.column, field: "Módulos" }, e);
    for (const w of problems.warnings) p.warning(sheet, { row: PACKAGES.matrixFirstRow, column: c.column, field: "Módulos" }, w);
    if (c.segment) {
      const kind = catalogCompanyKind(c.segment);
      const outside = units.filter((code) => {
        const kinds = p.state.unitKinds.get(code);
        return kinds && kind && !kinds.includes(kind);
      });
      if (outside.length) p.warning(sheet, at("segment"), `${plural(outside.length, "módulo não existe", "módulos não existem")} no segmento ${COMMERCIAL_SEGMENT_LABELS[c.segment]}: ${outside.join(", ")}.`);
    }
    const errorsNow = p.issues.filter((i) => i.severity === "error").length;
    if (!c.ok || errorsNow > errorsBefore || !c.segment || !c.status || c.monthly === undefined) continue;

    const info = { name: c.name, segment: c.segment, description: c.description, status: c.status, basedOn: c.basedOn };
    const version = { units, monthly: c.monthly, setup: c.setup, validFrom: c.validFrom, reason: p.reason };
    const partnerWanted = { enabled: c.portal, contractCode: c.contractCode, contractProductId: contract?.id, maxDiscountPct: c.maxDiscountPct };
    const existing = p.state.packages.find((x) => normalizeSearch(x.name) === nameKey);
    const { changes, put, putText } = collectChanges();
    const last = existing ? lastActive(existing.versions) : null;
    const sameVersion = last && [...last.units].sort(compareCodes).join() === units.join() && last.monthly === version.monthly && last.setup === version.setup;
    let versions: readonly PackageVersion[] = existing?.versions ?? [];
    if (!sameVersion) {
      try {
        versions = appendVersion<PackageVersion>(versions, { units, monthly: version.monthly, setup: version.setup, validFrom: version.validFrom, reason: version.reason, createdAt: "", createdBy: SIMULATION_ACTOR }, p.state.today).versions;
      } catch (error) {
        if (!(error instanceof CommercialRuleError)) throw error;
        p.error(sheet, at("validFrom"), error.message);
        continue;
      }
    }
    if (existing) {
      put("Nome", existing.name, info.name);
      put("Segmento", COMMERCIAL_SEGMENT_LABELS[existing.segment], COMMERCIAL_SEGMENT_LABELS[info.segment]);
      put("Situação", PACKAGE_STATUS_LABELS[existing.status], PACKAGE_STATUS_LABELS[info.status]);
      putText("Descrição", existing.description, info.description);
    }
    // Pacote novo nasce em rascunho: outra situação é gravada logo depois de criar.
    const infoChanged = existing ? changes.length > 0 : info.status !== "rascunho";
    if (!sameVersion && existing) {
      const before = new Set(last?.units ?? []);
      const added = units.filter((u) => !before.has(u));
      const removed = [...before].filter((u) => !units.includes(u)).sort(compareCodes);
      if (added.length || removed.length) changes.push({ field: "Módulos", from: plural(before.size, "módulo", "módulos"), to: `${plural(units.length, "módulo", "módulos")} (${[added.length ? `+${added.join(", +")}` : "", removed.length ? `−${removed.join(", −")}` : ""].filter(Boolean).join("; ")})` });
      put("Mensalidade", money(last?.monthly), money(version.monthly));
      put("Implantação", money(last?.setup), money(version.setup));
      changes.push({ field: "Vigência da nova versão", from: last ? `desde ${formatDateKey(last.validFrom)}` : "—", to: `a partir de ${formatDateKey(version.validFrom)}` });
    }
    // À venda: a mesma conferência da gravação (versão vigente ou agendada, só com módulos do catálogo em uso).
    if (infoChanged && info.status === "a_venda") {
      const active = versions.filter((v) => !v.cancelledAt).sort((a, b) => a.validFrom.localeCompare(b.validFrom));
      const current = versionAt(versions, p.state.today) ?? active[0] ?? null;
      const missing = current ? current.units.filter((u) => !p.state.units.has(u)) : [];
      if (!current) p.error(sheet, at("status"), "Para colocar à venda, o pacote precisa de uma versão vigente ou agendada.");
      else if (missing.length) p.error(sheet, at("status"), `A versão em vigor inclui módulos fora do catálogo do ERP (${missing.join(", ")}): faça a nova versão valer a partir de hoje.`);
      if (p.issues.filter((i) => i.severity === "error").length > errorsNow) continue;
    }
    const prev = existing?.partnerSale ?? { enabled: false, contractProductId: null, maxDiscountPct: 0 };
    const partnerChanged = prev.enabled !== partnerWanted.enabled || (prev.contractProductId ?? null) !== (partnerWanted.contractProductId ?? null) || prev.maxDiscountPct !== partnerWanted.maxDiscountPct;
    if (partnerChanged && existing) {
      const productName = (id: string | null | undefined) => (id ? (p.state.products.find((x) => x.id === id)?.name ?? id) : null);
      put("Venda pelo portal", partnerText(prev), partnerText(partnerWanted));
      put("Produto do contrato", productName(prev.contractProductId) ?? "—", contract?.name ?? "—");
    }
    const entry: PackageEntry = {
      kind: !existing ? "create" : infoChanged || !sameVersion || partnerChanged ? "update" : "unchanged",
      column: c.column,
      id: existing?.id,
      info,
      infoChanged,
      version: sameVersion ? null : version,
      partner: partnerChanged ? partnerWanted : null,
      where: `coluna ${c.column}`,
      label: c.name,
      changes: existing ? changes : [],
    };
    if (entry.kind !== "unchanged") p.checkPermission(sheet, { row: rowOf("name"), column: c.column }, "admin.produtos.pacotes.editar", "criar e alterar pacotes");
    entry.summary = [COMMERCIAL_SEGMENT_LABELS[info.segment], PACKAGE_STATUS_LABELS[info.status], plural(units.length, "módulo", "módulos"), `${money(version.monthly)}/mês`, version.setup ? `implantação ${money(version.setup)}` : null, c.portal ? "vende pelo portal" : null].filter(Boolean).join(" · ");
    entries.push(entry);
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Plano completo, impressão digital e prévia
// ---------------------------------------------------------------------------

export function buildImportPlan(wb: WorkbookData, state: ImportState, options: PlanOptions): ImportPlan {
  const p = new Planner(state, options);
  const plan: ImportPlan = { fileName: options.fileName, fileHash: options.fileHash, sheetCatalogVersion: null, today: state.today, templates: [], products: [], items: [], modules: [], packages: [], issues: p.issues, notes: [] };
  const structure = checkStructure(wb, p);
  plan.sheetCatalogVersion = structure.catalogVersion;
  if (!structure.ok) return plan;
  if (structure.catalogVersion && structure.catalogVersion !== state.catalogVersion) {
    p.warning("Arquivo", {}, `A planilha foi gerada com o catálogo do ERP ${structure.catalogVersion} e o INTEROS usa o ${state.catalogVersion}: módulos que saíram do catálogo são recusados.`);
  }

  const templateRows = parseImplementation(wb, p.issues);
  const productRows = parseProducts(wb, p.issues);
  const equipmentRows = parseEquipment(wb, p.issues);
  const moduleRows = parseModules(wb, p.issues, state.today);
  const packageColumns = parsePackages(wb, p.issues, state.today);
  if (!templateRows.length && !productRows.length && !equipmentRows.length && !moduleRows.length && !packageColumns.length) {
    p.warning("Arquivo", {}, "Nenhuma linha preenchida: não há nada para importar.");
    return plan;
  }

  const groups = groupTemplates(templateRows, p);
  plan.products = planProducts(productRows, groups, p);
  plan.templates = planTemplates(groups, productRows, p);
  plan.items = planItems(equipmentRows, p);
  plan.modules = planModules(moduleRows, p);
  plan.packages = planPackages(packageColumns, p);

  for (const r of productRows) if (r.notes) plan.notes.push({ sheet: PRODUCTS.sheet, where: rowsText([r.row]), label: [r.code, r.name].filter(Boolean).join(" · "), text: r.notes });
  for (const r of moduleRows) if (r.notes) plan.notes.push({ sheet: MODULES.sheet, where: rowsText([r.row]), label: [r.code, r.name ?? state.units.get(r.code)?.name].filter(Boolean).join(" · "), text: r.notes });
  for (const c of packageColumns) if (c.notes) plan.notes.push({ sheet: PACKAGES.sheet, where: `coluna ${c.column}`, label: c.name, text: c.notes });
  plan.issues.sort(compareIssues);
  return plan;
}

const SHEET_ORDER = ["Arquivo", PRODUCTS.sheet, EQUIPMENT.sheet, IMPLEMENTATION.sheet, MODULES.sheet, PACKAGES.sheet];

/** Erros antes dos avisos; depois, na ordem das abas, das linhas e das colunas. */
function compareIssues(a: ImportIssue, b: ImportIssue): number {
  return (
    (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1) ||
    SHEET_ORDER.indexOf(a.sheet) - SHEET_ORDER.indexOf(b.sheet) ||
    (a.row ?? 0) - (b.row ?? 0) ||
    columnIndex(a.column ?? "A") - columnIndex(b.column ?? "A")
  );
}

/**
 * Impressão digital do que será gravado (arquivo, dia e cada operação com os seus dados). A gravação recalcula o plano
 * e só grava se for igual ao da prévia aprovada: se alguém mudou um produto, ou o dia virou, pede uma prévia nova.
 */
export function planDigest(plan: ImportPlan): string {
  const changed = <T extends { kind: EntryKind }>(list: T[]) => list.filter((e) => e.kind !== "unchanged");
  const payload = {
    file: plan.fileHash,
    today: plan.today,
    templates: changed(plan.templates).map((e) => [e.kind, e.id ?? null, e.input]),
    products: changed(plan.products).map((e) => [e.kind, e.id ?? null, e.fields, e.templateName, e.fiscal]),
    items: changed(plan.items).map((e) => [e.kind, e.id ?? null, e.data, e.links, e.keptLinks]),
    modules: changed(plan.modules).map((e) => [e.kind, e.code, e.ficha, e.price]),
    packages: changed(plan.packages).map((e) => [e.kind, e.id ?? null, e.info, e.infoChanged, e.version, e.partner]),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function planHasErrors(plan: ImportPlan): boolean {
  return plan.issues.some((i) => i.severity === "error");
}

/** Prévia para a tela: o plano sem os dados de gravação. */
export function toPreview(plan: ImportPlan): ImportPreview {
  const section = (key: PreviewSection["key"], title: string, sheet: string, entries: (TemplateEntry | ProductEntry | StockItemEntry | ModuleEntry | PackageEntry)[]): PreviewSection => ({
    key,
    title,
    sheet,
    counts: {
      create: entries.filter((e) => e.kind === "create").length,
      update: entries.filter((e) => e.kind === "update").length,
      unchanged: entries.filter((e) => e.kind === "unchanged").length,
    },
    entries: entries.map((e) => ({ kind: e.kind, where: e.where, label: e.label, changes: e.changes, summary: e.summary, matchedBy: e.matchedBy })),
  });
  const sections = [
    section("products", "Produtos", PRODUCTS.sheet, plan.products),
    section("items", "Equipamentos (itens de estoque)", EQUIPMENT.sheet, plan.items),
    section("templates", "Roteiros de implantação", IMPLEMENTATION.sheet, plan.templates),
    section("modules", "Módulos do ERP", MODULES.sheet, plan.modules),
    section("packages", "Pacotes do ERP", PACKAGES.sheet, plan.packages),
  ];
  return {
    fileName: plan.fileName,
    planHash: planDigest(plan),
    today: plan.today,
    sections,
    issues: plan.issues,
    notes: plan.notes,
    errors: plan.issues.filter((i) => i.severity === "error").length,
    warnings: plan.issues.filter((i) => i.severity === "warning").length,
    changes: sections.reduce((s, x) => s + x.counts.create + x.counts.update, 0),
  };
}

