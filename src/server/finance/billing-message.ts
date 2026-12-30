import "server-only";
/**
 * Texto e destinatário das mensagens de cobrança (ação manual "Cobrar por WhatsApp/e-mail", "Enviar boleto",
 * 2ª via e régua de cobrança). Fonte única para que a tela, o serviço e a varredura montem a mesma mensagem.
 *
 * Destinatário (D23): contato responsável do contrato (`contract.contactId`) → e-mail de cobrança da venda
 * (`opportunity.billingData.email`, só para e-mail) → contato principal → cadastro do cliente. Sem contato principal,
 * vale o do próprio cliente, nunca o do contador; e o WhatsApp prefere o número que é celular
 * (src/domain/billing-recipient.ts, a mesma regra do envio em lote).
 * Variáveis dos textos da régua: {cliente} {contato} {valor} {vencimento} {parcela} {linhaDigitavel} {linkBoleto}
 * {linkPortal} — `{linkPortal}` (etapa 6B, D31) vira "Portal do cliente: <link>" com um link NOVO do portal (30 dias)
 * gerado no envio (`sendBillingMessage`); sem envio possível ou sem link, fica vazio. `{linkBoleto}` vira
 * "Boleto (PDF): <link>": o PDF anexado ao boleto registrado à mão; no boleto emitido pelo INTEROS (Bradesco 2b-2d-2b),
 * o PDF no portal do cliente, com um link novo do portal gerado no envio como o `{linkPortal}` (o mesmo link serve aos
 * dois); senão o link de pagamento do provedor; sem nada disso, fica vazio.
 */
import { getById, list } from "@/server/db";
import { formatCurrency, formatDate } from "@/lib/format";
import { COLLECTIONS, type Billing, type Client, type Contact, type Contract, type Opportunity } from "@/domain/types";
import { PORTAL_BOLETO_REF_PATTERN, portalLinkLine } from "@/domain/portal";
import { hasPrintableBoleto } from "@/domain/boleto-print";
import { billingContacts, billingMobile } from "@/domain/billing-recipient";
import { displayPhone } from "@/domain/phone";
import { billingOrigin, isStandaloneBilling, standaloneLabel } from "@/domain/standalone-billing";

export const BILLING_TYPE_LABEL: Record<Billing["type"], string> = { setup: "Adesão", mensalidade: "Mensalidade", hardware: "Hardware", servico: "Serviço" };

export function billingLabel(b: Pick<Billing, "type" | "installment"> & Partial<Pick<Billing, "description">>): string {
  return standaloneLabel(b) ?? `${BILLING_TYPE_LABEL[b.type]}${b.installment ? ` ${b.installment}` : ""}`;
}

/** No meio da frase: "mensalidade 3"; a descrição da cobrança avulsa fica como foi escrita. */
const inText = (b: Billing) => standaloneLabel(b) ?? billingLabel(b).toLowerCase();

export interface BillingMessageContext {
  billing: Billing;
  /** null na cobrança sem contrato. */
  contract: Contract | null;
  client: Client;
  /** Contato responsável do contrato (quando cadastrado). */
  contact?: Contact;
  /** Contato principal do cliente. */
  primary?: Contact;
  opportunity: Opportunity | null;
  /** Quem recebe a mensagem (nome exibido). */
  contactName: string;
  /** Telefone para WhatsApp/ligação e e-mail de cobrança, já resolvidos pela ordem de preferência. */
  phone?: string;
  email?: string;
}

export async function loadBillingMessageContext(billingId: string): Promise<BillingMessageContext> {
  const billing = await getById<Billing>(COLLECTIONS.billing, billingId);
  if (!billing) throw new Error("Cobrança não encontrada");
  const [contract, client, contacts] = await Promise.all([
    getById<Contract>(COLLECTIONS.contracts, billing.contractId),
    getById<Client>(COLLECTIONS.clients, billing.clientId),
    list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", billing.clientId]] }),
  ]);
  if (!contract && !isStandaloneBilling(billing)) throw new Error("Contrato da cobrança não encontrado");
  if (!client) throw new Error("Cliente da cobrança não encontrado");
  const opportunity = await getById<Opportunity>(COLLECTIONS.opportunities, contract?.opportunityId);
  return buildBillingMessageContext({ billing, contract, client, contacts, opportunity });
}

