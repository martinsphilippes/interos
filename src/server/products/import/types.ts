/**
 * Tipos da importação da planilha de cadastro de produtos: o conteúdo lido do arquivo (WorkbookData), o plano do que
 * será gravado (ImportPlan, só no servidor) e a prévia que vai para a tela (ImportPreview, sem os dados de gravação).
 * Sem dependências de servidor: a tela importa estes tipos.
 */
import type { z } from "zod";
import type { productFieldsSchema } from "@/server/admin/schemas";
import type { ProductFiscalProfileInput } from "@/server/finance/schemas";
import type { TemplateInput } from "@/server/implementation/schemas";
import type { StockOrigin } from "@/domain/stock";
import type { CommercialSegment, CommercialStatus, PackageStatus, PriceModel, PriceTier } from "@/domain/products/commercial";

// ---------------------------------------------------------------------------
// Arquivo
// ---------------------------------------------------------------------------

/** Valor de uma célula já resolvido (fórmula = resultado guardado no arquivo). */
export type CellValue = string | number | boolean | Date | null;

export interface SheetData {
  /** rows[0] = linha 1; rows[r][0] = coluna A. Só até a última linha e coluna que o modelo usa. */
  rows: CellValue[][];
}

export interface WorkbookData {
  sheets: Record<string, SheetData>;
  /** Datas no sistema de 1904 (Excel antigo de Mac): muda o número de série das datas. */
  date1904: boolean;
}

// ---------------------------------------------------------------------------
// Problemas e alterações
// ---------------------------------------------------------------------------

export type IssueSeverity = "error" | "warning";

export interface ImportIssue {
  severity: IssueSeverity;
  /** Aba da planilha ("Arquivo" para problemas do arquivo inteiro). */
  sheet: string;
  row?: number;
  /** Letra da coluna (na aba Pacotes ERP, a coluna é o pacote). */
  column?: string;
  /** Nome do campo, como no cabeçalho da planilha. */
  field?: string;
  message: string;
}

/** O que acontece com o registro: criado, alterado ou igual ao que já está no sistema. */
export type EntryKind = "create" | "update" | "unchanged";

export interface FieldChange {
  field: string;
  from: string;
  to: string;
}

interface EntryBase {
  kind: EntryKind;
  /** Onde está na planilha: "linha 7", "linhas 8 a 15", "coluna G". */
  where: string;
  label: string;
  /** De → para de cada campo alterado (só em "update"). */
  changes: FieldChange[];
  /** Resumo curto do que será gravado (ex.: "3 fases · 12 tarefas · 4 itens de checklist"). */
  summary?: string;
  /** Como o registro existente foi encontrado, quando não foi pela chave principal (ex.: "pelo nome"). */
  matchedBy?: string;
}

// ---------------------------------------------------------------------------
// Plano (servidor)
// ---------------------------------------------------------------------------

export type ProductFieldsInput = z.input<typeof productFieldsSchema>;

/** Roteiro de implantação: criado ou regravado inteiro (fases, tarefas e checklist da aba Implantação). */
export interface TemplateEntry extends EntryBase {
  key: string;
  id?: string;
  input: Omit<TemplateInput, "id">;
}

export interface ProductEntry extends EntryBase {
  row: number;
  code: string;
  id?: string;
  /** Campos do produto, menos o roteiro, que é resolvido pelo nome na gravação (pode nascer na mesma importação). */
  fields: Omit<ProductFieldsInput, "implementationTemplateId">;
  /** Algum campo do produto muda (false = só o perfil fiscal muda, ou nada). */
  fieldsChanged: boolean;
  templateName: string | null;
  /** Perfil fiscal a gravar (null = não mexe no perfil fiscal). */
  fiscal: ProductFiscalProfileInput | null;
}

export interface ItemLink {
  productCode: string;
  /** Id do produto quando ele já existe (o novo é resolvido pelo código na gravação). */
  productId?: string;
  units: number;
}

