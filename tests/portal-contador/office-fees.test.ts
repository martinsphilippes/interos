/** Honorários dos clientes: mudança com data, reajuste, atrasos e planilha (src/domain/partners/office-fees.ts). Puro. */
import { describe, expect, it } from "vitest";
import {
  adjustedFee,
  applyFee,
  draftChange,
  feeAt,
  feeMonths,
  feeProblem,
  feeRows,
  feeSince,
  feeStartMonth,
  feeTemplateRows,
  feeTotals,
  filterFees,
  inFeeView,
  isFeeMonth,
  matchFees,
  monthsUnchanged,
  owedByClient,
  readFeeTable,
  sameFee,
  sweepFees,
  type FeeChange,
  type FeeRow,
} from "@/domain/partners/office-fees";
import { is13th, occurrencesOf, type FinanceEntry, type FinanceRule } from "@/domain/partners/office-finance";

const base = { organizationId: "org", createdAt: "", updatedAt: "" };
const TODAY = "2026-12-28";
const office = { officeId: "A", feeDay: 10 };
const change = (over: Partial<FeeChange> = {}): FeeChange => ({ clientId: "c1", ...over });
const saved = (current: FinanceRule | undefined, c: FeeChange, from = "2027-01"): FinanceRule => ({ ...base, ...applyFee(current, c, from, office)! });
const client = (id: string, over = {}) => ({ id, tradeName: `Cliente ${id}`, legalName: `Cliente ${id} Ltda`, document: "11222333000181", status: "ativo" as const, ...over });
const due = (clientId: string, dueDate: string, amount: number, over: Partial<FinanceEntry> = {}) => ({ clientId, kind: "receber" as const, status: "aberto" as const, open: true, dueDate, amount, ...over });

