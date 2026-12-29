/**
 * Portal do Contador — XMLInter (seção 8.8): as notas dos clientes do escritório. Puro.
 *
 * O XML é lido em `fiscal-xml`. Aqui ele vira uma linha do escritório, ligada aos clientes que participam dela, e soma no
 * cartão do mês de cada um. Importar, completar, cancelar, ligar a um cliente novo e excluir passam pelo mesmo caminho: a
 * diferença entre a nota de antes e a de depois. É o que mantém os cartões e a numeração certos sem refazer nada do zero.
 */
import type { BaseEntity } from "../types";
import { clip } from "../../lib/text";
import { XML_KINDS, keyInfo, type XmlKind, type XmlPurpose, type XmlTax } from "./fiscal-keys";
import type { XmlDoc, XmlEventDoc, XmlNoteDoc, XmlParty, XmlStatus, XmlVoidDoc } from "./fiscal-xml";
import { wordsOf } from "./office-drive";
import { addNumbers, isSharedSerie, joinRanges, formatRanges, parseRanges, seriesStatus, setNumbers, withoutRanges, type XmlSeries } from "./xml-series";

// ---------------------------------------------------------------------------
// Dados
// ---------------------------------------------------------------------------

/**
 * Situação da nota, já com os eventos. sem-autorizacao: XML sem a resposta da Sefaz · divergente: a autorização é de outra
 * versão do XML · sem-xml: só o evento chegou.
 */
export const XML_STATES = ["autorizada", "cancelada", "denegada", "sem-autorizacao", "divergente", "sem-xml", "inutilizada"] as const;
export type XmlState = (typeof XML_STATES)[number];
/** O que pede providência. Cancelada sem o XML não pede: já se sabe que não vale. */
const PENDING_STATES: ReadonlySet<XmlState> = new Set(["sem-autorizacao", "divergente", "sem-xml"]);
/** Entra na soma: foi autorizada e não foi cancelada. */
const VALID_STATES: ReadonlySet<XmlState> = new Set(["autorizada", "divergente"]);
export const isValidState = (state: XmlState): boolean => VALID_STATES.has(state);

/**
 * O que a nota é para o cliente. saida: ele emitiu · entrada: comprou, tomou o serviço, pagou o frete ou emitiu a própria
 * nota de entrada · outra: só participa (o remetente que não paga o frete); aparece, mas não soma.
 */
export const XML_SIDES = ["saida", "entrada", "outra"] as const;
export type XmlSide = (typeof XML_SIDES)[number];

/** Conteúdo guardado, comprimido, em `partner_xml_files`. */
export interface XmlContent {
  /** Tamanho do XML. */
  size: number;
  /** Tamanho comprimido. */
  bytes: number;
  crc: number;
}

/** O conteúdo de uma nota ou de um evento. Id = o da nota ou `eventFileId`. */
export interface XmlFile extends BaseEntity {
  officeId: string;
  noteId: string;
  /** Comprimido (deflate cru), em base64. */
  data: string;
}

export interface XmlNoteEvent extends Pick<XmlEventDoc, "code" | "seq" | "label" | "at" | "protocol" | "text" | "author"> {
  cancels?: true;
  /** Ausente quando o evento foi deduzido de outra nota (a que a substitui). */
  xml?: XmlContent;
}

/** Uma nota do escritório. Id = `<escritório>__<chave>`. */
export interface XmlNote extends BaseEntity {
  officeId: string;
  kind: XmlKind;
  key?: string;
  model?: string;
  serie?: string;
  number: number;
  /** Inutilização: último número da faixa. */
  lastNumber?: number;
  /** Ausente enquanto só o evento chegou. */
  issuedOn?: string;
  month: string;
  /** Ordem das listas: o dia da emissão ou, enquanto só o evento chegou, o primeiro do mês. */
  day: string;
  issuer: XmlParty;
  recipient?: XmlParty;
  others?: XmlParty[];
  entry?: true;
  purpose?: XmlPurpose;
  nature?: string;
  cfops?: string[];
  /** Centavos. */
  total: number;
  taxes?: Partial<Record<XmlTax, number>>;
  protocol?: string;
  /** Como está no XML; `state` é a de agora. */
  status?: XmlStatus;
  mismatch?: true;
  /** Dia do cancelamento, quando ele vem na própria nota (prefeituras). */
  cancelledAt?: string;
  state: XmlState;
  pending?: true;
  xml?: XmlContent;
  events: XmlNoteEvent[];
  /** Quem é cliente do escritório na nota: "<cliente>|<lado>" e, para o filtro sem cliente, só o lado. */
  links: string[];
  /** Cliente que emitiu: é dele a numeração. */
  issuerClientId?: string;
  /** Ninguém na nota é cliente. */
  orphan?: true;
  /** CNPJ e CPF de quem participa e a raiz (8 primeiros) de cada CNPJ: é como o cliente novo acha as notas dele. */
  docs: string[];
  /** Começos das palavras dos nomes, para a busca. */
  terms: string[];
  /** Importações em que ela veio (até `MAX_NOTE_IMPORTS`): sem nenhuma, a nota sai. */
  imports: string[];
  /** Última mudança no que se exporta. */
  touchedAt: string;
}

