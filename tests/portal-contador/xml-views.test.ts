/** XMLInter: o que cada tela mostra (src/domain/partners/xml-views.ts). Puro. */
import { describe, expect, it } from "vitest";
import { keysIn } from "../../src/domain/partners/fiscal-keys";
import { xmlMonthId, type XmlMonth, type XmlNote } from "../../src/domain/partners/office-xml";
import type { XmlSeries } from "../../src/domain/partners/xml-series";
import { countGaps, filterWhere, findClients, hasWords, missingByClient, missingNumbers, monthRows, noteQueries, numberRows, orphanGroups, passes, type XmlClient, type XmlFilters } from "../../src/domain/partners/xml-views";
import { accessKey, cteXml, eventXml, nfeXml, serviceKey, voidXml, type SampleNote } from "../../scripts/seed/fiscal-samples";
import { MemoryXmlBook } from "../../scripts/seed/xml-book";

const OFFICE = "office_x";
const MARKET = { doc: "11222333000181", name: "Mercado São José" };
const CLINIC = { doc: "11444777000161", name: "Clínica Vida" };
const BAKERY = { doc: "19131243000197", name: "Padaria Sol" };
const idOf = (party: { doc: string }) => `${OFFICE}__${party.doc}`;
const client = (party: { doc: string; name: string }, extra: Partial<XmlClient> = {}): XmlClient => ({ id: idOf(party), name: party.name, document: party.doc, ...extra });
const CLIENTS = [client(BAKERY), client(MARKET), client(CLINIC)];
const sale = (number: number, extra: Partial<SampleNote> = {}): string => nfeXml({ issuer: MARKET, number, on: "2026-11-12", total: 100, ...extra });
const book = (...sources: string[]) => {
  const b = new MemoryXmlBook(OFFICE, CLIENTS);
  b.import(sources, "a", "2026-12-01T10:00:00.000Z");
  return { notes: [...b.notes.values()], series: [...b.series.values()], cards: [...b.months.values()] };
};

describe("por cliente", () => {
  it("põe primeiro quem pede ação, com os números do mês", () => {
    const { cards } = book(sale(1), sale(3, { recipient: CLINIC }), sale(4, { answer: null }));
    const rows = monthRows(CLIENTS, cards.filter((c) => c.month === "2026-11"));
    expect(rows.map((r) => [r.name, r.situation])).toEqual([
      ["Padaria Sol", "sem-notas"],
      ["Mercado São José", "pendente"],
      ["Clínica Vida", "pronto"],
    ]);
    expect(rows[1]).toMatchObject({ out: { n: 2, v: 20000 }, in: { n: 0 }, pending: { numbers: 1, unauthorized: 1 }, exportable: true });
    expect(rows[2]).toMatchObject({ in: { n: 1, v: 10000 } });
    expect(rows[0].exportable).toBe(false);
  });

  it("diz de quem não chegou nenhum XML de nota: evento solto, inutilização e nota em que ele só participa não contam", () => {
    const silent = (...sources: string[]) => Object.fromEntries(monthRows(CLIENTS, book(...sources).cards).map((r) => [r.name, r.silent]));
    expect(silent()).toEqual({ "Padaria Sol": true, "Mercado São José": true, "Clínica Vida": true });
    expect(silent(sale(1, { recipient: CLINIC, answer: null }))).toEqual({ "Padaria Sol": true, "Mercado São José": false, "Clínica Vida": false });
    const event = eventXml({ key: accessKey({ issuer: MARKET, number: 1, on: "2026-11-12" }), author: MARKET, on: "2026-11-13", code: "110110" });
    expect(silent(event)["Mercado São José"]).toBe(true);
    expect(silent(event, sale(2))["Mercado São José"]).toBe(false);
    expect(silent(voidXml({ issuer: MARKET, from: 4, to: 5, on: "2026-11-20" }))["Mercado São José"]).toBe(true);
    const freight = cteXml({ issuer: { doc: "12345678000195", name: "Transportadora" }, number: 1, on: "2026-11-12", total: 90, sender: MARKET, receiver: CLINIC, payer: 3 });
    expect(silent(freight)).toEqual({ "Padaria Sol": true, "Mercado São José": true, "Clínica Vida": false });
  });

  it("mostra o inativo só se ele tem nota no mês", () => {
    const { cards } = book(sale(1, { recipient: CLINIC }));
    const clients = [client(BAKERY, { inactive: true }), client(CLINIC, { inactive: true })];
    expect(monthRows(clients, cards).map((r) => r.name)).toEqual(["Clínica Vida"]);
  });

  it("leva o pedido, a exportação e o sem movimento de cada um", () => {
    const mark = { at: "2026-12-02T10:00:00.000Z", byName: "Ana" };
    const card = (party: { doc: string }, extra: Partial<XmlMonth>): XmlMonth => ({ id: xmlMonthId(idOf(party), "2026-11"), organizationId: "", createdAt: "", updatedAt: "", officeId: OFFICE, clientId: idOf(party), month: "2026-11", totals: {}, missing: 0, ...extra });
    const rows = monthRows(CLIENTS, [card(MARKET, { noMovement: mark }), card(CLINIC, { asked: mark })]);
    expect(rows.map((r) => [r.name, r.situation])).toEqual([
      ["Clínica Vida", "sem-notas"],
      ["Padaria Sol", "sem-notas"],
      ["Mercado São José", "sem-movimento"],
    ]);
    expect(rows[0].asked).toEqual(mark);
    expect(rows[2].noMovement).toEqual(mark);
  });

  it("reúne o que pedir a cada cliente: os números do mês e as notas que não servem, não as em que ele só participa", () => {
    const { series, notes } = book(sale(1), sale(4), sale(9, { on: "2026-12-03" }), sale(5, { answer: null, recipient: CLINIC }));
    const pending = notes.filter((n) => n.pending);
    const missing = missingByClient("2026-11", series, [...pending, { ...pending[0], links: ["outra", `${idOf(BAKERY)}|outra`] }]);
    expect([...missing.keys()].sort()).toEqual([idOf(MARKET), idOf(CLINIC)].sort());
    expect(missing.get(idOf(MARKET))).toMatchObject({ month: "2026-11", series: [{ model: "55", serie: "1", issuer: MARKET.doc, gaps: [{ from: 2, to: 3, month: "2026-11" }] }], notes: [{ number: 5, state: "sem-autorizacao" }] });
    expect(missing.get(idOf(CLINIC))).toMatchObject({ series: [], notes: [{ number: 5 }] });
    expect(missingByClient("2026-12", series, []).get(idOf(MARKET))!.series[0].gaps).toEqual([{ from: 6, to: 8, month: "2026-12", or: "2026-11" }]);
  });
});

