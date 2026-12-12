/**
 * Portal do Contador — Venda de sistemas (docs/portal-contador/03-especificacao.md, seção 7.9; D9): as vendas do
 * escritório pela situação do contrato e as opções da venda (pacotes liberados e clientes da carteira). A projeção não
 * leva dado interno: nem signatários, cobranças, dono interno, notas, regra de comissão ou custo.
 */
import { COMMERCIAL_SEGMENT_LABELS } from "@/domain/products/commercial";
import type { Contract } from "@/domain/types";
import { portalErpOffers } from "@/server/partner-sales/service";
import { linkedClientSummaries, officeSaleContracts, type PortalScope } from "./scope";

/** Etapa da venda para o escritório (pela situação do contrato). */
export const SALE_STAGES = ["preparacao", "assinatura", "pagamento", "implantacao", "cancelada"] as const;
export type SaleStage = (typeof SALE_STAGES)[number];

export const SALE_STAGE_LABELS: Record<SaleStage, string> = {
  preparacao: "Contrato em preparação",
  assinatura: "Aguardando a assinatura do cliente",
  pagamento: "Aguardando o pagamento",
  implantacao: "Em implantação",
  cancelada: "Cancelada",
};

export function saleStage(status: Contract["status"]): SaleStage {
  switch (status) {
    case "aguardando_contrato":
    case "pendencia":
      return "preparacao";
    case "aguardando_assinatura":
      return "assinatura";
    case "assinado":
    case "aguardando_pagamento":
    case "pago":
      return "pagamento";
    case "liberado":
      return "implantacao";
    case "cancelado":
      return "cancelada";
    default:
      return "preparacao";
  }
}

export interface PortalSaleRow {
  id: string;
  number: string;
  clientName: string;
  packageName: string;
  modules: string[];
  /** Valores do contrato (líquidos do desconto). */
  monthly: number;
  setup: number;
  discountPct: number;
  stage: SaleStage;
  stageLabel: string;
  soldBy?: string;
  createdAt: string;
  termMonths: number;
}

export interface OfficeSales {
  rows: PortalSaleRow[];
  summary: Record<SaleStage, number>;
  /** Mensalidade somada das vendas que não foram canceladas. */
  monthlyTotal: number;
}

export async function getOfficeSales(scope: PortalScope): Promise<OfficeSales> {
  const records = await officeSaleContracts(scope);
  const rows: PortalSaleRow[] = records
    .map(({ contract: c, clientName }) => {
      const erpItem = c.items.find((i) => i.erp?.kind === "pacote");
      const erpPackage = erpItem?.erp?.kind === "pacote" ? erpItem.erp : null;
      const stage = saleStage(c.status);
      return {
        id: c.id,
        number: c.number,
        clientName,
        packageName: erpPackage?.packageName ?? erpItem?.productName ?? c.items[0]?.productName ?? "Sistema",
        modules: erpPackage?.unitNames ?? [],
        monthly: c.monthlyTotal,
        setup: c.setupTotal,
        discountPct: erpItem?.discountPct ?? 0,
        stage,
        stageLabel: SALE_STAGE_LABELS[stage],
        soldBy: c.partnerSellerName,
        createdAt: c.createdAt,
        termMonths: c.termMonths,
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const summary = Object.fromEntries(SALE_STAGES.map((s) => [s, rows.filter((r) => r.stage === s).length])) as Record<SaleStage, number>;
  return { rows, summary, monthlyTotal: Math.round(rows.filter((r) => r.stage !== "cancelada").reduce((sum, r) => sum + r.monthly, 0) * 100) / 100 };
}

export interface PortalErpPackageOption {
  id: string;
  name: string;
  segmentLabel: string;
  description: string | null;
  monthly: number;
  setup: number;
  maxDiscountPct: number;
  modules: string[];
}

export interface ErpSaleOptions {
  packages: PortalErpPackageOption[];
  /** Clientes da carteira (vínculo ativo com o cadastro): nome e documento. */
  clients: { id: string; name: string; document?: string }[];
}

/** Opções da venda: pacotes à venda pelo portal hoje e os clientes da carteira. */
export async function getErpSaleOptions(scope: PortalScope): Promise<ErpSaleOptions> {
  const [offers, clients] = await Promise.all([portalErpOffers(), linkedClientSummaries(scope, "cadastro")]);
  return {
    packages: offers.map((o) => ({
      id: o.package.id,
      name: o.package.name,
      segmentLabel: COMMERCIAL_SEGMENT_LABELS[o.package.segment],
      description: o.package.description,
      monthly: o.version.monthly,
      setup: o.version.setup,
      maxDiscountPct: o.package.partnerSale?.maxDiscountPct ?? 0,
      modules: o.unitNames,
    })),
    clients: clients.map((c) => ({ id: c.id, name: c.tradeName, document: c.document })),
  };
}
