/**
 * Portal do Contador — XMLInter (seção 8.8): o que cada tela mostra — os clientes no mês, os números que faltam, as notas
 * de quem não é cliente e a busca. Puro.
 */
import { isValidCnpjAny, isValidCpf } from "../documents";
import { keyDocIds, keysIn, serviceNumberOf, type XmlKind } from "./fiscal-keys";
import { wordsOf } from "./office-drive";
import {
  MONTH_SITUATIONS,
  XML_SIDES,
  familyOf,
  linksOf,
  monthSituation,
  pendingOf,
  receivedIn,
  sideSum,
  xmlSearchTerms,
  type MonthSituation,
  type XmlMonth,
  type XmlNote,
  type XmlPending,
  type XmlSide,
  type XmlState,
  type XmlSum,
} from "./office-xml";
import { countNumbers, seriesReport, type XmlExcuse, type XmlGap, type XmlSeries } from "./xml-series";
import { seriesLabel, type MissingInMonth, type PendingNote } from "./xml-texts";

export interface XmlClient {
  id: string;
  name: string;
  legalName?: string;
  document: string;
  phone?: string;
  inactive?: boolean;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "pt-BR");

/** Clientes pelo começo das palavras do nome ou da razão social, ou pelo começo do CNPJ ou CPF. */
export function findClients(clients: readonly XmlClient[], q: string): XmlClient[] {
  const words = wordsOf(q);
  const document = q.replace(/[^0-9a-z]/gi, "").toUpperCase();
  if (!words.length) return [...clients];
  return clients.filter((c) => {
    if (/^\d/.test(document) && c.document.startsWith(document)) return true;
    const names = wordsOf(`${c.name} ${c.legalName ?? ""}`);
    return words.every((word) => names.some((name) => name.startsWith(word)));
  });
}

// ---------------------------------------------------------------------------
// Por cliente
// ---------------------------------------------------------------------------

export interface XmlMonthRow extends XmlClient, Pick<XmlMonth, "exportedAt" | "exportedByName" | "noMovement" | "asked"> {
  situation: MonthSituation;
  out: XmlSum;
  in: XmlSum;
  pending: XmlPending;
  /** Tem o que exportar. */
  exportable: boolean;
  /** Não chegou nenhum XML de nota dele: pede-se o mês inteiro. */
  silent: boolean;
}

/** Os clientes ativos, e os inativos que têm nota no mês. Primeiro quem pede ação; na mesma situação, por nome. */
export function monthRows(clients: readonly XmlClient[], cards: readonly XmlMonth[]): XmlMonthRow[] {
  const byClient = new Map(cards.map((card) => [card.clientId, card]));
  return clients
    .flatMap((client): XmlMonthRow[] => {
      const card = byClient.get(client.id);
      const exportable = Object.keys(card?.totals ?? {}).length > 0;
      if (client.inactive && !exportable) return [];
      const { exportedAt, exportedByName, noMovement, asked } = card ?? {};
      return [{ ...client, exportedAt, exportedByName, noMovement, asked, situation: monthSituation(card), out: sideSum(card, "saida"), in: sideSum(card, "entrada"), pending: pendingOf(card), exportable, silent: !receivedIn(card) }];
    })
    .sort((a, b) => MONTH_SITUATIONS.indexOf(a.situation) - MONTH_SITUATIONS.indexOf(b.situation) || byName(a, b));
}

/** O que falta de cada cliente no mês, para a mensagem que pede. */
export function missingByClient(month: string, series: readonly XmlSeries[], notes: readonly (PendingNote & Pick<XmlNote, "links">)[]): Map<string, MissingInMonth> {
  const out = new Map<string, { month: string; series: MissingInMonth["series"][number][]; notes: PendingNote[] }>();
  const of = (clientId: string) => {
    if (!out.has(clientId)) out.set(clientId, { month, series: [], notes: [] });
    return out.get(clientId)!;
  };
  for (const s of series) {
    const gaps = seriesReport(s).gaps.filter((g) => g.month === month);
    if (gaps.length) of(s.clientId).series.push({ model: s.model, serie: s.serie, issuer: s.issuer, gaps });
  }
  for (const note of notes) for (const { clientId, side } of linksOf(note)) if (side !== "outra") of(clientId).notes.push(note);
  return out;
}

