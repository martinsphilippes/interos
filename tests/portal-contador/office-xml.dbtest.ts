/**
 * XMLInter no banco (seção 8.8): o lote reenviado, duas pessoas importando ao mesmo tempo, o desfazer, os limites, o
 * cliente cadastrado depois, a conferência e a exportação, com o .zip aberto e comparado byte a byte. O que o banco guarda
 * é sempre comparado com o mesmo caminho feito na memória (scripts/seed/xml-book.ts), a partir do zero.
 */
import { randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { create, getById, list, update } from "@/server/db";
import { Query, closeDocdb, docdb } from "@/server/docdb";
import { COLLECTIONS, type DomainEvent } from "@/domain/types";
import { officeClientId, type OfficeClient } from "@/domain/partners/office-clients";
import { monthSituation, xmlMonthId, xmlNoteId, type XmlBox, type XmlFile, type XmlMonth, type XmlNote } from "@/domain/partners/office-xml";
import type { XmlExport } from "@/domain/partners/xml-export";
import { XML_BATCH_FILES, XML_MAX_BYTES, XML_TOTAL_BYTES, type PackedXml, type XmlImport } from "@/domain/partners/xml-import";
import { seriesReport, type XmlSeries } from "@/domain/partners/xml-series";
import { inflate, readZip } from "@/lib/zip-read";
import { XmlBusyError, excuseNumbers, finishExport, finishImport, markAsked, relinkXmls, removeOrphans, removeXmls, restoreNumbers, setNoMovement, startExport, storeXmls, sweepXml, undoImport, xmlMoveId, xmlUsage, type XmlExportRequest } from "@/server/partners/xml";
import { exportResponse, readXmlContent } from "@/server/partners/xml-content";
import { accessKey, cityServicesXml, eventXml, nationalServiceXml, nfeXml, voidXml, type SampleNote } from "../../scripts/seed/fiscal-samples";
import { MemoryXmlBook } from "../../scripts/seed/xml-book";

/** Limite de arquivos do .zip: o de verdade, ou o menor que um teste pedir. */
const zip = vi.hoisted(() => ({ max: 0 }));
vi.mock("@/server/files/zip", async (original) => {
  const real = await original<typeof import("@/server/files/zip")>();
  return { ...real, get ZIP_MAX_FILES() { return zip.max || real.ZIP_MAX_FILES; } };
});

const RUN = `xm${Date.now().toString(36)}`;
const MARKET = { doc: "11222333000181", name: "Mercado São José" };
const BRANCH = { doc: "11222333000262", name: "Mercado São José Filial" };
const CLINIC = { doc: "11444777000161", name: "Clínica Vida" };
const CARRIER = { doc: "19131243000197", name: "Transportes Cariri" };
const person = (name: string) => ({ kind: "parceiro" as const, id: `pu_${RUN}_${name.toLowerCase()}`, name });
const [ana, bruno] = [person("Ana"), person("Bruno")];

let offices = 0;
let officeId = "";
let minute = 0;
/** Cada mudança, um minuto depois da outra. */
const clock = () => new Date(Date.UTC(2026, 11, 1, 10, ++minute));
const office = (xmlNotes?: number) => ({ id: officeId, xmlNotes });
const clientId = (party: { doc: string }) => officeClientId(officeId, party.doc);
const addClient = (party: { doc: string; name: string }, office = officeId) =>
  create<OfficeClient>(COLLECTIONS.partnerOfficeClients, { officeId: office, document: party.doc, tradeName: party.name, status: "ativo", source: "manual" }, officeClientId(office, party.doc));

const sale = (number: number, extra: Partial<SampleNote> = {}): SampleNote => ({ issuer: MARKET, recipient: CLINIC, number, on: "2026-11-12", total: 100 + number, ...extra });
const packed = (sources: readonly (string | Uint8Array)[], name = "nota"): PackedXml[] => sources.map((source, i) => ({ name: `${name}-${i + 1}.xml`, data: deflateRawSync(source) }));
const send = (code: string, sources: readonly string[], batch = 0, actor = ana, limit?: number) => storeXmls(office(limit), { code, batch, files: packed(sources) }, actor, clock);
const finish = (code: string, actor = ana) => finishImport(officeId, code, { skipped: 0, refused: 0, problems: [] }, actor, clock);
let codes = 0;
const newCode = () => `importacao-${++codes}`;
async function importAll(sources: readonly string[], actor = ana): Promise<XmlImport> {
  const code = newCode();
  for (let i = 0; i < sources.length; i += XML_BATCH_FILES) await send(code, sources.slice(i, i + XML_BATCH_FILES), i, actor);
  return finish(code, actor);
}

const rowsOf = <T extends { id: string; officeId: string; organizationId: string; createdAt: string; updatedAt: string }>(name: Parameters<typeof list>[0]) => list<T>(name, { where: [["officeId", "==", officeId]] });
const notesOf = () => rowsOf<XmlNote>(COLLECTIONS.partnerXmls);
const noteOf = (note: SampleNote) => getById<XmlNote>(COLLECTIONS.partnerXmls, xmlNoteId(officeId, accessKey(note)));
const cardOf = async (party: { doc: string }, month = "2026-11") => (await getById<XmlMonth>(COLLECTIONS.partnerXmlMonths, xmlMonthId(clientId(party), month)))!;
const boxOf = async () => (await getById<XmlBox>(COLLECTIONS.partnerXmlBoxes, officeId))!;
const seriesOf = (issuer = MARKET, model = "55", serie = "1") => `${officeId}__${issuer.doc}__${model}__${serie}`;

/** O que importa comparar: sem horários nem a ordem em que as linhas voltam. */
const plain = (rows: Iterable<object>) =>
  [...rows]
    .map((row) => {
      const { createdAt, updatedAt, organizationId, touchedAt, imports, ...rest } = JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
      return { ...rest, vazio: [createdAt, updatedAt, organizationId, touchedAt, imports].length };
    })
    .sort((a, b) => String((a as { id?: string }).id).localeCompare(String((b as { id?: string }).id)));
const filled = (cards: XmlMonth[]) => cards.filter((c) => Object.keys(c.totals).length || c.missing || c.noMovement);
const numbered = (series: XmlSeries[]) => series.filter((s) => Object.keys(s.months).length || s.voided || s.excused.length);

/** O banco tem o mesmo que `book`, e o espaço usado bate com o que está guardado. */
async function expectSame(book: MemoryXmlBook) {
  const notes = await notesOf();
  expect(plain(notes)).toEqual(plain(book.notes.values()));
  expect(plain(filled(await rowsOf<XmlMonth>(COLLECTIONS.partnerXmlMonths)))).toEqual(plain(filled([...book.months.values()])));
  expect(plain(numbered(await rowsOf<XmlSeries>(COLLECTIONS.partnerXmlSeries)))).toEqual(plain(numbered([...book.series.values()])));
  const files = await rowsOf<XmlFile>(COLLECTIONS.partnerXmlFiles);
  expect(files.map(({ id, noteId, data }) => ({ id, noteId, data })).sort((a, b) => a.id.localeCompare(b.id))).toEqual([...book.files.values()].sort((a, b) => a.id.localeCompare(b.id)));
  expect(await boxOf()).toMatchObject({ notes: notes.length, orphans: notes.filter((n) => n.orphan).length, bytes: files.reduce((sum, f) => sum + Buffer.from(f.data, "base64").length, 0) });
}
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Segura a próxima mudança no fim, com o escritório travado e antes de gravar, até `go`. */
function holdNext() {
  const real = docdb.runTransaction.bind(docdb);
  let go!: () => void;
  const released = new Promise<void>((resolve) => (go = resolve));
  const ready = new Promise<void>((resolve) => {
    vi.spyOn(docdb, "runTransaction").mockImplementationOnce((change) =>
      real(async (tx) => {
        const result = await change(tx);
        resolve();
        await released;
        return result;
      }),
    );
  });
  return { ready, go };
}
/** O escritório está ocupado: a trava do banco não veio a tempo. */
const lockTimeout = () => Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" });
const auditOf = async () => (await list<DomainEvent>(COLLECTIONS.events, { where: [["type", "==", "partner.xml_changed"], ["entityId", "==", officeId]] })).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
const memory = (...parties: { doc: string }[]) => new MemoryXmlBook(officeId, parties.map((p) => ({ id: clientId(p), document: p.doc })));

beforeEach(async () => {
  officeId = `${RUN}${(++offices).toString(36)}`;
  await addClient(MARKET);
  await addClient(CLINIC);
});
afterEach(() => {
  vi.restoreAllMocks();
  zip.max = 0;
});
afterAll(async () => {
  const sql = docdb.sql();
  for (const table of ["partner_xmls", "partner_xml_files", "partner_xml_months", "partner_xml_series", "partner_xml_moves", "partner_xml_boxes", "partner_office_clients"]) await sql.unsafe(`delete from interos.${table} where data->>'officeId' like $1`, [`${RUN}%`]);
  await sql`delete from interos.events where data->'payload'->>'officeId' like ${`${RUN}%`}`;
  await closeDocdb();
});

describe("importar", () => {
  const sources = [
    nfeXml(sale(1)),
    nfeXml(sale(2)),
    eventXml({ key: accessKey(sale(2)), author: MARKET, on: "2026-11-13" }),
    nfeXml(sale(5, { answer: null })),
    voidXml({ issuer: MARKET, from: 4, to: 4, on: "2026-11-20" }),
    cityServicesXml([1, 2, 4].map((number) => ({ issuer: CLINIC, recipient: MARKET, number, on: "2026-11-05", total: 300 }))),
  ];

  it("guarda o mesmo que a conta feita do zero, e o XML como entrou", async () => {
    const done = await importAll(sources);
    const book = memory(MARKET, CLINIC);
    book.import(sources, "x", "2026-12-01T10:00:00.000Z");
    await expectSame(book);
    expect(done).toMatchObject({ status: "concluida", files: 6, tally: { read: 8, added: 6, events: 1, voids: 1, repeated: 0 }, clients: { [clientId(MARKET)]: 6, [clientId(CLINIC)]: 6 }, months: { "2026-11": 6 }, refused: 0, blocks: {} });
    const note = (await noteOf(sale(1)))!;
    expect((await readXmlContent(officeId, note.id, note.xml!)).toString("utf8")).toBe(sources[0]);
    await expect(readXmlContent(`${officeId}x`, note.id, note.xml!)).rejects.toThrow("não foi encontrado");
  });

  it("o lote reenviado não conta duas vezes, nem o que chega depois de encerrar", async () => {
    const code = newCode();
    await send(code, sources);
    await send(code, sources);
    await send(code, [nfeXml(sale(8))], 1);
    expect(await finish(code)).toMatchObject({ files: 7, tally: { read: 9, added: 7, repeated: 0 } });
    expect(await finish(code)).toMatchObject({ files: 7 });
    await expect(send(code, [nfeXml(sale(9))], 2)).rejects.toThrow("já foi encerrada");
    await expect(send(code, [nfeXml(sale(9))], 2, bruno)).rejects.toThrow("já foi encerrada");
    expect(await notesOf()).toHaveLength(8);
    const events = await auditOf();
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({ action: "importar", files: 7, added: 7 });
    expect(JSON.stringify(events[0])).not.toMatch(/11222333|Mercado|nota-1/);
  });

  it("encerrar fecha a porta mesmo sem nenhum lote, e diz quantos arquivos não chegaram", async () => {
    // Nenhuma resposta voltou, e o navegador não sabe se algo chegou.
    const lost = newCode();
    const left = { skipped: 1, refused: 2, problems: [{ file: "a.rar", reason: "Não abre." }], expected: 900 };
    const row = await finishImport(officeId, lost, left, ana, clock);
    expect(row).toMatchObject({ status: "concluida", files: 0, unsent: 900, skipped: 1, refused: 2, byName: "Ana", tally: { read: 0 } });
    expect(await finishImport(officeId, lost, { ...left, expected: 5 }, ana, clock)).toEqual(row);
    await expect(send(lost, [nfeXml(sale(1))])).rejects.toThrow("já foi encerrada");
    expect(await notesOf()).toHaveLength(0);
    // Quem para no meio: chegaram dois dos cinco. O que chegou fica.
    const half = newCode();
    await send(half, [nfeXml(sale(1)), nfeXml(sale(2))]);
    expect(await finishImport(officeId, half, { skipped: 0, refused: 0, problems: [], expected: 5 }, ana, clock)).toMatchObject({ files: 2, unsent: 3, tally: { added: 2 } });
    // Sem parar, ou com tudo aqui, não há o que dizer.
    expect((await importAll([nfeXml(sale(3))])).unsent).toBeUndefined();
    const whole = newCode();
    await send(whole, [nfeXml(sale(4))]);
    expect((await finishImport(officeId, whole, { skipped: 0, refused: 0, problems: [], expected: 1 }, ana, clock)).unsent).toBeUndefined();
    // Só o que trouxe algo vai para a auditoria.
    expect((await auditOf()).map((e) => e.payload.files)).toEqual([2, 1, 1]);
    await expect(finishImport(officeId, "x", left, ana, clock)).rejects.toThrow("Importação inválida");
    await expect(finishImport(officeId, half, left, bruno, clock)).rejects.toThrow("não encontrada");
  });

  it("divide o arquivo com muitas notas em blocos e retoma de onde parou", async () => {
    const city = cityServicesXml(Array.from({ length: 700 }, (_, i) => ({ issuer: CLINIC, recipient: MARKET, number: i + 1, on: "2026-11-05", total: 10 })));
    const code = newCode();
    // O limite corta no segundo bloco; aumentado, o mesmo lote continua dele.
    await expect(send(code, [city], 0, ana, 400)).rejects.toThrow("limite de 400 notas guardadas");
    expect((await boxOf()).notes).toBe(300);
    await send(code, [city], 0, ana, 1000);
    expect(await finish(code)).toMatchObject({ files: 1, tally: { read: 700, added: 700, repeated: 0 } });
    expect(await cardOf(CLINIC)).toMatchObject({ totals: { "saida.nfse.autorizada": { n: 700, v: 700_000 } }, missing: 0 });
  });

  it("duas pessoas importando as mesmas notas ao mesmo tempo guardam cada uma uma vez", async () => {
    const notes = Array.from({ length: 40 }, (_, i) => nfeXml(sale(i + 1)));
    const [a, b] = [newCode(), newCode()];
    await Promise.all([0, 1, 2, 3].flatMap((n) => [send(a, notes.slice(n * 10, n * 10 + 10), n), send(b, notes.slice(30 - n * 10, 40 - n * 10), n, bruno)]));
    const [one, two] = [await finish(a), await finish(b, bruno)];
    expect(one.tally.added + two.tally.added).toBe(40);
    expect(one.tally.repeated + two.tally.repeated).toBe(40);
    const book = memory(MARKET, CLINIC);
    book.import(notes, "x", "2026-12-01T10:00:00.000Z");
    await expectSame(book);
    // Desfeita uma, as notas continuam pela outra.
    expect(await undoImport(officeId, one.id, ana, clock)).toEqual({ done: true, notes: 0 });
    await expectSame(book);
    expect(await undoImport(officeId, two.id, ana, clock)).toEqual({ done: true, notes: 40 });
    await expectSame(memory(MARKET, CLINIC));
    expect(await boxOf()).toMatchObject({ notes: 0, bytes: 0 });
  });

  it("a nota de serviço substituída que só chega em outra importação entra já cancelada", async () => {
    const service = (number: number, replaces?: number) => ({ issuer: CLINIC, recipient: MARKET, number, on: `2026-11-0${number}`, total: 300, replaces });
    const [first, second] = [cityServicesXml([service(5, 3)]), cityServicesXml([service(3)])];
    await importAll([first]);
    expect((await boxOf()).replaced).toEqual([{ issuer: CLINIC.doc, number: 3, by: 5, on: "2026-11-05" }]);
    await importAll([nfeXml(sale(1))]);
    expect((await boxOf()).replaced).toHaveLength(1);
    await importAll([second]);
    expect(await boxOf()).not.toHaveProperty("replaced");
    expect((await notesOf()).filter((n) => n.kind === "nfse").map((n) => [n.number, n.state]).sort()).toEqual([[3, "cancelada"], [5, "autorizada"]]);
    const book = memory(MARKET, CLINIC);
    for (const [i, source] of [first, nfeXml(sale(1)), second].entries()) book.import([source], `${i}`, "2026-12-01T10:00:00.000Z");
    await expectSame(book);
  });

  it("quem espera demais pela vez recebe uma explicação, e pode repetir", async () => {
    vi.spyOn(docdb, "runTransaction").mockRejectedValueOnce(lockTimeout());
    const code = newCode();
    await expect(send(code, [nfeXml(sale(1))])).rejects.toThrow(XmlBusyError);
    await send(code, [nfeXml(sale(1))]);
    expect(await notesOf()).toHaveLength(1);
  });

  it("a fila de um escritório não segura as conexões dos outros", async () => {
    const held = holdNext();
    const code = newCode();
    const sending = [send(code, [nfeXml(sale(1))])];
    await held.ready;
    for (let n = 1; n <= 8; n++) sending.push(send(code, [nfeXml(sale(n + 1))], n));
    await wait(200);
    const others = await Promise.race([boxOf().then(() => "livres"), wait(3_000).then(() => "presas")]);
    held.go();
    await Promise.all(sending);
    expect(others).toBe("livres");
    expect(await finish(code)).toMatchObject({ files: 9, tally: { added: 9 } });
  });

  it("poucas notas muito grandes também têm limite; o que não ocupa mais espaço continua entrando", async () => {
    const [big, small] = [nfeXml(sale(1, { item: randomBytes(20_000).toString("base64") })), nfeXml(sale(2))];
    const code = newCode();
    // Duas notas são 12 KB.
    await expect(send(code, [big], 0, ana, 2)).rejects.toThrow("chegaram ao limite de 12 KB. Fale com a Intercert");
    expect([await notesOf(), await rowsOf(COLLECTIONS.partnerXmlFiles), await boxOf()]).toEqual([[], [], null]);
    await send(code, [big], 0, ana, 10);
    // O limite diminuiu: repetir a que já está não é recusado, mais uma é.
    await send(code, [big], 1, ana, 2);
    await expect(send(code, [small], 2, ana, 2)).rejects.toThrow("limite de 12 KB");
    expect(await finish(code)).toMatchObject({ files: 2, tally: { added: 1, repeated: 1 } });
  });

  it("diz por que recusou cada arquivo, sem parar os outros", async () => {
    const code = newCode();
    const files: PackedXml[] = [
      ...packed(["<nada/>", nfeXml(sale(1, { environment: 2 })), nfeXml(sale(2))], "Pasta/São José"),
      { name: "cortado.xml", data: deflateRawSync("x".repeat(5000)).subarray(0, 10) },
      { name: "enorme.xml", data: deflateRawSync(Buffer.alloc(XML_MAX_BYTES + 1, 32)) },
    ];
    await storeXmls(office(), { code, batch: 0, files }, ana, clock);
    const done = await finishImport(officeId, code, { skipped: 3, refused: 9, problems: [{ file: "notas.rar", reason: "Descompacte." }] }, ana, clock);
    expect(done).toMatchObject({ files: 5, skipped: 3, refused: 4 + 9, tally: { added: 1 } });
    expect(done.problems.map((p) => p.file)).toEqual(["Pasta/São José-1.xml", "Pasta/São José-2.xml", "cortado.xml", "enorme.xml", "notas.rar"]);
    expect(done.problems.slice(1, 4).map((p) => p.reason)).toEqual([expect.stringContaining("homologação"), "O arquivo chegou corrompido.", "Passa de 10 MB."]);
  });

  it("recusa importação inválida e o banco cheio", async () => {
    await expect(send("curto", [nfeXml(sale(1))])).rejects.toThrow("inválida");
    await expect(send(newCode(), [])).rejects.toThrow("de 1 a 200");
    const full = `${RUN}cheio`;
    await create<XmlBox>(COLLECTIONS.partnerXmlBoxes, { officeId: full, notes: 1, orphans: 0, bytes: XML_TOTAL_BYTES + 1, at: "2026-12-01T00:00:00.000Z" }, full);
    await expect(send(newCode(), [nfeXml(sale(1))])).rejects.toThrow("espaço do XMLInter acabou");
    expect(await xmlUsage({ id: full, xmlNotes: 5000 })).toMatchObject({ notes: 1, bytes: XML_TOTAL_BYTES + 1, limit: 5000 });
    expect((await xmlUsage({ id: `${RUN}novo` })).shared).toBeGreaterThan(1);
    expect(await xmlUsage({ id: `${RUN}novo` })).toMatchObject({ notes: 0, bytes: 0, limit: 100_000, maxBytes: 100_000 * 6 * 1024 });
    await docdb.sql()`delete from interos.partner_xml_boxes where id = ${full}`;
  });
});

describe("desfazer e excluir", () => {
  it("desfazer tira só o que veio nela; o que ela completou continua valendo", async () => {
    await importAll([nfeXml(sale(1, { answer: null })), nfeXml(sale(3))]);
    const second = await importAll([nfeXml(sale(1)), nfeXml(sale(2)), nfeXml(sale(3)), nfeXml(sale(9))]);
    expect(second.tally).toMatchObject({ added: 2, completed: 1, repeated: 1 });
    expect((await cardOf(MARKET)).missing).toBe(5);
    expect(await undoImport(officeId, second.id, bruno, clock)).toEqual({ done: true, notes: 2 });
    const book = memory(MARKET, CLINIC);
    book.import([nfeXml(sale(1)), nfeXml(sale(3))], "x", "2026-12-01T10:00:00.000Z");
    await expectSame(book);
    expect(await cardOf(MARKET)).toMatchObject({ missing: 1, totals: { "saida.nfe.autorizada": { n: 2 } } });
    expect(await getById<XmlImport>(COLLECTIONS.partnerXmlMoves, second.id)).toMatchObject({ status: "desfeita", undone: { byName: "Bruno", notes: 2 }, tally: { added: 2 } });
    await expect(undoImport(officeId, second.id, ana, clock)).rejects.toThrow("já foi desfeita");
    await expect(undoImport(officeId, xmlMoveId(officeId, "nenhuma-aqui"), ana, clock)).rejects.toThrow("não encontrada");
  });

  it("desfazer conta as mesmas notas que a importação contou: inutilização e evento solto não são notas", async () => {
    // O cancelamento veio antes da nota, e o da 9 veio sem ela.
    const move = await importAll([
      eventXml({ key: accessKey(sale(2)), author: MARKET, on: "2026-11-13" }),
      eventXml({ key: accessKey(sale(9)), author: MARKET, on: "2026-11-13" }),
      nfeXml(sale(1)),
      nfeXml(sale(2)),
      voidXml({ issuer: MARKET, from: 4, to: 4, on: "2026-11-20" }),
    ]);
    expect(move.tally).toEqual({ read: 5, added: 2, completed: 0, repeated: 0, events: 2, voids: 1, orphans: 0 });
    expect(await notesOf()).toHaveLength(4);
    expect(await undoImport(officeId, move.id, ana, clock)).toEqual({ done: true, notes: 2 });
    expect(await notesOf()).toHaveLength(0);
    // Já a que estava aqui só com o evento é completada, e fica.
    await importAll([eventXml({ key: accessKey(sale(9)), author: MARKET, on: "2026-11-13" })]);
    const second = await importAll([nfeXml(sale(9))]);
    expect(second.tally).toMatchObject({ added: 0, completed: 1 });
    expect(await undoImport(officeId, second.id, ana, clock)).toEqual({ done: true, notes: 0 });
    expect((await noteOf(sale(9)))!.state).toBe("cancelada");
  });

  it("desfazer uma importação que ainda está chegando fecha a porta", async () => {
    const code = newCode();
    await send(code, [nfeXml(sale(1))]);
    await undoImport(officeId, xmlMoveId(officeId, code), ana, clock);
    await expect(send(code, [nfeXml(sale(2))], 1)).rejects.toThrow("já foi encerrada");
    expect(await notesOf()).toHaveLength(0);
  });

  it("desfazer em várias vezes registra cada uma: quem para no meio também fica na auditoria", async () => {
    const move = await importAll(Array.from({ length: 310 }, (_, i) => nfeXml(sale(i + 1))));
    // O tempo da primeira chamada acaba depois de um bloco.
    let turns = 0;
    const real = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => real() + 60_000 * turns++);
    expect(await undoImport(officeId, move.id, bruno, clock)).toEqual({ done: false, notes: 300 });
    vi.restoreAllMocks();
    expect(await getById<XmlImport>(COLLECTIONS.partnerXmlMoves, move.id)).toMatchObject({ status: "desfazendo", undone: { notes: 300 } });
    expect(await undoImport(officeId, move.id, bruno, clock)).toEqual({ done: true, notes: 10 });
    expect(await getById<XmlImport>(COLLECTIONS.partnerXmlMoves, move.id)).toMatchObject({ status: "desfeita", undone: { byName: "Bruno", notes: 310 } });
    const undone = (await auditOf()).filter((e) => e.payload.action === "desfazer");
    expect(undone.map((e) => [e.payload.notes, e.actorName])).toEqual([[300, "Bruno"], [10, "Bruno"]]);
  });

  it("exclui as notas escolhidas, só as do escritório", async () => {
    await importAll([1, 2, 3].map((n) => nfeXml(sale(n))));
    const [first] = [officeId, await noteOf(sale(1))];
    const ids = (await notesOf()).map((n) => n.id);
    officeId = `${RUN}${(++offices).toString(36)}`;
    expect(await removeXmls(officeId, ids, ana, clock)).toBe(0);
    officeId = first;
    expect(await removeXmls(officeId, [ids[1], ids[1], "outra"], ana, clock)).toBe(1);
    expect(await notesOf()).toHaveLength(2);
    expect((await cardOf(MARKET)).missing + (await rowsOf<XmlFile>(COLLECTIONS.partnerXmlFiles)).length).toBe(ids[1].endsWith(accessKey(sale(2))) ? 3 : 2);
    await expect(removeXmls(officeId, [], ana, clock)).rejects.toThrow("de 1 a 200");
  });

  it("excluir uma nota do Sistema Nacional volta a cobrar o número na numeração dela, sem mexer na da prefeitura", async () => {
    const national = (number: number) => nationalServiceXml({ issuer: CLINIC, recipient: MARKET, number, on: "2026-11-06", total: 200 });
    const city = cityServicesXml([101, 102, 104].map((number) => ({ issuer: CLINIC, recipient: MARKET, number, on: "2026-11-05", total: 300 })));
    await importAll([city, ...[1, 2, 3].map(national)]);
    expect((await cardOf(CLINIC)).missing).toBe(1);
    const [second] = (await notesOf()).filter((n) => n.number === 2);
    expect(await removeXmls(officeId, [second.id], ana, clock)).toBe(1);
    expect((await cardOf(CLINIC)).missing).toBe(2);
    const book = memory(MARKET, CLINIC);
    book.import([city, national(1), national(3)], "x", "2026-12-01T10:00:00.000Z");
    await expectSame(book);
  });
});

