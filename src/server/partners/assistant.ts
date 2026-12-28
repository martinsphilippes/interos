import "server-only";
/**
 * Portal do Contador — Assistente de IA (seção 8.7): conversas, limite do mês e o que cada resposta custou. O escritório
 * vem da sessão do parceiro (quem chama confere a permissão) ou da varredura diária.
 *
 * Limite: a pergunta reserva o lugar dela no mês antes de ir para a IA e o devolve se falhar. Toda reserva e toda
 * devolução travam o uso do mês do escritório: duas perguntas ao mesmo tempo nunca passam do limite. Ordem das travas,
 * sempre a mesma: uso do mês, conversa, pergunta.
 *
 * Privacidade: a conversa é de quem perguntou, até a pessoa compartilhar. A Intercert vê quantidades e custo, nunca o
 * conteúdo, menos o que a própria pessoa manda em "o que faltou".
 */
import { createHash } from "node:crypto";
import { COLLECTIONS, type BaseEntity, type CollectionName } from "@/domain/types";
import { dateKey } from "@/lib/format";
import { clip, storable } from "@/lib/text";
import { hidePersonalData } from "@/domain/personal-data";
import { monthOf } from "@/domain/partners/bank-calendar";
import {
  ASSISTANT_KEEP_DAYS_AFTER_LEAVING,
  ASSISTANT_MAX_CHAT_QUESTIONS,
  ASSISTANT_MAX_FEEDBACK,
  ASSISTANT_MAX_QUESTION,
  ASSISTANT_MAX_TITLE,
  ASSISTANT_STUCK_MS,
  ASSISTANT_TRIES_PER_QUESTION,
  assistantLimit,
  assistantQuota,
  assistantTurnId,
  assistantUsageId,
  chatHistory,
  chatTitle,
  clientFacts,
  isChatFull,
  isStuck,
  questionWeight,
  quotaNotice,
  quotaProblem,
  type AnswerPiece,
  type AssistantChat,
  type AssistantFailure,
  type AssistantFile,
  type AssistantQuota,
  type AssistantSource,
  type AssistantTurn,
  type AssistantUsage,
  type HistoryMessage,
} from "@/domain/partners/office-assistant";
import type { OfficeClient } from "@/domain/partners/office-clients";
import type { PartnerMembership, PartnerOffice } from "@/domain/partners/types";
import { AssistantError, answerQuestion, type AnswerDone, type AnswerSpent, type QuestionContent } from "../ai/office-assistant";
import { BusinessError } from "../auth/error-classes";
import { ORG_ID, col, getById, list, newId, orgQuery, stripUndefined, txGetOwn, txList } from "../db";
import { docdb, type DocumentReference, type Transaction } from "../docdb";
import { emitEvent } from "../events";
import { notify } from "../notifications";
import { noticeOffice } from "./notices";
import type { PartnerActor } from "./service";

const { partnerAiChats: CHATS, partnerAiTurns: TURNS, partnerAiUsage: USAGE } = COLLECTIONS;
const SYSTEM = { id: "system", name: "INTEROS" };
const NOT_FOUND = "Conversa não encontrada. Recarregue a página.";
const entityOf = <T>(snap: { id: string; data(): unknown }): T => ({ ...(snap.data() as object), id: snap.id }) as T;
/** Grava o documento inteiro: o campo que saiu sai também do banco. */
const save = <T extends BaseEntity>(tx: Transaction, name: CollectionName, { id, ...data }: T) => tx.set(col(name).doc(id), stripUndefined(data));

type Office = Pick<PartnerOffice, "id" | "name" | "assistantQuestions" | "salesRepId">;
/** O que basta para mexer no uso do mês. */
type Limited = Pick<Office, "id" | "assistantQuestions">;

// ---------------------------------------------------------------------------
// O uso do mês
// ---------------------------------------------------------------------------

/** Trava o uso do escritório no mês; nasce na primeira pergunta. */
async function lockUsage(tx: Transaction, officeId: string, month: string, at: string): Promise<AssistantUsage> {
  const id = assistantUsageId(officeId, month);
  const snap = await txGetOwn(tx, col(USAGE).doc(id));
  if (snap) return entityOf<AssistantUsage>(snap);
  return { id, organizationId: ORG_ID, createdAt: at, updatedAt: at, officeId, month, used: 0, tries: 0, byPerson: {}, answers: 0, searches: 0, costMicros: 0, helpful: 0, unhelpful: 0 };
}

