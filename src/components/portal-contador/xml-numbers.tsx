"use client";

/** XMLInter: os números que faltam na sequência de cada série (seção 8.8): pedir ao cliente ou dispensar com o motivo. */
import * as React from "react";
import Link from "next/link";
import { Check, RotateCcw, X } from "lucide-react";
import { formatAnyDocument } from "@/domain/partners/office-clients";
import { brDate, monthLabel } from "@/domain/partners/office-tasks";
import { countNumbers, parseRanges, type NumberRange, type XmlGap } from "@/domain/partners/xml-series";
import { rangeLabel, rangesText } from "@/domain/partners/xml-texts";
import type { XmlSeriesRow } from "@/domain/partners/xml-views";
import type { XmlNumbersView } from "@/server/accountant-portal/xml";
import { dateKey, formatNumber } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { WhatsAppLink } from "./app-parts";
import { useRun, type PortalAction } from "./use-run";
import { markText } from "./xml-month";
import { xmlHref } from "./xml-path";

type Row = XmlNumbersView["rows"][number];

/** Faixas mostradas por mês: com mais que isso, o que resolve é o pedido ou a dispensa de todas. */
const MAX_SHOWN = 24;
const REASONS = ["Não foi usado", "Foi inutilizado", "A nota não chegou a ser autorizada"];

interface Excusing {
  series: XmlSeriesRow;
  client: string;
  ranges: readonly NumberRange[];
}

export interface XmlNumberListProps {
  officeId: string;
  rows: readonly Row[];
  /** Sem elas (quem só consulta), a lista é de leitura. */
  actions?: { markAsked: PortalAction; excuse: PortalAction; restore: PortalAction };
}