describe("clientes", () => {
  it("o cliente cadastrado depois leva as notas dele, dos dois lados", async () => {
    const sources = [nfeXml(sale(1, { issuer: CARRIER, recipient: MARKET })), nfeXml(sale(2, { issuer: CARRIER, recipient: BRANCH })), nfeXml(sale(4, { issuer: CARRIER, recipient: undefined })), nfeXml(sale(1, { recipient: CARRIER }))];
    expect((await importAll(sources)).tally).toMatchObject({ added: 4, orphans: 1 });
    expect(await relinkXmls(officeId, [CARRIER.doc], clock)).toEqual({ done: true, notes: 0 });
    await addClient(CARRIER);
    expect(await relinkXmls(officeId, [CARRIER.doc, MARKET.doc], clock)).toEqual({ done: true, notes: 4 });
    expect(await relinkXmls(officeId, [CARRIER.doc], clock)).toEqual({ done: true, notes: 0 });
    const book = memory(MARKET, CLINIC, CARRIER);
    book.import(sources, "x", "2026-12-01T10:00:00.000Z");
    await expectSame(book);
    expect(await cardOf(CARRIER)).toMatchObject({ missing: 1, totals: { "saida.nfe.autorizada": { n: 3 }, "entrada.nfe.autorizada": { n: 1 } } });
    // A filial que ganha cadastro próprio leva as dela.
    await addClient(BRANCH);
    expect(await relinkXmls(officeId, [BRANCH.doc], clock)).toEqual({ done: true, notes: 1 });
    expect((await cardOf(BRANCH)).totals).toEqual({ "entrada.nfe.autorizada": { n: 1, v: 10200 } });
    expect((await cardOf(MARKET)).totals).toMatchObject({ "entrada.nfe.autorizada": { n: 1, v: 10100 } });
  });

  it.each(["neste servidor", "em outro servidor"])("o cliente cadastrado durante uma importação leva também as notas que ela ainda ia gravar (%s)", async (where) => {
    const held = holdNext();
    const importing = importAll([nfeXml(sale(1, { issuer: CARRIER, recipient: undefined })), nfeXml(sale(2, { recipient: BRANCH }))]);
    await held.ready;
    // Quem importa já leu o cadastro antigo.
    for (const party of [CARRIER, BRANCH]) await addClient(party);
    if (where === "em outro servidor") vi.resetModules();
    const server = await import("@/server/partners/xml");
    const linking = server.relinkXmls(officeId, [CARRIER.doc, BRANCH.doc], clock);
    await wait(200);
    held.go();
    await importing;
    expect(await linking).toEqual({ done: true, notes: 2 });
    expect((await cardOf(CARRIER)).totals).toEqual({ "saida.nfe.autorizada": { n: 1, v: 10100 } });
    expect((await cardOf(BRANCH)).totals).toEqual({ "entrada.nfe.autorizada": { n: 1, v: 10200 } });
  });

  it("a compra que o cliente novo já tinha recusado se liga a ele sem somar", async () => {
    const purchase = sale(1, { recipient: CARRIER });
    const sources = [nfeXml(purchase), eventXml({ key: accessKey(purchase), author: CARRIER, on: "2026-11-14", code: "210220" })];
    await importAll(sources);
    await addClient(CARRIER);
    expect(await relinkXmls(officeId, [CARRIER.doc], clock)).toEqual({ done: true, notes: 1 });
    expect((await cardOf(CARRIER)).totals).toEqual({ "outra.nfe.autorizada": { n: 1, v: 10100 } });
    const book = memory(MARKET, CLINIC, CARRIER);
    book.import(sources, "x", "2026-12-01T10:00:00.000Z");
    await expectSame(book);
  });

  it("liga em blocos quando são muitas, e não faz nada em quem não tem notas", async () => {
    expect(await relinkXmls(officeId, [CARRIER.doc], clock)).toEqual({ done: true, notes: 0 });
    await importAll(Array.from({ length: 310 }, (_, i) => nfeXml(sale(i + 1, { issuer: CARRIER, recipient: undefined }))));
    expect(await boxOf()).toMatchObject({ notes: 310, orphans: 310 });
    await addClient(CARRIER);
    expect(await relinkXmls(officeId, [CARRIER.doc], clock)).toEqual({ done: true, notes: 310 });
    expect(await boxOf()).toMatchObject({ notes: 310, orphans: 0 });
    expect(await cardOf(CARRIER)).toMatchObject({ missing: 0, totals: { "saida.nfe.autorizada": { n: 310 } } });
  });

  it("exclui as notas de quem não é cliente, sem tocar nas outras", async () => {
    await importAll([nfeXml(sale(1, { issuer: CARRIER, recipient: undefined })), nfeXml(sale(2, { issuer: CARRIER, recipient: MARKET })), nfeXml(sale(3, { issuer: BRANCH }))]);
    expect(await removeOrphans(officeId, CARRIER.doc, ana, clock)).toEqual({ done: true, notes: 1 });
    expect((await notesOf()).map((n) => n.number).sort()).toEqual([2, 3]);
  });
});

