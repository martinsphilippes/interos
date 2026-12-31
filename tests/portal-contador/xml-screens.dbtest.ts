/**
 * XMLInter no banco (seção 8.8), pelas portas de entrada: as telas e as suas leituras, as ações e as rotas. O que cada
 * visão diz bate com as outras; quem só consulta não muda nada; o que é de outro escritório não existe.
 */
import { deflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
let address = new URLSearchParams();
const background: Promise<unknown>[] = [];
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined), set: () => undefined })) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  unstable_rethrow: () => undefined,
  useRouter: () => ({ refresh: () => undefined, replace: () => undefined, push: () => undefined }),
  usePathname: () => "/portal-contador/xml",
  useSearchParams: () => address,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void background.push(run()) }));

import HomeScreen from "@/app/(contador)/portal-contador/page";
import XmlScreen from "@/app/(contador)/portal-contador/xml/page";
import { POST, PUT } from "@/app/api/portal-contador/xml/route";
import { GET as NOTE } from "@/app/api/portal-contador/xml/[nota]/route";
import { GET as EXPORT } from "@/app/api/portal-contador/xml/exportar/[id]/route";
import { GET as SHEET } from "@/app/api/portal-contador/xml/planilha/route";
import { COLLECTIONS, type ActionResult } from "@/domain/types";
import { xmlNoteId, type XmlBox, type XmlNote } from "@/domain/partners/office-xml";
import type { OfficeClient } from "@/domain/partners/office-clients";
import type { PartnerOffice, PartnerRole } from "@/domain/partners/types";
import { packXmls, type XmlImport } from "@/domain/partners/xml-import";
import { MAX_HOLES } from "@/domain/partners/xml-series";
import { readZip } from "@/lib/zip-read";
import { create, getById, list, remove, update } from "@/server/db";
import { docdb } from "@/server/docdb";
import { importOfficeClientsAction, saveOfficeClientAction } from "@/server/accountant-portal/office-client-actions";
import { getXmlHome, getXmlMonth, getXmlMoves, getXmlNotes, getXmlNumbers, getXmlOrphans, getXmlSummary, xmlListQuery, type XmlExportRow, type XmlImportRow } from "@/server/accountant-portal/xml";
import * as actions from "@/server/accountant-portal/xml-actions";
import { PARTNER_SESSION_COOKIE, encodePartnerSession } from "@/server/auth/partner-session-token";
import { accessKey, eventXml, nationalServiceXml, nfeXml, serviceKey, type SampleNote } from "../../scripts/seed/fiscal-samples";
import { CNPJ, CNPJ2, NOW, fakeOutside, removeWorlds, restoreOutside, world, type World } from "./client-app-world";

beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
beforeEach(() => {
  jar.clear();
  address = new URLSearchParams();
  vi.setSystemTime(NOW);
  fakeOutside();
});
afterEach(async () => {
  await Promise.all(background.splice(0));
  restoreOutside();
});
afterAll(async () => {
  vi.useRealTimers();
  await removeWorlds();
});

const BAKERY = { doc: CNPJ, name: "Padaria Central Ltda" };
const GARAGE = { doc: CNPJ2, name: "Oficina Boa Vista" };
const CARRIER = { doc: "19131243000197", name: "Transportes Cariri" };
const MILL = { doc: "45997418000153", name: "Moinho Dourado" };
const sale = (number: number, extra: Partial<SampleNote> = {}): SampleNote => ({ issuer: BAKERY, recipient: MILL, number, on: "2026-11-12", total: 100 + number, ...extra });

