"use client";

/** O uso do WhatsApp do escritório, mês a mês: quanto passou, quanto a Meta deve cobrar e em quanto tempo se respondeu. */
import * as React from "react";
import { CHAT_BILLING_LABELS, CHAT_PRICES, FREE_REPLIES, WAIT_BUCKETS, WAIT_BUCKET_LABELS } from "@/domain/partners/office-chat";
import { monthLabel } from "@/domain/partners/office-tasks";
import type { ChannelView, MonthUse } from "@/server/accountant-portal/chat-settings";
import { formatCurrency, formatNumber } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";

const PAID = ["servico", "utilidade", "divulgacao", "autenticacao"] as const;

const title = (text: string) => `${text[0].toUpperCase()}${text.slice(1)}`;

export function UseCard({ channels, use }: { channels: readonly ChannelView[]; use: Readonly<Record<string, MonthUse[]>> }) {
  const numbers = channels.filter((c) => use[c.id]);
  const [channelId, setChannelId] = React.useState(numbers[0].id);
  const months = use[channelId] ?? use[numbers[0].id];
  const [month, setMonth] = React.useState(months[0].month);
  const now = months.find((m) => m.month === month) ?? months[0];
  const free = now.billed.gratis ?? 0;
  const paid = PAID.flatMap((kind) => {
    const count = now.billed[kind] ?? 0;
    return count ? [{ kind, count, reais: count * CHAT_PRICES[kind] }] : [];
  });
  const answered = WAIT_BUCKETS.reduce((sum, b) => sum + now.waits[b], 0);
  const quick = now.waits["15min"] + now.waits["1h"];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Uso do mês</CardTitle>
        <div className="mt-2 flex flex-col gap-2">
          {numbers.length > 1 ? <Select aria-label="Número" value={channelId} onChange={(e) => setChannelId(e.target.value)} options={numbers.map((n) => ({ value: n.id, label: n.label }))} /> : null}
          {/* O custo de cada mês já aparece na lista, para comparar sem abrir um por um. */}
          {months.length > 1 ? (
            <Select aria-label="Mês" value={now.month} onChange={(e) => setMonth(e.target.value)} options={months.map((m) => ({ value: m.month, label: `${title(monthLabel(m.month))} · ${formatCurrency(m.reais)}` }))} />
          ) : (
            <p className="text-sm text-muted">{title(monthLabel(now.month))}</p>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-5 pt-1">
        <dl className="grid grid-cols-2 gap-3">
          {(
            [
              ["Recebidas", now.received],
              ["Mandadas", now.sent],
            ] as const
          ).map(([label, n]) => (
            <div key={label} className="flex flex-col-reverse rounded-lg bg-surface-hover px-3 py-2">
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="text-xl font-semibold tabular-nums text-foreground">{formatNumber(n)}</dd>
            </div>
          ))}
        </dl>

        <section aria-label="Custo">
          <p className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-foreground">Respostas grátis</span>
            <span className="tabular-nums text-muted">
              {formatNumber(free)} de {formatNumber(FREE_REPLIES)}
            </span>
          </p>
          <Progress value={(free / FREE_REPLIES) * 100} size="sm" className="mt-1.5" aria-label={`${formatNumber(free)} de ${formatNumber(FREE_REPLIES)} respostas grátis usadas`} />
          <dl className="mt-3 flex flex-col gap-1.5 text-sm">
            {paid.map(({ kind, count, reais }) => (
              <div key={kind} className="flex items-baseline justify-between gap-3">
                <dt className="text-foreground">
                  {CHAT_BILLING_LABELS[kind]} <span className="text-muted">· {formatNumber(count)}</span>
                </dt>
                <dd className="tabular-nums text-foreground">{formatCurrency(reais)}</dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-3 border-t border-border pt-1.5 font-medium">
              <dt className="text-foreground">Custo estimado</dt>
              <dd className="tabular-nums text-foreground">{formatCurrency(now.reais)}</dd>
            </div>
          </dl>
          <p className="mt-1.5 text-xs text-muted">Pela tabela da Meta, sem impostos. Quem cobra é ela, direto do escritório.</p>
        </section>

        {answered ? (
          <section aria-label="Tempo até a primeira resposta">
            <p className="text-sm text-foreground">
              <span className="font-medium">{formatNumber(Math.round((quick / answered) * 100))}%</span> das conversas tiveram resposta em até 1 hora
            </p>
            <ul className="mt-2 flex flex-col gap-2">
              {WAIT_BUCKETS.map((b) => (
                <li key={b} className="grid grid-cols-[6.5rem_minmax(0,1fr)_2.5rem] items-center gap-2 text-xs">
                  <span className="text-muted">{WAIT_BUCKET_LABELS[b]}</span>
                  <span className="h-2" aria-hidden>
                    <span className="block h-full rounded-r bg-brand" style={{ width: `${(now.waits[b] / answered) * 100}%` }} />
                  </span>
                  <span className="text-right tabular-nums text-foreground">{formatNumber(now.waits[b])}</span>
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-xs text-muted">Só conta o horário de atendimento.</p>
          </section>
        ) : null}
      </CardContent>
    </Card>
  );
}