const spend = (usage: AssistantUsage, person: string, weight: number): Pick<AssistantUsage, "used" | "byPerson"> => ({
  used: usage.used + weight,
  byPerson: { ...usage.byPerson, [person]: (usage.byPerson[person] ?? 0) + weight },
});

const quotaOf = (office: Pick<Office, "assistantQuestions">, used: number, month: string) => assistantQuota(used, assistantLimit(office.assistantQuestions), month);

export async function assistantUsage(office: Limited, now: Date = new Date()): Promise<{ usage: AssistantUsage | null; quota: AssistantQuota }> {
  const month = monthOf(dateKey(now));
  const [stored, answering] = await Promise.all([getById<AssistantUsage>(USAGE, assistantUsageId(office.id, month)), answeringOf(office.id)]);
  // A presa já não vale: a tela não espera a próxima pergunta devolver o lugar dela.
  const usage = stored && answering.filter((t) => t.month === month && isStuck(t, now)).reduce((u, t) => ({ ...u, ...spend(u, t.ownerId, -t.weight) }), stored);
  return { usage, quota: quotaOf(office, usage?.used ?? 0, month) };
}

/** A que ficou presa (o servidor parou no meio) devolve o lugar dela no mês, seja de quem for. */
async function releaseStuck(office: Limited, now: Date): Promise<void> {
  for (const t of await answeringOf(office.id)) if (isStuck(t, now)) await failQuestion(office, t, "interrompida", now);
}

/** Passou de 80% ou acabou: avisa o responsável e, no fim, o vendedor da Intercert. Falha daqui não derruba a resposta. */
async function tellQuota(office: Office, quota: AssistantQuota, month: string): Promise<void> {
  const notice = quotaNotice(quota, month);
  if (!notice) return;
  // Com o limite na chave: quem ganhou um limite maior no meio do mês é avisado de novo no novo fim.
  const eventKey = `assistente_${office.id}_${month}_${quota.limit}_${quota.state}`;
  try {
    await noticeOffice({ officeId: office.id, kind: "assistente_limite", ...notice, href: "/portal-contador/assistente", eventKey, email: null });
    if (quota.state !== "esgotado") return;
    const title = `${office.name} usou as ${quota.limit} perguntas do mês no Assistente de IA`;
    const event = await emitEvent({ type: "partner.assistant_limit", actor: SYSTEM, entity: { type: "partner_office", id: office.id }, title, payload: { officeId: office.id, month, limit: quota.limit } });
    if (office.salesRepId) {
      await notify({ userIds: [office.salesRepId], kind: "acao", title, body: "Boa hora para oferecer um limite maior.", href: `/admin/parceiros/${office.id}`, entity: { type: "partner_office", id: office.id }, eventId: event.id, key: eventKey });
    }
  } catch (error) {
    console.error(`[assistente] o aviso de limite do escritório ${office.id} falhou`, error);
  }
}

// ---------------------------------------------------------------------------
// Perguntar
// ---------------------------------------------------------------------------

export interface QuestionInput {
  /** Gerado no navegador: o mesmo código nunca pergunta duas vezes. */
  code: string;
  /** Ausente = conversa nova. */
  chatId?: string;
  question: string;
  /** Cliente de quem se fala. Só vale na conversa nova. */
  clientId?: string;
  file?: AssistantFile;
}

export interface QuestionStart {
  turn: AssistantTurn;
  quota: AssistantQuota;
  /** Ausente = o navegador repetiu um envio que já tinha chegado: não há o que perguntar de novo. */
  context?: QuestionContext;
}

export interface QuestionContext {
  history: HistoryMessage[];
  facts?: string;
}

async function factsOf(officeId: string, clientId: string): Promise<string | undefined> {
  const client = await getById<OfficeClient>(COLLECTIONS.partnerOfficeClients, clientId);
  return client?.officeId === officeId ? clientFacts(client) : undefined;
}