type Who = "ana" | "bruno" | "carla";
const ROLES: Record<Who, PartnerRole> = { ana: "responsavel", bruno: "operador", carla: "consulta" };
const SUBMODULES = ["meus-clientes", "xml"];
const signIn = (w: World, who: Who) => jar.set(PARTNER_SESSION_COOKIE, encodePartnerSession(w[who].id, w.id, "auth", Date.now(), false));
const scope = (w: World, who: Who = "ana") => ({ officeId: w.id, partnerUserId: w[who].id, role: ROLES[who], submodules: new Set(["escritorio", ...SUBMODULES]) }) as never;
const office = async () => {
  const w = await world({ app: false, submodules: SUBMODULES });
  signIn(w, "ana");
  return w;
};
async function ok<T>(result: Promise<ActionResult<T>>): Promise<T> {
  const r = await result;
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
const refused = async (result: Promise<ActionResult<unknown>>): Promise<string> => {
  const r = await result;
  return r.ok ? "aceitou" : r.error;
};

const API = "https://sistema.example/api/portal-contador/xml";
let codes = 0;
const send = (w: World, sources: readonly string[], { code = `teste-${++codes}-abc`, batch = 0 as number | string, officeId = w.id } = {}) =>
  POST(new Request(`${API}?escritorio=${officeId}&importacao=${code}&lote=${batch}`, { method: "POST", body: packXmls(sources.map((xml, i) => ({ name: `nota-${i + 1}.xml`, data: deflateRawSync(xml) }))) }));
const NOTHING_LEFT = { skipped: 0, refused: 0, problems: [] as { file: string; reason: string }[] };
const close = (w: World, code: string, left: unknown = NOTHING_LEFT, officeId = w.id) => PUT(new Request(`${API}?escritorio=${officeId}&importacao=${code}`, { method: "PUT", body: typeof left === "string" ? left : JSON.stringify(left) }));
const finish = (w: World, code: string, left?: unknown) => ok<XmlImportRow>(close(w, code, left).then((r) => r.json()));
async function importAll(w: World, sources: readonly string[]): Promise<XmlImportRow> {
  const code = `teste-${++codes}-abc`;
  const response = await send(w, sources, { code });
  expect(await response.json()).toEqual({ ok: true, data: null });
  return finish(w, code);
}
const noteId = (w: World, note: SampleNote) => xmlNoteId(w.id, accessKey(note));
const home = (w: World) => getXmlHome(scope(w), {});
const month = async (w: World, query: Partial<Parameters<typeof getXmlMonth>[2]> = {}) => getXmlMonth(scope(w), await home(w), { officeName: "Alfa", month: "2026-11", q: "", ...query });
const numbers = async (w: World, query: Partial<Parameters<typeof getXmlNumbers>[2]> = {}) => getXmlNumbers(scope(w), await home(w), { officeName: "Alfa", ...query });
const notes = async (w: World, params: Record<string, string> = {}) => {
  const h = await home(w);
  return getXmlNotes(scope(w), h, xmlListQuery((name) => params[name], h));
};
const messageOf = (href: string | undefined) => new URL(href!).searchParams.get("text")!;
const download = async (id: string, query = "", accept = "text/html") => NOTE(new Request(`${API}/${id}${query}`, { headers: { accept } }), { params: Promise.resolve({ nota: id }) });
const exported = (id: string) => EXPORT(new Request(`${API}/exportar/${id}`), { params: Promise.resolve({ id }) });

/**
 * Novembro: a Padaria vendeu 1, 2, 5 e 6 (a 2, para a Oficina, foi cancelada, e a 6 veio sem autorização); a Oficina prestou
 * um serviço à Padaria. Dezembro: a Padaria vendeu a 7. Duas notas são de quem ninguém conhece.
 */
async function busy(): Promise<World & { move: XmlImportRow }> {
  const w = await office();
  const move = await importAll(w, [
    nfeXml(sale(1)),
    nfeXml(sale(2, { recipient: GARAGE })),
    eventXml({ key: accessKey(sale(2, { recipient: GARAGE })), author: BAKERY, on: "2026-11-13" }),
    nfeXml(sale(5)),
    nfeXml(sale(6, { answer: null })),
    nationalServiceXml({ issuer: GARAGE, recipient: BAKERY, number: 40, on: "2026-11-20", total: 350 }),
    nfeXml(sale(7, { on: "2026-12-03" })),
    nfeXml(sale(1, { issuer: CARRIER })),
    nfeXml(sale(2, { issuer: CARRIER, on: "2026-10-08" })),
  ]);
  return { ...w, move };
}

describe("as telas", () => {
  type Query = Record<string, string>;
  const VIEWS = ["clientes", "numeros", "notas", "sem-cliente", "chaves", "historico"];
  const screen = async (query: Query = {}, Screen: (props: { searchParams: Promise<Query> }) => Promise<React.ReactNode> = XmlScreen) => {
    address = new URLSearchParams(query);
    return renderToStaticMarkup(await Screen({ searchParams: Promise.resolve(query) }))
      .replace(/\u00a0|&nbsp;/g, " ")
      .replaceAll("&amp;", "&");
  };
  /** Só o que se lê, sem as marcas. */
  const textOf = (html: string) => html.replace(/<(script|style|svg)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, "|").replace(/[|\s]*\|[|\s]*/g, "|");
  const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  /** O que a pessoa pode fazer: o nome de cada botão, menos o filtro de cliente. */
  const buttons = (html: string) => [...html.matchAll(/<button[^>]*?(?:aria-label="([^"]*)")?[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[0].match(/^<button[^>]*aria-label="([^"]*)"/)?.[1] ?? textOf(m[2]).replaceAll("|", " ").trim()).filter((name) => name && !name.startsWith("Cliente:"));

  it("cada função vê os botões do que pode fazer, e só eles", async () => {
    const w = await busy();
    await ok(actions.startXmlExportAction({ officeId: w.id, clientIds: null, months: ["2026-11"], layout: "pastas", onlyNew: false }));
    const seen: Record<string, Record<string, string>> = {};
    for (const who of ["ana", "bruno", "carla"] as const) {
      signIn(w, who);
      seen[who] = {};
      for (const visao of VIEWS) seen[who][visao] = await screen({ visao });
    }
    const { ana, bruno, carla } = seen;
    expect(buttons(ana.clientes)).toEqual(["Importar uma pasta", "Importar XML", "Exportar todos", "Marcar Clínica Vida", "Clínica Vida não teve movimento", "Marcar Padaria Central", "Marcar Oficina Boa Vista"]);
    expect(textOf(ana.clientes)).toContain("|Marcar os 3 desta página|");
    expect(buttons(ana.numeros)).toEqual(["Importar uma pasta", "Importar XML", "Dispensar 3 a 4"]);
    expect(buttons(ana.historico)).toEqual(["Importar uma pasta", "Importar XML", "Desfazer"]);
    expect(buttons(ana["sem-cliente"])).toContain("Excluir as notas de Transportes Cariri");
    // Operador: tudo, menos excluir e desfazer.
    for (const view of ["clientes", "numeros", "chaves"]) expect(buttons(bruno[view]), view).toEqual(buttons(ana[view]));
    expect(buttons(bruno["sem-cliente"])).toContain("Cadastrar Transportes Cariri");
    for (const view of VIEWS) expect(buttons(bruno[view]).join(), view).not.toMatch(/Excluir|Desfazer/);
    expect(bruno.notas).toContain("/api/portal-contador/xml/planilha");
    // Consulta: abre as notas e confere chaves.
    const reading = Object.fromEntries(VIEWS.map((view) => [view, buttons(carla[view]).filter((b) => !b.startsWith("NF"))]));
    expect(reading).toEqual({ clientes: [], numeros: [], notas: [], "sem-cliente": [], chaves: ["Conferir"], historico: [] });
    for (const view of VIEWS) expect(hrefs(carla[view]).join(), view).not.toMatch(/wa\.me|\/xml\/planilha|\/xml\/exportar/);
    expect(textOf(carla["sem-cliente"])).toContain("Peça ao responsável");
    expect(textOf(carla.numeros)).not.toContain("toque no número");
  });

  it("os números das abas, da lista e da Visão geral são os mesmos, e os links levam a eles", async () => {
    await busy();
    const html = await screen();
    expect(html).toContain('aria-current="page"');
    expect(textOf(html)).toContain("|Números que faltam|2|Notas|Sem cliente|2|Conferir chaves|");
    expect(textOf(html)).toContain("|2 de 3|clientes com notas ou sem movimento|67%|");
    expect(textOf(html)).toContain("|1|Sem notas|0|Mudou depois de exportar|1|Com pendência|1|Pronto para exportar|0|Exportado|0|Sem movimento|");
    // Mês e filtros seguem nos links; o mês que fechou não precisa ir na URL.
    const filtered = hrefs(await screen({ mes: "2026-12", situacao: "pronto", q: "pad" }));
    expect(filtered).toContain("/portal-contador/xml?situacao=pronto&q=pad");
    expect(filtered).toContain("/portal-contador/xml?mes=2027-01&situacao=pronto&q=pad");
    expect(filtered).toContain("/portal-contador/xml?mes=2026-12&q=pad");

    const home = await screen({}, HomeScreen);
    expect(textOf(home)).toContain("|Notas em XML|Dos clientes do escritório, em novembro de 2026.|Sem notas|1|Com pendência|1|Pronto para exportar|1|Mudou depois de exportar|0|");
    expect(hrefs(home)).toEqual(expect.arrayContaining(["/portal-contador/xml", "/portal-contador/xml?situacao=pendente"]));
    const pending = textOf(await screen({ situacao: "pendente" }));
    expect(pending).toContain("Padaria Central");
    expect(pending).not.toContain("Oficina Boa Vista");
    expect(pending).toContain("Exportar 1 cliente");
  });

  it("a lista de notas diz o total, o valor e a situação, e guarda os filtros na planilha", async () => {
    const w = await busy();
    const html = await screen({ visao: "notas", cliente: w.padaria, lado: "saida" });
    const text = textOf(html);
    expect(text).toContain("|4 notas|, somando R$ 206,00 sem as canceladas e as substituídas|");
    expect(text).toMatch(/NF-e 6\|12\/11\/2026 · série 1\|R\$ 106,00\|Padaria Central Ltda\|Moinho Dourado\|Saída\|Sem autorização/);
    expect(text).toMatch(/NF-e 2\|[^|]+\|R\$ 102,00\|Padaria Central Ltda\|Oficina Boa Vista\|Saída\|Cancelada/);
    expect(hrefs(html)).toContain(`/api/portal-contador/xml/planilha?cliente=${w.padaria}&lado=saida&mes=2026-11`);
    expect(textOf(await screen({ visao: "notas", q: "cariri" }))).toContain("|2 notas|");
    const none = await screen({ visao: "notas", tipo: "cte" });
    expect(textOf(none)).toContain("Nenhuma nota com esses filtros");
    expect(hrefs(none)).toContain("/portal-contador/xml?visao=notas&mes=todos&tipo=cte");
  });

  it("o começo: sem clientes, sem notas e com o espaço no fim", async () => {
    const w = await office();
    const empty = textOf(await screen());
    expect(empty).toContain("Solte aqui os XML");
    expect(empty).toContain("|3|Sem notas|");
    for (const [visao, message] of [["numeros", "Ainda sem notas para conferir"], ["notas", "Nenhuma nota guardada"], ["sem-cliente", "Toda nota tem cliente"], ["historico", "Nada por aqui ainda"]]) expect(textOf(await screen({ visao })), visao).toContain(message);
    signIn(w, "carla");
    expect(textOf(await screen())).not.toContain("Solte aqui");
    expect(textOf(await screen({ visao: "notas" }))).toContain("Quando a equipe importar");

    signIn(w, "ana");
    await importAll(w, [1, 2, 3, 4].map((n) => nfeXml(sale(n))));
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { xmlNotes: 5 });
    expect(textOf(await screen())).toContain("O espaço para guardar notas está acabando: 4 de 5 notas.");
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { xmlNotes: 4 });
    expect(textOf(await screen({ visao: "chaves" }))).toContain("O espaço para guardar notas acabou: 4 de 4 notas.");
    // Poucas notas muito grandes acabam com o espaço antes da quantidade.
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { xmlNotes: 1000 });
    expect(textOf(await screen())).not.toContain("O espaço para guardar notas");
    await update<XmlBox>(COLLECTIONS.partnerXmlBoxes, w.id, { bytes: 5 * 1024 * 1024 });
    expect(textOf(await screen())).toContain("O espaço para guardar notas está acabando: 5 MB de 5,9 MB.");
    expect(textOf(await screen({ visao: "historico" }))).toContain("4 de 1.000 notas guardadas (5 MB de 5,9 MB).");

    for (const id of [w.padaria, w.oficina, w.clinica]) await remove(COLLECTIONS.partnerOfficeClients, id);
    expect(textOf(await screen())).toContain("Comece pelos clientes");
  });

  it("o que mudou depois de exportado aparece no topo, com o caminho", async () => {
    const w = await busy();
    const { id } = await ok(actions.startXmlExportAction({ officeId: w.id, clientIds: null, months: ["2026-11"], layout: "pastas", onlyNew: false }));
    await (await exported(id)).arrayBuffer();
    await importAll(w, [nfeXml(sale(3))]);
    const html = await screen({ mes: "2026-12" });
    expect(textOf(html)).toContain("|Mudaram as notas de meses já exportados:|novembro de 2026|(1 cliente)|.|");
    expect(hrefs(html)).toContain("/portal-contador/xml?mes=2026-11&situacao=mudou");
    const history = textOf(await screen({ visao: "historico" }));
    expect(history).toMatch(/\|Exportação\|Ana, 10\/12\/2026[^|]*\|5\|notas de novembro de 2026: /);
    expect(history).toContain("Baixar de novo");
  });
});