export interface XmlSum {
  n: number;
  /** Centavos. */
  v: number;
}

/** Quem marcou, e quando. */
export interface XmlMark {
  at: string;
  byName: string;
}

/** O mês de um cliente, já somado. Id = `<cliente>__<aaaa-mm>`. */
export interface XmlMonth extends BaseEntity {
  officeId: string;
  clientId: string;
  month: string;
  /** Por "<lado>.<tipo>.<situação>". */
  totals: Record<string, XmlSum>;
  /** Números que faltam nas séries dele. */
  missing: number;
  /** Alguém confirmou que o cliente não teve notas. Some quando chega uma. */
  noMovement?: XmlMark;
  /** Quando o escritório pediu ao cliente o que falta. */
  asked?: XmlMark;
  /** Última mudança nas notas. */
  touchedAt?: string;
  exportedAt?: string;
  exportedByName?: string;
  /** Mudou depois de exportado. */
  changed?: true;
}

/** O que o escritório guarda. Id = escritório. É também a trava de toda mudança nas notas dele. */
export interface XmlBox extends BaseEntity {
  officeId: string;
  notes: number;
  /** Notas em que ninguém é cliente. */
  orphans: number;
  /** Conteúdo comprimido. */
  bytes: number;
  /** Instante da última mudança: a próxima é sempre depois, mesmo com o relógio de outro servidor atrasado. */
  at: string;
}

const MAX_NOTE_IMPORTS = 5;

export const xmlNoteId = (officeId: string, docId: string): string => `${officeId}__${docId}`;
export const xmlMonthId = (clientId: string, month: string): string => `${clientId}__${month}`;
export const eventFileId = (noteId: string, event: Pick<XmlNoteEvent, "code" | "seq">): string => `${noteId}~${event.code}-${event.seq}`;
/** Conteúdos guardados de uma nota. */
export const contentIds = (note: Pick<XmlNote, "id" | "xml" | "events">): string[] => [...(note.xml ? [note.id] : []), ...note.events.flatMap((e) => (e.xml ? [eventFileId(note.id, e)] : []))];
export const storedBytes = (note: Pick<XmlNote, "xml" | "events">): number => (note.xml?.bytes ?? 0) + note.events.reduce((sum, e) => sum + (e.xml?.bytes ?? 0), 0);

export const linksOf = (note: Pick<XmlNote, "links">): { clientId: string; side: XmlSide }[] =>
  note.links.flatMap((link) => {
    const cut = link.lastIndexOf("|");
    return cut < 0 ? [] : [{ clientId: link.slice(0, cut), side: link.slice(cut + 1) as XmlSide }];
  });

// ---------------------------------------------------------------------------
// Situação e cliente
// ---------------------------------------------------------------------------

export function stateOf(note: Pick<XmlNote, "kind" | "xml" | "status" | "mismatch" | "events">): XmlState {
  if (note.kind === "inutilizacao") return "inutilizada";
  if (note.status === "cancelada" || note.events.some((e) => e.cancels)) return "cancelada";
  if (!note.xml) return "sem-xml";
  if (note.status === "autorizada") return note.mismatch ? "divergente" : "autorizada";
  return note.status ?? "sem-xml";
}

export const cancelledOn = (note: Pick<XmlNote, "events" | "cancelledAt">): string | undefined => (note.events.find((e) => e.cancels)?.at ?? note.cancelledAt)?.slice(0, 10);

