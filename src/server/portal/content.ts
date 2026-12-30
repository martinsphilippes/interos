/**
 * Montagem do conteúdo do Portal do Cliente (D31) — PURO (sem banco nem requisição) para ser testado isoladamente.
 *
 * Recebe os registros do cliente dono do link e devolve SÓ o que o cliente pode ver: contratos vigentes (resumo
 * essencial, sem vendedor, venda, comissão, observações internas, responsável ou ids) e cobranças (tipo, parcela, competência, valor, vencimento, situação, pago em) com linha digitável, PDF /
 * link de pagamento e PIX copia-e-cola SOMENTE quando existirem de fato na cobrança. Nenhum id interno sai daqui
 * (as cobranças levam uma chave posicional opaca; o boleto emitido pelo INTEROS, o nosso número impresso nele).
 * O texto do contrato assinado NÃO vai ao portal (decisão do titular, 29/12/2026): nem o botão, nem o conteúdo.
 */
import { dateKey } from "@/lib/format";
import { hasPrintableBoleto } from "@/domain/boleto-print";
import { writtenOffBoleto } from "@/domain/billing-emission";
import type { Billing, Client, Contract, Invoice } from "@/domain/types";
import { buildContractSummary, type ContractSummaryData } from "@/components/finance/contract-summary";

export const PORTAL_BILLING_TYPE_LABELS: Record<Billing["type"], string> = { setup: "Adesão", mensalidade: "Mensalidade", hardware: "Hardware", servico: "Serviço" };

/** Cobranças pagas exibidas (as mais recentes); as em aberto/vencidas aparecem todas. */
export const PORTAL_PAID_LIMIT = 12;

export type PortalBillingStatus = "aberta" | "vencida" | "paga";

export interface PortalBillingView {
  /** Chave posicional (b1, b2…) — nunca o id da cobrança. */
  key: string;
  /** Número do contrato ou, na cobrança sem contrato (`standalone`), o dela. */
  contractNumber: string;
  standalone?: boolean;
  typeLabel: string;
  installment?: number;
  competence: string;
  amount: number;
  dueDate: string;
  status: PortalBillingStatus;
  paidAt?: string;
  paidAmount?: number;
  linhaDigitavel?: string;
  /** PDF do boleto (quando registrado). */
  pdfUrl?: string;
  /** Link de pagamento do provedor (quando existe e não há PDF). */
  paymentUrl?: string;
  /**
   * Nosso número (11 dígitos, impresso no boleto) do boleto emitido pelo INTEROS no Bradesco, para o PDF gerado na
   * hora pela rota do portal (`portalBoletoPath`). Só na cobrança em aberto/vencida, fora do "a conferir" e sem PDF
   * anexado.
   */
  boletoRef?: string;
  pixCopiaECola?: string;
  /**
   * O banco baixou o boleto desta cobrança em aberto e ela ficou sem boleto (2b-2d-3): o portal explica por que pedir a
   * 2ª via. `paymentDeadline` (AAAA-MM-DD) só quando o prazo para pagar já tinha terminado na baixa.
   */
  boletoWrittenOff?: { paymentDeadline?: string };
  /** Nota fiscal emitida da cobrança (PDF/XML baixados pela rota do portal com a mesma chave posicional). */
  invoice?: { label: string; hasPdf: boolean; hasXml: boolean };
}

export interface PortalContractView {
  /** Chave posicional (c1, c2…). */
  key: string;
  number: string;
  version: number;
  status: Contract["status"];
  signed: boolean;
  startDate?: string;
  endDate?: string;
  summary: ContractSummaryData;
}

export interface PortalContent {
  clientName: string;
  contracts: PortalContractView[];
  billings: PortalBillingView[];
  openCount: number;
  overdueCount: number;
}

export interface PortalContentInput {
  client: Client;
  contracts: Contract[];
  billings: Billing[];
  /** Hoje (AAAA-MM-DD, São Paulo). */
  today: string;
  /** Notas fiscais do cliente (só as emitidas da cobrança aparecem). */
  invoices?: Invoice[];
}