describe("importar pela tela", () => {
  it("recebe o lote, encerra com o resumo e conta uma vez o que veio repetido", async () => {
    const w = await office();
    const code = "importacao-1";
    const sources = [nfeXml(sale(1)), nfeXml(sale(2, { recipient: GARAGE })), "<nada/>"];
    expect((await send(w, sources, { code })).status).toBe(200);
    expect((await send(w, sources, { code })).status).toBe(200);
    const left = { skipped: 2, refused: 1, problems: [{ file: "fotos.rar", reason: "Abra o .rar e mande os XML." }] };
    const row = await finish(w, code, left);
    // A resposta pode não ter voltado: encerrar de novo devolve o mesmo.
    expect(await finish(w, code, left)).toEqual(row);
    expect(row).toMatchObject({ type: "importacao", byName: "Ana", status: "concluida", files: 3, skipped: 2, refused: 2, tally: { read: 2, added: 2, repeated: 0 }, months: [{ month: "2026-11", n: 2 }], clientCount: 2 });
    expect(row.clients).toEqual([{ id: w.padaria, name: "Padaria Central", n: 2 }, { id: w.oficina, name: "Oficina Boa Vista", n: 1 }]);
    expect(row.problems.map((p) => p.file)).toEqual(["nota-3.xml", "fotos.rar"]);
  });

  it("recusa o escritório trocado em outra aba, o lote cortado, o grande demais e o encerrado", async () => {
    const [w, other] = [await office(), await office()];
    signIn(w, "bruno");
    const wrong = await send(w, [nfeXml(sale(1))], { officeId: other.id });
    expect([wrong.status, (await wrong.json()).error]).toEqual([409, expect.stringContaining("escritório")]);
    const cut = await POST(new Request(`${API}?escritorio=${w.id}&importacao=importacao-9&lote=0`, { method: "POST", body: new Uint8Array(9) }));
    expect([cut.status, (await cut.json()).error]).toEqual([400, expect.stringContaining("incompleto")]);
    expect((await send(w, [nfeXml(sale(1))], { batch: "x" })).status).toBe(400);
    expect((await POST(new Request(`${API}?escritorio=${w.id}&importacao=importacao-9&lote=0`, { method: "POST", body: new Uint8Array(4_000_001) }))).status).toBe(413);
    await send(w, [nfeXml(sale(1))], { code: "importacao-9" });
    expect((await close(w, "importacao-9", NOTHING_LEFT, other.id)).status).toBe(409);
    for (const broken of ["{", {}, { ...NOTHING_LEFT, skipped: -1 }, { ...NOTHING_LEFT, problems: Array.from({ length: 201 }, () => ({ file: "a", reason: "b" })) }]) expect((await close(w, "importacao-9", broken)).status).toBe(400);
    expect((await close(w, "x")).status).toBe(400);
    await finish(w, "importacao-9");
    const late = await send(w, [nfeXml(sale(2))], { code: "importacao-9", batch: 1 });
    expect([late.status, (await late.json()).error]).toEqual([400, expect.stringContaining("encerrada")]);
    expect((await home(w)).usage).toMatchObject({ notes: 1, limit: 100_000, maxBytes: 100_000 * 6 * 1024 });
  });

  it("quando outra pessoa está importando, pede para repetir", async () => {
    const w = await office();
    vi.spyOn(docdb, "runTransaction").mockRejectedValueOnce(Object.assign(new Error("lock timeout"), { code: "55P03" }));
    const response = await send(w, [nfeXml(sale(1))]);
    expect([response.status, (await response.json()).error]).toEqual([503, expect.stringContaining("sendo importadas agora")]);
  });
});

