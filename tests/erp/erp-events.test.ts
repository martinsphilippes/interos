/**
 * Leitura dos eventos ERP → INTEROS (módulo puro): envelope válido e inválido, tipo novo aceito (registrado e ignorado),
 * e os dados de cada tipo no formato que o ERP manda hoje (transição com `{ module, action }`, limite com e sem bloqueio).
 * Também o aviso de antes do vínculo (com a folga de relógio) e a comparação de datas pelo instante, não pelo texto.
 */
import { describe, expect, it } from "vitest";
import { atOrAfter, companyStateLabel, ERP_EVENT_CLOCK_SKEW_MS, eventLicenseVersion, isBeforeLink, limitOf, moduleRequestOf, monthOf, parseErpEvent, rejectedItemsOf, transitionChangeMap, transitionChangesOf, transitionCompanyNoticeOf, transitionDescription, transitionUnitsOf } from "@/domain/erp/events";

const envelope = (over: Record<string, unknown> = {}) => ({ type: "license.applied", companyId: "emp_123", at: "2026-11-27T12:00:00.000Z", data: { licenseVersion: 3 }, eventId: "license.applied:emp_123:2026-11-27T12:00:00.000Z", ...over });

describe("parseErpEvent", () => {
  it("aceita o envelope do ERP e marca o tipo conhecido", () => {
    const r = parseErpEvent(envelope());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.event).toMatchObject({ type: "license.applied", known: true, erpCompanyId: "emp_123", data: { licenseVersion: 3 } });
  });

  it("tipo novo é aceito como desconhecido (o ERP não precisa repetir)", () => {
    const r = parseErpEvent(envelope({ type: "invoice.created" }));
    expect(r.ok && r.event.known).toBe(false);
  });

  it("recusa o que não é envelope: tipo, empresa, data, identificador e dados", () => {
    expect(parseErpEvent(null).ok).toBe(false);
    expect(parseErpEvent([]).ok).toBe(false);
    expect(parseErpEvent(envelope({ type: "License Applied" })).ok).toBe(false);
    expect(parseErpEvent(envelope({ companyId: "../x" })).ok).toBe(false);
    expect(parseErpEvent(envelope({ companyId: "a".repeat(65) })).ok).toBe(false);
    expect(parseErpEvent(envelope({ at: "ontem" })).ok).toBe(false);
    expect(parseErpEvent(envelope({ eventId: "curto" })).ok).toBe(false);
    expect(parseErpEvent(envelope({ data: [1, 2] })).ok).toBe(false);
  });

  it("sem dados vira objeto vazio", () => {
    const r = parseErpEvent(envelope({ data: undefined }));
    expect(r.ok && r.event.data).toEqual({});
  });
});