/** Confere o limite, reserva o lugar da pergunta no mês e a grava. Uma resposta por vez para cada pessoa. */
export async function startQuestion(office: Office, input: QuestionInput, actor: PartnerActor, now: Date = new Date()): Promise<QuestionStart> {
  const written = storable(input.question).trim();
  if (!written) throw new BusinessError("Escreva a pergunta.");
  // Antes da troca: "[telefone omitido]" é mais comprido que o telefone, e quem escreveu não teria como saber.
  if (written.length > ASSISTANT_MAX_QUESTION) throw new BusinessError(`A pergunta passou de ${ASSISTANT_MAX_QUESTION.toLocaleString("pt-BR")} letras. Resuma ou mande o texto como arquivo.`);
  const question = hidePersonalData(written);
  const [officeId, at, month] = [office.id, now.toISOString(), monthOf(dateKey(now))];
  const clientId = input.chatId ? (await getById<AssistantChat>(CHATS, input.chatId))?.clientId : input.clientId;
  const facts = clientId ? await factsOf(officeId, clientId) : undefined;
  if (input.clientId && !input.chatId && !facts) throw new BusinessError("Cliente não encontrado. Recarregue a página.");
  await releaseStuck(office, now);

  const [turnId, chatId] = [assistantTurnId(officeId, input.code), input.chatId ?? newId(CHATS)];
  return docdb.runTransaction(async (tx): Promise<QuestionStart> => {
    const usage = await lockUsage(tx, officeId, month, at);
    const stored = await txGetOwn(tx, col(CHATS).doc(chatId));
    const sent = await txGetOwn(tx, col(TURNS).doc(turnId));
    const before = quotaOf(office, usage.used, month);
    if (sent) {
      const turn = entityOf<AssistantTurn>(sent);
      if (turn.ownerId !== actor.id) throw new BusinessError(NOT_FOUND);
      return { turn, quota: before };
    }
    const chat = stored && entityOf<AssistantChat>(stored);
    if (input.chatId && (chat?.officeId !== officeId || chat.ownerId !== actor.id)) throw new BusinessError(NOT_FOUND);
    const turns = chat ? await turnsOf(chat, tx) : [];
    if ((await answeringOf(officeId, actor.id, tx)).length) throw new BusinessError("O assistente ainda está respondendo à sua pergunta anterior. Espere terminar.");
    const answered = turns.filter((t) => t.status === "pronta");
    if (isChatFull(turns)) throw new BusinessError(`Esta conversa chegou a ${ASSISTANT_MAX_CHAT_QUESTIONS} perguntas. Comece outra: a resposta sai mais rápida e melhor.`);
    const weight = questionWeight(input.file, answered);
    const full = quotaProblem(before, weight);
    if (full) throw new BusinessError(full);
    if (usage.tries >= before.limit * ASSISTANT_TRIES_PER_QUESTION) throw new BusinessError("O assistente falhou vezes demais neste mês e está pausado para o escritório. Fale com a Intercert.");

    const base = { organizationId: ORG_ID, createdAt: at, updatedAt: at, officeId, ownerId: actor.id };
    const turn: AssistantTurn = { ...base, id: turnId, chatId, question, file: input.file, status: "respondendo", weight, month };
    save<AssistantChat>(tx, CHATS, chat ? { ...chat, lastAt: at, updatedAt: at } : { ...base, id: chatId, ownerName: actor.name, title: chatTitle(question), shared: false, clientId, lastAt: at });
    save(tx, TURNS, turn);
    save(tx, USAGE, { ...usage, ...spend(usage, actor.id, weight), tries: usage.tries + 1, updatedAt: at });
    // A que falhou não diz nada a quem lê a conversa depois: a pergunta nova fica no lugar dela.
    for (const t of turns) if (t.status === "falhou") tx.delete(col(TURNS).doc(t.id));
    return { turn, quota: quotaOf(office, usage.used + weight, month), context: { history: chatHistory(answered), facts } };
  });
}

const byDate = (a: AssistantTurn, b: AssistantTurn) => a.createdAt.localeCompare(b.createdAt);

/** Perguntas da conversa, da primeira para a última. */
export async function turnsOf(chat: Pick<AssistantChat, "id" | "officeId">, tx?: Transaction): Promise<AssistantTurn[]> {
  const where = [["officeId", "==", chat.officeId], ["chatId", "==", chat.id]] satisfies [string, "==", string][];
  return (tx ? await txList<AssistantTurn>(tx, TURNS, where) : await list<AssistantTurn>(TURNS, { where })).sort(byDate);
}