describe("mudança do honorário", () => {
  const first = saved(undefined, change({ amount: 500 }));
  it("o primeiro nasce com o dia do escritório; sem valor, não nasce", () => {
    expect(first).toMatchObject({ id: "hon__c1", officeId: "A", kind: "receber", category: "honorarios", clientId: "c1", frequency: "mensal", start: "2027-01-01", fee: true, terms: [{ from: "2027-01-01", amount: 500, day: 10 }] });
    expect(applyFee(undefined, change({ amount: 0 }), "2027-01", office)).toBeNull();
    expect(applyFee(undefined, change({ day: 5 }), "2027-01", office)).toBeNull();
  });
  it("reajuste, dia e encerramento valem de um mês em diante", () => {
    const raised = saved(first, change({ amount: 550 }), "2027-03");
    expect(raised.terms).toEqual([{ from: "2027-01-01", amount: 500, day: 10 }, { from: "2027-03-01", amount: 550, day: 10 }]);
    expect(saved(raised, change({ day: 20 }), "2027-04").terms.at(-1)).toEqual({ from: "2027-04-01", amount: 550, day: 20 });
    const off = saved(raised, change({ amount: 0 }), "2027-05");
    expect(occurrencesOf(off, "2027-01-01", "2027-12-31").map((o) => o.key)).toEqual(["2027-01", "2027-02", "2027-03", "2027-04"]);
    const again = saved(off, change({ amount: 600 }), "2027-08");
    expect(occurrencesOf(again, "2027-05-01", "2027-09-30").map((o) => [o.key, o.amount])).toEqual([["2027-08", 600], ["2027-09", 600]]);
  });
  it("trocar só o dia ou o 13º não apaga o reajuste já marcado", () => {
    const marked = saved(first, change({ amount: 600 }), "2027-06");
    expect(saved(marked, change({ day: 15 }), "2027-03").terms).toEqual([{ from: "2027-01-01", amount: 500, day: 10 }, { from: "2027-03-01", amount: 500, day: 15 }, { from: "2027-06-01", amount: 600, day: 15 }]);
    expect(saved(marked, change({ thirteenth: 12 }), "2027-03").terms.map((t) => [t.amount, t.thirteenth])).toEqual([[500, undefined], [500, 12], [600, 12]]);
    // Um valor novo, sim: passa a valer no lugar do que estava marcado para depois.
    expect(saved(marked, change({ amount: 550 }), "2027-03").terms.map((t) => t.amount)).toEqual([500, 550]);
  });
  it("começar antes recua o início", () => {
    const earlier = saved(first, change({ amount: 400 }), "2026-12");
    expect([earlier.start, earlier.terms]).toEqual(["2026-12-01", [{ from: "2026-12-01", amount: 400, day: 10 }]]);
  });
  it("13º: põe, mantém e tira a partir do mês escolhido, sem mexer no valor", () => {
    const due13 = (r: FinanceRule) => occurrencesOf(r, "2026-01-01", "2028-12-31").flatMap((o) => (is13th(o.key) ? [[o.dueDate, o.amount]] : []));
    const with13 = saved(first, change({ thirteenth: 12 }));
    expect(with13.terms).toEqual([{ ...first.terms[0], thirteenth: 12 }]);
    expect(due13(saved(with13, change({ amount: 700 }), "2028-01"))).toEqual([["2027-12-10", 500], ["2028-12-10", 700]]);
    expect(due13(saved(with13, change({ thirteenth: null }), "2028-01"))).toEqual([["2027-12-10", 500]]);
    // Marcado em dezembro para valer de janeiro: o de dezembro deste ano não é cobrado.
    const old = saved(undefined, change({ amount: 500 }), "2026-11");
    expect(due13(saved(old, change({ amount: 550, thirteenth: 12 }), "2027-01"))).toEqual([["2027-12-10", 550], ["2028-12-10", 550]]);
  });
  it("percebe quando nada muda, seja qual for a ordem dos campos no banco", () => {
    const stored = { ...first, terms: first.terms.map((t) => ({ day: t.day, from: t.from, amount: t.amount })) };
    expect(sameFee(saved(stored, change({ amount: 500 })), stored)).toBe(true);
    for (const c of [{ amount: 501 }, { day: 11 }, { thirteenth: 12 }]) expect(sameFee(saved(stored, change(c)), stored), JSON.stringify(c)).toBe(false);
    expect(sameFee(saved(stored, change({ amount: 500 }), "2026-12"), stored)).toBe(false);
  });
  it("confere o que foi digitado", () => {
    expect([{ amount: 0 }, { amount: 10.5 }, { day: 31 }, { thirteenth: null }, { thirteenth: 1 }].map((c) => feeProblem(change(c)))).toEqual(Array(5).fill(null));
    expect([{ amount: -1 }, { amount: NaN }, { amount: 1.005 }, { day: 0 }, { day: 32 }, { day: 1.5 }, { thirteenth: 13 }].map((c) => feeProblem(change(c)) !== null)).toEqual(Array(7).fill(true));
  });
  it("a tela sugere o mês corrente até o primeiro vencimento dele; depois, o seguinte", () => {
    expect([feeStartMonth("2026-12-09", 10), feeStartMonth("2026-12-10", 10), feeStartMonth(TODAY, 31), feeStartMonth(TODAY, 5)]).toEqual(["2026-12", "2027-01", "2026-12", "2027-01"]);
  });
  it("vale do mês passado até um ano à frente", () => {
    const months = feeMonths(TODAY);
    expect([months[0], months[1], months.at(-1), months.length]).toEqual(["2026-11", "2026-12", "2027-12", 14]);
    expect([isFeeMonth("2026-10", TODAY), isFeeMonth("2026-11", TODAY), isFeeMonth("2028-01", TODAY), isFeeMonth("x", TODAY)]).toEqual([false, true, false, false]);
  });
});

