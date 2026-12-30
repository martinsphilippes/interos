import { describe, expect, it } from "vitest";
import { SAMPLE_PONTO_COMPANIES } from "@/domain/ponto/sample";
import { closureState, formatMinutes, isNearLimit, maskCpf, overviewOf, summarizeCompany, toAccountantView, type PontoCompany } from "@/domain/ponto/types";

const base = SAMPLE_PONTO_COMPANIES[0] as PontoCompany;

describe("ponto: regras puras", () => {
  it("formata minutos com sinal", () => {
    expect(formatMinutes(412, true)).toBe("+06:52");
    expect(formatMinutes(-95, true)).toBe("-01:35");
    expect(formatMinutes(0, true)).toBe("00:00");
    expect(formatMinutes(487)).toBe("08:07");
  });

  it("mascara o CPF e recusa CPF inválido", () => {
    expect(maskCpf("12345678900")).toBe("***.456.789-**");
    expect(maskCpf("123")).toBe("***");
  });

  it("limite do plano a partir de 90%", () => {
    expect(isNearLimit(9, 10)).toBe(true);
    expect(isNearLimit(8, 10)).toBe(false);
    expect(isNearLimit(5, undefined)).toBe(false);
    expect(isNearLimit(5, 0)).toBe(false);
  });

  it("situação do fechamento usa o último mês", () => {
    const c = { punches: [], closures: [
      { employeeName: "A", month: "2025-10", signature: "aguardando" as const },
      { employeeName: "A", month: "2025-11", signature: "assinou" as const },
    ] };
    expect(closureState(c)).toEqual({ state: "assinado", signed: 1, total: 1, month: "2025-11" });
    expect(closureState({ punches: [], closures: [] }).state).toBe("sem_marcacoes");
  });

  it("resumo e visão geral contam ativos, pendências e alertas", () => {
    const rows = SAMPLE_PONTO_COMPANIES.map(summarizeCompany);
    const mercado = rows.find((r) => r.id === base.id)!;
    expect(mercado.activeEmployees).toBe(5);
    expect(mercado.pendingRequests).toBe(3);
    const ov = overviewOf(rows);
    expect(ov.companies).toBe(SAMPLE_PONTO_COMPANIES.length);
    expect(ov.withoutClient).toBe(rows.filter((r) => !r.clientId).length);
    expect(ov.lowUsage).toBe(rows.filter((r) => r.usage7d < 0.5).length);
  });
});

describe("ponto: visão do contador", () => {
  it("sem Folha autorizada não entrega nenhum dado de pessoa", () => {
    const v = toAccountantView({ ...base, folhaAuthorized: false });
    expect(v.employees).toEqual([]);
    expect(v.punches).toEqual([]);
    expect(v.hours).toEqual([]);
    expect(v.closures).toEqual([]);
  });

  it("com Folha: CPF mascarado, sem área da marcação e sem ocorrências de localização", () => {
    const v = toAccountantView(base);
    expect(JSON.stringify(v)).not.toContain(base.employees[0].cpf);
    expect(v.employees.every((e) => !("cpf" in e) && !("needPoint" in e))).toBe(true);
    expect(v.punches.every((p) => !("area" in p))).toBe(true);
    expect(v.occurrences.some((o) => o.kind === "fora_da_area" || o.kind === "localizacao_falsa")).toBe(false);
    expect(v).not.toHaveProperty("planName");
    expect(v).not.toHaveProperty("history");
  });
});