/** O que matriz e filiais têm em comum: a raiz do CNPJ. O CPF é só dele. */
export const familyOf = (document: string): string => (document.length === 14 ? document.slice(0, 8) : document);

/** Cliente do escritório por CNPJ ou CPF. */
export type XmlDirectory = (doc: string | undefined) => string | undefined;

/**
 * O CNPJ exato vence. A filial sem cadastro é do cliente de mesma raiz, se houver um só; havendo mais, da matriz (/0001),
 * se ela for cliente.
 */
export function clientDirectory(clients: readonly { id: string; document: string }[]): XmlDirectory {
  const exact = new Map(clients.map((c) => [c.document, c.id]));
  const family = new Map<string, { id: string; document: string }[]>();
  for (const client of clients) family.set(familyOf(client.document), [...(family.get(familyOf(client.document)) ?? []), client]);
  return (doc) => {
    if (!doc) return undefined;
    const same = family.get(familyOf(doc)) ?? [];
    return exact.get(doc) ?? (same.length === 1 ? same[0] : same.find((c) => c.document.slice(8, 12) === "0001"))?.id;
  };
}

/** Liga a nota aos clientes. Cada cliente tem um lado só: quem emitiu para a própria filial vê uma saída. */
export function linkNote(note: XmlNote, find: XmlDirectory): XmlNote {
  const issuer = find(note.issuer.doc) ?? note.issuerClientId;
  const sides = new Map<string, XmlSide>();
  const add = (clientId: string | undefined, side: XmlSide) => {
    if (clientId && !sides.has(clientId)) sides.set(clientId, side);
  };
  add(issuer, note.entry ? "entrada" : "saida");
  // Nota de entrada emitida por outra empresa: para o cliente que está nela, não é uma compra.
  add(find(note.recipient?.doc), note.entry ? "outra" : "entrada");
  for (const other of note.others ?? []) add(find(other.doc), "outra");
  return { ...note, links: [...new Set(sides.values()), ...[...sides].map(([clientId, side]) => `${clientId}|${side}`)], issuerClientId: issuer, orphan: !sides.size || undefined };
}

/** Situação e clientes de agora. */
function settled(note: XmlNote, find: XmlDirectory): XmlNote {
  const state = stateOf(note);
  return linkNote({ ...note, state, pending: PENDING_STATES.has(state) || undefined }, find);
}

const TERM_SIZES = [2, 3, 4, 6, 8, 12];
const TERMS_IGNORED = new Set(["de", "da", "do", "das", "dos", "ltda", "me", "epp", "sa", "eireli"]);

/** Começos das palavras em tamanhos fixos: a busca corta o que foi digitado no maior deles e confere o resto no nome. */
const termsOf = (names: readonly (string | undefined)[]): string[] => [
  ...new Set(names.flatMap((name) => wordsOf(name ?? "")).flatMap((word) => (TERMS_IGNORED.has(word) ? [] : TERM_SIZES.filter((n) => n <= word.length).map((n) => word.slice(0, n))))),
];

/** Pedaços que a consulta procura para o que foi digitado. */
export const xmlSearchTerms = (q: string): string[] => [
  ...new Set(wordsOf(q).flatMap((word) => (word.length < TERM_SIZES[0] || TERMS_IGNORED.has(word) ? [] : [word.slice(0, TERM_SIZES.findLast((n) => n <= word.length))]))),
];

// ---------------------------------------------------------------------------
// O XML que chega
// ---------------------------------------------------------------------------

export interface IncomingXml extends XmlContent {
  doc: XmlDoc;
  /** Conteúdo comprimido, em base64. */
  data: string;
}

export interface XmlChange {
  before?: XmlNote;
  after?: XmlNote;
}

/** O que uma importação fez. */
export interface XmlTally {
  /** Documentos lidos. */
  read: number;
  added: number;
  /** Já estavam, mas sem o XML ou sem a autorização. */
  completed: number;
  repeated: number;
  events: number;
  voids: number;
  /** Notas novas de quem não é cliente. */
  orphans: number;
}

export const EMPTY_TALLY: XmlTally = { read: 0, added: 0, completed: 0, repeated: 0, events: 0, voids: 0, orphans: 0 };

export interface XmlMerge {
  changes: XmlChange[];
  files: Pick<XmlFile, "id" | "noteId" | "data">[];
  tally: XmlTally;
}