describe("reajuste", () => {
  it("aplica o percentual com o arredondamento escolhido", () => {
    expect([adjustedFee(500, 4.62, "centavo"), adjustedFee(500, 4.62, "real"), adjustedFee(500, 4.62, "cinco")]).toEqual([523.1, 523, 525]);
    // Meio centavo exato: sobe, sem erro de ponto flutuante.
    expect([adjustedFee(1.5, 1, "centavo"), adjustedFee(100.1, 5, "centavo"), adjustedFee(33.33, 10, "centavo")]).toEqual([1.52, 105.11, 36.66]);
    expect([adjustedFee(500, -10, "real"), adjustedFee(0.5, -50, "real"), adjustedFee(2, 0, "cinco")]).toEqual([450, 1, 5]);
  });
  it("desde quando vale o valor de hoje: trocar o dia não conta como reajuste", () => {
    const terms = [{ from: "2025-01-01", amount: 400, day: 5 }, { from: "2025-10-01", amount: 450, day: 5 }, { from: "2026-03-01", amount: 450, day: 10 }, { from: "2027-02-01", amount: 500, day: 10 }];
    expect([feeSince(terms, "2026-12"), feeSince(terms, "2025-02"), feeSince(terms, "2027-02"), feeSince(terms, "2024-12"), feeSince([{ from: "2026-01-01", amount: 0 }], "2026-12")]).toEqual(["2025-10", "2025-01", "2027-02", undefined, undefined]);
    expect([monthsUnchanged("2025-10", "2026-12"), monthsUnchanged(undefined, "2026-12"), monthsUnchanged("2027-02", "2026-12")]).toEqual([14, 0, 0]);
  });
});