describe("dados de cada tipo", () => {
  it("versão da licença só inteira e positiva", () => {
    expect(eventLicenseVersion({ data: { licenseVersion: 4 } })).toBe(4);
    expect(eventLicenseVersion({ data: { licenseVersion: 0 } })).toBeNull();
    expect(eventLicenseVersion({ data: { licenseVersion: "4" } })).toBeNull();
    expect(eventLicenseVersion({ data: { licenseVersion: 2.5 } })).toBeNull();
  });

  it("itens recusados com código e mensagem (ou motivo)", () => {
    expect(rejectedItemsOf({ data: { rejectedItems: [{ code: "07.09", reason: "not_homologated", message: "Ainda depende de homologação" }, { code: "99.01", reason: "unknown_code" }, "lixo"] } })).toEqual([
      { code: "07.09", message: "Ainda depende de homologação" },
      { code: "99.01", message: "unknown_code" },
    ]);
  });

  it("transição no formato do ERP: módulo e ação viram 'ligado'/'desligado'", () => {
    expect(transitionChangesOf({ data: { changes: [{ module: "vendas.pdv", action: "disable", history: "read" }, { module: "caixa.operacao", action: "enable" }, { code: "05.02", from: "trial", to: "active" }] } })).toEqual([
      { code: "vendas.pdv", from: "ligado", to: "desligado" },
      { code: "caixa.operacao", from: "desligado", to: "ligado" },
      { code: "05.02", from: "trial", to: "active" },
    ]);
    expect(transitionChangesOf({ data: { changes: [{ module: "x", action: "pause" }] } })).toEqual([{ code: "x", from: null, to: "pause" }]);
    expect(transitionChangesOf({ data: {} })).toEqual([]);
    expect(transitionChangeMap(transitionChangesOf({ data: { changes: [{ module: "vendas.pdv", action: "disable" }, { module: "x", action: "pause" }] } }))).toEqual({
      "vendas.pdv": { from: "ligado", to: "desligado" },
      x: { from: "—", to: "pause" },
    });
  });

  it("transição só com aviso (teste vencido na carência, D+2): a linha mostra o aviso da unidade", () => {
    const d2 = { data: { licenseVersion: 1, companyState: "active", companyNotice: null, changes: [], units: [{ code: "18.18", module: "financeiro.dre", on: true, state: "trial", notice: "Teste vencido em 13/12/2026: carência até 20/12/2026." }] } };
    expect(transitionUnitsOf(d2)).toEqual([{ code: "18.18", module: "financeiro.dre", on: true, state: "trial", notice: "Teste vencido em 13/12/2026: carência até 20/12/2026." }]);
    expect(transitionDescription(d2)).toBe("18.18: Teste vencido em 13/12/2026: carência até 20/12/2026. · situação da empresa: ativa");
    // D+1: o desligamento agendado vem em changes e em units; a unidade não se repete sem aviso.
    const d1 = { data: { licenseVersion: 1, companyState: "active", changes: [{ code: "10.17", module: "estoque.curva_abc", action: "disable", history: "read" }], units: [{ code: "10.17", module: "estoque.curva_abc", on: false, state: "suspended", notice: null }] } };
    expect(transitionDescription(d1)).toBe("10.17 desligado · situação da empresa: ativa");
    // D+9: desligou e o aviso diz por quê.
    const d9 = { data: { companyState: "active", changes: [{ code: "18.18", module: "financeiro.dre", action: "disable" }], units: [{ code: "18.18", module: "financeiro.dre", on: false, state: "suspended", notice: "Teste encerrado sem contratação." }] } };
    expect(transitionDescription(d9)).toBe("18.18 desligado · 18.18: Teste encerrado sem contratação. · situação da empresa: ativa");
  });

  it("transição: o mesmo aviso em várias unidades vira uma parte; unidade sem aviso mostra o estado; aviso da empresa", () => {
    const notice = "Teste vencido em 13/12/2026: carência até 20/12/2026.";
    const ev = {
      data: {
        companyState: "active",
        companyNotice: "Vigência encerrada em 10/12/2026 sem renovação recebida: carência até 25/12/2026, depois somente leitura.",
        changes: [],
        units: [
          { code: "18.18", on: true, state: "trial", notice },
          { code: "06.13", on: true, state: "trial", notice },
          { code: "10.17", on: true, state: "active", notice: null },
          "lixo",
        ],
      },
    };
    expect(transitionCompanyNoticeOf(ev)).toBe("Vigência encerrada em 10/12/2026 sem renovação recebida: carência até 25/12/2026, depois somente leitura.");
    expect(transitionDescription(ev)).toBe(`18.18, 06.13: ${notice} · 10.17 ativo · aviso da empresa: Vigência encerrada em 10/12/2026 sem renovação recebida: carência até 25/12/2026, depois somente leitura. · situação da empresa: ativa`);
    // Formato antigo (sem units nem companyNotice) continua igual; sem nada, sem texto.
    expect(transitionDescription({ data: { changes: [{ module: "vendas.pdv", action: "disable" }], companyState: "suspended" } })).toBe("vendas.pdv desligado · situação da empresa: suspensa");
    expect(transitionDescription({ data: {} })).toBeNull();
    expect(transitionUnitsOf({ data: { units: "x" } })).toEqual([]);
  });

  it("pedido de módulo: id, código, módulo e nome", () => {
    expect(moduleRequestOf({ data: { requestId: "req_1", code: "05.02", module: "compras.cotacoes", name: "Cotações" } })).toEqual({ requestId: "req_1", code: "05.02", module: "compras.cotacoes", name: "Cotações" });
    expect(moduleRequestOf({ data: { requestId: "req_2", code: null, module: "x" } })).toEqual({ requestId: "req_2", code: null, module: "x", name: null });
  });

  it("limite: usuários bloqueia; documentos fiscais só avisa e trazem o mês", () => {
    expect(limitOf({ data: { kind: "users", used: 5, limit: 5 } })).toMatchObject({ kind: "users", label: "usuários", used: 5, limit: 5, blocking: true, month: null });
    expect(limitOf({ data: { kind: "fiscalDocumentsPerMonth", used: 1201, limit: 1200, month: "2026-11", blocking: false } })).toMatchObject({ label: "documentos fiscais no mês", blocking: false, month: "2026-11" });
    expect(limitOf({ data: { kind: "outro" } })).toMatchObject({ kind: "outro", label: "outro", used: null, limit: null });
  });

  it("mês de referência do instante e situação da empresa em português", () => {
    expect(monthOf("2026-11-27T12:00:00.000Z")).toBe("2026-11");
    // 30/11 às 22h em São Paulo = 01/12 à 01h UTC: o aviso é de novembro.
    expect(monthOf("2026-12-01T01:00:00.000Z")).toBe("2026-11");
    expect(companyStateLabel("suspended")).toBe("suspensa");
    expect(companyStateLabel("novo_estado")).toBe("novo_estado");
    expect(companyStateLabel(null)).toBeNull();
  });
});

