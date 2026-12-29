/** Regras das notas do escritório no XMLInter (src/domain/partners/office-xml.ts). Puro, com notas inventadas. */
import { describe, expect, it } from "vitest";
import {
  clientDirectory,
  contentIds,
  linksOf,
  monthSituation,
  notesIn,
  pendingOf,
  pendingTotal,
  relinked,
  sideSum,
  storedBytes,
  withExport,
  withoutImport,
  xmlMonthId,
  xmlNoteId,
  xmlSearchTerms,
  type XmlMonth,
} from "../../src/domain/partners/office-xml";
import {
  accessKey,
  cityServicesXml,
  cteXml,
  eventXml,
  nationalServiceEventXml,
  nationalServiceXml,
  nfeXml,
  serviceKey,
  voidXml,
  type SampleNational,
  type SampleNote,
  type SampleParty,
  type SampleService,
} from "../../scripts/seed/fiscal-samples";
import { MemoryXmlBook } from "../../scripts/seed/xml-book";

const OFFICE = "office_x";
const MARKET = { doc: "11222333000181", name: "Mercado São José" };
const MARKET_BRANCH = { doc: "11222333000262", name: "Mercado São José Filial" };
const CLINIC = { doc: "11444777000161", name: "Clínica Vida" };
const CARRIER = { doc: "19131243000197", name: "Transportes Cariri" };
const SUPPLIER = { doc: "45997418000153", name: "Atacado do Norte" };