describe("números que faltam", () => {
  const { series } = book(sale(1), sale(3), sale(5, { serie: 2 }), sale(8, { serie: 2 }), sale(6, { on: "2026-12-04" }), sale(2, { issuer: CLINIC }), sale(4, { issuer: CLINIC, on: "2026-12-04" }));

  it("vêm por cliente e série, do mês mais recente ao mais antigo", () => {
    const rows = numberRows(series, CLIENTS);
    expect(rows.map((r) => r.client.name)).toEqual(["Clínica Vida", "Mercado São José"]);
    expect(rows[1].series.map((s) => [s.label, s.months.map((m) => [m.month, countGaps(m.gaps)])])).toEqual([
      [
        "NF-e série 1",
        [
          ["2026-12", 2],
          ["2026-11", 1],
        ],
      ],
      ["NF-e série 2", [["2026-11", 2]]],
    ]);
  });

  it("mostram só o mês escolhido, e a mensagem vai do mais antigo ao mais recente", () => {
    const [clinic, market] = numberRows(series, CLIENTS, "2026-12");
    expect(clinic.series[0].months).toEqual([{ month: "2026-12", gaps: [{ from: 3, to: 3, month: "2026-12", or: "2026-11" }] }]);
    expect(market.series.map((s) => s.months.length)).toEqual([1, 0]);
    expect(missingNumbers(numberRows(series, CLIENTS)[1]).map((m) => [m.month, m.series.map((s) => s.serie)])).toEqual([
      ["2026-11", ["1", "2"]],
      ["2026-12", ["1"]],
    ]);
  });

  it("deixam de fora a série de quem não é mais cliente, e ordenam as séries como números", () => {
    const of = (serie: string): XmlSeries => ({ ...series[0], id: `s${serie}`, serie, clientId: idOf(MARKET) });
    expect(numberRows([of("10"), of("2"), { ...of("1"), clientId: "outro" }], CLIENTS)[0].series.map((s) => s.serie)).toEqual(["2", "10"]);
  });
});

