/**
 * Portal do Contador — Licenças (docs/portal-contador/03-especificacao.md, seção 7.3; decisão D-L1): a situação vem do
 * produto contratado no Interos e da vigência do contrato, com a janela de "a vencer" do escritório (padrão 30 dias).
 */
import { describe, expect, it } from "vitest";
import { SCREEN_BY_KEY } from "@/domain/permissions";
import {
  DEFAULT_LICENSE_WINDOW_DAYS,
  LICENSE_SITUATIONS,
  isLicenseSituation,
  licenseSituation,
  licenseWindowOf,
  summarizeLicenses,
  type LicenseInput,
} from "@/domain/partners/licenses";

const TODAY = "2026-12-01";
const at = (over: Partial<LicenseInput>) => licenseSituation({ productStatus: "ativo", todayKey: TODAY, windowDays: 30, ...over });

describe("situação da licença", () => {
  it("produto cancelado, ou de contrato cancelado, não é licença", () => {
    expect(at({ productStatus: "cancelado", endDateKey: "2027-06-01" })).toBeNull();
    expect(at({ contractCancelled: true, endDateKey: "2027-06-01" })).toBeNull();
  });

  it("produto suspenso é suspensa, mesmo com a vigência vencida ou perto do fim", () => {
    expect(at({ productStatus: "suspenso" })).toBe("suspensa");
    expect(at({ productStatus: "suspenso", endDateKey: "2026-11-01" })).toBe("suspensa");
    expect(at({ productStatus: "suspenso", endDateKey: "2026-12-05" })).toBe("suspensa");
  });

  it("vigência: ontem = vencida; hoje e até o último dia da janela = a vencer; um dia depois = ativa", () => {
    expect(at({ endDateKey: "2026-11-30" })).toBe("vencida");
    expect(at({ endDateKey: TODAY })).toBe("a_vencer");
    expect(at({ endDateKey: "2026-12-31" })).toBe("a_vencer"); // 30 dias
    expect(at({ endDateKey: "2027-01-01" })).toBe("ativa"); // 31 dias
  });

  it("a janela do escritório muda o limite (1 dia: só hoje e amanhã)", () => {
    expect(at({ endDateKey: "2026-12-02", windowDays: 1 })).toBe("a_vencer");
    expect(at({ endDateKey: "2026-12-03", windowDays: 1 })).toBe("ativa");
    expect(at({ endDateKey: "2027-02-15", windowDays: 90 })).toBe("a_vencer");
  });

  it("conta dias corridos de calendário, inclusive na virada de mês em ano bissexto", () => {
    expect(licenseSituation({ productStatus: "ativo", todayKey: "2028-02-28", endDateKey: "2028-03-01", windowDays: 1 })).toBe("ativa"); // 2 dias (29/02 existe)
    expect(licenseSituation({ productStatus: "ativo", todayKey: "2028-02-28", endDateKey: "2028-02-29", windowDays: 1 })).toBe("a_vencer");
  });

  it("sem prazo de vigência e em implantação contam como ativa", () => {
    expect(at({})).toBe("ativa");
    expect(at({ productStatus: "em_implantacao" })).toBe("ativa");
    expect(at({ productStatus: "em_implantacao", endDateKey: "2026-11-30" })).toBe("vencida");
  });
});

describe("janela do escritório", () => {
  it("padrão 30 quando ausente, fora de 1 a 180 ou não inteira", () => {
    expect(DEFAULT_LICENSE_WINDOW_DAYS).toBe(30);
    for (const v of [undefined, null, 0, -5, 181, 12.5, "60", Number.NaN]) expect(licenseWindowOf(v), String(v)).toBe(30);
    expect(licenseWindowOf(1)).toBe(1);
    expect(licenseWindowOf(45)).toBe(45);
    expect(licenseWindowOf(180)).toBe(180);
  });
});

describe("resumo", () => {
  it("totais por situação e por sistema, do maior total para o menor (empate pelo nome)", () => {
    const s = summarizeLicenses([
      { system: "Notas", situation: "ativa" },
      { system: "Gestão", situation: "a_vencer" },
      { system: "Notas", situation: "vencida" },
      { system: "Ponto", situation: "suspensa" },
      { system: "Notas", situation: "ativa" },
    ]);
    expect(s.totals).toEqual({ ativa: 2, a_vencer: 1, vencida: 1, suspensa: 1 });
    expect(s.systems.map((x) => [x.system, x.total])).toEqual([
      ["Notas", 3],
      ["Gestão", 1],
      ["Ponto", 1],
    ]);
    expect(s.systems[0].counts).toEqual({ ativa: 2, a_vencer: 0, vencida: 1, suspensa: 0 });
  });

  it("vazio: totais zerados e nenhum sistema", () => {
    expect(summarizeLicenses([])).toEqual({ totals: { ativa: 0, a_vencer: 0, vencida: 0, suspensa: 0 }, systems: [] });
  });

  it("filtro da URL só aceita as quatro situações", () => {
    for (const s of LICENSE_SITUATIONS) expect(isLicenseSituation(s)).toBe(true);
    for (const v of ["", "ATIVA", "todas", undefined, 1]) expect(isLicenseSituation(v)).toBe(false);
  });
});

describe("catálogo", () => {
  it("tela Licenças: público do parceiro, submódulo licencas, as três funções consultam e não há ação", () => {
    const screen = SCREEN_BY_KEY.get("contador.licencas");
    expect(screen).toMatchObject({ module: "contador", submodule: "licencas", routes: ["/portal-contador/licencas"], rule: "all", actions: [] });
  });
});