/** Perguntas esperando resposta: do escritório ou de uma pessoa. */
function answeringOf(officeId: string, ownerId?: string, tx?: Transaction): Promise<AssistantTurn[]> {
  const where: [string, "==", string][] = [["officeId", "==", officeId], ["status", "==", "respondendo"]];
  if (ownerId) where.push(["ownerId", "==", ownerId]);
  return tx ? txList<AssistantTurn>(tx, TURNS, where) : list<AssistantTurn>(TURNS, { where });
}

// ---------------------------------------------------------------------------
// Responder
// ---------------------------------------------------------------------------

export interface Settled {
  /** Ausente = a conversa foi apagada antes de a resposta chegar. */
  turn?: AssistantTurn;
  quota: AssistantQuota;
  /** Passou de 80% ou acabou, e ninguém avisou ainda: quem recebe isto avisa. */
  tell: boolean;
}

/** Fecha a pergunta uma vez só: quem chega depois não muda a resposta nem devolve o lugar de novo. */
function settle(office: Limited, turn: Pick<AssistantTurn, "id" | "month">, now: Date, close: (usage: AssistantUsage, open: AssistantTurn | null) => { usage?: Partial<AssistantUsage>; turn?: Partial<AssistantTurn> }): Promise<Settled> {
  const at = now.toISOString();
  return docdb.runTransaction(async (tx) => {
    const usage = await lockUsage(tx, office.id, turn.month, at);
    const snap = await txGetOwn(tx, col(TURNS).doc(turn.id));
    const stored = snap ? entityOf<AssistantTurn>(snap) : undefined;
    const change = close(usage, stored?.status === "respondendo" ? stored : null);
    const spent = { ...usage, ...change.usage, updatedAt: at };
    const closed = stored && change.turn ? { ...stored, ...change.turn, updatedAt: at } : stored;
    // Pelo estado do mês, não por qual pergunta passou do limite: ela pode falhar, e a de outra pessoa dar certo.
    const quota = quotaOf(office, spent.used, turn.month);
    const notice = `${quota.limit}_${quota.state}`;
    const tell = change.turn?.status === "pronta" && quota.state !== "ok" && !usage.told?.includes(notice);
    if (change.usage) save(tx, USAGE, tell ? { ...spent, told: [...(usage.told ?? []), notice] } : spent);
    if (closed && closed !== stored) save(tx, TURNS, closed);
    return { turn: closed, quota, tell };
  });
}

const charge = (usage: AssistantUsage, spent: AnswerSpent) => ({ searches: usage.searches + spent.searches, costMicros: usage.costMicros + spent.costMicros });

/** O custo entra sempre: a IA já cobrou, mesmo que a conversa tenha sumido no meio. */
const finishQuestion = (office: Office, turn: AssistantTurn, done: AnswerDone, now: Date) =>
  settle(office, turn, now, (usage, open) => ({
    usage: { ...charge(usage, done.spent), answers: usage.answers + (open ? 1 : 0) },
    turn: open ? { status: "pronta", answer: done.answer, sources: done.sources, cut: done.cut || undefined } : undefined,
  }));

/** A que falha devolve o lugar no mês, mas o que ela já custou entra na conta. */
export const failQuestion = (office: Limited, turn: AssistantTurn, failure: AssistantFailure, now: Date = new Date(), spent: AnswerSpent = { searches: 0, costMicros: 0 }) =>
  settle(office, turn, now, (usage, open) => ({
    usage: open || spent.costMicros ? { ...charge(usage, spent), ...(open && spend(usage, open.ownerId, -open.weight)) } : undefined,
    turn: open ? { status: "falhou", failure } : undefined,
  }));

/** Código de quem pergunta para a IA: separa o abuso de uma pessoa do uso das outras, sem dizer quem é. */
const userTag = (turn: Pick<AssistantTurn, "officeId" | "ownerId">) => createHash("sha256").update(`${turn.officeId}:${turn.ownerId}`).digest("hex").slice(0, 32);