describe("conferir", () => {
  it("sem movimento só vale para quem não tem nota, e some quando chega uma", async () => {
    await importAll([nfeXml(sale(1, { recipient: undefined }))]);
    const other = officeClientId(`${RUN}outro`, CLINIC.doc);
    expect(await setNoMovement(officeId, [clientId(MARKET), clientId(CLINIC), other, clientId(CARRIER)], "2026-11", true, bruno, clock)).toBe(1);
    expect(monthSituation(await cardOf(CLINIC))).toBe("sem-movimento");
    expect((await cardOf(CLINIC)).noMovement).toMatchObject({ byName: "Bruno" });
    await importAll([nfeXml(sale(2))]);
    expect(await cardOf(CLINIC)).not.toHaveProperty("noMovement");
    expect(await setNoMovement(officeId, [clientId(CLINIC)], "2026-10", true, ana, clock)).toBe(1);
    expect(await setNoMovement(officeId, [clientId(CLINIC)], "2026-10", false, ana, clock)).toBe(1);
    expect(monthSituation(await cardOf(CLINIC, "2026-10"))).toBe("sem-notas");
    await expect(setNoMovement(officeId, [clientId(CLINIC)], "2026-13", true, ana, clock)).rejects.toThrow("Mês inválido");
  });

  it("o pedido feito ao cliente fica no mês, com quem pediu, e não muda a situação", async () => {
    await importAll([nfeXml(sale(1, { recipient: undefined })), nfeXml(sale(3, { recipient: undefined }))]);
    await markAsked(officeId, clientId(CLINIC), ["2026-11"], bruno, clock);
    await markAsked(officeId, clientId(MARKET), ["2026-11", "2026-10", "2026-11"], ana, clock);
    expect(await cardOf(CLINIC)).toMatchObject({ totals: {}, asked: { byName: "Bruno" } });
    expect(monthSituation(await cardOf(CLINIC))).toBe("sem-notas");
    expect(await cardOf(MARKET)).toMatchObject({ missing: 1, asked: { byName: "Ana" }, totals: { "saida.nfe.autorizada": { n: 2 } } });
    expect(await cardOf(MARKET, "2026-10")).toMatchObject({ asked: { byName: "Ana" } });
    // Continua lá quando chega a nota.
    await importAll([nfeXml(sale(2, { recipient: undefined }))]);
    expect(await cardOf(MARKET)).toMatchObject({ missing: 0, asked: { byName: "Ana" } });
    const before = (await rowsOf(COLLECTIONS.partnerXmlMonths)).length;
    await markAsked(officeId, clientId(CARRIER), ["2026-11"], ana, clock);
    expect(await rowsOf(COLLECTIONS.partnerXmlMonths)).toHaveLength(before);
    await expect(markAsked(officeId, clientId(MARKET), [], ana, clock)).rejects.toThrow("Mês inválido");
  });

  it("dispensar um número tira a cobrança, e voltar atrás a devolve", async () => {
    await importAll([1, 5, 9].map((n) => nfeXml(sale(n))));
    expect((await cardOf(MARKET)).missing).toBe(6);
    await excuseNumbers(officeId, { seriesId: seriesOf(), ranges: [[2, 4]], reason: " Não usou " }, bruno, clock);
    expect((await cardOf(MARKET)).missing).toBe(3);
    expect(await getById<XmlSeries>(COLLECTIONS.partnerXmlSeries, seriesOf())).toMatchObject({ excused: [{ numbers: "2-4", reason: "Não usou", byName: "Bruno" }], gaps: { "2026-11": 3 }, gapMonths: ["2026-11"] });
    // A nota que chega depois não derruba a dispensa das outras.
    await importAll([nfeXml(sale(3))]);
    expect((await cardOf(MARKET)).missing).toBe(3);
    await restoreNumbers(officeId, { seriesId: seriesOf(), numbers: "2-4" }, clock);
    expect((await cardOf(MARKET)).missing).toBe(5);
    await expect(excuseNumbers(officeId, { seriesId: seriesOf(), ranges: [[2, 4]], reason: " " }, ana, clock)).rejects.toThrow("Diga por que");
    for (const ranges of [[], [[4, 2]], [[0, 2]], [[1, 1.5]], [[2, 4], [9, 8]]] as [number, number][][]) await expect(excuseNumbers(officeId, { seriesId: seriesOf(), ranges, reason: "x" }, ana, clock)).rejects.toThrow("inválidos");
    await expect(excuseNumbers(officeId, { seriesId: `${RUN}outro__x`, ranges: [[1, 1]], reason: "x" }, ana, clock)).rejects.toThrow("não encontrada");
  });

  it("dispensar várias faixas de uma vez não leva o que há entre elas, e uma volta só desfaz", async () => {
    await importAll([7, 10, 1200, 1204, 1207].map((n) => nfeXml(sale(n))));
    const report = async () => seriesReport((await getById<XmlSeries>(COLLECTIONS.partnerXmlSeries, seriesOf()))!);
    expect(await report()).toMatchObject({ gaps: [{ from: 8, to: 9 }, { from: 1201, to: 1203 }, { from: 1205, to: 1206 }], jumps: [{ from: 11, to: 1199 }] });
    // Fora de ordem e encostadas, viram o mesmo registro.
    await excuseNumbers(officeId, { seriesId: seriesOf(), ranges: [[1205, 1206], [8, 8], [9, 9]], reason: "Não usou" }, ana, clock);
    await excuseNumbers(officeId, { seriesId: seriesOf(), ranges: [[8, 9], [1205, 1206]], reason: "Foi inutilizado" }, bruno, clock);
    expect(await report()).toMatchObject({ gaps: [{ from: 1201, to: 1203 }], jumps: [{ from: 11, to: 1199 }] });
    expect((await getById<XmlSeries>(COLLECTIONS.partnerXmlSeries, seriesOf()))!.excused).toMatchObject([{ numbers: "8-9,1205-1206", reason: "Foi inutilizado", byName: "Bruno" }]);
    expect((await cardOf(MARKET)).missing).toBe(3);
    // Voltar a cobrar é uma dispensa por vez: a outra continua.
    await excuseNumbers(officeId, { seriesId: seriesOf(), ranges: [[1201, 1203]], reason: "Não usou" }, ana, clock);
    expect((await cardOf(MARKET)).missing).toBe(0);
    await restoreNumbers(officeId, { seriesId: seriesOf(), numbers: "8-9,1205-1206" }, clock);
    expect((await cardOf(MARKET)).missing).toBe(4);
  });
});