export interface StockItemEntry extends EntryBase {
  rows: number[];
  id?: string;
  data: {
    name: string;
    sku?: string;
    manufacturer?: string;
    model?: string;
    unit?: string;
    serialControlled: boolean;
    origin: StockOrigin;
    minQuantity: number;
    location?: string;
    notes?: string;
    active: boolean;
  };
  /** Vínculos da planilha (produto pelo código). */
  links: ItemLink[];
  /** Vínculos que o item já tem com produtos que não estão na planilha: continuam. */
  keptLinks: { productId: string; units: number }[];
}

export interface ModuleFicha {
  code: string;
  name: string;
  summary: string | null;
  status: CommercialStatus;
  segments: CommercialSegment[];
  requiresCommercial: string[];
  notes: string | null;
}

export interface ModulePrice {
  code: string;
  model: PriceModel;
  monthly: number;
  unitPrice: number;
  includedQuantity: number;
  unitLabel: string | null;
  tiers: PriceTier[];
  setup: number;
  validFrom: string;
  reason: string;
}

export interface ModuleEntry extends EntryBase {
  row: number;
  code: string;
  /** Ficha comercial a gravar (null = igual à atual). */
  ficha: ModuleFicha | null;
  /** Versão de preço nova (null = sem preço na planilha ou igual à última versão). */
  price: ModulePrice | null;
}

export interface PackageVersionData {
  units: string[];
  monthly: number;
  setup: number;
  validFrom: string;
  reason: string;
}

export interface PackagePartnerData {
  enabled: boolean;
  /** Código do produto do contrato (resolvido para o id na gravação). */
  contractCode: string | null;
  contractProductId?: string;
  maxDiscountPct: number;
}

export interface PackageEntry extends EntryBase {
  column: string;
  id?: string;
  info: { name: string; segment: CommercialSegment; description: string | null; status: PackageStatus; basedOn: string | null };
  /** Ficha do pacote (nome, segmento, descrição, situação) a regravar (existente) ou a ajustar depois de criar. */
  infoChanged: boolean;
  /** Versão nova (pacote novo: a versão 1). Null = igual à última versão. */
  version: PackageVersionData | null;
  /** Venda pelo Portal do Contador a gravar (null = igual à atual). */
  partner: PackagePartnerData | null;
}

export interface TeamNote {
  sheet: string;
  where: string;
  label: string;
  text: string;
}

export interface ImportPlan {
  fileName: string;
  fileHash: string;
  /** Versão do catálogo do ERP com que a planilha foi gerada (aba _mapa_importacao). */
  sheetCatalogVersion: string | null;
  today: string;
  templates: TemplateEntry[];
  products: ProductEntry[];
  items: StockItemEntry[];
  modules: ModuleEntry[];
  packages: PackageEntry[];
  issues: ImportIssue[];
  notes: TeamNote[];
}

// ---------------------------------------------------------------------------
// Prévia (tela)
// ---------------------------------------------------------------------------

export type SectionKey = "templates" | "products" | "items" | "modules" | "packages";

export interface PreviewEntry {
  kind: EntryKind;
  where: string;
  label: string;
  changes: FieldChange[];
  summary?: string;
  matchedBy?: string;
}

export interface PreviewSection {
  key: SectionKey;
  title: string;
  sheet: string;
  counts: Record<EntryKind, number>;
  entries: PreviewEntry[];
}

export interface ImportPreview {
  fileName: string;
  /** Impressão digital do que será gravado: a gravação recusa se o plano mudou desde a prévia. */
  planHash: string;
  today: string;
  sections: PreviewSection[];
  issues: ImportIssue[];
  notes: TeamNote[];
  errors: number;
  warnings: number;
  /** Total de registros que serão criados ou alterados. */
  changes: number;
}

/** Resultado da gravação. */
export interface ImportReport {
  fileName: string;
  created: number;
  updated: number;
  unchanged: number;
  /** Falhas na gravação (o que foi gravado antes continua; importar de novo completa o resto). */
  failures: { section: string; label: string; error: string }[];
  /** Avisos devolvidos pelos serviços (ex.: módulo do pacote que exige outro). */
  warnings: string[];
}
