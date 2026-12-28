/** Relatórios por e-mail do escritório (seção 8.3): quando saem, o que dizem a cada pessoa, o e-mail e o envio em lote. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildReport,
  isReportDay,
  nextSendDay,
  reportHasSource,
  reportPeriod,
  reportsToSend,
  sendIsPending,
  sendStatusAt,
  withSend,
  type ReportData,
  type ReportFinance,
  type ReportKind,
  type ReportReader,
  type ReportSend,
} from "@/domain/partners/office-reports";
import type { TaskRow } from "@/domain/partners/office-tasks";
import { sendEmails } from "@/server/integrations/providers";
import { reportEmail } from "@/server/partners/report-email";

/** Segunda-feira útil; 01/01/2027 é sexta, feriado. */
const MONDAY = "2026-12-28";
const NOW = new Date(`${MONDAY}T09:00:00Z`);

let seq = 0;
const task = (dueDate: string, over: Partial<TaskRow> = {}): TaskRow => {
  const holderId = "holderId" in over ? over.holderId : "bia";
  const status = over.status ?? "a_fazer";
  return { id: `t${++seq}`, organizationId: "org", createdAt: "", updatedAt: "", officeId: "A", title: "DAS", department: "fiscal", dueDate, goalDate: dueDate, dueMonth: dueDate.slice(0, 7), status, open: status === "a_fazer", steps: [], log: [], assigneeId: holderId, ...over, holderId };
};
const done = (dueDate: string, closedOn: string, over: Partial<TaskRow> = {}) => task(dueDate, { status: "concluida", closedOn, ...over });
const data = (over: Partial<ReportData> = {}): ReportData => ({ officeName: "Contábil Alfa", people: new Map([["ana", "Ana Souza"], ["bia", "Bia Lima"]]), tasks: [], certificates: [], licenses: [], commissions: [], ...over });
const boss: ReportReader = { id: "ana", tasks: "escritorio", team: true, certificates: true, licenses: true, commissions: true, finance: true };
const operator: ReportReader = { ...boss, id: "bia", tasks: "proprias", team: false, finance: false };
const viewer: ReportReader = { ...boss, id: "caio", team: false, finance: false };
const report = (kind: ReportKind, d: ReportData, reader = boss, today = MONDAY) => buildReport(kind, today, d, reader);
const titles = (r: ReturnType<typeof report>) => r?.sections.map((s) => s.title);
const lines = (r: ReturnType<typeof report>, title: string) => r?.sections.find((s) => s.title === title)?.lines;