// ---------------------------------------------------------------------------
// Números que faltam
// ---------------------------------------------------------------------------

export interface XmlSeriesRow extends Pick<XmlSeries, "id" | "model" | "serie" | "issuer"> {
  label: string;
  /** Do mês mais recente ao mais antigo. */
  months: { month: string; gaps: XmlGap[] }[];
  /** Saltos grandes demais para cobrar: a numeração mudou, ou falta muita nota. */
  jumps: XmlGap[];
  /** Meses em que não dá para dizer o que falta. */
  scattered: string[];
  excused: XmlExcuse[];
}

export interface XmlNumbersRow {
  client: XmlClient;
  series: XmlSeriesRow[];
}

/** As séries de cada cliente, só com o que é do mês escolhido, se houver um. */
export function numberRows(series: readonly XmlSeries[], clients: readonly XmlClient[], month?: string): XmlNumbersRow[] {
  const known = new Map(clients.map((c) => [c.id, c]));
  const rows = new Map<string, XmlNumbersRow>();
  for (const s of series) {
    const client = known.get(s.clientId);
    if (!client) continue;
    const report = seriesReport(s);
    const inMonth = (g: XmlGap) => !month || g.month === month;
    const gaps = report.gaps.filter(inMonth);
    const months = [...new Set(gaps.map((g) => g.month))].sort().reverse();
    const row: XmlSeriesRow = {
      id: s.id,
      model: s.model,
      serie: s.serie,
      issuer: s.issuer,
      label: seriesLabel(s),
      months: months.map((m) => ({ month: m, gaps: gaps.filter((g) => g.month === m) })),
      jumps: report.jumps.filter(inMonth),
      scattered: report.scattered.filter((m) => !month || m === month),
      excused: s.excused,
    };
    rows.set(client.id, { client, series: [...(rows.get(client.id)?.series ?? []), row] });
  }
  return [...rows.values()].map((r) => ({ ...r, series: r.series.sort((a, b) => a.label.localeCompare(b.label, "pt-BR", { numeric: true })) })).sort((a, b) => byName(a.client, b.client));
}

export const countGaps = (gaps: readonly XmlGap[]): number => countNumbers(gaps.map((g) => [g.from, g.to]));

/** O que falta na numeração de um cliente, do mês mais antigo ao mais recente, para a mensagem que pede. */
export function missingNumbers({ series }: XmlNumbersRow): MissingInMonth[] {
  const months = [...new Set(series.flatMap((s) => s.months.map((m) => m.month)))].sort();
  return months.map((month) => ({ month, notes: [], series: series.flatMap(({ model, serie, issuer, months: own }) => own.filter((m) => m.month === month).map(({ gaps }) => ({ model, serie, issuer, gaps }))) }));
}

// ---------------------------------------------------------------------------
// Sem cliente
// ---------------------------------------------------------------------------

export interface XmlOrphanParty {
  document: string;
  name: string;
  notes: number;
}

/** Notas de quem não está no cadastro, reunidas em quem mais aparece nelas. */
export interface XmlOrphanGroup extends XmlOrphanParty {
  /** Notas que ele emitiu. */
  issued: number;
  months: string[];
  /** Quem mais pode ser o cliente: aparece em boa parte das mesmas notas. */
  others: XmlOrphanParty[];
  /** Notas em que ele também aparece, mas que ficaram em linhas de cima: excluir as dele leva estas junto. */
  elsewhere: XmlOrphanParty[];
}

type OrphanNote = Pick<XmlNote, "issuer" | "recipient" | "others" | "month">;

/** Quem aparece na nota. Matriz e filiais contam juntas: cadastrada uma, as notas das outras vão para ela. */
function partiesOf({ issuer, recipient, others = [] }: OrphanNote) {
  const list = [issuer, recipient, ...others].flatMap((p) => (p?.doc ? [{ doc: p.doc, name: p.name ?? "", family: familyOf(p.doc), issuer: p === issuer }] : []));
  return list.filter((p, i) => list.findIndex((o) => o.family === p.family) === i);
}

