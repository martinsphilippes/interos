/**
 * As cinco abas de dados do modelo de cadastro de produtos: colunas (cabeçalho, ajuda, validação e o campo do INTEROS
 * que cada uma alimenta) e as regras da coluna Conferência, as mesmas do importador (Corrigir = erro que impede a
 * importação; Atenção = aviso). Os cabeçalhos e as letras das colunas importadas vêm de layout.ts: template.ts confere
 * que a planilha gerada bate com o que o importador lê.
 */
import type ExcelJS from "exceljs";
import { ROLE_LABELS } from "@/domain/constants";
import { COMMERCIAL_SEGMENT_LABELS } from "@/domain/products/commercial";
import { EQUIPMENT, IMPLEMENTATION, MODULES, PACKAGES, PRODUCTS, SHEET, type PackageRowKey } from "./layout";
import {
  BORDER,
  COLOR,
  FMT,
  FONT,
  LEVEL_FILL,
  UNLOCKED,
  V,
  V_FUTURE_DATE,
  V_MONEY,
  V_MONEY_ERP,
  V_PCT,
  WARN_STYLE,
  addRule,
  addStatusRules,
  addValidation,
  argb,
  buildTable,
  columnRange,
  concatChecks,
  font,
  quoted,
  solid,
  statusFormula,
  type Check,
  type Column,
  type FillValue,
  type Level,
  type TableInfo,
  type Validation,
} from "./template-kit";

/** Unidade comercial do catálogo do ERP como aparece no modelo (aba Módulos ERP e matriz da aba Pacotes ERP). */
export interface CatalogUnitRow {
  code: string;
  /** Área (módulo) do ERP. */
  area: string;
  name: string;
  sellable: boolean;
  /** "Sim" ou "Não (motivo)". */
  sellableText: string;
  /** Tipos de empresa em que a unidade existe (rótulos dos segmentos; todos quando o ERP não restringe). */
  kinds: string[];
  /** Exigidas diretamente (já resolvidas para unidades). */
  requires: string[];
  /** Grupos "basta um". */
  requiresAny: string[][];
}

const ALL_KINDS = Object.values(COMMERCIAL_SEGMENT_LABELS);

const head = <L extends { columns: Record<string, { header: string }> }>(layout: L, key: keyof L["columns"]): string => layout.columns[key as string].header;

// ---------------------------------------------------------------------------
// Produtos
// ---------------------------------------------------------------------------

export type ProductKey = keyof typeof PRODUCTS.columns;
const P = PRODUCTS;
const P_CODES_LOCAL = columnRange(P.columns.code.col, P.firstRow, P.lastRow);
const P_CODES = `Produtos!${P_CODES_LOCAL}`;
const IMPL_TEMPLATES = `${quoted(SHEET.implementation)}!${columnRange("A", IMPLEMENTATION.firstRow, IMPLEMENTATION.lastRow)}`;

const productColumns: Column<ProductKey | "conf">[] = [
  { key: "code", header: head(P, "code"), group: "IDENTIFICAÇÃO", width: 14, level: "req", fmt: FMT.text, field: "products.code",
    help: "Curto, único e sem espaços (ex.: ERP-WEB, TEF, CERT-A1-PJ). É a chave que liga as outras abas a este produto e que a importação usa para encontrá-lo.",
    dv: V.custom((f) => `AND(LEN(A${f})<=30,ISERROR(FIND(" ",A${f})),COUNTIF(${P_CODES_LOCAL},A${f})=1)`, "Use até 30 caracteres, sem espaços, e não repita um código já usado nesta aba.") },
  { key: "name", header: head(P, "name"), group: "IDENTIFICAÇÃO", width: 30, level: "req", field: "products.name", help: "Como aparece na proposta, no contrato e na nota (2 a 120 caracteres).", dv: V.len(120, 2) },
  { key: "category", header: head(P, "category"), group: "IDENTIFICAÇÃO", width: 18, level: "req", field: "products.category", help: "Escolha na lista.", dv: V.list("lst_categorias") },
  { key: "description", header: head(P, "description"), group: "IDENTIFICAÇÃO", width: 40, level: "opt", wrap: true, field: "products.description", help: "O que o produto entrega ao cliente (até 500 caracteres).", dv: V.len(500) },
  { key: "billing", header: head(P, "billing"), group: "IDENTIFICAÇÃO", width: 18, level: "req", field: "products.billingType", help: "Recorrente (mensalidade), Único (cobrança única) ou Setup + recorrente (adesão + mensalidade).", dv: V.list("lst_cobranca") },
  { key: "setup", header: head(P, "setup"), group: "PREÇO DE TABELA (R$)", width: 13, level: "req", fmt: FMT.money, field: "products.setupPrice", help: "Cobrança única na adesão. Use 0 se não houver. No certificado digital, o preço vai aqui.", dv: V_MONEY },
  { key: "monthly", header: head(P, "monthly"), group: "PREÇO DE TABELA (R$)", width: 13, level: "req", fmt: FMT.money, field: "products.monthlyPrice", help: "Valor por mês. Use 0 se não houver.", dv: V_MONEY },
  { key: "hardware", header: head(P, "hardware"), group: "PREÇO DE TABELA (R$)", width: 13, level: "req", fmt: FMT.money, field: "products.hardwarePrice", help: "Equipamento vendido junto (sai em NF-e). Use 0 se não houver.", dv: V_MONEY },
  { key: "commissionSetup", header: head(P, "commissionSetup"), group: "COMISSÃO PADRÃO DO VENDEDOR", width: 13, level: "req", fmt: FMT.pct, field: "products.commission.setupPct (planilha 25% = sistema 25)", help: "Percentual sobre o setup, pago quando o cliente paga. Plano de comissionamento 2026: 25%.", dv: V_PCT },
  { key: "commissionMonthly", header: head(P, "commissionMonthly"), group: "COMISSÃO PADRÃO DO VENDEDOR", width: 15, level: "req", fmt: FMT.pct, field: "products.commission.recurringPct (planilha 100% = sistema 100)", help: "% de UMA mensalidade, pago uma vez, quando o cliente paga a mensalidade nº (coluna ao lado). 100% = 1 mensalidade.", dv: V_PCT },
  { key: "commissionInstallment", header: head(P, "commissionInstallment"), group: "COMISSÃO PADRÃO DO VENDEDOR", width: 13, level: "req", fmt: FMT.int, field: "products.commission.recurringReleaseInstallment", help: "Mensalidade (1 a 36) cujo pagamento libera a comissão sobre a mensalidade. Plano 2026: 3.", dv: V.whole(1, 36, "Informe um número inteiro de 1 a 36.") },
  { key: "commissionHardware", header: head(P, "commissionHardware"), group: "COMISSÃO PADRÃO DO VENDEDOR", width: 13, level: "req", fmt: FMT.pct, field: "products.commission.hardwarePct (planilha 2,5% = sistema 2.5)", help: "% sobre o hardware. Plano 2026: 2,5%. Regras por vendedor ou contrato ficam no Financeiro.", dv: V_PCT },
  { key: "template", header: head(P, "template"), group: "IMPLANTAÇÃO", width: 26, level: "opt", field: "products.implementationTemplateId (pelo nome do roteiro)", help: "Nome do roteiro na aba Implantação, igual letra por letra. Vazio = o projeto nasce sem fases automáticas.", dv: V.len(120) },
  { key: "implementationDays", header: head(P, "implementationDays"), group: "IMPLANTAÇÃO", width: 14, level: "opt", fmt: FMT.int, field: "products.implementationDays", help: "Prazo padrão do projeto (0 a 365 dias úteis). Ex.: ERP 10, TEF 3.", dv: V.whole(0, 365, "Informe um número inteiro de 0 a 365.") },
  { key: "nature", header: head(P, "nature"), group: "NOTA FISCAL (confirme com a contabilidade)", width: 20, level: "opt", field: "products.fiscal.nature", help: "O que o produto entrega. Setup e mensalidade saem em NFS-e; hardware sai em NF-e.", dv: V.list("lst_natureza") },
  { key: "serviceCode", header: head(P, "serviceCode"), group: "NOTA FISCAL (confirme com a contabilidade)", width: 14, level: "opt", fmt: FMT.text, field: "products.fiscal.serviceCode", help: "Item da lista da LC 116 (ex.: 1.05 = licença de uso de software). Vazio = código padrão da empresa.", dv: V.len(20) },
  { key: "issRate", header: head(P, "issRate"), group: "NOTA FISCAL (confirme com a contabilidade)", width: 11, level: "opt", fmt: FMT.pct2, field: "products.fiscal.issRate (planilha 2% = sistema 2)", help: "Só se for diferente da alíquota padrão da empresa.", dv: V_PCT },
  { key: "ncm", header: head(P, "ncm"), group: "NOTA FISCAL (confirme com a contabilidade)", width: 12, level: "cond", fmt: FMT.text, field: "products.fiscal.ncm", help: "Se houver hardware: 8 dígitos (pode usar pontos, ex.: 0000.00.00). Vazio = NCM padrão da empresa.",
    dv: V.custom((f) => `LEN(SUBSTITUTE(${P.columns.ncm.col}${f},".",""))=8`, "O NCM tem 8 dígitos (pontos são aceitos).") },
  { key: "cfop", header: head(P, "cfop"), group: "NOTA FISCAL (confirme com a contabilidade)", width: 12, level: "cond", fmt: FMT.text, field: "products.fiscal.cfop", help: "Se houver hardware: 4 dígitos (ex.: 5102). Vazio = CFOP padrão da empresa.",
    dv: V.custom((f) => `LEN(SUBSTITUTE(${P.columns.cfop.col}${f},".",""))=4`, "O CFOP tem 4 dígitos.") },
  { key: "invoiceDescription", header: head(P, "invoiceDescription"), group: "NOTA FISCAL (confirme com a contabilidade)", width: 28, level: "opt", field: "products.fiscal.invoiceDescription", help: "Texto do item na nota fiscal (até 200 caracteres). Vazio = nome do produto.", dv: V.len(200) },
  { key: "certValidity", header: head(P, "certValidity"), group: "CERTIFICADO DIGITAL", width: 10, level: "cond", fmt: FMT.int, field: "products.certificate.validityMonths", help: "Só na categoria Certificado digital: validade a partir da emissão (1 a 60 meses).", dv: V.whole(1, 60, "Informe um número inteiro de 1 a 60.") },
  { key: "certMedia", header: head(P, "certMedia"), group: "CERTIFICADO DIGITAL", width: 14, level: "cond", field: "products.certificate.media", help: "Só na categoria Certificado digital.", dv: V.list("lst_midia") },
  { key: "certHolder", header: head(P, "certHolder"), group: "CERTIFICADO DIGITAL", width: 16, level: "cond", field: "products.certificate.holder", help: "Só na categoria Certificado digital: e-CPF, e-CNPJ ou qualquer um dos dois.", dv: V.list("lst_titular") },
  { key: "portal", header: head(P, "portal"), group: "PORTAL DO CONTADOR", width: 11, level: "opt", field: "products.partnerSale.enabled", help: "Sim = o escritório parceiro pode vender este produto aos clientes dele. Vazio = Não.", dv: V.list("lst_simnao") },
  { key: "portalDiscount", header: head(P, "portalDiscount"), group: "PORTAL DO CONTADOR", width: 14, level: "opt", fmt: FMT.pct, field: "products.partnerSale.maxDiscountPct (planilha 10% = sistema 10)", help: "Desconto máximo que o escritório pode dar. Vale também na venda interna de certificado. Vazio = 0%.", dv: V_PCT },
  { key: "active", header: head(P, "active"), group: "CATÁLOGO", width: 10, level: "opt", field: "products.active", help: "Não = não aparece em propostas novas (quem já tem continua). Vazio = Sim.", dv: V.list("lst_simnao") },
  { key: "order", header: head(P, "order"), group: "CATÁLOGO", width: 10, level: "opt", fmt: FMT.int, field: "products.order", help: "Posição na lista de produtos (1 a 999). Vazio = no fim.", dv: V.whole(1, 999, "Informe um número inteiro de 1 a 999.") },
  { key: "notes", header: head(P, "notes"), group: "CATÁLOGO", width: 34, level: "opt", wrap: true, field: "(não importado)", help: "Dúvidas, exceções e o que não coube nas colunas. Não vai para o sistema.", dv: V.len(1000) },
  { key: "conf", header: "Conferência (automática)", group: "CONFERÊNCIA", width: 46, level: "auto", field: "(controle da planilha)", help: "OK, Atenção (aviso, não impede) ou Corrigir (impede a importação). Devolva sem nenhum Corrigir." },
];

