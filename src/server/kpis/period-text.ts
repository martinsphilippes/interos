/**
 * Textos de período para os cartões dos painéis (regras "a janela está sempre escrita" e "comparar só o comparável").
 *
 * - `periodPhrase`: a janela em texto corrido, para rótulo ou dica: "em dezembro", "em novembro de 2025",
 *   "no 4º trimestre", "em 2026", "nos últimos 30 dias", "de 1 a 15/dez".
 * - `comparedToLabel`: complemento da variação de fluxos e taxas: "vs. nov/2026", "vs. 1 a 15/nov".
 * - `stockComparedToLabel`: complemento da variação de estoques (receita mensal, clientes ativos), que comparam a
 *   foto de agora com a foto do fim do período de comparação: "vs. 15/nov", "vs. 30/nov".
 *
 * Módulo puro (sem banco): pode ser importado por Client Components.
 */
import { currentMonthKey, localDayKey, periodFromKey, shortPeriodLabel, type Period } from "./period";

const MONTH_NAMES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

type PeriodLike = Pick<Period, "key" | "kind" | "start" | "end">;

/** Nome do mês por extenso ("dezembro"), com o ano quando não é o ano corrente ("novembro de 2025"). */
export function monthName(monthKey: string, now: Date = new Date()): string {
  const [y, m] = monthKey.split("-").map(Number);
  const currentYear = Number(currentMonthKey(now).slice(0, 4));
  return `${MONTH_NAMES[m - 1]}${y !== currentYear ? ` de ${y}` : ""}`;
}

/** Janela do período em texto corrido: "em dezembro", "no 4º trimestre", "em 2026", "nos últimos 30 dias", "de 1 a 15/dez". */
export function periodPhrase(period: PeriodLike, now: Date = new Date()): string {
  const currentYear = Number(currentMonthKey(now).slice(0, 4));
  switch (period.kind) {
    case "mes":
      return `em ${monthName(period.key, now)}`;
    case "trimestre": {
      const [y, q] = period.key.split("-T").map(Number);
      return `no ${q}º trimestre${y !== currentYear ? ` de ${y}` : ""}`;
    }
    case "ano":
      return `em ${period.key}`;
    case "30d":
      return "nos últimos 30 dias";
    case "90d":
      return "nos últimos 90 dias";
    default: {
      const label = shortPeriodLabel(period);
      return label.includes(" a ") ? `de ${label}` : `em ${label}`;
    }
  }
}

/** Complemento da variação de fluxos e taxas: "vs. nov/2026", "vs. 3º tri/2026", "vs. 1 a 15/nov". */
export function comparedToLabel(period: PeriodLike): string {
  return `vs. ${shortPeriodLabel(period)}`;
}

/**
 * Complemento da variação de um estoque (valor numa data, como receita mensal e clientes ativos): o último dia do
 * período de comparação, que é a data da foto anterior: "vs. 15/nov", "vs. 30/nov".
 */
export function stockComparedToLabel(period: Pick<Period, "end">): string {
  const lastDay = localDayKey(new Date(Date.parse(period.end) - 1));
  const day = periodFromKey(`${lastDay}_${lastDay}`);
  return `vs. ${day ? shortPeriodLabel(day) : lastDay}`;
}