describe("exportar", () => {
  const request = (extra: Partial<XmlExportRequest> = {}): XmlExportRequest => ({ clientIds: [clientId(MARKET), clientId(CLINIC)], months: ["2026-11"], layout: "pastas", onlyNew: false, ...extra });
  const open = (extra: Partial<XmlExportRequest> = {}) => startExport(officeId, request(extra), ana, clock);
  /** Baixa inteiro, como a rota faz. */
  async function download(move: XmlExport) {
    const response = await exportResponse(move, () => finishExport(officeId, move.id, ana, clock));
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(Number(response.headers.get("content-length"))).toBe(bytes.length);
    return { response, bytes };
  }
  async function unzip(bytes: Uint8Array<ArrayBuffer>): Promise<Map<string, Uint8Array>> {
    const { items, refused } = await readZip(new Blob([bytes]));
    expect(refused).toEqual([]);
    return new Map(await Promise.all(items.map(async (item) => [item.name, new Uint8Array(await (await inflate(await item.deflated(), 50_000_000)).arrayBuffer())] as const)));
  }
  async function sheetOf(content: Uint8Array): Promise<unknown[][]> {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(content) as unknown as ArrayBuffer);
    const rows: unknown[][] = [];
    book.worksheets[0].eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
    return rows;
  }

  it("entrega cada XML igual ao que entrou, com a planilha, e só então marca o mês", async () => {
    const sources = Array.from({ length: 230 }, (_, i) => nfeXml(sale(i + 1, i === 4 ? { recipient: undefined } : {})));
    await importAll([...sources, eventXml({ key: accessKey(sale(2)), author: MARKET, on: "2026-11-13" })]);
    const move = await open();
    expect(move).toMatchObject({ notes: 230, cards: expect.arrayContaining([{ clientId: clientId(MARKET), month: "2026-11" }]) });
    expect(monthSituation(await cardOf(MARKET))).toBe("pronto");
    const { response, bytes } = await download(move);
    expect(response.headers.get("content-disposition")).toContain("xml-2026-11.zip");
    const files = await unzip(bytes);
    // 230 notas e o cancelamento do lado do mercado, 229 e o cancelamento do lado da clínica, e a planilha.
    expect(files.size).toBe(231 + 230 + 1);
    const text = (path: string) => Buffer.from(files.get(path)!).toString("utf8");
    expect(text(`${MARKET.name} ${MARKET.doc}/2026-11/Saídas/NF-e/${accessKey(sale(1))}-nfe.xml`)).toBe(sources[0]);
    expect(text(`${CLINIC.name} ${CLINIC.doc}/2026-11/Entradas/NF-e/Canceladas/${accessKey(sale(2))}-nfe.xml`)).toBe(sources[1]);
    expect(text(`${MARKET.name} ${MARKET.doc}/2026-11/Saídas/NF-e/${accessKey(sale(230))}-nfe.xml`)).toBe(sources[229]);
    const rows = await sheetOf(files.get("Notas.xlsx")!);
    expect(rows).toHaveLength(1 + 230 + 229);
    expect(rows[0].slice(0, 3)).toEqual(["Cliente", "CNPJ/CPF do cliente", "Lado"]);
    expect(rows[1]).toContain(accessKey(sale(1)));
    expect(await cardOf(MARKET)).toMatchObject({ exportedAt: move.at, exportedByName: "Ana" });
    expect(monthSituation(await cardOf(CLINIC))).toBe("exportado");
    expect(await getById<XmlExport>(COLLECTIONS.partnerXmlMoves, move.id)).toHaveProperty("finishedAt");
  });

  it("o código de uma exportação não serve para importar, encerrar nem desfazer", async () => {
    await importAll([nfeXml(sale(1))]);
    const move = await open();
    const code = move.id.slice(officeId.length + 2);
    await expect(send(code, [nfeXml(sale(2))])).rejects.toThrow("já foi encerrada");
    await expect(finish(code)).rejects.toThrow("não encontrada");
    await expect(undoImport(officeId, move.id, ana, clock)).rejects.toThrow("não encontrada");
    expect(await getById<XmlExport>(COLLECTIONS.partnerXmlMoves, move.id)).toEqual(move);
  });

  it("depois, leva só o que chegou ou mudou", async () => {
    await importAll([nfeXml(sale(1)), nfeXml(sale(2, { recipient: undefined }))]);
    await download(await open({ layout: "planilha" }));
    await expect(open({ onlyNew: true })).rejects.toThrow("Nada mudou");
    await importAll([nfeXml(sale(3)), eventXml({ key: accessKey(sale(2)), author: MARKET, on: "2026-11-30" })]);
    expect([monthSituation(await cardOf(MARKET)), monthSituation(await cardOf(CLINIC))]).toEqual(["mudou", "mudou"]);
    const again = await open({ onlyNew: true, layout: "unica" });
    expect(again.notes).toBe(2);
    const files = await unzip((await download(again)).bytes);
    expect([...files.keys()].sort()).toEqual([`${accessKey(sale(3))}-nfe.xml`, `Canceladas/${accessKey(sale(2))}-nfe.xml`, `Eventos/${accessKey(sale(2))}-evento-110111-1.xml`, "Notas.xlsx"].sort());
    expect(monthSituation(await cardOf(MARKET))).toBe("exportado");
  });

  it("quando só houve exclusão, diz para exportar o mês todo de novo", async () => {
    await importAll([nfeXml(sale(1)), nfeXml(sale(2))]);
    await download(await open());
    await removeXmls(officeId, [(await noteOf(sale(2)))!.id], ana, clock);
    expect(monthSituation(await cardOf(MARKET))).toBe("mudou");
    await expect(open({ onlyNew: true })).rejects.toThrow("só houve notas excluídas");
    await download(await open());
    expect(monthSituation(await cardOf(MARKET))).toBe("exportado");
  });

  it("o que chega enquanto o arquivo desce fica para a próxima; baixar de novo não marca nada", async () => {
    await importAll([nfeXml(sale(1))]);
    const move = await open();
    await importAll([nfeXml(sale(2))]);
    const files = await unzip((await download(move)).bytes);
    expect([...files.keys()].filter((path) => path.includes("Saídas"))).toHaveLength(1);
    expect(monthSituation(await cardOf(MARKET))).toBe("mudou");
    await download((await getById<XmlExport>(COLLECTIONS.partnerXmlMoves, move.id))!);
    expect(monthSituation(await cardOf(MARKET))).toBe("mudou");
    expect((await open({ onlyNew: true })).notes).toBe(1);
  });

  it("contar o que vai não segura quem importa, e o que chega enquanto isso fica para a próxima", async () => {
    await importAll([nfeXml(sale(1))]);
    const get = Query.prototype.get;
    vi.spyOn(Query.prototype, "get").mockImplementationOnce(async function (this: Query) {
      await importAll([nfeXml(sale(2))]);
      return get.call(this);
    });
    const move = await open();
    expect([move.notes, (await notesOf()).length]).toEqual([1, 2]);
    expect((await sheetOf((await unzip((await download(move)).bytes)).get("Notas.xlsx")!)).length).toBe(1 + 2);
    expect(monthSituation(await cardOf(MARKET))).toBe("mudou");
    expect((await open({ onlyNew: true })).notes).toBe(1);
  });

  it("arquivos demais para um .zip são recusados antes de começar; a planilha não conta", async () => {
    await importAll([1, 2, 3].map((n) => nfeXml(sale(n))));
    // Três notas em duas pastas e a planilha.
    zip.max = 6;
    await expect(open()).rejects.toThrow("São 7 arquivos, e cada exportação leva até 6.");
    zip.max = 3;
    await expect(open({ layout: "unica" })).rejects.toThrow("São 4 arquivos");
    expect((await open({ layout: "planilha" })).notes).toBe(3);
    zip.max = 7;
    expect((await unzip((await download(await open())).bytes)).size).toBe(7);
  });

  it("a planilha cortada no começo não conta como entregue", async () => {
    await importAll([nfeXml(sale(1, { recipient: undefined }))]);
    const { id } = (await noteOf(sale(1)))!;
    // Milhares de notas com nomes que não comprimem, para a planilha não caber na fila da rede.
    await docdb.sql()`insert into interos.partner_xmls (id, data) select id || '-' || n, data || jsonb_build_object('number', n, 'recipient', jsonb_build_object('doc', ${CARRIER.doc}::text, 'name', md5(random()::text) || md5(random()::text))) from interos.partner_xmls, generate_series(2, 6000) n where id = ${id}`;
    const move = await open({ layout: "planilha" });
    const deliver = () => exportResponse(move, () => finishExport(officeId, move.id, ana, clock));
    const response = await deliver();
    expect(Number(response.headers.get("content-length"))).toBeGreaterThan(5 * 64 * 1024);
    const reader = response.body!.getReader();
    expect((await reader.read()).value!.length).toBe(64 * 1024);
    await wait(100);
    expect(monthSituation(await cardOf(MARKET))).toBe("pronto");
    await reader.cancel();
    expect(monthSituation(await cardOf(MARKET))).toBe("pronto");
    expect(await sheetOf(new Uint8Array(await (await deliver()).arrayBuffer()))).toHaveLength(1 + 6000);
    expect(monthSituation(await cardOf(MARKET))).toBe("exportado");
  });

  it("no fim do download, espera quem está importando; se não der, o arquivo chega inteiro assim mesmo", async () => {
    await importAll([nfeXml(sale(1))]);
    const move = await open();
    const failures = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const busy = vi.spyOn(docdb, "runTransaction");
    for (let n = 0; n < 3; n++) busy.mockRejectedValueOnce(lockTimeout());
    expect((await unzip((await download(move)).bytes)).size).toBe(3);
    expect(monthSituation(await cardOf(MARKET))).toBe("pronto");
    expect(failures).toHaveBeenCalledTimes(1);
    for (let n = 0; n < 2; n++) busy.mockRejectedValueOnce(lockTimeout());
    await download(move);
    expect(monthSituation(await cardOf(MARKET))).toBe("exportado");
    expect(failures).toHaveBeenCalledTimes(1);
  });

  it("interrompido no meio, o mês continua por exportar", async () => {
    await importAll([nfeXml(sale(1))]);
    const move = await open();
    const response = await exportResponse(move, () => finishExport(officeId, move.id, ana, clock));
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    expect(monthSituation(await cardOf(MARKET))).toBe("pronto");
    // Uma nota que some no meio corta o download, em vez de entregar um .zip que não abre.
    await docdb.sql()`delete from interos.partner_xml_files where data->>'officeId' = ${officeId}`;
    await expect(exportResponse(move, async () => undefined)).rejects.toThrow("não foi encontrado");
    await docdb.sql()`delete from interos.partner_xmls where data->>'officeId' = ${officeId}`;
    await expect(exportResponse(move, async () => undefined)).rejects.toThrow("foram excluídas");
  });

  it("não abre exportação vazia, de outro escritório nem de mês inválido", async () => {
    await importAll([nfeXml(sale(1))]);
    await expect(open({ months: ["2026-10"] })).rejects.toThrow("Nenhuma nota");
    await expect(open({ clientIds: [officeClientId(`${RUN}outro`, MARKET.doc)] })).rejects.toThrow("Nenhuma nota");
    await expect(open({ clientIds: [] })).rejects.toThrow("Escolha ao menos um cliente");
    await expect(open({ months: ["novembro"] })).rejects.toThrow("Escolha ao menos um cliente");
  });

  it("com muitos clientes, traz as notas de todos", async () => {
    const parties = Array.from({ length: 70 }, (_, i) => ({ doc: String(20_000_000_000_000 + i * 1_000_000), name: `Cliente ${i}` }));
    for (const p of parties) await create<OfficeClient>(COLLECTIONS.partnerOfficeClients, { officeId, document: p.doc, tradeName: p.name, status: "ativo", source: "manual" }, officeClientId(officeId, p.doc));
    // Mais clientes com nota do que cabem numa consulta: a nota entre dois deles vem em mais de uma, e conta uma vez só.
    const buyers = parties.slice(0, 35);
    await importAll([...buyers.map((recipient, i) => nfeXml(sale(i + 1, { recipient }))), nfeXml(sale(36, { recipient: undefined }))]);
    zip.max = 2 * buyers.length + 1 + 1;
    const move = await open({ clientIds: [...parties.map(clientId), clientId(MARKET)] });
    expect(move.cards).toHaveLength(buyers.length + 1);
    expect(move.notes).toBe(36);
    expect((await unzip((await download(move)).bytes)).size).toBe(zip.max);
  });
});