function productChecks(c: (key: ProductKey) => string): { errors: Check[]; warnings: Check[] } {
  const codes = P_CODES_LOCAL;
  return {
    errors: [
      [`TRIM(${c("code")})=""`, "código"],
      [`AND(TRIM(${c("code")})<>"",COUNTIF(${codes},${c("code")})>1)`, "código repetido"],
      [`ISNUMBER(FIND(" ",TRIM(${c("code")})))`, "código com espaço"],
      [`TRIM(${c("name")})=""`, "nome"],
      [`${c("category")}=""`, "categoria"],
      [`${c("billing")}=""`, "tipo de cobrança"],
      [`NOT(ISNUMBER(${c("setup")}))`, "setup: informe um número (0 se não houver)"],
      [`NOT(ISNUMBER(${c("monthly")}))`, "mensalidade: informe um número (0 se não houver)"],
      [`NOT(ISNUMBER(${c("hardware")}))`, "hardware: informe um número (0 se não houver)"],
      [`OR(N(${c("setup")})<0,N(${c("monthly")})<0,N(${c("hardware")})<0)`, "valor negativo"],
      [`OR(N(${c("commissionSetup")})>1,N(${c("commissionMonthly")})>1,N(${c("commissionHardware")})>1,N(${c("issRate")})>1,N(${c("portalDiscount")})>1)`, "percentual acima de 100% (digite 25 ou 25%)"],
      [`AND(ISNUMBER(${c("commissionInstallment")}),OR(${c("commissionInstallment")}<1,${c("commissionInstallment")}>36,${c("commissionInstallment")}<>INT(${c("commissionInstallment")})))`, "mensalidade nº deve ser um inteiro de 1 a 36"],
      [`NOT(ISNUMBER(${c("commissionSetup")}))`, "comissão sobre o setup"],
      [`NOT(ISNUMBER(${c("commissionMonthly")}))`, "comissão sobre a mensalidade"],
      [`NOT(ISNUMBER(${c("commissionInstallment")}))`, "mensalidade que libera a comissão"],
      [`NOT(ISNUMBER(${c("commissionHardware")}))`, "comissão sobre o hardware"],
      [`AND(TRIM(${c("template")})<>"",SUMPRODUCT(--(${IMPL_TEMPLATES}=${c("template")}))=0)`, "roteiro não está na aba Implantação"],
      [`AND(${c("category")}="Certificado digital",NOT(ISNUMBER(${c("certValidity")})))`, "validade do certificado"],
      [`AND(${c("category")}="Certificado digital",${c("certMedia")}="")`, "mídia do certificado"],
      [`AND(${c("category")}="Certificado digital",${c("certHolder")}="")`, "titular do certificado"],
    ],
    warnings: [
      [`AND(${c("billing")}="Único",N(${c("monthly")})>0)`, "cobrança Único com mensalidade"],
      [`AND(OR(${c("billing")}="Recorrente",${c("billing")}="Setup + recorrente"),ISNUMBER(${c("monthly")}),N(${c("monthly")})=0)`, "cobrança recorrente com mensalidade zero"],
      [`AND(${c("billing")}="Setup + recorrente",ISNUMBER(${c("setup")}),N(${c("setup")})=0)`, "Setup + recorrente com setup zero"],
      [`${c("nature")}=""`, "natureza fiscal não informada"],
      [`AND(N(${c("hardware")})>0,OR(TRIM(${c("ncm")})="",TRIM(${c("cfop")})=""))`, "hardware sem NCM/CFOP (vale o padrão da empresa)"],
      [`AND(${c("category")}<>"Certificado digital",COUNTA(${c("certValidity")}:${c("certHolder")})>0)`, "dados de certificado só valem na categoria Certificado digital"],
      [`AND(N(${c("commissionMonthly")})>0,ISNUMBER(${c("monthly")}),N(${c("monthly")})=0)`, "comissão sobre mensalidade sem mensalidade"],
    ],
  };
}

const productExamples: Partial<Record<ProductKey, FillValue>>[] = [
  { code: "EX-TEF", name: "TEF (exemplo)", category: "TEF", description: "Transferência eletrônica de fundos integrada ao PDV.", billing: "Setup + recorrente", setup: 400, monthly: 89, hardware: 0,
    commissionSetup: 0.25, commissionMonthly: 1, commissionInstallment: 3, commissionHardware: 0.025, template: "Implantação TEF (exemplo)", implementationDays: 3, nature: "Software", serviceCode: "1.05",
    invoiceDescription: "Licença de uso do TEF", portal: "Não", portalDiscount: 0, active: "Sim" },
  { code: "EX-CERT-A1", name: "Certificado Digital A1 e-CNPJ (exemplo)", category: "Certificado digital", description: "Certificado A1 para empresas, emitido em arquivo, válido por 12 meses.", billing: "Único",
    setup: 220, monthly: 0, hardware: 0, commissionSetup: 0.25, commissionMonthly: 0, commissionInstallment: 3, commissionHardware: 0, nature: "Serviço", certValidity: 12, certMedia: "Arquivo (A1)",
    certHolder: "e-CNPJ (empresa)", portal: "Sim", portalDiscount: 0.1, active: "Sim" },
];