describe("por cliente", () => {
  it("diz a situação de cada um, e os números batem com o resumo e o início", async () => {
    const w = await busy();
    const view = await month(w);
    expect(view.rows.map((r) => [r.name, r.situation, r.out.n, r.out.v, r.in.n, r.in.v])).toEqual([
      ["Clínica Vida", "sem-notas", 0, 0, 0, 0],
      ["Padaria Central", "pendente", 2, 20600, 1, 35000],
      ["Oficina Boa Vista", "pronto", 1, 35000, 0, 0],
    ]);
    expect(view).toMatchObject({ total: 3, clients: 3, settled: 2, counts: { "sem-notas": 1, pendente: 1, pronto: 1, exportado: 0 }, exportable: [w.padaria, w.oficina] });
    expect(view.rows[1].pending).toEqual({ numbers: 2, unauthorized: 1, missingXml: 0, divergent: 0 });
    expect(await getXmlSummary(scope(w))).toEqual({ month: "2026-11", clients: 3, counts: view.counts });
    expect(await home(w)).toMatchObject({ today: "2026-12-10", closed: "2026-11", usage: { notes: 8 }, gaps: [{ month: "2026-11", n: 2 }], changed: [], orphans: 2 });
  });

  it("escreve o pedido: o mês inteiro a quem não mandou nada, só o que falta aos outros", async () => {
    const w = await busy();
    const [clinic, bakery, garage] = (await month(w)).rows;
    expect(messageOf(clinic.ask)).toContain("precisamos dos XML das notas de Clínica Vida");
    expect(bakery.ask).toMatch(/^https:\/\/wa\.me\/5588999112233\?/);
    expect(messageOf(bakery.ask)).toContain("• NF-e série 1: 3 a 4\n• NF-e série 1, com a autorização da Sefaz: 6");
    expect(garage.ask).toBeUndefined();
    await ok(actions.markXmlAskedAction({ officeId: w.id, clientId: w.padaria, months: ["2026-11"] }));
    expect((await month(w)).rows[1].asked).toMatchObject({ byName: "Ana" });
  });

  it("pede o mês inteiro a quem não mandou nota nenhuma, mesmo que haja número faltando ou evento solto; ao inativo e ao sem movimento, nada", async () => {
    const w = await office();
    await importAll(w, [
      // Só uma carta de correção, sem a nota; e a 2 em outubro e a 5 em dezembro: as que faltam são de novembro.
      eventXml({ key: accessKey(sale(9)), author: BAKERY, on: "2026-11-13", code: "110110" }),
      nfeXml(sale(2, { issuer: GARAGE, on: "2026-10-05" })),
      nfeXml(sale(5, { issuer: GARAGE, on: "2026-12-02" })),
    ]);
    const ask = async (id: string) => (await month(w)).rows.find((r) => r.id === id);
    expect(await ask(w.padaria)).toMatchObject({ situation: "pendente", silent: true, pending: { missingXml: 1 } });
    expect(await ask(w.oficina)).toMatchObject({ situation: "pendente", silent: true, pending: { numbers: 2 } });
    expect(messageOf((await ask(w.padaria))!.ask)).toContain("precisamos dos XML das notas de Padaria Central nesse mês");
    expect(messageOf((await ask(w.oficina))!.ask)).toContain("precisamos dos XML das notas de Oficina Boa Vista nesse mês");
    // Chegou a primeira nota: agora é só o que falta. O pedido da outra não muda por isso.
    await importAll(w, [nfeXml(sale(6))]);
    expect(messageOf((await ask(w.padaria))!.ask)).toContain("• NF-e série 1: 9");
    expect(messageOf((await ask(w.oficina))!.ask)).toContain("precisamos dos XML das notas de Oficina Boa Vista nesse mês");
    await ok(actions.setXmlNoMovementAction({ officeId: w.id, clientIds: [w.clinica], month: "2026-11", on: true }));
    expect((await ask(w.clinica))!.ask).toBeUndefined();
    await update<OfficeClient>(COLLECTIONS.partnerOfficeClients, w.padaria, { status: "inativo" });
    expect(await ask(w.padaria)).toMatchObject({ inactive: true, ask: undefined });
  });

  it("filtra pela situação e procura pelo nome ou CNPJ", async () => {
    const w = await busy();
    expect((await month(w, { situation: "pronto" })).rows.map((r) => r.id)).toEqual([w.oficina]);
    expect(await month(w, { situation: "pronto" })).toMatchObject({ total: 1, clients: 3, exportable: [w.oficina] });
    expect((await month(w, { q: "padar" })).rows.map((r) => r.id)).toEqual([w.padaria]);
    expect((await month(w, { q: "11.444" })).rows.map((r) => r.id)).toEqual([w.oficina]);
    expect((await month(w, { q: "nada disso" })).rows).toEqual([]);
    expect((await month(w, { month: "2026-12", page: "9" })).page).toBe(1);
  });

  it("marca sem movimento só quem não tem nota, e desmarca", async () => {
    const w = await busy();
    signIn(w, "bruno");
    expect(await ok(actions.setXmlNoMovementAction({ officeId: w.id, clientIds: [w.clinica, w.padaria, "de-outro"], month: "2026-11", on: true }))).toEqual({ changed: 1 });
    const view = await month(w);
    expect(view.rows.at(-1)).toMatchObject({ id: w.clinica, situation: "sem-movimento", noMovement: { byName: "Bruno" }, ask: undefined });
    expect(view.settled).toBe(3);
    expect(await ok(actions.setXmlNoMovementAction({ officeId: w.id, clientIds: [w.clinica], month: "2026-11", on: false }))).toEqual({ changed: 1 });
    expect((await month(w)).counts["sem-notas"]).toBe(1);
  });
});