describe("varredura diária", () => {
  const today = new Date();

  it("liga as notas de quem foi cadastrado e a ligação da hora não pegou", async () => {
    await importAll([nfeXml(sale(1, { issuer: CARRIER, recipient: undefined })), nfeXml(sale(2, { recipient: BRANCH }))]);
    for (const party of [CARRIER, BRANCH]) await addClient(party);
    // Cadastro antigo não é refeito, nem o de quem não tem notas.
    const old = officeId;
    officeId = `${RUN}${(++offices).toString(36)}`;
    await addClient(MARKET);
    await importAll([nfeXml(sale(3, { issuer: CARRIER, recipient: undefined }))]);
    await create<OfficeClient>(COLLECTIONS.partnerOfficeClients, { officeId, document: CARRIER.doc, tradeName: CARRIER.name, status: "ativo", source: "manual", createdAt: new Date(today.getTime() - 3 * 86_400_000).toISOString() }, clientId(CARRIER));
    expect((await sweepXml(today)).failed).toBe(0);
    expect(await cardOf(CARRIER)).toBeNull();
    officeId = old;
    expect((await cardOf(CARRIER)).totals).toEqual({ "saida.nfe.autorizada": { n: 1, v: 10100 } });
    expect((await cardOf(BRANCH)).totals).toEqual({ "entrada.nfe.autorizada": { n: 1, v: 10200 } });
    expect((await sweepXml(today)).linked).toBe(0);
  });

  it("encerra a importação que parou no meio, em nome de quem a fez, e deixa a que ainda anda", async () => {
    const [stopped, running, back] = [newCode(), newCode(), newCode()];
    const recent = () => new Date(today.getTime() - 60_000);
    for (const [i, code] of [stopped, running, back].entries()) await send(code, [nfeXml(sale(i + 1)), "<nada/>"]);
    await storeXmls(office(), { code: running, batch: 1, files: packed([nfeXml(sale(5))]) }, ana, recent);
    // A pessoa volta e continua logo depois de a varredura escolher o que encerrar.
    const change = docdb.runTransaction.bind(docdb);
    vi.spyOn(docdb, "runTransaction").mockImplementationOnce(async (run) => {
      await update<XmlImport>(COLLECTIONS.partnerXmlMoves, xmlMoveId(officeId, back), { skipped: 1 });
      return change(run);
    });
    expect(await sweepXml(today)).toMatchObject({ closed: expect.any(Number), failed: 0, pending: 0 });
    const moveOf = async (code: string) => (await getById<XmlImport>(COLLECTIONS.partnerXmlMoves, xmlMoveId(officeId, code)))!;
    expect(await moveOf(stopped)).toMatchObject({ status: "interrompida", files: 2, tally: { added: 1 }, blocks: {}, finishedAt: expect.any(String) });
    expect([(await moveOf(running)).status, (await moveOf(back)).status]).toEqual(["andamento", "andamento"]);
    expect(await auditOf()).toMatchObject([{ actorId: ana.id, actorName: "Ana", title: "Escritório importou 2 XML no XMLInter (parou antes do fim)", payload: { action: "importar", files: 2, added: 1 } }]);
    await expect(send(stopped, [nfeXml(sale(7))], 1)).rejects.toThrow("já foi encerrada");
    // O que entrou vale, e continua podendo ser desfeito.
    expect(await finish(stopped)).toMatchObject({ status: "interrompida" });
    expect(await undoImport(officeId, xmlMoveId(officeId, stopped), ana, clock)).toEqual({ done: true, notes: 1 });
  });
});