export function productsSheet(ws: ExcelJS.Worksheet): TableInfo<ProductKey | "conf"> {
  return buildTable<ProductKey | "conf">(ws, {
    columns: productColumns,
    examples: productExamples,
    rows: P.lastRow - P.firstRow + 1,
    checks: (c) => productChecks(c as (key: ProductKey) => string),
    emptyWhen: [["code", "notes"]],
    tabColor: COLOR.navy,
  });
}

// ---------------------------------------------------------------------------
// Equipamentos
// ---------------------------------------------------------------------------

export type EquipmentKey = keyof typeof EQUIPMENT.columns;
const E = EQUIPMENT;

const equipmentColumns: Column<EquipmentKey | "productName" | "conf">[] = [
  { key: "product", header: head(E, "product"), group: "PRODUTO", width: 16, level: "req", fmt: FMT.text, field: "stock_items.products[].productId (pelo código)",
    help: "Código do produto (aba Produtos) que leva o equipamento. Usado em vários produtos = uma linha por produto.",
    dv: V.list("lst_codigos_produtos", "Este código não está na aba Produtos. Cadastre o produto lá primeiro.", true) },
  { key: "productName", header: "Nome do produto (automático)", group: "PRODUTO", width: 26, level: "auto", field: "(conferência)", help: "Preenchido sozinho a partir do código.",
    formula: (r) => `IF(TRIM(A${r})="","",IFERROR(INDEX(Produtos!${columnRange(P.columns.name.col, P.firstRow, P.lastRow)},MATCH(A${r},${P_CODES},0)),"(código não está na aba Produtos)"))` },
  { key: "item", header: head(E, "item"), group: "EQUIPAMENTO", width: 26, level: "req", field: "stock_items.name", help: "Nome do item de estoque (ex.: PIN pad, Câmera IP 2MP). 2 a 120 caracteres.", dv: V.len(120, 2) },
  { key: "sku", header: head(E, "sku"), group: "EQUIPAMENTO", width: 14, level: "opt", fmt: FMT.text, field: "stock_items.sku", help: "Código interno do item (até 60). O mesmo SKU em várias linhas = o mesmo equipamento.", dv: V.len(60) },
  { key: "manufacturer", header: head(E, "manufacturer"), group: "EQUIPAMENTO", width: 14, level: "opt", field: "stock_items.manufacturer", help: "Até 80 caracteres.", dv: V.len(80) },
  { key: "model", header: head(E, "model"), group: "EQUIPAMENTO", width: 14, level: "opt", field: "stock_items.model", help: "Até 80 caracteres.", dv: V.len(80) },
  { key: "unit", header: head(E, "unit"), group: "EQUIPAMENTO", width: 9, level: "opt", field: "stock_items.unit", help: "Unidade de medida (até 10 caracteres). Vazio = un.", dv: V.len(10) },
  { key: "units", header: head(E, "units"), group: "USO NO PRODUTO", width: 17, level: "req", fmt: FMT.int, field: "stock_items.products[].units", help: "Quantas unidades saem para cada produto vendido (1 a 1000). Kit com 4 câmeras + 1 DVR = duas linhas.", dv: V.whole(1, 1000, "Informe um número inteiro de 1 a 1000.") },
  { key: "serial", header: head(E, "serial"), group: "CONTROLE DE ESTOQUE", width: 12, level: "req", field: "stock_items.serialControlled", help: "Sim = cada unidade tem número de série registrado na entrada, na saída e na devolução.", dv: V.list("lst_simnao") },
  { key: "origin", header: head(E, "origin"), group: "CONTROLE DE ESTOQUE", width: 26, level: "req", field: "stock_items.origin", help: "Estoque próprio: reserva o que há e aponta a falta. Estoque e, se faltar, compra. Sob demanda: compra para cada venda.", dv: V.list("lst_origem") },
  { key: "min", header: head(E, "min"), group: "CONTROLE DE ESTOQUE", width: 12, level: "opt", fmt: FMT.int, field: "stock_items.minQuantity", help: "Abaixo disso (disponível) o responsável pelo estoque é avisado. Vazio ou 0 = sem mínimo.", dv: V.whole(0, 1_000_000, "Informe um número inteiro (0 ou mais).") },
  { key: "location", header: head(E, "location"), group: "CONTROLE DE ESTOQUE", width: 16, level: "opt", field: "stock_items.location", help: "Até 80 caracteres.", dv: V.len(80) },
  { key: "notes", header: head(E, "notes"), group: "CONTROLE DE ESTOQUE", width: 30, level: "opt", wrap: true, field: "stock_items.notes", help: "Vão para o cadastro do item (até 500 caracteres).", dv: V.len(500) },
  { key: "conf", header: "Conferência (automática)", group: "CONFERÊNCIA", width: 44, level: "auto", field: "(controle da planilha)", help: "OK, Atenção (aviso) ou Corrigir (impede a importação)." },
];

function equipmentChecks(c: (key: EquipmentKey) => string): { errors: Check[]; warnings: Check[] } {
  const range = (key: EquipmentKey) => columnRange(E.columns[key].col, E.firstRow, E.lastRow);
  return {
    errors: [
      [`TRIM(${c("product")})=""`, "código do produto"],
      [`AND(TRIM(${c("product")})<>"",COUNTIF(${P_CODES},${c("product")})=0)`, "produto não está na aba Produtos"],
      [`TRIM(${c("item")})=""`, "equipamento"],
      [`NOT(ISNUMBER(${c("units")}))`, "quantidade por produto"],
      [`${c("serial")}=""`, "controla nº de série?"],
      [`${c("origin")}=""`, "origem"],
      [`AND(TRIM(${c("product")})<>"",TRIM(${c("item")})<>"",SUMPRODUCT((${range("product")}=${c("product")})*(${range("item")}=${c("item")}))>1)`, "linha repetida (mesmo produto e equipamento)"],
    ],
    warnings: [
      [`AND(TRIM(${c("sku")})<>"",SUMPRODUCT((${range("sku")}=${c("sku")})*(${range("item")}<>${c("item")}))>0)`, "mesmo SKU com outro nome de equipamento"],
      [`AND(TRIM(${c("sku")})<>"",SUMPRODUCT((${range("sku")}=${c("sku")})*(${range("serial")}<>${c("serial")}))>0)`, "mesmo SKU com controle de série diferente"],
      [`AND(TRIM(${c("sku")})<>"",SUMPRODUCT((${range("sku")}=${c("sku")})*(${range("origin")}<>${c("origin")}))>0)`, "mesmo SKU com origem diferente"],
    ],
  };
}

export function equipmentSheet(ws: ExcelJS.Worksheet): TableInfo<EquipmentKey | "productName" | "conf"> {
  return buildTable<EquipmentKey | "productName" | "conf">(ws, {
    columns: equipmentColumns,
    examples: [{ product: "EX-TEF", productName: "TEF (exemplo)", item: "PIN pad (exemplo)", sku: "PINPAD-01", manufacturer: "Gertec", model: "PPC930", unit: "un", units: 1, serial: "Sim", origin: "Estoque e, se faltar, compra", min: 2, location: "Depósito da matriz", notes: "Vai em comodato com o TEF." }],
    rows: E.lastRow - E.firstRow + 1,
    checks: (c) => equipmentChecks(c as (key: EquipmentKey) => string),
    emptyWhen: [["product", null], ["item", "notes"]],
    tabColor: COLOR.teal,
  });
}

// ---------------------------------------------------------------------------
// Implantação
// ---------------------------------------------------------------------------

export type ImplementationKey = keyof typeof IMPLEMENTATION.columns;
const I = IMPLEMENTATION;

