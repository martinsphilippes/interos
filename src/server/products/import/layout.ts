/**
 * Layout do modelo de planilha de cadastro de produtos (versão 1.0, gerado a partir do catálogo do ERP 2.0.0).
 *
 * O importador lê as células por posição e confere o cabeçalho de cada coluna importada: se alguém mover ou renomear
 * uma coluna, a importação para com a indicação da coluna, em vez de gravar o dado no campo errado. Um modelo novo
 * ganha outra versão (aba `_mapa_importacao`, célula B1) e uma tabela própria aqui.
 */
import { BILLING_TYPES } from "@/server/admin/schemas";

export const TEMPLATE_VERSION = "1.0";
export const MAP_SHEET = "_mapa_importacao";

export const SHEET = {
  products: "Produtos",
  equipment: "Equipamentos",
  implementation: "Implantação",
  modules: "Módulos ERP",
  packages: "Pacotes ERP",
} as const;

export interface ColumnDef {
  col: string;
  header: string;
}

export interface TableLayout<K extends string> {
  sheet: string;
  /** Linha dos cabeçalhos (a 1 é a faixa de grupos e a 3, a ajuda). */
  headerRow: number;
  firstRow: number;
  lastRow: number;
  columns: Record<K, ColumnDef>;
  /** Colunas que, preenchidas, fazem a linha contar (as demais são de controle). */
  usedWhen: readonly K[];
}

const c = (col: string, header: string): ColumnDef => ({ col, header });

export const PRODUCTS = {
  sheet: SHEET.products,
  headerRow: 2,
  firstRow: 6,
  lastRow: 205,
  columns: {
    code: c("A", "Código *"),
    name: c("B", "Nome do produto *"),
    category: c("C", "Categoria *"),
    description: c("D", "Descrição"),
    billing: c("E", "Tipo de cobrança *"),
    setup: c("F", "Setup / adesão (R$) *"),
    monthly: c("G", "Mensalidade (R$) *"),
    hardware: c("H", "Hardware (R$) *"),
    commissionSetup: c("I", "Sobre o setup (%) *"),
    commissionMonthly: c("J", "Sobre a mensalidade (%) *"),
    commissionInstallment: c("K", "Paga na mensalidade nº *"),
    commissionHardware: c("L", "Sobre o hardware (%) *"),
    template: c("M", "Roteiro de implantação"),
    implementationDays: c("N", "Prazo de implantação (dias úteis)"),
    nature: c("O", "Natureza fiscal"),
    serviceCode: c("P", "Código do serviço (NFS-e)"),
    issRate: c("Q", "Alíquota de ISS (%)"),
    ncm: c("R", "NCM (NF-e)"),
    cfop: c("S", "CFOP (NF-e)"),
    invoiceDescription: c("T", "Descrição na nota"),
    certValidity: c("U", "Validade (meses)"),
    certMedia: c("V", "Mídia"),
    certHolder: c("W", "Titular"),
    portal: c("X", "Vender pelo portal?"),
    portalDiscount: c("Y", "Desconto máx. do escritório (%)"),
    active: c("Z", "Ativo?"),
    order: c("AA", "Ordem no catálogo"),
    notes: c("AB", "Observações para o time do INTEROS"),
  },
  usedWhen: [
    "code", "name", "category", "description", "billing", "setup", "monthly", "hardware", "commissionSetup", "commissionMonthly",
    "commissionInstallment", "commissionHardware", "template", "implementationDays", "nature", "serviceCode", "issRate", "ncm", "cfop",
    "invoiceDescription", "certValidity", "certMedia", "certHolder", "portal", "portalDiscount", "active", "order", "notes",
  ],
} as const satisfies TableLayout<string>;

export const EQUIPMENT = {
  sheet: SHEET.equipment,
  headerRow: 2,
  firstRow: 5,
  lastRow: 304,
  columns: {
    product: c("A", "Código do produto *"),
    item: c("C", "Equipamento *"),
    sku: c("D", "SKU / código interno"),
    manufacturer: c("E", "Fabricante"),
    model: c("F", "Modelo"),
    unit: c("G", "Unidade"),
    units: c("H", "Qtde por produto vendido *"),
    serial: c("I", "Controla nº de série? *"),
    origin: c("J", "Origem *"),
    min: c("K", "Estoque mínimo"),
    location: c("L", "Local de armazenagem"),
    notes: c("M", "Observações"),
  },
  usedWhen: ["product", "item", "sku", "manufacturer", "model", "unit", "units", "serial", "origin", "min", "location", "notes"],
} as const satisfies TableLayout<string>;

