import "server-only";
/**
 * Portal do Contador — XMLInter (seção 8.8): importar, desfazer, excluir, ligar ao cliente, conferir e marcar o que foi
 * exportado. O escritório vem sempre da sessão do parceiro (quem chama confere a permissão).
 *
 * Concorrência: o documento do que o escritório guarda (`partner_xml_boxes`) é a trava de toda mudança nas notas, nos
 * cartões do mês e na numeração. Duas pessoas importando ao mesmo tempo se revezam, bloco a bloco. Abrir e ler os arquivos
 * fica sempre fora da transação; contar o que vai numa exportação também.
 *
 * Privacidade: o evento de auditoria leva autor, quantidades e os formatos que faltam ler, nunca cliente, nota ou arquivo.
 */
import { COLLECTIONS, type BaseEntity, type CollectionName } from "@/domain/types";
import { isMonthKey } from "@/domain/partners/bank-calendar";
import type { OfficeClient } from "@/domain/partners/office-clients";
import {
  EMPTY_TALLY,
  applyDeltas,
  clientDirectory,
  contentIds,
  familyOf,
  mergeXmls,
  noteIdsOf,
  notesIn,
  planBook,
  relinked,
  renumberedIds,
  seriesIdsOf,
  seriesOf,
  settleSeries,
  shrunkMonths,
  sideSum,
  storedBytes,
  withExport,
  withoutImport,
  xmlMonthId,
  type IncomingXml,
  type MonthDeltas,
  type XmlBox,
  type XmlChange,
  type XmlDirectory,
  type XmlMerge,
  type XmlMonth,
  type XmlNote,
} from "@/domain/partners/office-xml";
import type { PartnerOffice } from "@/domain/partners/types";
import { XML_EXPORT_MAX, exportCards, exportFileCount, exportFilter, type XmlExport, type XmlExportCard, type XmlLayout } from "@/domain/partners/xml-export";
import {
  MAX_PROBLEMS,
  XML_BATCH_FILES,
  XML_BATCH_OPEN_BYTES,
  XML_MAX_BYTES,
  XML_NOTES_DEFAULT,
  XML_NOTE_BYTES,
  XML_TOTAL_BYTES,
  withBlock,
  type PackedXml,
  type XmlImport,
  type XmlProblemFile,
  type XmlRefusedFile,
} from "@/domain/partners/xml-import";
import { formatRanges, joinRanges, type NumberRange, type XmlSeries } from "@/domain/partners/xml-series";
import { formatBytes } from "@/domain/stored-files";
import { keyedQueue } from "@/lib/keyed-queue";
import { clip } from "@/lib/text";
import { BusinessError } from "../auth/error-classes";
import { ORG_ID, col, create, newId, orgQuery, sumField, type WhereClause } from "../db";
import { docdb, type Query, type QuerySnapshot, type Transaction } from "../docdb";
import { emitEvent } from "../events";
import { ZIP_MAX_FILES } from "../files/zip";
import { eachOffice, type OfficeRun } from "./each-office";
import type { PartnerActor } from "./service";
import { openPackedXml } from "./xml-read";

export type XmlOffice = Pick<PartnerOffice, "id" | "xmlNotes">;

/** Documentos por transação: a trava do escritório fica presa por uma fração de segundo. */
const BLOCK = 300;
const LOCK_TIMEOUT_MS = 10_000;
/** Vezes que se espera pela trava quando não há ninguém na tela para tentar de novo. */
const PATIENT_TRIES = 3;
/** O que passa disto continua na próxima chamada: a tela repete até acabar. */
const TURN_MS = 20_000;
/** Notas escolhidas na lista por vez. */
export const XML_MAX_SELECTION = 200;
const MAX_EXCUSES = 500;

export const xmlLimit = (office: Pick<PartnerOffice, "xmlNotes">): number => office.xmlNotes ?? XML_NOTES_DEFAULT;
/** Poucas notas enormes não podem gastar o espaço que é de todos. */
export const xmlByteLimit = (office: Pick<PartnerOffice, "xmlNotes">): number => xmlLimit(office) * XML_NOTE_BYTES;

/** O que o escritório guarda, e quanto do espaço de todos já foi usado: para a Administração. */
export async function xmlUsage(office: XmlOffice): Promise<{ notes: number; bytes: number; limit: number; maxBytes: number; shared: number }> {
  const [box, total] = await Promise.all([refOf(COLLECTIONS.partnerXmlBoxes, office.id).get(), sumField(COLLECTIONS.partnerXmlBoxes, "bytes")]);
  return { notes: Number(box.get("notes") ?? 0), bytes: Number(box.get("bytes") ?? 0), limit: xmlLimit(office), maxBytes: xmlByteLimit(office), shared: total / XML_TOTAL_BYTES };
}

export const xmlMoveId = (officeId: string, code: string): string => `${officeId}__${code}`;

// ---------------------------------------------------------------------------
// Uma mudança por vez no escritório
// ---------------------------------------------------------------------------

type Owned = BaseEntity & { officeId: string };

