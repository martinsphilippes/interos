"use client";

/** XMLInter: o mês de cada cliente (seção 8.8): o que chegou, o que falta e o que já foi exportado. */
import * as React from "react";
import Link from "next/link";
import { MoonStar, PackageOpen, RotateCcw } from "lucide-react";
import { brDate } from "@/domain/partners/office-tasks";
import type { MonthSituation, XmlMark, XmlSum } from "@/domain/partners/office-xml";
import { MONTH_SITUATION_LABELS, pendingLabel } from "@/domain/partners/xml-texts";
import type { XmlMonthView } from "@/server/accountant-portal/xml";
import { dateKey, formatCurrency, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/components/ui/toast";
import { WhatsAppLink } from "./app-parts";
import { BulkBar, MarkAll, useMarked } from "./marked";
import { useRun, type PortalAction } from "./use-run";
import { XmlExportDialog, type StartExport, type XmlExportProps, type XmlExportTarget } from "./xml-export";
import { xmlHref } from "./xml-path";

type Row = XmlMonthView["rows"][number];

const SITUATION_VARIANTS: Record<MonthSituation, BadgeProps["variant"]> = { "sem-notas": "warning", mudou: "danger", pendente: "danger", pronto: "info", exportado: "success", "sem-movimento": "muted" };

export const markText = (word: string, mark: XmlMark): string => `${word} em ${brDate(dateKey(mark.at))} por ${mark.byName}`;

function Sum({ label, client, sum, href }: { label: string; client: string; sum: XmlSum; href: string }) {
  if (!sum.n)
    return (
      <span className="hidden text-right text-muted-light @4xl:block" aria-hidden>
        –
      </span>
    );
  return (
    <Link href={href} className="group text-sm @4xl:text-right" aria-label={`${label} de ${client}: ${formatNumber(sum.n)}, ${formatCurrency(sum.v / 100)}`}>
      <span className="text-muted @4xl:hidden">{label} </span>
      <b className="font-semibold text-foreground tabular-nums group-hover:text-brand-fg group-hover:underline">{formatNumber(sum.n)}</b>
      <span className="ml-1.5 text-muted tabular-nums @4xl:ml-0 @4xl:block @4xl:text-xs">{formatCurrency(sum.v / 100)}</span>
    </Link>
  );
}

function Situation({ row: r, month }: { row: Row; month: string }) {
  const { numbers, ...rest } = r.pending;
  const link = "text-danger-fg hover:underline";
  const others = pendingLabel({ ...rest, numbers: 0 });
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 text-xs text-muted @2xl:col-start-2 @2xl:row-span-2 @2xl:row-start-1 @4xl:col-start-4 @4xl:row-span-1">
      <Badge size="sm" variant={SITUATION_VARIANTS[r.situation]}>
        {MONTH_SITUATION_LABELS[r.situation]}
      </Badge>
      {numbers ? (
        <Link href={xmlHref("numeros", { cliente: r.id, mes: month })} className={link}>
          {pendingLabel({ numbers, unauthorized: 0, missingXml: 0, divergent: 0 })}
        </Link>
      ) : null}
      {others ? (
        <Link href={xmlHref("notas", { cliente: r.id, mes: month, estado: "pendente" })} className={link}>
          {others}
        </Link>
      ) : null}
      {r.exportedAt ? <span>{markText("Exportado", { at: r.exportedAt, byName: r.exportedByName ?? "" })}</span> : null}
      {r.noMovement ? <span>{markText("Marcado", r.noMovement)}</span> : null}
      {r.asked && r.ask ? <span>{markText("Pedido", r.asked)}</span> : null}
    </div>
  );
}

export interface XmlMonthListProps extends Omit<XmlExportProps, "start"> {
  month: string;
  rows: readonly Row[];
  /** Sem elas (quem só consulta), a lista abre as notas. */
  start?: StartExport;
  markAsked?: PortalAction;
  setNoMovement?: PortalAction<{ changed: number }>;
}