export const IMPLEMENTATION = {
  sheet: SHEET.implementation,
  headerRow: 2,
  firstRow: 8,
  lastRow: 607,
  columns: {
    template: c("A", "Roteiro de implantação *"),
    phase: c("B", "Fase *"),
    kind: c("C", "Tipo *"),
    description: c("D", "Descrição *"),
    details: c("E", "Como fazer (só tarefa)"),
    due: c("F", "Prazo (dias úteis na fase)"),
    required: c("G", "Obrigatório? *"),
    role: c("H", "Papel que executa (só tarefa)"),
  },
  usedWhen: ["template", "phase", "kind", "description", "details", "due", "required", "role"],
} as const satisfies TableLayout<string>;

/**
 * Uma linha por unidade comercial do catálogo do ERP em uso quando o modelo foi gerado (67 no catálogo 2.0.0): a última
 * linha lida comporta catálogos maiores.
 */
export const MODULES = {
  sheet: SHEET.modules,
  headerRow: 2,
  firstRow: 7,
  lastRow: 306,
  columns: {
    code: c("A", "Código"),
    erpName: c("C", "Módulo (nome no ERP)"),
    name: c("G", "Nome comercial"),
    summary: c("H", "Texto para proposta"),
    status: c("I", "Situação comercial"),
    segments: c("J", "Oferecer para"),
    requires: c("K", "Só vende junto com"),
    rules: c("L", "Regras internas"),
    model: c("M", "Modelo de preço"),
    monthly: c("N", "Mensalidade (R$)"),
    included: c("O", "Unidades incluídas na base"),
    unitPrice: c("P", "Valor por unidade adicional (R$)"),
    unitLabel: c("Q", "O que é contado"),
    tier1: c("R", "Faixa 1: até (qtde)"),
    tier1Monthly: c("S", "Faixa 1: R$/mês"),
    tier2: c("T", "Faixa 2: até (qtde)"),
    tier2Monthly: c("U", "Faixa 2: R$/mês"),
    tier3: c("V", "Faixa 3: até (qtde)"),
    tier3Monthly: c("W", "Faixa 3: R$/mês"),
    above: c("X", "Acima da última faixa: R$/mês"),
    setup: c("Y", "Implantação (R$)"),
    validFrom: c("Z", "Preço vale a partir de"),
    notes: c("AA", "Observações para o time do INTEROS"),
  },
  /** A linha do módulo vem preenchida com o catálogo (A a F): conta como usada quando algo de G a Z foi preenchido. */
  usedWhen: ["name", "summary", "status", "segments", "requires", "rules", "model", "monthly", "included", "unitPrice", "unitLabel", "tier1", "tier1Monthly", "tier2", "tier2Monthly", "tier3", "tier3Monthly", "above", "setup", "validFrom"],
} as const satisfies TableLayout<string>;

/** Aba Pacotes ERP: um pacote por coluna (F a O), atributos por linha e a matriz de módulos marcados com X. */
export const PACKAGES = {
  sheet: SHEET.packages,
  columns: ["F", "G", "H", "I", "J", "K", "L", "M", "N", "O"],
  /** Rótulo de cada linha fica na coluna A (mesclada até a E). */
  labelCol: "A",
  rows: {
    use: { row: 3, label: "Usar este pacote?" },
    name: { row: 4, label: "Nome do pacote *" },
    segment: { row: 5, label: "Segmento *" },
    description: { row: 6, label: "Descrição" },
    status: { row: 7, label: "Situação *" },
    basedOn: { row: 8, label: "Pacote de partida do ERP" },
    monthly: { row: 9, label: "Mensalidade do pacote (R$) *" },
    setup: { row: 10, label: "Implantação (R$)" },
    validFrom: { row: 11, label: "Preço vale a partir de" },
    portal: { row: 12, label: "Vender pelo Portal do Contador?" },
    contract: { row: 13, label: "Produto do contrato (código)" },
    discount: { row: 14, label: "Desconto máx. do escritório (%)" },
    notes: { row: 15, label: "Observações para o time do INTEROS" },
  },
  matrixHeaderRow: 22,
  matrixHeader: "Código",
  matrixFirstRow: 23,
  /** A matriz tem uma linha por área e por unidade do catálogo em uso: a última linha lida comporta catálogos maiores. */
  matrixLastRow: 422,
} as const;

export type PackageRowKey = keyof typeof PACKAGES.rows;

// ---------------------------------------------------------------------------
// Listas de valores da planilha que não existem como rótulo no domínio
// ---------------------------------------------------------------------------

export const BILLING_LABELS: Record<(typeof BILLING_TYPES)[number], string> = {
  recorrente: "Recorrente",
  unico: "Único",
  ambos: "Setup + recorrente",
};

export const ITEM_KIND_LABELS = { task: "Tarefa", checklist: "Item de checklist" } as const;
export type ItemKind = keyof typeof ITEM_KIND_LABELS;

/** Pacote de partida "Nenhum" (os demais são os nomes de ERP_PACKAGES). */
export const NO_STARTER = "Nenhum";

/** Índice (0 = A) da coluna pela letra. */
export function columnIndex(col: string): number {
  let n = 0;
  for (const ch of col.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