/** As notas do escritório, com a trava na mão. */
interface OpenBook {
  tx: Transaction;
  officeId: string;
  box: XmlBox;
  /** Instante desta mudança, sempre depois do da anterior. */
  at: string;
}

const entityOf = <T>(snap: { id: string; data(): unknown }): T => ({ ...(snap.data() as object), id: snap.id }) as T;
const refOf = (name: CollectionName, id: string) => col(name).doc(id);

function put<T extends Owned>({ tx, at }: OpenBook, name: CollectionName, { id, ...data }: T): void {
  tx.set(refOf(name, id), { ...data, organizationId: ORG_ID, updatedAt: at });
}

/** Outra pessoa está mudando as notas do escritório: repetir em instantes resolve. */
export class XmlBusyError extends BusinessError {
  constructor() {
    super("As notas do escritório estão sendo importadas agora. Tente de novo em alguns segundos.");
  }
}
/** O Postgres desistiu de esperar a trava. */
const LOCK_NOT_AVAILABLE = "55P03";

/**
 * Quem espera pela trava no banco segura uma conexão, e elas são poucas e de todos os escritórios. Por isso cada servidor
 * manda uma mudança por vez de cada escritório: a trava só decide entre servidores diferentes.
 */
const inLine = keyedQueue(LOCK_TIMEOUT_MS, () => new XmlBusyError());

async function inBook<T>(officeId: string, clock: () => Date, run: (book: OpenBook) => Promise<T>): Promise<T> {
  const change = async (tx: Transaction) => {
    await tx.lockTimeout(LOCK_TIMEOUT_MS);
    const snap = await tx.get(refOf(COLLECTIONS.partnerXmlBoxes, officeId));
    const last = snap.exists ? entityOf<XmlBox>(snap) : null;
    const at = new Date(Math.max(clock().getTime(), last ? Date.parse(last.at) + 1 : 0)).toISOString();
    const book: OpenBook = { tx, officeId, at, box: { ...(last ?? { id: officeId, organizationId: ORG_ID, officeId, notes: 0, orphans: 0, bytes: 0, createdAt: at, updatedAt: at }), at } };
    const result = await run(book);
    put(book, COLLECTIONS.partnerXmlBoxes, book.box);
    return result;
  };
  return inLine(officeId, () =>
    docdb.runTransaction(change).catch((error: unknown) => {
      throw (error as { code?: unknown } | null)?.code === LOCK_NOT_AVAILABLE ? new XmlBusyError() : error;
    }),
  );
}

/** Para o que roda sem ninguém olhando: insiste enquanto outra pessoa importa. */
export async function untilFree<T>(run: () => Promise<T>): Promise<T> {
  for (let left = PATIENT_TRIES; ; left--) {
    try {
      return await run();
    } catch (error) {
      if (left === 1 || !(error instanceof XmlBusyError)) throw error;
    }
  }
}

/** Registros do escritório pelos ids. A trava dele já protege tudo: nenhum é travado um a um. */
async function readOwn<T extends Owned>({ tx, officeId }: OpenBook, name: CollectionName, ids: readonly string[]): Promise<Map<string, T>> {
  if (!ids.length) return new Map();
  const snaps = await tx.getAllUnlocked(...ids.map((id) => refOf(name, id)));
  return new Map(snaps.flatMap((snap) => (snap.exists && snap.get("organizationId") === ORG_ID && snap.get("officeId") === officeId ? [[snap.id, entityOf<T>(snap)]] : [])));
}

async function findNotes({ tx, officeId }: OpenBook, where: WhereClause[], limit: number): Promise<XmlNote[]> {
  const { docs } = await tx.getUnlocked(orgQuery(COLLECTIONS.partnerXmls, [["officeId", "==", officeId], ...where]).limit(limit));
  return docs.map((d) => entityOf<XmlNote>(d));
}

/** Clientes do escritório, inclusive os inativos: a nota continua sendo deles. */
const clientsQuery = (officeId: string): Query => orgQuery(COLLECTIONS.partnerOfficeClients, [["officeId", "==", officeId]]).select("document");
const directoryFrom = ({ docs }: QuerySnapshot): XmlDirectory => clientDirectory(docs.map((d) => ({ id: d.id, document: String(d.get("document")) })));
const directoryOf = async ({ tx, officeId }: OpenBook): Promise<XmlDirectory> => directoryFrom(await tx.getUnlocked(clientsQuery(officeId)));