export function XmlNumberList({ officeId, rows, actions }: XmlNumberListProps) {
  const [excusing, setExcusing] = React.useState<Excusing | null>(null);
  const asking = useRun(actions?.markAsked, () => undefined, toast.error);
  return (
    <>
      <ul className="flex flex-col gap-3">
        {rows.map(({ client, series, ask, askMonths, asked }) => (
          <li key={client.id} className="rounded-xl border border-border bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <div className="min-w-0">
                <Link href={xmlHref("notas", { cliente: client.id, mes: "todos" })} className="break-words font-semibold text-foreground hover:text-brand-fg hover:underline">
                  {client.name}
                </Link>
                {asked && ask ? <p className="text-xs text-muted">{markText("Pedido", asked)}</p> : null}
              </div>
              {actions && ask ? (
                <WhatsAppLink href={ask} label={`Pedir a ${client.name} pelo WhatsApp`} onOpen={() => asking.run({ officeId, clientId: client.id, months: askMonths }, null)}>
                  Pedir
                </WhatsAppLink>
              ) : null}
            </div>
            {series.map((s) => (
              <Series key={s.id} series={s} own={s.issuer === client.document} officeId={officeId} restore={actions?.restore} onExcuse={actions && ((gaps) => setExcusing({ series: s, client: client.name, ranges: gaps.map((g) => [g.from, g.to]) }))} />
            ))}
          </li>
        ))}
      </ul>
      <Dialog open={Boolean(excusing)} onOpenChange={(open) => !open && setExcusing(null)}>
        <DialogContent>{excusing && actions ? <ExcuseForm {...excusing} officeId={officeId} excuse={actions.excuse} onClose={() => setExcusing(null)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

type Excuse = (gaps: readonly XmlGap[]) => void;

function Range({ gap, onExcuse }: { gap: XmlGap; onExcuse?: Excuse }) {
  const text = <span className="font-medium tabular-nums">{rangeLabel(gap)}</span>;
  const className = "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-danger/40 bg-danger-soft px-2.5 text-sm text-danger-fg md:min-h-7";
  if (!onExcuse) return <span className={className}>{text}</span>;
  return (
    <button type="button" onClick={() => onExcuse([gap])} className={`${className} transition-colors hover:border-danger`} aria-label={`Dispensar ${rangeLabel(gap)}`} title="Dispensar">
      {text}
      <X className="size-3.5" aria-hidden />
    </button>
  );
}

function Series({ series: s, own, officeId, restore, onExcuse }: { series: XmlSeriesRow; own: boolean; officeId: string; restore?: PortalAction; onExcuse?: Excuse }) {
  const restoring = useRun(restore, () => undefined, toast.error);
  return (
    <section className="mt-3 flex flex-col gap-2 border-t border-border pt-3 text-sm">
      <h3 className="font-medium text-foreground">
        {s.label}
        {own ? null : <span className="font-normal text-muted"> do CNPJ {formatAnyDocument(s.issuer)}</span>}
      </h3>
      {s.months.map(({ month, gaps }) => {
        const either = gaps.filter((g) => g.or);
        return (
          <div key={month} className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[9rem_minmax(0,1fr)]">
            <p className="text-muted first-letter:uppercase sm:pt-1">{monthLabel(month)}</p>
            <div className="flex flex-wrap items-center gap-2">
              {gaps.slice(0, MAX_SHOWN).map((g) => (
                <Range key={g.from} gap={g} onExcuse={onExcuse} />
              ))}
              {gaps.length > MAX_SHOWN ? <span className="text-muted">e mais {formatNumber(gaps.length - MAX_SHOWN)}</span> : null}
              {onExcuse && gaps.length > 1 ? (
                <Button size="sm" variant="ghost" onClick={() => onExcuse(gaps)}>
                  Dispensar todos
                </Button>
              ) : null}
              {either.length ? (
                <p className="w-full text-xs text-muted">
                  {either.map(rangeLabel).join(", ")} {either.length === 1 && either[0].from === either[0].to ? "pode" : "podem"} ser de {monthLabel(either[0].or!)}.
                </p>
              ) : null}
            </div>
          </div>
        );
      })}
      {s.jumps.map((j) => (
        <div key={j.from} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
          <p className="min-w-0 flex-1 basis-64">
            Salto grande em {monthLabel(j.month)}: não há notas de {rangeLabel(j)}. Pode ser troca de sistema, ou faltam muitas notas. Não entra no pedido.
          </p>
          {onExcuse ? (
            <Button size="sm" variant="ghost" onClick={() => onExcuse([j])}>
              <Check /> Está certo
            </Button>
          ) : null}
        </div>
      ))}
      {s.scattered.length ? (
        <p className="text-muted">
          A numeração não segue uma sequência em {s.scattered.length === 1 ? monthLabel(s.scattered[0]) : `${formatNumber(s.scattered.length)} meses`}, e não dá para dizer o que falta.{s.model === "nfse" ? " É comum quando a prefeitura numera as notas de todos juntos." : ""}
        </p>
      ) : null}
      {!s.months.length && !s.jumps.length && !s.scattered.length ? <p className="text-success-fg">Nenhum número faltando.</p> : null}
      {s.excused.length ? (
        <details>
          <summary className="w-fit cursor-pointer text-muted hover:text-foreground">{s.excused.length === 1 ? "1 dispensa" : `${formatNumber(s.excused.length)} dispensas`}</summary>
          <ul className="mt-1 flex flex-col divide-y divide-border">
            {s.excused.map(({ numbers, ...e }) => (
              <li key={numbers} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                <p className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">
                  <b className="font-medium tabular-nums text-foreground">{rangesText(parseRanges(numbers))}</b>: {e.reason}{" "}
                  <span className="text-muted">
                    ({e.byName}, {brDate(dateKey(e.at))})
                  </span>
                </p>
                {restore ? (
                  <Button size="sm" variant="ghost" disabled={restoring.pending} onClick={() => restoring.run({ officeId, seriesId: s.id, numbers }, "Voltou a contar como falta")} aria-label={`Voltar a cobrar ${rangesText(parseRanges(numbers))}`}>
                    <RotateCcw /> Voltar a cobrar
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

/** Uma faixa pode ser encurtada; várias vão como estão na tela, sem o que há entre elas. */
function ExcuseForm({ series, client, ranges, officeId, excuse, onClose }: Excusing & { officeId: string; excuse: PortalAction; onClose: () => void }) {
  const single = ranges.length === 1;
  const [from, setFrom] = React.useState(String(ranges[0][0]));
  const [to, setTo] = React.useState(String(ranges[0][1]));
  const [reason, setReason] = React.useState("");
  const { error, pending, run } = useRun(excuse, onClose);
  const chosen = single ? [[Number(from), Number(to)] as const] : ranges;
  const valid = chosen.every(([first, last]) => first > 0 && first <= last);
  const count = valid ? countNumbers(chosen) : 0;
  const digits = (set: (text: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(e.target.value.replace(/\D/g, ""));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && reason.trim()) run({ officeId, seriesId: series.id, ranges: chosen, reason }, count === 1 ? "Número dispensado" : `${formatNumber(count)} números dispensados`);
      }}
      className="flex min-h-0 flex-col"
    >
      <DialogHeader>
        <DialogTitle>Dispensar números</DialogTitle>
        <DialogDescription>
          {series.label} de {client}. Deixam de contar como falta, e o motivo fica registrado.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        {single ? (
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
            <FormField label="Do número" htmlFor="xn-from">
              <Input id="xn-from" inputMode="numeric" maxLength={15} value={from} onChange={digits(setFrom)} invalid={!valid} />
            </FormField>
            <FormField label="Ao número" htmlFor="xn-to">
              <Input id="xn-to" inputMode="numeric" maxLength={15} value={to} onChange={digits(setTo)} invalid={!valid} />
            </FormField>
            {count > 1 ? <p className="col-span-2 text-sm text-muted">São {formatNumber(count)} números.</p> : null}
          </div>
        ) : (
          <p className="text-sm text-muted">
            <b className="font-medium text-foreground">{formatNumber(count)} números:</b> <span className="tabular-nums">{rangesText(ranges)}</span>
          </p>
        )}
        <FormField label="Motivo" htmlFor="xn-reason" required>
          <Input id="xn-reason" value={reason} maxLength={200} autoFocus onChange={(e) => setReason(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            {REASONS.map((text) => (
              <Button key={text} type="button" size="sm" variant="outline" aria-pressed={reason === text} onClick={() => setReason(text)}>
                {text}
              </Button>
            ))}
          </div>
        </FormField>
        <FormError message={valid ? error : "O primeiro número precisa vir antes do último."} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending} disabled={!valid || !reason.trim()}>
          Dispensar
        </Button>
      </DialogFooter>
    </form>
  );
}