export function XmlMonthList({ officeId, months, month, rows, start, markAsked, setNoMovement }: XmlMonthListProps) {
  const marked = useMarked(rows);
  const [target, setTarget] = React.useState<XmlExportTarget | null>(null);
  const asking = useRun(markAsked, () => undefined, toast.error);
  const moving = useRun(setNoMovement, marked.clear, toast.error);
  const { selected } = marked;
  const canMark = Boolean(start || setNoMovement);
  const toExport = selected.filter((r) => r.exportable);
  const empty = selected.filter((r) => r.situation === "sem-notas");
  const setIdle = (list: readonly Row[], on: boolean) =>
    moving.run({ officeId, clientIds: list.map((r) => r.id), month, on }, ({ changed }) => (on ? (changed === 1 ? "Marcado sem movimento" : `${formatNumber(changed)} marcados sem movimento`) : "Voltou a esperar as notas"));
  const exportRows = (list: readonly Row[]) => setTarget({ clientIds: list.map((r) => r.id), who: list.length === 1 ? list[0].name : `${formatNumber(list.length)} clientes`, month, onlyNew: list.every((r) => r.situation === "mudou") });
  // Pela largura da lista, não da janela: uma coluna no celular, três no meio-termo e a tabela inteira quando cabe.
  const columns = cn(
    "grid gap-x-4 gap-y-2 @4xl:items-center",
    setNoMovement ? "@2xl:grid-cols-[minmax(0,1fr)_15rem_9rem] @4xl:grid-cols-[minmax(0,1fr)_6.5rem_6.5rem_15rem_9rem]" : "@2xl:grid-cols-[minmax(0,1fr)_15rem] @4xl:grid-cols-[minmax(0,1fr)_6.5rem_6.5rem_15rem]",
  );
  return (
    <>
      {canMark ? <MarkAll marked={marked} total={rows.length} /> : null}
      <div className="@container rounded-lg border border-border bg-surface">
        <div className={cn("border-b border-border px-3 py-2.5 text-xs font-medium text-muted", columns, "hidden @4xl:grid", canMark && "pl-10")} aria-hidden>
          <span>Cliente</span>
          <span className="text-right">Saídas</span>
          <span className="text-right">Entradas</span>
          <span>Situação</span>
        </div>
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id} className="flex gap-3 p-3 @4xl:items-center">
              {canMark ? <Checkbox className="mt-0.5 @4xl:mt-0" checked={marked.has(r.id)} aria-label={`Marcar ${r.name}`} onCheckedChange={(on) => marked.toggle(r.id, on === true)} /> : null}
              <div className={cn("min-w-0 flex-1", columns)}>
                <Link href={xmlHref("notas", { cliente: r.id, mes: month })} className="min-w-0 break-words font-medium text-foreground hover:text-brand-fg hover:underline">
                  {r.name}
                </Link>
                <div className={cn("flex-wrap gap-x-5 gap-y-1 @2xl:col-start-1 @4xl:contents", r.out.n || r.in.n ? "flex" : "hidden")}>
                  <Sum label="Saídas" client={r.name} sum={r.out} href={xmlHref("notas", { cliente: r.id, mes: month, lado: "saida" })} />
                  <Sum label="Entradas" client={r.name} sum={r.in} href={xmlHref("notas", { cliente: r.id, mes: month, lado: "entrada" })} />
                </div>
                <Situation row={r} month={month} />
                {setNoMovement && (r.ask || r.noMovement || r.situation === "sem-notas") ? (
                  <div className="flex flex-wrap gap-2 @2xl:col-start-3 @2xl:row-span-2 @2xl:row-start-1 @2xl:content-start @2xl:justify-end @4xl:col-start-5 @4xl:row-span-1">
                    {r.ask ? (
                      <WhatsAppLink href={r.ask} label={`Pedir a ${r.name} pelo WhatsApp`} onOpen={() => asking.run({ officeId, clientId: r.id, months: [month] }, null)}>
                        Pedir
                      </WhatsAppLink>
                    ) : null}
                    {r.situation === "sem-notas" ? (
                      <Button size="sm" variant="ghost" disabled={moving.pending} onClick={() => setIdle([r], true)} aria-label={`${r.name} não teve movimento`}>
                        <MoonStar /> Sem movimento
                      </Button>
                    ) : r.noMovement ? (
                      <Button size="sm" variant="ghost" disabled={moving.pending} onClick={() => setIdle([r], false)} aria-label={`Voltar a esperar as notas de ${r.name}`}>
                        <RotateCcw /> Desmarcar
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </div>
      <BulkBar label="Clientes marcados" count={selected.length} onClear={marked.clear}>
        {start && toExport.length ? (
          <Button size="sm" onClick={() => exportRows(toExport)}>
            <PackageOpen /> Exportar{toExport.length < selected.length ? ` ${formatNumber(toExport.length)}` : ""}
          </Button>
        ) : null}
        {setNoMovement && empty.length ? (
          <Button size="sm" variant="outline" loading={moving.pending} onClick={() => setIdle(empty, true)}>
            <MoonStar /> Sem movimento{empty.length < selected.length ? ` ${formatNumber(empty.length)}` : ""}
          </Button>
        ) : null}
      </BulkBar>
      {start ? (
        <XmlExportDialog
          officeId={officeId}
          months={months}
          start={start}
          target={target}
          onClose={(done) => {
            setTarget(null);
            if (done) marked.clear();
          }}
        />
      ) : null}
    </>
  );
}
