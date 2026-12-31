import "server-only";
/**
 * Envio dos boletos pelo WhatsApp em lote (tela «Enviar boletos»; regras puras em src/domain/boleto-send.ts). A situação
 * de cada envio fica na própria cobrança (`Billing.boletoSend`) e só muda em transação: duas pessoas, ou as duas vias,
 * nunca mandam o mesmo boleto.
 *
 * - Pela Meta: `queueBoletoSends` põe na fila e `runBoletoQueue` envia — logo depois da resposta da tela e a cada 5
 *   minutos no agendador da Central — até acabar o tempo da rodada, o limite diário da conta ou o horário (8h às 20h).
 *   O que sobra continua sozinho depois. Problema da conta (cartão, token, modelo, bloqueio) para a fila e avisa.
 * - Pelo WhatsApp do aparelho: `stepDeviceSends` separa as próximas conversas, com o texto e o link do PDF prontos, e
 *   guarda o que a pessoa diz que enviou. O INTEROS nunca aperta enviar por ela.
 * - `syncBoletoSends`: os avisos da Meta (entregue, lida, falhou) chegam à cobrança pelo webhook.
 */
import { randomUUID } from "node:crypto";
import { docdb, FieldValue } from "@/server/docdb";
import { col, createIfAbsent, getById, getManyByIds, newId, nowIso, orgQuery, txGetOwn } from "@/server/db";
import { BusinessError } from "@/server/auth/error-classes";
import { resolveDataScope } from "@/server/auth/scope";
import { emitEvent } from "@/server/events";
import { notify } from "@/server/notifications";
import { getDepartmentManager } from "@/server/workflow/service";
import { getWhatsappCredentials, isWhatsappConfigured, whatsappStop, whatsappStopKind } from "@/server/integrations/whatsapp-credentials";
import { sendOrRecord, type CommunicationStatusChange } from "@/server/integrations/communications";
import { checkWhatsappSending, createWhatsappTemplate, uploadTemplateSample, whatsappMessagingLimit } from "@/server/integrations/whatsapp-cloud";
import { listTemplates, META_STATUS, requireTemplateReview, syncTemplatesFromMeta, templateId, templateKeyOf } from "@/server/conversations/templates";
import { attachPortalLinkCommunication, createMessagePortalLink, revokePortalLink } from "@/server/portal/service";
import { billingNumbers, hasLandline, type BillingNumber } from "@/domain/billing-recipient";
import { boletoPrintModel, formatDocumentNumber } from "@/domain/boleto-print";
import { linhaDigitavelToBarcode, type BankCollectionSettings } from "@/domain/bradesco-cobranca";
import {
  advancedStatus,
  BOLETO_RESERVE_FOOTER,
  BOLETO_TEMPLATE_KINDS,
  BOLETO_TEMPLATE_LANGUAGE,
  boletoCopyCodes,
  boletoSendBlock,
  boletoTemplateOf,
  currentSend,
  dailyRoom,
  DEFAULT_DAILY_LIMIT,
  deviceSendLinks,
  inSendHours,
  boletoReview,
  latestBoletoTemplates,
  type BoletoReview,
  MAX_FAILURES_IN_A_ROW,
  nextBoletoTemplateName,
  parseMessagingLimit,
  refusalKind,
  SAMPLE_BILLING,
  SAMPLE_CLIENT,
  sendableBoletoTemplate,
  SEND_HOURS,
  sendGroup,
  sendInProgressOrDone,
  SENDING_STALE_MS,
  type Beneficiary,
  type BoletoTemplateKind,
  type DeviceSendLinks,
  type SendBilling,
  type SendBlock,
  type SendGroup,
  resendBusy,
  sendsBefore,
  withoutResend,
} from "@/domain/boleto-send";
import { boletoMetaBody, boletoMetaParams, boletoMetaText, boletoMetaTextProblem, boletoMetaValues, lastApprovedMetaText, normalizeBoletoMetaText, sampleBoletoMetaValues } from "@/domain/boleto-meta-text";
import { boletoText, boletoTextValues, DEFAULT_BOLETO_TEXT, sampleBoletoValues, type BoletoLinks, type BoletoTextValues } from "@/domain/boleto-text";
import { boletoTextFor, type BoletoMessageText } from "@/domain/boleto-variation";
import { fillTemplate } from "@/domain/message-variables";
import { displayPhone, mobileDigits, toInternationalDigits } from "@/domain/phone";
import { PORTAL_BOLETO_URL_MASK, PORTAL_URL_MASK, portalBoletoUrl } from "@/domain/portal";
import { whatsappStopText, type WhatsappStopKind } from "@/domain/whatsapp-health";
import {
  COLLECTIONS,
  type Billing,
  type BillingBoletoSend,
  type BoletoSendStatus,
  type Client,
  type Communication,
  type Contact,
  type Contract,
  type CurrentUser,
  type MessageTemplate,
  type Settings,
  type UserRef,
} from "@/domain/types";
import { dateKey } from "@/lib/format";
import { assertBillingsAccess, visibleContractIds } from "./access";
import { currentBoletoMetaText, currentBoletoText, saveBoletoMetaText, type CurrentBoletoMetaText, type CurrentBoletoText } from "./boleto-message";
import { billingBoletoPdf, productionCollection, renderBoletoPdf } from "./boleto-pdf";
import { billingLabel, generatedBoletoRef } from "./billing-message";
import { SYSTEM_ACTOR } from "./billing";
import { billingNumber, billingScopeKey, isStandaloneBilling } from "@/domain/standalone-billing";

const BILLING = COLLECTIONS.billing;
const PAGE = "/financeiro/cobrancas/enviar";
/** Envios ao mesmo tempo pela Meta: cada um leva 1 a 2 s (PDF, arquivo e mensagem). */
const CONCURRENCY = 4;
/** Cobranças lidas por vez durante a rodada: os dados de cada uma têm poucos segundos quando ela sai. */
const BLOCK = 40;
/** Vezes que a mesma mensagem volta para a fila porque a Meta pediu para ir mais devagar. */
const MAX_PACE_RETRIES = 5;
/** Muitas mensagens para este número: espera só ele, os outros seguem. */
const SAME_NUMBER_TOO_FAST = 131056;

const actorOf = (user: Pick<CurrentUser, "id" | "name">): UserRef => ({ id: user.id, name: user.name });
const toBilling = (id: string, data: unknown) => ({ ...(data as Omit<Billing, "id">), id }) as Billing;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);

// ---------------------------------------------------------------------------
// Situação do envio na cobrança
// ---------------------------------------------------------------------------

/** Relê a cobrança numa transação e grava a nova situação (null apaga; undefined não mexe). Devolve se gravou. */
async function changeSend(billingId: string, decide: (current: Billing) => BillingBoletoSend | null | undefined): Promise<boolean> {
  const ref = col(BILLING).doc(billingId);
  return docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, ref);
    if (!snap) return false;
    const next = decide(toBilling(billingId, snap.data()));
    if (next === undefined) return false;
    tx.update(ref, { boletoSend: next ?? FieldValue.delete(), updatedAt: nowIso() });
    return true;
  });
}

/** Muda o envio só se ele ainda é este (mesma tentativa) e está nesta situação. */
function changeAttempt(billingId: string, communicationId: string, from: BoletoSendStatus, next: (send: BillingBoletoSend) => BillingBoletoSend | null): Promise<boolean> {
  return changeSend(billingId, ({ boletoSend: send }) => (send?.communicationId === communicationId && send.status === from ? next(send) : undefined));
}

/** Volta para a fila: a próxima vez é outra tentativa, com outra comunicação. */
const backToQueue = (send: BillingBoletoSend): BillingBoletoSend => ({ ...send, status: "na_fila", at: nowIso(), communicationId: undefined, error: undefined });
const failed = (send: BillingBoletoSend, error: string, uncertain = false): BillingBoletoSend => ({ ...send, status: "falha", at: nowIso(), error, ...(uncertain ? { uncertain } : {}) });

