/**
 * Portal do Contador — Licenças (seção 7.3; decisão D-L1): os produtos contratados no Interos pelos clientes da carteira
 * com a categoria licenças, com a situação pela vigência do contrato e a janela do escritório. Projeção: cliente,
 * sistema (produto do catálogo), plano, situação e datas — nunca valores (mensalidade, adesão, equipamentos).
 */
import { dateKey } from "@/lib/format";
import { daysBetween } from "@/domain/readjustment";
import { licenseSituation, licenseWindowOf, summarizeLicenses, type LicenseSituation, type LicenseSummary } from "@/domain/partners/licenses";
import { licenseRecords, type PortalScope } from "./scope";

export interface LicenseRow {
  clientId: string;
  clientName: string;
  document?: string;
  productId: string;
  system: string;
  plan?: string;
  situation: LicenseSituation;
  /** Em implantação (conta como ativa). */
  implementing: boolean;
  /** Fim da vigência do contrato (AAAA-MM-DD), quando há prazo. */
  endDateKey?: string;
  /** Dias de hoje até o fim da vigência (negativo: já terminou), quando há prazo. */
  daysToEnd?: number;
  /** O contrato renova sozinho ao fim da vigência. */
  autoRenew: boolean;
  startedAt?: string;
}

export interface OfficeLicenses {
  windowDays: number;
  rows: LicenseRow[];
  summary: LicenseSummary;
}

const ORDER: Record<LicenseSituation, number> = { vencida: 0, a_vencer: 1, suspensa: 2, ativa: 3 };

/** Licenças do escritório ativo, com o resumo (a Visão geral usa a mesma leitura). */
export async function getOfficeLicenses(scope: PortalScope, officeWindow: number | undefined, today: Date = new Date()): Promise<OfficeLicenses> {
  const windowDays = licenseWindowOf(officeWindow);
  const todayKey = dateKey(today);
  const records = await licenseRecords(scope);
  const rows: LicenseRow[] = [];
  for (const { client, product, contract } of records) {
    const endDateKey = contract?.endDate ? dateKey(contract.endDate) : undefined;
    const situation = licenseSituation({ productStatus: product.status, contractCancelled: contract?.status === "cancelado", endDateKey, todayKey, windowDays });
    if (!situation) continue;
    rows.push({
      clientId: client.id,
      clientName: client.tradeName,
      document: client.document,
      productId: product.productId,
      system: product.productName,
      plan: product.plan,
      situation,
      implementing: product.status === "em_implantacao",
      endDateKey,
      daysToEnd: endDateKey ? daysBetween(todayKey, endDateKey) : undefined,
      autoRenew: Boolean(contract?.autoRenew),
      startedAt: product.startedAt,
    });
  }
  rows.sort((a, b) => ORDER[a.situation] - ORDER[b.situation] || (a.endDateKey ?? "9999").localeCompare(b.endDateKey ?? "9999") || a.clientName.localeCompare(b.clientName, "pt-BR"));
  return { windowDays, rows, summary: summarizeLicenses(rows) };
}