describe("quando sai", () => {
  it("período do dia vai até a véspera do próximo dia útil", () => {
    expect(reportPeriod("dia", MONDAY)).toEqual({ day: MONDAY, key: MONDAY, ahead: { from: MONDAY, to: MONDAY } });
    // Quinta, véspera de Natal (sexta): cobre o feriado e o fim de semana.
    expect(reportPeriod("dia", "2026-12-24").ahead).toEqual({ from: "2026-12-24", to: "2026-12-27" });
    // No sábado, a prévia mostra o que sai no próximo dia útil: o dia, a semana e o mês seguintes.
    expect([reportPeriod("dia", "2026-12-26").key, reportPeriod("semana", "2026-12-26").key, reportPeriod("mes", "2027-01-30").key]).toEqual([MONDAY, MONDAY, "2027-01"]);
  });

  it("a semana vai de segunda a domingo e o mês fecha o anterior", () => {
    expect(reportPeriod("semana", "2026-12-30")).toEqual({ day: "2026-12-30", key: MONDAY, ahead: { from: "2026-12-30", to: "2027-01-03" }, back: { from: "2026-12-21", to: "2026-12-27" } });
    expect(reportPeriod("mes", "2027-01-04")).toEqual({ day: "2027-01-04", key: "2026-12", ahead: { from: "2027-01-04", to: "2027-01-31" }, back: { from: "2026-12-01", to: "2026-12-31" } });
    expect(reportPeriod("mes", "2027-03-01").back).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });

  it("sai só em dia útil, no primeiro do período, com folga para recuperar uma falha", () => {
    const days = (kind: ReportKind, list: string[]) => list.filter((d) => isReportDay(kind, d));
    expect(days("dia", ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", MONDAY])).toEqual(["2026-12-24", MONDAY]);
    // Carnaval de 2027: segunda 08 e terça 09 sem expediente; a semana começa na quarta.
    expect(days("semana", ["2027-02-08", "2027-02-09", "2027-02-10", "2027-02-11", "2027-02-12", "2027-02-13"])).toEqual(["2027-02-10", "2027-02-11", "2027-02-12"]);
    expect(days("semana", [MONDAY, "2026-12-30", "2026-12-31"])).toEqual([MONDAY, "2026-12-30"]);
    expect(days("mes", ["2027-01-01", "2027-01-02", "2027-01-04", "2027-01-08", "2027-01-11"])).toEqual(["2027-01-04", "2027-01-08"]);
  });

});

describe("envios de cada pessoa", () => {
  const sent = (period: string, at = NOW.toISOString()): ReportSend[] => [{ period, at, status: "enviado", attempts: 1 }];
  const kinds = (list: { kind: ReportKind; sends: ReportSend[] }[], today: string) => reportsToSend(list, today, new Date(`${today}T09:00:00Z`)).map((s) => s.kind);

  it("um envio por período; no dia do semanal, o do dia não vai", () => {
    const all = [{ kind: "dia" as const, sends: [] }, { kind: "semana" as const, sends: [] }, { kind: "mes" as const, sends: [] }];
    expect(kinds(all, MONDAY)).toEqual(["semana"]);
    // Primeiro dia útil do mês numa segunda: o da semana e o do mês.
    expect(kinds(all, "2027-01-04")).toEqual(["semana", "mes"]);
    expect(kinds([all[0]], MONDAY)).toEqual(["dia"]);
    // O semanal já saiu hoje: rodar de novo não manda o do dia.
    expect(kinds([all[0], { kind: "semana", sends: sent(MONDAY) }], MONDAY)).toEqual([]);
    // Na terça, com o semanal entregue na segunda, volta o do dia.
    expect(kinds([all[0], { kind: "semana", sends: sent(MONDAY) }], "2026-12-29")).toEqual(["dia"]);
    expect(kinds([{ kind: "dia", sends: sent(MONDAY) }], MONDAY)).toEqual([]);
  });

  it("próximo envio: a data que a tela promete é a do envio", () => {
    const day = (kind: ReportKind) => ({ kind, sends: [] as ReportSend[] });
    // Nunca enviado: sexta → segunda; ligado na terça, o da semana ainda sai na quarta; o do mês, no primeiro dia útil.
    expect([nextSendDay("dia", [], "2027-01-08"), nextSendDay("semana", [], "2027-01-12"), nextSendDay("semana", [], "2027-01-13"), nextSendDay("mes", [], "2027-01-02"), nextSendDay("mes", [], "2027-01-08")]).toEqual(["2027-01-11", "2027-01-13", "2027-01-18", "2027-01-04", "2027-02-01"]);
    // O da semana já saiu: só na próxima (e, no Carnaval, na quarta).
    expect(nextSendDay("semana", [{ kind: "semana", sends: sent("2027-01-11", "2027-01-11T09:00:00Z") }], "2027-01-12")).toBe("2027-01-18");
    expect(nextSendDay("semana", [], "2027-02-05")).toBe("2027-02-10");
    // Quem recebe os dois: segunda vai o da semana; o do dia, na terça.
    expect([nextSendDay("semana", [day("dia"), day("semana")], "2027-01-08"), nextSendDay("dia", [day("dia"), day("semana")], "2027-01-08")]).toEqual(["2027-01-11", "2027-01-12"]);
  });

  it("falha tenta até três vezes; envio interrompido volta depois de uma hora", () => {
    const step = (sends: ReportSend[], status: ReportSend["status"], error?: string) => withSend(sends, "p1", status, NOW.toISOString(), error);
    let sends = step(step([], "enviando"), "falhou", "HTTP 500");
    expect(sends).toEqual([{ period: "p1", at: NOW.toISOString(), status: "falhou", attempts: 1, error: "HTTP 500" }]);
    expect(sendIsPending(sends, "p1", NOW)).toBe(true);
    sends = step(step(step(step(sends, "enviando"), "falhou"), "enviando"), "falhou");
    expect(sends[0].attempts).toBe(3);
    expect(sendIsPending(sends, "p1", NOW)).toBe(false);
    expect(sendIsPending(sends, "p2", NOW)).toBe(true);

    const stuck = step([], "enviando");
    expect(sendIsPending(stuck, "p1", NOW)).toBe(false);
    const later = new Date(NOW.getTime() + 3_700_000);
    expect([sendIsPending(stuck, "p1", later), sendStatusAt(stuck[0], NOW), sendStatusAt(stuck[0], later)]).toEqual([true, "enviando", "falhou"]);
    // Guarda os doze últimos períodos, do mais novo para o mais antigo.
    const many = Array.from({ length: 15 }, (_, i) => `p${i}`).reduce<ReportSend[]>((list, p) => withSend(list, p, "enviado", NOW.toISOString()), []);
    expect([many.length, many[0].period, many[11].period]).toEqual([12, "p14", "p3"]);
  });
});

describe("o que diz", () => {
  it("nada a informar: não há relatório", () => {
    for (const kind of ["dia", "semana", "mes"] as const) expect(report(kind, data())).toBeNull();
    // Tarefa que vence depois do período não justifica um e-mail.
    expect(report("dia", data({ tasks: [task("2027-01-20")] }))).toBeNull();
  });

  it("do dia: atrasadas primeiro e a mesma obrigação de vários clientes numa linha", () => {
    const r = report("dia", data({
      tasks: [
        task("2026-12-21", { competence: "2026-11", clientName: "Padaria Sol" }),
        ...["Loja A", "Loja B", "Loja C"].map((clientName) => task(MONDAY, { competence: "2026-11", clientName })),
        task(MONDAY, { title: "Certidão", clientName: "Loja A", holderId: undefined }),
        done(MONDAY, MONDAY, { clientName: "Loja D" }),
      ],
      certificates: [{ clientName: "Loja A", productName: "e-CNPJ A1", situation: "a_vencer", validUntil: "2027-01-05", daysToEnd: 8 }],
    }));
    expect(r).toMatchObject({ subject: "Hoje: 4 vencem, 1 atrasada · Contábil Alfa", title: "O dia do escritório", period: "Segunda-feira, 28/12/2026" });
    expect(r?.tiles).toEqual([{ label: "Atrasadas", value: "1", tone: "ruim" }, { label: "Vencem hoje", value: "4" }]);
    expect(titles(r)).toEqual(["Atrasadas", "Vencem hoje"]);
    expect(lines(r, "Atrasadas")).toEqual([{ title: "DAS 11/2026", detail: "Padaria Sol · Bia Lima", end: "há 7 dias", tone: "ruim" }]);
    expect(lines(r, "Vencem hoje")).toEqual([
      { title: "Certidão", detail: "Loja A · sem responsável", end: "seg, 28/12" },
      { title: "DAS 11/2026", detail: "3 clientes", end: "seg, 28/12" },
    ]);
  });

  it("véspera de feriado diz até quando vai", () => {
    const eve = report("dia", data({ tasks: [task("2026-12-26")] }), boss, "2026-12-24");
    expect(eve?.subject).toBe("Até domingo: 1 vence · Contábil Alfa");
    expect(eve?.tiles[1]).toEqual({ label: "Vencem até domingo", value: "1" });
    // Sexta antes do Carnaval: o próximo envio é na quarta.
    expect(report("dia", data({ tasks: [task("2027-02-09")] }), boss, "2027-02-05")?.tiles[1].label).toBe("Vencem até terça-feira");
  });

  it("o operador recebe só as tarefas dele, sem o quadro da equipe", () => {
    const d = data({ tasks: [task(MONDAY, { holderId: "ana", clientName: "Loja A" }), task(MONDAY, { clientName: "Loja B" }), task("2026-12-20", { holderId: undefined })] });
    const r = report("semana", d, operator);
    expect(r).toMatchObject({ title: "Sua semana", subject: "Semana: 1 vence · Contábil Alfa" });
    expect(lines(r, "Vencem nesta semana")).toEqual([{ title: "DAS", detail: "Loja B", end: "seg, 28/12" }]);
    expect(JSON.stringify(r)).not.toContain("Loja A");
    expect(titles(report("semana", d))).toContain("Equipe");
    expect(titles(report("semana", d, viewer))).toEqual(["Atrasadas", "Vencem nesta semana"]);
  });

  it("da semana: pontualidade da anterior, equipe e o que precisa ser renovado", () => {
    const r = report("semana", data({
      tasks: [done("2026-12-21", "2026-12-20"), done("2026-12-22", "2026-12-23"), task("2026-12-23", { holderId: "ana" }), task("2027-01-03", { holderId: "ana" }), task("2027-01-04")],
      certificates: [
        { clientName: "Loja A", productName: "e-CNPJ A1", situation: "a_vencer", validUntil: "2027-01-05", daysToEnd: 8 },
        { clientName: "Loja B", productName: "e-CPF A3", situation: "vencido", validUntil: "2026-12-10", daysToEnd: -18 },
        { clientName: "Já renovou", productName: "e-CNPJ A1", situation: "a_vencer", validUntil: "2027-01-06", daysToEnd: 9, renewedBy: "x" },
        { clientName: "Venceu faz tempo", productName: "e-CNPJ A1", situation: "vencido", validUntil: "2026-08-01", daysToEnd: -149 },
      ],
      licenses: [
        { clientName: "Loja A", system: "ERP", situation: "a_vencer", endDateKey: "2027-01-10", autoRenew: false },
        { clientName: "Renova sozinha", system: "ERP", situation: "a_vencer", endDateKey: "2027-01-10", autoRenew: true },
        { clientName: "Loja C", system: "ERP", situation: "suspensa", endDateKey: "2027-05-01", autoRenew: true },
        { clientName: "Loja C", system: "Banco", situation: "suspensa", autoRenew: true },
        { clientName: "Loja D", system: "ERP", situation: "ativa", autoRenew: true },
      ],
      commissions: [
        { group: "paga", amount: 100.1, paidOn: "2026-12-22" },
        { group: "paga", amount: 50, paidOn: "2026-12-10" },
        { group: "a_receber", amount: 0.2 },
        { group: "a_receber", amount: 0.1 },
        { group: "prevista", amount: 900 },
      ],
    }));
    expect(r).toMatchObject({ subject: "Semana: 1 vence, 1 atrasada · Contábil Alfa", period: "28/12/2026 a 03/01/2027" });
    // Uma no prazo, uma com atraso e uma ainda aberta.
    expect(r?.tiles[2]).toEqual({ label: "Pontualidade na semana passada", value: "33%", tone: "ruim" });
    // Quem não tem nada atrasado nem vencendo não entra.
    expect(lines(r, "Equipe")).toEqual([{ title: "Ana Souza", detail: "1 vence nesta semana", end: "1 atrasada", tone: "ruim" }]);
    expect(lines(r, "Certificados para renovar")?.map((l) => [l.title, l.end])).toEqual([["Loja B", "venceu 10/12/2026"], ["Loja A", "vence 05/01/2027"]]);
    expect(lines(r, "Licenças que pedem atenção")?.map((l) => [l.title, l.detail, l.end])).toEqual([["Loja C", "Banco, ERP", "suspensa"], ["Loja A", "ERP", "vence 10/01/2027"]]);
    expect(lines(r, "Comissões do escritório")?.map((l) => [l.title, l.end?.replace(/\s/g, " ")])).toEqual([["Pagas na semana passada", "R$ 100,10"], ["A receber", "R$ 0,30"]]);
  });

  it("do mês: números do fechado e onde o atraso se concentra", () => {
    const today = "2027-01-04";
    const r = report("mes", data({
      tasks: [
        ...Array.from({ length: 17 }, () => done("2026-12-20", "2026-12-18", { clientName: "Loja A" })),
        done("2026-12-20", "2026-12-22", { clientName: "Loja B" }),
        done("2026-12-21", "2026-12-23", { clientName: "Loja B", title: "Folha" }),
        task("2026-12-30", { clientName: "Loja A", holderId: "ana" }),
        task("2026-12-28", { clientName: "Loja C", status: "dispensada" }),
        task("2027-01-20", { clientName: "Loja A" }),
      ],
      commissions: [{ group: "prevista", amount: 900 }, { group: "paga", amount: 10, paidOn: "2026-12-31" }],
    }), boss, today);
    expect(r).toMatchObject({ subject: "Dezembro de 2026: 85% no prazo · Contábil Alfa", period: "Dezembro de 2026" });
    expect(r?.tiles.map((t) => [t.label, t.value])).toEqual([["Pontualidade", "85%"], ["No prazo", "17"], ["Com atraso", "2"], ["Ainda em aberto", "1"]]);
    expect(lines(r, "Equipe")).toEqual([
      { title: "Ana Souza", detail: "0 concluídas · 1 em aberto", end: "0% no prazo", tone: "ruim" },
      { title: "Bia Lima", detail: "19 concluídas", end: "89% no prazo", tone: "atencao" },
    ]);
    expect(lines(r, "Clientes com mais tarefas fora do prazo")?.map((l) => [l.title, l.end])).toEqual([["Loja B", "2 de 2"], ["Loja A", "1 de 18"]]);
    expect(lines(r, "Rotinas com mais tarefas fora do prazo")?.map((l) => [l.title, l.end])).toEqual([["DAS", "2 de 19"], ["Folha", "1 de 1"]]);
    expect(lines(r, "Comissões do escritório")?.map((l) => l.title)).toEqual(["Pagas em dezembro", "Previstas"]);
    // Tudo em dia e nada a cobrar: os números do mês bastam.
    expect(report("mes", data({ tasks: [done("2026-12-20", "2026-12-18")] }), operator, today)).toMatchObject({ subject: "Dezembro de 2026: 100% no prazo · Contábil Alfa", sections: [] });
  });

  describe("financeiro do escritório", () => {
    const bill = (dueDate: string, over: Partial<ReportFinance["bills"][number]> = {}) => ({ description: "Aluguel", amount: 1500, dueDate, open: true, status: "aberto" as const, ...over });
    const finance = (over: Partial<ReportFinance> = {}) => data({ finance: { bills: [], owing: [], ...over } });
    const shown = (r: ReturnType<typeof report>, title: string) => lines(r, title)?.map((l) => [l.title, l.detail, l.end, l.tone].map((v) => v?.replace(/\s/g, " ")));

    it("na semana: as contas a pagar até domingo, com as atrasadas primeiro, e quem está devendo", () => {
      const r = report("semana", finance({
        // Sábado, 26: ainda dá para pagar em dia nesta segunda.
        bills: [bill("2027-01-03", { description: "Internet", amount: 99.9 }), bill("2026-12-26"), bill("2026-12-10", { description: "Notebook", installment: { group: "g", n: 2, of: 5 } }), bill("2027-01-04")],
        owing: [{ clientName: "Loja B", count: 1, total: 350.5, oldest: "2026-12-10", told: 0 }, { clientName: "Loja A", count: 3, total: 1500, oldest: "2026-10-12", told: 1 }, { clientName: "Loja C", count: 1, total: 20, oldest: "2026-12-10", told: 1 }],
      }));
      expect(r?.subject).toBe("Resumo da semana · Contábil Alfa");
      expect(titles(r)).toEqual(["Contas do escritório a pagar", "Clientes em atraso"]);
      expect(shown(r, "Contas do escritório a pagar")).toEqual([
        ["Notebook (2/5)", "R$ 1.500,00", "venceu 10/12/2026", "ruim"],
        ["Aluguel", "R$ 1.500,00", "vence 28/12/2026", undefined],
        ["Internet", "R$ 99,90", "vence 03/01/2027", undefined],
      ]);
      expect(shown(r, "Clientes em atraso")).toEqual([["Loja A", "3 contas, desde 12/10/2026", "R$ 1.500,00", "ruim"], ["Loja B", "Venceu 10/12/2026", "R$ 350,50", "ruim"], ["Loja C", "Avisou que pagou: falta conferir", "R$ 20,00", undefined]]);
      expect(r?.sections.map((s) => s.link.href)).toEqual(["/portal-contador/financeiro?tipo=pagar", "/portal-contador/financeiro?tipo=receber&situacao=vencido"]);
    });

    it("no mês: o que entrou e saiu no fechado; mês sem movimento não aparece", () => {
      const r = report("mes", finance({ bills: [bill("2027-01-05")], closed: { income: 8000, expense: 9500.4, profit: -1500.4 } }), boss, "2027-01-04");
      expect(titles(r)).toEqual(["O que entrou e saiu em dezembro"]);
      expect(shown(r, "O que entrou e saiu em dezembro")).toEqual([["Receitas", undefined, "R$ 8.000,00", undefined], ["Despesas", undefined, "R$ 9.500,40", undefined], ["Prejuízo", undefined, "-R$ 1.500,40", "ruim"]]);
      expect(report("mes", finance({ closed: { income: 0, expense: 0, profit: 0 } }), boss, "2027-01-04")).toBeNull();
    });

    it("só para quem vê o financeiro, e nunca no do dia", () => {
      const d = finance({ bills: [bill(MONDAY)], owing: [{ clientName: "Loja A", count: 1, total: 10, oldest: "2026-12-10", told: 0 }] });
      for (const reader of [operator, viewer]) expect(report("semana", d, reader)).toBeNull();
      expect(titles(report("semana", d, { ...operator, finance: true }))).toEqual(["Contas do escritório a pagar", "Clientes em atraso"]);
      expect(report("dia", d)).toBeNull();
      const only: ReportReader = { id: "ana", tasks: null, team: false, certificates: false, licenses: false, commissions: false, finance: true };
      expect((["dia", "semana", "mes"] as const).map((k) => reportHasSource(k, only))).toEqual([false, true, true]);
    });
  });

  it("lista longa é cortada e diz quantas ficaram de fora", () => {
    const r = report("dia", data({ tasks: Array.from({ length: 13 }, (_, i) => task("2026-12-20", { clientName: `Loja ${i}` })) }));
    expect(r?.sections[0]).toMatchObject({ more: 3, link: { href: "/portal-contador/tarefas?situacao=atrasada" } });
    expect(r?.sections[0].lines).toHaveLength(10);
  });

  it("sem o TaskInter, o do dia não tem de onde tirar conteúdo", () => {
    const noTasks: ReportReader = { ...boss, tasks: null, team: false };
    expect((["dia", "semana", "mes"] as const).map((k) => reportHasSource(k, noTasks))).toEqual([false, true, true]);
    const only: ReportReader = { ...noTasks, licenses: false, commissions: false, finance: false };
    expect(titles(report("semana", data({ tasks: [task(MONDAY)], certificates: [{ clientName: "Loja A", productName: "e-CNPJ A1", situation: "a_vencer", validUntil: "2027-01-05" }], commissions: [{ group: "a_receber", amount: 10 }] }), only))).toEqual(["Certificados para renovar"]);
    expect(reportHasSource("semana", { ...only, certificates: false })).toBe(false);
  });
});

describe("o e-mail", () => {
  const sample = report("dia", data({ officeName: "Souza & <b>Filhos</b>\nLtda", tasks: [task("2026-12-20", { title: "<script>alert(1)</script>", clientName: 'Loja "A"' })] }))!;

  it("escapa o que vem do escritório e leva links completos", () => {
    const { html, text, subject } = reportEmail(sample, "https://portal.exemplo");
    expect(subject).toBe("Hoje: 1 atrasada · Souza & <b>Filhos</b> Ltda");
    expect(html).not.toMatch(/<script|<b>/);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain('href="https://portal.exemplo/portal-contador/tarefas?situacao=atrasada"');
    expect(html).toContain('href="https://portal.exemplo/portal-contador/relatorios"');
    expect(text).toContain('- <script>alert(1)</script> · Loja "A" · Bia Lima · há 8 dias');
    expect(text).toContain("Para parar, desligue lá.");
  });

  it("sem endereço do portal, sai sem links", () => {
    const { html, text } = reportEmail(sample, null);
    expect(html).not.toContain("href=");
    expect(text).not.toContain("/portal-contador");
  });
});

describe("envio em lote", () => {
  const message = (i: number) => ({ to: `p${i}@x.test`, subject: "s", text: "t", html: "<p>t</p>" });
  const calls: { url: string; key: string | null; body: unknown }[] = [];
  let answer: (call: number, body: unknown) => { status: number; json: unknown } | "rede";

  beforeEach(() => {
    calls.length = 0;
    vi.stubEnv("RESEND_API_KEY", "re_teste");
    vi.stubEnv("EMAIL_FROM", "Intercert <portal@x.test>");
    // O reply-to da Central não entra nos relatórios (nem no envio um a um): `toEqual` e o corpo abaixo conferem.
    vi.stubEnv("EMAIL_REPLY_TO", "central@x.test");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.useFakeTimers();
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push({ url, key: new Headers(init.headers).get("idempotency-key"), body });
      const r = answer(calls.length, body);
      if (r === "rede") throw new TypeError("fetch failed");
      return new Response(JSON.stringify(r.json), { status: r.status });
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  const send = async (n: number) => {
    const result = sendEmails(Array.from({ length: n }, (_, i) => message(i)));
    await vi.runAllTimersAsync();
    return result;
  };
  const accept = (body: unknown) => ({ status: 200, json: { data: (body as { to: string[] }[]).map((m) => ({ id: `id_${m.to[0]}` })) } });

  it("parte em lotes de cem e devolve um resultado por mensagem, na ordem", async () => {
    answer = (_, body) => accept(body);
    const results = await send(130);
    expect(calls.map((c) => [c.url, (c.body as unknown[]).length])).toEqual([["https://api.resend.com/emails/batch", 100], ["https://api.resend.com/emails/batch", 30]]);
    expect(calls[0].key).not.toBe(calls[1].key);
    expect(results).toHaveLength(130);
    expect(results[129]).toEqual({ ok: true, externalId: "id_p129@x.test" });
    expect((calls[0].body as unknown[])[0]).toEqual({ from: "Intercert <portal@x.test>", to: ["p0@x.test"], subject: "s", text: "t", html: "<p>t</p>" });
  });

  it("falha passageira tenta mais uma vez com a mesma chave", async () => {
    answer = (n, body) => (n === 1 ? "rede" : accept(body));
    expect((await send(2)).every((r) => r.ok)).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0].key).toBe(calls[1].key);

    calls.length = 0;
    answer = () => ({ status: 500, json: { message: "fora do ar" } });
    expect(await send(2)).toEqual([{ ok: false, error: "fora do ar" }, { ok: false, error: "fora do ar" }]);
    expect(calls).toHaveLength(2);
  });

  it("um endereço recusado não impede os outros", async () => {
    answer = (_, body) => {
      if (Array.isArray(body)) return { status: 422, json: { message: "Invalid `to` field" } };
      const to = (body as { to: string[] }).to[0];
      return to === "p1@x.test" ? { status: 422, json: { message: "Invalid `to` field" } } : { status: 200, json: { id: `id_${to}` } };
    };
    expect((await send(3)).map((r) => r.ok)).toEqual([true, false, true]);
    expect(JSON.stringify(calls)).not.toContain("central@x.test");
    expect(calls).toHaveLength(4);
  });

  it("sem e-mail configurado, não chama ninguém", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    answer = (_, body) => accept(body);
    expect(await send(1)).toEqual([{ ok: false, error: "E-mail não configurado" }]);
    expect(calls).toHaveLength(0);
  });
});
