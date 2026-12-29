/**
 * XMLInter — notas inventadas do escritório Alfa, pelas mesmas regras da importação. O mês retrasado foi exportado (e, de um
 * cliente, chegou nota depois); no que fechou há um cliente de cada jeito: pronto, com pendência, sem notas e sem movimento.
 * Duas notas são de uma empresa que não está no cadastro.
 */
import { COLLECTIONS } from "../../src/domain/types";
import { addMonths, monthOf } from "../../src/domain/partners/bank-calendar";
import type { OfficeClient } from "../../src/domain/partners/office-clients";
import { EMPTY_TALLY, notesIn, storedBytes, withExport, xmlMonthId, type XmlMark } from "../../src/domain/partners/office-xml";
import { exportCards, type XmlExport } from "../../src/domain/partners/xml-export";
import { withBlock, type XmlImport, type XmlProblemFile } from "../../src/domain/partners/xml-import";
import { dateKey } from "../../src/lib/format";
import type { SeedContext } from "./context";
import { accessKey, cteXml, eventXml, nationalServiceEventXml, nationalServiceXml, nfeXml, serviceKey, type SampleNote, type SampleParty } from "./fiscal-samples";
import { daysAgo } from "./lib";
import { MemoryXmlBook } from "./xml-book";

const ANA = { id: "pu_demo_ana", name: "Ana Ribeiro" };
const BRUNO = { id: "pu_demo_bruno", name: "Bruno Teixeira" };

const MILL: SampleParty = { doc: "60111222000103", name: "Moinho Serra Dourada Ltda" };
const DAIRY: SampleParty = { doc: "60333444000170", name: "Laticínios Vale Verde Ltda" };
const CARRIER: SampleParty = { doc: "60555666000138", name: "Expresso Cariri Transportes" };
/** Ninguém o cadastrou ainda. */
const BAKERY: SampleParty = { doc: "60777888000103", name: "Padaria Sabor do Sertão Ltda" };
const HOTEL: SampleParty = { doc: "60999000000179", name: "Hotel Serra Azul" };
const PATIENT: SampleParty = { doc: "11144477735", name: "Marta Sampaio" };

const PRODUCTS = ["Arroz tipo 1 5 kg", "Café torrado 500 g", "Óleo de soja 900 ml", "Feijão carioca 1 kg", "Açúcar cristal 1 kg"];
const day = (month: string, n: number) => `${month}-${String(n).padStart(2, "0")}`;