/**
 * Boleto enviado fora do lote («Enviar boleto» da cobrança, régua): fica marcado aqui para o lote não mandar de novo.
 * Não mexe num envio do lote em andamento nem no que já saiu.
 */
export async function markBoletoSent(billing: Billing, input: { via: BillingBoletoSend["via"]; to?: string; communicationId: string; actor: UserRef }): Promise<void> {
  await changeSend(billing.id, (b) => {
    const ref = generatedBoletoRef(b);
    const send = currentSend(b);
    if (!ref || sendInProgressOrDone(send, Date.now())) return undefined;
    return { via: input.via, status: "enviada", ref, at: nowIso(), by: input.actor.id, byName: input.actor.name, to: toInternationalDigits(input.to) || undefined, attempt: (send?.attempt ?? 0) + 1, communicationId: input.communicationId };
  });
}

// ---------------------------------------------------------------------------
// Quem recebe
// ---------------------------------------------------------------------------

/** O que a lista e a conferência leem da cobrança. */
const BILLING_FIELDS = ["organizationId", "clientId", "contractId", "reference", "description", "type", "installment", "competence", "amount", "dueDate", "status", "provider", "externalId", "boleto", "emissionProblems", "boletoSend", "carne"];
const CONTRACT_FIELDS = ["clientId", "number", "status", "contactId", "sellerId", "ownerId", "opportunityId"];
const CLIENT_FIELDS = ["legalName", "tradeName", "status", "communicationOptOut", "whatsapp", "whatsapp2", "phone"];
const CONTACT_FIELDS = ["clientId", "name", "role", "phone", "whatsapp", "isPrimary"];

/** Muitos: a coleção inteira só com os campos usados pesa menos que os documentos completos de cada um. */
async function readMany<T extends Contract | Client>(name: typeof COLLECTIONS.contracts | typeof COLLECTIONS.clients, fields: string[], ids: (string | undefined)[]): Promise<Map<string, T>> {
  if (ids.length <= 2 * BLOCK) return getManyByIds<T>(name, ids);
  const snap = await orgQuery(name).select(...fields).get();
  return new Map(snap.docs.map((d) => [d.id, { ...d.data(), id: d.id } as unknown as T]));
}

interface SendContext {
  billing: Billing;
  contract?: Contract;
  client?: Client;
  /** Os números do cliente; o primeiro é o do envio normal (`mobile`). */
  numbers: BillingNumber<Contact>[];
  mobile: BillingNumber<Contact> | null;
  block: SendBlock | null;
}

async function sendContexts(billings: Billing[], now: Date): Promise<SendContext[]> {
  const clientIds = [...new Set(billings.map((b) => b.clientId))];
  if (clientIds.length === 0) return [];
  const [settings, contracts, clients, people] = await Promise.all([
    productionCollection(),
    readMany<Contract>(COLLECTIONS.contracts, CONTRACT_FIELDS, billings.map((b) => b.contractId)),
    readMany<Client>(COLLECTIONS.clients, CLIENT_FIELDS, clientIds),
    orgQuery(COLLECTIONS.contacts, clientIds.length > 2 * BLOCK ? [] : [["clientId", "in", clientIds]]).select(...CONTACT_FIELDS).get(),
  ]);
  const contacts = new Map<string, Contact[]>();
  for (const d of people.docs) {
    const c = { ...d.data(), id: d.id } as unknown as Contact;
    contacts.set(c.clientId, [...(contacts.get(c.clientId) ?? []), c]);
  }
  const today = dateKey(now);
  return billings.map((billing) => {
    const contract = contracts.get(billing.contractId ?? "");
    const client = clients.get(billing.clientId);
    const numbers = client && (contract || isStandaloneBilling(billing)) ? billingNumbers<Contact>({ contract: contract ?? {}, client, contacts: contacts.get(billing.clientId) ?? [] }) : [];
    const mobile = numbers[0] ?? null;
    const block = boletoSendBlock({ billing, boletoRef: generatedBoletoRef(billing), contract, standalone: isStandaloneBilling(billing), client, mobile: mobile?.to, landline: Boolean(client && hasLandline({ client, contacts: contacts.get(billing.clientId) ?? [] })), today });
    return { billing, contract, client, numbers, mobile, block: block ?? printBlock(billing, contract, client!, settings) };
  });
}

/** A conferência que o PDF faz (boleto gravado × cobrança × conta do banco), antes de qualquer mensagem sair. */
function printBlock(billing: Billing, contract: Contract | undefined, client: Client, settings: BankCollectionSettings | undefined): SendBlock | null {
  const print = boletoPrintModel({ billing, billingLabel: billingLabel(billing), contractNumber: billingNumber(billing, contract), client, settings });
  return print.ok ? null : { kind: "boleto", text: print.problems.join(". ") };
}

/** As cobranças pedidas pela tela, na ordem pedida, todas no escopo da pessoa. */
async function contextsFor(user: CurrentUser, ids: string[], now: Date): Promise<SendContext[]> {
  const billings = await getManyByIds<Billing>(BILLING, ids);
  const contexts = await sendContexts([...new Set(ids)].flatMap((id) => billings.get(id) ?? []), now);
  await assertBillingsAccess(user, contexts.map((c) => c.billing), contexts.flatMap((c) => c.contract ?? []), "financeiro.cobrancas");
  return contexts;
}

/** Só as cobranças que a pessoa alcança (o resto some, sem erro). */
async function inScope(user: CurrentUser, contexts: SendContext[]): Promise<SendContext[]> {
  const visible = await visibleContractIds(await resolveDataScope(user, "financeiro.cobrancas"), contexts.flatMap((c) => c.contract ?? []));
  const alive = contexts.filter((c) => c.contract || isStandaloneBilling(c.billing));
  return visible ? alive.filter((c) => visible.has(billingScopeKey(c.billing))) : alive;
}

const NUMBER_GONE = "O número escolhido não está mais no cadastro do cliente";

/** Quem recebe este envio: o número que alguém escolheu ou, sem escolha, o do cadastro. */
function recipientOf({ billing, numbers, mobile }: SendContext): BillingNumber<Contact> | null {
  const send = currentSend(billing);
  return send?.chosen ? (numbers.find((n) => n.to === send.to) ?? null) : mobile;
}

const clientName = (c: Pick<Client, "tradeName" | "legalName"> | undefined) => c?.tradeName || c?.legalName || "Cliente";

/** Beneficiário das mensagens: o do contrato de cobrança do Bradesco, o mesmo que sai no boleto. */
async function boletoBeneficiary(): Promise<Beneficiary | null> {
  const settings = await productionCollection();
  const name = settings?.beneficiaryName?.trim();
  return settings && name ? { name, document: formatDocumentNumber(settings.beneficiaryDocument) } : null;
}

async function requireBeneficiary(): Promise<Beneficiary> {
  const beneficiary = await boletoBeneficiary();
  if (!beneficiary) throw new BusinessError("Informe a razão social e o CNPJ do beneficiário em Administração › Integrações › Bradesco: eles vão na mensagem do boleto");
  return beneficiary;
}

/** O texto da Meta em uso e os modelos que já foram para ela. */
interface MetaMessage {
  text: string;
  templates: MessageTemplate[];
}

async function metaMessage(): Promise<MetaMessage> {
  const [{ text }, templates] = await Promise.all([currentBoletoMetaText(), listTemplates()]);
  return { text, templates };
}

/** O modelo aprovado com o texto em uso; o dos botões só serve para boleto que tem o que copiar. */
const readyTemplate = ({ text, templates }: MetaMessage, billing: Pick<Billing, "boleto" | "pix"> = SAMPLE_BILLING) =>
  sendableBoletoTemplate(templates, boletoMetaBody(text), boletoCopyCodes(billing) ? BOLETO_TEMPLATE_KINDS : ["codigo"]);