describe("números que faltam", () => {
  it("vêm por cliente, com o pedido de todos os meses, e a dispensa tira a cobrança", async () => {
    const w = await busy();
    await importAll(w, [nfeXml(sale(10, { on: "2026-12-05" })), nfeXml(sale(3, { issuer: GARAGE })), nfeXml(sale(5, { issuer: GARAGE }))]);
    const view = await numbers(w);
    expect(view.rows.map((r) => [r.client.name, r.series.map((s) => [s.label, s.months.map((m) => [m.month, m.gaps.map((g) => [g.from, g.to])])])])).toEqual([
      ["Oficina Boa Vista", [["NF-e série 1", [["2026-11", [[4, 4]]]]]]],
      ["Padaria Central", [["NF-e série 1", [["2026-12", [[8, 9]]], ["2026-11", [[3, 4]]]]]]],
    ]);
    expect(view.numbers).toBe(5);
    expect((await home(w)).gaps).toEqual([{ month: "2026-12", n: 2 }, { month: "2026-11", n: 3 }]);
    expect(messageOf(view.rows[1].ask)).toContain("Novembro de 2026\n• NF-e série 1: 3 a 4\n\nDezembro de 2026\n• NF-e série 1: 8 a 9");
    expect(view.rows[1]).toMatchObject({ askMonths: ["2026-11", "2026-12"], asked: undefined });
    await ok(actions.markXmlAskedAction({ officeId: w.id, clientId: w.padaria, months: view.rows[1].askMonths }));

    const [{ series }] = (await numbers(w, { clientId: w.padaria })).rows;
    const many = Array.from({ length: MAX_HOLES + 1 }, (_, i) => [i + 1, i + 1]);
    expect(await refused(actions.excuseXmlNumbersAction({ officeId: w.id, seriesId: series[0].id, ranges: many, reason: "Não usou" }))).not.toBe("aceitou");
    await ok(actions.excuseXmlNumbersAction({ officeId: w.id, seriesId: series[0].id, ranges: [[3, 4]], reason: "Não usou" }));
    const december = await numbers(w, { month: "2026-12" });
    expect(december.rows).toMatchObject([{ client: { id: w.padaria }, askMonths: ["2026-12"], asked: { byName: "Ana" } }]);
    expect((await numbers(w, { month: "2026-11" })).rows.map((r) => r.client.id)).toEqual([w.oficina]);
    const [own] = (await numbers(w, { clientId: w.padaria, month: "2026-11" })).rows;
    expect(own.series[0]).toMatchObject({ months: [], excused: [{ numbers: "3-4", reason: "Não usou", byName: "Ana" }] });
    expect(own.ask).toBeUndefined();
    await ok(actions.restoreXmlNumbersAction({ officeId: w.id, seriesId: series[0].id, numbers: "3-4" }));
    expect((await numbers(w)).numbers).toBe(5);
  });

  it("mostra a série com salto grande depois de quem tem número a cobrar, e não cobra", async () => {
    const w = await office();
    await importAll(w, [nfeXml(sale(1, { issuer: GARAGE })), nfeXml(sale(900, { issuer: GARAGE })), nfeXml(sale(1)), nfeXml(sale(3))]);
    const view = await numbers(w);
    expect(view.rows.map((r) => [r.client.id, r.series[0].jumps.length, Boolean(r.ask)])).toEqual([[w.padaria, 0, true], [w.oficina, 1, false]]);
    expect(view.numbers).toBe(1);
  });
});