/** Versão pura (a varredura da régua já tem tudo carregado). */
export function buildBillingMessageContext(input: { billing: Billing; contract: Contract | null; client: Client; contacts: Contact[]; opportunity: Opportunity | null }): BillingMessageContext {
  const { billing, contract, client, contacts, opportunity } = input;
  const { contact, primary } = billingContacts({ contract: contract ?? {}, contacts });
  const mobile = billingMobile({ contract: contract ?? {}, client, contacts });
  const who = contact ?? mobile?.contact ?? primary;
  return {
    billing,
    contract,
    client,
    contact,
    primary,
    opportunity,
    contactName: who?.name ?? client.tradeName,
    phone: (mobile && displayPhone(mobile.to)) ?? contact?.whatsapp ?? contact?.phone ?? primary?.whatsapp ?? primary?.phone ?? client.whatsapp ?? client.phone,
    email: contact?.email ?? opportunity?.billingData?.email ?? primary?.email ?? client.email,
  };
}

/** O que as linhas do boleto leem da cobrança. */
type BoletoSource = Pick<Billing, "boleto" | "pix" | "paymentUrl"> & Partial<Pick<Billing, "status" | "provider" | "externalId" | "emissionProblems">>;

/**
 * Nosso número do boleto emitido pelo INTEROS cujo PDF vai às mensagens pelo portal do cliente (Bradesco 2b-2d-2b):
 * a mesma regra do «Abrir boleto (PDF)» do portal — boleto do banco em aberto, fora do "a conferir" e sem PDF anexado
 * (o anexado vence).
 */
export function generatedBoletoRef(b: BoletoSource): string | undefined {
  const ref = b.boleto?.nossoNumero;
  return !b.boleto?.pdfUrl && ref && PORTAL_BOLETO_REF_PATTERN.test(ref) && hasPrintableBoleto(b) ? ref : undefined;
}

/**
 * Linha do link do boleto numa mensagem ("" sem link): o PDF anexado ao boleto; o PDF do boleto emitido pelo INTEROS,
 * no portal (`generatedUrl`, gerado no envio); o link de pagamento do provedor.
 */
export function boletoLinkLine(b: BoletoSource, generatedUrl?: string | null): string {
  if (b.boleto?.pdfUrl) return `Boleto (PDF): ${b.boleto.pdfUrl}\n`;
  if (generatedUrl && generatedBoletoRef(b)) return `Boleto (PDF): ${generatedUrl}\n`;
  if (b.paymentUrl) return `Link de pagamento: ${b.paymentUrl}\n`;
  return "";
}

/**
 * Linhas com os dados do boleto/PIX registrados (vazio quando não há boleto). `linkMarker`: no boleto emitido pelo
 * INTEROS, a linha do PDF sai como `{linkBoleto}`, trocado no envio pelo link do portal (o texto vai à tela antes).
 */
export function boletoLines(b: BoletoSource, options: { linkMarker?: boolean } = {}): string[] {
  const lines: string[] = [];
  if (b.boleto?.linhaDigitavel) lines.push(`Linha digitável: ${b.boleto.linhaDigitavel}`);
  const link = options.linkMarker && generatedBoletoRef(b) ? "{linkBoleto}" : boletoLinkLine(b).trim();
  if (link) lines.push(link);
  if (b.pix?.copiaECola) lines.push(`PIX copia e cola: ${b.pix.copiaECola}`);
  return lines;
}

export function hasBoletoData(b: BoletoSource): boolean {
  return boletoLines(b).length > 0;
}

/**
 * Texto padrão da cobrança manual (o mesmo de antes; com `includeBoleto` acrescenta os dados registrados e, no boleto
 * emitido pelo INTEROS, o `{linkBoleto}` do PDF).
 */