/** Números das notas que ficam, nos meses de séries que perderam alguma. */
async function numbersLeft({ tx, officeId }: OpenBook, changes: readonly XmlChange[]): Promise<Map<string, number[]>> {
  const shrunk = shrunkMonths(changes);
  const left = new Map(shrunk.map(({ seriesId, month }): [string, number[]] => [`${seriesId}|${month}`, []]));
  const moved = renumberedIds(changes);
  for (const place of new Set(shrunk.map(({ issuer, month }) => `${issuer}|${month}`))) {
    const [issuer, month] = place.split("|");
    const query = orgQuery(COLLECTIONS.partnerXmls, [["officeId", "==", officeId], ["month", "==", month], ["issuer.doc", "==", issuer]]);
    const { docs } = await tx.getUnlocked(query.select("officeId", "kind", "key", "model", "serie", "number", "issuedOn", "month", "issuer", "issuerClientId"));
    for (const d of docs) {
      const note = entityOf<XmlNote>(d);
      const series = moved.has(d.id) || note.kind === "inutilizacao" ? undefined : seriesOf(note);
      if (series) left.get(`${series.id}|${month}`)?.push(note.number);
    }
  }
  return left;
}

/** Os cartões destes clientes nestes meses; o que ainda não existe vem vazio. Só de quem é cliente do escritório. */
async function openCards(book: OpenBook, clientIds: readonly string[], months: readonly string[]): Promise<XmlMonth[]> {
  if (!months.length || !months.every(isMonthKey)) throw new BusinessError("Mês inválido.");
  const { officeId, at } = book;
  const clients = await readOwn<OfficeClient>(book, COLLECTIONS.partnerOfficeClients, [...new Set(clientIds)]);
  const places = [...clients.keys()].flatMap((clientId) => [...new Set(months)].map((month) => ({ id: xmlMonthId(clientId, month), clientId, month })));
  const known = await readOwn<XmlMonth>(book, COLLECTIONS.partnerXmlMonths, places.map((p) => p.id));
  return places.map((place) => known.get(place.id) ?? { ...place, organizationId: ORG_ID, officeId, totals: {}, missing: 0, createdAt: at, updatedAt: at });
}

async function saveCards(book: OpenBook, deltas: MonthDeltas): Promise<XmlMonth[]> {
  const known = await readOwn<XmlMonth>(book, COLLECTIONS.partnerXmlMonths, [...deltas.keys()]);
  return applyDeltas(deltas, known, book.officeId, book.at);
}

/** Grava as notas mudadas com o que elas mudam na numeração, nos cartões e no espaço do escritório. */
async function saveNotes(book: OpenBook, changes: readonly XmlChange[], files: XmlMerge["files"] = []): Promise<void> {
  const { tx, officeId, box, at } = book;
  const known = await readOwn<XmlSeries>(book, COLLECTIONS.partnerXmlSeries, seriesIdsOf(changes));
  const { series, deltas } = planBook(changes, known, at, await numbersLeft(book, changes));
  const cards = await saveCards(book, deltas);
  // Agrupado por coleção: cada grupo é um comando só no banco.
  for (const { before, after } of changes) {
    const kept = new Set(after ? contentIds(after) : []);
    for (const id of before ? contentIds(before) : []) if (!kept.has(id)) tx.delete(refOf(COLLECTIONS.partnerXmlFiles, id));
  }
  for (const file of files) put(book, COLLECTIONS.partnerXmlFiles, { ...file, organizationId: ORG_ID, officeId, createdAt: at, updatedAt: at });
  for (const { before, after } of changes) if (!after) tx.delete(refOf(COLLECTIONS.partnerXmls, before!.id));
  for (const { after } of changes) if (after) put(book, COLLECTIONS.partnerXmls, after);
  for (const s of series) put(book, COLLECTIONS.partnerXmlSeries, s);
  for (const card of cards) put(book, COLLECTIONS.partnerXmlMonths, card);
  for (const { before, after } of changes) {
    box.notes += Number(Boolean(after)) - Number(Boolean(before));
    box.orphans += Number(Boolean(after?.orphan)) - Number(Boolean(before?.orphan));
    box.bytes += (after ? storedBytes(after) : 0) - (before ? storedBytes(before) : 0);
  }
}

async function auditXml(officeId: string, actor: PartnerActor, title: string, payload: Record<string, unknown>): Promise<void> {
  await emitEvent({ type: "partner.xml_changed", actor: { id: actor.id, name: actor.name }, entity: { type: "partner_office", id: officeId }, title, payload: { officeId, actorKind: actor.kind, ...payload } });
}