describe("em qualquer ordem", () => {
  it("o banco termina igual à conta do zero", async () => {
    let seed = 20261229;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const parties = [MARKET, CLINIC, CARRIER, BRANCH];
    const sources = Array.from({ length: 60 }, (_, i) => {
      const [issuer, recipient] = [parties[random(4)], parties[random(4)]];
      const note = sale(1 + random(25), { issuer, recipient: recipient === issuer ? undefined : recipient, on: `2026-${10 + random(2)}-1${random(9)}`, answer: random(6) ? "100" : null });
      if (i % 9 === 8) return eventXml({ key: accessKey(note), author: issuer, on: "2026-11-20" });
      return i % 13 === 12 ? voidXml({ issuer, from: 30, to: 30 + random(5), on: "2026-11-21" }) : nfeXml(note);
    });
    const moves: XmlImport[] = [];
    for (let i = 0; i < sources.length; i += 12) moves.push(await importAll(sources.slice(i, i + 12)));
    await addClient(CARRIER);
    await relinkXmls(officeId, [CARRIER.doc], clock);
    await undoImport(officeId, moves[1].id, ana, clock);
    await undoImport(officeId, moves[3].id, ana, clock);
    // O mesmo resultado, refeito só com o que sobrou.
    const left = await notesOf();
    const book = memory(MARKET, CLINIC, CARRIER);
    book.apply(left.map((after) => ({ after })), "2026-12-01T10:00:00.000Z");
    for (const file of await rowsOf<XmlFile>(COLLECTIONS.partnerXmlFiles)) book.files.set(file.id, { id: file.id, noteId: file.noteId, data: file.data });
    await expectSame(book);
    expect(left.length).toBeGreaterThan(20);
  });
});
