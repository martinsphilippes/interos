/** XMLInter: lotes de envio, histórico, mensagens e exportação (src/domain/partners/xml-*.ts). Puro. */
import { describe, expect, it } from "vitest";
import { EMPTY_TALLY, sideSum, xmlMonthId, xmlNoteId, type XmlMonth, type XmlSide } from "../../src/domain/partners/office-xml";
import { XML_LAYOUTS, exportCards, exportFileCount, exportFiles, exportFilter, exportName, exportRows, sheetColumns, type XmlExportCard, type XmlRow } from "../../src/domain/partners/xml-export";
import { XML_BATCH_FILES, importKind, packXmls, unpackXmls, withBlock, type XmlImport } from "../../src/domain/partners/xml-import";
import { askMissingText, askMonthText, monthsToAsk, pendingLabel, type PendingNote } from "../../src/domain/partners/xml-texts";
import { accessKey, cityServicesXml, cteXml, eventXml, nationalServiceXml, nfeXml, voidXml, type SampleNote } from "../../scripts/seed/fiscal-samples";
import { MemoryXmlBook } from "../../scripts/seed/xml-book";

const OFFICE = "office_x";
const MARKET = { doc: "11222333000181", name: "Mercado São José" };
const CLINIC = { doc: "11444777000161", name: "Clínica Vida" };
const idOf = (party: { doc: string }) => `${OFFICE}__${party.doc}`;
const CLIENTS = new Map([
  [idOf(MARKET), { id: idOf(MARKET), tradeName: "Mercado São José Ltda.", document: MARKET.doc }],
  [idOf(CLINIC), { id: idOf(CLINIC), tradeName: "Clínica Vida/Matriz", document: CLINIC.doc }],
]);
const at = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`;
const sale = (number: number, extra: Partial<SampleNote> = {}): SampleNote => ({ issuer: MARKET, recipient: CLINIC, number, on: "2026-11-12", total: 1234.56, ...extra });
const world = () => new MemoryXmlBook(OFFICE, [...CLIENTS.values()]);
const cards = (...list: [party: { doc: string }, since?: string][]): XmlExportCard[] => list.map(([party, since]) => ({ clientId: idOf(party), month: "2026-11", ...(since ? { since } : {}) }));

describe("lotes", () => {
  it("chegam como saíram, com acento no nome", () => {
    const files = [
      { name: "São José/nota.xml", data: new Uint8Array([1, 2, 3]) },
      { name: "vazio.xml", data: new Uint8Array() },
      { name: "b.xml", data: new Uint8Array([9]) },
    ];
    expect(unpackXmls(packXmls(files))!.map((f) => ({ name: f.name, data: new Uint8Array(f.data) }))).toEqual(files);
    expect(unpackXmls(packXmls([]))).toEqual([]);
  });

  it("recusa o lote cortado, com sobra ou com índice inventado", () => {
    const good = packXmls([{ name: "a.xml", data: new Uint8Array([1, 2, 3]) }]);
    const withIndex = (index: unknown, extra = 3) => {
      const text = new TextEncoder().encode(JSON.stringify(index));
      const out = new Uint8Array(4 + text.length + extra);
      new DataView(out.buffer).setUint32(0, text.length, true);
      out.set(text, 4);
      return out;
    };
    expect(unpackXmls(withIndex([["a", 3]]))).toHaveLength(1);
    const many = Array.from({ length: XML_BATCH_FILES + 1 }, () => ["a", 0]);
    for (const bad of [good.subarray(0, 2), good.subarray(0, good.length - 1), new Uint8Array([...good, 0]), withIndex({}), withIndex([["a", -1], ["b", 4]]), withIndex([["a", 1.5]]), withIndex([[1, 3]]), withIndex(["a"]), withIndex(many, 0)]) expect(unpackXmls(bad)).toBeNull();
  });

  it("separa o que é nota, o que precisa ser aberto antes e o que só veio junto", () => {
    expect(["NOTA.XML", "pasta/lote.zip", "x.rar", "x.7z", "danfe.pdf", ".xml", "sem"].map(importKind)).toEqual(["xml", "zip", "fechado", "fechado", "outro", "outro", "outro"]);
  });
});

describe("histórico", () => {
  it("soma os blocos e guarda até onde cada lote foi", () => {
    const start: XmlImport = { id: "m", organizationId: "", createdAt: "", updatedAt: "", officeId: OFFICE, type: "importacao", byId: "u", byName: "Ana", status: "andamento", files: 0, tally: EMPTY_TALLY, clients: {}, months: {}, refused: 0, problems: [], formats: [], skipped: 0, blocks: {} };
    const b = world();
    const { changes, tally } = b.import([nfeXml(sale(1)), nfeXml(sale(2, { recipient: undefined })), voidXml({ issuer: MARKET, from: 3, to: 5, on: "2026-11-20" })], "m", at(1));
    const refused = [{ file: "x.xml", reason: "Não é nota", format: "BPe" }];
    const one = withBlock(start, { changes, tally, batch: 4, index: 0, files: 4, refused });
    expect(one).toMatchObject({ files: 4, tally: { read: 3, added: 2, voids: 1 }, clients: { [idOf(MARKET)]: 2, [idOf(CLINIC)]: 1 }, months: { "2026-11": 2 }, refused: 1, problems: [{ file: "x.xml", reason: "Não é nota" }], formats: ["BPe"], blocks: { "4": 1 } });
    const again = b.import([nfeXml(sale(1))], "m2", at(2));
    expect(withBlock(one, { ...again, batch: 4, index: 1, files: 0, refused })).toMatchObject({ files: 4, tally: { read: 4, added: 2, repeated: 1 }, clients: { [idOf(MARKET)]: 2 }, refused: 2, formats: ["BPe"], blocks: { "4": 2 } });
  });
});

describe("mensagens", () => {
  const gap = (from: number, to = from) => ({ from, to, month: "2026-11" });
  const seriesOf = (serie: number, gaps = [gap(5)]) => ({ model: "55", serie: String(serie), issuer: MARKET.doc, gaps });
  const ask = (missing: Parameters<typeof askMissingText>[0]["missing"]) => askMissingText({ officeName: "Alfa", clientName: "Mercado", document: MARKET.doc, missing });

  it("param em quinze linhas por mês, e dizem quantas séries ficaram de fora", () => {
    const linesWith = (n: number) => ask([{ month: "2026-11", series: Array.from({ length: n }, (_, i) => seriesOf(i + 1)), notes: [] }]).split("\n").filter((line) => line.startsWith("•"));
    expect(linesWith(15).at(-1)).toBe("• NF-e série 15: 5");
    expect(linesWith(16).slice(-2)).toEqual(["• NF-e série 15: 5", "• e outra série"]);
    expect(linesWith(18).slice(-2)).toEqual(["• NF-e série 15: 5", "• e outras 3 séries"]);
  });

  it("levam no máximo doze meses e um tamanho que cabe no link, os mais recentes", () => {
    const month = (i: number) => `20${24 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
    const missing = (n: number, series = 1, gaps = 1) => Array.from({ length: n }, (_, i) => ({ month: month(i), series: Array.from({ length: series }, (_, s) => seriesOf(s + 1, Array.from({ length: gaps }, (_, g) => gap(1_000_000 + g * 10, 1_000_005 + g * 10)))), notes: [] }));
    const months = (m: Parameters<typeof monthsToAsk>[0]) => monthsToAsk(m, MARKET.doc).map((x) => x.month);
    expect(months([])).toEqual([]);
    expect(months(missing(3))).toEqual(["2024-01", "2024-02", "2024-03"]);
    expect(months(missing(30))).toEqual(missing(30).slice(-12).map((m) => m.month));
    // Dez séries com doze faixas cada: pouco mais de 2.500 letras num mês, e dois já passam.
    const long = missing(6, 10, 12);
    expect(months(long)).toEqual(["2024-06"]);
    expect(months(missing(6, 4, 12)).length).toBeGreaterThan(1);
    // Um mês sozinho vai, mesmo passando.
    expect(months(missing(1, 15, 12))).toEqual(["2024-01"]);
    for (const list of [missing(30), long, missing(6, 4, 12), missing(12, 2, 12)]) expect(ask(monthsToAsk(list, MARKET.doc)).length).toBeLessThan(3_400);
  });

  it("pedem o mês inteiro", () => {
    expect(askMonthText({ officeName: "Alfa", clientName: "Mercado", month: "2026-11" })).toContain("Para fechar novembro de 2026, precisamos dos XML das notas de Mercado");
  });

  it("pedem só o que falta: os números de cada série e as notas que vieram sem servir", () => {
    const note = (number: number, state: PendingNote["state"], extra: Partial<PendingNote> = {}): PendingNote => ({ kind: "nfe", model: "55", serie: "1", number, issuer: { doc: MARKET.doc }, state, ...extra });
    const text = ask([
      {
        month: "2026-11",
        series: [
          { model: "55", serie: "1", issuer: MARKET.doc, gaps: [gap(101, 104), gap(110)] },
          { model: "65", serie: "2", issuer: "11222333000262", gaps: Array.from({ length: 14 }, (_, i) => gap(i * 10, i * 10 + 1)) },
          { model: "nfse", serie: "2026", issuer: MARKET.doc, gaps: [gap(7)] },
        ],
        notes: [
          note(202, "sem-autorizacao"),
          note(201, "sem-autorizacao"),
          note(300, "divergente"),
          note(88, "sem-xml", { serie: "3", issuer: { doc: CLINIC.doc, name: "Clínica Vida" } }),
          note(89, "sem-xml", { serie: "3", issuer: { doc: CLINIC.doc } }),
          note(9, "sem-xml", { kind: "nfse", model: undefined, serie: "A", issuer: { doc: CLINIC.doc, name: "Clínica Vida" } }),
        ],
      },
      { month: "2026-10", series: [{ model: "57", serie: "0", issuer: MARKET.doc, gaps: [gap(5)] }], notes: [] },
    ]);
    expect(text.split("\n")).toEqual([
      "Olá! Aqui é do escritório Alfa. Nas notas de Mercado, faltam:",
      "",
      "Novembro de 2026",
      "• NF-e série 1: 101 a 104, 110",
      expect.stringMatching(/^• NFC-e série 2 \(11\.222\.333\/0002-62\): 0 a 1, .*, 110 a 111, e mais 4$/),
      "• NFS-e de 2026: 7",
      "• NF-e série 1, com a autorização da Sefaz: 201 a 202",
      "• NF-e série 1, o XML original: 300",
      "• NF-e série 3 de Clínica Vida: 88",
      "• NF-e série 3 de 11.444.777/0001-61: 89",
      "• NFS-e de Clínica Vida: 9",
      "",
      "Outubro de 2026",
      "• CT-e série 0: 5",
      "",
      "Pode mandar os XML? Se algum número foi inutilizado ou não chegou a ser usado, é só avisar.",
    ]);
  });

  it("cabem na conversa mesmo com muitas séries", () => {
    const text = ask([{ month: "2026-11", series: Array.from({ length: 40 }, (_, i) => ({ model: "65", serie: `${i}`, issuer: MARKET.doc, gaps: [gap(1)] })), notes: [] }]);
    expect(text).toContain("• e outras 25 séries");
    expect(text.split("\n").filter((line) => line.startsWith("•"))).toHaveLength(16);
  });

  it("resumem a pendência", () => {
    expect(pendingLabel({ numbers: 1, unauthorized: 2, missingXml: 0, divergent: 1 })).toBe("1 número faltando · 2 sem autorização · 1 XML alterado");
    expect(pendingLabel({ numbers: 0, unauthorized: 0, missingXml: 0, divergent: 0 })).toBe("");
  });
});