const now = () => new Date();
const count = (n: number, one: string, many: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;

/** Repete `step` até ele dizer que acabou ou o tempo da vez terminar. */
async function inTurns(step: () => Promise<{ done: boolean; notes: number }>): Promise<{ done: boolean; notes: number }> {
  const start = Date.now();
  for (let notes = 0; ; ) {
    const turn = await step();
    notes += turn.notes;
    if (turn.done || Date.now() - start > TURN_MS) return { done: turn.done, notes };
  }
}

// ---------------------------------------------------------------------------
// Importar
// ---------------------------------------------------------------------------

const IMPORT_CODE = /^[A-Za-z0-9-]{8,40}$/;
const INVALID = "Importação inválida. Recarregue a página.";
const CLOSED = "Esta importação já foi encerrada. Comece outra.";

const newMove = ({ officeId, at }: Pick<OpenBook, "officeId" | "at">, code: string, actor: PartnerActor) => ({ id: xmlMoveId(officeId, code), organizationId: ORG_ID, officeId, byId: actor.id, byName: actor.name, createdAt: at, updatedAt: at });

async function readMove<T extends XmlImport | XmlExport>(book: OpenBook, id: string): Promise<T | undefined> {
  return (await readOwn<T>(book, COLLECTIONS.partnerXmlMoves, [id])).get(id);
}

const newImport = (book: OpenBook, code: string, actor: PartnerActor): XmlImport => ({ ...newMove(book, code, actor), type: "importacao", status: "andamento", files: 0, tally: EMPTY_TALLY, clients: {}, months: {}, refused: 0, problems: [], formats: [], skipped: 0, blocks: {} });

/** A importação em andamento desta pessoa. O primeiro lote que chega a abre. */
async function openImport(book: OpenBook, code: string, actor: PartnerActor): Promise<XmlImport> {
  const move = await readMove<XmlImport>(book, xmlMoveId(book.officeId, code));
  if (!move) return newImport(book, code, actor);
  if (move.type !== "importacao" || move.status !== "andamento" || move.byId !== actor.id) throw new BusinessError(CLOSED);
  return move;
}

export interface XmlBatch {
  /** Código que o navegador deu à importação. */
  code: string;
  /** Ordem do lote: o reenviado não conta duas vezes. */
  batch: number;
  files: readonly PackedXml[];
}

/** Um lote de arquivos, em blocos: cada bloco entra inteiro ou não entra. */
export async function storeXmls(office: XmlOffice, { code, batch, files }: XmlBatch, actor: PartnerActor, clock = now): Promise<void> {
  if (!IMPORT_CODE.test(code) || !Number.isInteger(batch) || batch < 0 || batch > 100_000) throw new BusinessError(INVALID);
  if (!files.length || files.length > XML_BATCH_FILES) throw new BusinessError(`Mande de 1 a ${XML_BATCH_FILES} arquivos por lote.`);
  const items: IncomingXml[] = [];
  const refused: XmlRefusedFile[] = [];
  let opened = 0;
  for (const file of files) {
    const read = openPackedXml(file);
    opened += read.opened;
    // O último pode passar: um arquivo só já tem o próprio limite.
    if (opened > XML_BATCH_OPEN_BYTES + XML_MAX_BYTES) throw new BusinessError("O lote abre grande demais. Mande menos arquivos por vez.");
    items.push(...read.items);
    refused.push(...read.refused);
  }
  if ((await sumField(COLLECTIONS.partnerXmlBoxes, "bytes")) > XML_TOTAL_BYTES) throw new BusinessError("O espaço do XMLInter acabou. Fale com a Intercert.");
  // Mesmo sem nota nenhuma, um bloco: o que foi recusado vai para o histórico.
  for (let index = 0; index === 0 || index * BLOCK < items.length; index++) {
    const block = items.slice(index * BLOCK, (index + 1) * BLOCK);
    await inBook(office.id, clock, async (book) => {
      const move = await openImport(book, code, actor);
      if ((move.blocks[batch] ?? 0) > index) return;
      const notes = await readOwn<XmlNote>(book, COLLECTIONS.partnerXmls, noteIdsOf(block, office.id));
      const merge = mergeXmls(block, notes, block.length ? await directoryOf(book) : () => undefined, { officeId: office.id, importId: code, now: book.at, replaced: book.box.replaced });
      book.box.replaced = merge.replaced.length ? merge.replaced : undefined;
      const added = merge.changes.filter((c) => !c.before).length;
      if (added && book.box.notes + added > xmlLimit(office)) throw new BusinessError(`O escritório chegou ao limite de ${count(xmlLimit(office), "nota guardada", "notas guardadas")}. Fale com a Intercert para aumentar.`);
      const used = book.box.bytes;
      await saveNotes(book, merge.changes, merge.files);
      if (book.box.bytes > Math.max(used, xmlByteLimit(office))) throw new BusinessError(`As notas do escritório chegaram ao limite de ${formatBytes(xmlByteLimit(office))}. Fale com a Intercert para aumentar.`);
      put(book, COLLECTIONS.partnerXmlMoves, withBlock(move, { changes: merge.changes, tally: merge.tally, batch, index, files: index ? 0 : files.length, refused: index ? [] : refused }));
    });
  }
}

/** O que só o navegador sabe: `skipped` não era XML; `refused` não abriu, com os primeiros em `problems`. */
export interface XmlLeftOut {
  skipped: number;
  refused: number;
  problems: readonly XmlProblemFile[];
  /** Parou antes do fim: arquivos que deviam ter chegado. */
  expected?: number;
}

const auditImport = (officeId: string, actor: PartnerActor, { status, files, tally, refused, formats }: XmlImport): Promise<void> =>
  auditXml(officeId, actor, `Escritório importou ${count(files, "XML", "XML")} no XMLInter${status === "interrompida" ? " (parou antes do fim)" : ""}`, { action: "importar", files, ...tally, refused, formats });

/** Encerra a importação. Encerrar de novo devolve o mesmo resultado. */
export async function finishImport(officeId: string, code: string, left: XmlLeftOut, actor: PartnerActor, clock = now): Promise<XmlImport> {
  if (!IMPORT_CODE.test(code)) throw new BusinessError(INVALID);
  const { move, first } = await inBook(officeId, clock, async (book) => {
    const found = await readMove<XmlImport>(book, xmlMoveId(officeId, code));
    if (found && (found.type !== "importacao" || found.byId !== actor.id)) throw new BusinessError("Importação não encontrada.");
    // Nenhum lote chegou, mas um pode estar a caminho: encerrada mesmo assim, ele é recusado.
    const current = found ?? newImport(book, code, actor);
    if (current.status !== "andamento") return { move: current, first: false };
    const problems = left.problems.map(({ file, reason }) => ({ file: clip(file, 200), reason: clip(reason, 200) }));
    const done: XmlImport = {
      ...current,
      status: "concluida",
      finishedAt: book.at,
      skipped: left.skipped,
      unsent: Math.max(0, (left.expected ?? 0) - current.files) || undefined,
      refused: current.refused + Math.max(left.refused, problems.length),
      problems: [...current.problems, ...problems].slice(0, MAX_PROBLEMS),
      blocks: {},
    };
    put(book, COLLECTIONS.partnerXmlMoves, done);
    return { move: done, first: true };
  });
  if (first && move.files) await auditImport(officeId, actor, move);
  return move;
}

/** Encerra a importação que ninguém encerrou (a aba foi fechada). O que entrou vale, e fica na auditoria de quem importou. */
async function closeAbandoned(officeId: string, moveId: string, before: string, clock: () => Date): Promise<boolean> {
  const move = await inBook(officeId, clock, async (book) => {
    const current = await readMove<XmlImport>(book, moveId);
    // A pessoa pode ter voltado e continuado enquanto isso.
    if (current?.type !== "importacao" || current.status !== "andamento" || current.updatedAt >= before) return null;
    const closed: XmlImport = { ...current, status: "interrompida", finishedAt: book.at, blocks: {} };
    put(book, COLLECTIONS.partnerXmlMoves, closed);
    return closed;
  });
  if (move) await auditImport(officeId, { kind: "parceiro", id: move.byId, name: move.byName }, move);
  return Boolean(move);
}

/**
 * Tira o que só veio nesta importação. O que ela completou (a autorização que faltava, o cancelamento) continua valendo na
 * nota que já estava. Com muitas notas leva mais de uma chamada; enquanto isso, a importação não recebe mais nada.
 */
export async function undoImport(officeId: string, moveId: string, actor: PartnerActor, clock = now): Promise<{ done: boolean; notes: number }> {
  const turn = await inTurns(() =>
    inBook(officeId, clock, async (book) => {
      const move = await readMove<XmlImport>(book, moveId);
      if (move?.type !== "importacao") throw new BusinessError("Importação não encontrada.");
      if (move.status === "desfeita") throw new BusinessError("Esta importação já foi desfeita.");
      const code = moveId.slice(officeId.length + 2);
      const found = await findNotes(book, [["imports", "array-contains", code]], BLOCK);
      const changes = found.map((before): XmlChange => ({ before, after: withoutImport(before, code) }));
      await saveNotes(book, changes);
      const done = found.length < BLOCK;
      // A mesma conta de quando elas entraram: inutilização e evento sem a nota não são notas.
      const notes = changes.filter(({ before, after }) => !after && before!.xml && before!.kind !== "inutilizacao").length;
      put(book, COLLECTIONS.partnerXmlMoves, { ...move, status: done ? "desfeita" : "desfazendo", undone: { at: book.at, byName: actor.name, notes: (move.undone?.notes ?? 0) + notes } });
      return { done, notes };
    }),
  );
  // A cada vez que tira notas: quem fecha a aba no meio também fica registrado.
  if (turn.done || turn.notes) await auditXml(officeId, actor, `Escritório desfez uma importação do XMLInter (${count(turn.notes, "nota", "notas")})`, { action: "desfazer", notes: turn.notes });
  return turn;
}

// ---------------------------------------------------------------------------
// Excluir e ligar ao cliente
// ---------------------------------------------------------------------------

export async function removeXmls(officeId: string, ids: readonly string[], actor: PartnerActor, clock = now): Promise<number> {
  const unique = [...new Set(ids)];
  if (!unique.length || unique.length > XML_MAX_SELECTION) throw new BusinessError(`Escolha de 1 a ${XML_MAX_SELECTION} notas por vez.`);
  const notes = await inBook(officeId, clock, async (book) => {
    const found = await readOwn<XmlNote>(book, COLLECTIONS.partnerXmls, unique);
    await saveNotes(book, [...found.values()].map((before) => ({ before })));
    return found.size;
  });
  if (notes) await auditXml(officeId, actor, `Escritório excluiu ${count(notes, "nota", "notas")} do XMLInter`, { action: "excluir", notes });
  return notes;
}

/** Exclui as notas sem cliente em que este CNPJ ou CPF, ou uma filial dele, aparece. */
export async function removeOrphans(officeId: string, document: string, actor: PartnerActor, clock = now): Promise<{ done: boolean; notes: number }> {
  const turn = await inTurns(() =>
    inBook(officeId, clock, async (book) => {
      const found = await findNotes(book, [["orphan", "==", true], ["docs", "array-contains", familyOf(document)]], BLOCK);
      await saveNotes(book, found.map((before) => ({ before })));
      return { done: found.length < BLOCK, notes: found.length };
    }),
  );
  if (turn.notes) await auditXml(officeId, actor, `Escritório excluiu ${count(turn.notes, "nota", "notas")} sem cliente do XMLInter`, { action: "excluir", notes: turn.notes });
  return turn;
}

/** CNPJ procurados por consulta. */
const SEARCH_DOCS = 60;

/**
 * Liga as notas já guardadas aos clientes que acabaram de entrar. A filial que ganha cadastro próprio leva as notas que
 * estavam na matriz. Com muitas notas leva mais de uma chamada: repetida com os mesmos documentos, continua de onde parou.
 */
export async function relinkXmls(officeId: string, documents: readonly string[], clock = now): Promise<{ done: boolean; notes: number }> {
  if (!documents.length) return { done: true, notes: 0 };
  // Quem está gravando agora pode ter lido o cadastro antigo, e as notas dele ainda não aparecem: espera ele acabar. Os que
  // vierem depois já leem o cadastro novo.
  const stored = await inBook(officeId, clock, async ({ box }) => box.notes);
  if (!stored) return { done: true, notes: 0 };
  const known = directoryFrom(await clientsQuery(officeId).get());
  // Pela raiz do CNPJ, que toda nota dele tem.
  const roots = [...new Set(documents.map(familyOf))];
  const waiting = new Set<string>();
  for (let i = 0; i < roots.length; i += SEARCH_DOCS) {
    const query = orgQuery(COLLECTIONS.partnerXmls, [["officeId", "==", officeId], ["docs", "array-contains-any", roots.slice(i, i + SEARCH_DOCS)]]);
    const { docs } = await query.select("issuer", "recipient", "others", "entry", "events", "links", "issuerClientId").get();
    for (const d of docs) if (relinked(entityOf<XmlNote>(d), known, "")) waiting.add(d.id);
  }
  const ids = [...waiting];
  if (!ids.length) return { done: true, notes: 0 };
  return inTurns(() =>
    inBook(officeId, clock, async (book) => {
      const notes = await readOwn<XmlNote>(book, COLLECTIONS.partnerXmls, ids.slice(0, BLOCK));
      const find = await directoryOf(book);
      const changes = [...notes.values()].flatMap((before): XmlChange[] => {
        const after = relinked(before, find, book.at);
        return after ? [{ before, after }] : [];
      });
      if (changes.length) await saveNotes(book, changes);
      return changes.length;
    }).then((notes) => {
      ids.splice(0, BLOCK);
      return { done: !ids.length, notes };
    }),
  );
}

// ---------------------------------------------------------------------------
// Conferir
// ---------------------------------------------------------------------------

/** Marca (ou desmarca) que os clientes não tiveram notas no mês. Quem tem nota fica de fora. Devolve quantos mudaram. */
export async function setNoMovement(officeId: string, clientIds: readonly string[], month: string, on: boolean, actor: PartnerActor, clock = now): Promise<number> {
  return inBook(officeId, clock, async (book) => {
    const cards = (await openCards(book, clientIds, [month])).filter((card) => on !== Boolean(card.noMovement) && !(on && notesIn(card)));
    for (const card of cards) put(book, COLLECTIONS.partnerXmlMonths, { ...card, noMovement: on ? { at: book.at, byName: actor.name } : undefined });
    return cards.length;
  });
}

/** Registra que o escritório pediu ao cliente o que falta nestes meses, para ninguém pedir de novo sem querer. */
export async function markAsked(officeId: string, clientId: string, months: readonly string[], actor: PartnerActor, clock = now): Promise<void> {
  await inBook(officeId, clock, async (book) => {
    for (const card of await openCards(book, [clientId], months)) put(book, COLLECTIONS.partnerXmlMonths, { ...card, asked: { at: book.at, byName: actor.name } });
  });
}

/** Muda os números dispensados de uma série e refaz o que falta. */
async function changeExcuses(officeId: string, seriesId: string, clock: () => Date, change: (series: XmlSeries, at: string) => XmlSeries["excused"]): Promise<void> {
  await inBook(officeId, clock, async (book) => {
    const series = (await readOwn<XmlSeries>(book, COLLECTIONS.partnerXmlSeries, [seriesId])).get(seriesId);
    if (!series) throw new BusinessError("Série não encontrada. Recarregue a página.");
    const deltas: MonthDeltas = new Map();
    const next = settleSeries(series, { ...series, excused: change(series, book.at) }, deltas);
    const cards = await saveCards(book, deltas);
    put(book, COLLECTIONS.partnerXmlSeries, next);
    for (const card of cards) put(book, COLLECTIONS.partnerXmlMonths, card);
  });
}

/** Números que não serão cobrados: o cliente disse que não usou, ou a nota não é de interesse. */
export async function excuseNumbers(officeId: string, input: { seriesId: string; ranges: readonly NumberRange[]; reason: string }, actor: PartnerActor, clock = now): Promise<void> {
  const reason = clip(input.reason.trim(), 200);
  if (!reason) throw new BusinessError("Diga por que estes números não precisam ser cobrados.");
  if (!input.ranges.length || input.ranges.some(([from, to]) => ![from, to].every((n) => Number.isSafeInteger(n) && n > 0) || from > to)) throw new BusinessError("Números inválidos.");
  const numbers = formatRanges(joinRanges(input.ranges));
  await changeExcuses(officeId, input.seriesId, clock, ({ excused }, at) => {
    if (excused.length >= MAX_EXCUSES) throw new BusinessError(`Esta série já tem ${MAX_EXCUSES} dispensas.`);
    return [...excused.filter((e) => e.numbers !== numbers), { numbers, reason, at, byName: actor.name }];
  });
}

/** Volta a cobrar os números de uma dispensa. */
export const restoreNumbers = (officeId: string, { seriesId, numbers }: { seriesId: string; numbers: string }, clock = now): Promise<void> =>
  changeExcuses(officeId, seriesId, clock, ({ excused }) => excused.filter((e) => e.numbers !== numbers));

// ---------------------------------------------------------------------------
// Exportar
// ---------------------------------------------------------------------------

/** Clientes por consulta: cada um são três valores procurados (os lados). */
const CLIENTS_PER_QUERY = 30;

/** Consultas que, juntas, trazem as notas dos meses pedidos. A nota entre dois clientes pode vir em mais de uma. */
export function exportQueries(officeId: string, cards: readonly XmlExportCard[]): Query[] {
  const months = new Map<string, XmlExportCard[]>();
  for (const card of cards) months.set(card.month, [...(months.get(card.month) ?? []), card]);
  return [...months].flatMap(([month, list]) =>
    Array.from({ length: Math.ceil(list.length / CLIENTS_PER_QUERY) }, (_, i) => {
      const part = list.slice(i * CLIENTS_PER_QUERY, (i + 1) * CLIENTS_PER_QUERY);
      const links = part.flatMap(({ clientId }) => ["saida", "entrada", "outra"].map((side) => `${clientId}|${side}`));
      const query = orgQuery(COLLECTIONS.partnerXmls, [["officeId", "==", officeId], ["month", "==", month], ["links", "array-contains-any", links]]);
      const since = part.every((c) => c.since) && part.map((c) => c.since!).sort()[0];
      return since ? query.where("touchedAt", ">", since) : query;
    }),
  );
}

export interface XmlExportRequest {
  clientIds: readonly string[];
  months: readonly string[];
  layout: XmlLayout;
  onlyNew: boolean;
}

/**
 * Abre a exportação: o que vai e até que instante. Fica pendente até o arquivo ser entregue inteiro; só então os meses
 * contam como exportados.
 */
export async function startExport(officeId: string, { clientIds, months, layout, onlyNew }: XmlExportRequest, actor: PartnerActor, clock = now): Promise<XmlExport> {
  if (!clientIds.length || !months.length || !months.every(isMonthKey)) throw new BusinessError("Escolha ao menos um cliente e um mês.");
  // Com a trava na mão, só o instante e os cartões. Contar pode levar segundos, e quem importa não espera por isso: o que
  // chegar enquanto isso é de depois do instante, e fica de fora aqui como ficará no download.
  const { at, cards, whole } = await inBook(officeId, clock, async (book) => {
    const known = await readOwn<XmlMonth>(book, COLLECTIONS.partnerXmlMonths, [...new Set(clientIds)].flatMap((id) => months.map((month) => xmlMonthId(id, month))));
    const chosen = exportCards([...known.values()].filter((card) => Object.keys(card.totals).length), onlyNew);
    // Cada nota tem um emitente só: a soma das saídas já diz quando passa, sem trazer tudo do banco.
    return { at: book.at, cards: chosen, whole: chosen.filter((card) => !card.since).reduce((sum, card) => sum + sideSum(known.get(xmlMonthId(card.clientId, card.month))!, "saida").n, 0) };
  });
  const tooMany = (what: string, max = XML_EXPORT_MAX) => new BusinessError(`São ${what}, e cada exportação leva até ${max.toLocaleString("pt-BR")}. Escolha menos clientes ou meses.`);
  if (whole > XML_EXPORT_MAX) throw tooMany(`pelo menos ${whole.toLocaleString("pt-BR")} notas`);
  const linksIn = exportFilter(cards, at);
  const found = new Set<string>();
  let files = 1;
  for (const query of exportQueries(officeId, cards)) {
    const { docs } = await query.select("links", "month", "createdAt", "touchedAt", "xml", "events").get();
    for (const note of docs.map((d) => entityOf<XmlNote>(d))) {
      const links = found.has(note.id) ? 0 : linksIn(note).length;
      if (!links) continue;
      found.add(note.id);
      files += exportFileCount(note, links, layout);
    }
  }
  // O cartão mudou, mas nenhuma nota: só houve exclusão, e quem já exportou precisa refazer o mês.
  if (!found.size && onlyNew && cards.length) throw new BusinessError("Desde a última exportação, só houve notas excluídas. Exporte tudo para refazer o mês.");
  if (!found.size) throw new BusinessError(onlyNew ? "Nada mudou desde a última exportação." : "Nenhuma nota para exportar.");
  if (found.size > XML_EXPORT_MAX) throw tooMany(count(found.size, "nota", "notas"));
  if (files > ZIP_MAX_FILES) throw tooMany(`${files.toLocaleString("pt-BR")} arquivos`, ZIP_MAX_FILES);
  const { id, ...move } = newMove({ officeId, at }, newId(COLLECTIONS.partnerXmlMoves), actor);
  return create<XmlExport>(COLLECTIONS.partnerXmlMoves, { ...move, type: "exportacao", layout, onlyNew, at, cards, notes: found.size }, id);
}

/** O arquivo foi entregue inteiro: os meses passam a contar como exportados. Baixar de novo não muda mais nada. */
export async function finishExport(officeId: string, moveId: string, actor: PartnerActor, clock = now): Promise<void> {
  const mark = async (book: OpenBook) => {
    const current = await readMove<XmlExport>(book, moveId);
    if (current?.type !== "exportacao" || current.finishedAt) return null;
    const known = await readOwn<XmlMonth>(book, COLLECTIONS.partnerXmlMonths, current.cards.map((c) => xmlMonthId(c.clientId, c.month)));
    for (const card of known.values()) {
      const next = withExport(card, current.at, current.byName);
      if (next !== card) put(book, COLLECTIONS.partnerXmlMonths, next);
    }
    put(book, COLLECTIONS.partnerXmlMoves, { ...current, finishedAt: book.at });
    return current;
  };
  const move = await untilFree(() => inBook(officeId, clock, mark));
  if (move) await auditXml(officeId, actor, `Escritório exportou ${count(move.notes, "nota", "notas")} do XMLInter`, { action: "exportar", notes: move.notes, layout: move.layout });
}

// ---------------------------------------------------------------------------
// Varredura diária
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
/** Importação sem novidade há mais que isto: ninguém vai encerrá-la. */
const ABANDONED_MS = DAY_MS;
/** Clientes cadastrados neste prazo têm a ligação das notas refeita: dois dias, para uma rodada poder falhar. */
const RECENT_CLIENTS_MS = 2 * DAY_MS;

export interface XmlSweepResult extends OfficeRun {
  /** Notas que faltava ligar a um cliente. */
  linked: number;
  /** Importações paradas no meio. */
  closed: number;
}

/**
 * Liga as notas a quem foi cadastrado há pouco, se a ligação que roda depois do cadastro falhou ou o módulo estava desligado,
 * e encerra as importações que pararam no meio. Vale para todo escritório com notas, com o módulo ligado ou não.
 */
export async function sweepXml(today: Date = new Date(), { deadline }: { deadline?: number } = {}): Promise<XmlSweepResult> {
  const ago = (ms: number) => new Date(today.getTime() - ms).toISOString();
  const [recent, boxes, stalled] = await Promise.all([
    orgQuery(COLLECTIONS.partnerOfficeClients).where("createdAt", ">=", ago(RECENT_CLIENTS_MS)).select("officeId", "document").get(),
    orgQuery(COLLECTIONS.partnerXmlBoxes).where("notes", ">", 0).select("notes").get(),
    orgQuery(COLLECTIONS.partnerXmlMoves, [["status", "==", "andamento"]]).where("updatedAt", "<", ago(ABANDONED_MS)).select("officeId").get(),
  ]);
  const work = new Map<string, { id: string; documents: string[]; moves: string[] }>();
  const of = (id: string) => work.get(id) ?? work.set(id, { id, documents: [], moves: [] }).get(id)!;
  const stored = new Set(boxes.docs.map((d) => d.id));
  for (const d of recent.docs) if (stored.has(String(d.get("officeId")))) of(String(d.get("officeId"))).documents.push(String(d.get("document")));
  for (const d of stalled.docs) of(String(d.get("officeId"))).moves.push(d.id);
  const out = { linked: 0, closed: 0 };
  const run = await eachOffice("xmlinter", [...work.values()], today, deadline, async ({ id, documents, moves }) => {
    for (const move of moves) if (await untilFree(() => closeAbandoned(id, move, ago(ABANDONED_MS), now))) out.closed++;
    for (let done = !documents.length; !done; ) {
      const turn = await untilFree(() => relinkXmls(id, documents));
      out.linked += turn.notes;
      done = turn.done;
    }
  });
  return { ...run, ...out };
}
