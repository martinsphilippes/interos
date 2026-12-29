/**
 * Envio dos boletos pelo WhatsApp em lote (tela «Enviar boletos», docs/integracao-whatsapp.md). Puro: sem servidor.
 *
 * Duas vias, a mesma situação gravada na cobrança (`Billing.boletoSend`), para o mesmo boleto nunca sair duas vezes:
 * - "meta": o INTEROS envia pela API oficial, com o PDF e o botão que copia o código. Só modelo aprovado, dentro do
 *   limite diário da conta e em horário de gente acordada;
 * - "aparelho": abre a conversa no WhatsApp do aparelho com o texto pronto e a pessoa aperta enviar. O INTEROS nunca
 *   aperta por ela: os termos do WhatsApp proíbem envio automático fora da API oficial.
 */
import { formatCurrency, formatDate, toZonedDate } from "@/lib/format";
import { placeholderCount } from "./message-variables";
import type { Billing, BillingBoletoSend, BoletoSendStatus, Client, Contract, MessageTemplate } from "./types";

// ---------------------------------------------------------------------------
// Situação
// ---------------------------------------------------------------------------

/** "Enviando" há mais que isso: a execução morreu no meio. */
export const SENDING_STALE_MS = 10 * 60_000;
/** Conversa separada num aparelho e nunca aberta: volta para a lista. */
export const PREPARED_STALE_MS = 15 * 60_000;

export const BOLETO_SEND_LABELS: Record<BoletoSendStatus, string> = {
  na_fila: "Na fila",
  enviando: "Enviando",
  aberta: "Aberta no WhatsApp",
  enviada: "Enviado",
  entregue: "Entregue",
  lida: "Lido",
  falha: "Falhou",
};

/** Situações em que o boleto já saiu (ou não dá para mandar de novo sem repetir). */
const SENT: ReadonlySet<BoletoSendStatus> = new Set(["enviada", "entregue", "lida"]);
export const wasSent = (status: BoletoSendStatus | undefined): boolean => status !== undefined && SENT.has(status);

const RANK: Partial<Record<BoletoSendStatus, number>> = { enviando: 0, enviada: 1, entregue: 2, lida: 3, falha: 4 };

/** Aviso da Meta sobre uma mensagem já enviada: a situação só anda para a frente (os avisos chegam fora de ordem). */
export function advancedStatus(current: BoletoSendStatus, next: BoletoSendStatus): boolean {
  const from = RANK[current];
  const to = RANK[next];
  return from !== undefined && to !== undefined && to > from;
}

/** O envio registrado, se for do boleto atual da cobrança (boleto trocado = pode enviar o novo). */
export function currentSend(b: Pick<Billing, "boletoSend" | "boleto">): BillingBoletoSend | undefined {
  const send = b.boletoSend;
  return send && send.ref === b.boleto?.nossoNumero ? send : undefined;
}

/** A conversa foi separada num aparelho, ninguém abriu e já passou da hora: pode ser separada de novo. */
export function preparedStale(send: Pick<BillingBoletoSend, "status" | "openedAt" | "at">, nowMs: number): boolean {
  return send.status === "aberta" && !send.openedAt && nowMs - Date.parse(send.at) > PREPARED_STALE_MS;
}

/** Já há um envio deste boleto em andamento ou feito: não entra em outro. */
export function sendInProgressOrDone(send: BillingBoletoSend | undefined, nowMs: number): string | null {
  if (!send || send.status === "falha" || preparedStale(send, nowMs)) return null;
  switch (send.status) {
    case "na_fila":
    case "enviando":
      return "Já está na fila de envio pela Meta";
    case "aberta":
      return `Já está aberta no WhatsApp${send.byName ? ` por ${send.byName}` : ""}`;
    default:
      return "O boleto já foi enviado";
  }
}

// ---------------------------------------------------------------------------
// Quem pode receber
// ---------------------------------------------------------------------------

export type SendBlockKind = "boleto" | "paga" | "vencida" | "cancelada" | "optout" | "sem_celular";
export interface SendBlock {
  kind: SendBlockKind;
  text: string;
}