/** Pergunta à IA e grava a resposta, ou o motivo de não haver uma. `emit` recebe os pedaços conforme chegam. */
export async function answerTurn(office: Office, turn: AssistantTurn, { history, facts }: QuestionContext, file: QuestionContent | undefined, emit: (piece: AnswerPiece) => void): Promise<Settled> {
  try {
    const answering = answerQuestion({ question: turn.question, history, facts, file, now: new Date(turn.createdAt), userTag: userTag(turn) });
    let step = await answering.next();
    for (; !step.done; step = await answering.next()) emit(step.value);
    const settled = await finishQuestion(office, turn, step.value, new Date());
    if (settled.tell) await tellQuota(office, settled.quota, turn.month);
    return settled;
  } catch (error) {
    const reason = error instanceof AssistantError ? error.reason : "interrompida";
    // Sem a pergunta: o registro do servidor não é lugar de conteúdo do escritório.
    console.error(`[assistente] pergunta ${turn.id} sem resposta (${reason})`, error instanceof AssistantError ? error.cause : error);
    return failQuestion(office, turn, reason, new Date(), error instanceof AssistantError ? error.spent : undefined);
  }
}

// ---------------------------------------------------------------------------
// Conversas
// ---------------------------------------------------------------------------

/** Trava a conversa, para quem perguntou. `shared`: a compartilhada também serve. */
async function lockChat(tx: Transaction, officeId: string, chatId: string, actor: PartnerActor, shared = false): Promise<AssistantChat> {
  const snap = await txGetOwn(tx, col(CHATS).doc(chatId));
  const chat = snap && entityOf<AssistantChat>(snap);
  if (chat?.officeId !== officeId || (chat.ownerId !== actor.id && !(shared && chat.shared))) throw new BusinessError(NOT_FOUND);
  return chat;
}

export type ChatChange = { kind: "nome"; title: string } | { kind: "compartilhar"; shared: boolean };

export async function changeChat(officeId: string, chatId: string, change: ChatChange, actor: PartnerActor, now: Date = new Date()): Promise<void> {
  const title = change.kind === "nome" ? clip(hidePersonalData(storable(change.title).replace(/\s+/g, " ").trim()), ASSISTANT_MAX_TITLE) : "";
  if (change.kind === "nome" && !title) throw new BusinessError("Escreva o nome da conversa.");
  await docdb.runTransaction(async (tx) => {
    const chat = await lockChat(tx, officeId, chatId, actor);
    save(tx, CHATS, { ...chat, ...(change.kind === "nome" ? { title } : { shared: change.shared }), updatedAt: now.toISOString() });
  });
}

/**
 * Apaga a conversa. As perguntas dela continuam contando no mês: já foram respondidas. `shared`: o responsável também
 * apaga as compartilhadas pelos outros, até por quem já saiu.
 */
export async function removeChat(officeId: string, chatId: string, access: { shared: boolean }, actor: PartnerActor, now: Date = new Date()): Promise<void> {
  // Apagada com uma pergunta presa, o lugar dela no mês não voltaria mais.
  await releaseStuck({ id: officeId }, now);
  await docdb.runTransaction(async (tx) => {
    const chat = await lockChat(tx, officeId, chatId, actor, access.shared);
    const turns = await turnsOf(chat, tx);
    if (turns.some((t) => t.status === "respondendo")) throw new BusinessError("O assistente ainda está respondendo nesta conversa. Espere terminar para excluir.");
    deleteChat(tx, chat, turns);
  });
}

function deleteChat(tx: { delete(ref: DocumentReference): unknown }, chat: Pick<AssistantChat, "id">, turns: readonly Pick<AssistantTurn, "id">[]): void {
  for (const t of turns) tx.delete(col(TURNS).doc(t.id));
  tx.delete(col(CHATS).doc(chat.id));
}

/** "Ajudou?", só de quem perguntou. Com `feedback`, a pergunta e a resposta vão para a Intercert melhorar o assistente. */
export async function rateAnswer(office: Limited, turnId: string, rating: { helpful: boolean; feedback?: string }, actor: PartnerActor, now: Date = new Date()): Promise<void> {
  const known = await getById<AssistantTurn>(TURNS, turnId);
  if (known?.officeId !== office.id || known.ownerId !== actor.id || known.status !== "pronta") throw new BusinessError(NOT_FOUND);
  const feedback = rating.helpful ? undefined : hidePersonalData(clip(rating.feedback?.trim() ?? "", ASSISTANT_MAX_FEEDBACK)) || undefined;
  const at = now.toISOString();
  await docdb.runTransaction(async (tx) => {
    const usage = await lockUsage(tx, office.id, known.month, at);
    const snap = await txGetOwn(tx, col(TURNS).doc(turnId));
    if (!snap) throw new BusinessError(NOT_FOUND);
    const turn = entityOf<AssistantTurn>(snap);
    const count = (value: boolean) => Number(rating.helpful === value) - Number(turn.helpful === value);
    save(tx, USAGE, { ...usage, helpful: usage.helpful + count(true), unhelpful: usage.unhelpful + count(false), updatedAt: at });
    save(tx, TURNS, { ...turn, helpful: rating.helpful, feedback: feedback ?? (rating.helpful ? undefined : turn.feedback), updatedAt: at });
  });
}