/** Documento gerado e assinado por todos os signatários. */
export function isContractSignedForPortal(contract: Pick<Contract, "signatureEnvelopeId" | "signers">): boolean {
  return Boolean(contract.signatureEnvelopeId) && contract.signers.length > 0 && contract.signers.every((s) => s.status === "assinado");
}

/**
 * Contrato que o cliente vê: não cancelado, não vencido (vigência terminada sem renovação) e com o documento já
 * gerado para assinatura (ou liberado). Rascunho interno (antes de gerar o documento) não aparece.
 */
export function isContractVisibleInPortal(contract: Pick<Contract, "status" | "endDate" | "signatureEnvelopeId">, today: string): boolean {
  if (contract.status === "cancelado") return false;
  if (contract.status === "liberado" && contract.endDate && dateKey(contract.endDate) < today) return false;
  return Boolean(contract.signatureEnvelopeId) || contract.status === "liberado";
}

/** Situação exibida da cobrança (aberta com vencimento passado = vencida, sem gravar nada). */
export function portalBillingStatus(billing: Pick<Billing, "status" | "dueDate">, today: string): PortalBillingStatus | null {
  if (billing.status === "cancelada") return null;
  if (billing.status === "paga") return "paga";
  if (billing.status === "vencida" || dateKey(billing.dueDate) < today) return "vencida";
  return "aberta";
}

/** Resumo do contratado só com o que é do cliente (sem vendedor, venda, observações internas, contato, id). */
export function clientSafeSummary(summary: ContractSummaryData): ContractSummaryData {
  return {
    id: "",
    number: summary.number,
    version: summary.version,
    status: summary.status,
    financialStatus: summary.financialStatus,
    items: summary.items.map((i) => ({ ...i, productId: "" })),
    monthlyTotal: summary.monthlyTotal,
    setupTotal: summary.setupTotal,
    hardwareTotal: summary.hardwareTotal,
    setupInstallments: summary.setupInstallments,
    billingDay: summary.billingDay,
    firstDueDate: summary.firstDueDate,
    nextDueDate: summary.nextDueDate,
    recurrence: summary.recurrence,
    termMonths: summary.termMonths,
    paymentMethod: summary.paymentMethod,
    paymentCondition: summary.paymentCondition,
    implementationRequired: summary.implementationRequired,
    signature: summary.signature,
    billingState: summary.billingState,
    overdueCount: summary.overdueCount,
    startDate: summary.startDate,
    endDate: summary.endDate,
    prior: summary.prior,
  };
}

function invoiceView(b: Billing, invoices: Map<string, Invoice>): PortalBillingView["invoice"] {
  const inv = b.invoiceId ? invoices.get(b.invoiceId) : undefined;
  if (!inv || inv.status !== "emitida" || inv.billingId !== b.id) return undefined;
  return { label: `${inv.kind === "nfe" ? "NF-e" : "NFS-e"} nº ${inv.number}${inv.series ? `/${inv.series}` : ""}`, hasPdf: Boolean(inv.pdfFileId), hasXml: Boolean(inv.xmlFileId) };
}

/** Boleto baixado pelo banco (2b-2d-3), para a explicação da 2ª via: a data só quando o prazo para pagar já tinha terminado. */
function writtenOffView(b: Billing): PortalBillingView["boletoWrittenOff"] {
  const w = writtenOffBoleto(b);
  if (!w) return undefined;
  return w.paymentDeadline && w.paymentDeadline < dateKey(w.removedAt) ? { paymentDeadline: w.paymentDeadline } : {};
}