const implementationColumns: Column<ImplementationKey | "conf">[] = [
  { key: "template", header: head(I, "template"), group: "ROTEIRO", width: 26, level: "req", field: "implementation_templates.name", help: "Nome do roteiro (ex.: Implantação ERP). Repita o mesmo nome em todas as linhas dele e use-o na coluna Roteiro da aba Produtos.", dv: V.len(120, 2) },
  { key: "phase", header: head(I, "phase"), group: "ETAPA", width: 20, level: "req", field: "implementation_templates.phases[].key", help: "Kickoff, Validação de escopo, Configuração, Migração de dados, Integração, Treinamento, Validação ou Go-live (nessa ordem).", dv: V.list("lst_fases") },
  { key: "kind", header: head(I, "kind"), group: "ETAPA", width: 15, level: "req", field: "phases[].tasks[] ou phases[].checklist[]", help: "Tarefa = atividade com prazo. Item de checklist = condição a conferir (ex.: Certificado digital disponível).", dv: V.list("lst_tipo_item") },
  { key: "description", header: head(I, "description"), group: "ETAPA", width: 42, level: "req", wrap: true, field: "tasks[].title / checklist[].label", help: "Tarefa: até 160 caracteres. Item de checklist: até 200.", dv: V.len(200, 1) },
  { key: "details", header: head(I, "details"), group: "ETAPA", width: 34, level: "opt", wrap: true, field: "tasks[].description", help: "Instruções da tarefa (até 1000 caracteres).", dv: V.len(1000) },
  { key: "due", header: head(I, "due"), group: "ETAPA", width: 12, level: "cond", fmt: FMT.int, field: "tasks[].dueInDays", help: "Só para tarefa: em quantos dias úteis, contados do início da fase, ela vence (0 a 120).", dv: V.whole(0, 120, "Informe um número inteiro de 0 a 120.") },
  { key: "required", header: head(I, "required"), group: "ETAPA", width: 11, level: "req", field: "tasks[].required / checklist[].required", help: "Sim = não pode ser pulado. Não = opcional.", dv: V.list("lst_simnao") },
  { key: "role", header: head(I, "role"), group: "ETAPA", width: 18, level: "opt", field: "tasks[].role", help: "Área que costuma executar a tarefa (opcional).", dv: V.list("lst_papeis") },
  { key: "conf", header: "Conferência (automática)", group: "CONFERÊNCIA", width: 44, level: "auto", field: "(controle da planilha)", help: "OK, Atenção (aviso) ou Corrigir (impede a importação)." },
];

function implementationChecks(c: (key: ImplementationKey) => string): { errors: Check[]; warnings: Check[] } {
  const range = (col: string) => columnRange(col, I.firstRow, I.lastRow);
  const tpl = range(I.columns.template.col);
  const phase = range(I.columns.phase.col);
  const kind = range(I.columns.kind.col);
  const desc = range(I.columns.description.col);
  const productTemplates = `Produtos!${columnRange(P.columns.template.col, P.firstRow, P.lastRow)}`;
  return {
    errors: [
      [`TRIM(${c("template")})=""`, "roteiro"],
      [`${c("phase")}=""`, "fase"],
      [`${c("kind")}=""`, "tipo"],
      [`TRIM(${c("description")})=""`, "descrição"],
      [`AND(${c("kind")}="Tarefa",LEN(${c("description")})>160)`, "descrição da tarefa passa de 160 caracteres"],
      [`AND(${c("kind")}="Tarefa",NOT(ISNUMBER(${c("due")})))`, "prazo da tarefa"],
      [`${c("required")}=""`, "obrigatório?"],
      [`AND(TRIM(${c("template")})<>"",${c("phase")}<>"",${c("kind")}<>"",SUMPRODUCT((${tpl}=${c("template")})*(${phase}=${c("phase")})*(${kind}=${c("kind")}))>40)`, "mais de 40 itens deste tipo na fase"],
    ],
    warnings: [
      [`AND(${c("kind")}="Item de checklist",COUNTA(${c("details")},${c("due")},${c("role")})>0)`, "como fazer, prazo e papel valem só para tarefa"],
      [`AND(TRIM(${c("template")})<>"",SUMPRODUCT(--(${productTemplates}=${c("template")}))=0)`, "roteiro ainda não usado por nenhum produto"],
      [`AND(TRIM(${c("description")})<>"",SUMPRODUCT((${tpl}=${c("template")})*(${phase}=${c("phase")})*(${desc}=${c("description")}))>1)`, "item repetido na mesma fase"],
    ],
  };
}

const implementationExamples: Partial<Record<ImplementationKey, FillValue>>[] = [
  { template: "Implantação TEF (exemplo)", phase: "Kickoff", kind: "Tarefa", description: "Reunião de kickoff com o cliente", details: "Apresentar cronograma, responsáveis e o que o cliente precisa providenciar.", due: 1, required: "Sim", role: ROLE_LABELS.implantacao },
  { template: "Implantação TEF (exemplo)", phase: "Configuração", kind: "Tarefa", description: "Instalar e configurar o cliente TEF no PDV", due: 1, required: "Sim", role: ROLE_LABELS.implantacao },
  { template: "Implantação TEF (exemplo)", phase: "Configuração", kind: "Item de checklist", description: "TEF instalado e testado no PDV", required: "Sim" },
  { template: "Implantação TEF (exemplo)", phase: "Go-live", kind: "Tarefa", description: "Coletar o aceite formal do cliente", due: 1, required: "Sim", role: ROLE_LABELS.implantacao },
];

export function implementationSheet(ws: ExcelJS.Worksheet): TableInfo<ImplementationKey | "conf"> {
  return buildTable<ImplementationKey | "conf">(ws, {
    columns: implementationColumns,
    examples: implementationExamples,
    rows: I.lastRow - I.firstRow + 1,
    checks: (c) => implementationChecks(c as (key: ImplementationKey) => string),
    emptyWhen: [["template", "role"]],
    tabColor: COLOR.teal,
  });
}

// ---------------------------------------------------------------------------
// Módulos ERP (catálogo pré-preenchido)
// ---------------------------------------------------------------------------

export type ModuleKey = keyof typeof MODULES.columns;
type ModuleColumnKey = ModuleKey | "area" | "sellable" | "kinds" | "techRequires" | "perUnit" | "conf";
const M = MODULES;
/** Coluna auxiliar oculta: o módulo já tem preço no INTEROS (À venda sem preço na planilha mantém o atual). */
export const MODULE_HAS_PRICE_COL = "AF";

export function requiresLong(u: CatalogUnitRow, nameOf: (code: string) => string): string {
  const one = (code: string) => `${code} ${nameOf(code)}`.trim();
  const parts = [...u.requires.map(one), ...u.requiresAny.map((group) => group.map(one).join(" ou "))];
  return parts.length ? parts.join(" · ") : "—";
}

export function requiresShort(u: CatalogUnitRow): string {
  const parts = [...u.requires, ...u.requiresAny.map((group) => group.join("/"))];
  return parts.length ? parts.join(", ") : "—";
}

/** Mensalidade de 1 unidade do módulo, avulsa (comparativo da aba Pacotes ERP). */
function perUnitFormula(r: number): string {
  const [model, monthly, included, unitPrice, tier1] = [M.columns.model, M.columns.monthly, M.columns.included, M.columns.unitPrice, M.columns.tier1Monthly].map((c) => `${c.col}${r}`);
  return `IFERROR(IF(${model}="Mensalidade fixa",IF(ISNUMBER(${monthly}),${monthly},""),IF(${model}="Por quantidade",N(${monthly})+IF(N(${included})<1,N(${unitPrice}),0),IF(${model}="Por faixa de quantidade",IF(ISNUMBER(${tier1}),${tier1},""),""))),"")`;
}