describe("exportar", () => {
  const filled = () => {
    const b = world();
    b.import(
      [
        nfeXml(sale(2)),
        nfeXml(sale(1)),
        eventXml({ key: accessKey(sale(1)), author: MARKET, on: "2026-11-13" }),
        nfeXml(sale(3, { answer: null, recipient: undefined })),
        eventXml({ key: accessKey(sale(9)), author: MARKET, on: "2026-11-14", code: "110110" }),
        voidXml({ issuer: MARKET, from: 4, to: 8, on: "2026-11-20" }),
        cityServicesXml([{ issuer: CLINIC, recipient: MARKET, number: 7, on: "2026-11-05", total: 300 }]),
      ],
      "a",
      at(1),
    );
    return b;
  };
  const key = (n: number) => accessKey(sale(n));
  /** A planilha como a pessoa a lê: pelo nome da coluna. */
  const cells = (rows: XmlRow[]): Record<string, string | number | undefined>[] => {
    const columns = sheetColumns(rows);
    return rows.map((row) => Object.fromEntries(columns.map((c) => [c.header, c.value(row)])));
  };

  it("separa por cliente, mês, lado e tipo, e põe à parte o que não vale", () => {
    const rows = exportRows([...filled().notes.values()], { cards: cards([MARKET], [CLINIC]), at: at(1) }, CLIENTS);
    const market = "Mercado São José Ltda. 11222333000181/2026-11";
    const clinic = "Clínica Vida-Matriz 11444777000161/2026-11";
    expect(exportFiles(rows, "pastas").map((f) => f.path)).toEqual([
      `${clinic}/Saídas/NFS-e/nfse-11444777000161-7-2611.xml`,
      `${clinic}/Entradas/NF-e/Canceladas/${key(1)}-nfe.xml`,
      `${clinic}/Entradas/NF-e/Eventos/${key(1)}-evento-110111-1.xml`,
      `${clinic}/Entradas/NF-e/${key(2)}-nfe.xml`,
      `${market}/Saídas/NF-e/Eventos/${key(9)}-evento-110110-1.xml`,
      `${market}/Entradas/NFS-e/nfse-11444777000161-7-2611.xml`,
      `${market}/Saídas/NF-e/Canceladas/${key(1)}-nfe.xml`,
      `${market}/Saídas/NF-e/Eventos/${key(1)}-evento-110111-1.xml`,
      `${market}/Saídas/NF-e/${key(2)}-nfe.xml`,
      `${market}/Saídas/NF-e/Sem autorização/${key(3)}-nfe.xml`,
      `${market}/Inutilizações/inut-11222333000181-55-1-26-4-8.xml`,
    ]);
  });

  it("o frete substituído também fica à parte", () => {
    const freight = (number: number, replaces?: string) => cteXml({ issuer: CLINIC, number, on: "2026-11-03", total: 850, sender: CLINIC, receiver: MARKET, replaces });
    const old = accessKey({ issuer: CLINIC, number: 1, on: "2026-11-03", model: 57 });
    const b = world();
    b.import([freight(1), freight(2, old)], "a", at(1));
    const paths = exportFiles(exportRows([...b.notes.values()], { cards: cards([MARKET]), at: at(1) }, CLIENTS), "pastas").map((f) => f.path.split("/").slice(2).join("/"));
    expect(paths).toEqual([`Entradas/CT-e/Substituídas/${old}-cte.xml`, `Entradas/CT-e/${accessKey({ issuer: CLINIC, number: 2, on: "2026-11-03", model: 57 })}-cte.xml`]);
  });

  it("numa pasta só, cada nota sai uma vez", () => {
    const rows = exportRows([...filled().notes.values()], { cards: cards([MARKET], [CLINIC]), at: at(1) }, CLIENTS);
    const paths = exportFiles(rows, "unica").map((f) => f.path);
    expect(paths).toHaveLength(7);
    expect(new Set(paths).size).toBe(7);
    expect(paths).toContain(`${key(2)}-nfe.xml`);
    expect(paths).toContain("Inutilizações/inut-11222333000181-55-1-26-4-8.xml");
  });

  it("leva só o que mudou desde a última vez; o que chega durante fica para a próxima", () => {
    const b = filled();
    b.import([nfeXml(sale(10))], "b", at(5));
    b.import([eventXml({ key: key(2), author: MARKET, on: "2026-11-30" })], "c", at(7));
    b.import([nfeXml(sale(11))], "d", at(9));
    const numbers = (list: XmlExportCard[], until: string) => exportRows([...b.notes.values()], { cards: list, at: until }, CLIENTS).map((r) => r.note.number);
    expect(numbers(cards([MARKET, at(1)]), at(8))).toEqual([2, 10]);
    expect(numbers(cards([MARKET, at(8)]), at(9))).toEqual([11]);
  });

  it("ao baixar de novo, não perde a nota que mudou depois", () => {
    const b = filled();
    const first = exportRows([...b.notes.values()], { cards: cards([MARKET]), at: at(2) }, CLIENTS).map((r) => r.note.id);
    b.import([eventXml({ key: key(2), author: MARKET, on: "2026-11-30" }), nfeXml(sale(12))], "c", at(7));
    const again = exportRows([...b.notes.values()], { cards: cards([MARKET]), at: at(2) }, CLIENTS);
    expect(again.map((r) => r.note.id)).toEqual(first);
    expect(again.find((r) => r.note.number === 2)!.note.state).toBe("cancelada");
  });

  it("escolhe os meses que mudaram", () => {
    const month = (extra: Partial<XmlMonth>): XmlMonth => ({ id: "x", organizationId: "", createdAt: "", updatedAt: "", officeId: OFFICE, clientId: "c", month: "2026-11", totals: {}, missing: 0, ...extra });
    const list = [month({ touchedAt: at(1) }), month({ clientId: "d", touchedAt: at(1), exportedAt: at(2) }), month({ clientId: "e", touchedAt: at(3), exportedAt: at(2), changed: true })];
    expect(exportCards(list, true)).toEqual([{ clientId: "c", month: "2026-11" }, { clientId: "e", month: "2026-11", since: at(2) }]);
    expect(exportCards(list, false).map((c) => [c.clientId, c.since])).toEqual([["c", undefined], ["d", undefined], ["e", undefined]]);
  });

  it("dá nome ao arquivo pelo mês e, se for um só, pelo cliente", () => {
    expect(exportName(cards([MARKET]), CLIENTS)).toBe("xml-2026-11-mercado-sao-jose-ltda");
    expect(exportName(cards([MARKET], [CLINIC]), CLIENTS)).toBe("xml-2026-11");
    expect(exportName([...cards([MARKET]), { clientId: idOf(MARKET), month: "2026-09" }], CLIENTS)).toBe("xml-2026-09-a-2026-11-mercado-sao-jose-ltda");
  });

  it("monta a planilha, sem as colunas que ficariam vazias", () => {
    const b = world();
    b.import([nfeXml(sale(1, { taxes: { vICMS: 222.22 }, discount: 10 }))], "a", at(1));
    const rows = exportRows([...b.notes.values()], { cards: cards([MARKET]), at: at(1) }, CLIENTS);
    const columns = sheetColumns(rows);
    expect(cells(rows)[0]).toMatchObject({
      Cliente: "Mercado São José Ltda.",
      "CNPJ/CPF do cliente": "11.222.333/0001-81",
      Lado: "Saída",
      Mês: "11/2026",
      Tipo: "NF-e",
      Número: 1,
      Emissão: "2026-11-12",
      Situação: "Autorizada",
      Destinatário: "Clínica Vida",
      Valor: 1234.56,
      "Desconto já tirado": 10,
      ICMS: 222.22,
      "Chave de acesso": key(1),
    });
    const headers = columns.map((c) => c.header);
    for (const empty of ["IPI", "Até o número", "Valor que não conta"]) expect(headers).not.toContain(empty);
    // Número grande não pode virar 2,026E+14.
    expect(columns.find((c) => c.header === "Número")!.format).toBe("numero");
    expect(sheetColumns([{ note: b.notes.get(xmlNoteId(OFFICE, key(1)))! }]).map((c) => c.header)).not.toContain("Cliente");
  });

  it("na planilha, o que não vale fica em outra coluna e sem os impostos", () => {
    const b = world();
    const other = sale(3, { taxes: { vICMS: 9 }, discount: 5 });
    b.import(
      [nfeXml(sale(1, { taxes: { vICMS: 222.22 }, discount: 10 })), eventXml({ key: key(1), author: MARKET, on: "2026-11-13" }), nfeXml(other), eventXml({ key: key(3), author: CLINIC, on: "2026-11-14", code: "210240" }), voidXml({ issuer: MARKET, from: 4, to: 8, on: "2026-11-20" }), eventXml({ key: key(9), author: MARKET, on: "2026-11-14", code: "110110" })],
      "a",
      at(1),
    );
    const of = (party: { doc: string }) => cells(exportRows([...b.notes.values()], { cards: cards([party]), at: at(1) }, CLIENTS)).map((r) => [r["Número"], r["Situação"], r.Lado, r.Valor, r["Valor que não conta"], r.ICMS, r["Desconto já tirado"], r["Cancelada em"], r["Até o número"]]);
    expect(of(MARKET)).toEqual([
      [9, "Falta o XML", "Saída", undefined, undefined, undefined, undefined, undefined, undefined],
      [1, "Cancelada", "Saída", undefined, 1234.56, undefined, undefined, "2026-11-13", undefined],
      [3, "Autorizada", "Saída", 1234.56, undefined, 9, 5, undefined, undefined],
      [4, "Inutilizada", "Saída", undefined, undefined, undefined, undefined, undefined, 8],
    ]);
    // Para quem recusou a compra, ela não é entrada.
    expect(of(CLINIC)).toEqual([
      [1, "Cancelada", "Entrada", undefined, 1234.56, undefined, undefined, "2026-11-13", undefined],
      [3, "Autorizada", "Outra", undefined, 1234.56, undefined, undefined, undefined, undefined],
    ]);
  });

  /** Notas, fretes, serviços e eventos sorteados entre três partes. */
  const drawn = () => {
    let seed = 20261230;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const b = world();
    const parties = [MARKET, CLINIC, { doc: "19131243000197", name: "Transportes Cariri" }];
    b.import(
      Array.from({ length: 400 }, () => {
        const issuer = parties[random(3)];
        const recipient = parties.filter((p) => p !== issuer)[random(2)];
        const note = sale(1 + random(60), { issuer, recipient, total: 1 + random(9000) / 100, discount: random(3), answer: random(8) ? "100" : null, otherDigest: random(9) === 0 });
        switch (random(7)) {
          case 0: return eventXml({ key: accessKey(note), author: issuer, on: "2026-11-20" });
          case 1: return eventXml({ key: accessKey(note), author: recipient, on: `2026-11-2${random(9)}`, code: ["210200", "210210", "210220", "210240"][random(4)] });
          case 2: return cteXml({ issuer, number: 1 + random(9), on: "2026-11-03", total: 10 + random(50), sender: parties[random(3)], receiver: recipient, replaces: random(2) ? accessKey({ issuer, number: 1 + random(9), on: "2026-11-03", model: 57 }) : undefined });
          case 3: return nationalServiceXml({ issuer, recipient, number: 1 + random(40), on: "2026-11-06", total: 100 + random(50), discount: random(9) });
          default: return nfeXml(note);
        }
      }),
      "a",
      at(1),
    );
    return b;
  };

  it("a conta feita antes de abrir a exportação é a dos arquivos que saem", () => {
    const notes = [...drawn().notes.values()];
    const move = { cards: cards([MARKET], [CLINIC]), at: at(1) };
    const linksIn = exportFilter(move.cards, move.at);
    const rows = exportRows(notes, move, CLIENTS);
    for (const layout of XML_LAYOUTS) expect([layout, notes.reduce((sum, note) => sum + exportFileCount(note, linksIn(note).length, layout), 0)]).toEqual([layout, layout === "planilha" ? 0 : exportFiles(rows, layout).length]);
    expect(exportFiles(rows, "pastas").length).toBeGreaterThan(exportFiles(rows, "unica").length + 50);
  });

  it("somar a planilha dá o mesmo que a tela, em cada cliente, mês e lado", () => {
    const b = drawn();
    const rows = exportRows([...b.notes.values()], { cards: cards([MARKET], [CLINIC]), at: at(1) }, CLIENTS);
    const sums = new Map<string, number>();
    for (const row of cells(rows)) sums.set(`${row.Cliente}|${row.Lado}`, (sums.get(`${row.Cliente}|${row.Lado}`) ?? 0) + Math.round(Number(row.Valor ?? 0) * 100));
    for (const [client, name] of [[MARKET, "Mercado São José Ltda."], [CLINIC, "Clínica Vida/Matriz"]] as const) {
      const card = b.months.get(xmlMonthId(idOf(client), "2026-11"));
      for (const [side, label] of [["saida", "Saída"], ["entrada", "Entrada"]] as [XmlSide, string][]) {
        expect([name, side, sums.get(`${name}|${label}`)]).toEqual([name, side, sideSum(card, side).v]);
        expect(sideSum(card, side).n).toBeGreaterThan(10);
      }
    }
    expect(cells(rows).some((r) => r["Valor que não conta"])).toBe(true);
  });
});