// ---------------------------------------------------------------------------
// Para a Intercert (Administração › Parceiros)
// ---------------------------------------------------------------------------

/** O que a pessoa contou que faltou: a pergunta e a resposta vêm junto, porque ela mandou. Sem CPF, PIS, e-mail e telefone, que a IA pode ter lido num PDF. */
export interface AssistantComment {
  id: string;
  question: string;
  answer: string;
  sources: AssistantSource[];
  feedback: string;
  at: string;
}

const MAX_COMMENTS = 20;

export async function assistantComments(officeId: string): Promise<AssistantComment[]> {
  const { docs } = await orgQuery(TURNS, [["officeId", "==", officeId], ["feedback", "!=", ""]]).orderBy("updatedAt", "desc").limit(MAX_COMMENTS).get();
  return docs.map((d) => entityOf<AssistantTurn>(d)).map((t) => ({ id: t.id, question: hidePersonalData(t.question), answer: hidePersonalData(t.answer ?? ""), sources: t.sources ?? [], feedback: t.feedback!, at: t.updatedAt }));
}

export interface AssistantMonth {
  month: string;
  offices: number;
  used: number;
  costMicros: number;
}

/** O mês de todos os escritórios: quanto se usou e quanto custou. */
export async function assistantMonth(now: Date = new Date()): Promise<AssistantMonth> {
  const month = monthOf(dateKey(now));
  const usage = await list<AssistantUsage>(USAGE, { where: [["month", "==", month]] });
  const sum = (of: (u: AssistantUsage) => number) => usage.reduce((total, u) => total + of(u), 0);
  return { month, offices: usage.filter((u) => u.used > 0).length, used: sum((u) => u.used), costMicros: sum((u) => u.costMicros) };
}

// ---------------------------------------------------------------------------
// Varredura diária
// ---------------------------------------------------------------------------

const MAX_SWEEP = 500;

/**
 * Devolve o lugar das perguntas que ficaram sem resposta e apaga as conversas particulares de quem saiu do escritório
 * há mais de um mês. A compartilhada fica: é do escritório.
 */
export async function sweepAssistant(now: Date = new Date(), { deadline = Infinity }: { deadline?: number } = {}): Promise<{ stuck: number; removed: number; pending: boolean }> {
  const before = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const out = { stuck: 0, removed: 0, pending: false };
  const { docs } = await orgQuery(TURNS, [["status", "==", "respondendo"]]).where("createdAt", "<", before(ASSISTANT_STUCK_MS)).limit(MAX_SWEEP).get();
  const turns = docs.map((d) => entityOf<AssistantTurn>(d));

  const gone = await orgQuery(COLLECTIONS.partnerMemberships, [["status", "==", "desligado"]]).where("endedAt", "<", before(ASSISTANT_KEEP_DAYS_AFTER_LEAVING * 86_400_000)).get();
  const left = gone.docs.map((d) => entityOf<PartnerMembership>(d));
  const person = (officeId: string, id: string) => `${officeId}|${id}`;
  const keys = new Set(left.map((m) => person(m.officeId, m.partnerUserId)));
  const people = [...new Set(left.map((m) => m.partnerUserId))];
  const chats = people.length ? (await list<AssistantChat>(CHATS, { where: [["ownerId", "in", people], ["shared", "==", false]] })).filter((c) => keys.has(person(c.officeId, c.ownerId))) : [];

  for (const work of [
    ...turns.map((t) => async () => {
      await failQuestion({ id: t.officeId }, t, "interrompida", now);
      out.stuck++;
    }),
    ...chats.map((c) => async () => {
      const batch = docdb.batch();
      deleteChat(batch, c, await turnsOf(c));
      await batch.commit();
      out.removed++;
    }),
  ]) {
    if (Date.now() >= deadline) {
      out.pending = true;
      break;
    }
    await work();
  }
  return out;
}