function moduleColumns(catalogVersion: string): Column<ModuleColumnKey>[] {
  const catalog = `CATÁLOGO DO ERP ${catalogVersion} (não editar)`;
  return [
    { key: "code", header: head(M, "code"), group: catalog, width: 8, level: "pre", fmt: FMT.text, field: "product_modules.code", help: "Código da unidade comercial no ERP." },
    { key: "area", header: "Área do ERP", group: catalog, width: 22, level: "pre", wrap: true, field: "(catálogo)", help: "Área do menu do ERP." },
    { key: "erpName", header: head(M, "erpName"), group: catalog, width: 32, level: "pre", wrap: true, field: "(catálogo)", help: "Nome técnico no catálogo do ERP." },
    { key: "sellable", header: "Vendável hoje?", group: catalog, width: 16, level: "pre", wrap: true, field: "(catálogo)", help: "Não = o ERP ainda não homologou: dá para preparar a ficha, mas não colocar À venda." },
    { key: "kinds", header: "Existe para", group: catalog, width: 17, level: "pre", wrap: true, field: "(catálogo)", help: "Tipos de empresa em que o módulo existe no ERP." },
    { key: "techRequires", header: "Exige (dependências técnicas)", group: catalog, width: 28, level: "pre", wrap: true, field: "(catálogo)", help: "O ERP liga estes módulos junto. Num pacote, inclua também os exigidos." },
    { key: "name", header: head(M, "name"), group: "FICHA COMERCIAL", width: 24, level: "opt", field: "product_modules.name", help: "Nome usado na proposta (até 120). Vazio = nome do ERP (coluna C).", dv: V.len(120) },
    { key: "summary", header: head(M, "summary"), group: "FICHA COMERCIAL", width: 34, level: "opt", wrap: true, field: "product_modules.summary", help: "Texto curto que vai na proposta e no contrato (até 400 caracteres).", dv: V.len(400) },
    { key: "status", header: head(M, "status"), group: "FICHA COMERCIAL", width: 15, level: "cond", field: "product_modules.status", help: "Em definição (não oferecido) · À venda · Sob consulta (preço negociado) · Descontinuado. Obrigatória se usar a linha.", dv: V.list("lst_situacao_modulo") },
    { key: "segments", header: head(M, "segments"), group: "FICHA COMERCIAL", width: 20, level: "opt", field: "product_modules.segments", help: "Tipos de empresa a que o módulo é oferecido. Vazio = todos.", dv: V.list("lst_segmentos_combo") },
    { key: "requires", header: head(M, "requires"), group: "FICHA COMERCIAL", width: 14, level: "opt", fmt: FMT.text, field: "product_modules.requiresCommercial", help: "Regra comercial além das técnicas: códigos separados por vírgula (ex.: 07.01).", dv: V.len(200) },
    { key: "rules", header: head(M, "rules"), group: "FICHA COMERCIAL", width: 28, level: "opt", wrap: true, field: "product_modules.notes", help: "Regras e observações da ficha (até 2000). Não aparecem na proposta.", dv: V.len(2000) },
    { key: "model", header: head(M, "model"), group: "PREÇO DO MÓDULO", width: 18, level: "cond", field: "prices[].model", help: "Mensalidade fixa · Por quantidade (base + valor por unidade adicional) · Por faixa de quantidade. Obrigatório para À venda sem preço no INTEROS.", dv: V.list("lst_modelo_preco") },
    { key: "monthly", header: head(M, "monthly"), group: "PREÇO DO MÓDULO", width: 12, level: "cond", fmt: FMT.money, field: "prices[].monthly", help: "Mensalidade fixa: o valor do mês. Por quantidade: a mensalidade base (pode ser 0).", dv: V_MONEY_ERP },
    { key: "included", header: head(M, "included"), group: "PREÇO DO MÓDULO", width: 11, level: "cond", fmt: FMT.int, field: "prices[].includedQuantity", help: "Por quantidade: quantas unidades a mensalidade base já cobre (0 = nenhuma).", dv: V.whole(0, 100_000, "Informe um número inteiro (0 ou mais).") },
    { key: "unitPrice", header: head(M, "unitPrice"), group: "PREÇO DO MÓDULO", width: 12, level: "cond", fmt: FMT.money, field: "prices[].unitPrice", help: "Por quantidade: valor por unidade além das incluídas.", dv: V_MONEY_ERP },
    { key: "unitLabel", header: head(M, "unitLabel"), group: "PREÇO DO MÓDULO", width: 13, level: "cond", field: "prices[].unitLabel", help: "Por quantidade ou faixa: usuário, filial, terminal, CNPJ, loja… (pode digitar outro).", dv: V.list("lst_contado", "Não está na lista de sugestões. Quer manter assim mesmo?", true) },
    { key: "tier1", header: head(M, "tier1"), group: "PREÇO POR FAIXA", width: 10, level: "cond", fmt: FMT.int, field: "prices[].tiers[0].upTo", help: "Por faixa: maior quantidade da faixa 1 (ex.: 3).", dv: V.whole(1, 100_000, "Informe um número inteiro (1 ou mais).") },
    { key: "tier1Monthly", header: head(M, "tier1Monthly"), group: "PREÇO POR FAIXA", width: 11, level: "cond", fmt: FMT.money, field: "prices[].tiers[0].monthly", help: "Mensalidade de quem fica na faixa 1.", dv: V_MONEY_ERP },
    { key: "tier2", header: head(M, "tier2"), group: "PREÇO POR FAIXA", width: 10, level: "cond", fmt: FMT.int, field: "prices[].tiers[1].upTo", help: "Opcional: maior quantidade da faixa 2 (maior que a da faixa 1).", dv: V.whole(1, 100_000, "Informe um número inteiro (1 ou mais).") },
    { key: "tier2Monthly", header: head(M, "tier2Monthly"), group: "PREÇO POR FAIXA", width: 11, level: "cond", fmt: FMT.money, field: "prices[].tiers[1].monthly", help: "Mensalidade de quem fica na faixa 2.", dv: V_MONEY_ERP },
    { key: "tier3", header: head(M, "tier3"), group: "PREÇO POR FAIXA", width: 10, level: "cond", fmt: FMT.int, field: "prices[].tiers[2].upTo", help: "Opcional: maior quantidade da faixa 3 (acima da faixa 2). Mais faixas: use Observações.", dv: V.whole(1, 100_000, "Informe um número inteiro (1 ou mais).") },
    { key: "tier3Monthly", header: head(M, "tier3Monthly"), group: "PREÇO POR FAIXA", width: 11, level: "cond", fmt: FMT.money, field: "prices[].tiers[2].monthly", help: "Mensalidade de quem fica na faixa 3.", dv: V_MONEY_ERP },
    { key: "above", header: head(M, "above"), group: "PREÇO POR FAIXA", width: 12, level: "cond", fmt: FMT.money, field: "prices[].tiers[último].monthly (upTo nulo)", help: "Por faixa: mensalidade para quantidades acima da última faixa preenchida.", dv: V_MONEY_ERP },
    { key: "setup", header: head(M, "setup"), group: "IMPLANTAÇÃO E VIGÊNCIA", width: 12, level: "opt", fmt: FMT.money, field: "prices[].setup", help: "Cobrança única de implantação deste módulo. Vazio = 0.", dv: V_MONEY_ERP },
    { key: "validFrom", header: head(M, "validFrom"), group: "IMPLANTAÇÃO E VIGÊNCIA", width: 13, level: "opt", fmt: FMT.date, field: "prices[].validFrom", help: "Hoje ou data futura (o preço de um dia que já passou não muda). Vazio = dia da importação.", dv: V_FUTURE_DATE(M.columns.validFrom.col) },
    { key: "notes", header: head(M, "notes"), group: "OBSERVAÇÕES", width: 30, level: "opt", wrap: true, field: "(não importado)", help: "Dúvidas e exceções. Não vai para o sistema.", dv: V.len(1000) },
    { key: "perUnit", header: "Mensalidade p/ 1 unidade (automático)", group: "AUTOMÁTICO", width: 13, level: "auto", fmt: FMT.money, field: "(cálculo)", help: "Quanto 1 unidade do módulo custa por mês avulsa. Usado no comparativo da aba Pacotes ERP.",
      formula: perUnitFormula },
    { key: "conf", header: "Conferência (automática)", group: "AUTOMÁTICO", width: 42, level: "auto", field: "(controle da planilha)", help: "Vazio = linha não usada. OK, Atenção (aviso) ou Corrigir (impede a importação)." },
  ];
}