describe("tela", () => {
  const rules: FinanceRule[] = [
    saved(undefined, change({ clientId: "a", amount: 500, day: 5, thirteenth: 12 }), "2025-10"),
    saved(undefined, change({ clientId: "b", amount: 300 }), "2027-02"),
    saved(saved(undefined, change({ clientId: "c", amount: 200 }), "2026-01"), change({ clientId: "c", amount: 0 }), "2026-06"),
  ];
  const clients = [client("a", { tradeName: "Padaria São João", phone: "88999990000" }), client("b"), client("c"), client("d", { status: "inativo" }), client("e", { status: "inativo" })];
  const open = [
    due("a", "2026-11-05", 500, { charged: { at: "2026-12-01", byName: "Ana", times: 1 } }),
    due("a", "2026-12-07", 80.5, { charged: { at: "2026-12-10", byName: "Bia", times: 2 }, told: { at: "2026-12-11", byName: "Joana" } }),
    due("a", "2027-01-05", 500),
    due("c", "2026-12-26", 200),
    due("b", "2026-10-01", 50, { kind: "pagar" }),
    due("e", "2026-10-05", 90),
  ];
  const rows = feeRows(clients, rules, open, { today: TODAY, feeDay: 10 });
  const byId = Object.fromEntries(rows.map((r) => [r.clientId, r])) as Record<string, FeeRow>;
  it("uma linha por cliente ativo, com o valor do mês, a próxima mudança e o atraso", () => {
    expect(rows.map((r) => r.clientId)).toEqual(["a", "b", "c", "e"]);
    expect(byId.a).toMatchObject({ amount: 500, day: 5, since: "2025-10", next: undefined, late: { count: 2, total: 580.5, told: 1 }, charged: { byName: "Bia" } });
    expect(byId.b).toMatchObject({ amount: 0, day: 10, next: { from: "2027-02", amount: 300, day: 10 }, since: undefined, late: { count: 0, total: 0, told: 0 } });
    // Venceu no sábado: até segunda não está em atraso.
    expect(byId.c).toMatchObject({ amount: 0, late: { count: 0 } });
  });
  it("o cliente que saiu devendo continua na lista de atrasos, sem honorário para mudar", () => {
    expect(byId.e).toMatchObject({ inactive: true, amount: 0, terms: [], late: { count: 1, total: 90 } });
    expect(sweepFees(rows, "2027-01", { rounding: "real", skipRecent: false, day: 5 }).map((c) => c.clientId)).toEqual(["a"]);
  });
  it("a próxima mudança é a que altera o que o cliente paga", () => {
    const next = (...steps: [FeeChange, string][]) => feeRows([client("a")], [steps.reduce<FinanceRule | undefined>((r, [c, from]) => saved(r, c, from), undefined)!], [], { today: TODAY, feeDay: 10 })[0].next;
    const a = (over: Partial<FeeChange>) => change({ clientId: "a", ...over });
    const start: [FeeChange, string] = [a({ amount: 500 }), "2026-01"];
    expect(next(start)).toBeUndefined();
    expect(next(start, [a({ day: 20 }), "2027-03"])).toEqual({ from: "2027-03", amount: 500, day: 20 });
    expect(next(start, [a({ thirteenth: 12 }), "2027-03"])).toEqual({ from: "2027-03", amount: 500, day: 10, thirteenth: 12 });
    expect(next(start, [a({ amount: 0 }), "2027-03"], [a({ day: 20 }), "2027-04"])).toMatchObject({ from: "2027-03", amount: 0 });
  });
  it("o honorário de cada mês da tela, com o que já está marcado para depois", () => {
    const at = (id: string, month: string) => feeAt(byId[id], month);
    expect([at("a", "2026-11"), at("a", "2027-12")]).toEqual([{ amount: 500, day: 5, thirteenth: 12 }, { amount: 500, day: 5, thirteenth: 12 }]);
    expect([at("b", "2027-01"), at("b", "2027-02")]).toEqual([{ amount: 0, day: 10 }, { amount: 300, day: 10 }]);
    // Só o que a tela alcança vai para o navegador: do mês passado em diante.
    const terms = [{ from: "2024-01-01", amount: 300, day: 5 }, { from: "2025-01-01", amount: 400, day: 5 }, { from: "2026-12-01", amount: 500, day: 5 }];
    const many = feeRows([client("a")], [{ ...rules[0], terms }], [], { today: TODAY, feeDay: 10 });
    expect(many[0].terms.map((t) => t.amount)).toEqual([400, 500]);
    expect(feeAt(many[0], "2026-11").amount).toBe(400);
  });
  it("o que está escrito vira mudança só quando é diferente do que vale no mês", () => {
    expect(draftChange(byId.a, {}, "2027-01")).toBeNull();
    expect(draftChange(byId.a, { amount: "500,00", day: "5", thirteenth: "12" }, "2027-01")).toBeNull();
    expect(draftChange(byId.a, { amount: "550", day: "8", thirteenth: "" }, "2027-01")).toEqual({ clientId: "a", amount: 550, day: 8, thirteenth: null });
    // Apagar o valor encerra.
    expect(draftChange(byId.a, { amount: " " }, "2027-01")).toEqual({ clientId: "a", amount: 0 });
    // Já marcado para fevereiro: igual em fevereiro, diferente em janeiro.
    expect(draftChange(byId.b, { amount: "300" }, "2027-02")).toBeNull();
    expect(draftChange(byId.b, { amount: "300" }, "2027-01")).toEqual({ clientId: "b", amount: 300 });
    // Sem honorário, dia e 13º sozinhos não são nada.
    expect(draftChange(byId.c, { day: "20", thirteenth: "12" }, "2027-01")).toBeNull();
    for (const bad of [{ amount: "abc" }, { day: "" }, { day: "32" }, { amount: "0,001" }]) expect(feeProblem(draftChange(byId.a, bad, "2027-01")!)).toBeTruthy();
  });
  it("mudança em vários: reajuste, dia e 13º, só de quem tem honorário e sem repetir reajuste recente", () => {
    const base = { rounding: "real" as const, skipRecent: true };
    expect(sweepFees(rows, "2027-01", { ...base, percent: 4.62 })).toEqual([{ clientId: "a", amount: 523 }]);
    // Em fevereiro começa o de "b": é valor novo, fica como está.
    expect(sweepFees(rows, "2027-02", { ...base, percent: 10 })).toEqual([{ clientId: "a", amount: 550 }]);
    expect(sweepFees(rows, "2027-02", { ...base, skipRecent: false, percent: 10 })).toEqual([{ clientId: "a", amount: 550 }, { clientId: "b", amount: 330 }]);
    expect(sweepFees(rows, "2027-02", { ...base, day: 20, thirteenth: null })).toEqual([{ clientId: "a", day: 20, thirteenth: null }, { clientId: "b", day: 20, thirteenth: null }]);
    expect(sweepFees(rows, "2027-02", base)).toEqual([]);
  });
  it("filtros e totais", () => {
    const month = "2026-12";
    const view = (v: Parameters<typeof inFeeView>[1]) => rows.filter((r) => inFeeView(r, v, month)).map((r) => r.clientId);
    expect([view("com"), view("sem"), view("atraso"), view("sem_reajuste")]).toEqual([["a", "b"], ["c"], ["a", "e"], ["a"]]);
    expect(filterFees(rows, { q: "sao joao" }, month).map((r) => r.clientId)).toEqual(["a"]);
    expect(filterFees(rows, { q: "11.222.333" }, month)).toHaveLength(3);
    expect(filterFees(rows, { q: "cliente e", view: "atraso" }, month).map((r) => r.clientId)).toEqual(["e"]);
    expect(feeTotals(rows)).toEqual({ monthly: 500, clients: 1, average: 500, late: { clients: 2, total: 670.5 } });
    // Com reajuste marcado, sai da lista dos que faltam reajustar; marcar só o dia não é reajuste.
    const marked = (c: Partial<FeeChange>) => feeRows([client("a")], [saved(rules[0], change({ clientId: "a", ...c }), "2027-02")], [], { today: TODAY, feeDay: 10 })[0];
    expect([marked({ amount: 550 }), marked({ day: 20 })].map((r) => inFeeView(r, "sem_reajuste", month))).toEqual([false, true]);
    expect(feeTotals([])).toMatchObject({ monthly: 0, average: 0 });
  });
  it("dívida por cliente: quantidade, total, a mais antiga, o que ele avisou que pagou e a última cobrança", () => {
    expect(owedByClient([due("a", "2026-12-01", 1, { told: { at: "", byName: "", denied: true } })], TODAY).get("a")?.told).toBe(0);
    expect(owedByClient(open, TODAY)).toEqual(
      new Map<string, unknown>([
        ["a", { count: 2, total: 580.5, oldest: "2026-11-05", told: 1, charged: { at: "2026-12-10", byName: "Bia", times: 2 } }],
        ["e", { count: 1, total: 90, oldest: "2026-10-05", told: 0 }],
      ]),
    );
  });
});

