/**
 * Portal do Contador — Licenças (docs/portal-contador/03-especificacao.md, seção 7.3; decisão D-L1 de 01/12/2026):
 * a licença é o produto contratado pelo cliente no Interos; o "sistema" é o produto do catálogo; a situação vem do
 * produto e da vigência do contrato:
 * - suspensa: produto suspenso;
 * - vencida: fim da vigência do contrato já passou (sem renovação);
 * - a vencer: fim da vigência nos próximos N dias (janela do escritório, padrão 30);
 * - ativa: o resto (inclusive contrato sem prazo e produto em implantação).
 * Produto cancelado (ou de contrato cancelado) não é licença (não aparece). Puro: recebe as datas já como chaves
 * AAAA-MM-DD no fuso da operação.
 */
import { daysBetween } from "@/domain/readjustment";

export const LICENSE_SITUATIONS = ["ativa", "a_vencer", "vencida", "suspensa"] as const;
export type LicenseSituation = (typeof LICENSE_SITUATIONS)[number];

export const LICENSE_SITUATION_LABELS: Record<LicenseSituation, string> = {
  ativa: "Ativa",
  a_vencer: "A vencer",
  vencida: "Vencida",
  suspensa: "Suspensa",
};

export function isLicenseSituation(value: unknown): value is LicenseSituation {
  return typeof value === "string" && (LICENSE_SITUATIONS as readonly string[]).includes(value);
}

/** Janela de "a vencer" (dias): padrão e limites do valor ajustável por escritório. */
export const DEFAULT_LICENSE_WINDOW_DAYS = 30;
export const LICENSE_WINDOW_MIN_DAYS = 1;
export const LICENSE_WINDOW_MAX_DAYS = 180;

/** Janela do escritório, com o padrão quando ausente ou fora dos limites. */
export function licenseWindowOf(stored: unknown): number {
  return typeof stored === "number" && Number.isInteger(stored) && stored >= LICENSE_WINDOW_MIN_DAYS && stored <= LICENSE_WINDOW_MAX_DAYS ? stored : DEFAULT_LICENSE_WINDOW_DAYS;
}

export interface LicenseInput {
  productStatus: "ativo" | "em_implantacao" | "suspenso" | "cancelado";
  /** Contrato do produto cancelado: o produto não é licença, mesmo que o status dele não tenha acompanhado. */
  contractCancelled?: boolean;
  /** Fim da vigência do contrato (AAAA-MM-DD), quando há prazo. */
  endDateKey?: string;
  todayKey: string;
  windowDays: number;
}

/** Situação da licença; null = não é licença (produto cancelado). */
export function licenseSituation(input: LicenseInput): LicenseSituation | null {
  if (input.productStatus === "cancelado" || input.contractCancelled) return null;
  if (input.productStatus === "suspenso") return "suspensa";
  if (input.endDateKey) {
    const days = daysBetween(input.todayKey, input.endDateKey);
    if (days < 0) return "vencida";
    if (days <= input.windowDays) return "a_vencer";
  }
  return "ativa";
}

export interface LicenseSummary {
  totals: Record<LicenseSituation, number>;
  /** Por sistema (produto do catálogo), do maior total para o menor. */
  systems: { system: string; total: number; counts: Record<LicenseSituation, number> }[];
}

const zero = (): Record<LicenseSituation, number> => ({ ativa: 0, a_vencer: 0, vencida: 0, suspensa: 0 });

export function summarizeLicenses(rows: readonly { system: string; situation: LicenseSituation }[]): LicenseSummary {
  const totals = zero();
  const bySystem = new Map<string, Record<LicenseSituation, number>>();
  for (const r of rows) {
    totals[r.situation] += 1;
    const counts = bySystem.get(r.system) ?? zero();
    counts[r.situation] += 1;
    bySystem.set(r.system, counts);
  }
  const systems = [...bySystem.entries()]
    .map(([system, counts]) => ({ system, counts, total: LICENSE_SITUATIONS.reduce((n, s) => n + counts[s], 0) }))
    .sort((a, b) => b.total - a.total || a.system.localeCompare(b.system, "pt-BR"));
  return { totals, systems };
}