function moduleChecks(c: (key: ModuleColumnKey) => string, row: number): { errors: Check[]; warnings: Check[] } {
  const tiers = `${c("model")}="Por faixa de quantidade"`;
  const hasPrice = `${MODULE_HAS_PRICE_COL}${row}`;
  return {
    errors: [
      [`${c("status")}=""`, "situação comercial"],
      [`AND(${c("status")}="À venda",LEFT(${c("sellable")},3)="Não")`, "o ERP ainda não vende este módulo: use Em definição ou Sob consulta"],
      [`AND(${c("status")}="À venda",${c("model")}="",${hasPrice}="")`, "modelo de preço (obrigatório para À venda)"],
      [`AND(${c("model")}="",COUNTA(${c("monthly")}:${c("setup")})>0)`, "modelo de preço"],
      [`AND(${c("model")}="Mensalidade fixa",NOT(ISNUMBER(${c("monthly")})))`, "mensalidade"],
      [`AND(${c("model")}="Por quantidade",N(${c("monthly")})=0,N(${c("unitPrice")})=0)`, "mensalidade base ou valor por unidade"],
      [`AND(OR(${c("model")}="Por quantidade",${tiers}),TRIM(${c("unitLabel")})="")`, "o que é contado (usuário, filial…)"],
      [`AND(${tiers},OR(NOT(ISNUMBER(${c("tier1")})),NOT(ISNUMBER(${c("tier1Monthly")}))))`, "faixa 1 (até e R$)"],
      [`AND(${tiers},NOT(ISNUMBER(${c("above")})))`, "R$ acima da última faixa"],
      [`AND(${tiers},ISNUMBER(${c("tier2")}),ISNUMBER(${c("tier1")}),N(${c("tier2")})<=N(${c("tier1")}))`, "a faixa 2 precisa ir além da faixa 1"],
      [`AND(${tiers},ISNUMBER(${c("tier3")}),ISNUMBER(${c("tier2")}),N(${c("tier3")})<=N(${c("tier2")}))`, "a faixa 3 precisa ir além da faixa 2"],
      [`AND(${tiers},ISNUMBER(${c("tier3")}),NOT(ISNUMBER(${c("tier2")})))`, "preencha a faixa 2 antes da 3"],
      [`AND(${tiers},OR(AND(ISNUMBER(${c("tier2")}),NOT(ISNUMBER(${c("tier2Monthly")}))),AND(ISNUMBER(${c("tier3")}),NOT(ISNUMBER(${c("tier3Monthly")})))))`, "R$ de uma das faixas"],
      [`AND(ISNUMBER(${c("validFrom")}),N(${c("validFrom")})<TODAY())`, "data no passado (o preço vale de hoje em diante)"],
      [`AND(TRIM(${c("requires")})<>"",ISNUMBER(SEARCH(${c("code")},${c("requires")})))`, "o módulo não pode depender dele mesmo"],
    ],
    warnings: [
      [`AND(ISNUMBER(SEARCH("Varejo",${c("segments")})),ISERROR(SEARCH("Varejo",${c("kinds")})))`, "o módulo não existe para Varejo"],
      [`AND(ISNUMBER(SEARCH("Escritório",${c("segments")})),ISERROR(SEARCH("Escritório",${c("kinds")})))`, "o módulo não existe para Escritório contábil"],
      [`AND(ISNUMBER(SEARCH("Rede",${c("segments")})),ISERROR(SEARCH("Rede",${c("kinds")})))`, "o módulo não existe para Rede de certificação"],
      [`AND(${c("model")}="Mensalidade fixa",COUNTA(${c("included")}:${c("unitPrice")},${c("tier1")}:${c("above")})>0)`, "quantidade e faixas são ignoradas na mensalidade fixa"],
      [`AND(${c("model")}="Por quantidade",COUNTA(${c("tier1")}:${c("above")})>0)`, "faixas são ignoradas no preço por quantidade"],
      [`AND(${tiers},COUNTA(${c("monthly")}:${c("unitPrice")})>0)`, "mensalidade e unidades são ignoradas no preço por faixa"],
    ],
  };
}

const moduleExamples: Partial<Record<ModuleColumnKey, FillValue>>[] = [
  { code: "EX1", area: "(exemplo)", erpName: "Exemplo — mensalidade fixa", sellable: "Sim", kinds: "Varejo", techRequires: "—", name: "Orçamentos", summary: "Monte orçamentos com validade e envie ao cliente.", status: "À venda", model: "Mensalidade fixa", monthly: 49.9, setup: 0, perUnit: 49.9 },
  { code: "EX2", area: "(exemplo)", erpName: "Exemplo — por quantidade", sellable: "Sim", kinds: "Varejo", techRequires: "—", name: "Frente de caixa", summary: "PDV com fechamento de caixa e emissão de cupom.", status: "À venda", model: "Por quantidade",
    monthly: 89.9, included: 1, unitPrice: 39.9, unitLabel: "terminal", setup: 300, perUnit: 89.9, notes: "1 terminal incluído; cada terminal a mais custa R$ 39,90." },
  { code: "EX3", area: "(exemplo)", erpName: "Exemplo — por faixa", sellable: "Sim", kinds: "Varejo", techRequires: "—", name: "Contas a receber", status: "À venda", model: "Por faixa de quantidade", unitLabel: "usuário",
    tier1: 3, tier1Monthly: 59.9, tier2: 10, tier2Monthly: 99.9, above: 149.9, perUnit: 59.9, notes: "Até 3 usuários R$ 59,90; até 10 R$ 99,90; acima de 10 R$ 149,90." },
];

export interface ModulesInfo extends TableInfo<ModuleColumnKey> {
  /** Linha de cada unidade do catálogo. */
  rowOf: Map<string, number>;
}

export function modulesSheet(ws: ExcelJS.Worksheet, units: readonly CatalogUnitRow[], catalogVersion: string): ModulesInfo {
  const columns = moduleColumns(catalogVersion);
  const info = buildTable<ModuleColumnKey>(ws, {
    columns,
    examples: moduleExamples,
    rows: Math.max(1, units.length),
    checks: (c, row) => moduleChecks(c, row),
    emptyWhen: [["name", "validFrom"]],
    tabColor: COLOR.orange,
  });
  const nameOf = new Map(units.map((u) => [u.code, u.name]));
  const rowOf = new Map<string, number>();
  const catalogFont = font(9);
  units.forEach((u, i) => {
    const r = info.first + i;
    rowOf.set(u.code, r);
    const values: [string, string][] = [
      [info.letter.code, u.code],
      [info.letter.area, u.area],
      [info.letter.erpName, u.name],
      [info.letter.sellable, u.sellableText],
      [info.letter.kinds, u.kinds.join(", ")],
      [info.letter.techRequires, requiresLong(u, (code) => nameOf.get(code) ?? "")],
    ];
    for (const [col, value] of values) {
      const cell = ws.getCell(`${col}${r}`);
      cell.value = value;
      cell.font = catalogFont;
      cell.alignment = { vertical: "top", wrapText: true };
    }
    const lines = Math.max(...values.slice(1).map(([col, value]) => Math.ceil(value.length / Math.max(1, Math.floor((ws.getColumn(col).width ?? 10) * 1.15)))));
    ws.getRow(r).height = Math.max(24, lines * 12 + 4);
  });
  ws.getColumn(MODULE_HAS_PRICE_COL).hidden = true;
  ws.views = [{ state: "frozen", xSplit: 3, ySplit: info.first - 1, topLeftCell: `D${info.first}`, activeCell: `G${info.first}` }];
  addRule(ws, `${info.letter.sellable}${info.first}:${info.letter.sellable}${info.last}`, `LEFT(${info.letter.sellable}${info.first},3)="Não"`, { font: { name: FONT, size: 9, bold: true, color: { argb: argb(COLOR.errText) } } });
  return { ...info, rowOf };
}

// ---------------------------------------------------------------------------
// Pacotes ERP (um pacote por coluna)
// ---------------------------------------------------------------------------

/** Linhas automáticas da aba Pacotes ERP (as de dados estão em layout.ts). */
/** Linhas automáticas (as chaves não podem repetir as de PACKAGES.rows: "savings" é o desconto sobre o avulso). */
export const PACKAGE_AUTO_ROWS = { count: 16, sum: 17, savings: 18, conf: 19, err: 20, warn: 21 } as const;
/** Colunas auxiliares ocultas (uma por pacote): problemas de cada módulo marcado. */
const PACKAGE_HELP_COLS = ["Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z"] as const;

export interface PackageFill {
  values: Partial<Record<PackageRowKey, FillValue>>;
  units: readonly string[];
  /** Cabeçalho em laranja (pacote já cadastrado ou de partida do ERP). */
  highlight: boolean;
  notes?: Partial<Record<PackageRowKey, string>>;
}

interface PackageRowSpec {
  key: PackageRowKey;
  level: Level;
  fmt?: string;
  dv: Validation;
  help: string;
  wrap?: boolean;
}

const PACKAGE_ROWS: PackageRowSpec[] = [
  { key: "use", level: "opt", dv: V.list("lst_simnao"), help: "Não = o pacote fica de fora da importação (os pacotes de partida do ERP ainda não criados vêm com Não). Vazio = Sim." },
  { key: "name", level: "req", dv: V.len(120, 2), help: "Nome único do pacote (2 a 120 caracteres). É por ele que a importação encontra o pacote já cadastrado.", wrap: true },
  { key: "segment", level: "req", dv: V.list("lst_segmento"), help: "Tipo de empresa a que o pacote se destina." },
  { key: "description", level: "opt", dv: V.len(400), help: "Texto do pacote para a proposta (até 400 caracteres).", wrap: true },
  { key: "status", level: "req", dv: V.list("lst_situacao_pacote"), help: "Em definição (ainda não oferecido), À venda ou Descontinuado." },
  { key: "basedOn", level: "opt", dv: V.list("lst_pacote_partida"), help: "Só referência: de qual pacote de partida do ERP este nasceu.", wrap: true },
  { key: "monthly", level: "req", fmt: FMT.money, dv: V_MONEY_ERP, help: "Mensalidade do pacote inteiro. O que está no pacote não é cobrado de novo como avulso." },
  { key: "setup", level: "opt", fmt: FMT.money, dv: V_MONEY_ERP, help: "Cobrança única de implantação do pacote. Vazio = 0." },
  { key: "validFrom", level: "opt", fmt: FMT.date, dv: V_FUTURE_DATE("F"), help: "Hoje ou data futura. Vazio = dia da importação." },
  { key: "portal", level: "opt", dv: V.list("lst_simnao"), help: "Sim = escritórios parceiros podem vender este pacote. Vazio = Não." },
  { key: "contract", level: "cond", fmt: FMT.text, dv: V.list("lst_codigos_produtos", "Este código não está na aba Produtos.", true), help: "Obrigatório se vender pelo portal: código (aba Produtos) do produto que leva o pacote no contrato, normalmente o ERP." },
  { key: "discount", level: "opt", fmt: FMT.pct, dv: V_PCT, help: "Desconto máximo que o escritório pode dar no portal. Vazio = 0%." },
  { key: "notes", level: "opt", dv: V.len(1000), help: "Dúvidas e exceções. Não vai para o sistema.", wrap: true },
];