// ---------------------------------------------------------------------------
// Estado da fila (setting `envio_boletos`)
// ---------------------------------------------------------------------------

const QUEUE_SETTING = "envio_boletos";
const QUEUE_DOC = `setting_${QUEUE_SETTING}`;

interface QueueState {
  /** Parada por alguém ou, com `error`, por um problema da conta. */
  paused?: { reason: string; at: string; byName?: string; error?: boolean } | null;
  /** Rodada em andamento: uma por vez. */
  lease?: { id: string; until: string } | null;
  /** Limite diário que a Meta informou. */
  limit?: { tier: string; at: string };
  lastRun?: { at: string; sent: number; failed: number; note: string };
  /** Desde que a fila começou: vira o aviso do fim. */
  progress?: { sent: number; failed: number; by: string[] };
}

async function queueState(): Promise<QueueState> {
  return ((await getById<Settings>(COLLECTIONS.settings, QUEUE_DOC))?.value ?? {}) as QueueState;
}

/** Muda o estado da fila com ele travado; undefined não grava. Devolve se gravou. */
async function changeQueue(decide: (state: QueueState) => QueueState | undefined): Promise<boolean> {
  await createIfAbsent<Settings>(COLLECTIONS.settings, QUEUE_DOC, { key: QUEUE_SETTING, value: {}, description: "Fila de envio dos boletos pelo WhatsApp." });
  const ref = col(COLLECTIONS.settings).doc(QUEUE_DOC);
  return docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, ref);
    const next = decide((snap?.get("value") ?? {}) as QueueState);
    if (!next) return false;
    tx.update(ref, { value: next, updatedAt: nowIso() });
    return true;
  });
}

/** Para a fila por um problema que vale para todas as mensagens e avisa o Financeiro e quem mandou enviar. */
async function stopQueue(reason: string, by: string[]): Promise<void> {
  const at = nowIso();
  const stopped = await changeQueue((s) => (s.paused ? undefined : { ...s, paused: { reason, at, error: true } }));
  if (!stopped) return;
  const manager = await getDepartmentManager("financeiro");
  await notify({ userIds: [manager?.id ?? "", ...by], kind: "critica", title: "O envio dos boletos parou", body: reason, href: PAGE, key: `envio_boletos_parou_${at}` });
}

export async function pauseBoletoQueue(actor: UserRef): Promise<void> {
  await changeQueue((s) => (s.paused ? undefined : { ...s, paused: { reason: "Pausado", at: nowIso(), byName: actor.name } }));
}

/** Quem continua costuma ter acabado de resolver: a Meta é consultada na hora. Devolve o que ainda segura a fila. */
export async function resumeBoletoQueue(): Promise<WhatsappStopKind | undefined> {
  const stop = await checkWhatsappSending(true);
  await changeQueue((s) => (s.paused ? { ...s, paused: null } : undefined));
  return stop;
}

/** Cobranças numa destas situações do envio, só com os campos da conferência. */
async function billingsBySend(...status: BoletoSendStatus[]): Promise<Billing[]> {
  const snap = await orgQuery(BILLING, [["boletoSend.status", "in", status]]).select(...BILLING_FIELDS).get();
  return snap.docs.map((d) => toBilling(d.id, d.data()));
}

/** Celulares que receberam modelo pela Meta nas últimas 24 h: é o que conta no limite diário da conta. */
async function numbersLast24h(now: Date): Promise<Set<string>> {
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const snap = await orgQuery(COLLECTIONS.communications, [["channel", "==", "whatsapp"], ["direction", "==", "saida"], ["provider", "==", "meta"]])
    .where("createdAt", ">=", since)
    .select("address", "templateKey", "status")
    .get();
  const sent = snap.docs.map((d) => d.data() as Partial<Communication>).filter((c) => c.templateKey?.startsWith("modelo:") && c.status !== "falha");
  return new Set(sent.map((c) => toInternationalDigits(c.address)).filter(Boolean));
}

/** Limite diário da conta, relido da Meta a cada hora; sem resposta dela, vale o último (ou o de conta nova). */
async function readDailyLimit(state: QueueState, now: Date): Promise<number | null> {
  if (state.limit && now.getTime() - Date.parse(state.limit.at) < 3600_000) return parseMessagingLimit(state.limit.tier);
  const read = await whatsappMessagingLimit();
  if (!read.ok) return state.limit ? parseMessagingLimit(state.limit.tier) : DEFAULT_DAILY_LIMIT;
  await changeQueue((s) => ({ ...s, limit: { tier: read.tier, at: now.toISOString() } }));
  return parseMessagingLimit(read.tier);
}

// ---------------------------------------------------------------------------
// Via 1: pela Meta
// ---------------------------------------------------------------------------

export interface QueueResult {
  queued: number;
  /** O que ficou de fora e por quê. */
  refused: { id: string; text: string }[];
}

/** Pergunta à Meta na hora: com o envio parado, ela recusaria todos. Diz antes, com o que fazer. */
async function requireSending(): Promise<void> {
  const stop = await checkWhatsappSending();
  if (stop) throw new BusinessError(whatsappStopText(stop));
}

/**
 * Põe na fila os boletos que podem sair; o resto volta com o motivo. Com `chosen` (número por cobrança), cada boleto vai
 * para o número escolhido, mesmo que já tenha sido enviado; o número tem de ser do cadastro do cliente.
 */
export async function queueBoletoSends(user: CurrentUser, ids: string[], now: Date = new Date(), chosen?: ReadonlyMap<string, string>): Promise<QueueResult> {
  if (!isWhatsappConfigured(await getWhatsappCredentials())) throw new BusinessError("O WhatsApp da Meta ainda não está ligado");
  if (!readyTemplate(await metaMessage())) throw new BusinessError("A mensagem dos boletos ainda não foi aprovada pela Meta");
  await requireSending();
  const contexts = await contextsFor(user, ids, now);
  const nowMs = now.getTime();
  const busy = chosen ? resendBusy : sendInProgressOrDone;
  const refused: QueueResult["refused"] = [];
  const ready = contexts.filter((c) => {
    const to = chosen?.get(c.billing.id);
    const text = busy(currentSend(c.billing), nowMs) ?? c.block?.text ?? (chosen && !c.numbers.some((n) => n.to === to) ? NUMBER_GONE : undefined);
    if (text) refused.push({ id: c.billing.id, text });
    return !text;
  });
  const actor = actorOf(user);
  let queued = 0;
  for (let i = 0; i < ready.length; i += 100) {
    const refs = ready.slice(i, i + 100).map((c) => col(BILLING).doc(c.billing.id));
    queued += await docdb.runTransaction(async (tx) => {
      const at = now.toISOString();
      let n = 0;
      for (const snap of await tx.getAll(...refs)) {
        const b = toBilling(snap.id, snap.data() ?? {});
        const ref = generatedBoletoRef(b);
        const send = currentSend(b);
        if (b.status !== "aberta" || !ref || busy(send, nowMs)) continue;
        const queue = { via: "meta", status: "na_fila", ref, at, by: actor.id, byName: actor.name } as const;
        const next: BillingBoletoSend = chosen ? { ...queue, attempt: 0, to: chosen.get(b.id), chosen: true, before: sendsBefore(send) } : { ...queue, attempt: send?.attempt ?? 0, before: send?.before };
        tx.update(snap.ref, { boletoSend: next, updatedAt: at });
        n += 1;
      }
      return n;
    });
  }
  if (queued > 0) {
    await emitEvent({ type: "note.added", actor, title: `${queued} boleto(s) na fila de envio pelo WhatsApp${chosen ? " para o número escolhido" : ""}`, department: "financeiro", payload: { boletoSend: "na_fila", count: queued }, timeline: false });
  }
  return { queued, refused };
}