export interface XmlContext {
  officeId: string;
  importId: string;
  now: string;
}

/** A NFS-e que substitui outra cancela a primeira: a prefeitura registra esse evento sozinha. */
function replacedBy(doc: XmlDoc): XmlEventDoc | null {
  const old = doc.type === "nota" && doc.replaces ? keyInfo(doc.replaces) : null;
  if (!old || doc.type !== "nota" || old.id === doc.id) return null;
  return { type: "evento", noteId: old.id, key: old.key, kind: old.kind, code: "e105102", seq: 1, label: "Cancelamento por substituição", at: doc.issuedOn, cancels: true, text: `Substituída pela nota ${doc.number}.` };
}

/** Identidade de outra nota de serviço com o mesmo prestador, número e mês (ele tem inscrição em duas prefeituras). */
const twinId = (doc: XmlNoteDoc): string => doc.key ?? `${doc.id}-${doc.total}`;

/** Linhas que a gravação precisa ter lido antes de `mergeXmls`. */
export function noteIdsOf(incoming: readonly IncomingXml[], officeId: string): string[] {
  const idsOf = (doc: XmlDoc): string[] => {
    if (doc.type === "evento") return [doc.noteId, ...(doc.key ? [doc.key] : [])];
    const replaced = replacedBy(doc);
    return [doc.id, ...(doc.type === "nota" && doc.kind === "nfse" ? [twinId(doc)] : []), ...(replaced ? idsOf(replaced) : [])];
  };
  return [...new Set(incoming.flatMap(({ doc }) => idsOf(doc)))].map((id) => xmlNoteId(officeId, id));
}

/** O XML novo vale mais que o guardado: trouxe a autorização, a versão autorizada ou o cancelamento. */
function isBetter(doc: XmlNoteDoc, note: XmlNote): boolean {
  if (doc.status === "sem-autorizacao") return false;
  if (note.status === "sem-autorizacao" || (note.mismatch && !doc.mismatch)) return true;
  return doc.status === "cancelada" && note.status !== "cancelada";
}

/** Junta os documentos lidos ao que o escritório já tem. `notes` traz as linhas de `noteIdsOf` que existem. */
export function mergeXmls(incoming: readonly IncomingXml[], notes: ReadonlyMap<string, XmlNote>, find: XmlDirectory, { officeId, importId, now }: XmlContext): XmlMerge {
  const after = new Map<string, XmlNote>();
  const files = new Map<string, XmlMerge["files"][number]>();
  const tally = { ...EMPTY_TALLY };
  const read = (docId: string) => after.get(xmlNoteId(officeId, docId)) ?? notes.get(xmlNoteId(officeId, docId));
  const importsOf = (note: Pick<XmlNote, "imports">) => (note.imports.includes(importId) || note.imports.length >= MAX_NOTE_IMPORTS ? note.imports : [...note.imports, importId]);
  const keep = (id: string, noteId: string, { data, size, bytes, crc }: IncomingXml): XmlContent => {
    files.set(id, { id, noteId, data });
    return { size, bytes, crc };
  };
  const save = (docId: string, fields: NoteFields, current: XmlNote | undefined, changes: Partial<XmlNote>): XmlNote => {
    const id = xmlNoteId(officeId, docId);
    const base = { id, organizationId: "", createdAt: now, updatedAt: now, officeId, events: [], links: [], state: "sem-xml" as const, imports: [] };
    const { createdAt, events, imports, issuerClientId } = current ?? { ...base, issuerClientId: undefined };
    const day = fields.issuedOn ?? `${fields.month}-01`;
    const note = settled({ ...base, ...fields, day, createdAt, events, issuerClientId, imports: importsOf({ imports }), touchedAt: now, ...changes }, find);
    after.set(id, note);
    return note;
  };
  const repeat = (docId: string, current: XmlNote) => {
    tally.repeated++;
    if (importsOf(current) !== current.imports) after.set(xmlNoteId(officeId, docId), { ...current, imports: importsOf(current) });
  };

  const receiveNote = (item: IncomingXml, doc: XmlNoteDoc | XmlVoidDoc) => {
    const same = read(doc.id);
    const isOther = doc.type === "nota" && doc.kind === "nfse" && same?.xml && same.total !== doc.total && !(doc.key && doc.key === same.key);
    const docId = isOther ? twinId(doc) : doc.id;
    const current = read(docId);
    if (current?.xml && (doc.type === "inutilizacao" || !isBetter(doc, current))) return repeat(docId, current);
    const id = xmlNoteId(officeId, docId);
    const fields = doc.type === "nota" ? noteFields(doc) : voidFields(doc);
    const saved = save(docId, { ...fields, key: fields.key ?? current?.key }, current, { xml: keep(id, id, item) });
    if (doc.type === "inutilizacao") tally.voids++;
    else if (current) tally.completed++;
    else tally.added++;
    if (saved.orphan && !current) tally.orphans++;
  };

  /** Sem `item`, o evento foi deduzido de outra nota: não tem XML nem entra na conta. */
  const receiveEvent = (doc: XmlEventDoc, item?: IncomingXml) => {
    const same = read(doc.noteId);
    // A nota guardada com esta identidade tem outra chave: o evento é da outra.
    const docId = doc.key && same?.key && same.key !== doc.key ? doc.key : doc.noteId;
    const current = read(docId);
    const known = current?.events.find((e) => e.code === doc.code && e.seq === doc.seq);
    if (current && known && (known.xml || !item)) return item && repeat(docId, current);
    const { code, seq, label, at, protocol, text, author } = doc;
    const id = xmlNoteId(officeId, docId);
    const event: XmlNoteEvent = { code, seq, label, at, protocol, text, author, cancels: doc.cancels || undefined, xml: item && keep(eventFileId(id, doc), id, item) };
    const events = [...(current?.events ?? []).filter((e) => e !== known), event].sort((a, b) => a.at.localeCompare(b.at));
    save(docId, current ?? fieldsOfKey(doc), current, { events });
    if (item) tally.events++;
  };

  for (const item of incoming) {
    tally.read++;
    if (item.doc.type === "evento") receiveEvent(item.doc, item);
    else receiveNote(item, item.doc);
    const replaced = replacedBy(item.doc);
    if (replaced) receiveEvent(replaced);
  }
  return { changes: [...after.values()].map((note) => ({ before: notes.get(note.id), after: note })), files: [...files.values()], tally };
}

