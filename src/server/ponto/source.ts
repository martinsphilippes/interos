import "server-only";
/**
 * Fonte dos dados de ponto. Enquanto o conector real do PontoGO não existe, tudo vem da simulação
 * (src/domain/ponto/sample.ts) e a tela avisa. Com PONTOGO_PARTNER_KEY definida, a configuração mostra a chave como
 * presente, mas os dados continuam simulados até o conector ser ligado (fase 1 da docs/integracao-ponto.md).
 */
import { SAMPLE_PONTO_COMPANIES } from "@/domain/ponto/sample";
import { overviewOf, summarizeCompany, type PontoCompany, type PontoCompanySummary, type PontoOverview } from "@/domain/ponto/types";

export type PontoSourceMode = "simulacao";

export interface PontoSourceStatus {
  mode: PontoSourceMode;
  /** A chave de parceiro está definida no servidor (o valor nunca sai daqui). */
  keyPresent: boolean;
  /** Última atualização exibida (na simulação, fixa). */
  lastSyncLabel: string;
  /** Frequência prevista das atualizações automáticas. */
  frequencyLabel: string;
}

export function pontoSourceStatus(): PontoSourceStatus {
  return {
    mode: "simulacao",
    keyPresent: Boolean(process.env.PONTOGO_PARTNER_KEY?.trim()),
    lastSyncLabel: "dados de exemplo",
    frequencyLabel: "a cada 6 horas (quando o conector estiver ligado)",
  };
}

export async function listPontoCompanies(): Promise<{ rows: PontoCompanySummary[]; overview: PontoOverview; status: PontoSourceStatus }> {
  const rows = SAMPLE_PONTO_COMPANIES.map(summarizeCompany).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return { rows, overview: overviewOf(rows), status: pontoSourceStatus() };
}

export async function getPontoCompany(id: string): Promise<PontoCompany | null> {
  return SAMPLE_PONTO_COMPANIES.find((c) => c.id === id) ?? null;
}