function billingView(b: Billing, status: PortalBillingStatus, contractNumber: string, key: string, invoices: Map<string, Invoice> = new Map()): PortalBillingView {
  const open = status !== "paga";
  const linha = open ? b.boleto?.linhaDigitavel?.trim() || undefined : undefined;
  const pdf = open ? b.boleto?.pdfUrl?.trim() || undefined : undefined;
  const writtenOff = open ? writtenOffView(b) : undefined;
  return {
    key,
    contractNumber,
    ...(b.contractId ? {} : { standalone: true }),
    typeLabel: b.description ?? PORTAL_BILLING_TYPE_LABELS[b.type],
    installment: b.installment,
    competence: b.competence,
    amount: b.amount,
    dueDate: b.dueDate,
    status,
    paidAt: status === "paga" ? b.paidAt : undefined,
    paidAmount: status === "paga" ? b.paidAmount : undefined,
    // Meios de pagamento só para o que está em aberto/vencido e só quando existem de fato (nada simulado).
    linhaDigitavel: linha,
    pdfUrl: pdf,
    paymentUrl: open && !pdf ? b.paymentUrl?.trim() || undefined : undefined,
    boletoRef: open && !pdf && hasPrintableBoleto(b) ? b.boleto?.nossoNumero : undefined,
    pixCopiaECola: open ? b.pix?.copiaECola?.trim() || undefined : undefined,
    ...(writtenOff ? { boletoWrittenOff: writtenOff } : {}),
    invoice: invoiceView(b, invoices),
  };
}

/**
 * Cobranças que o portal mostra, na ordem das chaves posicionais (b1, b2…): em aberto/vencidas por vencimento e as
 * pagas mais recentes. Única fonte da ordem — a página e a rota de download da nota usam a mesma.
 */
export function orderPortalBillings(billings: readonly Billing[], clientId: string, today: string): { b: Billing; status: PortalBillingStatus; key: string }[] {
  const live = billings
    .filter((b) => b.clientId === clientId)
    .map((b) => ({ b, status: portalBillingStatus(b, today) }))
    .filter((x): x is { b: Billing; status: PortalBillingStatus } => x.status !== null);
  const pending = live.filter((x) => x.status !== "paga").sort((a, b) => a.b.dueDate.localeCompare(b.b.dueDate) || (a.b.installment ?? 0) - (b.b.installment ?? 0));
  const paid = live
    .filter((x) => x.status === "paga")
    .sort((a, b) => (b.b.paidAt ?? b.b.dueDate).localeCompare(a.b.paidAt ?? a.b.dueDate))
    .slice(0, PORTAL_PAID_LIMIT);
  return [...pending, ...paid].map((x, i) => ({ ...x, key: `b${i + 1}` }));
}

/** Conteúdo do portal (somente leitura) do cliente dono do link. */
export function buildPortalContent(input: PortalContentInput): PortalContent {
  const { client, today } = input;
  const contracts = input.contracts
    .filter((c) => c.clientId === client.id && isContractVisibleInPortal(c, today))
    .sort((a, b) => (b.startDate ?? b.createdAt).localeCompare(a.startDate ?? a.createdAt) || a.number.localeCompare(b.number));
  const numberOf = new Map(input.contracts.map((c) => [c.id, c.number]));

  const contractViews: PortalContractView[] = contracts.map((c, i) => {
    const own = input.billings.filter((b) => b.contractId === c.id);
    const summary = clientSafeSummary(buildContractSummary(c, { billings: own }));
    const signed = isContractSignedForPortal(c);
    return {
      key: `c${i + 1}`,
      number: c.number,
      version: c.version,
      status: c.status,
      signed,
      startDate: c.startDate,
      endDate: c.endDate,
      summary,
    };
  });

  // Cobranças do cliente (de qualquer contrato não cancelado), sem as canceladas: em aberto/vencidas todas,
  // pagas só as mais recentes.
  const invoices = new Map((input.invoices ?? []).filter((i) => i.clientId === client.id).map((i) => [i.id, i]));
  const billings = orderPortalBillings(input.billings, client.id, today).map((x) => billingView(x.b, x.status, numberOf.get(x.b.contractId ?? "") ?? x.b.reference ?? "", x.key, invoices));

  return {
    clientName: client.tradeName,
    contracts: contractViews,
    billings,
    openCount: billings.filter((b) => b.status === "aberta").length,
    overdueCount: billings.filter((b) => b.status === "vencida").length,
  };
}
