/** Portal do Contador — XMLInter: leitura das notas do escritório ativo (seção 8.8). */
import { COLLECTIONS } from "@/domain/types";
import { addMonths, isMonthKey, monthOf } from "@/domain/partners/bank-calendar";
import { XML_KINDS, keyDocIds, keyInfo, type KeyInfo } from "@/domain/partners/fiscal-keys";
import { decodeXml, readXmlDetails, type XmlDetails } from "@/domain/partners/fiscal-xml";
import type { OfficeClient } from "@/domain/partners/office-clients";
import { whatsappMessageHref } from "@/domain/partners/office-drive";
import {
  MONTH_SITUATIONS,
  XML_SIDES,
  XML_STATES,
  cancelledOn,
  clientDirectory,
  eventFileId,
  isValidState,
  linksOf,
  pendingTotal,
  refusalsOf,
  xmlMonthId,
  xmlNoteId,
  type MonthSituation,
  type XmlBox,
  type XmlContent,
  type XmlMark,
  type XmlMonth,
  type XmlNote,
  type XmlNoteEvent,
  type XmlSide,
  type XmlState,
} from "@/domain/partners/office-xml";
import type { PartnerOffice } from "@/domain/partners/types";
import { XML_EXPORT_MAX, exportFiles, sortRows, type XmlExport, type XmlRow } from "@/domain/partners/xml-export";
import type { XmlImport } from "@/domain/partners/xml-import";
import type { XmlSeries } from "@/domain/partners/xml-series";
import { askMissingText, askMonthText, monthsToAsk, type MissingInMonth } from "@/domain/partners/xml-texts";
import {
  countGaps,
  filterWhere,
  findClients,
  hasWords,
  missingByClient,
  missingNumbers,
  monthRows,
  noteQueries,
  numberRows,
  orphanGroups,
  passes,
  type XmlClient,
  type XmlFilters,
  type XmlMonthRow,
  type XmlNumbersRow,
  type XmlOrphanGroup,
} from "@/domain/partners/xml-views";
import { dateKey } from "@/lib/format";
import { pageOf, type Paged } from "@/lib/paging";
import { BusinessError } from "../auth/errors";
import { xmlByteLimit, xmlLimit } from "../partners/xml";
import { readXmlContent } from "../partners/xml-content";
import { notesSheet } from "../partners/xml-sheet";
import { fieldsOwn, getManyOwn, getOwn, listOwn, sumsOwn, type PortalScope } from "./scope";

const XML_PAGE_SIZE = 50;
/** O histórico leva a lista do que foi recusado em cada importação. */
const XML_MOVES_PAGE_SIZE = 20;
/** Notas que a lista alcança: para as outras, os filtros. */
const MAX_LISTED = 1_000;
/** Notas sem cliente lidas por vez: resolvidas estas, as outras aparecem. */
const MAX_ORPHANS = 5_000;
const MAX_MOVES = 200;
/** Clientes citados em cada linha do histórico. */
const MAX_NAMED = 10;

// ---------------------------------------------------------------------------
// O que toda visão usa
// ---------------------------------------------------------------------------

export interface XmlMonthCount {
  month: string;
  n: number;
}

export interface XmlHome {
  today: string;
  /** O mês que fechou: é nele que o escritório está trabalhando. */
  closed: string;
  clients: XmlClient[];
  usage: { notes: number; limit: number; bytes: number; maxBytes: number };
  /** Números que faltam dos clientes ativos, do mês mais recente ao mais antigo. */
  gaps: XmlMonthCount[];
  /** Clientes com notas que mudaram depois de exportadas, por mês. */
  changed: XmlMonthCount[];
  /** Notas em que ninguém é cliente. */
  orphans: number;
}

const closedMonth = (today: string): string => addMonths(monthOf(today), -1);