export function defaultBillingMessage(ctx: Pick<BillingMessageContext, "billing" | "contactName" | "client">, options: { includeBoleto?: boolean; secondCopy?: boolean } = {}): string {
  const { billing } = ctx;
  const first = ctx.contactName !== ctx.client.tradeName ? `, ${ctx.contactName.split(" ")[0]}` : "";
  const lines = boletoLines(billing, { linkMarker: true });
  if (options.includeBoleto && lines.length > 0) {
    return [
      `Olá${first}! ${options.secondCopy ? "Segue a 2ª via do boleto" : "Segue o boleto"} da Intercert: ${inText(billing)} de ${formatCurrency(billing.amount)} com vencimento em ${formatDate(billing.dueDate)}.`,
      ...lines,
      "Qualquer dúvida, é só responder esta mensagem.",
    ].join("\n");
  }
  return `Olá${first}! Lembrete da Intercert: ${inText(billing)} de ${formatCurrency(billing.amount)} com vencimento em ${formatDate(billing.dueDate)}. Precisa da 2ª via do boleto ou da chave PIX?`;
}

/** Assunto do e-mail de cobrança. */
export function billingEmailSubject(ctx: Pick<BillingMessageContext, "billing" | "contract">, options: { includeBoleto?: boolean } = {}): string {
  return `${options.includeBoleto ? "Boleto" : "Cobrança"} ${billingLabel(ctx.billing)} · vencimento ${formatDate(ctx.billing.dueDate)} · ${billingOrigin(ctx.billing, ctx.contract)} — Intercert`;
}

export { fillPortalLink, portalLinkLine } from "@/domain/portal";

/**
 * Valores das variáveis de mensagem para a cobrança (modelos do WhatsApp): sem rótulos, só o dado. `linkBoleto`: o
 * link do PDF do boleto emitido pelo INTEROS, gerado no envio (o PDF anexado ao boleto vence).
 */
export function billingTemplateValues(ctx: Pick<BillingMessageContext, "billing" | "client" | "contactName">, options: { linkBoleto?: string } = {}): Record<string, string> {
  const b = ctx.billing;
  return {
    cliente: ctx.client.tradeName,
    contato: ctx.contactName.split(" ")[0] ?? ctx.contactName,
    valor: formatCurrency(b.amount),
    vencimento: formatDate(b.dueDate),
    parcela: inText(b),
    linhaDigitavel: b.boleto?.linhaDigitavel ?? "",
    linkBoleto: b.boleto?.pdfUrl || (generatedBoletoRef(b) ? options.linkBoleto : undefined) || b.paymentUrl || "",
  };
}

/**
 * Substitui as variáveis do texto de um marco da régua. Placeholder desconhecido fica vazio. `{linkPortal}`: sem
 * `options.linkPortal` o marcador é PRESERVADO para `sendBillingMessage` gerar o link no envio (um link novo por
 * mensagem); com `linkPortal: ""` (tarefa/notificação interna) some; com uma URL vira "Portal do cliente: <url>".
 * `{linkBoleto}` do boleto emitido pelo INTEROS: a mesma regra com `options.linkBoleto` (o link do PDF no portal); nos
 * outros boletos vira aqui mesmo a linha do PDF anexado ou do link de pagamento.
 */
export function renderBillingTemplate(template: string, ctx: Pick<BillingMessageContext, "billing" | "client" | "contactName">, options: { linkPortal?: string; linkBoleto?: string } = {}): string {
  const b = ctx.billing;
  const vars: Record<string, string> = {
    cliente: ctx.client.tradeName,
    contato: ctx.contactName.split(" ")[0] ?? ctx.contactName,
    valor: formatCurrency(b.amount),
    vencimento: formatDate(b.dueDate),
    parcela: inText(b),
    linhaDigitavel: b.boleto?.linhaDigitavel ? `Linha digitável: ${b.boleto.linhaDigitavel}\n` : "",
    // Boleto emitido pelo INTEROS (2b-2d-2b): preservado para o envio gerar o link do PDF no portal.
    linkBoleto: options.linkBoleto === undefined && generatedBoletoRef(b) ? "{linkBoleto}" : boletoLinkLine(b, options.linkBoleto),
    // Portal do cliente (D31): preservado para o envio gerar o link, ou resolvido aqui quando informado.
    linkPortal: options.linkPortal === undefined ? "{linkPortal}" : portalLinkLine(options.linkPortal),
  };
  return template
    .replace(/\{(\w+)\}/g, (_m, key: string) => vars[key] ?? "")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}