const clientOf = (party: SampleParty) => ({ id: `${OFFICE}__${party.doc}`, document: party.doc });
const book = (...clients: SampleParty[]) => new MemoryXmlBook(OFFICE, clients.map(clientOf));
const card = (b: MemoryXmlBook, party: SampleParty, month: string) => b.months.get(xmlMonthId(clientOf(party).id, month));
const at = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`;
const sale = (number: number, extra: Partial<SampleNote> = {}): SampleNote => ({ issuer: MARKET, recipient: CLINIC, number, on: "2026-11-12", total: 100, ...extra });
const noteOf = (b: MemoryXmlBook, sample: SampleNote) => b.notes.get(xmlNoteId(OFFICE, accessKey(sample)));

describe("importar", () => {
  it("guarda a nota uma vez e soma nos dois clientes, cada um do seu lado", () => {
    const b = book(MARKET, CLINIC);
    expect(b.import([nfeXml(sale(1)), nfeXml(sale(2, { total: 50.5 }))], "a", at(1)).tally).toEqual({ read: 2, added: 2, completed: 0, repeated: 0, events: 0, voids: 0, orphans: 0 });
    expect(b.notes.size).toBe(2);
    expect(sideSum(card(b, MARKET, "2026-11"), "saida")).toEqual({ n: 2, v: 15050 });
    expect(sideSum(card(b, CLINIC, "2026-11"), "entrada")).toEqual({ n: 2, v: 15050 });
    expect(noteOf(b, sale(1))).toMatchObject({ state: "autorizada", links: ["saida", "entrada", `${clientOf(MARKET).id}|saida`, `${clientOf(CLINIC).id}|entrada`], issuerClientId: clientOf(MARKET).id, imports: ["a"] });
    expect(noteOf(b, sale(1))!.orphan).toBeUndefined();
  });

  it("a nota conta como nova mesmo que o evento dela tenha chegado antes na mesma importação; noutra, ela completa", () => {
    const cancel = eventXml({ key: accessKey(sale(1)), author: MARKET, on: "2026-11-13" });
    expect(book(MARKET).import([cancel, nfeXml(sale(1))], "a", at(1)).tally).toMatchObject({ read: 2, events: 1, added: 1, completed: 0, orphans: 0 });
    expect(book().import([cancel, nfeXml(sale(1))], "a", at(1)).tally).toMatchObject({ added: 1, orphans: 1 });
    for (const client of [[MARKET], []]) {
      const b = book(...client);
      b.import([cancel], "a", at(1));
      expect(b.import([nfeXml(sale(1))], "b", at(2)).tally).toMatchObject({ added: 0, completed: 1, orphans: 0 });
    }
  });

  it("repetir o mesmo arquivo não muda nada no mês", () => {
    const b = book(MARKET);
    const files = [nfeXml(sale(1)), nfeXml(sale(2))];
    b.import(files, "a", at(1));
    const before = structuredClone(card(b, MARKET, "2026-11"));
    expect(b.import([...files, files[0]], "b", at(2)).tally).toMatchObject({ read: 3, added: 0, repeated: 3 });
    expect(card(b, MARKET, "2026-11")).toEqual(before);
    expect(noteOf(b, sale(1))).toMatchObject({ imports: ["a", "b"], touchedAt: at(1) });
  });

  it("a nota autorizada completa a que veio sem autorização; o contrário, não", () => {
    const b = book(MARKET);
    b.import([nfeXml(sale(1, { answer: null }))], "a", at(1));
    expect(pendingOf(card(b, MARKET, "2026-11"))).toEqual({ numbers: 0, unauthorized: 1, missingXml: 0, divergent: 0 });
    expect(sideSum(card(b, MARKET, "2026-11"), "saida").n).toBe(0);
    expect(b.import([nfeXml(sale(1))], "b", at(2)).tally).toMatchObject({ added: 0, completed: 1 });
    expect(noteOf(b, sale(1))).toMatchObject({ state: "autorizada", createdAt: at(1), touchedAt: at(2) });
    expect(card(b, MARKET, "2026-11")!.totals).toEqual({ "saida.nfe.autorizada": { n: 1, v: 10000 } });
    expect(b.import([nfeXml(sale(1, { answer: null }))], "c", at(3)).tally).toMatchObject({ completed: 0, repeated: 1 });
    expect(noteOf(b, sale(1))!.state).toBe("autorizada");
  });

  it("aponta a versão do XML que não é a autorizada, e troca quando chega a certa", () => {
    const b = book(MARKET);
    b.import([nfeXml(sale(1, { otherDigest: true }))], "a", at(1));
    expect(noteOf(b, sale(1))).toMatchObject({ state: "divergente", pending: true });
    expect(sideSum(card(b, MARKET, "2026-11"), "saida").v).toBe(10000);
    b.import([nfeXml(sale(1))], "b", at(2));
    expect(noteOf(b, sale(1))!.state).toBe("autorizada");
    expect(noteOf(b, sale(1))!.pending).toBeUndefined();
  });

  it("o cancelamento tira da soma, chegue antes ou depois da nota", () => {
    const cancel = eventXml({ key: accessKey(sale(1)), author: MARKET, on: "2026-11-13" });
    const after = book(MARKET);
    after.import([nfeXml(sale(1))], "a", at(1));
    expect(after.import([cancel], "b", at(2)).tally).toMatchObject({ read: 1, events: 1, added: 0 });
    const before = book(MARKET);
    before.import([cancel], "a", at(1));
    expect(noteOf(before, sale(1))).toMatchObject({ state: "cancelada", month: "2026-11", number: 1, issuer: { doc: MARKET.doc } });
    expect(pendingTotal(pendingOf(card(before, MARKET, "2026-11")))).toBe(0);
    before.import([nfeXml(sale(1))], "b", at(2));
    for (const b of [after, before]) {
      expect(noteOf(b, sale(1))).toMatchObject({ state: "cancelada", total: 10000 });
      expect(card(b, MARKET, "2026-11")!.totals).toEqual({ "saida.nfe.cancelada": { n: 1, v: 10000 } });
      expect(contentIds(noteOf(b, sale(1))!)).toEqual([noteOf(b, sale(1))!.id, `${noteOf(b, sale(1))!.id}~110111-1`]);
    }
  });

  it("carta de correção sem a nota deixa o XML pendente; repetida, não conta de novo", () => {
    const b = book(MARKET);
    const letter = eventXml({ key: accessKey(sale(7)), author: MARKET, on: "2026-11-13", code: "110110" });
    b.import([letter], "a", at(1));
    expect(noteOf(b, sale(7))).toMatchObject({ state: "sem-xml", pending: true });
    expect(pendingOf(card(b, MARKET, "2026-11")).missingXml).toBe(1);
    expect(b.import([letter], "b", at(2)).tally).toMatchObject({ events: 0, repeated: 1 });
    expect(noteOf(b, sale(7))!.events).toHaveLength(1);
    b.import([nfeXml(sale(7))], "c", at(3));
    expect(noteOf(b, sale(7))).toMatchObject({ state: "autorizada", events: [{ label: "Carta de correção" }] });
    expect(pendingTotal(pendingOf(card(b, MARKET, "2026-11")))).toBe(0);
  });

  it("junta tudo o que vier no mesmo lote, em qualquer ordem", () => {
    const b = book(MARKET);
    b.import([eventXml({ key: accessKey(sale(1)), author: MARKET, on: "2026-11-13" }), nfeXml(sale(1, { answer: null })), nfeXml(sale(1)), nfeXml(sale(2))], "a", at(1));
    expect(card(b, MARKET, "2026-11")!.totals).toEqual({ "saida.nfe.cancelada": { n: 1, v: 10000 }, "saida.nfe.autorizada": { n: 1, v: 10000 } });
  });

  it("soma o uso do espaço pelo que está guardado", () => {
    const b = book(MARKET);
    b.import([nfeXml(sale(1)), eventXml({ key: accessKey(sale(1)), author: MARKET, on: "2026-11-13" })], "a", at(1));
    expect(storedBytes(noteOf(b, sale(1))!)).toBe([...b.files.values()].reduce((sum, f) => sum + Buffer.from(f.data, "base64").length, 0));
  });
});

describe("notas de serviço", () => {
  const service = (number: number, extra: Partial<SampleService> = {}): SampleService => ({ issuer: CLINIC, recipient: MARKET, number, on: "2026-11-02", month: "2026-10", total: 500, ...extra });
  const id = (number: number) => xmlNoteId(OFFICE, `nfse-${CLINIC.doc}-${number}-2611`);

  it("a mesma nota no formato da prefeitura e no nacional é uma só", () => {
    const b = book(CLINIC);
    b.import([cityServicesXml([service(45), service(46)])], "a", at(1));
    expect(b.import([nationalServiceXml(service(45))], "b", at(2)).tally).toMatchObject({ added: 0, repeated: 1 });
    expect(sideSum(card(b, CLINIC, "2026-10"), "saida")).toEqual({ n: 2, v: 100000 });
  });

  it("a prefeitura manda de novo, agora cancelada", () => {
    const b = book(CLINIC);
    b.import([cityServicesXml([service(45)])], "a", at(1));
    b.import([cityServicesXml([service(45, { cancelledOn: "2026-11-10" })])], "b", at(2));
    expect(b.notes.get(id(45))!.state).toBe("cancelada");
    b.import([cityServicesXml([service(45)])], "c", at(3));
    expect(b.notes.get(id(45))!.state).toBe("cancelada");
  });

  it("o cancelamento nacional acha a nota que veio da prefeitura", () => {
    const b = book(CLINIC);
    b.import([cityServicesXml([service(45)]), nationalServiceEventXml({ key: serviceKey(service(45)), on: "2026-11-04", author: CLINIC })], "a", at(1));
    expect(b.notes.size).toBe(1);
    expect(b.notes.get(id(45))!.state).toBe("cancelada");
  });

  it("evento antes da nota: o mês vira o da competência quando ela chega", () => {
    const b = book(CLINIC);
    b.import([nationalServiceEventXml({ key: serviceKey(service(45)), on: "2026-11-04", author: CLINIC })], "a", at(1));
    expect(notesIn(card(b, CLINIC, "2026-11"))).toBe(1);
    b.import([nationalServiceXml(service(45))], "b", at(2));
    expect(notesIn(card(b, CLINIC, "2026-11"))).toBe(0);
    expect(card(b, CLINIC, "2026-10")!.totals).toEqual({ "saida.nfse.cancelada": { n: 1, v: 50000 } });
    expect([...b.series.values()][0].months).toEqual({ "2026-10": "45" });
  });

  it("a substituta cancela a substituída, que pode chegar depois", () => {
    const b = book(CLINIC);
    b.import([nationalServiceXml({ ...service(46), replaces: serviceKey(service(45)) })], "a", at(1));
    expect(b.notes.get(id(45))).toMatchObject({ state: "cancelada", events: [{ text: "Substituída pela nota 46." }] });
    expect(contentIds(b.notes.get(id(45))!)).toEqual([]);
    b.import([nationalServiceXml(service(45))], "b", at(2));
    expect(b.notes.get(id(45))).toMatchObject({ state: "cancelada", total: 50000 });
    // O evento de verdade, quando vier, ocupa o lugar do deduzido.
    b.import([nationalServiceEventXml({ key: serviceKey(service(45)), on: "2026-11-04", code: "e105102", author: CLINIC })], "c", at(3));
    expect(b.notes.get(id(45))!.events).toHaveLength(1);
    expect(b.notes.get(id(45))!.events[0].xml).toBeDefined();
  });

  it("outra nota com o mesmo prestador, número e mês não se perde", () => {
    const b = book(CLINIC);
    const other = service(45, { total: 80 });
    expect(b.import([cityServicesXml([service(45), other])], "a", at(1)).tally).toMatchObject({ added: 2 });
    expect(b.import([cityServicesXml([other]), cityServicesXml([service(45)])], "b", at(2)).tally).toMatchObject({ added: 0, repeated: 2 });
    expect(sideSum(card(b, CLINIC, "2026-10"), "saida")).toEqual({ n: 2, v: 58000 });
  });

  it("nem quando o valor também é o mesmo e só muda quem tomou o serviço", () => {
    const b = book(CLINIC);
    const other = service(45, { recipient: SUPPLIER });
    expect(b.import([cityServicesXml([service(45), other])], "a", at(1)).tally).toMatchObject({ added: 2 });
    expect(b.import([cityServicesXml([other, service(45)])], "b", at(2)).tally).toMatchObject({ added: 0, repeated: 2 });
  });

  it("com desconto, a nota da prefeitura e a nacional continuam sendo uma só", () => {
    const b = book(CLINIC);
    b.import([cityServicesXml([service(45, { discount: 20 })])], "a", at(1));
    expect(b.import([nationalServiceXml(service(45, { discount: 20 }))], "b", at(2)).tally).toMatchObject({ added: 0, repeated: 1 });
    expect(b.notes.get(id(45))).toMatchObject({ total: 48000, discount: 2000 });
    // Nem quando um dos formatos não diz que houve desconto.
    b.import([cityServicesXml([service(46)])], "c", at(3));
    expect(b.import([nationalServiceXml(service(46, { discount: 20 }))], "d", at(4)).tally).toMatchObject({ added: 0, repeated: 1 });
  });
});

describe("nota substituída", () => {
  const service = (number: number, extra: Partial<SampleService> & { replaces?: number } = {}) => ({ issuer: CLINIC, recipient: MARKET, number, on: "2026-11-02", total: 500, ...extra });
  const id = (number: number, aamm = "2611") => xmlNoteId(OFFICE, `nfse-${CLINIC.doc}-${number}-${aamm}`);
  const states = (b: MemoryXmlBook) => Object.fromEntries([...b.notes.values()].map((n) => [n.number, n.state]).sort());

  it("a prefeitura só diz o número: cancela a que tem ele, em qualquer ordem e mesmo de outro mês", () => {
    const [old, next] = [cityServicesXml([service(45, { on: "2026-09-20" })]), cityServicesXml([service(46, { replaces: 45 })])];
    for (const order of [[old, next], [next, old]]) {
      const together = book(CLINIC);
      together.import(order, "a", at(1));
      const apart = book(CLINIC);
      apart.import([order[0]], "a", at(1));
      apart.import([order[1]], "b", at(2));
      for (const b of [together, apart]) {
        expect(states(b)).toEqual({ 45: "cancelada", 46: "autorizada" });
        expect(b.notes.get(id(45, "2609"))!.events).toMatchObject([{ code: "e105102", at: "2026-11-02", text: "Substituída pela nota 46." }]);
        expect(sideSum(card(b, CLINIC, "2026-09"), "saida").n).toBe(0);
        expect(b.replaced).toEqual([]);
      }
    }
  });

  it("havendo o mesmo número em dois anos, cancela a mais recente antes da que substitui", () => {
    const b = book(CLINIC);
    b.import([cityServicesXml([service(300, { on: "2026-02-10" }), service(300, { on: "2026-12-10" }), service(300, { on: "2027-01-28" })])], "a", at(1));
    b.import([cityServicesXml([service(2, { on: "2027-01-05", replaces: 300 })])], "b", at(2));
    expect([id(300, "2602"), id(300, "2612"), id(300, "2701")].map((n) => b.notes.get(n)!.state)).toEqual(["autorizada", "cancelada", "autorizada"]);
  });

  it("enquanto a substituída não chega, o escritório continua esperando por ela", () => {
    const b = book(CLINIC);
    b.import([cityServicesXml([service(46, { replaces: 45 })])], "a", at(1));
    expect(b.replaced).toEqual([{ issuer: CLINIC.doc, number: 45, by: 46, on: "2026-11-02" }]);
    b.import([cityServicesXml([service(46, { replaces: 45 }), service(47)])], "b", at(2));
    expect(b.replaced).toHaveLength(1);
    // O número 45 de outro prestador não é ela.
    b.import([cityServicesXml([{ ...service(45), issuer: CARRIER }])], "c", at(3));
    expect(b.replaced).toHaveLength(1);
    expect([...b.notes.values()].every((n) => n.state === "autorizada")).toBe(true);
  });

  it("no frete, a antiga continua autorizada na Sefaz, mas quem conta é a nova", () => {
    const freight = (number: number, replaces?: string) => cteXml({ issuer: CARRIER, number, on: "2026-11-03", total: 850, sender: CLINIC, receiver: MARKET, replaces });
    const old = accessKey({ issuer: CARRIER, number: 1, on: "2026-11-03", model: 57 });
    for (const order of [[freight(1), freight(2, old)], [freight(2, old), freight(1)]]) {
      const b = book(MARKET);
      b.import([order[0]], "a", at(1));
      b.import([order[1]], "b", at(2));
      expect(states(b)).toEqual({ 1: "substituida", 2: "autorizada" });
      expect(sideSum(card(b, MARKET, "2026-11"), "entrada")).toEqual({ n: 1, v: 85000 });
      expect(pendingTotal(pendingOf(card(b, MARKET, "2026-11")))).toBe(0);
    }
  });
});

describe("quem recebeu se manifestou", () => {
  const manifest = (code: string, on: string, author = MARKET) => eventXml({ key: accessKey(purchase), author, on, code });
  const purchase = sale(7, { issuer: SUPPLIER, recipient: MARKET });

  it("a compra que o cliente não reconhece deixa de contar; reconhecida depois, volta", () => {
    const b = book(MARKET);
    b.import([nfeXml(purchase), manifest("210210", "2026-11-13")], "a", at(1));
    expect(sideSum(card(b, MARKET, "2026-11"), "entrada").n).toBe(1);
    for (const [code, day, n] of [["210240", "14", 0], ["210200", "15", 1], ["210220", "16", 0]] as const) {
      b.import([manifest(code, `2026-11-${day}`)], code, at(Number(day)));
      expect([code, sideSum(card(b, MARKET, "2026-11"), "entrada").n]).toEqual([code, n]);
    }
    // Continua aparecendo, sem somar.
    expect(linksOf(noteOf(b, purchase)!)).toEqual([{ clientId: clientOf(MARKET).id, side: "outra" }]);
  });

  it("vale a última palavra pela data, não pela ordem em que os arquivos chegaram", () => {
    const b = book(MARKET);
    b.import([nfeXml(purchase), manifest("210200", "2026-11-20"), manifest("210240", "2026-11-14")], "a", at(1));
    expect(sideSum(card(b, MARKET, "2026-11"), "entrada").n).toBe(1);
  });

  it("para quem vendeu, a recusa não tira a nota da soma", () => {
    const b = book(SUPPLIER, MARKET);
    b.import([nfeXml(purchase), manifest("210240", "2026-11-14")], "a", at(1));
    expect(sideSum(card(b, SUPPLIER, "2026-11"), "saida").n).toBe(1);
    expect(sideSum(card(b, MARKET, "2026-11"), "entrada").n).toBe(0);
  });

  it("na nota de serviço, a rejeição do tomador vale até a prefeitura anulá-la", () => {
    const b = book(MARKET);
    const note: SampleNational = { issuer: CLINIC, recipient: MARKET, number: 45, on: "2026-11-02", total: 500 };
    b.import([nationalServiceXml(note), nationalServiceEventXml({ key: serviceKey(note), on: "2026-11-04", code: "e203206", author: MARKET })], "a", at(1));
    expect(sideSum(card(b, MARKET, "2026-11"), "entrada").n).toBe(0);
    b.import([nationalServiceEventXml({ key: serviceKey(note), on: "2026-11-09", code: "e205208", author: CLINIC })], "b", at(2));
    expect(sideSum(card(b, MARKET, "2026-11"), "entrada")).toEqual({ n: 1, v: 50000 });
  });

  it("a manifestação que chega antes da nota já diz a quem falta o XML", () => {
    const b = book(MARKET);
    expect(b.import([manifest("210210", "2026-11-13")], "a", at(1)).tally.orphans).toBe(0);
    expect(noteOf(b, purchase)).toMatchObject({ state: "sem-xml", pending: true, issuer: { doc: SUPPLIER.doc }, recipient: { doc: MARKET.doc }, links: ["entrada", `${clientOf(MARKET).id}|entrada`] });
    expect(pendingOf(card(b, MARKET, "2026-11")).missingXml).toBe(1);
    // Outro evento, de quem emitiu, não apaga o que já se sabe.
    b.import([eventXml({ key: accessKey(purchase), author: SUPPLIER, on: "2026-11-14", code: "110110" })], "b", at(2));
    expect(noteOf(b, purchase)!.recipient).toEqual({ doc: MARKET.doc });
    b.import([nfeXml(purchase)], "c", at(3));
    expect(card(b, MARKET, "2026-11")!.totals).toEqual({ "entrada.nfe.autorizada": { n: 1, v: 10000 } });
  });
});

describe("cliente da nota", () => {
  it("acha pelo CNPJ, pela raiz se houver um só, ou pela matriz", () => {
    const [market, branch] = [clientOf(MARKET), clientOf(MARKET_BRANCH)];
    expect(clientDirectory([market])(MARKET_BRANCH.doc)).toBe(market.id);
    expect(clientDirectory([market, branch])(MARKET_BRANCH.doc)).toBe(branch.id);
    expect(clientDirectory([market, branch])("11222333000343")).toBe(market.id);
    const other = { id: "o", document: "11222333000343" };
    expect(clientDirectory([branch, other])("11222333000424")).toBeUndefined();
    expect(clientDirectory([{ id: "p", document: "52998224725" }])("52998224000100")).toBeUndefined();
    expect(clientDirectory([market])(undefined)).toBeUndefined();
  });

  it("transferência da matriz para a própria filial sem cadastro é só uma saída", () => {
    const b = book(MARKET);
    b.import([nfeXml(sale(1, { recipient: MARKET_BRANCH }))], "a", at(1));
    expect(linksOf(noteOf(b, sale(1))!)).toEqual([{ clientId: clientOf(MARKET).id, side: "saida" }]);
  });

  it("nota de entrada é entrada de quem a emitiu; para o outro lado, só aparece", () => {
    const b = book(MARKET, CLINIC);
    b.import([nfeXml(sale(1, { entry: true }))], "a", at(1));
    expect(sideSum(card(b, MARKET, "2026-11"), "entrada")).toEqual({ n: 1, v: 10000 });
    expect(sideSum(card(b, CLINIC, "2026-11"), "entrada").n).toBe(0);
    expect(notesIn(card(b, CLINIC, "2026-11"))).toBe(0);
    expect(card(b, CLINIC, "2026-11")!.totals).toHaveProperty("outra.nfe.autorizada");
  });

  it("no frete, a entrada é de quem paga", () => {
    const b = book(MARKET, CLINIC);
    b.import([cteXml({ issuer: CARRIER, number: 1, on: "2026-11-03", total: 850, sender: MARKET, receiver: CLINIC, payer: 0 })], "a", at(1));
    expect(sideSum(card(b, MARKET, "2026-11"), "entrada")).toEqual({ n: 1, v: 85000 });
    expect(sideSum(card(b, CLINIC, "2026-11"), "entrada").n).toBe(0);
  });

  it("sem cliente, fica à parte e se liga quando ele é cadastrado", () => {
    const b = book(MARKET);
    expect(b.import([nfeXml(sale(1, { issuer: SUPPLIER })), nfeXml(sale(2))], "a", at(1)).tally.orphans).toBe(1);
    const orphan = noteOf(b, sale(1, { issuer: SUPPLIER }))!;
    expect(orphan).toMatchObject({ orphan: true, links: [], docs: [SUPPLIER.doc, "45997418", CLINIC.doc, "11444777"] });
    b.clients.push(clientOf(CLINIC));
    const find = clientDirectory(b.clients);
    const changes = [...b.notes.values()].flatMap((note) => {
      const after = relinked(note, find, at(5));
      return after ? [{ before: note, after }] : [];
    });
    expect(changes).toHaveLength(2);
    const market = structuredClone(card(b, MARKET, "2026-11"));
    b.apply(changes, at(5));
    expect(noteOf(b, sale(1, { issuer: SUPPLIER }))!.orphan).toBeUndefined();
    expect(sideSum(card(b, CLINIC, "2026-11"), "entrada")).toEqual({ n: 2, v: 20000 });
    // O outro cliente da nota não mudou.
    expect(card(b, MARKET, "2026-11")).toEqual(market);
    expect(relinked(noteOf(b, sale(2))!, find, at(6))).toBeNull();
  });

  it("importar de novo também liga a nota ao cliente que entrou depois dela", () => {
    const b = book(MARKET);
    b.import([nfeXml(sale(1, { issuer: SUPPLIER }))], "a", at(1));
    b.clients.push(clientOf(CLINIC));
    expect(b.import([nfeXml(sale(1, { issuer: SUPPLIER }))], "b", at(2)).tally).toMatchObject({ repeated: 1, orphans: 0 });
    expect(noteOf(b, sale(1, { issuer: SUPPLIER }))).toMatchObject({ orphan: undefined, touchedAt: at(2), imports: ["a", "b"] });
    expect(sideSum(card(b, CLINIC, "2026-11"), "entrada").n).toBe(1);
  });

  it("nota emitida por quem tomou o serviço é compra dele, mesmo que o cancelamento chegue antes", () => {
    const own: SampleNational = { issuer: CLINIC, recipient: CLINIC, provider: SUPPLIER, number: 3, on: "2026-11-02", total: 500 };
    const cancel = nationalServiceEventXml({ key: serviceKey(own), on: "2026-11-04", author: CLINIC });
    const b = book(CLINIC);
    b.import([cancel], "a", at(1));
    b.import([nationalServiceXml(own)], "b", at(2));
    expect(card(b, CLINIC, "2026-11")!.totals).toEqual({ "entrada.nfse.cancelada": { n: 1, v: 50000 } });
    expect([...b.notes.values()][0].issuerClientId).toBeUndefined();
  });

  it("a filial que ganha cadastro leva as notas e a numeração dela", () => {
    const b = book(MARKET);
    b.import([1, 2, 5].map((n) => nfeXml(sale(n, { issuer: MARKET_BRANCH }))), "a", at(1));
    expect(card(b, MARKET, "2026-11")!.missing).toBe(2);
    b.clients.push(clientOf(MARKET_BRANCH));
    const find = clientDirectory(b.clients);
    b.apply([...b.notes.values()].map((note) => ({ before: note, after: relinked(note, find, at(2))! })), at(2));
    expect(card(b, MARKET, "2026-11")).toMatchObject({ totals: {}, missing: 0 });
    expect(card(b, MARKET_BRANCH, "2026-11")).toMatchObject({ missing: 2 });
    expect(sideSum(card(b, MARKET_BRANCH, "2026-11"), "saida").n).toBe(3);
  });
});

describe("numeração", () => {
  it("conta o que falta no cartão e baixa quando chega, é cancelado ou inutilizado", () => {
    const b = book(MARKET);
    b.import([1, 2, 6].map((n) => nfeXml(sale(n))), "a", at(1));
    expect(card(b, MARKET, "2026-11")!.missing).toBe(3);
    b.import([nfeXml(sale(3)), eventXml({ key: accessKey(sale(4)), author: MARKET, on: "2026-11-13" }), voidXml({ issuer: MARKET, from: 5, to: 5, on: "2026-11-20" })], "b", at(2));
    expect(card(b, MARKET, "2026-11")!.missing).toBe(0);
    expect([...b.series.values()]).toMatchObject([{ months: { "2026-11": "1-4,6" }, voided: "5", gaps: {}, gapMonths: [], clientId: clientOf(MARKET).id }]);
  });

  it("não controla numeração de quem não é cliente nem de nota avulsa", () => {
    const b = book(CLINIC);
    b.import([nfeXml(sale(1)), nfeXml(sale(9))], "a", at(1));
    expect(b.series.size).toBe(0);
    const own = book(MARKET);
    own.import([nfeXml(sale(1, { serie: 890 })), nfeXml(sale(9, { serie: 890 }))], "a", at(1));
    expect(own.series.size).toBe(0);
  });

  const national = (number: number, on: string, extra: Partial<SampleNational> = {}) => nationalServiceXml({ issuer: CLINIC, recipient: MARKET, number, on, total: 500, ...extra });

  it("no Sistema Nacional, a numeração não recomeça com o ano; na prefeitura, sim", () => {
    const b = book(CLINIC);
    b.import([national(120, "2026-12-20"), national(123, "2027-01-08"), cityServicesXml([{ issuer: CLINIC, number: 900, on: "2026-12-10", total: 1 }, { issuer: CLINIC, number: 1, on: "2027-01-05", total: 1 }, { issuer: CLINIC, number: 3, on: "2027-01-06", total: 1 }])], "a", at(1));
    expect([...b.series.values()].map((s) => [s.serie, s.gaps]).sort()).toEqual([
      ["2026", {}],
      ["2027", { "2027-01": 1 }],
      ["nacional", { "2027-01": 2 }],
    ]);
  });

  it("a nota nacional gerada pela prefeitura segue a numeração dela", () => {
    const b = book(CLINIC);
    b.import([national(120, "2026-12-20", { system: "prefeitura" }), national(1, "2027-01-08", { system: "prefeitura" })], "a", at(1));
    expect([...b.series.values()].map((s) => s.serie).sort()).toEqual(["2026", "2027"]);
  });

  it("a nota que o tomador emitiu não entra na numeração de quem prestou", () => {
    const b = book(CLINIC, SUPPLIER);
    b.import([national(1, "2026-11-02", { provider: SUPPLIER }), national(5, "2026-11-03", { provider: SUPPLIER })], "a", at(1));
    expect(sideSum(card(b, SUPPLIER, "2026-11"), "saida").n).toBe(2);
    expect(b.series.size).toBe(0);
  });
});

describe("desfazer e excluir", () => {
  it("tira só o que não veio em outra importação", () => {
    const b = book(MARKET);
    b.import([nfeXml(sale(1)), nfeXml(sale(2))], "a", at(1));
    b.import([nfeXml(sale(2)), nfeXml(sale(3))], "b", at(2));
    const undo = (id: string) => [...b.notes.values()].filter((n) => n.imports.includes(id)).map((note) => ({ before: note, after: withoutImport(note, id) }));
    b.apply(undo("b"), at(3));
    expect([...b.notes.values()].map((n) => n.number)).toEqual([1, 2]);
    expect(card(b, MARKET, "2026-11")!.totals).toEqual({ "saida.nfe.autorizada": { n: 2, v: 20000 } });
    b.apply(undo("a"), at(4));
    expect(b.notes.size).toBe(0);
    expect(card(b, MARKET, "2026-11")).toMatchObject({ totals: {}, missing: 0 });
  });

  it("a nota que fica por ter vindo em outra importação continua na numeração", () => {
    const b = book(MARKET);
    b.import([1, 2, 3].map((n) => nfeXml(sale(n))), "a", at(1));
    b.import([2, 9].map((n) => nfeXml(sale(n))), "b", at(2));
    expect(card(b, MARKET, "2026-11")!.missing).toBe(5);
    b.apply([...b.notes.values()].filter((n) => n.imports.includes("b")).map((note) => ({ before: note, after: withoutImport(note, "b") })), at(3));
    expect(card(b, MARKET, "2026-11")!.missing).toBe(0);
  });

  it("a nota que veio em mais importações do que se guarda não sai ao desfazer as primeiras", () => {
    const b = book(MARKET);
    const codes = ["a", "b", "c", "d", "e", "f", "g"];
    codes.forEach((code, i) => b.import([nfeXml(sale(1))], code, at(i + 1)));
    for (const code of codes) b.apply([...b.notes.values()].filter((n) => n.imports.includes(code)).map((note) => ({ before: note, after: withoutImport(note, code) })), at(20));
    expect(b.notes.size).toBe(1);
  });

  it("excluir uma nota do meio volta a cobrar o número", () => {
    const b = book(MARKET);
    b.import([1, 2, 3].map((n) => nfeXml(sale(n))), "a", at(1));
    b.apply([{ before: noteOf(b, sale(2)) }], at(2));
    expect(card(b, MARKET, "2026-11")!.missing).toBe(1);
  });

  it("não cobra o número excluído que outra nota ainda tem", () => {
    const b = book(MARKET);
    // O emissor gerou o número 2 duas vezes: uma sem autorização, com outra chave.
    const twin = sale(2, { uf: "26", answer: null });
    b.import([nfeXml(sale(1)), nfeXml(sale(2)), nfeXml(twin), nfeXml(sale(3))], "a", at(1));
    b.apply([{ before: noteOf(b, twin) }], at(2));
    expect(card(b, MARKET, "2026-11")!.missing).toBe(0);
  });
});

describe("mês do cliente", () => {
  const base = { id: "m", organizationId: "", createdAt: "", updatedAt: "", officeId: OFFICE, clientId: "c", month: "2026-11", totals: {}, missing: 0 } satisfies XmlMonth;
  const some = { "saida.nfe.autorizada": { n: 1, v: 100 } };

  it("tem uma situação só", () => {
    expect(monthSituation(undefined)).toBe("sem-notas");
    expect(monthSituation({ ...base, noMovement: { at: "", byName: "Ana" } })).toBe("sem-movimento");
    expect(monthSituation({ ...base, totals: some })).toBe("pronto");
    expect(monthSituation({ ...base, totals: some, missing: 1 })).toBe("pendente");
    expect(monthSituation({ ...base, missing: 1 })).toBe("pendente");
    expect(monthSituation({ ...base, totals: some, exportedAt: at(5) })).toBe("exportado");
    expect(monthSituation({ ...base, totals: some, exportedAt: at(5), changed: true })).toBe("mudou");
    expect(monthSituation({ ...base, totals: { "outra.cte.autorizada": { n: 2, v: 1 } } })).toBe("sem-notas");
  });

  it("sem movimento some quando chega uma nota", () => {
    const b = book(MARKET);
    const id = xmlMonthId(clientOf(MARKET).id, "2026-11");
    b.months.set(id, { ...base, id, clientId: clientOf(MARKET).id, noMovement: { at: at(0), byName: "Ana" } });
    b.import([nfeXml(sale(1))], "a", at(1));
    expect(b.months.get(id)!.noMovement).toBeUndefined();
  });

  it("exportado e depois esvaziado, recomeça; se sobra nota, continua mudado", () => {
    const b = book(MARKET);
    b.import([nfeXml(sale(1)), nfeXml(sale(2))], "a", at(1));
    const id = xmlMonthId(clientOf(MARKET).id, "2026-11");
    b.months.set(id, { ...b.months.get(id)!, exportedAt: at(2), exportedByName: "Ana" });
    b.apply([{ before: noteOf(b, sale(2)) }], at(3));
    expect(b.months.get(id)).toMatchObject({ exportedAt: at(2), changed: true });
    b.apply([{ before: noteOf(b, sale(1)) }], at(4));
    expect(b.months.get(id)).toMatchObject({ totals: {}, exportedAt: undefined, exportedByName: undefined, changed: undefined });
    expect(monthSituation(b.months.get(id))).toBe("sem-notas");
  });

  it("se as notas saíram enquanto a exportação descia, o mês não fica como exportado", () => {
    expect(withExport({ ...base, touchedAt: at(9) }, at(5), "Ana")).not.toHaveProperty("exportedAt");
    expect(withExport({ ...base, totals: some, touchedAt: at(3) }, at(5), "Ana")).toMatchObject({ exportedAt: at(5), exportedByName: "Ana", changed: undefined });
    expect(withExport({ ...base, totals: some, touchedAt: at(9) }, at(5), "Ana")).toMatchObject({ exportedAt: at(5), changed: true });
  });
});

describe("busca", () => {
  it("corta as palavras nos tamanhos guardados", () => {
    const b = book(MARKET);
    b.import([nfeXml(sale(1))], "a", at(1));
    const { terms } = noteOf(b, sale(1))!;
    for (const q of ["mercado", "merc", "me", "SÃO josé", "clínica v", "vida"]) expect(xmlSearchTerms(q).every((t) => terms.includes(t))).toBe(true);
    expect(xmlSearchTerms("mercadinho").every((t) => terms.includes(t))).toBe(false);
    expect(xmlSearchTerms("a de ltda")).toEqual([]);
  });
});

describe("a diferença dá o mesmo que refazer do zero", () => {
  it("em centenas de mudanças sorteadas", () => {
    let seed = 20261229;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const everyone = [MARKET, MARKET_BRANCH, CLINIC, SUPPLIER, CARRIER];
    const everyDay = ["2026-09-10", "2026-10-15", "2026-11-12", "2026-11-28"];
    for (let round = 0; round < 40; round++) {
      // Nas rodadas ímpares, poucas notas possíveis: a mesma vem em várias importações.
      const [parties, days, last] = round % 2 ? [everyone.slice(0, 2), everyDay.slice(2), 9] : [everyone, everyDay, 12];
      const b = book(MARKET, CLINIC);
      const check = () => {
        const fresh = new MemoryXmlBook(OFFICE, b.clients);
        fresh.apply([...b.notes.values()].map((note) => ({ after: note })), at(0));
        const cards = (x: MemoryXmlBook) => [...x.months.values()].filter((m) => Object.keys(m.totals).length || m.missing).map((m) => [m.id, m.totals, m.missing]).sort((p, q) => String(p[0]).localeCompare(String(q[0])));
        const series = (x: MemoryXmlBook) => [...x.series.values()].filter((s) => Object.keys(s.months).length || s.voided).map((s) => [s.id, s.clientId, Object.entries(s.months).sort(), s.voided, Object.entries(s.gaps).sort(), s.gapMonths]).sort((p, q) => String(p[0]).localeCompare(String(q[0])));
        expect(cards(b)).toEqual(cards(fresh));
        expect(series(b)).toEqual(series(fresh));
      };
      for (let step = 0; step < 12; step++) {
        const now = at(step + 1);
        const pick = () => parties[random(parties.length)];
        const action = random(10);
        if (action < 7) {
          const files = Array.from({ length: 1 + random(6) }, () => {
            const issuer = pick();
            const on = days[random(days.length)];
            const number = 1 + random(last);
            const what = random(11);
            if (what === 0) return eventXml({ key: accessKey({ issuer, number, on }), author: issuer, on, code: random(2) ? "110111" : "110110" });
            if (what === 1) return cityServicesXml([{ issuer, recipient: pick(), number, on, month: random(2) ? "2026-09" : undefined, total: 10 * number, cancelledOn: random(3) ? undefined : on }]);
            if (what === 2) return nationalServiceEventXml({ key: serviceKey({ issuer, number, on }), on, author: issuer });
            if (what === 3) return nationalServiceXml({ issuer, recipient: pick(), number, on, total: 10 * number, replaces: random(3) ? undefined : serviceKey({ issuer, number: number + 1, on }) });
            if (what === 4) return cteXml({ issuer, number, on, total: 5 * number, sender: pick(), receiver: pick(), payer: random(2) ? 0 : 3, replaces: random(3) ? undefined : accessKey({ issuer, number: number + 1, on, model: 57 }) });
            if (what === 5) return eventXml({ key: accessKey({ issuer, number, on }), author: pick(), on: days[random(days.length)], code: ["210200", "210210", "210220", "210240"][random(4)] });
            if (what === 6) return cityServicesXml([{ issuer, recipient: pick(), number, on, total: 10 * number, replaces: random(2) ? undefined : number + 1 }]);
            if (what === 7) return nationalServiceXml({ issuer, recipient: issuer, provider: pick(), number, on, total: 10 * number });
            return nfeXml({ issuer, recipient: pick(), number, on, total: number, answer: [null, "100", "100", "302"][random(4)], entry: !random(6), otherDigest: !random(6) });
          });
          b.import(files, `i${step}`, now);
        } else if (action === 7) {
          const party = pick();
          if (!b.clients.some((c) => c.document === party.doc)) b.clients.push(clientOf(party));
          const find = clientDirectory(b.clients);
          b.apply([...b.notes.values()].flatMap((note) => { const after = relinked(note, find, now); return after ? [{ before: note, after }] : []; }), now);
        } else if (action === 8) {
          const importId = `i${random(step + 1)}`;
          b.apply([...b.notes.values()].filter((n) => n.imports.includes(importId)).map((note) => ({ before: note, after: withoutImport(note, importId) })), now);
        } else {
          b.apply([...b.notes.values()].filter(() => !random(4)).map((note) => ({ before: note })), now);
        }
        check();
      }
    }
  });
});