export interface SendCheckInput {
  billing: Pick<Billing, "status" | "dueDate">;
  /** Nosso número do boleto emitido pelo INTEROS e pronto para o cliente (`generatedBoletoRef`). */
  boletoRef: string | undefined;
  contract: Pick<Contract, "status"> | null | undefined;
  client: Pick<Client, "status" | "communicationOptOut"> | null | undefined;
  /** Celular do cliente (`billingMobile`). */
  mobile: string | undefined;
  /** Hoje (AAAA-MM-DD) no fuso da operação. */
  today: string;
}

/** O que impede de enviar o boleto agora; null = pode. Conferido de novo na hora de cada envio. */
export function boletoSendBlock(input: SendCheckInput): SendBlock | null {
  const { billing, contract, client, today } = input;
  if (billing.status === "paga") return { kind: "paga", text: "Já foi paga" };
  if (billing.status === "cancelada") return { kind: "cancelada", text: "Cobrança cancelada" };
  if (!client || !contract) return { kind: "cancelada", text: "Cliente ou contrato não encontrado" };
  if (contract.status === "cancelado" || client.status === "cancelado") return { kind: "cancelada", text: contract.status === "cancelado" ? "Contrato cancelado" : "Cliente cancelado" };
  if (!input.boletoRef) return { kind: "boleto", text: "Sem boleto pronto para enviar" };
  if (billing.status === "vencida" || billing.dueDate.slice(0, 10) < today) return { kind: "vencida", text: "Venceu antes do envio: cobre pela tela Cobranças" };
  if (client.communicationOptOut?.whatsapp) return { kind: "optout", text: "O cliente pediu para não receber WhatsApp" };
  if (!input.mobile) return { kind: "sem_celular", text: "Sem celular do cliente no cadastro" };
  return null;
}

/**
 * Onde a cobrança aparece na tela «Enviar boletos»: "enviar" (falta mandar), "fila" (pela Meta), "confirmar" (aberta no
 * aparelho e ninguém disse se enviou), "enviado", "falha" (dá para tentar de novo) e "impedido" (o que falta).
 */
export type SendGroup = "enviar" | "fila" | "confirmar" | "enviado" | "falha" | "impedido";

/** `viewer`: quem está olhando. A conversa que ela mesma separou e não chegou a abrir continua em "enviar". */
export function sendGroup(send: BillingBoletoSend | undefined, block: SendBlock | null, nowMs: number, viewer?: string): SendGroup {
  if (send && !preparedStale(send, nowMs)) {
    if (wasSent(send.status)) return "enviado";
    if (send.status === "na_fila" || send.status === "enviando") return "fila";
    if (send.status === "aberta" && (send.openedAt || send.by !== viewer)) return "confirmar";
    if (send.status === "falha" && !block) return "falha";
  }
  return block ? "impedido" : "enviar";
}

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "2027-01" → "janeiro/2027". */
export function competenceName(competence: string): string {
  const [year, month] = competence.split("-");
  const name = MONTHS[Number(month) - 1];
  return name && year ? `${name}/${year}` : competence;
}

/** O que o boleto cobra, para depois de "O boleto da…". */
export function boletoSubject(b: Pick<Billing, "type" | "competence">): string {
  switch (b.type) {
    case "mensalidade":
      return `mensalidade de ${competenceName(b.competence)}`;
    case "setup":
      return "adesão";
    case "hardware":
      return "compra de equipamentos";
    case "servico":
      return "prestação de serviço";
  }
}

/** Uma linha só, sem espaço repetido: a Meta recusa variável com quebra de linha, tabulação ou 4 espaços seguidos. */
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

/**
 * Nome do pagador como sai no boleto, sem os números que a Receita cola na razão social do MEI (o CNPJ na frente:
 * "49.087.154 JOAO…", ou o CPF no fim: "JOAO… 12345678901").
 */