/** Devolve para «a enviar» (ou para o envio de antes, se era um reenvio) o que espera na fila ou falhou (sem `ids`: a fila inteira que a pessoa alcança). */
export async function returnBoletoSends(user: CurrentUser, ids?: string[]): Promise<number> {
  const from: BoletoSendStatus[] = ids ? ["na_fila", "falha"] : ["na_fila"];
  const found = (await billingsBySend(...from)).filter((b) => !ids || ids.includes(b.id));
  const contexts = await inScope(user, await sendContexts(found, new Date()));
  let out = 0;
  for (let i = 0; i < contexts.length; i += 20) {
    const done = await Promise.all(contexts.slice(i, i + 20).map((c) => changeSend(c.billing.id, ({ boletoSend: send }) => (send && from.includes(send.status) ? withoutResend(send) : undefined))));
    out += done.filter(Boolean).length;
  }
  if (out > 0) await emitEvent({ type: "note.added", actor: actorOf(user), title: `${out} boleto(s) de volta para a lista de envio pelo WhatsApp`, department: "financeiro", payload: { boletoSend: "a_enviar", count: out }, timeline: false });
  return out;
}

/** Envios que uma rodada interrompida deixou no meio: a comunicação de cada um diz o que aconteceu. */
async function recoverInterrupted(now: Date): Promise<void> {
  for (const b of await billingsBySend("enviando")) {
    const send = b.boletoSend!;
    if (now.getTime() - Date.parse(send.at) < SENDING_STALE_MS || !send.communicationId) continue;
    const c = await getById<Communication>(COLLECTIONS.communications, send.communicationId);
    await changeAttempt(b.id, send.communicationId, "enviando", (s) => {
      if (!c) return backToQueue(s);
      if (c.status === "enviada" || c.status === "entregue" || c.status === "lida") return { ...s, status: c.status, at: nowIso() };
      if (c.status === "falha") return failed(s, c.error ?? "A Meta recusou a mensagem");
      return failed(s, "O envio foi interrompido: não dá para saber se a mensagem saiu", true);
    });
  }
}

/** O que segura a fila agora; null = pode enviar. */
async function queueHold(state: QueueState, message: MetaMessage, now: Date): Promise<string | null> {
  const whatsapp = await getWhatsappCredentials();
  if (!isWhatsappConfigured(whatsapp)) return "WhatsApp da Meta desligado";
  if (state.paused) return state.paused.reason;
  const stop = whatsappStop(whatsapp, true);
  if (stop) return stop;
  if (!readyTemplate(message)) return "A mensagem dos boletos não está aprovada na Meta";
  if (!inSendHours(now)) return `Fora do horário de envio (${SEND_HOURS.from}h às ${SEND_HOURS.to}h)`;
  return null;
}

/**
 * Envia a fila até o prazo (`budgetMs`), uma rodada por vez. Cada boleto é reservado numa transação antes de ir à Meta,
 * e a comunicação dele nasce antes do envio: se a rodada morrer no meio, a próxima sabe o que já saiu.
 */