describe("aviso de antes do vínculo", () => {
  const linkedAt = "2026-12-10T12:00:00.000Z";

  it("mais de 5 minutos antes do vínculo é anterior; dentro da folga de relógio, ou depois, é do vínculo", () => {
    expect(ERP_EVENT_CLOCK_SKEW_MS).toBe(5 * 60_000);
    expect(isBeforeLink("2026-12-10T11:00:00.000Z", linkedAt)).toBe(true);
    expect(isBeforeLink("2026-12-10T11:54:59.999Z", linkedAt)).toBe(true);
    expect(isBeforeLink("2026-12-10T11:55:00.000Z", linkedAt)).toBe(false);
    expect(isBeforeLink("2026-12-10T12:00:01.000Z", linkedAt)).toBe(false);
  });

  it("compara pelo instante, não pelo texto: 09:30 em Brasília é 12:30 UTC, depois do vínculo", () => {
    expect(isBeforeLink("2026-12-10T09:30:00-03:00", linkedAt)).toBe(false);
    expect(isBeforeLink("2026-12-10T08:00:00-03:00", linkedAt)).toBe(true);
  });

  it("vínculo sem data válida: o aviso segue normalmente", () => {
    expect(isBeforeLink("2026-12-10T11:00:00.000Z", "")).toBe(false);
  });
});

describe("ordem das datas do ERP", () => {
  it("pelo instante: com e sem milissegundos, UTC e fuso de Brasília", () => {
    // pelo texto, "…00Z" viria depois de "…00.500Z" ("Z" > "."), e "09:30-03:00" antes de "12:00Z"
    expect(atOrAfter("2026-12-10T12:00:00Z", "2026-12-10T12:00:00.500Z")).toBe(false);
    expect(atOrAfter("2026-12-10T12:00:00Z", "2026-12-10T12:00:00.000Z")).toBe(true);
    expect(atOrAfter("2026-12-10T09:30:00-03:00", "2026-12-10T12:00:00.000Z")).toBe(true);
  });
});