/** Grupos por vez: resolvidos estes, os próximos aparecem. */
export const MAX_ORPHAN_GROUPS = 100;
const MAX_ORPHAN_OTHERS = 4;

/** Junta as notas em quem mais aparece; no empate, quem emitiu. Depois, o mesmo com as que sobraram. */
export function orphanGroups(notes: readonly OrphanNote[]): XmlOrphanGroup[] {
  const parties = notes.map(partiesOf);
  const families = new Map<string, { family: string; notes: number; issued: number; at: number[] }>();
  parties.forEach((list, i) =>
    list.forEach((p) => {
      const f = families.get(p.family) ?? { family: p.family, notes: 0, issued: 0, at: [] };
      f.notes++;
      f.issued += Number(p.issuer);
      f.at.push(i);
      families.set(p.family, f);
    }),
  );
  /** O estabelecimento que mais aparece, com o nome dele. */
  const partyOf = (family: string, which: readonly number[]): XmlOrphanParty => {
    const docs = new Map<string, { n: number; name: string }>();
    let total = 0;
    for (const i of which) {
      const p = parties[i].find((o) => o.family === family);
      if (!p) continue;
      total++;
      docs.set(p.doc, { n: (docs.get(p.doc)?.n ?? 0) + 1, name: docs.get(p.doc)?.name || p.name });
    }
    const [document, { name }] = [...docs].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))[0];
    return { document, name, notes: total };
  };
  /** A linha em que cada nota ficou. */
  const lineOf = new Map<number, XmlOrphanGroup>();
  const groups: XmlOrphanGroup[] = [];
  while (groups.length < MAX_ORPHAN_GROUPS) {
    let top = { family: "", notes: 0, issued: 0, at: [] as number[] };
    for (const f of families.values()) if (f.notes > top.notes || (f.notes === top.notes && f.issued > top.issued)) top = f;
    if (!top.notes) break;
    const { family, issued } = top;
    const mine = top.at.filter((i) => !lineOf.has(i));
    const away = new Map<XmlOrphanGroup, number>();
    for (const line of top.at.flatMap((i) => lineOf.get(i) ?? [])) away.set(line, (away.get(line) ?? 0) + 1);
    const shared = new Map<string, number>();
    for (const i of mine) {
      for (const p of parties[i]) {
        const f = families.get(p.family)!;
        f.notes--;
        f.issued -= Number(p.issuer);
        if (p.family !== family) shared.set(p.family, (shared.get(p.family) ?? 0) + 1);
      }
    }
    const others = [...shared].filter(([, n]) => n * 2 >= mine.length).sort((a, b) => b[1] - a[1]);
    const group: XmlOrphanGroup = {
      ...partyOf(family, mine),
      issued,
      months: [...new Set(mine.map((i) => notes[i].month))].sort(),
      others: others.slice(0, MAX_ORPHAN_OTHERS).map(([other]) => partyOf(other, mine)),
      elsewhere: [...away].map(([{ document, name }, n]) => ({ document, name, notes: n })).sort((a, b) => b.notes - a.notes),
    };
    for (const i of mine) lineOf.set(i, group);
    groups.push(group);
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Filtros e busca
// ---------------------------------------------------------------------------

export type XmlWhere = [field: string, op: "==" | "array-contains" | "array-contains-any", value: string | number | boolean | string[]];

export interface XmlFilters {
  clientId?: string;
  side?: XmlSide;
  /** Ausente = todos os meses. */
  month?: string;
  kind?: XmlKind;
  /** "pendente": as que pedem providência. */
  state?: XmlState | "pendente";
}

export function filterWhere({ clientId, side, month, kind, state }: XmlFilters): XmlWhere[] {
  const equal = (field: string, value: string | boolean | undefined): XmlWhere[] => (value === undefined ? [] : [[field, "==", value]]);
  return [
    ...(clientId && !side ? [["links", "array-contains-any", XML_SIDES.map((s) => `${clientId}|${s}`)] satisfies XmlWhere] : []),
    ...(side ? [["links", "array-contains", clientId ? `${clientId}|${side}` : side] satisfies XmlWhere] : []),
    ...equal("month", month),
    ...equal("kind", kind),
    ...(state === "pendente" ? equal("pending", true) : equal("state", state)),
  ];
}

/** Os mesmos filtros para a nota que já veio, achada pela chave. */
export const passes = (note: Pick<XmlNote, "links" | "month" | "kind" | "state" | "pending">, filters: XmlFilters): boolean =>
  filterWhere(filters).every(([field, op, value]) => {
    const own = note[field as "links" | "month" | "kind" | "state" | "pending"];
    if (op === "==") return own === value;
    return Array.isArray(own) && own.some((v) => (Array.isArray(value) ? value.includes(v) : v === value));
  });

/**
 * Uma consulta por id do documento, sem o escritório, ou por campos. No id pode estar outra nota: vale a que não tem chave ou
 * tem esta. `words`: o índice só tem o começo das palavras; o que vier precisa ter estas inteiras (`hasWords`).
 */
export type XmlQuery = { docId: string; key: string } | { where: XmlWhere[]; words?: string[] };

const MAX_SEARCH_KEYS = 5;
/** O maior número de nota que cabe sem perder algarismos. */
const NUMBER = /^\d{1,15}$/;
/** "1.234,56", "R$ 90,00" */
const VALUE = /^(?:r\$ ?)?(\d{1,3}(?:\.\d{3})+|\d{1,12}),(\d{2})$/i;

/** Consultas que respondem à busca, juntas: chave, CNPJ ou CPF, valor, número da nota ou nome. Vazio = nada que se procure. */
export function noteQueries(q: string): XmlQuery[] {
  const keys = keysIn(q);
  if (keys.length) return keys.slice(0, MAX_SEARCH_KEYS).flatMap((k) => keyDocIds(k).map((docId) => ({ docId, key: k.key })));
  const value = VALUE.exec(q.trim());
  if (value) return [{ where: [["total", "==", Number(value[1].replace(/\./g, "") + value[2])]] }];
  const compact = q.replace(/[\s./-]/g, "").toUpperCase();
  const has = (field: string, value: string): XmlWhere => [field, "array-contains", value];
  const document = isValidCnpjAny(compact) || isValidCpf(compact);
  if (document && !NUMBER.test(compact)) return [{ where: [has("docs", compact)] }];
  if (NUMBER.test(compact)) {
    const service = serviceNumberOf(compact);
    return [
      { where: [["number", "==", Number(compact)]] },
      // "202600000000123", como a prefeitura escreve: aqui ela é a nota 123.
      ...(service === Number(compact) ? [] : [{ where: [["number", "==", service], ["kind", "==", "nfse"]] satisfies XmlWhere[] }]),
      ...(document ? [{ where: [has("docs", compact)] }] : compact.length >= 8 && compact.length <= 14 ? [{ where: [has("docs", compact.slice(0, 8))] }] : []),
    ];
  }
  const words = wordsOf(q);
  const numbers = words.filter((w) => NUMBER.test(w));
  const byName = (own: string[], extra: XmlWhere[] = []): XmlQuery[] => {
    const terms = xmlSearchTerms(own.join(" "));
    return terms.length ? [{ where: [...terms.map((term) => has("terms", term)), ...extra], words: own }] : [];
  };
  // "mercado 123": o "Mercado 123", ou a nota 123 do mercado.
  return [...byName(words), ...(numbers.length === 1 ? byName(words.filter((w) => w !== numbers[0]), [["number", "==", Number(numbers[0])]]) : [])];
}

/** Todas as palavras estão nos nomes da nota, ao menos no começo de uma delas. */
export function hasWords(note: Pick<XmlNote, "issuer" | "recipient">, words: readonly string[]): boolean {
  const names = [note.issuer.name, note.recipient?.name].flatMap((name) => wordsOf(name ?? ""));
  return words.every((word) => names.some((name) => name.startsWith(word)));
}