export function boletoPayerName(client: Pick<Client, "legalName" | "tradeName">): string {
  const full = oneLine(client.legalName || client.tradeName || "");
  const clean = full.replace(/^\d{2}\.?\d{3}\.?\d{3}\s+/, "").replace(/\s+\d{11}$/, "");
  return (clean || full).slice(0, 120);
}

export interface Beneficiary {
  name: string;
  /** CNPJ formatado. */
  document: string;
}

/** Os 47 dígitos da linha digitável; "" quando não é uma linha completa. */
export function boletoLineDigits(b: Pick<Billing, "boleto">): string {
  const digits = (b.boleto?.linhaDigitavel ?? "").replace(/\D/g, "");
  return digits.length === 47 ? digits : "";
}

const HELLO = "Olá! Aqui é a Intercert.";
const checkLine = (b: Beneficiary) => `Confira antes de pagar: o beneficiário é ${b.name}, CNPJ ${b.document}.`;
const BYE = "Dúvidas? Responda esta mensagem.";

type SendBilling = Pick<Billing, "type" | "competence" | "amount" | "dueDate" | "boleto" | "pix">;

/** Os links que vão na mensagem: o PDF do boleto e o portal do cliente, onde cada código tem o botão de copiar. */
export interface BoletoLinks {
  pdf: string;
  portal: string;
}

/**
 * Texto da via do aparelho: tudo para pagar numa mensagem só, porque por ali não dá para mandar o PDF junto. Cada código
 * vai sozinho na linha dele.
 */
export function deviceBoletoText(b: SendBilling, client: Pick<Client, "legalName" | "tradeName">, beneficiary: Beneficiary, links: BoletoLinks | null): string {
  const pix = b.pix?.copiaECola?.trim();
  return [
    HELLO,
    "",
    `O boleto da ${boletoSubject(b)} de ${boletoPayerName(client)} já está disponível.`,
    "",
    `Valor: ${formatCurrency(b.amount)}`,
    `Vencimento: ${formatDate(b.dueDate)}`,
    ...(links ? ["", `Boleto em PDF: ${links.pdf}`] : []),
    "",
    "Código do boleto:",
    b.boleto?.linhaDigitavel?.trim() ?? "",
    ...(pix ? ["", "Pix copia e cola:", pix] : []),
    ...(links ? ["", `Para copiar com um toque, abra o portal do cliente: ${links.portal}`] : []),
    "",
    checkLine(beneficiary),
    "",
    BYE,
  ].join("\n");
}

/**
 * Conversa já com o número e o texto. "app": o WhatsApp instalado (não abre aba nova); "ios": o endereço que o Safari do
 * iPhone e do iPad entrega direto ao aplicativo (com o de "app", ele pergunta a cada conversa se pode abrir); "web": o
 * WhatsApp Web (uma aba nova por conversa). O texto só fica escrito: quem envia é a pessoa.
 */
export interface DeviceSendLinks {
  app: string;
  ios: string;
  web: string;
}

export function deviceSendLinks(to: string, text: string): DeviceSendLinks {
  const phone = to.replace(/\D/g, "");
  const message = `text=${encodeURIComponent(text)}`;
  return { app: `whatsapp://send?phone=${phone}&${message}`, ios: `https://wa.me/${phone}?${message}`, web: `https://web.whatsapp.com/send?phone=${phone}&${message}` };
}

// ---------------------------------------------------------------------------
// Modelos na Meta
// ---------------------------------------------------------------------------

/**
 * Dois modelos, os dois com o PDF no cabeçalho: "botao" tem o botão da Meta que copia o código do boleto; "codigo" leva
 * a linha digitável escrita, para o caso de a Meta não liberar o botão. Os dois vão à análise juntos, e a tela usa o do
 * botão assim que ele for aprovado.
 */
export type BoletoTemplateKind = "botao" | "codigo";
export const BOLETO_TEMPLATE_KINDS: readonly BoletoTemplateKind[] = ["botao", "codigo"];
export const BOLETO_TEMPLATE_LANGUAGE = "pt_BR";
const TEMPLATE_NAME = /^boleto_pdf_(botao|codigo)_v(\d{1,3})$/;
const PARAMS: Record<BoletoTemplateKind, number> = { botao: 4, codigo: 5 };