export interface PackagesInfo {
  /** Faixa da linha Conferência (F19:O19). */
  confRange: string;
  matrixFirst: number;
  matrixLast: number;
}

const LABEL_FONT = { name: FONT, size: 9.5, bold: true, color: { argb: argb(COLOR.white) } };

export function packagesSheet(ws: ExcelJS.Worksheet, units: readonly CatalogUnitRow[], modules: ModulesInfo, fills: readonly PackageFill[]): PackagesInfo {
  const cols = PACKAGES.columns;
  const firstCol = cols[0];
  const lastCol = cols[cols.length - 1];
  const R = { ...Object.fromEntries(Object.entries(PACKAGES.rows).map(([k, v]) => [k, v.row])), ...PACKAGE_AUTO_ROWS } as Record<PackageRowKey | keyof typeof PACKAGE_AUTO_ROWS, number>;
  const MX0 = PACKAGES.matrixFirstRow;

  // Linhas da matriz: área (seção) e unidades
  const matrix: ({ kind: "area"; name: string } | { kind: "unit"; unit: CatalogUnitRow })[] = [];
  let lastArea: string | null = null;
  for (const unit of units) {
    if (unit.area !== lastArea) {
      matrix.push({ kind: "area", name: unit.area });
      lastArea = unit.area;
    }
    matrix.push({ kind: "unit", unit });
  }
  const MX1 = MX0 + Math.max(1, matrix.length) - 1;
  const mx = (col: string) => `${col}$${MX0}:${col}$${MX1}`;

  ws.getColumn("A").width = 8;
  ws.getColumn("B").width = 36;
  ws.getColumn("C").width = 16;
  ws.getColumn("D").width = 16;
  ws.getColumn("E").width = 12;
  for (const L of cols) ws.getColumn(L).width = 20;
  ws.getColumn("P").width = 3;
  for (const L of PACKAGE_HELP_COLS) ws.getColumn(L).hidden = true;

  // Faixa 1 e cabeçalho 2
  ws.mergeCells("A1:E1");
  ws.getCell("A1").value = "PACOTES DO ERP — um pacote por coluna";
  ws.mergeCells(`${firstCol}1:${lastCol}1`);
  ws.getCell(`${firstCol}1`).value = "Pacotes já cadastrados vêm preenchidos · os de partida do ERP ainda não criados vêm com Usar este pacote? = Não · colunas vazias: pacotes novos";
  for (const L of ["A", firstCol]) {
    const cell = ws.getCell(`${L}1`);
    cell.font = { name: FONT, size: 9, bold: true, color: { argb: argb(COLOR.white) } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
  }
  for (let j = 1; j <= 5 + cols.length; j++) ws.getCell(1, j).fill = solid(COLOR.navy);
  ws.getRow(1).height = 20;
  ws.mergeCells("A2:E2");
  const arrow = ws.getCell("A2");
  arrow.value = "Pacote →";
  arrow.font = { name: FONT, size: 10, bold: true, color: { argb: argb(COLOR.white) } };
  arrow.alignment = { horizontal: "right", vertical: "middle" };
  for (let j = 1; j <= 5; j++) ws.getCell(2, j).fill = solid(COLOR.navy2);
  cols.forEach((L, i) => {
    const cell = ws.getCell(`${L}2`);
    cell.value = { formula: `IF(TRIM(${L}${R.name})="","Pacote ${i + 1} (vazio)",${L}${R.name})` };
    cell.font = LABEL_FONT;
    cell.fill = solid(fills[i]?.highlight ? COLOR.orange : COLOR.navy2);
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = { left: { style: "thin", color: { argb: argb(COLOR.white) } } };
  });
  ws.getRow(2).height = 34;

  // Atributos de cada pacote
  for (const spec of PACKAGE_ROWS) {
    const r = R[spec.key];
    const label = PACKAGES.rows[spec.key].label;
    ws.mergeCells(`A${r}:E${r}`);
    const lc = ws.getCell(`A${r}`);
    lc.value = label;
    lc.font = LABEL_FONT;
    lc.fill = solid(LEVEL_FILL[spec.level]);
    lc.alignment = { horizontal: "left", vertical: "middle", indent: 1 };
    for (const L of cols) {
      const cell = ws.getCell(`${L}${r}`);
      cell.border = BORDER;
      cell.font = font(10);
      cell.protection = UNLOCKED;
      cell.alignment = { vertical: "top", wrapText: spec.wrap ?? false };
      if (spec.fmt) cell.numFmt = spec.fmt;
    }
    addValidation(ws, `${firstCol}${r}:${lastCol}${r}`, spec.dv, { title: label.replace(/ \*$/, ""), text: spec.help });
  }
  ws.getRow(R.description).height = 84;
  ws.getRow(R.name).height = 32;
  ws.getRow(R.basedOn).height = 30;

  // Linhas automáticas e conferência de cada pacote
  const names = `$${firstCol}$${R.name}:$${lastCol}$${R.name}`;
  const uses = `$${firstCol}$${R.use}:$${lastCol}$${R.use}`;
  cols.forEach((L, i) => {
    const H = PACKAGE_HELP_COLS[i];
    ws.getCell(`${L}${R.count}`).value = { formula: `COUNTIF(${mx(L)},"X")` };
    ws.getCell(`${L}${R.sum}`).value = { formula: `SUMIF(${mx(L)},"X",${mx("$E")})` };
    ws.getCell(`${L}${R.savings}`).value = { formula: `IF(OR(N(${L}${R.sum})=0,NOT(ISNUMBER(${L}${R.monthly}))),"",1-${L}${R.monthly}/${L}${R.sum})` };
    const helpRange = `$${H}$${MX0}:$${H}$${MX1}`;
    const counted = (tag: string) => `SUMPRODUCT(--ISNUMBER(SEARCH("${tag};",${helpRange})))`;
    const errors: Check[] = [
      [`TRIM(${L}${R.name})=""`, "nome"],
      [`AND(TRIM(${L}${R.name})<>"",SUMPRODUCT((${names}=${L}${R.name})*(${uses}<>"Não"))>1)`, "nome repetido"],
      [`${L}${R.segment}=""`, "segmento"],
      [`${L}${R.status}=""`, "situação"],
      [`NOT(ISNUMBER(${L}${R.monthly}))`, "mensalidade do pacote"],
      [`${L}${R.count}=0`, "nenhum módulo marcado"],
      [`AND(${L}${R.portal}="Sim",TRIM(${L}${R.contract})="")`, "produto do contrato (venda pelo portal)"],
      [`AND(TRIM(${L}${R.contract})<>"",COUNTIF(${P_CODES},${L}${R.contract})=0)`, "produto do contrato não está na aba Produtos"],
      [`AND(ISNUMBER(${L}${R.validFrom}),N(${L}${R.validFrom})<TODAY())`, "data no passado"],
      [`N(${L}${R.discount})>1`, "desconto acima de 100% (digite 10 ou 10%)"],
    ];
    const warnings: Check[] = [
      [`${counted("dep")}>0`, `"&${counted("dep")}&" módulo(s) sem o módulo que exigem (em vermelho)`],
      [`${counted("seg")}>0`, `"&${counted("seg")}&" módulo(s) que não existem no segmento`],
      [`${counted("nv")}>0`, `"&${counted("nv")}&" módulo(s) que o ERP ainda não vende`],
      [`${counted("desc")}>0`, `"&${counted("desc")}&" módulo(s) descontinuado(s)`],
    ];
    ws.getCell(`${L}${R.err}`).value = { formula: concatChecks(errors) };
    ws.getCell(`${L}${R.warn}`).value = { formula: concatChecks(warnings) };
    const empty = `AND(TRIM(${L}${R.name})="",COUNTA(${L}${R.segment}:${L}${R.notes})=0,${L}${R.count}=0)`;
    ws.getCell(`${L}${R.conf}`).value = { formula: `IF(${L}${R.use}="Não","Não será importado",${statusFormula(empty, `${L}${R.err}`, `${L}${R.warn}`)})` };
  });

  const autoRows: [keyof typeof PACKAGE_AUTO_ROWS, string, string | undefined][] = [
    ["count", "Módulos marcados (automático)", FMT.int],
    ["sum", "Soma avulsa dos módulos com preço, 1 unidade (automático)", FMT.money],
    ["savings", "Desconto do pacote sobre o avulso (automático)", FMT.pct],
    ["conf", "Conferência (automática)", undefined],
  ];
  for (const [key, label, fmt] of autoRows) {
    const r = PACKAGE_AUTO_ROWS[key];
    ws.mergeCells(`A${r}:E${r}`);
    const lc = ws.getCell(`A${r}`);
    lc.value = label;
    lc.font = LABEL_FONT;
    lc.fill = solid(COLOR.grey);
    lc.alignment = { horizontal: "left", vertical: "middle", indent: 1 };
    for (const L of cols) {
      const cell = ws.getCell(`${L}${r}`);
      cell.fill = solid(COLOR.autoFill);
      cell.border = BORDER;
      cell.font = font(9, { color: COLOR.muted, bold: key !== "conf" });
      cell.alignment = { vertical: "top", wrapText: true, horizontal: key === "conf" ? "left" : "center" };
      if (fmt) cell.numFmt = fmt;
    }
  }
  ws.getRow(R.conf).height = 110;
  ws.getRow(R.err).hidden = true;
  ws.getRow(R.warn).hidden = true;
  addRule(ws, `${firstCol}${R.savings}:${lastCol}${R.savings}`, `AND(ISNUMBER(${firstCol}${R.savings}),${firstCol}${R.savings}<0)`, WARN_STYLE);
  addRule(ws, `${firstCol}${R.conf}:${lastCol}${R.conf}`, `${firstCol}${R.conf}="Não será importado"`, { fill: "F1F5F9", font: { name: FONT, size: 9, italic: true, color: { argb: argb(COLOR.grey) } } });
  addStatusRules(ws, `${firstCol}${R.conf}:${lastCol}${R.conf}`, `${firstCol}${R.conf}`);

  // Cabeçalho da matriz
  const heads = [PACKAGES.matrixHeader, "Módulo", "Exige (a/b = basta um)", "Vendável hoje?", "Avulso p/ 1 un. (R$/mês)"];
  heads.forEach((h, j) => {
    const cell = ws.getCell(PACKAGES.matrixHeaderRow, j + 1);
    cell.value = h;
    cell.font = LABEL_FONT;
    cell.fill = solid(COLOR.grey);
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  });
  for (const L of cols) {
    const cell = ws.getCell(`${L}${PACKAGES.matrixHeaderRow}`);
    cell.value = { formula: `${L}$2` };
    cell.font = { name: FONT, size: 9, bold: true, color: { argb: argb(COLOR.white) } };
    cell.fill = solid(COLOR.navy2);
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  }
  ws.getRow(PACKAGES.matrixHeaderRow).height = 34;

  // Matriz de módulos
  const moduleSheet = quoted(SHEET.modules);
  const modCodes = `${moduleSheet}!${columnRange(modules.letter.code, modules.first, modules.last)}`;
  const modPerUnit = `${moduleSheet}!${columnRange(modules.letter.perUnit, modules.first, modules.last)}`;
  const modStatus = `${moduleSheet}!${columnRange(modules.letter.status, modules.first, modules.last)}`;
  const marks = fills.map((f) => new Set(f.units));
  const autoFill = solid(COLOR.autoFill);
  const markFont = { name: FONT, size: 10, bold: true, color: { argb: argb("9A3412") } };
  matrix.forEach((entry, idx) => {
    const r = MX0 + idx;
    if (entry.kind === "area") {
      ws.mergeCells(`A${r}:E${r}`);
      const cell = ws.getCell(`A${r}`);
      cell.value = entry.name;
      cell.font = { name: FONT, size: 9, bold: true, color: { argb: argb(COLOR.navy) } };
      for (let j = 1; j <= 5 + cols.length; j++) ws.getCell(r, j).fill = solid(COLOR.areaFill);
      return;
    }
    const u = entry.unit;
    const values = [u.code, u.name, requiresShort(u), u.sellableText];
    values.forEach((v, j) => {
      const cell = ws.getCell(r, j + 1);
      cell.value = v;
      cell.font = font(9);
      cell.border = BORDER;
      cell.fill = autoFill;
      cell.alignment = { vertical: "top", wrapText: j > 0 };
    });
    const e = ws.getCell(`E${r}`);
    e.value = { formula: `IFERROR(INDEX(${modPerUnit},MATCH($A${r},${modCodes},0)),"")` };
    e.numFmt = FMT.money;
    e.alignment = { vertical: "top" };
    e.font = font(9, { color: COLOR.muted });
    e.fill = autoFill;
    e.border = BORDER;
    cols.forEach((L, i) => {
      const cell = ws.getCell(`${L}${r}`);
      cell.border = BORDER;
      cell.protection = UNLOCKED;
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.font = markFont;
      if (marks[i]?.has(u.code)) cell.value = "X";
      // Auxiliar: dependência faltando, segmento, não vendável e descontinuado
      const marked = (code: string) => `SUMPRODUCT(($A$${MX0}:$A$${MX1}="${code}")*(${L}$${MX0}:${L}$${MX1}="X"))`;
      const conds = [...u.requires.map((d) => `${marked(d)}=0`), ...u.requiresAny.map((group) => `(${group.map(marked).join("+")})=0`)];
      const parts: string[] = [];
      if (conds.length) parts.push(`IF(OR(${conds.join(",")}),"dep;","")`);
      if (u.kinds.length < ALL_KINDS.length) parts.push(`IF(AND(${L}$${R.segment}<>"",NOT(OR(${u.kinds.map((k) => `${L}$${R.segment}="${k}"`).join(",")}))),"seg;","")`);
      if (!u.sellable) parts.push('"nv;"');
      parts.push(`IFERROR(IF(INDEX(${modStatus},MATCH($A${r},${modCodes},0))="Descontinuado","desc;",""),"")`);
      ws.getCell(`${PACKAGE_HELP_COLS[i]}${r}`).value = { formula: `IF(${L}${r}<>"X","",${parts.join("&")})` };
    });
    const lines = Math.max(...[values[1], values[2], values[3]].map((v, j) => Math.ceil(v.length / Math.max(1, Math.floor((ws.getColumn(["B", "C", "D"][j]).width ?? 10) * 1.15)))));
    ws.getRow(r).height = Math.max(20, lines * 12 + 4);
  });

  const matrixRange = `${firstCol}${MX0}:${lastCol}${MX1}`;
  addValidation(ws, matrixRange, V.list("lst_x", "Use X para marcar ou deixe vazio."), { title: "Módulo no pacote", text: "Marque X para incluir o módulo neste pacote. Apague para tirar." });
  const firstHelp = `${PACKAGE_HELP_COLS[0]}${MX0}`;
  addRule(ws, matrixRange, `ISNUMBER(SEARCH("dep;",${firstHelp}))`, { fill: "FCA5A5" });
  addRule(ws, matrixRange, `AND(LEN(${firstHelp})>0,ISERROR(SEARCH("dep;",${firstHelp})))`, { fill: "FDE68A" });
  addRule(ws, matrixRange, `${firstCol}${MX0}="X"`, { fill: "FFE4D1" });
  addRule(ws, `D${MX0}:D${MX1}`, `LEFT(D${MX0},3)="Não"`, { font: { name: FONT, size: 9, bold: true, color: { argb: argb(COLOR.errText) } } });

  // Pacotes pré-preenchidos
  fills.forEach((fill, i) => {
    const L = cols[i];
    if (!L) return;
    for (const [key, value] of Object.entries(fill.values) as [PackageRowKey, FillValue | undefined][]) {
      if (value === undefined || value === null || value === "") continue;
      ws.getCell(`${L}${R[key]}`).value = value;
    }
    for (const [key, text] of Object.entries(fill.notes ?? {}) as [PackageRowKey, string | undefined][]) if (text) ws.getCell(`${L}${R[key]}`).note = text;
  });

  ws.views = [{ state: "frozen", xSplit: 5, ySplit: 2, topLeftCell: "F3", activeCell: "F3" }];
  ws.properties.tabColor = { argb: argb(COLOR.orange) };
  return { confRange: `${firstCol}${R.conf}:${lastCol}${R.conf}`, matrixFirst: MX0, matrixLast: MX1 };
}