describe("notas", () => {
  const found = async (w: World, params: Record<string, string>) => (await notes(w, params)).rows.map((r) => r.number);

  it("abre no mês que fechou e segue os filtros, com o total e o valor de todas as páginas", async () => {
    const w = await busy();
    const view = await notes(w);
    expect(view.rows.map((r) => [r.issuedOn, r.number, r.state])).toEqual([
      ["2026-11-20", 40, "autorizada"],
      ["2026-11-12", 6, "sem-autorizacao"],
      ["2026-11-12", 5, "autorizada"],
      ["2026-11-12", 2, "cancelada"],
      ["2026-11-12", 1, "autorizada"],
      ["2026-11-12", 1, "autorizada"],
    ]);
    expect(view).toMatchObject({ total: 6, listed: 6, page: 1, capped: false, value: 35000 + 10500 + 10100 + 10100 });
    expect(await found(w, { mes: "todos" })).toHaveLength(8);
    expect(await found(w, { cliente: w.padaria, lado: "saida" })).toEqual([6, 5, 2, 1]);
    expect(await notes(w, { cliente: w.padaria, lado: "saida" })).toMatchObject({ total: 4, value: 20600 });
    expect(await found(w, { cliente: w.padaria })).toEqual([40, 6, 5, 2, 1]);
    expect(await found(w, { lado: "entrada" })).toEqual([40, 2]);
    expect(await found(w, { estado: "pendente" })).toEqual([6]);
    expect(await found(w, { tipo: "nfse" })).toEqual([40]);
    expect(await found(w, { estado: "cancelada", mes: "todos" })).toEqual([2]);
    // O que não existe na URL não filtra.
    expect(await found(w, { cliente: "de-outro", lado: "x", tipo: "x", estado: "x", mes: "2026-13" })).toHaveLength(6);
  });

  it("a linha traz quem é cliente, o cancelamento e os eventos com o XML", async () => {
    const w = await busy();
    const [row] = (await notes(w, { estado: "cancelada" })).rows;
    expect(row).toMatchObject({
      key: accessKey(sale(2, { recipient: GARAGE })),
      cancelledOn: "2026-11-13",
      hasXml: true,
      clients: [{ id: w.padaria, name: "Padaria Central", side: "saida" }, { id: w.oficina, name: "Oficina Boa Vista", side: "entrada" }],
      events: [{ label: expect.stringContaining("Cancelamento"), file: "110111-1" }],
    });
    expect(JSON.stringify(row)).not.toContain('"terms"');
  });

  it("procura em todos os meses por chave, número, nome e valor, junto com os filtros", async () => {
    const w = await busy();
    expect(await found(w, { q: accessKey(sale(7, { on: "2026-12-03" })) })).toEqual([7]);
    expect(await found(w, { q: accessKey(sale(7, { on: "2026-12-03" })), mes: "2026-11" })).toEqual([]);
    expect(await found(w, { q: "2" })).toEqual([2, 2]);
    expect(await found(w, { q: "transp cari" })).toEqual([1, 2]);
    expect(await found(w, { q: "transp cari", mes: "2026-10" })).toEqual([2]);
    expect(await found(w, { q: "padaria 5" })).toEqual([5]);
    expect(await found(w, { q: "350,00" })).toEqual([40]);
    expect(await found(w, { q: "202600000000040" })).toEqual([40]);
    expect(await found(w, { q: "202600000000005" })).toEqual([]);
    expect(await notes(w, { q: "padaria" })).toMatchObject({ total: 6, value: 35000 + 20600 + 10700, capped: false });
    expect(await found(w, { q: "a" })).toEqual([]);
    expect(await found(w, { q: serviceKey({ issuer: GARAGE, number: 40, on: "2026-11-20" }) })).toEqual([40]);
  });

  it("lê os produtos do XML e baixa o que entrou, só do escritório", async () => {
    const w = await busy();
    const cancelled = sale(2, { recipient: GARAGE });
    const details = await ok(actions.readXmlNoteAction({ officeId: w.id, id: noteId(w, cancelled) }));
    expect(details.itemCount).toBe(details.items.length);
    expect(details.items.length).toBeGreaterThan(0);

    const response = await download(noteId(w, cancelled));
    expect(await response.text()).toBe(nfeXml(cancelled));
    expect(response.headers.get("content-disposition")).toBe(`attachment; filename*=UTF-8''${accessKey(cancelled)}-nfe.xml`);
    expect(response.headers.get("content-type")).toBe("application/xml");
    const event = await download(noteId(w, cancelled), "?evento=110111-1");
    expect(await event.text()).toBe(eventXml({ key: accessKey(cancelled), author: BAKERY, on: "2026-11-13" }));
    expect((await download(noteId(w, cancelled), "?evento=110110-9")).status).toBe(404);

    const other = await office();
    expect(await refused(actions.readXmlNoteAction({ officeId: other.id, id: noteId(w, cancelled) }))).toContain("não encontrada");
    const denied = await download(noteId(w, cancelled));
    expect([denied.status, denied.headers.get("content-type")]).toEqual([404, "text/html; charset=utf-8"]);
    jar.clear();
    // Sem sessão: a tela de entrar, que depois volta a este arquivo.
    const signIn = await download(noteId(w, cancelled));
    expect([signIn.status, signIn.headers.get("location")]).toEqual([303, expect.stringMatching(/^\/login\?(sessao=expirada&)?next=%2Fapi%2Fportal-contador%2F/)]);
  });

  const sheet = async (query: string) => SHEET(new Request(`${API}/planilha?${query}`, { headers: { accept: "text/html" } }));
  const rowsOf = async (response: Response) => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await response.arrayBuffer());
    const rows: unknown[][] = [];
    book.worksheets[0].eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
    return rows;
  };

  it("leva a lista para a planilha, com uma linha para cada cliente da nota", async () => {
    const w = await busy();
    const all = await sheet("");
    expect(all.headers.get("content-disposition")).toContain("notas-2026-11.xlsx");
    // Seis notas; a cancelada e o serviço são entre dois clientes.
    expect(await rowsOf(all)).toHaveLength(1 + 6 + 2);
    const [, own] = await rowsOf(await sheet(`cliente=${w.oficina}&lado=saida`));
    expect(own.slice(0, 3)).toEqual(["Oficina Boa Vista", "11.444.777/0001-61", "Saída"]);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await (await sheet("")).arrayBuffer());
    const [header] = [book.worksheets[0].getRow(1).values as string[]];
    expect(book.worksheets[0].getRow(2).getCell(header.indexOf("Número")).numFmt).toBe("0");
    const none = await sheet("q=nada");
    expect([none.status, await none.text()]).toEqual([400, expect.stringContaining("Nenhuma nota com estes filtros")]);
  });

  it("o serviço comprado de quem é de fora do país, sem CNPJ, vale na lista, na busca, no mês e na planilha", async () => {
    const w = await office();
    await importAll(w, [nationalServiceXml({ issuer: BAKERY, provider: { name: "Cloud Services Inc" }, recipient: BAKERY, number: 8, on: "2026-11-20", total: 500 })]);
    expect((await notes(w, { q: "cloud" })).rows).toMatchObject([{ number: 8, issuer: { name: "Cloud Services Inc" }, clients: [{ id: w.padaria, side: "entrada" }] }]);
    expect((await month(w)).rows.find((r) => r.id === w.padaria)).toMatchObject({ situation: "pronto", in: { n: 1, v: 50000 }, out: { n: 0 } });
    const [header, row] = await rowsOf(await sheet("q=cloud"));
    expect([row[header.indexOf("Emitente")], row[header.indexOf("CNPJ/CPF do emitente")], row[header.indexOf("Valor")]]).toEqual(["Cloud Services Inc", undefined, 500]);
  });
});