/** O modelo é dos boletos em lote? O nome diz qual e a versão (a Meta não deixa reaproveitar nome de modelo recusado). */
export function boletoTemplateOf(name: string): { kind: BoletoTemplateKind; version: number } | null {
  const m = TEMPLATE_NAME.exec(name);
  return m ? { kind: m[1] as BoletoTemplateKind, version: Number(m[2]) } : null;
}

type StoredTemplate = Pick<MessageTemplate, "name" | "status" | "body" | "header" | "rejectedReason">;

/** O modelo de cada tipo com a versão mais nova. */
export function latestBoletoTemplates<T extends StoredTemplate>(templates: readonly T[]): Partial<Record<BoletoTemplateKind, T>> {
  const out: Partial<Record<BoletoTemplateKind, T>> = {};
  for (const t of templates) {
    const id = boletoTemplateOf(t.name);
    if (id && (boletoTemplateOf(out[id.kind]?.name ?? "")?.version ?? 0) < id.version) out[id.kind] = t;
  }
  return out;
}

/** O modelo que sai agora: aprovado, com o PDF e com as variáveis que o INTEROS preenche; o do botão primeiro. */
export function sendableBoletoTemplate<T extends StoredTemplate>(templates: readonly T[]): { kind: BoletoTemplateKind; template: T } | null {
  for (const kind of BOLETO_TEMPLATE_KINDS) {
    const approved = templates
      .filter((t) => boletoTemplateOf(t.name)?.kind === kind && t.status === "aprovado" && t.header === "document" && placeholderCount(t.body) === PARAMS[kind])
      .sort((a, b) => boletoTemplateOf(b.name)!.version - boletoTemplateOf(a.name)!.version);
    if (approved[0]) return { kind, template: approved[0] };
  }
  return null;
}

/** Nome da próxima versão. */
export function nextBoletoTemplateName(kind: BoletoTemplateKind, templates: readonly Pick<MessageTemplate, "name">[]): string {
  const last = Math.max(0, ...templates.map((t) => boletoTemplateOf(t.name)).filter((id) => id?.kind === kind).map((id) => id!.version));
  return `boleto_pdf_${kind}_v${last + 1}`;
}

export function boletoTemplateBody(kind: BoletoTemplateKind, beneficiary: Beneficiary): string {
  return [
    HELLO,
    "",
    "O boleto da {{1}} de {{2}} já está disponível.",
    "",
    "Valor: {{3}}",
    "Vencimento: {{4}}",
    "",
    ...(kind === "botao"
      ? ["O PDF está nesta mensagem. Para pagar pelo celular, toque no botão para copiar o código do boleto e cole no aplicativo do seu banco."]
      : ["O PDF está nesta mensagem. Para pagar pelo celular, copie o código abaixo e cole no aplicativo do seu banco:", "{{5}}"]),
    "",
    checkLine(beneficiary),
    "",
    BYE,
  ].join("\n");
}

/** Valores de {{1}}, {{2}}… do modelo. */
export function boletoTemplateParams(kind: BoletoTemplateKind, b: SendBilling, client: Pick<Client, "legalName" | "tradeName">): string[] {
  const params = [boletoSubject(b), boletoPayerName(client), formatCurrency(b.amount), formatDate(b.dueDate)];
  return (kind === "codigo" ? [...params, b.boleto?.linhaDigitavel ?? ""] : params).map(oneLine);
}

/** Linha digitável de amostra da documentação da Meta (o modelo com o botão precisa de uma na criação). */
export const SAMPLE_BOLETO_LINE = "03399026944140000002628346101018898510000008848";

