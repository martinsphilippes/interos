/**
 * Filtros da Cobranças (novo padrão dos painéis): a aba vem de ?aba=; os links antigos com ?status= abrem a aba certa;
 * links de outras telas que filtram por cliente, contrato, competência ou boleto sem dizer a aba abrem "Todas" (a
 * cobrança de que falam não pode ficar de fora); ?pago=mes recorta as pagas do mês corrente.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parseBillingFilters } from "@/server/finance/queries";

describe("filtros da Cobranças", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-30T15:00:00Z"));
  });
  afterAll(() => vi.useRealTimers());

  it("sem nada, a aba padrão «Vence até»", () => {
    expect(parseBillingFilters({}).tab).toBe("vence");
  });

  it("?aba= vale quando é uma aba conhecida", () => {
    expect(parseBillingFilters({ aba: "programadas" }).tab).toBe("programadas");
    expect(parseBillingFilters({ aba: "xyz" }).tab).toBe("vence");
  });

  it("links antigos com ?status= abrem a aba certa", () => {
    expect(parseBillingFilters({ status: "vencida" }).tab).toBe("vencidas");
    expect(parseBillingFilters({ status: "paga" }).tab).toBe("pagas");
    expect(parseBillingFilters({ status: "aberta" }).tab).toBe("vence");
    expect(parseBillingFilters({ status: "cancelada" })).toMatchObject({ tab: "todas", status: "cancelada" });
  });

  it("links de outras telas com cliente, contrato, competência ou boleto abrem «Todas»", () => {
    expect(parseBillingFilters({ cliente: "c1" }).tab).toBe("todas");
    expect(parseBillingFilters({ contrato: "k1" }).tab).toBe("todas");
    expect(parseBillingFilters({ competencia: "2027-01" }).tab).toBe("todas");
    expect(parseBillingFilters({ boleto: "recusado" }).tab).toBe("todas");
    expect(parseBillingFilters({ cliente: "c1", aba: "vence" }).tab).toBe("vence");
  });

  it("?pago=mes é o mês corrente; ?pago=AAAA-MM, o mês pedido", () => {
    expect(parseBillingFilters({ aba: "pagas", pago: "mes" }).paidMonth).toBe("2026-12");
    expect(parseBillingFilters({ aba: "pagas", pago: "2026-11" }).paidMonth).toBe("2026-11");
    expect(parseBillingFilters({ aba: "pagas", pago: "x" }).paidMonth).toBeUndefined();
  });
});