const docsOf = (parties: readonly (XmlParty | undefined)[]): string[] => [...new Set(parties.flatMap((p) => (p?.doc ? [p.doc, familyOf(p.doc)] : [])))];

/** O que vem do documento; o resto é do escritório. */
type NoteFields = Omit<XmlNote, keyof BaseEntity | "officeId" | "day" | "events" | "links" | "imports" | "state" | "touchedAt" | "xml">;

function noteFields(doc: XmlNoteDoc): NoteFields {
  const { kind, key, model, serie, number, issuedOn, month, issuer, recipient, others, entry, purpose, nature, cfops, total, taxes, protocol, status, mismatch, cancelledAt } = doc;
  return {
    ...{ kind, key, model, serie, number, issuedOn, month, issuer, recipient, entry, purpose, nature, total, protocol, status, mismatch, cancelledAt },
    others: others.length ? others : undefined,
    cfops: cfops.length ? cfops : undefined,
    taxes: Object.keys(taxes).length ? taxes : undefined,
    docs: docsOf([issuer, recipient, ...others]),
    terms: termsOf([issuer.name, recipient?.name]),
  };
}

/** Nota de que só se conhece a chave, pelo evento que chegou antes dela. */
function fieldsOfKey({ key, kind, at }: XmlEventDoc): NoteFields {
  const info = keyInfo(key ?? "");
  const issuer: XmlParty = info ? { doc: info.issuer } : {};
  return { kind, key, model: info?.model, serie: info?.serie, number: info?.number ?? 0, month: info?.month ?? at.slice(0, 7), issuer, total: 0, docs: docsOf([issuer]), terms: [] };
}

function voidFields(doc: XmlVoidDoc): NoteFields {
  return {
    kind: "inutilizacao",
    model: doc.model,
    serie: doc.serie,
    number: doc.from,
    lastNumber: doc.to,
    issuedOn: doc.issuedOn,
    month: doc.month,
    issuer: doc.issuer,
    total: 0,
    protocol: doc.protocol,
    nature: doc.text && clip(doc.text, 200),
    docs: docsOf([doc.issuer]),
    terms: [],
  };
}