describe("sem cliente", () => {
  const party = (n: number, name = `Empresa ${n}`) => ({ doc: `${String(n).padStart(8, "0")}000100`, name });
  const note = (issuer: XmlNote["issuer"], recipient?: XmlNote["recipient"], month = "2026-11", others?: XmlNote["others"]) => ({ issuer, recipient, month, others });

  it("reúne as notas em quem mais aparece, vendendo ou comprando", () => {
    const [shop, ...rest] = Array.from({ length: 8 }, (_, i) => party(i + 1));
    const groups = orphanGroups([note(rest[0], shop), note(rest[1], shop, "2026-10"), note(shop, rest[2]), note(rest[3], rest[4]), note(rest[3], rest[5])]);
    expect(groups).toEqual([
      { document: shop.doc, name: "Empresa 1", notes: 3, issued: 1, months: ["2026-10", "2026-11"], others: [], elsewhere: [] },
      { document: rest[3].doc, name: "Empresa 5", notes: 2, issued: 2, months: ["2026-11"], others: [{ document: rest[4].doc, name: "Empresa 6", notes: 1 }, { document: rest[5].doc, name: "Empresa 7", notes: 1 }], elsewhere: [] },
    ]);
  });

  it("no empate fica com quem emitiu, e oferece os outros da mesma nota", () => {
    expect(orphanGroups([note(party(1), party(2), "2026-11", [party(3)])])).toEqual([
      { ...{ document: party(1).doc, name: "Empresa 1", notes: 1, issued: 1, months: ["2026-11"] }, others: [party(2), party(3)].map(({ doc, name }) => ({ document: doc, name, notes: 1 })), elsewhere: [] },
    ]);
  });

  it("diz em que linhas ficaram as outras notas de cada um: excluir as dele leva todas", () => {
    const [shop, big, small, last] = [1, 2, 3, 4].map((n) => party(n));
    const branch = { doc: small.doc.replace("0001", "0002"), name: "Filial" };
    const groups = orphanGroups([
      // Quatro da loja, três da maior e, da menor, só uma para ela: as outras três aparecem em cima.
      ...[small, party(12), party(13)].map((p) => note(big, p)),
      ...[small, branch, party(10), party(11)].map((p) => note(shop, p)),
      note(small, last),
    ]);
    expect(groups.map((g) => [g.name, g.notes, g.elsewhere])).toEqual([
      ["Empresa 1", 4, []],
      ["Empresa 2", 3, []],
      ["Empresa 3", 1, [{ document: shop.doc, name: "Empresa 1", notes: 2 }, { document: big.doc, name: "Empresa 2", notes: 1 }]],
    ]);
    // A soma de cada linha é o que a exclusão leva: todas as notas em que ele aparece.
    expect(groups.reduce((sum, g) => sum + g.notes, 0)).toBe(8);
  });

  it("junta matriz e filiais no estabelecimento que mais aparece", () => {
    const branch = (n: number) => ({ doc: `12345678000${n}00`, name: n === 2 ? "Filial" : undefined });
    expect(orphanGroups([note(branch(1), party(1)), note(branch(2), party(2)), note(branch(2), party(3)), note(party(4), branch(3))])).toMatchObject([{ document: branch(2).doc, name: "Filial", notes: 4, issued: 3 }]);
  });

  it("não se perde com nota sem documento nenhum nem com muitas empresas", () => {
    expect(orphanGroups([note({ name: "Fulano" }), note({})])).toEqual([]);
    const start = performance.now();
    const groups = orphanGroups(Array.from({ length: 5000 }, (_, i) => note(party(i * 2 + 1), party(i * 2 + 2))));
    expect(groups).toHaveLength(100);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe("filtros", () => {
  const { notes } = book(sale(1), sale(2, { recipient: CLINIC }), sale(3, { answer: null, on: "2026-10-05" }), nfeXml({ issuer: CLINIC, recipient: MARKET, number: 9, on: "2026-11-20", total: 50 }));
  const numbers = (filters: XmlFilters) => notes.filter((n) => passes(n, filters)).map((n) => n.number).sort();

  it("combinam cliente, lado, mês, tipo e situação", () => {
    expect(numbers({})).toEqual([1, 2, 3, 9]);
    expect(numbers({ clientId: idOf(MARKET) })).toEqual([1, 2, 3, 9]);
    expect(numbers({ clientId: idOf(MARKET), side: "entrada" })).toEqual([9]);
    expect(numbers({ clientId: idOf(CLINIC), side: "entrada", month: "2026-11" })).toEqual([2]);
    expect(numbers({ side: "entrada" })).toEqual([2, 9]);
    expect(numbers({ month: "2026-10" })).toEqual([3]);
    expect(numbers({ state: "pendente" })).toEqual([3]);
    expect(numbers({ state: "autorizada", kind: "nfe", month: "2026-11" })).toEqual([1, 2, 9]);
    expect(numbers({ kind: "cte" })).toEqual([]);
    expect(numbers({ clientId: idOf(BAKERY) })).toEqual([]);
  });

  it("viram uma consulta só, que usa o índice", () => {
    expect(filterWhere({})).toEqual([]);
    expect(filterWhere({ clientId: "c1", month: "2026-11", kind: "nfe", state: "pendente" })).toEqual([
      ["links", "array-contains-any", ["c1|saida", "c1|entrada", "c1|outra"]],
      ["month", "==", "2026-11"],
      ["kind", "==", "nfe"],
      ["pending", "==", true],
    ]);
    expect(filterWhere({ clientId: "c1", side: "saida", state: "cancelada" })).toEqual([
      ["links", "array-contains", "c1|saida"],
      ["state", "==", "cancelada"],
    ]);
  });

  it("acham o cliente pelo nome, pela razão social ou pelo documento", () => {
    const clients = [client(MARKET, { legalName: "Comercial Boa Compra Ltda" }), client(CLINIC), client({ doc: "12ABC34501DE35", name: "2 Irmãos" })];
    const found = (q: string) => findClients(clients, q).map((c) => c.name);
    expect(found("")).toHaveLength(3);
    expect(found("merc jose")).toEqual(["Mercado São José"]);
    expect(found("boa compra")).toEqual(["Mercado São José"]);
    expect(found("11.444.777")).toEqual(["Clínica Vida"]);
    expect(found("12.abc.345")).toEqual(["2 Irmãos"]);
    expect(found("2 irm")).toEqual(["2 Irmãos"]);
    expect(found("ercado")).toEqual([]);
  });
});

describe("busca", () => {
  const key = accessKey({ issuer: MARKET, number: 7, on: "2026-11-12" });
  const where = (q: string) => noteQueries(q).map((x) => ("where" in x ? x.where : x.docId));

  it("reconhece chave, CNPJ, CPF, número, valor e nome", () => {
    expect(noteQueries(` ${key} `)).toEqual([{ docId: key, key }]);
    expect(where("11.222.333/0001-81")).toEqual([[["number", "==", 11222333000181]], [["docs", "array-contains", MARKET.doc]]]);
    expect(where("11222333")).toEqual([[["number", "==", 11222333]], [["docs", "array-contains", "11222333"]]]);
    expect(where("12.ABC.345/01DE-35")).toEqual([[["docs", "array-contains", "12ABC34501DE35"]]]);
    expect(where("529.982.247-25")).toContainEqual([["docs", "array-contains", "52998224725"]]);
    expect(where("1.250")).toEqual([[["number", "==", 1250]]]);
    expect(where("R$ 1.234,56")).toEqual([[["total", "==", 123456]]]);
    expect(where("90,00")).toEqual([[["total", "==", 9000]]]);
  });

  it("acha a nota de serviço pelo número com o ano na frente, como a prefeitura escreve", () => {
    expect(where("202600000000123")).toEqual([[["number", "==", 202600000000123]], [["number", "==", 123], ["kind", "==", "nfse"]]]);
    expect(where("2026/00000000123")).toEqual(where("202600000000123"));
    expect(where("202600000123")).toEqual([[["number", "==", 202600000123]], [["docs", "array-contains", "20260000"]]]);
  });

  it("a chave da nota de serviço também procura onde ela fica quando outra ocupou o lugar", () => {
    const service = serviceKey({ issuer: CLINIC, number: 9, on: "2026-11-05" });
    const [{ id }] = keysIn(service);
    expect(id).not.toBe(service);
    expect(noteQueries(service)).toEqual([
      { docId: id, key: service },
      { docId: service, key: service },
    ]);
  });

  it("procura o nome por todas as palavras, e junta nome com número", () => {
    expect(where("São Jo")).toEqual([[["terms", "array-contains", "sao"], ["terms", "array-contains", "jo"]]]);
    expect(noteQueries("mercado 123")).toEqual([
      { where: [["terms", "array-contains", "mercad"], ["terms", "array-contains", "123"]], words: ["mercado", "123"] },
      { where: [["terms", "array-contains", "mercad"], ["number", "==", 123]], words: ["mercado"] },
    ]);
  });

  it("confere no nome o que o índice não guarda", () => {
    const note = { issuer: { name: "Mercadinho São José Ltda." }, recipient: { name: "Padaria do Zé" } };
    expect(["mercadinho", "merc", "jose padar", "ltda ze", ""].map((q) => hasWords(note, q.split(" ").filter(Boolean)))).toEqual([true, true, true, true, true]);
    expect(["mercadao", "mercadinhos", "adaria", "jose bar"].map((q) => hasWords(note, q.split(" ")))).toEqual([false, false, false, false]);
    expect(hasWords({ issuer: {} }, ["x"])).toBe(false);
  });

  it("não procura nada quando não há o que procurar", () => {
    expect(["", " ", "a", "de", "--", "."].map((q) => noteQueries(q))).toEqual([[], [], [], [], [], []]);
  });
});
