"use client";

/** Resultado do escritório: receitas e despesas mês a mês. Uma escala só; o lucro fica na dica e na tabela ao lado. */
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ResultMonth } from "@/domain/partners/office-finance";
import { monthLabel } from "@/domain/partners/office-tasks";
import { CHART_COLORS, chartAxisTick, chartCursor, chartTooltipClassName } from "@/lib/chart-theme";
import { formatCurrency } from "@/lib/format";

/** Azul e laranja: distinguíveis em todos os tipos de daltonismo sobre o fundo escuro, ao contrário de verde e laranja. */
const SERIES = [
  { key: "income", label: "Receitas", color: CHART_COLORS.secondary },
  { key: "expense", label: "Despesas", color: CHART_COLORS.primary },
] as const;
/** O que ainda vai vencer aparece mais claro. */
const FORECAST_OPACITY = 0.45;

const Swatch = ({ color, faded }: { color: string; faded?: boolean }) => <span className="size-2.5 rounded-sm" style={{ backgroundColor: color, opacity: faded ? FORECAST_OPACITY : 1 }} aria-hidden />;

/** O mês em duas linhas ("jan" e "27"): os doze cabem lado a lado no celular. O recharts injeta x, y e payload. */
function MonthTick({ x, y, payload }: { x?: number | string; y?: number | string; payload?: { value?: unknown } }) {
  const month = String(payload?.value ?? "");
  return (
    <text x={x} y={y} textAnchor="middle" fontSize={chartAxisTick.fontSize} fill={chartAxisTick.fill}>
      <tspan x={x} dy="0.71em">
        {month ? monthLabel(month).slice(0, 3) : ""}
      </tspan>
      <tspan x={x} dy="1.2em">
        {month.slice(2, 4)}
      </tspan>
    </text>
  );
}

/** Ocupa a altura do cartão: ao lado da tabela, os dois terminam juntos. */
export function ResultChart({ months, thisMonth }: { months: readonly ResultMonth[]; thisMonth: string }) {
  const ahead = months.some((m) => m.month > thisMonth && (m.income || m.expense));
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        {SERIES.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <Swatch color={s.color} /> {s.label}
          </span>
        ))}
        {ahead ? (
          <span className="inline-flex items-center gap-1.5">
            {SERIES.map((s) => (
              <Swatch key={s.key} color={s.color} faded />
            ))}
            Previsto
          </span>
        ) : null}
      </div>
      <div className="relative min-h-64 flex-1" role="img" aria-label="Receitas e despesas de cada mês. Os valores estão na tabela.">
        <ResponsiveContainer width="100%" height="100%" className="absolute inset-0">
          <BarChart data={[...months]} margin={{ top: 8, right: 0, bottom: 0, left: 0 }} barCategoryGap="22%" barGap={2}>
            <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} />
            <XAxis dataKey="month" tick={<MonthTick />} axisLine={false} tickLine={false} interval={0} height={36} />
            <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} width={56} tickFormatter={(v: number) => formatCurrency(v, true).replace(/^R\$\s?/, "")} />
            <Tooltip
              cursor={chartCursor}
              content={({ active, payload }) => {
                const m = payload?.[0]?.payload as ResultMonth | undefined;
                if (!active || !m) return null;
                return (
                  <div className={chartTooltipClassName}>
                    <p className="mb-1 font-semibold first-letter:uppercase">
                      {monthLabel(m.month)}
                      {m.month > thisMonth ? ", previsto" : ""}
                    </p>
                    {SERIES.map((s) => (
                      <p key={s.key} className="flex items-center justify-between gap-4 text-muted">
                        <span className="inline-flex items-center gap-1.5">
                          <Swatch color={s.color} /> {s.label}
                        </span>
                        <span className="font-medium tabular-nums text-foreground">{formatCurrency(m[s.key])}</span>
                      </p>
                    ))}
                    <p className="mt-1 flex justify-between gap-4 border-t border-border pt-1 text-muted">
                      Lucro <span className="font-medium tabular-nums text-foreground">{formatCurrency(m.profit)}</span>
                    </p>
                  </div>
                );
              }}
            />
            {SERIES.map((s) => (
              <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false}>
                {months.map((m) => (
                  <Cell key={m.month} fillOpacity={m.month > thisMonth ? FORECAST_OPACITY : 1} />
                ))}
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}