/** A nota depois de desfazer uma importação: só sai a que não veio em nenhuma outra. O que a completou continua valendo. */
export function withoutImport(note: XmlNote, importId: string): XmlNote | undefined {
  const imports = note.imports.filter((id) => id !== importId);
  return imports.length ? { ...note, imports } : undefined;
}

/** A nota com os clientes de agora. null = nada mudou. */
export function relinked(note: XmlNote, find: XmlDirectory, now: string): XmlNote | null {
  const next = linkNote(note, find);
  return next.issuerClientId === note.issuerClientId && next.links.join() === note.links.join() ? null : { ...next, touchedAt: now };
}

// ---------------------------------------------------------------------------
// Cartões e numeração, pela diferença
// ---------------------------------------------------------------------------

export interface MonthDelta {
  clientId: string;
  month: string;
  totals: Record<string, XmlSum>;
  missing: number;
  /** Mudou o que se exporta deste cliente. */
  touched: boolean;
}
export type MonthDeltas = Map<string, MonthDelta>;

function deltaOf(deltas: MonthDeltas, clientId: string, month: string): MonthDelta {
  const id = xmlMonthId(clientId, month);
  const found = deltas.get(id) ?? { clientId, month, totals: {}, missing: 0, touched: false };
  deltas.set(id, found);
  return found;
}

const contentStamp = (note: XmlNote): string => JSON.stringify([note.xml?.crc, note.xml?.size, ...note.events.map((e) => [e.code, e.seq, e.xml?.crc])]);

/** A mudança não mexe na numeração: mesmos números, na mesma série e no mesmo mês. */
function sameNumbers(before: XmlNote, after: XmlNote): boolean {
  const [a, b] = [seriesOf(before), seriesOf(after)];
  return a?.id === b?.id && a?.clientId === b?.clientId && before.month === after.month && before.number === after.number && before.lastNumber === after.lastNumber;
}

/** Soma nos cartões a diferença de cada nota. */
function countNotes(changes: readonly XmlChange[], deltas: MonthDeltas): void {
  for (const { before, after } of changes) {
    const parts = (note: XmlNote | undefined) => new Map((note ? linksOf(note) : []).map(({ clientId, side }) => [clientId, { month: note!.month, key: `${side}.${note!.kind}.${note!.state}`, v: note!.total }]));
    const [was, is] = [parts(before), parts(after)];
    const sameContent = before && after && contentStamp(before) === contentStamp(after);
    for (const clientId of new Set([...was.keys(), ...is.keys()])) {
      const [a, b] = [was.get(clientId), is.get(clientId)];
      if (sameContent && a && b && a.month === b.month && a.key === b.key && a.v === b.v) continue;
      for (const [part, sign] of [[a, -1], [b, 1]] as const) {
        if (!part) continue;
        const delta = deltaOf(deltas, clientId, part.month);
        const sum = (delta.totals[part.key] ??= { n: 0, v: 0 });
        sum.n += sign;
        sum.v += sign * part.v;
        delta.touched = true;
      }
    }
  }
}

/** O que é preciso da nota para saber a série dela. */
export type XmlNumbered = Pick<XmlNote, "officeId" | "kind" | "model" | "serie" | "number" | "issuedOn" | "month" | "issuer" | "issuerClientId">;

/** Série a que a nota pertence. undefined = numeração que não se controla. */
export function seriesOf(note: XmlNumbered): Pick<XmlSeries, "id" | "clientId" | "issuer" | "model" | "serie"> | undefined {
  const issuer = note.issuer.doc;
  if (!note.issuerClientId || !issuer || !note.number) return undefined;
  const [model, serie] = note.kind === "nfse" ? ["nfse", (note.issuedOn ?? note.month).slice(0, 4)] : [note.model, note.serie];
  if (!model || !serie || isSharedSerie(model, serie)) return undefined;
  return { id: `${note.officeId}__${issuer}__${model}__${serie}`, clientId: note.issuerClientId, issuer, model, serie };
}

const renumbering = (changes: readonly XmlChange[]) => changes.filter(({ before, after }) => !(before && after && sameNumbers(before, after)));

/** Notas que saem ou entram na numeração. As outras mudadas continuam contando nos meses refeitos. */
export const renumberedIds = (changes: readonly XmlChange[]): Set<string> => new Set(renumbering(changes).map(({ before, after }) => (before ?? after)!.id));