describe("sem cliente", () => {
  it("reúne por empresa, cadastra e liga as notas", async () => {
    const w = await busy();
    const view = await getXmlOrphans(scope(w), await home(w));
    expect(view).toMatchObject({ notes: 2, read: 2, groups: [{ document: CARRIER.doc, name: CARRIER.name, notes: 2, issued: 2, months: ["2026-10", "2026-11"], others: [{ document: MILL.doc }] }] });
    const register = () => actions.registerXmlClientsAction({ officeId: w.id, clients: [{ document: CARRIER.doc, name: CARRIER.name }, { document: "00000000000000", name: "Sem CNPJ" }] });
    expect(await ok(register())).toEqual({ created: 1, failed: 1, done: true, notes: 2 });
    expect(await ok(register())).toEqual({ created: 0, failed: 1, done: true, notes: 0 });
    const h = await home(w);
    expect([h.orphans, h.clients.map((c) => c.name)]).toEqual([0, ["Clínica Vida", "Oficina Boa Vista", "Padaria Central", "Transportes Cariri"]]);
    expect(await getXmlOrphans(scope(w), h)).toEqual({ groups: [], notes: 0, read: 0, more: false });
    expect((await month(w, { q: "transp" })).rows).toMatchObject([{ out: { n: 1, v: 10100 } }]);
  });

  it("o cliente cadastrado em Meus clientes, um a um ou por planilha, também leva as dele", async () => {
    const w = await busy();
    await importAll(w, [nfeXml(sale(9, { issuer: MILL, recipient: undefined }))]);
    await ok(saveOfficeClientAction({ officeId: w.id, document: "19.131.243/0001-97", tradeName: "Cariri" }));
    await Promise.all(background.splice(0));
    expect((await home(w)).orphans).toBe(1);
    await ok(importOfficeClientsAction({ officeId: w.id, rows: [{ document: "45.997.418/0001-53", tradeName: "Moinho" }], updateExisting: false }));
    await Promise.all(background.splice(0));
    expect((await home(w)).orphans).toBe(0);
    expect((await notes(w, { cliente: `${w.id}__${MILL.doc}`, mes: "todos" })).total).toBe(7);
  });

  it("mostra os cem que mais aparecem, diz que há outros, e eles vêm quando estes se resolvem", async () => {
    const w = await office();
    const from = (i: number) => ({ issuer: { doc: `${20_000_000 + i}000100`, name: `Empresa ${i}` }, recipient: undefined });
    await importAll(w, [...Array.from({ length: 101 }, (_, i) => nfeXml(sale(1, from(i)))), nfeXml(sale(2, from(100)))]);
    const { groups, ...view } = await getXmlOrphans(scope(w), await home(w));
    expect([groups.length, groups[0].name, view]).toEqual([100, "Empresa 100", { notes: 102, read: 102, more: true }]);
    await ok(actions.removeXmlOrphansAction({ officeId: w.id, document: groups[0].document }));
    const rest = await getXmlOrphans(scope(w), await home(w));
    expect([rest.groups.length, rest.notes, rest.more]).toEqual([100, 100, false]);
  });

  it("exclui as notas de quem não é cliente", async () => {
    const w = await busy();
    expect(await ok(actions.removeXmlOrphansAction({ officeId: w.id, document: CARRIER.doc }))).toEqual({ done: true, notes: 2 });
    expect(await home(w)).toMatchObject({ orphans: 0, usage: { notes: 6 } });
  });
});

describe("conferir chaves", () => {
  it("diz as que faltam, de quem são, e as que estão aqui mas não valem", async () => {
    const w = await busy();
    const cancelled = accessKey(sale(2, { recipient: GARAGE }));
    const service = serviceKey({ issuer: GARAGE, number: 40, on: "2026-11-20" });
    const lost = accessKey(sale(3));
    const stranger = accessKey(sale(8, { issuer: MILL }));
    const check = await ok(actions.checkXmlKeysAction({ officeId: w.id, keys: [accessKey(sale(1)), cancelled, service, lost, lost, stranger, "123"] }));
    expect(check).toMatchObject({ total: 5, missing: [{ key: lost, number: 3, client: "Padaria Central", state: undefined }, { key: stranger, client: undefined }], attention: [{ key: cancelled, state: "cancelada" }] });
    expect(await refused(actions.checkXmlKeysAction({ officeId: w.id, keys: [] }))).toContain("Nenhuma chave");
  });
});

describe("exportar e histórico", () => {
  it("baixa todos do mês, marca como exportado e mostra no histórico; o que muda depois aparece no início", async () => {
    const w = await busy();
    const { id, notes: n } = await ok(actions.startXmlExportAction({ officeId: w.id, clientIds: null, months: ["2026-11"], layout: "pastas", onlyNew: false }));
    expect(n).toBe(5);
    expect((await getXmlMoves(scope(w), await home(w))).rows[0]).toMatchObject({ type: "exportacao", delivered: false });
    const response = await exported(id);
    const { items } = await readZip(new Blob([await response.arrayBuffer()]));
    expect(items.length).toBe(1 + 6 + 3);
    // A pendência não impede de exportar, e continua à vista.
    const view = await month(w);
    expect(view.counts).toMatchObject({ exportado: 2, pendente: 0 });
    expect(view.rows.find((r) => r.id === w.padaria)).toMatchObject({ pending: { numbers: 2 }, ask: expect.stringContaining("wa.me") });

    const moves = await getXmlMoves(scope(w), await home(w));
    expect(moves.rows.map((m) => m.type)).toEqual(["exportacao", "importacao"]);
    expect(moves.rows[0] as XmlExportRow).toMatchObject({ byName: "Ana", months: ["2026-11"], notes: 5, layout: "pastas", onlyNew: false, clientCount: 2, delivered: true });

    await importAll(w, [nfeXml(sale(3))]);
    expect((await home(w)).changed).toEqual([{ month: "2026-11", n: 1 }]);
    const again = await ok(actions.startXmlExportAction({ officeId: w.id, clientIds: [w.padaria], months: ["2026-11"], layout: "planilha", onlyNew: true }));
    expect(again.notes).toBe(1);
    expect(await refused(actions.startXmlExportAction({ officeId: w.id, clientIds: null, months: ["2025-01"], layout: "pastas", onlyNew: false }))).toContain("Nenhuma nota");
    expect((await exported("nao-existe")).status).toBe(404);
  });

  it("a importação que parou no meio aparece como interrompida, e desfazer tira tudo dela", async () => {
    const w = await busy();
    await send(w, [nfeXml(sale(3))], { code: "importacao-parada" });
    const rows = async () => (await getXmlMoves(scope(w), await home(w))).rows as XmlImportRow[];
    expect((await rows()).map((r) => r.status)).toEqual(["andamento", "concluida"]);
    vi.setSystemTime(new Date(NOW.getTime() + 11 * 60_000));
    const [stalled] = await rows();
    expect(stalled.status).toBe("interrompida");
    expect(await ok(actions.undoXmlImportAction({ officeId: w.id, id: stalled.id }))).toEqual({ done: true, notes: 1 });
    expect((await rows())[0]).toMatchObject({ status: "desfeita", undone: { byName: "Ana", notes: 1 } });
    expect(await ok(actions.removeXmlNotesAction({ officeId: w.id, ids: [noteId(w, sale(1)), "de-outro"] }))).toEqual({ notes: 1 });
    expect((await home(w)).usage.notes).toBe(7);
  });

  it("pagina o histórico do mais recente ao mais antigo", async () => {
    const w = await office();
    for (let i = 0; i < 23; i++) {
      const move = { officeId: w.id, type: "importacao", status: "concluida", byId: w.ana.id, byName: "Ana", files: i, tally: {}, clients: {}, months: {}, refused: 0, problems: [], formats: [], skipped: 0, blocks: {} };
      await create<XmlImport>(COLLECTIONS.partnerXmlMoves, move as never, `${w.id}__antiga-${i}`);
      await update<XmlImport>(COLLECTIONS.partnerXmlMoves, `${w.id}__antiga-${i}`, { createdAt: new Date(NOW.getTime() + i * 1000).toISOString() });
    }
    const page = async (n: string) => (await getXmlMoves(scope(w), await home(w), n)) as { total: number; rows: XmlImportRow[] };
    expect((await page("1")).rows.map((r) => r.files)).toEqual(Array.from({ length: 20 }, (_, i) => 22 - i));
    expect(await page("2")).toMatchObject({ total: 23, rows: [{ files: 2 }, { files: 1 }, { files: 0 }] });
  });
});