/** Dados inventados da amostra que vai à análise da Meta e da mensagem de teste: nenhum cliente de verdade. */
export const SAMPLE_BILLING: SendBilling = { type: "mensalidade", competence: "2027-01", amount: 150, dueDate: "2027-01-05T12:00:00.000Z", boleto: { linhaDigitavel: "03399.02694 41400.000026 28346.101018 8 98510000008848" }, pix: { copiaECola: "00020101021226780014BR.GOV.BCB.PIX2556exemplo.invalid/boleto-de-exemplo/nao-pagar5204000053039865406150.005802BR6304ABCD" } };
export const SAMPLE_CLIENT = { legalName: "CLIENTE DE EXEMPLO LTDA", tradeName: "Cliente de exemplo" };

// ---------------------------------------------------------------------------
// Limite diário e horário
// ---------------------------------------------------------------------------

/** Conta nova na Meta: 250 clientes diferentes por 24 h. É o que vale enquanto a Meta não informa outro. */
export const DEFAULT_DAILY_LIMIT = 250;

/** "TIER_250" → 250, "TIER_2K" → 2000, "TIER_UNLIMITED" → null (sem limite); texto que não se entende → 250. */
export function parseMessagingLimit(value: string | undefined | null): number | null {
  const text = (value ?? "").toUpperCase();
  if (text.includes("UNLIMITED")) return null;
  const m = /(\d+)(K)?$/.exec(text);
  const n = m ? Number(m[1]) * (m[2] ? 1000 : 1) : 0;
  return n > 0 ? n : DEFAULT_DAILY_LIMIT;
}

/**
 * Quantos clientes novos ainda cabem nas 24 h. Sobra uma folga para a Central: sem ela, o lote gastaria o dia inteiro e
 * ninguém conseguiria chamar um cliente por modelo.
 */
export function dailyRoom(limit: number | null, used: number): number {
  if (limit === null) return Number.POSITIVE_INFINITY;
  return Math.max(0, limit - Math.min(20, Math.ceil(limit * 0.04)) - used);
}

/** Em quantos dias saem `count` mensagens, começando com `room` hoje. */
export function daysToSend(count: number, limit: number | null, room: number): number {
  if (count <= 0) return 0;
  if (count <= room) return 1;
  const perDay = dailyRoom(limit, 0);
  return 1 + Math.ceil((count - room) / Math.max(1, perDay));
}

/** Horário em que a Meta envia: das 8h às 20h, no fuso da operação. */
export const SEND_HOURS = { from: 8, to: 20 } as const;

export function inSendHours(now: Date): boolean {
  const hour = toZonedDate(now).getHours();
  return hour >= SEND_HOURS.from && hour < SEND_HOURS.to;
}

// ---------------------------------------------------------------------------
// Recusas da Meta
// ---------------------------------------------------------------------------

/**
 * O que a recusa diz sobre a fila: "conta" (o número, o token, o cartão ou o modelo: as próximas também seriam
 * recusadas, a fila para), "ritmo" (rápido demais ou a Meta fora do ar: espera e tenta de novo), "cliente" (só esta
 * mensagem).
 */
export type RefusalKind = "conta" | "ritmo" | "cliente";

/** Limites de velocidade e indisponibilidade passageira (2, 131016, 131057, 133004). */
const PACE = new Set([2, 4, 80007, 130429, 131016, 131056, 131057, 133004]);
/** Token, permissão, bloqueio, cartão, número e limites da conta (0 a 131064) e o modelo: inexistente, contra a política, pausado, desativado. */
const ACCOUNT = new Set([0, 3, 10, 190, 368, 130497, 131005, 131030, 131031, 131037, 131042, 131045, 131048, 131064, 132000, 132001, 132007, 132015, 132016]);

export function refusalKind(code: number | undefined): RefusalKind {
  if (code === undefined) return "cliente";
  if (PACE.has(code)) return "ritmo";
  // 200 a 299: sem permissão. 133xxx: registro do número.
  return ACCOUNT.has(code) || (code >= 200 && code < 300) || (code >= 133000 && code < 134000) ? "conta" : "cliente";
}

/**
 * Falhas seguidas, de qualquer motivo, que param a fila: alguém precisa olhar antes de seguir. Pega também o dado
 * errado que se repete em todas (a recusa que parece ser só de um cliente).
 */
export const MAX_FAILURES_IN_A_ROW = 5;