export const seriesIdsOf = (changes: readonly XmlChange[]): string[] => [...new Set(renumbering(changes).flatMap(({ before, after }) => [before, after].flatMap((n) => (n && seriesOf(n)?.id) || [])))];

/** Meses de séries que perderam alguma nota: os números deles são refeitos com as que ficaram. */
export function shrunkMonths(changes: readonly XmlChange[]): { seriesId: string; issuer: string; month: string }[] {
  const out = new Map<string, { seriesId: string; issuer: string; month: string }>();
  for (const { before } of renumbering(changes)) {
    const was = before && before.kind !== "inutilizacao" ? seriesOf(before) : undefined;
    if (was) out.set(`${was.id}|${before!.month}`, { seriesId: was.id, issuer: was.issuer, month: before!.month });
  }
  return [...out.values()];
}

/** Recalcula o que falta na série e leva a diferença aos cartões. */
export function settleSeries(before: XmlSeries | undefined, after: XmlSeries, deltas: MonthDeltas): XmlSeries {
  const next = { ...after, ...seriesStatus(after) };
  for (const [series, sign] of [[before, -1], [next, 1]] as const) {
    for (const [month, n] of Object.entries(series?.gaps ?? {})) deltaOf(deltas, series!.clientId, month).missing += sign * n;
  }
  return next;
}

export interface BookChanges {
  series: XmlSeries[];
  deltas: MonthDeltas;
}

/**
 * O que as notas mudam na numeração e nos cartões. `series` traz as de `seriesIdsOf` que existem; `remaining`, os números
 * das notas de cada mês de `shrunkMonths` ("<série>|<mês>"), fora as de `renumberedIds`.
 */
export function planBook(changes: readonly XmlChange[], series: ReadonlyMap<string, XmlSeries>, now: string, remaining: ReadonlyMap<string, readonly number[]> = new Map()): BookChanges {
  const deltas: MonthDeltas = new Map();
  countNotes(changes, deltas);
  const next = new Map<string, XmlSeries>();
  const open = (note: XmlNote): XmlSeries | undefined => {
    const ref = seriesOf(note);
    if (!ref) return undefined;
    const found = next.get(ref.id) ?? series.get(ref.id) ?? { ...ref, organizationId: "", officeId: note.officeId, createdAt: now, updatedAt: now, months: {}, voided: "", excused: [], gaps: {}, gapMonths: [] };
    next.set(ref.id, found);
    return found;
  };
  const patch = (s: XmlSeries, fields: Partial<XmlSeries>) => next.set(s.id, { ...next.get(s.id)!, ...fields });
  const numbered = renumbering(changes);
  for (const { before } of numbered) {
    const s = before && open(before);
    if (s && before.kind === "inutilizacao") patch(s, { voided: formatRanges(withoutRanges(parseRanges(s.voided), [[before.number, before.lastNumber ?? before.number]])) });
  }
  for (const [at, numbers] of remaining) {
    const cut = at.lastIndexOf("|");
    const s = next.get(at.slice(0, cut));
    if (s) patch(s, { months: setNumbers(s.months, at.slice(cut + 1), numbers) });
  }
  // Agrupados: acrescentar número por número refaria a lista do mês a cada nota.
  const added = new Map<string, Map<string, number[]>>();
  for (const { after } of numbered) {
    const s = after && open(after);
    if (!s) continue;
    if (after.kind === "inutilizacao") patch(s, { clientId: after.issuerClientId!, voided: formatRanges(joinRanges([...parseRanges(next.get(s.id)!.voided), [after.number, after.lastNumber ?? after.number]])) });
    else {
      patch(s, { clientId: after.issuerClientId! });
      const months = added.get(s.id) ?? new Map<string, number[]>();
      added.set(s.id, months.set(after.month, [...(months.get(after.month) ?? []), after.number]));
    }
  }
  for (const [id, months] of added) for (const [month, numbers] of months) next.set(id, { ...next.get(id)!, months: addNumbers(next.get(id)!.months, month, numbers) });
  return { series: [...next.values()].map((s) => settleSeries(series.get(s.id), s, deltas)), deltas };
}

