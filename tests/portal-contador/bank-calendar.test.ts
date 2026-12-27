/** Calendário de dias úteis dos prazos do escritório (src/domain/partners/bank-calendar.ts), conferido com datas oficiais. */
import { describe, expect, it } from "vitest";
import { addBusinessDays, addMonths, easterOf, holidaysOf, isBusinessDay, isDayKey, lastBusinessDay, nthBusinessDay, toBusinessDay } from "@/domain/partners/bank-calendar";

describe("feriados", () => {
  it("Páscoa e os feriados móveis", () => {
    expect([2024, 2025, 2026, 2027, 2028, 2038].map(easterOf)).toEqual(["2024-03-31", "2025-04-20", "2026-04-05", "2027-03-28", "2028-04-16", "2038-04-25"]);
    const h = holidaysOf(2027);
    // Carnaval 8 e 9/2, Sexta-feira Santa 26/3, Corpus Christi 27/5 e Consciência Negra.
    for (const d of ["2027-02-08", "2027-02-09", "2027-03-26", "2027-05-27", "2027-11-20"]) expect(h.has(d), d).toBe(true);
  });
  it("no calendário trabalhista o sábado, o Carnaval e Corpus Christi contam", () => {
    for (const d of ["2027-02-08", "2027-05-27", "2027-01-09"]) {
      expect(isBusinessDay(d), d).toBe(false);
      expect(isBusinessDay(d, "trabalhista"), d).toBe(true);
    }
    expect(isBusinessDay("2027-01-10", "trabalhista")).toBe(false);
    expect(isBusinessDay("2027-03-26", "trabalhista")).toBe(false);
  });
});

describe("prazos conferidos com exemplos oficiais", () => {
  it("FGTS Digital da competência março/2024: dia 20 caiu no sábado e antecipou para 19/04/2024", () => {
    expect(toBusinessDay("2024-04-20", "antecipar")).toBe("2024-04-19");
  });
  it("último dia útil: DCTFWeb de janeiro/2027 em 26/02; ECD 2027 em 30/06 e ECF em 30/07; dezembro antecipa para o dia 30", () => {
    expect(lastBusinessDay("2027-02")).toBe("2027-02-26");
    expect(lastBusinessDay("2027-06")).toBe("2027-06-30");
    expect(lastBusinessDay("2027-07")).toBe("2027-07-30");
    expect(lastBusinessDay("2027-12")).toBe("2027-12-30");
  });
  it("postergar passa por fim de semana e feriado (20/06/2027 é domingo; 20/11/2027 é feriado no sábado)", () => {
    expect(toBusinessDay("2027-06-20", "postergar")).toBe("2027-06-21");
    expect(toBusinessDay("2027-11-20", "postergar")).toBe("2027-11-22");
  });
  it("5º dia útil do salário conta o sábado; no Carnaval de março/2025 é dia 6, não dia 10", () => {
    expect(nthBusinessDay("2027-01", 5, "trabalhista")).toBe("2027-01-07");
    expect(nthBusinessDay("2027-01", 5)).toBe("2027-01-08");
    expect(nthBusinessDay("2025-03", 5, "trabalhista")).toBe("2025-03-06");
    expect(nthBusinessDay("2027-02", 40)).toBe("2027-02-26");
  });
});

it("aritmética de dias úteis e meses", () => {
  expect(addBusinessDays("2027-01-20", -3)).toBe("2027-01-15");
  expect(addBusinessDays("2027-01-01", 1)).toBe("2027-01-04");
  expect(addBusinessDays("2027-01-20", 0)).toBe("2027-01-20");
  expect(addMonths("2026-12", 1)).toBe("2027-01");
  expect(addMonths("2027-01", -13)).toBe("2025-12");
  expect(isDayKey("2027-02-31")).toBe(false);
  expect(isDayKey("2028-02-29")).toBe(true);
});