describe("planilha", () => {
  const clients = [
    client("a", { document: "11222333000181", externalCode: "101", tradeName: "Padaria" }),
    client("b", { document: "52998224725", externalCode: "102", tradeName: "Mercado São José" }),
    client("c", { document: "11444777000161", externalCode: "103", tradeName: "Oficina", legalName: "Repetido" }),
    client("d", { document: "45997418000153", externalCode: "104", tradeName: "Salão", legalName: "Repetido" }),
    client("e", { document: "34028316000103", externalCode: "105", tradeName: "Fechada", status: "inativo" }),
  ];
  const match = (header: string[], ...lines: string[][]) => matchFees(readFeeTable([header, ...lines])!, clients).map((m) => [m.clientId, m.amount, m.day, m.problem]);
  it("acha o cabeçalho, com colunas em qualquer ordem, e pula a linha de total", () => {
    const table = [["Relação de honorários"], [], ["Código", "Razão Social", "Vencimento", "Valor do honorário", "Outra"], ["101", "Padaria Ltda", "10", "1.500,00", "x"], ["", "", "", "1.500,00"], []];
    expect(readFeeTable(table)).toEqual([{ line: 4, document: undefined, code: "101", name: "Padaria Ltda", amount: "1.500,00", day: "10" }]);
    expect(readFeeTable([["Nome", "Telefone"]])).toBeNull();
    expect(readFeeTable([["Valor", "Dia"]])).toBeNull();
  });
  it("cliente pelo documento, pelo código ou pelo nome sem ambiguidade", () => {
    const header = ["CNPJ", "Código", "Nome", "Honorário", "Dia"];
    expect(match(header, ["11.222.333/0001-81", "", "", "1.500,00", "5"], ["", "102", "", "R$ 300", ""], ["", "", "oficina", "250.5", "2027-01-20"])).toEqual([
      ["a", 1500, 5, undefined],
      ["b", 300, undefined, undefined],
      ["c", 250.5, 20, undefined],
    ]);
    expect(match(header, ["", "", "Repetido", "1", ""], ["11.222.333/0001-99", "", "Padaria", "1", ""], ["45.723.174/0001-10", "", "Padaria", "1", ""], ["", "105", "", "1", ""])).toEqual([
      [undefined, undefined, undefined, "Não está em Meus clientes."],
      [undefined, undefined, undefined, "CPF ou CNPJ inválido."],
      [undefined, undefined, undefined, "Não está em Meus clientes."],
      [undefined, undefined, undefined, "Não está em Meus clientes."],
    ]);
  });
  it("nome ou código de dois clientes não escolhe nenhum; o nome igual ao de quem saiu não atrapalha", () => {
    const some = [client("a", { tradeName: "Sol", legalName: "Sol Ltda", externalCode: "7" }), client("b", { tradeName: "Lua", legalName: "Lua Ltda", externalCode: "7" }), client("c", { tradeName: "Mar", legalName: "Mar" }), client("d", { tradeName: "Mar", legalName: "Mar", status: "inativo" })];
    const found = matchFees(readFeeTable([["Código", "Nome", "Valor"], ["7", "", "1"], ["7", "Sol", "1"], ["", "MAR", "1"]])!, some);
    expect(found.map((m) => m.clientId)).toEqual([undefined, "a", "c"]);
  });
  it("valor calculado no Excel entra arredondado; o que daria zero não encerra o honorário", () => {
    expect(match(["Código", "Valor"], ["101", "397,556"], ["102", "0,001"], ["103", "0"], ["104", "1.234,5"])).toEqual([
      ["a", 397.56, undefined, undefined],
      ["b", undefined, undefined, "Valor “0,001” não reconhecido."],
      ["c", 0, undefined, undefined],
      ["d", 1234.5, undefined, undefined],
    ]);
  });
  it("valor, dia e cliente repetido: explica por que a linha não entra", () => {
    const header = ["Código", "Mensalidade", "Dia do vencimento"];
    expect(match(header, ["101", "", "5"], ["101", "abc", "5"], ["101", "10", "40"], ["101", "0", "10/01/2027"], ["101", "10", "5"]).map((m) => m[3])).toEqual([
      "Sem valor.",
      "Valor “abc” não reconhecido.",
      "Dia “40” não reconhecido.",
      undefined,
      "Cliente repetido na planilha: vale a primeira linha.",
    ]);
  });
  it("o modelo que sai volta igual", () => {
    const rows = [
      { document: "11222333000181", name: "Padaria", day: 5, terms: [{ from: "2026-06-01", amount: 1500.5, day: 5 }, { from: "2027-01-01", amount: 1600, day: 7 }] },
      { document: "52998224725", name: "Mercado", day: 10, terms: [] },
    ];
    // Com pontuação: só os números, o Excel mostraria 1,12223E+13 e salvaria assim.
    expect(feeTemplateRows(rows, "2026-12").slice(1).map((r) => r[0])).toEqual(["11.222.333/0001-81", "529.982.247-25"]);
    const back = (month: string) => matchFees(readFeeTable(feeTemplateRows(rows, month))!, clients);
    expect(back("2026-12")).toEqual([
      { line: 2, label: "Padaria", clientId: "a", amount: 1500.5, day: 5 },
      { line: 3, label: "Mercado", clientId: "b", problem: "Sem valor." },
    ]);
    // O reajuste que começa em janeiro não se perde quando a planilha vale de janeiro em diante.
    expect(back("2027-01")[0]).toMatchObject({ amount: 1600, day: 7 });
  });
});
