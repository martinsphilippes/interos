/**
 * Venda de pacotes do ERP pelo portal — regras puras (docs/portal-contador/03-especificacao.md, seção 7.9): o pacote
 * vendido entra no snapshot assinado (e item sem pacote fica como sempre), o campo de modelo `contrato.modulos` lista os
 * módulos vendidos e a configuração do pacote para o portal é validada na forma.
 */
import { describe, expect, it } from "vitest";
import { contractSnapshot } from "@/domain/contract-snapshot";
import { CONTRACT_FIELDS, contractFieldValues } from "@/domain/contract-templates";
import type { Contract, ContractErpPackageRef, ContractStatus, ProposalItem } from "@/domain/types";
import { packagePartnerSaleSchema } from "@/server/products/schemas";
import { effectiveSubmodules, SUBMODULE_BY_KEY } from "@/domain/partners/submodules";
import { PARTNER_ROLES } from "@/domain/partners/types";
import type { PermissionKey } from "@/domain/permissions";
import { resolvePartnerPermissions } from "@/server/auth/permissions";
import { SALE_STAGE_LABELS, saleStage } from "@/server/accountant-portal/sales";

const plain: ProposalItem = { productId: "p_tef", productName: "TEF", quantity: 1, setupValue: 400, monthlyValue: 89, hardwareValue: 0, discountPct: 0 };
const PACKAGE: ContractErpPackageRef = { kind: "pacote", packageId: "pkg_varejo", packageName: "Varejo Essencial", packageVersion: 2, units: ["01.01", "02.01"], unitNames: ["Frente de caixa", "Estoque"] };
const erp: ProposalItem = {
  productId: "p_erp",
  productName: "ERP Intercert — Varejo Essencial",
  quantity: 1,
  setupValue: 900,
  monthlyValue: 300,
  hardwareValue: 0,
  discountPct: 10,
  erp: PACKAGE,
};
const contract = (items: ProposalItem[]) =>
  ({ version: 1, items, setupTotal: 0, monthlyTotal: 0, hardwareTotal: 0, billingDay: 10, recurrence: "mensal", termMonths: 12, signers: [] }) as unknown as Contract;

describe("snapshot assinado", () => {
  it("item sem pacote fica como sempre (sem a chave erp: o hash dos contratos antigos não muda)", () => {
    expect(Object.keys(contractSnapshot(contract([plain])).items[0])).not.toContain("erp");
  });

  it("item com pacote leva o pacote, a versão, as unidades e os nomes (cópia, não a mesma lista)", () => {
    const snap = contractSnapshot(contract([erp]));
    expect(snap.items[0].erp).toEqual(erp.erp);
    expect((snap.items[0].erp as ContractErpPackageRef).units).not.toBe(PACKAGE.units);
  });
});

describe("modelo do contrato", () => {
  it("o campo contrato.modulos existe e lista os módulos vendidos (sem repetir)", () => {
    expect(CONTRACT_FIELDS.some((f) => f.key === "contrato.modulos")).toBe(true);
    const values = contractFieldValues({
      contract: contract([erp, { ...erp, erp: { ...PACKAGE, unitNames: ["Estoque", "Fiscal"] } }, plain]),
      client: { legalName: "Cliente Ltda", tradeName: "Cliente" },
      billingData: { address: {} },
      companyName: "Intercert",
      companyAddress: "Rua A",
      issuedAt: "2026-12-01T12:00:00.000Z",
      labels: { recurrence: "Mensal" },
    });
    expect(values["contrato.modulos"]).toBe("Frente de caixa, Estoque e Fiscal");
    expect(contractFieldValues({ contract: contract([plain]), client: { legalName: "C", tradeName: "C" }, billingData: { address: {} }, companyName: "I", companyAddress: "R", issuedAt: "2026-12-01T12:00:00.000Z", labels: { recurrence: "Mensal" } })["contrato.modulos"]).toBe("");
  });
});

describe("configuração do pacote para o portal", () => {
  it("desconto de 0 a 100% (aceita texto numérico); produto do contrato opcional na forma", () => {
    expect(packagePartnerSaleSchema.parse({ id: "pkg", enabled: true, contractProductId: "p_erp", maxDiscountPct: "12.5" })).toMatchObject({ maxDiscountPct: 12.5 });
    expect(packagePartnerSaleSchema.safeParse({ id: "pkg", enabled: false, contractProductId: null, maxDiscountPct: 0 }).success).toBe(true);
    expect(packagePartnerSaleSchema.safeParse({ id: "pkg", enabled: true, contractProductId: "p_erp", maxDiscountPct: 101 }).success).toBe(false);
    expect(packagePartnerSaleSchema.safeParse({ id: "pkg", enabled: true, contractProductId: "p_erp", maxDiscountPct: -1 }).success).toBe(false);
  });
});

describe("Venda de sistemas no portal: acesso", () => {
  const withSales = effectiveSubmodules(["escritorio", "carteira", "vendas"]);
  const withoutCarteira = effectiveSubmodules(["escritorio", "vendas"]);
  const can = (role: (typeof PARTNER_ROLES)[number], key: string, submodules = withSales) => resolvePartnerPermissions({ role, submodules }).has(key as PermissionKey);

  it("o submódulo está disponível, desligado por padrão e depende da Carteira", () => {
    expect(SUBMODULE_BY_KEY.get("vendas")).toMatchObject({ stage: "disponivel", defaultEnabled: false, dependsOn: ["carteira"] });
    expect(withoutCarteira.has("vendas")).toBe(false);
  });

  it("veem as três funções; vendem responsável e operador; sem o submódulo (ou sem a Carteira), ninguém", () => {
    for (const role of PARTNER_ROLES) {
      expect(can(role, "contador.vendas.ver"), role).toBe(true);
      expect(can(role, "contador.vendas.ver", withoutCarteira), role).toBe(false);
    }
    expect(can("responsavel", "contador.vendas.vender")).toBe(true);
    expect(can("operador", "contador.vendas.vender")).toBe(true);
    expect(can("consulta", "contador.vendas.vender")).toBe(false);
  });
});

describe("Venda de sistemas no portal: etapa pela situação do contrato", () => {
  it("toda situação do contrato vira uma etapa com rótulo", () => {
    const all: ContractStatus[] = ["aguardando_contrato", "aguardando_assinatura", "assinado", "aguardando_pagamento", "pago", "pendencia", "liberado", "cancelado"];
    for (const status of all) expect(SALE_STAGE_LABELS[saleStage(status)], status).toBeTruthy();
    expect(["aguardando_contrato", "aguardando_assinatura", "aguardando_pagamento", "pago", "liberado", "cancelado", "pendencia"].map((s) => saleStage(s as never))).toEqual([
      "preparacao",
      "assinatura",
      "pagamento",
      "pagamento",
      "implantacao",
      "cancelada",
      "preparacao",
    ]);
  });
});