/** Cartões com a diferença aplicada. `months` traz os que existem entre os de `deltas`. */
export function applyDeltas(deltas: MonthDeltas, months: ReadonlyMap<string, XmlMonth>, officeId: string, now: string): XmlMonth[] {
  return [...deltas].flatMap(([id, delta]) => {
    const card: XmlMonth = months.get(id) ?? { id, organizationId: "", createdAt: now, updatedAt: now, officeId, clientId: delta.clientId, month: delta.month, totals: {}, missing: 0 };
    const totals = { ...card.totals };
    for (const [key, sum] of Object.entries(delta.totals)) {
      const next = { n: (totals[key]?.n ?? 0) + sum.n, v: (totals[key]?.v ?? 0) + sum.v };
      if (next.n > 0) totals[key] = next;
      else delete totals[key];
    }
    const missing = Math.max(0, card.missing + delta.missing);
    if (!delta.touched && missing === card.missing) return [];
    const next: XmlMonth = { ...card, totals, missing, touchedAt: delta.touched ? now : card.touchedAt, changed: (delta.touched && card.exportedAt ? true : card.changed) || undefined, noMovement: notesIn({ totals }) ? undefined : card.noMovement };
    // Ficou sem nota nenhuma (importação desfeita): o que foi exportado não vale mais, e o mês recomeça.
    return [Object.keys(totals).length ? next : { ...next, exportedAt: undefined, exportedByName: undefined, changed: undefined }];
  });
}

// ---------------------------------------------------------------------------
// Leitura dos cartões
// ---------------------------------------------------------------------------

const EMPTY_SUM: XmlSum = { n: 0, v: 0 };

/** Soma as partes do cartão que passam no filtro. */
export function sumCard(card: Pick<XmlMonth, "totals"> | undefined, accepts: (part: { side: XmlSide; kind: XmlKind; state: XmlState }) => boolean): XmlSum {
  return Object.entries(card?.totals ?? {}).reduce((sum, [key, part]) => {
    const [side, kind, state] = key.split(".") as [XmlSide, XmlKind, XmlState];
    return accepts({ side, kind, state }) ? { n: sum.n + part.n, v: sum.v + part.v } : sum;
  }, EMPTY_SUM);
}

/** Notas que valem de um lado: autorizadas e não canceladas. */
export const sideSum = (card: Pick<XmlMonth, "totals"> | undefined, side: XmlSide): XmlSum => sumCard(card, (p) => p.side === side && isValidState(p.state));

/** Notas do cliente no mês, fora as em que ele só participa. */
export const notesIn = (card: Pick<XmlMonth, "totals"> | undefined): number => sumCard(card, (p) => p.side !== "outra" && p.kind !== "inutilizacao").n;

export interface XmlPending {
  /** Números que faltam. */
  numbers: number;
  unauthorized: number;
  /** Só o evento chegou. */
  missingXml: number;
  divergent: number;
}
export function pendingOf(card: Pick<XmlMonth, "totals" | "missing"> | undefined): XmlPending {
  const count = (state: XmlState) => sumCard(card, (p) => p.state === state).n;
  return { numbers: card?.missing ?? 0, unauthorized: count("sem-autorizacao"), missingXml: count("sem-xml"), divergent: count("divergente") };
}
export const pendingTotal = (p: XmlPending): number => p.numbers + p.unauthorized + p.missingXml + p.divergent;

/** Como está o mês do cliente, do que mais pede ação ao que está resolvido. */
export const MONTH_SITUATIONS = ["sem-notas", "mudou", "pendente", "pronto", "exportado", "sem-movimento"] as const;
export type MonthSituation = (typeof MONTH_SITUATIONS)[number];

export function monthSituation(card: XmlMonth | undefined): MonthSituation {
  if (card?.noMovement) return "sem-movimento";
  if (card?.exportedAt) return card.changed ? "mudou" : "exportado";
  if (pendingTotal(pendingOf(card))) return "pendente";
  return notesIn(card) ? "pronto" : "sem-notas";
}

/** O cartão depois de uma exportação feita em `at`. O que mudou enquanto ela descia fica para a próxima. */
export function withExport(card: XmlMonth, at: string, byName: string): XmlMonth {
  if ((card.exportedAt ?? "") >= at) return card;
  return { ...card, exportedAt: at, exportedByName: byName, changed: (card.touchedAt ?? "") > at || undefined };
}

/** Tipos em que o cliente aparece, na ordem da lista. */
export const kindsIn = (card: Pick<XmlMonth, "totals"> | undefined): XmlKind[] => XML_KINDS.filter((kind) => sumCard(card, (p) => p.kind === kind).n > 0);