export async function runBoletoQueue(budgetMs: number, now: Date = new Date()): Promise<string> {
  const started = Date.now();
  await recoverInterrupted(now);
  const waiting = await billingsBySend("na_fila");
  if (waiting.length === 0) return "nada na fila";
  // O texto e os modelos são lidos juntos e valem até o fim da rodada: quem editar no meio não mistura os dois.
  const message = await metaMessage();
  const state = await queueState();
  const hold = await queueHold(state, message, now);
  if (hold) return `${waiting.length} na fila · ${hold}`;
  const leaseId = randomUUID();
  const until = new Date(now.getTime() + budgetMs + 90_000).toISOString();
  const leased = await changeQueue((s) => (s.paused || (s.lease && s.lease.until > now.toISOString()) ? undefined : { ...s, lease: { id: leaseId, until } }));
  if (!leased) return "outra rodada está enviando";

  const run = { sent: 0, failed: 0, inARow: 0, note: "", stop: false, crash: undefined as unknown };
  const people = new Set<string>();
  try {
    const [limit, used, beneficiary] = await Promise.all([readDailyLimit(state, now), numbersLast24h(now), requireBeneficiary()]);
    const sendOne = async (found: SendContext) => {
      const ctx = { ...found, mobile: recipientOf(found) };
      const { billing: b, client, mobile } = ctx;
      const queuedBy: UserRef = { id: b.boletoSend!.by, name: b.boletoSend!.byName ?? SYSTEM_ACTOR.name };
      people.add(queuedBy.id);
      if (ctx.block || !client || !mobile) {
        // Paga ou cancelada enquanto esperava: sai da fila sem virar falha.
        const gone = ctx.block?.kind === "paga" || ctx.block?.kind === "cancelada";
        const left = await changeSend(b.id, ({ boletoSend: send }) => (send?.status === "na_fila" ? (gone ? withoutResend(send) : failed(send, ctx.block?.text ?? (send.chosen ? NUMBER_GONE : "Sem celular do cliente no cadastro"))) : undefined));
        if (left && !gone) run.failed += 1;
        return;
      }
      if (!used.has(mobile.to)) {
        if (dailyRoom(limit, used.size) <= 0) return void (run.note = "Limite diário da Meta atingido: continua quando abrir espaço");
        used.add(mobile.to);
      }
      const communicationId = newId(COLLECTIONS.communications);
      let full: Billing | undefined;
      const claimed = await changeSend(b.id, (current) => {
        const send = currentSend(current);
        if (send?.status !== "na_fila" || current.status !== "aberta" || !generatedBoletoRef(current)) return undefined;
        // Tiraram da fila e escolheram outro número com a rodada andando: a próxima lê o número certo.
        if (send.chosen !== b.boletoSend!.chosen || (send.chosen && send.to !== mobile.to)) return undefined;
        full = current;
        return { ...send, status: "enviando", at: nowIso(), to: mobile.to, attempt: send.attempt + 1, communicationId };
      });
      if (!claimed || !full) return;
      const fail = async (error: string, uncertain = false) => {
        await changeAttempt(b.id, communicationId, "enviando", (s) => failed(s, error, uncertain));
        run.failed += 1;
        run.inARow += 1;
        if (run.inARow < MAX_FAILURES_IN_A_ROW || run.stop) return;
        run.stop = true;
        run.note = `${MAX_FAILURES_IN_A_ROW} falhas seguidas`;
        await stopQueue(`${MAX_FAILURES_IN_A_ROW} envios falharam seguidos. O último: ${error}`, [...people]);
      };

      let document: { bytes: Uint8Array<ArrayBuffer>; filename: string };
      try {
        const pdf = await billingBoletoPdf(full);
        document = { bytes: new Uint8Array(pdf.buffer), filename: pdf.fileName };
      } catch (error) {
        return fail(errorText(error));
      }
      const ready = readyTemplate(message, full);
      if (!ready) return fail("Boleto sem Pix para copiar: só sai quando a Meta aprovar a mensagem sem botões");
      const link = message.text.includes("{linkPortal}") ? await createMessagePortalLink({ clientId: client.id, contractId: b.contractId, label: `Boleto · ${billingLabel(b)}`, communicationId }, queuedBy) : undefined;
      if (link === null) return fail("Não foi possível gerar o link do portal do cliente");
      const values = boletoMetaValues({ billing: full, client, contactName: mobile.contact?.name, beneficiary, portalUrl: link?.url ?? "" });
      const sent = await sendOrRecord({
        id: communicationId,
        channel: "whatsapp",
        to: mobile.to,
        ...templateMessage(ready, message.text, values, full, document),
        clientId: client.id,
        contactId: mobile.contact?.id,
        entity: { type: "billing", id: b.id },
        actor: queuedBy,
        whenNotConnected: "nao_enviada",
      });
      if (sent.delivery === "enviada") {
        await changeAttempt(b.id, communicationId, "enviando", (s) => ({ ...s, status: "enviada", at: nowIso() }));
        run.sent += 1;
        run.inARow = 0;
        await recordSent(ctx, sent.communication, queuedBy, { linkId: link?.linkId });
        return;
      }
      if (!sent.unanswered) await discardLink(link?.linkId);
      const error = sent.error ?? "A mensagem não saiu";
      const refusal = sent.retryable ? "ritmo" : refusalKind(sent.errorCode);
      if (refusal === "cliente") return fail(sent.unanswered ? `${error} Não dá para saber se a mensagem saiu.` : error, sent.unanswered);
      if (refusal === "ritmo" && b.boletoSend!.attempt + 1 >= MAX_PACE_RETRIES) return fail(error);
      await changeAttempt(b.id, communicationId, "enviando", backToQueue);
      if (sent.errorCode === SAME_NUMBER_TOO_FAST) return;
      run.stop = true;
      run.note = error;
      if (refusal === "conta") await stopQueue(error, [...people]);
    };

    waiting.sort((a, b) => (a.dueDate === b.dueDate ? a.boletoSend!.at.localeCompare(b.boletoSend!.at) || a.id.localeCompare(b.id) : a.dueDate.localeCompare(b.dueDate)));
    const over = () => run.stop || Date.now() - started >= budgetMs;
    for (let i = 0; i < waiting.length && !over(); i += BLOCK) {
      // «Pausar» vale na hora: relido a cada bloco.
      if (i > 0 && (await queueState()).paused) break;
      const contexts = await sendContexts(waiting.slice(i, i + BLOCK), now);
      const worker = async () => {
        for (let ctx = contexts.shift(); ctx && !over(); ctx = contexts.shift()) {
          try {
            await sendOne(ctx);
          } catch (error) {
            run.crash ??= error;
            run.stop = true;
          }
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    }
  } finally {
    await finishRun(leaseId, run, [...people], now);
  }
  if (run.crash) throw run.crash;
  return [`${run.sent} enviado(s)`, run.failed > 0 ? `${run.failed} falha(s)` : "", run.note].filter(Boolean).join(" · ");
}

/** Fecha a rodada; quando a fila esvazia, avisa quem mandou enviar com o total. */
async function finishRun(leaseId: string, run: { sent: number; failed: number; note: string }, people: string[], now: Date): Promise<void> {
  const left = (await billingsBySend("na_fila", "enviando")).length;
  let done: NonNullable<QueueState["progress"]> | undefined;
  await changeQueue((s) => {
    const progress = { sent: (s.progress?.sent ?? 0) + run.sent, failed: (s.progress?.failed ?? 0) + run.failed, by: [...new Set([...(s.progress?.by ?? []), ...people])] };
    if (left === 0) done = progress;
    return {
      ...s,
      lease: s.lease?.id === leaseId ? null : s.lease,
      lastRun: { at: now.toISOString(), sent: run.sent, failed: run.failed, note: run.note },
      progress: left === 0 ? undefined : progress,
    };
  });
  if (!done || done.sent + done.failed === 0) return;
  await notify({
    userIds: done.by,
    kind: done.failed > 0 ? "atencao" : "informativa",
    title: "Envio dos boletos terminado",
    body: `${done.sent} enviado(s) pelo WhatsApp${done.failed > 0 ? ` e ${done.failed} que falharam: veja o motivo de cada um` : ""}.`,
    href: PAGE,
    key: `envio_boletos_fim_${now.toISOString()}`,
  });
}

/** Evento do envio (histórico do cliente e último contato), igual ao de «Enviar boleto». */
async function recordSent(ctx: SendContext, communication: Communication, actor: UserRef, extra: { manual?: boolean; linkId?: string } = {}): Promise<void> {
  const { billing: b, contract } = ctx;
  await emitEvent({
    type: "whatsapp.message.sent",
    actor,
    clientId: b.clientId,
    entity: { type: "billing", id: b.id },
    title: `Boleto enviado ${extra.manual ? "manualmente " : ""}por WhatsApp para ${ctx.mobile?.name ?? clientName(ctx.client)} (${billingLabel(b)}${contract ? ` do contrato ${contract.number}` : isStandaloneBilling(b) ? ` · ${billingNumber(b, contract)}` : ""})`,
    description: communication.body,
    department: "financeiro",
    payload: { billingId: b.id, contractId: b.contractId, to: communication.address, channel: "whatsapp", communicationId: communication.id, manual: Boolean(extra.manual), delivered: !extra.manual, includeBoleto: true, batch: true, templateKey: communication.templateKey ?? null, ...(extra.linkId ? { portalLinkId: extra.linkId } : {}) },
  });
}

/**
 * Avisos da Meta sobre as mensagens dos boletos (webhook). A recusa costuma chegar por aqui, depois de a Meta aceitar o
 * pedido: número sem WhatsApp vira falha do cliente; problema da conta devolve à fila e para tudo.
 */
export async function syncBoletoSends(changes: CommunicationStatusChange[]): Promise<void> {
  for (const change of changes) {
    const status = change.status;
    if (change.entityType !== "billing" || !change.entityId || (status !== "enviada" && status !== "entregue" && status !== "lida" && status !== "falha")) continue;
    const refusal = status === "falha" ? refusalKind(change.errorCode) : undefined;
    let by: string | undefined;
    const moved = await changeSend(change.entityId, ({ boletoSend: send }) => {
      if (send?.before?.some((s) => s.communicationId === change.communicationId && advancedStatus(s.status, status))) {
        // Aviso de um envio anterior: o de agora segue como está.
        return { ...send, before: send.before.map((s) => (s.communicationId === change.communicationId ? { ...s, status, at: change.at, ...(status === "falha" ? { error: change.error ?? "A Meta não entregou a mensagem" } : {}) } : s)) };
      }
      if (!send || send.communicationId !== change.communicationId || !advancedStatus(send.status, status)) return undefined;
      by = send.by;
      if (status !== "falha") return { ...send, status, at: change.at };
      const again = refusal === "conta" || (refusal === "ritmo" && send.attempt < MAX_PACE_RETRIES);
      return again ? backToQueue(send) : failed(send, change.error ?? "A Meta não entregou a mensagem");
    });
    if (moved && by && refusal === "conta") await stopQueue(change.error ?? "A Meta recusou as mensagens da conta", [by]);
  }
}

// ---------------------------------------------------------------------------
// Via 2: pelo WhatsApp do aparelho (computador, iPad ou celular)
// ---------------------------------------------------------------------------

export interface DeviceConversation extends DeviceSendLinks {
  id: string;
  client: string;
  contact: string;
  phone: string;
  amount: number;
  dueDate: string;
  /** Quando foi separada: depois de alguns minutos sem abrir, ela volta para a lista. */
  at: string;
}

/** O que aconteceu desde o último passo e o que separar agora (ids das cobranças). */
export interface DeviceStep {
  /** A pessoa enviou. */
  sent?: string[];
  /** Acabaram de abrir no WhatsApp: podem ter sido enviadas, só a pessoa sabe. */
  opened?: string[];
  /** Não enviadas: voltam para «a enviar». */
  later?: string[];
  /** Número errado ou sem WhatsApp. */
  wrong?: string[];
  /** Separadas que não vão mais ser abertas agora («Parar»). */
  release?: string[];
  /** Próximas a separar. */
  prepare?: string[];
}

export interface DeviceStepResult {
  ready: DeviceConversation[];
  /** Não puderam ser separadas (já foi paga, outra pessoa abriu…). */
  refused: { id: string; text: string }[];
}

/** Quem lê o histórico não abre o portal do cliente por ele. */
const MASKED_LINKS: BoletoLinks = { pdf: PORTAL_BOLETO_URL_MASK, portal: PORTAL_URL_MASK };

/** Os dados de uma cobrança que entram no texto. */
const valuesFor = ({ billing, mobile }: SendContext, client: Client, beneficiary: Beneficiary, links: BoletoLinks | null) =>
  boletoTextValues({ billing, client, contactName: mobile?.contact?.name, beneficiary, links });

const isOpenOnDevice = (send: BillingBoletoSend | undefined): send is BillingBoletoSend => send?.via === "aparelho" && send.status === "aberta";

/** O link que foi separado e não chegou a ninguém deixa de valer. */
async function discardLink(linkId: string | undefined): Promise<void> {
  if (linkId) await revokePortalLink(linkId, "Mensagem não enviada: o link não chegou ao cliente", SYSTEM_ACTOR, { emit: false }).catch((error) => console.error("[boletos] revogar link não enviado", error));
}

/** Tira a conversa do aparelho sem a mensagem ter ido (undefined em `next` não mexe): o link dela deixa de valer. */
async function dropDeviceSend(billingId: string, next: (send: BillingBoletoSend) => BillingBoletoSend | null | undefined): Promise<void> {
  let linkId: string | undefined;
  const dropped = await changeSend(billingId, ({ boletoSend: send }) => {
    if (!isOpenOnDevice(send)) return undefined;
    linkId = send.linkId;
    return next(send);
  });
  if (dropped) await discardLink(linkId);
}

/** Um passo da via do aparelho: guarda o que a pessoa fez com as conversas e separa as próximas. */
export async function stepDeviceSends(user: CurrentUser, step: DeviceStep, now: Date = new Date()): Promise<DeviceStepResult> {
  const actor = actorOf(user);
  const { sent = [], opened = [], later = [], wrong = [], release = [], prepare = [] } = step;
  const [contexts, beneficiary, current] = await Promise.all([contextsFor(user, [...sent, ...opened, ...later, ...wrong, ...release, ...prepare], now), requireBeneficiary(), currentBoletoText()]);
  const byId = new Map(contexts.map((c) => [c.billing.id, c]));
  const each = (ids: string[], run: (ctx: SendContext) => Promise<unknown>) => Promise.all(ids.flatMap((id) => byId.get(id) ?? []).map(run));
  const at = now.toISOString();
  await each(opened, (c) => changeSend(c.billing.id, ({ boletoSend: send }) => (isOpenOnDevice(send) && !send.openedAt ? { ...send, openedAt: at } : undefined)));
  await each(sent, (c) => confirmDeviceSend(c, beneficiary, actor, at));
  await each(later, (c) => dropDeviceSend(c.billing.id, withoutResend));
  await each(wrong, (c) => dropDeviceSend(c.billing.id, (send) => ({ ...failed(send, "Número errado ou sem WhatsApp: corrija o celular no cadastro do cliente"), linkId: undefined, text: undefined })));
  await each(release, (c) => dropDeviceSend(c.billing.id, (send) => (send.openedAt || send.by !== actor.id ? undefined : withoutResend(send))));

  const out: DeviceStepResult = { ready: [], refused: [] };
  const prepared = await Promise.all(prepare.map(async (id) => (byId.has(id) ? prepareDeviceSend(byId.get(id)!, current, beneficiary, actor, now) : { id, text: "Cobrança não encontrada" })));
  for (const p of prepared) {
    if ("app" in p) out.ready.push(p);
    else out.refused.push(p);
  }
  return out;
}

async function prepareDeviceSend(ctx: SendContext, message: BoletoMessageText, beneficiary: Beneficiary, actor: UserRef, now: Date): Promise<DeviceConversation | { id: string; text: string }> {
  const { billing: b, client, mobile } = ctx;
  if (ctx.block || !client || !mobile) return { id: b.id, text: ctx.block?.text ?? "Sem celular do cliente no cadastro" };
  const at = now.toISOString();
  let refusal = "A cobrança mudou: recarregue a lista";
  let ref = "";
  let unusedLinkId: string | undefined;
  const claimed = await changeSend(b.id, (current) => {
    const send = currentSend(current);
    // A página recarregou, ou a conversa esperou muito: quem separou pega de volta, com um link novo.
    const mine = isOpenOnDevice(send) && !send.openedAt && send.by === actor.id;
    const busy = mine ? null : sendInProgressOrDone(send, now.getTime());
    ref = generatedBoletoRef(current) ?? "";
    if (busy) refusal = busy;
    if (busy || current.status !== "aberta" || !ref) return undefined;
    unusedLinkId = send?.linkId;
    return { via: "aparelho", status: "aberta", ref, at, by: actor.id, byName: actor.name, to: mobile.to, attempt: (send?.attempt ?? 0) + (mine ? 0 : 1), before: send?.before };
  });
  if (!claimed) return { id: b.id, text: refusal };
  await discardLink(unusedLinkId);
  const link = await createMessagePortalLink({ clientId: client.id, contractId: b.contractId, label: `Boleto · ${billingLabel(b)}` }, actor);
  const values = valuesFor(ctx, client, beneficiary, link ? { pdf: portalBoletoUrl(link.url, ref), portal: link.url } : null);
  const text = boletoTextFor(message, values, b.id, now);
  await changeSend(b.id, ({ boletoSend: send }) => (isOpenOnDevice(send) && send.at === at ? { ...send, linkId: link?.linkId, text: text === DEFAULT_BOLETO_TEXT ? undefined : text } : undefined));
  return { id: b.id, client: clientName(client), contact: mobile.name, phone: displayPhone(mobile.to), amount: b.amount, dueDate: b.dueDate, ...deviceSendLinks(mobile.to, boletoText(text, values)), at };
}

async function confirmDeviceSend(ctx: SendContext, beneficiary: Beneficiary, actor: UserRef, at: string): Promise<void> {
  const { billing: b, client } = ctx;
  const communicationId = newId(COLLECTIONS.communications);
  let send: BillingBoletoSend | undefined;
  const confirmed = await changeSend(b.id, ({ boletoSend: current }) => {
    if (!isOpenOnDevice(current)) return undefined;
    send = current;
    return { ...current, status: "enviada", at, communicationId, text: undefined };
  });
  if (!confirmed || !send || !client) return;
  const { communication } = await sendOrRecord({
    id: communicationId,
    channel: "whatsapp",
    to: send.to,
    text: boletoText(send.text ?? DEFAULT_BOLETO_TEXT, valuesFor(ctx, client, beneficiary, send.linkId ? MASKED_LINKS : null)),
    clientId: client.id,
    contactId: ctx.mobile?.to === send.to ? ctx.mobile?.contact?.id : undefined,
    templateKey: "boleto_lote",
    entity: { type: "billing", id: b.id },
    actor,
    forceManual: true,
    respectOptOut: false,
  });
  if (send.linkId) await attachPortalLinkCommunication(send.linkId, communicationId);
  await recordSent(ctx, communication, actor, { manual: true, linkId: send.linkId });
}

// ---------------------------------------------------------------------------
// Modelos na Meta
// ---------------------------------------------------------------------------

const NOT_A_BOLETO = "EXEMPLO - NAO PAGAR";

/** Boleto de amostra, com tudo inventado: é o que a Meta vê na análise e o que vai no «Enviar teste». */
async function sampleBoletoPdf(): Promise<Uint8Array<ArrayBuffer>> {
  const line = SAMPLE_BILLING.boleto!.linhaDigitavel!;
  const pdf = await renderBoletoPdf({
    bank: { name: "Bradesco", code: "237-2" },
    linhaDigitavel: line,
    codigoBarras: linhaDigitavelToBarcode(line),
    dueDate: "05/01/2027",
    amount: "150,00",
    paymentPlace: NOT_A_BOLETO,
    beneficiary: { name: NOT_A_BOLETO, document: "00.000.000/0000-00", address: "Rua de Exemplo, 100, Centro" },
    agencyAccount: "0000 / 0000000",
    nossoNumero: "00/00000000000-0",
    documentNumber: "EXEMPLO",
    documentDate: "29/12/2026",
    processingDate: "29/12/2026",
    species: "DM",
    accept: "N",
    wallet: "09",
    currency: "R$",
    instructions: ["Documento de exemplo, sem valor: não pague."],
    description: "Mensalidade de exemplo",
    payer: { name: SAMPLE_CLIENT.legalName, document: "00.000.000/0000-00", address: "Rua de Exemplo, 200, Centro" },
  });
  return new Uint8Array(pdf);
}

/** A mensagem de um boleto no modelo aprovado: o que vai para a Meta e o que fica gravado (sem o link do portal). */
function templateMessage({ kind, template }: { kind: BoletoTemplateKind; template: MessageTemplate }, text: string, values: BoletoTextValues, billing: SendBilling, document: { bytes: Uint8Array<ArrayBuffer>; filename: string }) {
  const params = boletoMetaParams(text, values);
  return {
    text: fillTemplate(template.body, params),
    recordText: fillTemplate(template.body, boletoMetaParams(text, { ...values, linkPortal: PORTAL_URL_MASK })),
    templateKey: templateKeyOf(template),
    whatsappTemplate: { name: template.name, language: template.language, params, document, copyCodes: kind === "botao" ? (boletoCopyCodes(billing) ?? undefined) : undefined },
  };
}

/** Manda este texto para a análise da Meta, nos dois modelos (só os que faltam ou foram recusados, em versão nova). */
async function submitTemplates(text: string, actor: UserRef): Promise<{ created: number; errors: string[] }> {
  if (!(await getWhatsappCredentials()).businessAccountId) throw new BusinessError("Falta o ID da conta do WhatsApp Business (WABA ID, em Canais e filas › WhatsApp) para criar a mensagem na Meta");
  const [templates, beneficiary] = await Promise.all([listTemplates(), requireBeneficiary()]);
  const body = boletoMetaBody(text);
  const latest = latestBoletoTemplates(templates, body);
  const missing = BOLETO_TEMPLATE_KINDS.filter((kind) => !latest[kind] || latest[kind].status === "rejeitado");
  if (missing.length === 0) return { created: 0, errors: [] };
  await requireTemplateReview();
  const sample = await uploadTemplateSample(await sampleBoletoPdf(), "boleto-exemplo.pdf");
  if (!sample.ok) throw new BusinessError(`A Meta não aceitou o PDF de exemplo: ${sample.error}`);
  const errors: string[] = [];
  let created = 0;
  for (const kind of missing) {
    const name = nextBoletoTemplateName(kind, templates);
    const footer = kind === "codigo" ? BOLETO_RESERVE_FOOTER : undefined;
    const meta = await createWhatsappTemplate({
      name,
      language: BOLETO_TEMPLATE_LANGUAGE,
      category: "UTILITY",
      body,
      footer,
      examples: boletoMetaParams(text, sampleBoletoMetaValues(beneficiary)),
      documentSample: sample.handle,
      copyCodes: kind === "botao" ? (boletoCopyCodes(SAMPLE_BILLING) ?? undefined) : undefined,
    });
    if (!meta.ok) {
      errors.push(meta.error);
      continue;
    }
    await createIfAbsent<MessageTemplate>(COLLECTIONS.messageTemplates, templateId(name, BOLETO_TEMPLATE_LANGUAGE), {
      name,
      language: BOLETO_TEMPLATE_LANGUAGE,
      category: meta.category === "MARKETING" ? "marketing" : "utilidade",
      status: META_STATUS[meta.status] ?? "em_analise",
      body,
      sentBody: body,
      sourceText: text,
      footer,
      header: "document",
      variables: [],
      context: "cobranca",
      metaId: meta.id,
    });
    created += 1;
  }
  if (created > 0) await emitEvent({ type: "settings.updated", actor, entity: { type: "setting", id: QUEUE_SETTING }, title: `${actor.name} enviou a mensagem dos boletos para análise da Meta`, payload: { key: QUEUE_SETTING, templates: created }, timeline: false });
  return { created, errors };
}

/** «Criar a mensagem na Meta»: o texto em uso. */
export async function createBoletoTemplates(actor: UserRef): Promise<{ created: number; errors: string[] }> {
  return submitTemplates((await currentBoletoMetaText()).text, actor);
}

/**
 * «Editar a mensagem» da via da Meta: o texto novo vai para a análise e passa a ser o da empresa. Se a Meta não aceita
 * nem analisar, nada muda e a pessoa corrige na janela. Sem a conta ligada, fica guardado até «Criar a mensagem na Meta».
 */
export async function saveBoletoMetaMessage(input: string, actor: UserRef): Promise<{ state: MetaSendStatus["template"]["state"] }> {
  const text = normalizeBoletoMetaText(input);
  const problem = boletoMetaTextProblem(text);
  if (problem) throw new BusinessError(problem);
  let state: MetaSendStatus["template"]["state"] = "falta";
  if ((await getWhatsappCredentials()).businessAccountId) {
    const { errors } = await submitTemplates(text, actor);
    ({ state } = templateState({ text, templates: await listTemplates() }));
    if (state === "falta" || state === "recusada") throw new BusinessError(`A Meta não aceitou a mensagem: ${errors[0] ?? "sem motivo informado"}`);
  }
  await saveBoletoMetaText(text, actor);
  return { state };
}

/** Manda a mensagem de verdade, com dados inventados, para um número de quem está testando. */
export async function sendBoletoTest(phone: string, actor: UserRef): Promise<void> {
  const to = mobileDigits(phone);
  if (!to) throw new BusinessError("Digite um celular com DDD");
  const [message, beneficiary] = await Promise.all([metaMessage(), requireBeneficiary()]);
  const ready = readyTemplate(message);
  if (!ready) throw new BusinessError("A mensagem dos boletos ainda não foi aprovada pela Meta");
  await requireSending();
  const sent = await sendOrRecord({
    channel: "whatsapp",
    to,
    ...templateMessage(ready, message.text, sampleBoletoMetaValues(beneficiary), SAMPLE_BILLING, { bytes: await sampleBoletoPdf(), filename: "boleto-exemplo.pdf" }),
    actor,
    whenNotConnected: "nao_enviada",
  });
  if (sent.delivery !== "enviada") throw new BusinessError(sent.error ?? "A mensagem não saiu");
}

// ---------------------------------------------------------------------------
// Tela
// ---------------------------------------------------------------------------

export interface BoletoSendRow {
  id: string;
  clientId: string;
  contractId?: string;
  client: string;
  contact?: string;
  phone?: string;
  label: string;
  contractNumber: string;
  competence: string;
  amount: number;
  dueDate: string;
  group: SendGroup;
  status?: BoletoSendStatus;
  via?: BillingBoletoSend["via"];
  at?: string;
  byName?: string;
  /** Motivo da falha ou do que impede. */
  note?: string;
  uncertain?: boolean;
  /** Pelo aparelho: a conversa chegou a abrir no WhatsApp. */
  opened?: boolean;
  /** O boleto não confere com a cobrança (`note` diz por quê): o PDF não abre. */
  noPdf?: boolean;
  /** Números do cliente que podem receber, o do envio normal primeiro. */
  numbers: SendNumber[];
  /** Envios de antes, quando o boleto foi mandado de novo para outro número. */
  before?: { to?: string; phone?: string; status: BoletoSendStatus; at: string }[];
  /** Número do envio mostrado (dígitos com DDI). */
  to?: string;
}

export interface SendNumber {
  to: string;
  phone: string;
  /** De quem é: o contato, o cadastro do cliente ou o segundo WhatsApp. */
  who: string;
  second?: true;
}

const whoOf = (n: BillingNumber<Contact> | null) => (n?.second ? "Segundo WhatsApp" : n?.name);

/** Folha de carnê que ainda não foi pelo WhatsApp: o cliente já tem o boleto em papel, então não entra na lista. */
const onlyOnPaper = (b: Billing): boolean => Boolean(b.carne) && !currentSend(b);

/** Boletos em aberto emitidos pelo INTEROS, com a situação do envio, no escopo da pessoa. */
export async function listBoletoSends(user: CurrentUser, now: Date = new Date()): Promise<BoletoSendRow[]> {
  const snap = await orgQuery(BILLING, [["status", "==", "aberta"], ["provider", "==", "bradesco"]]).select(...BILLING_FIELDS).get();
  const nowMs = now.getTime();
  const billings = snap.docs.map((d) => toBilling(d.id, d.data())).filter((b) => generatedBoletoRef(b) && !onlyOnPaper(b));
  const contexts = await inScope(user, await sendContexts(billings, now));
  return contexts
    .map(({ billing: b, contract, client, numbers, mobile, block }): BoletoSendRow => {
      const send = currentSend(b);
      const group = sendGroup(send, block, nowMs, user.id);
      const shown = group === "enviar" || group === "impedido" ? undefined : send;
      return {
        id: b.id,
        clientId: b.clientId,
        contractId: b.contractId,
        client: clientName(client),
        contact: whoOf(numbers.find((n) => n.to === shown?.to) ?? mobile),
        phone: displayPhone(shown?.to ?? mobile?.to) || undefined,
        label: billingLabel(b),
        contractNumber: billingNumber(b, contract),
        competence: b.competence,
        amount: b.amount,
        dueDate: b.dueDate,
        group,
        status: shown?.status,
        via: shown?.via,
        at: shown?.at,
        byName: shown?.byName,
        note: shown ? shown.error : block?.text,
        uncertain: shown?.uncertain,
        opened: shown?.openedAt ? true : undefined,
        noPdf: block?.kind === "boleto" || undefined,
        numbers: numbers.map((n) => ({ to: n.to, phone: displayPhone(n.to), who: n.second || n.contact ? whoOf(n)! : "Cadastro do cliente", second: n.second })),
        before: shown?.before?.map((s) => ({ to: s.to, phone: displayPhone(s.to) || undefined, status: s.status, at: s.at })),
        to: shown?.to,
      };
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.client.localeCompare(b.client, "pt-BR"));
}

/** Como está a via da Meta: o que falta ligar, a mensagem, o limite do dia e a fila. */
export interface MetaSendStatus {
  /** Os dados da Meta estão preenchidos em Canais e filas. */
  connected: boolean;
  /** Por que nada sai agora, mesmo com tudo preenchido. */
  stop?: WhatsappStopKind;
  /** ID da conta configurado: dá para criar a mensagem na Meta. */
  account: boolean;
  template: {
    state: "falta" | "em_analise" | "recusada" | "pausada" | "aprovada";
    /** "codigo": vai sem os botões de copiar. */
    kind?: BoletoTemplateKind;
    name?: string;
    /** Já dá para enviar, mas a versão com os botões ainda está na análise. */
    buttonsPending?: boolean;
    /** A Meta classificou como propaganda: custa mais e pode não chegar a todos. */
    marketing?: boolean;
    /** O último texto que ela aprovou, quando o de agora não está aprovado. */
    lastApproved?: string;
  };
  /** O que a Meta respondeu sobre cada versão da mensagem. */
  review: BoletoReview;
  /** Clientes diferentes por 24 h; null = sem limite. */
  limit: number | null;
  /** O limite veio da Meta (senão, é o de conta nova). */
  limitKnown: boolean;
  used: number;
  paused?: { reason: string; at: string; byName?: string; error?: boolean };
  /** Há uma rodada enviando agora. */
  running: boolean;
  /** O que segura a fila (fora do horário, mensagem não aprovada…). */
  hold?: string;
  lastRun?: { at: string; sent: number; failed: number; note: string };
}

export async function metaSendStatus(now: Date = new Date()): Promise<MetaSendStatus> {
  const [state, message, used, whatsapp] = await Promise.all([queueState(), metaMessage(), numbersLast24h(now), getWhatsappCredentials()]);
  return {
    connected: isWhatsappConfigured(whatsapp),
    stop: whatsappStopKind(whatsapp, true),
    account: Boolean(whatsapp.businessAccountId),
    template: templateState(message),
    review: boletoReview(message.templates, boletoMetaBody(message.text)),
    limit: state.limit ? parseMessagingLimit(state.limit.tier) : DEFAULT_DAILY_LIMIT,
    limitKnown: Boolean(state.limit),
    used: used.size,
    paused: state.paused ?? undefined,
    running: Boolean(state.lease && state.lease.until > now.toISOString()),
    hold: (await queueHold(state, message, now)) ?? undefined,
    lastRun: state.lastRun,
  };
}

/** «Verificar agora»: lê os modelos na Meta e devolve como cada versão da mensagem está. */
export async function checkBoletoTemplates(): Promise<BoletoReview & { ready: boolean }> {
  const read = await syncTemplatesFromMeta();
  if (!read.ok) throw new BusinessError(`A Meta não respondeu: ${read.error ?? "tente de novo em alguns minutos"}`);
  const message = await metaMessage();
  return { ...boletoReview(message.templates, boletoMetaBody(message.text)), ready: Boolean(readyTemplate(message)) };
}

function templateState(message: MetaMessage): MetaSendStatus["template"] {
  const { text, templates } = message;
  const ready = readyTemplate(message);
  const byKind = latestBoletoTemplates(templates, boletoMetaBody(text));
  if (ready)
    return {
      state: "aprovada",
      kind: ready.kind,
      name: ready.template.name,
      marketing: ready.template.category === "marketing" || undefined,
      buttonsPending: (ready.kind === "codigo" && byKind.botao?.status === "em_analise") || undefined,
    };
  const latest = Object.values(byKind);
  const about = { marketing: latest.some((t) => t.category === "marketing") || undefined, lastApproved: lastApprovedMetaText(templates, text) };
  if (latest.length === 0) return { ...about, state: "falta" };
  if (latest.some((t) => t.status === "em_analise" || t.status === "rascunho")) return { ...about, state: "em_analise" };
  const paused = latest.find((t) => t.status === "pausado");
  if (paused) return { ...about, state: "pausada", name: paused.name };
  return { ...about, state: "recusada", kind: boletoTemplateOf(latest[0].name)?.kind, name: latest[0].name };
}

/** A mensagem de cada via: o texto em uso e os dados inventados da prévia. */
export interface BoletoMessages {
  meta: CurrentBoletoMetaText & { sample: BoletoTextValues };
  device: CurrentBoletoText & { sample: BoletoTextValues };
}

/** null: falta o beneficiário do contrato de cobrança, que pode ir nas duas mensagens. */
export async function boletoMessages(): Promise<BoletoMessages | null> {
  const [beneficiary, meta, device] = await Promise.all([boletoBeneficiary(), currentBoletoMetaText(), currentBoletoText()]);
  if (!beneficiary) return null;
  return { meta: { ...meta, sample: sampleBoletoMetaValues(beneficiary) }, device: { ...device, sample: sampleBoletoValues(beneficiary) } };
}

/** O texto que cada via manda para esta cobrança (com os links mascarados). */
export async function previewBoletoSend(user: CurrentUser, billingId: string): Promise<{ client: string; contact?: string; phone?: string; meta: string; metaButtons: boolean; device: string }> {
  const now = new Date();
  const [[ctx], beneficiary, message, current] = await Promise.all([contextsFor(user, [billingId], now), requireBeneficiary(), metaMessage(), currentBoletoText()]);
  if (!ctx?.client || !ctx.contract) throw new BusinessError("Cobrança não encontrada");
  const { billing, client, mobile } = ctx;
  const values = valuesFor(ctx, client, beneficiary, MASKED_LINKS);
  return {
    client: clientName(client),
    contact: mobile?.name,
    phone: displayPhone(mobile?.to) || undefined,
    meta: boletoMetaText(message.text, boletoMetaValues({ billing, client, contactName: mobile?.contact?.name, beneficiary, portalUrl: PORTAL_URL_MASK })),
    metaButtons: readyTemplate(message, billing)?.kind === "botao",
    device: boletoText(boletoTextFor(current, values, billingId, now), values),
  };
}
