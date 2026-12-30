/** Financeiro do escritório: repetição, geração, mudanças, situação e totais (src/domain/partners/office-finance.ts). Puro. */
import { describe, expect, it } from "vitest";
import {
  EMPTY_PLAN,
  amountProblem,
  balanceOf,
  categoriesOf,
  changeEntry,
  changeTerms,
  defaultFinanceSettings,
  draftEntry,
  endBefore,
  entriesTable,
  entryText,
  expectedBalance,
  filterEntries,
  financeCalendar,
  followsRule,
  forecastFrom,
  guessCategory,
  inMonthView,
  installmentsOf,
  is13th,
  isFinanceMonth,
  isLate,
  listSums,
  monthTotals,
  newEntryProblem,
  occurrenceOf,
  occurrencesOf,
  planEntries,
  plannedUntil,
  projectedEntries,
  resultByCategory,
  resultByMonth,
  resultPeriods,
  resumeFrom,
  reviseRule,
  ruleLabel,
  sortEntries,
  splitEntryId,
  sumAmounts,
  type EntryChange,
  type EntryFields,
  type EntryPlanInput,
  type EntryRow,
  type FinanceEntry,
  type FinanceRule,
  type NewEntryInput,
  type RuleTerm,
} from "@/domain/partners/office-finance";

const base = { organizationId: "org", createdAt: "", updatedAt: "" };
const TODAY = "2026-12-28"; // segunda-feira
const rule = (over: Partial<FinanceRule> = {}): FinanceRule => ({
  ...base,
  id: "r1",
  officeId: "A",
  kind: "pagar",
  description: "Aluguel",
  category: "aluguel",
  frequency: "mensal",
  start: "2026-12-10",
  terms: [{ from: "2026-12-01", amount: 2500 }],
  ...over,
});
const fee = (over: Partial<FinanceRule> = {}): FinanceRule =>
  rule({ id: "hon__c1", kind: "receber", description: "Honorários", category: "honorarios", clientId: "c1", fee: true, start: "2026-12-01", terms: [{ from: "2026-12-01", amount: 500, day: 10 }], ...over });
const fee13 = (month: number) => fee({ terms: [{ from: "2026-12-01", amount: 500, day: 10, thirteenth: month }] });
const entry = (over: Partial<FinanceEntry> = {}): FinanceEntry => {
  const e: FinanceEntry = { ...base, id: "e1", officeId: "A", kind: "receber", description: "Abertura de empresa", category: "servicos", amount: 100, dueDate: "2026-12-30", dueMonth: "", status: "aberto", open: true, log: [], ...over };
  return { ...e, dueMonth: e.dueDate.slice(0, 7), open: e.status === "aberto", paidMonth: e.paidOn?.slice(0, 7) };
};
const paid = (on: string, over: Partial<FinanceEntry> = {}) => entry({ status: "pago", paidOn: on, paidAmount: over.amount ?? 100, ...over });
const dates = (r: FinanceRule, from: string, to: string) => occurrencesOf(r, from, to).map((o) => o.dueDate);

const plan = (over: Partial<EntryPlanInput> = {}) => planEntries({ today: TODAY, rules: [rule()], activeClients: new Set(["c1"]), entries: [], through: "2027-01-31", feeCompetence: "anterior", ...over });
/** Lançamentos gravados a partir da repetição, desde o primeiro vencimento. */
const saved = (r: FinanceRule, over: Partial<FinanceEntry> = {}): FinanceEntry[] =>
  plan({ rules: [r], since: new Map([[r.id, r.start]]) }).create.map((e) => ({ ...base, ...e, ...over }));

const ctx = { at: "2026-12-28T12:00:00.000Z", today: TODAY, by: { id: "ana", name: "Ana" } };
const run = (e: FinanceEntry, change: EntryChange, extra?: Parameters<typeof changeEntry>[3]) => {
  const r = changeEntry(e, change, ctx, extra);
  if ("error" in r) throw new Error(r.error);
  return r;
};
const refusal = (e: FinanceEntry, change: EntryChange, extra?: Parameters<typeof changeEntry>[3]) => {
  const r = changeEntry(e, change, ctx, extra);
  return "error" in r ? r.error : null;
};
const fields = (e: FinanceEntry, over: Partial<EntryFields> = {}): EntryFields => ({ description: e.description, category: e.category, amount: e.amount, dueDate: e.dueDate, clientId: e.clientId, method: e.method, document: e.document, note: e.note, ...over });