export function seedOfficeXml({ store }: SeedContext, officeId: string, clients: readonly OfficeClient[]): void {
  const last = addMonths(monthOf(dateKey(new Date())), -1);
  const before = addMonths(last, -1);
  const party = (client: OfficeClient): SampleParty => ({ doc: client.document, name: client.legalName ?? client.tradeName });
  const [market, , studio, person] = clients;
  const [MARKET, CLINIC, STUDIO] = clients.map(party);

  /** Cupons do mercado, um a cada dois dias. */
  const receipts = (month: string, first: number, skip: readonly number[] = []): string[] =>
    Array.from({ length: 14 }, (_, i) => first + i)
      .filter((number) => !skip.includes(number))
      .map((number, i) => nfeXml({ issuer: MARKET, model: 65, number, on: day(month, 2 + (number - first) * 2), total: 38.9 + ((number * 37) % 160), item: PRODUCTS[i % PRODUCTS.length], taxes: { vICMS: 4.2, vPIS: 0.6, vCOFINS: 2.8 } }));
  const sale = (number: number, on: string, total: number, extra: Partial<SampleNote> = {}): SampleNote => ({ issuer: MARKET, recipient: CLINIC, number, on, total, item: "Cesta de café da manhã", taxes: { vICMS: total * 0.12 }, ...extra });
  const purchases = (month: string, first: number): string[] => [
    nfeXml({ issuer: MILL, recipient: MARKET, number: first, on: day(month, 4), total: 2380.5, item: "Farinha de trigo 25 kg", taxes: { vICMS: 285.66, vPIS: 39.28, vCOFINS: 180.92 } }),
    nfeXml({ issuer: MILL, recipient: MARKET, number: first + 41, on: day(month, 18), total: 1940, item: "Farinha de trigo 25 kg", taxes: { vICMS: 232.8, vPIS: 32.01, vCOFINS: 147.44 } }),
    nfeXml({ issuer: DAIRY, recipient: MARKET, number: first + 500, on: day(month, 9), total: 1215.75, item: "Queijo coalho", taxes: { vICMS: 145.89, vST: 60.4 } }),
    cteXml({ issuer: CARRIER, number: first + 900, on: day(month, 4), total: 180, sender: MILL, receiver: MARKET, icms: 21.6 }),
  ];
  const services = (month: string, first: number, count: number): string[] =>
    Array.from({ length: count }, (_, i) => nationalServiceXml({ issuer: CLINIC, recipient: i % 3 ? PATIENT : HOTEL, number: first + i, on: day(month, 3 + i * 3), total: 250 + (i % 4) * 90, description: "Consulta médica", iss: 12.5, irrf: i % 3 ? undefined : 3.75 }));

  const book = new MemoryXmlBook(officeId, clients.map(({ id, document }) => ({ id, document })));
  const bring = (code: string, by: typeof ANA, at: string, sources: readonly string[], left: { skipped?: number; problems?: XmlProblemFile[] } = {}) => {
    const { changes, tally } = book.import(sources, code, at);
    const empty: XmlImport = { id: "", organizationId: "", officeId, byId: by.id, byName: by.name, createdAt: at, updatedAt: at, type: "importacao", status: "concluida", finishedAt: at, files: 0, tally: EMPTY_TALLY, clients: {}, months: {}, refused: 0, problems: [], formats: [], skipped: left.skipped ?? 0, blocks: {} };
    store.add(COLLECTIONS.partnerXmlMoves, `${officeId}__${code}`, { ...withBlock(empty, { changes, tally, batch: 0, index: 0, files: sources.length, refused: left.problems ?? [] }), blocks: {} });
  };

  bring("demo-mes-retrasado", ANA, daysAgo(33, 10), [
    ...receipts(before, 1187),
    ...[sale(86, day(before, 8), 412), sale(87, day(before, 22), 298.4)].map(nfeXml),
    ...purchases(before, 5120),
    ...services(before, 201, 7),
    nationalServiceXml({ issuer: STUDIO, recipient: CLINIC, number: 31, on: day(before, 15), total: 1800, description: "Fotografia institucional" }),
  ]);

  const exportedAt = daysAgo(32, 16);
  const cards = [...book.months.values()].filter((card) => card.month === before && notesIn(card));
  const exported: Omit<XmlExport, "id" | "organizationId" | "updatedAt"> = { officeId, byId: ANA.id, byName: ANA.name, createdAt: exportedAt, finishedAt: exportedAt, type: "exportacao", layout: "pastas", onlyNew: false, at: exportedAt, cards: exportCards(cards, false), notes: [...book.notes.values()].filter((n) => n.month === before).length };
  store.add(COLLECTIONS.partnerXmlMoves, `${officeId}__demo-exportacao`, exported);
  for (const card of cards) book.months.set(card.id, withExport(card, exportedAt, ANA.name));

  const cancelled = sale(89, day(last, 11), 530);
  const replaced = { issuer: CLINIC, number: 212, on: day(last, 15) };
  bring(
    "demo-mes-fechado",
    BRUNO,
    daysAgo(3, 9, 40),
    [
      ...receipts(last, 1201, [1207, 1208]),
      nfeXml(sale(88, day(last, 5), 344.9)),
      nfeXml(cancelled),
      eventXml({ key: accessKey(cancelled), author: MARKET, on: day(last, 12), text: "Pedido desfeito pelo comprador" }),
      nfeXml(sale(90, day(last, 20), 612.3, { recipient: HOTEL, answer: null })),
      ...purchases(last, 5236),
      ...services(last, 208, 8),
      nationalServiceEventXml({ key: serviceKey(replaced), on: day(last, 16), author: CLINIC }),
      nfeXml({ issuer: BAKERY, recipient: HOTEL, number: 740, on: day(last, 6), total: 890, item: "Pães e bolos" }),
      nfeXml({ issuer: MILL, recipient: BAKERY, number: 5290, on: day(last, 24), total: 1460, item: "Farinha de trigo 25 kg" }),
      // Do mês já exportado: chegou depois.
      nfeXml({ issuer: DAIRY, recipient: MARKET, number: 5655, on: day(before, 27), total: 734.2, item: "Manteiga da terra", taxes: { vICMS: 88.1 } }),
    ],
    { skipped: 2, problems: [{ file: "notas-antigas.rar", reason: "Arquivo .rar: abra e mande os XML, ou um .zip." }] },
  );

  const mark = (days: number, by: typeof ANA): XmlMark => ({ at: daysAgo(days, 11), byName: by.name });
  const marked = (client: OfficeClient, month: string, change: { asked?: XmlMark; noMovement?: XmlMark }) => {
    const id = xmlMonthId(client.id, month);
    const at = daysAgo(2);
    book.months.set(id, { ...(book.months.get(id) ?? { id, organizationId: "", officeId, clientId: client.id, month, totals: {}, missing: 0, createdAt: at, updatedAt: at }), ...change });
  };
  marked(market, last, { asked: mark(2, BRUNO) });
  marked(studio, last, { asked: mark(1, BRUNO) });
  for (const month of [before, last]) marked(person, month, { noMovement: mark(2, ANA) });

  for (const note of book.notes.values()) store.add(COLLECTIONS.partnerXmls, note.id, note);
  for (const file of book.files.values()) store.add(COLLECTIONS.partnerXmlFiles, file.id, { ...file, officeId, createdAt: daysAgo(3) });
  for (const card of book.months.values()) store.add(COLLECTIONS.partnerXmlMonths, card.id, card);
  for (const series of book.series.values()) store.add(COLLECTIONS.partnerXmlSeries, series.id, series);
  const notes = [...book.notes.values()];
  store.add(COLLECTIONS.partnerXmlBoxes, officeId, { officeId, notes: notes.length, orphans: notes.filter((n) => n.orphan).length, bytes: notes.reduce((sum, n) => sum + storedBytes(n), 0), at: daysAgo(3, 9, 40) });
}