describe("quem pode", () => {
  const everything = (w: World): [string, Promise<ActionResult<unknown>>][] => {
    const officeId = w.id;
    return [
      ["ler", actions.readXmlNoteAction({ officeId, id: noteId(w, sale(1)) })],
      ["chaves", actions.checkXmlKeysAction({ officeId, keys: [accessKey(sale(1))] })],
      ["pedir", actions.markXmlAskedAction({ officeId, clientId: w.padaria, months: ["2026-11"] })],
      ["sem movimento", actions.setXmlNoMovementAction({ officeId, clientIds: [w.clinica], month: "2026-11", on: true })],
      ["dispensar", actions.excuseXmlNumbersAction({ officeId, seriesId: "s", ranges: [[1, 1]], reason: "x" })],
      ["voltar", actions.restoreXmlNumbersAction({ officeId, seriesId: "s", numbers: "1" })],
      ["cadastrar", actions.registerXmlClientsAction({ officeId, clients: [{ document: MILL.doc, name: "Moinho" }] })],
      ["exportar", actions.startXmlExportAction({ officeId, clientIds: null, months: ["2026-11"], layout: "pastas", onlyNew: false })],
      ["excluir", actions.removeXmlNotesAction({ officeId, ids: ["x"] })],
      ["desfazer", actions.undoXmlImportAction({ officeId, id: "x" })],
      ["excluir sem cliente", actions.removeXmlOrphansAction({ officeId, document: "1" })],
    ];
  };
  const DENIED = /permissão|acesso/i;
  const deniedTo = async (w: World, who: Who) => {
    signIn(w, who);
    const out: string[] = [];
    for (const [name, result] of everything(w)) if (DENIED.test(await refused(result))) out.push(name);
    return out;
  };

  it("consulta só vê; operador faz tudo menos excluir; responsável faz tudo", async () => {
    const w = await busy();
    expect(await deniedTo(w, "carla")).toEqual(["pedir", "sem movimento", "dispensar", "voltar", "cadastrar", "exportar", "excluir", "desfazer", "excluir sem cliente"]);
    expect([(await send(w, [nfeXml(sale(3))])).status, (await close(w, "importacao-x")).status, (await exported(w.move.id)).status, (await SHEET(new Request(`${API}/planilha`))).status, (await download(noteId(w, sale(1)))).status]).toEqual([403, 403, 403, 403, 200]);
    expect(await deniedTo(w, "bruno")).toEqual(["excluir", "desfazer", "excluir sem cliente"]);
    expect(await deniedTo(w, "ana")).toEqual([]);
  });

  it("sem o módulo contratado, nada abre; de outro escritório, nada se mexe", async () => {
    const w = await busy();
    const without = await world({ app: false, submodules: ["meus-clientes"] });
    signIn(without, "ana");
    expect((await send(without, [nfeXml(sale(1))])).status).toBe(403);
    expect(await refused(actions.readXmlNoteAction({ officeId: without.id, id: "x" }))).toMatch(DENIED);

    const other = await office();
    const [{ series }] = (await numbers(w, { clientId: w.padaria })).rows;
    expect(await refused(actions.excuseXmlNumbersAction({ officeId: other.id, seriesId: series[0].id, ranges: [[3, 4]], reason: "x" }))).toContain("não encontrada");
    expect(await refused(actions.undoXmlImportAction({ officeId: other.id, id: w.move.id }))).toContain("não encontrada");
    expect(await ok(actions.removeXmlNotesAction({ officeId: other.id, ids: [noteId(w, sale(1))] }))).toEqual({ notes: 0 });
    expect(await ok(actions.setXmlNoMovementAction({ officeId: other.id, clientIds: [w.clinica], month: "2026-11", on: true }))).toEqual({ changed: 0 });
    expect(await ok(actions.checkXmlKeysAction({ officeId: other.id, keys: [accessKey(sale(1))] }))).toMatchObject({ missing: [{ client: "Padaria Central" }] });
    expect((await notes(other, { cliente: w.padaria })).total).toBe(0);
    expect(await getById<XmlNote>(COLLECTIONS.partnerXmls, noteId(w, sale(1)))).not.toBeNull();
    // A tela de um escritório com outro ativo na sessão.
    expect(await refused(actions.readXmlNoteAction({ officeId: w.id, id: noteId(w, sale(1)) }))).toContain("escritório");
    expect(await list(COLLECTIONS.partnerXmlMoves, { where: [["officeId", "==", other.id]] })).toEqual([]);
  });
});
