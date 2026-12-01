/**
 * Portal do Contador — Minhas comissões (docs/portal-contador/03-especificacao.md, seção 7.4; decisão D4): grupos e
 * rótulos da situação para o escritório, totais e quem vê a tela (responsável e operador; consulta não vê valores).
 */
import { describe, expect, it } from "vitest";
import { COMMISSION_STATUSES } from "@/domain/commissions";
import {
  PORTAL_COMMISSION_GROUPS,
  PORTAL_COMMISSION_STATUS_LABELS,
  isPortalCommissionGroup,
  portalCommissionGroup,
  portalSlotLabel,
  summarizePortalCommissions,
} from "@/domain/partners/commissions";
import { effectiveSubmodules } from "@/domain/partners/submodules";
import type { PermissionKey } from "@/domain/permissions";
import { resolvePartnerPermissions } from "@/server/auth/permissions";

describe("situação para o escritório", () => {
  it("cada situação do motor cai em um grupo: prevista, a receber, paga ou cancelada", () => {
    const groups = Object.fromEntries(COMMISSION_STATUSES.map((s) => [s, portalCommissionGroup(s)]));
    expect(groups).toEqual({
      prevista: "prevista",
      em_carencia: "prevista",
      aguardando_recebimento: "prevista",
      liberada: "a_receber",
      titulo_gerado: "a_receber",
      bloqueada: "a_receber",
      paga: "paga",
      cancelada: "cancelada",
      estornada: "cancelada",
    });
  });

  it("todas as situações têm rótulo sem termo interno (título, Contas a Pagar)", () => {
    for (const s of COMMISSION_STATUSES) {
      expect(PORTAL_COMMISSION_STATUS_LABELS[s], s).toBeTruthy();
      expect(PORTAL_COMMISSION_STATUS_LABELS[s].toLowerCase(), s).not.toMatch(/título|contas a pagar/);
    }
  });

  it("parcela por extenso", () => {
    expect(portalSlotLabel("m3", "recorrencia")).toBe("3ª mensalidade");
    expect(portalSlotLabel("s2", "setup")).toBe("Adesão (2ª parcela)");
    expect(portalSlotLabel("s1", "setup")).toBe("Adesão");
    expect(portalSlotLabel("hw", "hardware")).toBe("Equipamento");
    expect(portalSlotLabel(undefined, "recorrencia")).toBe("Mensalidade");
  });

  it("totais por grupo, em centavos", () => {
    const totals = summarizePortalCommissions([
      { group: "a_receber", amount: 10.1 },
      { group: "a_receber", amount: 20.2 },
      { group: "paga", amount: 30 },
    ]);
    expect(totals.a_receber).toEqual({ count: 2, amount: 30.3 });
    expect(totals.paga).toEqual({ count: 1, amount: 30 });
    expect(totals.prevista).toEqual({ count: 0, amount: 0 });
  });

  it("filtro da URL só aceita os quatro grupos", () => {
    for (const g of PORTAL_COMMISSION_GROUPS) expect(isPortalCommissionGroup(g)).toBe(true);
    for (const v of ["", "pagas", "A_RECEBER", undefined]) expect(isPortalCommissionGroup(v)).toBe(false);
  });
});

describe("quem vê", () => {
  const key = "contador.comissoes.ver" as PermissionKey;
  const withCommissions = effectiveSubmodules(["escritorio", "carteira", "comissoes"]);

  it("responsável e operador veem; consulta não vê valores do escritório", () => {
    expect(resolvePartnerPermissions({ role: "responsavel", submodules: withCommissions }).has(key)).toBe(true);
    expect(resolvePartnerPermissions({ role: "operador", submodules: withCommissions }).has(key)).toBe(true);
    expect(resolvePartnerPermissions({ role: "consulta", submodules: withCommissions }).has(key)).toBe(false);
  });

  it("submódulo desligado no escritório: ninguém vê", () => {
    const without = effectiveSubmodules(["escritorio", "carteira"]);
    expect(resolvePartnerPermissions({ role: "responsavel", submodules: without }).has(key)).toBe(false);
  });
});