describe("repetição", () => {
  it("mensal ou mais longa mantém o dia; mês sem ele usa o último", () => {
    expect(dates(rule({ start: "2026-12-31" }), "2026-12-01", "2027-04-30")).toEqual(["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(dates(rule({ frequency: "bimestral" }), "2026-01-01", "2027-06-30")).toEqual(["2026-12-10", "2027-02-10", "2027-04-10", "2027-06-10"]);
    expect(dates(rule({ frequency: "trimestral" }), "2027-01-01", "2027-12-31")).toEqual(["2027-03-10", "2027-06-10", "2027-09-10", "2027-12-10"]);
    expect(dates(rule({ frequency: "semestral" }), "2026-12-01", "2027-12-31")).toEqual(["2026-12-10", "2027-06-10", "2027-12-10"]);
    expect(dates(rule({ frequency: "anual", start: "2024-02-29", terms: [{ from: "2024-02-29", amount: 1 }] }), "2024-01-01", "2028-12-31")).toEqual(["2024-02-29", "2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"]);
  });
  it("por dias corridos conta desde o primeiro", () => {
    const from = (frequency: FinanceRule["frequency"]) => dates(rule({ frequency, start: "2026-12-28", terms: [{ from: "2026-12-28", amount: 1 }] }), "2026-12-30", "2027-01-15");
    expect(from("semanal")).toEqual(["2027-01-04", "2027-01-11"]);
    expect(from("quinzenal")).toEqual(["2027-01-12"]);
    expect(from("diaria")).toHaveLength(17);
  });
  it("respeita o fim e o período pedido", () => {
    const r = rule({ until: "2027-02-10" });
    expect(dates(r, "2026-01-01", "2028-12-31")).toEqual(["2026-12-10", "2027-01-10", "2027-02-10"]);
    expect(dates(rule({ until: "2027-02-09" }), "2026-01-01", "2028-12-31")).toEqual(["2026-12-10", "2027-01-10"]);
    expect(dates(r, "2026-12-11", "2027-01-09")).toEqual([]);
    expect(dates(rule({ frequency: "semanal", until: "2026-12-24" }), "2026-01-01", "2028-12-31")).toEqual(["2026-12-10", "2026-12-17", "2026-12-24"]);
  });
  it("usa a condição da data: valor, dia e intervalo sem cobrança", () => {
    const r = fee({ terms: [{ from: "2026-12-01", amount: 500, day: 10 }, { from: "2027-02-01", amount: 0, day: 10 }, { from: "2027-04-01", amount: 600, day: 5 }] });
    expect(occurrencesOf(r, "2026-12-01", "2027-05-31")).toEqual([
      { key: "2026-12", dueDate: "2026-12-10", amount: 500 },
      { key: "2027-01", dueDate: "2027-01-10", amount: 500 },
      { key: "2027-04", dueDate: "2027-04-05", amount: 600 },
      { key: "2027-05", dueDate: "2027-05-05", amount: 600 },
    ]);
  });
  it("13º honorário vence com o do mês", () => {
    const r = fee13(12);
    expect(occurrencesOf(r, "2026-12-01", "2027-01-31").map((o) => o.key)).toEqual(["2026-12", "2026-13", "2027-01"]);
    expect(occurrenceOf(r, "2026-13")).toEqual({ key: "2026-13", dueDate: "2026-12-10", amount: 500 });
    expect(occurrenceOf(fee(), "2026-13")).toBeUndefined();
    expect(occurrenceOf(r, "2025-13")).toBeUndefined();
  });
  it("13º tem data de início, como o valor, e é um por ano", () => {
    const term = (from: string, thirteenth?: number): RuleTerm => ({ from, amount: 500, day: 10, thirteenth });
    const due = (...terms: RuleTerm[]) => occurrencesOf(fee({ start: terms[0].from, terms }), "2026-01-01", "2028-12-31").flatMap((o) => (is13th(o.key) ? [`${o.key} em ${o.dueDate}`] : []));
    // Posto a partir de janeiro: o de dezembro deste ano não é cobrado.
    expect(due(term("2026-06-01"), term("2027-01-01", 12))).toEqual(["2027-13 em 2027-12-10", "2028-13 em 2028-12-10"]);
    // Tirado a partir de janeiro: o de dezembro deste ano continua.
    expect(due(term("2026-06-01", 12), term("2027-01-01"))).toEqual(["2026-13 em 2026-12-10"]);
    // Cobrado em julho, passa para dezembro a partir de agosto: o deste ano já foi.
    const moved = [term("2026-06-01", 7), term("2026-08-01", 12)];
    expect(due(...moved)).toEqual(["2026-13 em 2026-07-10", "2027-13 em 2027-12-10", "2028-13 em 2028-12-10"]);
    expect(occurrenceOf(fee({ start: "2026-06-01", terms: moved }), "2026-13")?.dueDate).toBe("2026-07-10");
    // Sem honorário no mês dele, não há 13º.
    expect(due(term("2026-06-01", 12), { ...term("2026-12-01", 12), amount: 0 }, term("2027-02-01", 12))).toEqual(["2027-13 em 2027-12-10", "2028-13 em 2028-12-10"]);
  });
  it("acha a ocorrência de uma chave só se a repetição a pede", () => {
    expect(occurrenceOf(rule(), "2027-01")?.dueDate).toBe("2027-01-10");
    expect(occurrenceOf(rule({ frequency: "bimestral" }), "2027-01")).toBeUndefined();
    expect(occurrenceOf(rule(), "2026-11")).toBeUndefined();
    expect(occurrenceOf(rule({ frequency: "semanal" }), "2026-12-17")?.key).toBe("2026-12-17");
    expect(occurrenceOf(rule({ frequency: "semanal" }), "2026-12-18")).toBeUndefined();
    expect(occurrenceOf(rule(), "2026-12-10")).toBeUndefined();
  });
  it("lê o id de um lançamento gerado, mesmo com __ no id da repetição", () => {
    expect(splitEntryId("hon__A__123__2027-01")).toEqual({ ruleId: "hon__A__123", key: "2027-01" });
    expect(splitEntryId("hon__A__123__2026-13")).toEqual({ ruleId: "hon__A__123", key: "2026-13" });
    expect(splitEntryId("r1__2026-12-28")).toEqual({ ruleId: "r1", key: "2026-12-28" });
    expect(["hon__A__123", "__2027-01", "abc", "r1__2027-14", "r1__2027-02-30"].map(splitEntryId)).toEqual([null, null, null, null, null]);
  });
  it("o que muda vale dali em diante, no lugar do que estava marcado; o que não muda fica como estava", () => {
    const r = rule({ terms: [{ from: "2026-12-01", amount: 500, day: 10 }, { from: "2027-06-01", amount: 700, day: 10 }] });
    // Só o dia, só o 13º, só o cliente: o reajuste marcado para junho continua.
    expect(changeTerms(r, "2027-02-01", { day: 5 })).toEqual([r.terms[0], { from: "2027-02-01", amount: 500, day: 5 }, { from: "2027-06-01", amount: 700, day: 5 }]);
    expect(changeTerms(r, "2027-06-01", { thirteenth: 12 })).toEqual([r.terms[0], { from: "2027-06-01", amount: 700, day: 10, thirteenth: 12 }]);
    expect(changeTerms(r, "2027-02-01", { as: { clientId: "c2" } }).map((t) => [t.from, t.amount, t.as])).toEqual([
      ["2026-12-01", 500, undefined],
      ["2027-02-01", 500, { description: "Aluguel", category: "aluguel", clientId: "c2" }],
      ["2027-06-01", 700, { description: "Aluguel", category: "aluguel", clientId: "c2" }],
    ]);
    expect(changeTerms(r, "2027-02-01", { amount: 550 })).toEqual([r.terms[0], { from: "2027-02-01", amount: 550, day: 10 }]);
    // Condição igual à de antes não se repete.
    expect(changeTerms(r, "2027-02-01", { amount: 500 })).toEqual([r.terms[0]]);
    expect(changeTerms(r, "2026-12-01", { amount: 1, day: 2 })).toEqual([{ from: "2026-12-01", amount: 1, day: 2 }]);
  });
  it("descreve a repetição", () => {
    expect(ruleLabel(rule(), TODAY)).toBe("Todo mês, dia 10");
    expect(ruleLabel(rule({ frequency: "anual", until: "2030-12-10" }), TODAY)).toBe("Todo ano, dia 10, até 10/12/2030");
    expect(ruleLabel(rule({ frequency: "semanal" }), TODAY)).toBe("Toda semana, desde 10/12/2026");
    expect(ruleLabel(fee({ terms: [{ from: "2026-12-01", amount: 1, day: 10 }, { from: "2027-01-01", amount: 1, day: 15 }] }), "2027-01-02")).toBe("Todo mês, dia 15");
  });
});

describe("geração", () => {
  it("grava até o fim do mês que vem, uma vez só", () => {
    expect([plannedUntil(TODAY), plannedUntil("2027-01-31"), plannedUntil("2027-12-01")]).toEqual(["2027-01-31", "2027-02-28", "2028-01-31"]);
    const created = plan({ since: new Map([["r1", "2026-12-10"]]) }).create;
    expect(created.map((e) => e.id)).toEqual(["r1__2026-12", "r1__2027-01"]);
    expect(created[1]).toMatchObject({ officeId: "A", ruleId: "r1", kind: "pagar", description: "Aluguel", category: "aluguel", amount: 2500, dueDate: "2027-01-10", dueMonth: "2027-01", slotMonth: "2027-01", status: "aberto", open: true });
    expect(plan({ entries: saved(rule()) })).toEqual(EMPTY_PLAN);
  });
  it("sem mudança, não cria o que ficou para trás; com ela, cria desde a data", () => {
    expect(plan().create.map((e) => e.id)).toEqual(["r1__2027-01"]);
    expect(plan({ since: new Map([["r1", "2026-10-01"]]), rules: [rule({ start: "2026-10-05", terms: [{ from: "2026-10-05", amount: 1 }] })] }).create.map((e) => e.dueDate)).toEqual(["2026-10-05", "2026-11-05", "2026-12-05", "2027-01-05"]);
  });
  it("retoma de onde parou, no máximo do mês passado", () => {
    // A varredura rodou ontem: nada para trás. Ficou parada: o que venceu nesse tempo é criado.
    expect(resumeFrom(TODAY, "2027-01-31")).toBe(TODAY);
    expect(resumeFrom(TODAY, "2026-12-15")).toBe("2026-12-16");
    expect(resumeFrom(TODAY, "2026-06-30")).toBe("2026-11-01");
    const stopped = plan({ rules: [rule({ start: "2026-01-10", terms: [{ from: "2026-01-10", amount: 9 }] })], through: "2026-08-31" });
    expect(stopped.create.map((e) => e.dueDate)).toEqual(["2026-11-10", "2026-12-10", "2027-01-10"]);
  });
  it("o que está em aberto acompanha a condição da data dele", () => {
    const entries = saved(rule());
    const changed = rule({ description: "Aluguel da sala 2", terms: [{ from: "2026-12-01", amount: 2500 }, { from: "2027-01-01", amount: 2700, day: 5 }] });
    expect(plan({ rules: [changed], entries }).update.map((e) => [e.id, e.description, e.amount, e.dueDate])).toEqual([
      ["r1__2026-12", "Aluguel da sala 2", 2500, "2026-12-10"],
      ["r1__2027-01", "Aluguel da sala 2", 2700, "2027-01-05"],
    ]);
  });
  it("pago, cancelado e alterado à mão não mudam nem voltam", () => {
    const [a, b] = saved(rule());
    const changed = rule({ terms: [{ from: "2026-12-01", amount: 9999 }] });
    for (const over of [{ status: "pago" as const, open: false }, { status: "cancelado" as const, open: false }, { touched: true }]) {
      expect(plan({ rules: [changed], entries: [{ ...a, ...over }, { ...b, ...over }] })).toEqual(EMPTY_PLAN);
    }
  });
  it("o que o cliente já recebeu com valor não muda, e quem mudou a repetição fica sabendo", () => {
    const [dec, jan] = saved(fee());
    const raised = { rules: [fee({ terms: [{ from: "2026-12-01", amount: 550, day: 10 }] })], since: new Map([["hon__c1", "2026-12-01"]]) };
    for (const mark of [{ charged: { at: "", byName: "Ana", times: 1 } }, { told: { at: "", byName: "Joana" } }, { touched: true }]) {
      const r = plan({ ...raised, entries: [{ ...dec, ...mark }, jan] });
      expect([r.update.map((e) => [e.id, e.amount]), r.kept], JSON.stringify(mark)).toEqual([[[jan.id, 550]], 1]);
    }
    // Uma observação não impede o reajuste. O que a mudança não alcança, ou já estava igual, não conta.
    expect(plan({ ...raised, entries: [{ ...dec, note: "Ligar antes" }, jan] })).toMatchObject({ update: [{ note: "Ligar antes", amount: 550 }, {}], kept: 0 });
    expect(plan({ ...raised, since: new Map([["hon__c1", "2027-01-01"]]), entries: [{ ...dec, touched: true }, jan] }).kept).toBe(0);
    expect(plan({ ...raised, entries: [{ ...dec, touched: true, amount: 550 }, jan] }).kept).toBe(0);
    // Encerrado de dezembro em diante, com o de dezembro já cobrado.
    expect(plan({ ...raised, rules: [fee({ terms: [{ from: "2026-12-01", amount: 0, day: 10 }] })], entries: [{ ...dec, charged: { at: "", byName: "Ana", times: 1 } }, jan] })).toMatchObject({ remove: [jan.id], kept: 1 });
  });
  it("trocar o dia para um que já passou não faz a conta do mês virar atrasada", () => {
    const entries = saved(fee());
    const change = (day: number, amount = 500) => ({ today: "2026-12-08", rules: [fee({ terms: [{ from: "2026-12-01", amount, day }] })], entries, since: new Map([["hon__c1", "2026-12-01"]]) });
    expect(plan(change(5)).update.map((e) => e.dueDate)).toEqual(["2027-01-05"]);
    expect(plan(change(5, 600)).update.map((e) => [e.dueDate, e.amount])).toEqual([["2026-12-10", 600], ["2027-01-05", 600]]);
    expect(plan(change(9)).update.map((e) => e.dueDate)).toEqual(["2026-12-09", "2027-01-09"]);
    // A varredura dos dias seguintes também não mexe nela.
    const after = [entries[0], { ...entries[1], dueDate: "2027-01-05", dueMonth: "2027-01" }];
    expect(plan({ ...change(5), today: "2026-12-09", since: undefined, entries: after })).toEqual(EMPTY_PLAN);
    // Já vencida, pode ir para a frente.
    expect(plan({ ...change(20), today: "2026-12-15" }).update.map((e) => e.dueDate)).toEqual(["2026-12-20", "2027-01-20"]);
  });
  it("o 13º em aberto acompanha a troca do mês", () => {
    const created = plan({ rules: [fee13(1)] }).create.map((e): FinanceEntry => ({ ...base, ...e }));
    const [moved] = plan({ rules: [fee13(2)], entries: created }).update;
    expect(moved).toMatchObject({ id: "hon__c1__2027-13", dueDate: "2027-02-10", dueMonth: "2027-02", slotMonth: "2027-02" });
  });
  it("encerrada: retira o que ainda vai vencer e ninguém tocou; o vencido fica", () => {
    const entries = saved(rule());
    const ended = rule({ until: "2026-12-31" });
    expect(plan({ rules: [ended], entries }).remove).toEqual(["r1__2027-01"]);
    const gone = rule({ until: "2026-12-01" });
    expect(plan({ rules: [gone], entries }).remove).toEqual(["r1__2027-01"]);
    // Encerrada agora, a partir de dezembro: o de dezembro também sai.
    expect(plan({ rules: [gone], entries, since: new Map([["r1", "2026-12-01"]]) }).remove).toEqual(["r1__2026-12", "r1__2027-01"]);
    const marks: Partial<FinanceEntry>[] = [{ note: "x" }, { document: "1" }, { charged: { at: "", byName: "", times: 1 } }, { told: { at: "", byName: "" } }];
    for (const mark of marks) expect(plan({ rules: [ended], entries: entries.map((e) => ({ ...e, ...mark })) }).remove).toEqual([]);
  });
  it("cliente inativo não gera; reativado, volta a gerar dali em diante", () => {
    const entries = saved(fee());
    expect(entries.map((e) => e.id)).toEqual(["hon__c1__2026-12", "hon__c1__2027-01"]);
    const off = plan({ rules: [fee()], entries, activeClients: new Set() });
    expect(off).toEqual({ ...EMPTY_PLAN, remove: ["hon__c1__2027-01"] });
    expect(plan({ rules: [fee()], entries: entries.slice(0, 1) }).create.map((e) => e.id)).toEqual(["hon__c1__2027-01"]);
  });
  it("honorário tem texto e competência próprios, conforme o ajuste", () => {
    const texts = (mode: "anterior" | "atual") => plan({ rules: [fee13(1)], feeCompetence: mode }).create.map((e) => [e.description, e.competence]);
    expect(texts("anterior")).toEqual([["Honorários de 12/2026", "2026-12"], ["13º honorário de 2027", "2027"]]);
    expect(texts("atual")).toEqual([["Honorários de 01/2027", "2027-01"], ["13º honorário de 2027", "2027"]]);
    expect(plan({ rules: [fee()], entries: saved(fee()), feeCompetence: "atual" }).update.map((e) => e.description)).toEqual(["Honorários de 12/2026", "Honorários de 01/2027"]);
  });
  it("o que vem depois é previsão, sem repetir o que alguém já adiantou", () => {
    const p = { rules: [rule(), fee(), fee({ id: "hon__c2", clientId: "c2" })], activeClients: new Set(["c1"]), feeCompetence: "anterior" as const, known: new Set(["r1__2027-02"]) };
    const begin = forecastFrom(TODAY, "2027-01-31");
    expect(begin).toBe("2027-02-01");
    expect(projectedEntries(p, begin, "2027-03-31").map((e) => e.id)).toEqual(["r1__2027-03", "hon__c1__2027-02", "hon__c1__2027-03"]);
    expect(projectedEntries(p, begin, "2027-01-31")).toEqual([]);
  });
  it("antes de a geração rodar, a previsão começa de onde ela vai retomar: nem mais, nem menos", () => {
    // Coberto até novembro e a rotina de dezembro não rodou: o que venceu em dezembro já aparece.
    expect(forecastFrom(TODAY, "2026-11-30")).toBe("2026-12-01");
    // Módulo religado um ano depois: só do mês passado em diante, como a geração fará.
    expect(forecastFrom(TODAY, "2025-12-31")).toBe("2026-11-01");
    expect(forecastFrom(TODAY, "2025-12-31")).toBe(resumeFrom(TODAY, "2025-12-31"));
  });
});

describe("este e os próximos", () => {
  const entries = saved(rule());
  const [dec, jan] = entries;
  const revised = (r: ReturnType<typeof reviseRule>) => {
    if ("error" in r) throw new Error(r.error);
    return r;
  };
  it("valor e dia mudam da ocorrência em diante", () => {
    const r = revised(reviseRule(rule(), "2027-01", fields(jan, { amount: 2700, dueDate: "2027-01-05" })));
    expect(r.terms).toEqual([{ from: "2026-12-01", amount: 2500 }, { from: "2027-01-01", amount: 2700, day: 5 }]);
    expect(dates(r, "2026-12-01", "2027-02-28")).toEqual(["2026-12-10", "2027-01-05", "2027-02-05"]);
  });
  it("mudar só o valor num mês curto não troca o dia 31", () => {
    const r = rule({ start: "2026-12-31" });
    const next = revised(reviseRule(r, "2027-02", { ...fields(dec), amount: 9, dueDate: "2027-02-28" }));
    expect(dates(next, "2027-02-01", "2027-03-31")).toEqual(["2027-02-28", "2027-03-31"]);
  });
  it("texto, categoria e cliente mudam dali em diante; os meses antes dele, gravados ou não, ficam como eram", () => {
    const r = revised(reviseRule(rule({ clientId: "c1" }), "2027-03", fields(jan, { dueDate: "2027-03-10", category: "outras_despesas", clientId: "c2" })));
    expect([r.category, r.clientId]).toEqual(["aluguel", "c1"]);
    const born = plan({ rules: [r], today: "2027-03-01", since: new Map([["r1", "2027-01-01"]]), activeClients: new Set(["c1", "c2"]) }).create;
    expect(born.map((e) => [e.dueMonth, e.category, e.clientId])).toEqual([["2027-01", "aluguel", "c1"], ["2027-02", "aluguel", "c1"], ["2027-03", "outras_despesas", "c2"], ["2027-04", "outras_despesas", "c2"]]);
    // Cada um para quando o cliente dele fica inativo.
    const only = (id: string) => plan({ rules: [r], today: "2027-03-01", since: new Map([["r1", "2027-01-01"]]), activeClients: new Set([id]) }).create.map((e) => e.dueMonth);
    expect([only("c1"), only("c2")]).toEqual([["2027-01", "2027-02"], ["2027-03", "2027-04"]]);
  });
  it("mudar a forma ou o texto não apaga o reajuste já marcado", () => {
    const r = rule({ terms: [{ from: "2026-12-01", amount: 2500 }, { from: "2027-03-01", amount: 2700 }] });
    for (const over of [{ method: "pix" as const }, { description: "Aluguel da sala 12" }, { dueDate: "2027-01-15" }]) {
      const next = revised(reviseRule(r, "2027-01", fields(jan, over)));
      expect(occurrencesOf(next, "2026-12-01", "2027-04-30").map((o) => o.amount), JSON.stringify(over)).toEqual([2500, 2500, 2500, 2700, 2700]);
    }
  });
  it("repetir o vencimento que a conta tinha não é pedir outro dia", () => {
    // O dia passou a ser 5, e a conta de dezembro ficou no dia 10 porque o 5 já tinha passado.
    const r = rule({ terms: [{ from: "2026-12-01", amount: 2500, day: 5 }] });
    const asked = fields(dec, { amount: 2600 });
    expect(revised(reviseRule(r, "2026-12", asked, undefined, "2026-12-10")).terms).toEqual([{ from: "2026-12-01", amount: 2600, day: 5 }]);
    expect(revised(reviseRule(r, "2026-12", asked)).terms).toEqual([{ from: "2026-12-01", amount: 2600, day: 10 }]);
  });
  it("repetição por semana: valor sim, dia não", () => {
    const weekly = rule({ frequency: "semanal" });
    const f = { ...fields(dec), dueDate: "2026-12-17" };
    expect(revised(reviseRule(weekly, "2026-12-17", { ...f, amount: 10 })).terms).toEqual([{ from: "2026-12-01", amount: 2500 }, { from: "2026-12-17", amount: 10 }]);
    expect(reviseRule(weekly, "2026-12-17", { ...f, dueDate: "2026-12-18" })).toEqual({ error: expect.stringContaining("encerre esta e crie outra") });
  });
  it("a conta da semana que cai no dia 13 não é 13º honorário", () => {
    const weekly = rule({ frequency: "semanal", start: "2027-01-06", terms: [{ from: "2027-01-06", amount: 150 }] });
    expect(["2027-01-13", "2026-13"].map(is13th)).toEqual([false, true]);
    expect(revised(reviseRule(weekly, "2027-01-13", fields(dec, { amount: 180, dueDate: "2027-01-13" }))).terms.at(-1)).toEqual({ from: "2027-01-13", amount: 180 });
    expect(revised(endBefore(weekly, "2027-01-13")).until).toBe("2027-01-12");
  });
  it("muda, tira e confere o fim", () => {
    expect(revised(reviseRule(rule({ until: "2027-06-10" }), "2027-01", fields(jan))).until).toBe("2027-06-10");
    expect(revised(reviseRule(rule({ until: "2027-06-10" }), "2027-01", fields(jan), null)).until).toBeUndefined();
    expect(reviseRule(rule(), "2027-01", fields(jan), "2027-01-09")).toEqual({ error: expect.stringContaining("depois deste vencimento") });
  });
  it("recusa outro mês, o 13º, e trocar o cliente do honorário", () => {
    expect(reviseRule(rule(), "2027-01", fields(jan, { dueDate: "2027-02-01" }))).toEqual({ error: expect.stringContaining("mesmo mês") });
    const [f] = saved(fee());
    expect(reviseRule(fee13(12), "2026-13", fields(f))).toEqual({ error: expect.stringContaining("13º") });
    expect(reviseRule(fee(), "2026-12", fields(f, { clientId: "c2" }))).toEqual({ error: expect.stringContaining("não mudam") });
    expect(revised(reviseRule(fee(), "2026-12", fields(f, { description: "Outro nome", amount: 700 })))).toMatchObject({ description: "Honorários", terms: [{ from: "2026-12-01", amount: 700, day: 10 }] });
    expect(reviseRule(rule({ until: "2026-12-31" }), "2027-01", fields(jan))).toEqual({ error: expect.stringContaining("não chega") });
  });
  it("encerra antes da ocorrência; o honorário fica sem valor", () => {
    expect(dates(revised(endBefore(rule(), "2027-01")), "2026-01-01", "2028-01-01")).toEqual(["2026-12-10"]);
    expect(dates(revised(endBefore(rule({ frequency: "semanal" }), "2026-12-24")), "2026-01-01", "2028-01-01")).toEqual(["2026-12-10", "2026-12-17"]);
    const ended = revised(endBefore(fee(), "2027-01"));
    expect([ended.until, ended.terms]).toEqual([undefined, [{ from: "2026-12-01", amount: 500, day: 10 }, { from: "2027-01-01", amount: 0, day: 10 }]]);
    expect(endBefore(fee13(12), "2026-13")).toEqual({ error: expect.stringContaining("13º") });
  });
});

describe("conta reaberta", () => {
  it("só acompanha a repetição se ela ainda a daria do jeito que está", () => {
    const r = rule({ clientId: "c1" });
    const [dec, jan] = saved(r);
    const now = { today: TODAY, activeClients: new Set(["c1", "c2"]), feeCompetence: "anterior" as const };
    expect(followsRule(jan, r, now)).toBe(true);
    // A baixa pode ter trocado a forma: não é mudança da conta.
    expect(followsRule({ ...jan, method: "pix" }, r, now)).toBe(true);
    // A repetição passou a outro cliente depois dela: a de dezembro continua sendo de quem era.
    const passed = { ...r, terms: changeTerms(r, "2027-01-01", { as: { clientId: "c2" } }) };
    expect([followsRule(dec, passed, now), followsRule(jan, passed, now)]).toEqual([true, false]);
    // Acabou, sumiu, o valor é outro ou o cliente saiu: fica como está.
    expect(followsRule(jan, endBefore(r, "2027-01") as FinanceRule, now)).toBe(false);
    expect(followsRule(jan, undefined, now)).toBe(false);
    expect(followsRule({ ...jan, amount: 450 }, r, now)).toBe(false);
    expect(followsRule(jan, r, { ...now, activeClients: new Set() })).toBe(false);
  });
});

describe("cadastro", () => {
  const input = (over: Partial<NewEntryInput> = {}): NewEntryInput => ({ kind: "pagar", description: "Internet", category: "contas", amount: 120, dueDate: "2027-01-10", ...over });
  const problem = (over: Partial<NewEntryInput>) => newEntryProblem(input(over), TODAY);
  it("confere os campos com as mensagens do formulário", () => {
    expect(problem({})).toBeNull();
    expect(problem({ description: " " })).toBe("Informe a descrição.");
    expect(problem({ description: "x".repeat(256) })).toContain("255");
    expect(problem({ category: "honorarios" })).toBe("Escolha a categoria.");
    expect(problem({ dueDate: "" })).toBe("Informe uma data válida.");
    expect(problem({ dueDate: "3027-01-10" })).toBe("Confira o ano: 3027.");
    expect(problem({ document: "x".repeat(51) })).toContain("50");
    expect(problem({ note: "x".repeat(1001) })).toContain("1000");
  });
  it("valor de R$ 0,01 ao limite, com 2 casas", () => {
    expect([0, -1, NaN, 0.001].map((v) => amountProblem(v))).toEqual(Array(4).fill("Informe um valor a partir de R$ 0,01."));
    expect([0.01, 1.1, 2.29, 1234.56, 999_999_999.99].map((v) => amountProblem(v))).toEqual(Array(5).fill(null));
    expect(amountProblem(1e9)).toContain("máximo");
    expect(amountProblem(1.005)).toContain("2 casas");
  });
  it("repetir ou parcelar, com fim e quantidade válidos", () => {
    const installments = { count: 12, mode: "total" as const, every: "mensal" as const };
    expect(problem({ repeat: { frequency: "mensal" }, installments })).toBe("Escolha entre repetir e parcelar.");
    expect(problem({ repeat: { frequency: "mensal", until: "2027-01-10" } })).toBe("A repetição deve terminar depois do primeiro vencimento.");
    expect(problem({ repeat: { frequency: "mensal", until: "2027-01-11" } })).toBeNull();
    expect(problem({ repeat: { frequency: "mensal" }, dueDate: "2025-11-30" })).toContain("12 meses atrás");
    expect(problem({ repeat: { frequency: "mensal" }, dueDate: "2025-12-01" })).toBeNull();
    for (const count of [1, 61, 2.5]) expect(problem({ installments: { ...installments, count } })).toBe("Use de 2 a 60 parcelas.");
    expect(problem({ installments, amount: 0.11 })).toContain("pequeno demais");
    expect(problem({ installments: { ...installments, mode: "parcela" }, amount: 100_000_000 })).toContain("passa de");
    expect(problem({ paidOn: "2026-12-29" })).toBe("A data da baixa não pode ser no futuro.");
    expect(problem({ paidOn: TODAY })).toBeNull();
  });
  it("parcelas: divide o total com o centavo na última, ou repete o valor", () => {
    expect(installmentsOf(100, "2027-01-31", { count: 3, mode: "total", every: "mensal" })).toEqual([
      { n: 1, dueDate: "2027-01-31", amount: 33.33 },
      { n: 2, dueDate: "2027-02-28", amount: 33.33 },
      { n: 3, dueDate: "2027-03-31", amount: 33.34 },
    ]);
    const each = installmentsOf(19.9, "2027-01-04", { count: 60, mode: "parcela", every: "quinzenal" });
    expect([each.length, each[1].dueDate, sumAmounts(each.map((p) => p.amount))]).toEqual([60, "2027-01-19", 1194]);
    for (const total of [0.6, 999_999_999.99, 1234.57]) expect(sumAmounts(installmentsOf(total, TODAY, { count: 60, mode: "total", every: "mensal" }).map((p) => p.amount))).toBe(total);
  });
});

describe("mudanças", () => {
  it("baixa cheia, com data, forma e quem", () => {
    const { entry: e } = run(entry(), { kind: "baixar", on: "2026-12-27", method: "pix" });
    expect(e).toMatchObject({ status: "pago", open: false, paidOn: "2026-12-27", paidMonth: "2026-12", paidAmount: 100, method: "pix", closedByName: "Ana", updatedBy: "ana" });
    expect(e.log.at(-1)?.text).toMatch(/^Recebido em 27\/12\/2026: R\$\s100,00, pix$/);
    expect(refusal(e, { kind: "baixar", on: TODAY })).toBe("Este lançamento já foi recebido.");
    expect(refusal(entry(), { kind: "baixar", on: "2026-12-29" })).toBe("A data da baixa não pode ser no futuro.");
    expect(refusal(entry({ status: "cancelado" }), { kind: "baixar", on: TODAY })).toBe("Este lançamento foi cancelado.");
  });
  it("a mais ou a menos: guarda o valor de verdade e pergunta pelo que falta", () => {
    expect(run(entry(), { kind: "baixar", on: TODAY, amount: 110 }).entry).toMatchObject({ amount: 100, paidAmount: 110 });
    expect(refusal(entry(), { kind: "baixar", on: TODAY, amount: 60 })).toMatch(/R\$\s40,00 que faltam/);
    const done = run(entry(), { kind: "baixar", on: TODAY, amount: 60, rest: "nada" });
    expect([done.entry.amount, done.entry.paidAmount, done.rest]).toEqual([100, 60, undefined]);
    expect(done.entry.log.at(-1)?.text).toMatch(/R\$\s40,00 a menos que o previsto$/);
  });
  it("baixa parcial separa o restante, e reabrir junta de volta", () => {
    const e = entry({ clientId: "c1", ruleId: "hon__c1", slotMonth: "2026-12", competence: "2026-11", note: "obs" });
    const part = run(e, { kind: "baixar", on: TODAY, amount: 60, rest: "aberto" }, { restId: "e2" });
    expect(part.entry).toMatchObject({ amount: 60, paidAmount: 60, restId: "e2", status: "pago" });
    expect(part.rest).toMatchObject({ id: "e2", amount: 40, dueDate: e.dueDate, competence: "2026-11", clientId: "c1", restOf: "e1", touched: true, open: true, note: "obs" });
    // Avulso: a repetição não o altera nem cria outro no lugar.
    expect([part.rest?.ruleId, part.rest?.slotMonth]).toEqual([undefined, undefined]);
    const rest = { ...base, ...part.rest! };
    const back = run(part.entry, { kind: "reabrir" }, { rest });
    expect(back.entry).toMatchObject({ status: "aberto", open: true, amount: 100, paidAmount: undefined, paidOn: undefined, restId: undefined });
    expect(back.dropRest).toBe("e2");
    expect(refusal(part.entry, { kind: "reabrir" }, { rest: { ...rest, status: "pago", open: false } })).toContain("Reabra aquele antes");
    expect(refusal(part.entry, { kind: "reabrir" })).toContain("Reabra aquele antes");
  });
  it("cancela com motivo e reabre; não cancela o que foi pago", () => {
    const { entry: e } = run(entry(), { kind: "cancelar", reason: " Acordo " });
    expect(e).toMatchObject({ status: "cancelado", open: false, cancelReason: "Acordo" });
    expect(run(e, { kind: "reabrir" }).entry).toMatchObject({ status: "aberto", open: true, cancelReason: undefined, closedAt: undefined });
    expect(refusal(e, { kind: "cancelar" })).toBe("Este lançamento já foi cancelado.");
    expect(refusal(paid(TODAY), { kind: "cancelar" })).toContain("Reabra antes");
    expect(refusal(entry(), { kind: "reabrir" })).toBe("Este lançamento já está em aberto.");
  });
  it("editar marca o lançamento só quando muda o que a repetição daria", () => {
    const edit = (over: Partial<EntryFields>, e = entry()) => run(e, { kind: "editar", fields: fields(e, over) }).entry;
    expect(edit({ note: "Ligar antes", document: "NF 12" })).toMatchObject({ note: "Ligar antes", document: "NF 12", touched: undefined });
    const changed = edit({ amount: 90, dueDate: "2027-01-05" });
    expect(changed).toMatchObject({ amount: 90, dueDate: "2027-01-05", dueMonth: "2027-01", touched: true });
    expect(changed.log.at(-1)?.text).toMatch(/^Mudou valor de R\$\s100,00 para R\$\s90,00 e vencimento de 30\/12\/2026 para 05\/01\/2027$/);
    const same = entry();
    expect(edit({}, same)).toBe(same);
    expect(edit({ note: "" }, entry({ note: "x" })).note).toBeUndefined();
  });
  it("trocar o cliente leva embora o aviso de pagamento e a cobrança, que eram do outro", () => {
    const e = entry({ clientId: "c1", told: { at: ctx.at, byName: "Joana" }, charged: { at: ctx.at, byName: "Ana", times: 2 } });
    const { entry: moved } = run(e, { kind: "editar", fields: fields(e, { clientId: "c2" }) });
    expect([moved.clientId, moved.told, moved.charged]).toEqual(["c2", undefined, undefined]);
    expect(run(e, { kind: "editar", fields: fields(e, { amount: 90 }) }).entry).toMatchObject({ clientId: "c1", told: e.told, charged: e.charged });
  });
  it("encerrado: corrige o texto, não o valor nem o vencimento", () => {
    const e = paid(TODAY);
    expect(run(e, { kind: "editar", fields: fields(e, { category: "honorarios", description: "Consulta" }) }).entry).toMatchObject({ category: "honorarios", description: "Consulta", status: "pago" });
    expect(refusal(e, { kind: "editar", fields: fields(e, { amount: 1 }) })).toContain("Reabra antes");
  });
  it("cobrança e aviso do cliente só no que está em aberto e a receber", () => {
    const { entry: once } = run(entry(), { kind: "cobrar" });
    expect(run(once, { kind: "cobrar" }).entry.charged).toEqual({ at: ctx.at, byName: "Ana", times: 2 });
    const { entry: told } = run(entry(), { kind: "avisar", paid: true });
    expect([told.told, told.open]).toEqual([{ at: ctx.at, byName: "Ana" }, true]);
    // Avisar de novo, ao mandar o comprovante, não muda nada.
    expect(run(told, { kind: "avisar", paid: true }).entry).toBe(told);
    expect(run(told, { kind: "avisar", paid: false }).entry.told).toBeUndefined();
    const { entry: denied } = run(told, { kind: "negar_aviso" });
    expect(denied.told).toMatchObject({ denied: true });
    expect(run(denied, { kind: "avisar", paid: true }).entry.told).toEqual({ at: ctx.at, byName: "Ana" });
    expect(refusal(denied, { kind: "negar_aviso" })).toContain("Não há aviso");
    expect(run(told, { kind: "baixar", on: TODAY }).entry.told).toBeUndefined();
    for (const e of [entry({ kind: "pagar", category: "contas" }), paid(TODAY)]) for (const kind of ["cobrar", "avisar"] as const) expect(refusal(e, kind === "cobrar" ? { kind } : { kind, paid: true })).not.toBeNull();
  });
  it("guarda só as últimas mudanças", () => {
    const e = entry({ log: Array.from({ length: 40 }, (_, i) => ({ at: "", byName: "", text: String(i) })) });
    const { log } = run(e, { kind: "cobrar" }).entry;
    expect([log.length, log[0].text, log[39].text]).toEqual([40, "1", "Mandou a cobrança"]);
  });
});

describe("situação", () => {
  it("vencimento em fim de semana ou feriado vale até o dia útil seguinte", () => {
    const sat = entry({ dueDate: "2026-12-26" });
    expect(isLate(sat, TODAY)).toBe(false);
    expect(entryText(sat, TODAY)).toBe("Vence hoje");
    expect(isLate(sat, "2026-12-29")).toBe(true);
    expect(entryText(sat, "2026-12-29")).toBe("Atrasado há 3 dias");
    expect(entryText(entry({ dueDate: "2027-01-01" }), "2027-01-02")).toBe("Vence em 2 dias");
  });
  it("texto do prazo", () => {
    const text = (dueDate: string) => entryText(entry({ dueDate }), TODAY);
    expect(["2026-12-24", TODAY, "2026-12-29", "2027-01-04", "2027-01-05"].map(text)).toEqual(["Atrasado há 4 dias", "Vence hoje", "Vence amanhã", "Vence em 7 dias", "Vence em 05/01/2027"]);
    expect(entryText(entry({ dueDate: "2026-12-28" }), "2026-12-29")).toBe("Atrasado há 1 dia");
    expect([entryText(paid("2026-12-20"), TODAY), entryText(paid("2026-12-20", { kind: "pagar" }), TODAY), entryText(entry({ status: "cancelado" }), TODAY)]).toEqual(["Recebido em 20/12/2026", "Pago em 20/12/2026", "Cancelado"]);
  });
  it("a tela do mês: o que vence nele, os atrasados no mês corrente, e os pagos pelo dia da baixa", () => {
    const list = {
      old: entry({ dueDate: "2026-10-10" }),
      now: entry({ dueDate: "2026-12-30" }),
      next: entry({ dueDate: "2027-01-02" }),
      far: entry({ dueDate: "2027-01-20" }),
      paidNow: paid("2026-12-05", { dueDate: "2026-11-10" }),
      paidBefore: paid("2026-11-05", { dueDate: "2026-12-10" }),
      off: entry({ status: "cancelado", dueDate: "2026-12-10" }),
      told: entry({ dueDate: "2027-03-10", told: { at: "", byName: "Joana" } }),
      denied: entry({ dueDate: "2027-03-10", told: { at: "", byName: "Joana", denied: true } }),
    };
    const view = (month: string, situation?: Parameters<typeof inMonthView>[3]) => Object.entries(list).flatMap(([k, e]) => (inMonthView(e, month, TODAY, situation) ? [k] : []));
    expect(view("2026-12")).toEqual(["old", "now", "paidBefore"]);
    expect(view("2027-01")).toEqual(["next", "far"]);
    expect(view("2026-10")).toEqual(["old"]);
    expect(view("2026-12", "pago")).toEqual(["paidNow"]);
    expect(view("2026-12", "vencido")).toEqual(["old"]);
    expect(view("2026-12", "semana")).toEqual(["now", "next"]);
    expect(view("2026-12", "aberto")).toEqual(["old", "now"]);
    expect(view("2026-12", "cancelado")).toEqual(["off"]);
    expect(view("2026-12", "hoje")).toEqual([]);
    // O pagamento avisado aparece onde quer que vença, até alguém conferir.
    expect(view("2026-12", "avisado")).toEqual(["told"]);
  });
  it("busca por texto, cliente, documento, categoria e valor", () => {
    const rows: EntryRow[] = [entry({ id: "1", description: "Abertura", clientId: "c1" }), entry({ id: "2", description: "Energia", kind: "pagar", category: "contas", amount: 1250, document: "NF-77" })];
    rows[0].clientName = "Padaria São João";
    const ids = (f: Parameters<typeof filterEntries>[1]) => filterEntries(rows, f).map((r) => r.id);
    expect([ids({ q: "sao joao" }), ids({ q: "nf77" }), ids({ q: "agua, luz" }), ids({ q: "1.250,00" }), ids({ q: "1250" }), ids({ q: "zzz" })]).toEqual([["1"], ["2"], ["2"], ["2"], ["2"], []]);
    expect([ids({ kind: "pagar" }), ids({ category: "servicos" }), ids({ clientId: "c1" }), ids({})]).toEqual([["2"], ["1"], ["1"], ["1", "2"]]);
  });
  it("em aberto primeiro, do mais antigo; depois os pagos, do mais recente", () => {
    const rows = [paid("2026-12-01", { id: "p1" }), entry({ id: "b", dueDate: "2026-12-30" }), paid("2026-12-09", { id: "p2" }), entry({ id: "a", dueDate: "2026-12-10" })];
    expect(sortEntries(rows).map((r) => r.id)).toEqual(["a", "b", "p2", "p1"]);
  });
});

describe("totais", () => {
  const entries = [
    paid("2026-12-05", { id: "1", amount: 500, category: "honorarios", dueDate: "2026-12-10", paidAmount: 480 }),
    entry({ id: "2", amount: 300.1, category: "honorarios", dueDate: "2026-12-20" }),
    entry({ id: "3", kind: "pagar", category: "aluguel", amount: 200.2, dueDate: "2026-12-15" }),
    paid("2026-12-07", { id: "4", kind: "pagar", category: "lucros", amount: 1000, dueDate: "2026-12-07" }),
    paid("2026-12-08", { id: "5", amount: 90, dueDate: "2026-11-10" }),
    entry({ id: "6", status: "cancelado", amount: 999, dueDate: "2026-12-10" }),
    entry({ id: "7", amount: 50, dueDate: "2027-01-10" }),
  ];
  it("mês: previsto e realizado separados, sem cancelados nem o que é dos sócios", () => {
    expect(monthTotals(entries, "2026-12")).toEqual({
      receber: { total: 780.1, paid: 480, open: 300.1, count: 2 },
      pagar: { total: 200.2, paid: 0, open: 200.2, count: 1 },
      profit: 579.9,
      cashIn: 570,
      cashOut: 1000,
    });
  });
  it("saldo previsto soma só o que está em aberto até o dia", () => {
    expect(expectedBalance(1000, entries, "2026-12-31")).toBe(1099.9);
    expect(expectedBalance(1000, entries, "2027-01-31")).toBe(1149.9);
  });
  it("calendário por dia", () => {
    const days = financeCalendar(entries, "2026-12", TODAY);
    expect(days).toHaveLength(31);
    expect(days[14]).toEqual({ day: "2026-12-15", count: 1, income: 0, expense: 200.2, late: 1 });
    expect(days[9]).toEqual({ day: "2026-12-10", count: 1, income: 480, expense: 0, late: 0 });
  });
  it("resultado por mês, pelo caixa ou pelo vencimento", () => {
    const months = ["2026-11", "2026-12", "2027-01"];
    expect(resultByMonth(entries, months, "caixa")).toEqual([
      { month: "2026-11", income: 0, expense: 0, profit: 0 },
      { month: "2026-12", income: 570, expense: 0, profit: 570 },
      { month: "2027-01", income: 0, expense: 0, profit: 0 },
    ]);
    expect(resultByMonth(entries, months, "vencimento").map((m) => [m.income, m.expense, m.profit])).toEqual([[90, 0, 90], [780.1, 200.2, 579.9], [50, 0, 50]]);
  });
  it("resultado por categoria, da maior para a menor, com a margem", () => {
    const r = resultByCategory(entries, ["2026-11", "2026-12"], "vencimento");
    expect([r.income, r.expense, r.profit]).toEqual([870.1, 200.2, 669.9]);
    expect(r.margin).toBeCloseTo(0.77, 2);
    expect(r.lines.receber.map((l) => [l.category, l.total])).toEqual([["honorarios", 780.1], ["servicos", 90]]);
    expect(r.lines.pagar).toEqual([{ category: "aluguel", total: 200.2, share: 20020 / 87010 }]);
    expect(resultByCategory([], ["2026-12"], "caixa")).toMatchObject({ income: 0, margin: null });
  });
  it("cada tipo tem suas categorias; aporte, empréstimo e lucro ficam fora do resultado", () => {
    expect(categoriesOf("receber").filter((c) => c.outside).map((c) => c.key)).toEqual(["aportes", "emprestimos"]);
    expect(categoriesOf("pagar").filter((c) => c.outside).map((c) => c.key)).toEqual(["lucros", "amortizacoes"]);
  });
  it("ajustes de fábrica", () => {
    expect(defaultFinanceSettings("A", TODAY)).toEqual({ officeId: "A", opening: { date: TODAY, amount: 0 }, feeCompetence: "anterior", feeDay: 10, inApp: true, through: "2027-01-31" });
  });
  it("lançamento novo de uma repetição nasce em aberto", () => {
    expect(draftEntry(rule({ method: "boleto" }), { key: "2027-01", dueDate: "2027-01-10", amount: 1 }, "atual")).toMatchObject({ id: "r1__2027-01", method: "boleto", status: "aberto", log: [] });
  });
});

describe("telas", () => {
  it("a descrição sugere a categoria do tipo certo; sem palavra conhecida, nenhuma", () => {
    const guess = (kind: "receber" | "pagar", texts: string[]) => texts.map((t) => guessCategory(kind, t));
    expect(guess("pagar", ["Aluguel da sala", "Conta de LUZ", "DAS de novembro", "das 11/2026", "Salário da recepção", "Licença do sistema fiscal", "Tarifa bancária", "Pró-labore"])).toEqual(["aluguel", "contas", "impostos", "impostos", "pessoal", "sistemas", "bancos", "pro_labore"]);
    expect(guess("receber", ["Abertura de empresa", "Honorários de dezembro", "Empréstimo do banco"])).toEqual(["servicos", "honorarios", "emprestimos"]);
    // "das" no meio da frase é preposição, e "luz" não é o começo de "Luzia".
    expect(guess("pagar", ["Compra das cadeiras", "Lista das canetas", "Reforma com Luzia", ""])).toEqual(["material", undefined, undefined, undefined]);
    expect(guess("pagar", ["Empréstimo do banco"])).toEqual(["amortizacoes"]);
  });
  it("soma da lista e saldo: vale o que entrou de verdade; em aberto, o previsto", () => {
    const rows = [entry({ status: "pago", open: false, paidAmount: 90, paidOn: TODAY }), entry({ amount: 10.1 }), entry({ kind: "pagar", amount: 0.2 }), entry({ kind: "pagar", amount: 0.1 })];
    expect(listSums(rows)).toEqual({ receber: 100.1, pagar: 0.3 });
    expect(balanceOf({ amount: 1000 }, [{ kind: "receber", total: 0.1 }, { kind: "receber", total: 0.2 }, { kind: "pagar", total: 500 }])).toBe(500.3);
  });
  it("meses que a tela abre e períodos do resultado", () => {
    expect(["2026-12", "2016-12", "2036-12", "2016-11", "2037-01", "2026-13", ""].map((m) => isFinanceMonth(m, TODAY))).toEqual([true, true, true, false, false, false, false]);
    const periods = resultPeriods(TODAY);
    expect(periods.map((p) => [p.key, p.months[0], p.months[11], p.months.length])).toEqual([
      ["ultimos", "2026-01", "2026-12", 12],
      ["proximos", "2026-12", "2027-11", 12],
      ["2026", "2026-01", "2026-12", 12],
      ["2025", "2025-01", "2025-12", 12],
      ["2024", "2024-01", "2024-12", 12],
    ]);
  });
  it("planilha: uma linha por lançamento, com valores em reais e a situação do dia", () => {
    const [head, ...rows] = entriesTable(
      [
        { ...entry({ description: "Mesa", kind: "pagar", category: "material", amount: 1234.5, dueDate: "2026-12-20", installment: { group: "g", n: 2, of: 3 }, document: "NF 10", note: "Loja" }), clientName: undefined },
        { ...entry({ status: "pago", open: false, competence: "2026-11", paidOn: "2026-12-21", paidAmount: 90, method: "pix" }), clientName: "Padaria" },
        { ...entry({ status: "cancelado", open: false }) },
      ],
      TODAY,
    );
    expect(rows.every((r) => r.length === head.length)).toBe(true);
    expect(rows[0]).toEqual(["Despesa", "Mesa (2/3)", "", "Material e equipamentos", "", "20/12/2026", "1234,50", "Atrasado", "", "", "", "NF 10", "Loja"]);
    expect(rows[1]).toEqual(["Receita", "Abertura de empresa", "Padaria", "Serviços avulsos", "11/2026", "30/12/2026", "100,00", "Recebido", "21/12/2026", "90,00", "Pix", "", ""]);
    expect(rows[2][7]).toBe("Cancelado");
  });
});