async function xmlClients(scope: PortalScope): Promise<XmlClient[]> {
  const clients = await fieldsOwn<OfficeClient, "tradeName" | "legalName" | "document" | "phone" | "status">(COLLECTIONS.partnerOfficeClients, scope, [], ["tradeName", "legalName", "document", "phone", "status"]);
  return clients
    .map((c) => ({ id: c.id, name: c.tradeName, legalName: c.legalName, document: c.document, phone: c.phone, inactive: c.status !== "ativo" || undefined }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

const latestFirst = (counts: ReadonlyMap<string, number>): XmlMonthCount[] => [...counts].map(([month, n]) => ({ month, n })).sort((a, b) => b.month.localeCompare(a.month));

export async function getXmlHome(scope: PortalScope, office: Pick<PartnerOffice, "xmlNotes">): Promise<XmlHome> {
  const today = dateKey(new Date());
  const [clients, box, missing, changed] = await Promise.all([
    xmlClients(scope),
    getOwn<XmlBox>(COLLECTIONS.partnerXmlBoxes, scope, scope.officeId),
    sumsOwn(COLLECTIONS.partnerXmlMonths, scope, [], "missing", ["month", "clientId"], { field: "missing", from: 1 }),
    sumsOwn(COLLECTIONS.partnerXmlMonths, scope, [["changed", "==", true]], "missing", ["month"]),
  ]);
  const active = new Set(clients.flatMap((c) => (c.inactive ? [] : [c.id])));
  const gaps = new Map<string, number>();
  for (const g of missing) if (g.month && active.has(g.clientId ?? "")) gaps.set(g.month, (gaps.get(g.month) ?? 0) + g.total);
  return {
    today,
    closed: closedMonth(today),
    clients,
    usage: { notes: box?.notes ?? 0, limit: xmlLimit(office), bytes: box?.bytes ?? 0, maxBytes: xmlByteLimit(office) },
    gaps: latestFirst(gaps),
    changed: latestFirst(new Map(changed.flatMap((c): [string, number][] => (c.month ? [[c.month, c.count]] : [])))),
    orphans: box?.orphans ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Por cliente
// ---------------------------------------------------------------------------

export interface XmlMonthView extends Paged<XmlMonthRow & { /** Conversa no WhatsApp com o pedido escrito. */ ask?: string }> {
  /** Clientes em cada situação, com a busca aplicada. */
  counts: Record<MonthSituation, number>;
  clients: number;
  /** Os que já têm nota ou não tiveram movimento. */
  settled: number;
  /** Todos os que têm o que exportar com os filtros da tela, não só os da página. */
  exportable: string[];
}

const countSituations = (rows: readonly XmlMonthRow[]) => Object.fromEntries(MONTH_SITUATIONS.map((s) => [s, rows.filter((r) => r.situation === s).length])) as Record<MonthSituation, number>;

/** Pede o mês inteiro a quem não mandou nenhuma nota; aos outros, só o que falta. */
async function monthAsks(scope: PortalScope, officeName: string, month: string, rows: readonly XmlMonthRow[]): Promise<Map<string, string>> {
  const open = rows.filter((r) => !r.inactive && !r.noMovement);
  let missing = new Map<string, MissingInMonth>();
  if (open.some((r) => !r.silent && pendingTotal(r.pending))) {
    const [series, notes] = await Promise.all([
      listOwn<XmlSeries>(COLLECTIONS.partnerXmlSeries, scope, [["gapMonths", "array-contains", month]]),
      fieldsOwn<XmlNote, "kind" | "model" | "serie" | "number" | "issuer" | "state" | "links">(COLLECTIONS.partnerXmls, scope, [["month", "==", month], ["pending", "==", true]], ["kind", "model", "serie", "number", "issuer", "state", "links"]),
    ]);
    missing = missingByClient(month, series, notes);
  }
  return new Map(
    open.flatMap((r): [string, string][] => {
      const own = missing.get(r.id);
      if (!r.silent && !own) return [];
      const text = r.silent ? askMonthText({ officeName, clientName: r.name, month }) : askMissingText({ officeName, clientName: r.name, document: r.document, missing: [own!] });
      return [[r.id, whatsappMessageHref(r.phone, text)]];
    }),
  );
}

export async function getXmlMonth(scope: PortalScope, home: XmlHome, query: { officeName: string; month: string; situation?: MonthSituation; q: string; page?: string }): Promise<XmlMonthView> {
  const cards = await listOwn<XmlMonth>(COLLECTIONS.partnerXmlMonths, scope, [["month", "==", query.month]]);
  const all = monthRows(findClients(home.clients, query.q), cards);
  const counts = countSituations(all);
  const rows = query.situation ? all.filter((r) => r.situation === query.situation) : all;
  const shown = pageOf(rows, query.page, XML_PAGE_SIZE);
  const asks = await monthAsks(scope, query.officeName, query.month, shown.rows);
  return {
    ...shown,
    rows: shown.rows.map((r) => ({ ...r, ask: asks.get(r.id) })),
    counts,
    clients: all.length,
    settled: all.length - counts["sem-notas"],
    exportable: rows.flatMap((r) => (r.exportable ? [r.id] : [])),
  };
}

// ---------------------------------------------------------------------------
// Números que faltam
// ---------------------------------------------------------------------------

export interface XmlNumbersView
  extends Paged<
    XmlNumbersRow & {
      ask?: string;
      /** Meses que a mensagem pede: os mais recentes. */
      askMonths: string[];
      /** Último pedido feito sobre eles. */
      asked?: XmlMark;
    }
  > {
  /** Números que faltam com estes filtros, em todas as páginas. */
  numbers: number;
}

/** Sem cliente escolhido, só as séries em que há o que ver; com cliente, todas as dele. */
export async function getXmlNumbers(scope: PortalScope, home: XmlHome, query: { officeName: string; clientId?: string; month?: string; page?: string }): Promise<XmlNumbersView> {
  const months = query.month ? [query.month] : home.gaps.map((g) => g.month);
  const read = (where: Parameters<typeof listOwn>[2]) => listOwn<XmlSeries>(COLLECTIONS.partnerXmlSeries, scope, where);
  const [some, odd] = query.clientId
    ? [await read([["clientId", "==", query.clientId]]), []]
    : await Promise.all([months.length ? read([["gapMonths", "array-contains-any", months]]) : [], read([["odd", "==", true]])]);
  const series = [...new Map([...some, ...odd].map((s) => [s.id, s])).values()];
  const rows = numberRows(
    series,
    home.clients.filter((c) => c.id === query.clientId || !c.inactive),
    query.month,
  ).flatMap((row) => {
    const seen = query.clientId ? row.series : row.series.filter((s) => s.months.length || s.jumps.length || s.scattered.length);
    return seen.length ? [{ ...row, series: seen }] : [];
  });
  // Primeiro quem tem número a cobrar; depois, quem só tem salto ou numeração espalhada.
  const owes = (row: XmlNumbersRow) => row.series.some((s) => s.months.length);
  const shown = pageOf([...rows.filter(owes), ...rows.filter((r) => !owes(r))], query.page, XML_PAGE_SIZE);
  const missing = new Map(shown.rows.map((row) => [row.client.id, monthsToAsk(missingNumbers(row), row.client.document)]));
  const cards = await getManyOwn<XmlMonth>(COLLECTIONS.partnerXmlMonths, scope, [...missing].flatMap(([id, list]) => list.map((m) => xmlMonthId(id, m.month))));
  return {
    ...shown,
    rows: shown.rows.map((row) => {
      const list = missing.get(row.client.id)!;
      const { name, document, phone } = row.client;
      const asked = cards.flatMap((c) => (c.clientId === row.client.id && c.asked ? [c.asked] : [])).sort((a, b) => b.at.localeCompare(a.at))[0];
      return { ...row, asked, askMonths: list.map((m) => m.month), ask: list.length ? whatsappMessageHref(phone, askMissingText({ officeName: query.officeName, clientName: name, document, missing: list })) : undefined };
    }),
    numbers: countGaps(rows.flatMap((row) => row.series.flatMap((s) => s.months.flatMap((m) => m.gaps)))),
  };
}

// ---------------------------------------------------------------------------
// Notas
// ---------------------------------------------------------------------------

export interface XmlListQuery extends XmlFilters {
  q: string;
}

/** Valor de `mes` que pede todos: sem o parâmetro, vale o mês que fechou. */
export const ALL_MONTHS = "todos";

/** Os filtros da URL, os mesmos na tela e na planilha. Só vale o que existe. Quem busca procura em todos os meses. */
export function xmlListQuery(get: (name: string) => string | undefined, { clients, closed }: Pick<XmlHome, "clients" | "closed">): XmlListQuery {
  const q = (get("q") ?? "").trim().slice(0, 300);
  const month = get("mes") ?? "";
  const state = get("estado");
  return {
    q,
    clientId: clients.find((c) => c.id === get("cliente"))?.id,
    side: XML_SIDES.find((s) => s === get("lado")),
    kind: XML_KINDS.find((k) => k === get("tipo")),
    state: state === "pendente" ? state : XML_STATES.find((s) => s === state),
    month: isMonthKey(month) ? month : q || month === ALL_MONTHS ? undefined : closed,
  };
}

export interface XmlNoteRow
  extends Pick<XmlNote, "id" | "kind" | "key" | "serie" | "number" | "lastNumber" | "issuedOn" | "month" | "issuer" | "recipient" | "others" | "purpose" | "nature" | "cfops" | "total" | "discount" | "taxes" | "protocol" | "state"> {
  /** Quem é cliente do escritório na nota. */
  clients: { id: string; name: string; side: XmlSide }[];
  cancelledOn?: string;
  /** Quem declarou que não reconhece a nota. */
  refusedBy: ("issuer" | "recipient")[];
  /** O XML da nota está guardado. */
  hasXml: boolean;
  events: (Pick<XmlNoteEvent, "label" | "at" | "protocol" | "text" | "author"> & { /** Para baixar o XML do evento. */ file?: string })[];
}

const eventRef = ({ code, seq }: Pick<XmlNoteEvent, "code" | "seq">): string => `${code}-${seq}`;

function noteRow(note: XmlNote, names: ReadonlyMap<string, string>): XmlNoteRow {
  const { id, kind, key, serie, number, lastNumber, issuedOn, month, issuer, recipient, others, purpose, nature, cfops, total, discount, taxes, protocol, state } = note;
  const refused = refusalsOf(note.events);
  return {
    ...{ id, kind, key, serie, number, lastNumber, issuedOn, month, issuer, recipient, others, purpose, nature, cfops, total, discount, taxes, protocol, state },
    clients: linksOf(note).map(({ clientId, side }) => ({ id: clientId, name: names.get(clientId) ?? "Cliente", side })),
    cancelledOn: cancelledOn(note),
    refusedBy: (["issuer", "recipient"] as const).filter((who) => refused[who]),
    hasXml: Boolean(note.xml),
    events: note.events.map((e) => ({ label: e.label, at: e.at, protocol: e.protocol, text: e.text, author: e.author, file: e.xml && eventRef(e) })),
  };
}

const namesOf = (clients: readonly XmlClient[]) => new Map(clients.map((c) => [c.id, c.name]));

interface FoundNotes {
  /** Da mais recente à mais antiga, até o limite. */
  ids: string[];
  total: number;
  /** Soma das autorizadas e não canceladas. */
  value: number;
  /** Pode haver mais do que foi lido. */
  capped: boolean;
}

type Sorted = Pick<XmlNote, "id" | "day" | "number">;
const newestFirst = (rows: Sorted[]): string[] => rows.sort((a, b) => b.day.localeCompare(a.day) || b.number - a.number || a.id.localeCompare(b.id)).map((r) => r.id);

async function findNotes(scope: PortalScope, { q, ...filters }: XmlListQuery, limit: number): Promise<FoundNotes> {
  const where = filterWhere(filters);
  if (!q) {
    const [rows, sums] = await Promise.all([
      fieldsOwn<XmlNote, "day" | "number">(COLLECTIONS.partnerXmls, scope, where, ["day", "number"], { by: "day", limit }),
      sumsOwn(COLLECTIONS.partnerXmls, scope, where, "total", ["state"]),
    ]);
    const total = sums.reduce((n, s) => n + s.count, 0);
    return { ids: newestFirst(rows), total, value: sums.reduce((sum, s) => sum + (isValidState(s.state as XmlState) ? s.total : 0), 0), capped: total > limit };
  }
  type Row = Sorted & Pick<XmlNote, "total" | "state">;
  const found = new Map<string, Row>();
  let capped = false;
  await Promise.all(
    noteQueries(q).map(async (query) => {
      if ("docId" in query) {
        const note = await getOwn<XmlNote>(COLLECTIONS.partnerXmls, scope, xmlNoteId(scope.officeId, query.docId));
        if (note && (!note.key || note.key === query.key) && passes(note, filters)) found.set(note.id, note);
        return;
      }
      const rows = await fieldsOwn<XmlNote, "day" | "number" | "issuer" | "recipient" | "total" | "state">(COLLECTIONS.partnerXmls, scope, [...where, ...query.where], ["day", "number", "issuer", "recipient", "total", "state"], { by: "day", limit });
      if (rows.length === limit) capped = true;
      for (const row of rows) if (!query.words || hasWords(row, query.words)) found.set(row.id, row);
    }),
  );
  const rows = [...found.values()];
  return { ids: newestFirst(rows).slice(0, limit), total: rows.length, value: rows.reduce((sum, r) => sum + (isValidState(r.state) ? r.total : 0), 0), capped: capped || rows.length > limit };
}

export interface XmlNotesView extends Paged<XmlNoteRow>, Pick<FoundNotes, "value" | "capped"> {
  /** Notas alcançáveis pelas páginas. */
  listed: number;
}

export async function getXmlNotes(scope: PortalScope, home: XmlHome, query: XmlListQuery, page?: string): Promise<XmlNotesView> {
  const { ids, total, value, capped } = await findNotes(scope, query, MAX_LISTED);
  const shown = pageOf(ids, page, XML_PAGE_SIZE);
  const notes = await getManyOwn<XmlNote>(COLLECTIONS.partnerXmls, scope, shown.rows);
  const names = namesOf(home.clients);
  return { rows: notes.map((n) => noteRow(n, names)), page: shown.page, pageSize: shown.pageSize, listed: ids.length, total, value, capped };
}

/** A planilha das notas da lista, com os filtros da URL. A nota entre dois clientes tem uma linha para cada um. */
export async function getXmlSheet(scope: PortalScope, get: (name: string) => string | undefined): Promise<{ name: string; content: Buffer }> {
  const clients = await xmlClients(scope);
  const query = xmlListQuery(get, { clients, closed: closedMonth(dateKey(new Date())) });
  const { ids, total } = await findNotes(scope, query, XML_EXPORT_MAX + 1);
  if (total > XML_EXPORT_MAX) throw new BusinessError(`São ${total.toLocaleString("pt-BR")} notas, e a planilha leva até ${XML_EXPORT_MAX.toLocaleString("pt-BR")}. Use os filtros.`);
  if (!ids.length) throw new BusinessError("Nenhuma nota com estes filtros.");
  const known = new Map(clients.map((c) => [c.id, { id: c.id, tradeName: c.name, document: c.document }]));
  const rows = (await getManyOwn<XmlNote>(COLLECTIONS.partnerXmls, scope, ids)).flatMap((note): XmlRow[] => {
    const own = linksOf(note).filter((l) => (!query.clientId || l.clientId === query.clientId) && (!query.side || l.side === query.side));
    return own.length ? own.map(({ clientId, side }) => ({ note, client: known.get(clientId), side })) : [{ note }];
  });
  return { name: `notas${query.month ? `-${query.month}` : ""}.xlsx`, content: await notesSheet(sortRows(rows)) };
}

/** Produtos, serviço e observações, lidos do XML guardado. */
export async function readXmlNote(scope: PortalScope, id: string): Promise<XmlDetails> {
  const note = await getOwn<XmlNote>(COLLECTIONS.partnerXmls, scope, id);
  if (!note) throw new BusinessError("Nota não encontrada: ela pode ter sido excluída.");
  return note.xml ? readXmlDetails(decodeXml(await readXmlContent(scope.officeId, note.id, note.xml))) : { items: [], itemCount: 0, texts: [] };
}

/** Um XML para baixar: o da nota ou, com `event`, o de um evento dela. null = não existe neste escritório. */
export async function findXmlFile(scope: PortalScope, noteId: string, event: string | null): Promise<{ id: string; name: string; content: XmlContent } | null> {
  const note = await getOwn<XmlNote>(COLLECTIONS.partnerXmls, scope, noteId);
  if (!note) return null;
  const found = event === null ? undefined : note.events.find((e) => eventRef(e) === event);
  if (event !== null && !found) return null;
  const id = found ? eventFileId(note.id, found) : note.id;
  const file = exportFiles([{ note }], "unica").find((f) => f.id === id);
  return file ? { id, name: file.path.split("/").at(-1)!, content: file.content } : null;
}

// ---------------------------------------------------------------------------
// Sem cliente
// ---------------------------------------------------------------------------

export interface XmlOrphansView {
  groups: XmlOrphanGroup[];
  notes: number;
  /** Lidas para reunir: as mais recentes. */
  read: number;
  /** Nestas, há mais que os grupos mostrados. */
  more: boolean;
}

export async function getXmlOrphans(scope: PortalScope, home: Pick<XmlHome, "orphans">): Promise<XmlOrphansView> {
  if (!home.orphans) return { groups: [], notes: 0, read: 0, more: false };
  const notes = await fieldsOwn<XmlNote, "issuer" | "recipient" | "others" | "month">(COLLECTIONS.partnerXmls, scope, [["orphan", "==", true]], ["issuer", "recipient", "others", "month"], { by: "month", limit: MAX_ORPHANS });
  const groups = orphanGroups(notes);
  return { groups, notes: home.orphans, read: notes.length, more: groups.reduce((sum, g) => sum + g.notes, 0) < notes.length };
}

// ---------------------------------------------------------------------------
// Conferir chaves
// ---------------------------------------------------------------------------

export interface XmlKeyRow extends Pick<KeyInfo, "key" | "kind" | "serie" | "number" | "month" | "issuer"> {
  /** Cliente que emitiu. */
  client?: string;
  state?: XmlState;
}

export interface XmlKeysCheck {
  total: number;
  /** As que não estão aqui, ou de que só chegou o evento. */
  missing: XmlKeyRow[];
  /** Estão aqui, mas não como autorizadas. */
  attention: XmlKeyRow[];
}

export async function checkXmlKeys(scope: PortalScope, raw: readonly string[]): Promise<XmlKeysCheck> {
  const keys = [...new Map(raw.flatMap((k) => keyInfo(k) ?? []).map((info) => [info.key, info])).values()];
  const [clients, notes] = await Promise.all([
    xmlClients(scope),
    getManyOwn<XmlNote>(
      COLLECTIONS.partnerXmls,
      scope,
      keys.flatMap((info) => keyDocIds(info).map((id) => xmlNoteId(scope.officeId, id))),
    ),
  ]);
  const stored = new Map(notes.map((n) => [n.id, n]));
  const ownerOf = clientDirectory(clients);
  const names = namesOf(clients);
  const rows = keys
    .map((info): XmlKeyRow => {
      const note = keyDocIds(info)
        .map((id) => stored.get(xmlNoteId(scope.officeId, id)))
        .find((n) => n && (!n.key || n.key === info.key));
      const { key, kind, serie, number, month, issuer } = info;
      return { key, kind, serie, number, month, issuer, client: names.get(ownerOf(issuer) ?? ""), state: note?.state };
    })
    .sort((a, b) => a.issuer.localeCompare(b.issuer) || a.kind.localeCompare(b.kind) || (a.serie ?? "").localeCompare(b.serie ?? "", "pt-BR", { numeric: true }) || a.number - b.number);
  const here = (r: XmlKeyRow) => r.state !== undefined && r.state !== "sem-xml";
  return { total: rows.length, missing: rows.filter((r) => !here(r)), attention: rows.filter((r) => here(r) && r.state !== "autorizada") };
}

// ---------------------------------------------------------------------------
// Histórico
// ---------------------------------------------------------------------------

export interface XmlImportRow extends Pick<XmlImport, "id" | "type" | "byName" | "files" | "unsent" | "tally" | "refused" | "problems" | "skipped" | "undone"> {
  at: string;
  /** interrompida: a aba foi fechada no meio. O que entrou vale. */
  status: XmlImport["status"];
  /** Notas novas, do mês mais recente ao mais antigo. */
  months: XmlMonthCount[];
  /** Quem mais recebeu notas novas, e quantos foram ao todo. */
  clients: { id: string; name: string; n: number }[];
  clientCount: number;
}

export interface XmlExportRow extends Pick<XmlExport, "id" | "type" | "byName" | "layout" | "onlyNew" | "notes"> {
  at: string;
  months: string[];
  clients: { id: string; name: string }[];
  clientCount: number;
  /** O arquivo chegou inteiro. */
  delivered: boolean;
}

export type XmlMoveRow = XmlImportRow | XmlExportRow;

/** Importação sem novidade há mais que isto não está mais andando: aparece como interrompida antes de a varredura a encerrar. */
const STALLED_MS = 10 * 60_000;

function importRow(move: XmlImport, clients: readonly XmlClient[]): XmlImportRow {
  const { id, type, byName, files, unsent, tally, refused, problems, skipped, undone, createdAt } = move;
  const names = namesOf(clients);
  return {
    ...{ id, type, byName, files, unsent, tally, refused, problems, skipped, undone },
    at: createdAt,
    status: move.status === "andamento" && Date.now() - Date.parse(move.updatedAt) > STALLED_MS ? "interrompida" : move.status,
    months: latestFirst(new Map(Object.entries(move.months))),
    clients: Object.entries(move.clients)
      .map(([clientId, n]) => ({ id: clientId, name: names.get(clientId) ?? "Cliente", n }))
      .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "pt-BR"))
      .slice(0, MAX_NAMED),
    clientCount: Object.keys(move.clients).length,
  };
}

function exportRow({ id, type, byName, layout, onlyNew, notes, at, cards, finishedAt }: XmlExport, clients: readonly XmlClient[]): XmlExportRow {
  const chosen = new Set(cards.map((c) => c.clientId));
  return {
    ...{ id, type, byName, layout, onlyNew, notes, at },
    months: [...new Set(cards.map((c) => c.month))].sort(),
    clients: clients.flatMap((c) => (chosen.has(c.id) ? [{ id: c.id, name: c.name }] : [])).slice(0, MAX_NAMED),
    clientCount: chosen.size,
    delivered: Boolean(finishedAt),
  };
}

export async function getXmlMoves(scope: PortalScope, home: Pick<XmlHome, "clients">, page?: string): Promise<Paged<XmlMoveRow>> {
  const found = await fieldsOwn<XmlImport, "createdAt">(COLLECTIONS.partnerXmlMoves, scope, [], ["createdAt"], { by: "createdAt", limit: MAX_MOVES });
  const shown = pageOf(
    found.map((m) => m.id),
    page,
    XML_MOVES_PAGE_SIZE,
  );
  const moves = await getManyOwn<XmlImport | XmlExport>(COLLECTIONS.partnerXmlMoves, scope, shown.rows);
  return { ...shown, rows: moves.map((m) => (m.type === "importacao" ? importRow(m, home.clients) : exportRow(m, home.clients))) };
}

export async function getXmlImportRow(scope: PortalScope, move: XmlImport): Promise<XmlImportRow> {
  return importRow(move, await xmlClients(scope));
}

export async function getXmlExport(scope: PortalScope, id: string): Promise<XmlExport | null> {
  const move = await getOwn<XmlImport | XmlExport>(COLLECTIONS.partnerXmlMoves, scope, id);
  return move?.type === "exportacao" ? move : null;
}

/** Clientes com nota nestes meses: é o que "todos" quer dizer ao exportar. */
export async function clientsWithNotes(scope: PortalScope, months: readonly string[]): Promise<string[]> {
  const cards = await Promise.all(months.map((month) => fieldsOwn<XmlMonth, "clientId">(COLLECTIONS.partnerXmlMonths, scope, [["month", "==", month]], ["clientId"])));
  return [...new Set(cards.flat().map((c) => c.clientId))];
}

// ---------------------------------------------------------------------------
// Visão geral
// ---------------------------------------------------------------------------

export interface XmlSummary {
  month: string;
  clients: number;
  counts: Record<MonthSituation, number>;
}

/** Os mesmos números de Por cliente, no mês que fechou. */
export async function getXmlSummary(scope: PortalScope): Promise<XmlSummary> {
  const month = closedMonth(dateKey(new Date()));
  const [clients, cards] = await Promise.all([xmlClients(scope), listOwn<XmlMonth>(COLLECTIONS.partnerXmlMonths, scope, [["month", "==", month]])]);
  const rows = monthRows(clients, cards);
  return { month, clients: rows.length, counts: countSituations(rows) };
}
