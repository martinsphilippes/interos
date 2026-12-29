"use client";

/** XMLInter: o que entrou e o que saiu (seção 8.8), e as peças que o resumo da importação também usa. */
import * as React from "react";
import Link from "next/link";
import { Download, PackageOpen, Undo2, Upload } from "lucide-react";
import { monthLabel } from "@/domain/partners/office-tasks";
import type { XmlTally } from "@/domain/partners/office-xml";
import type { XmlProblemFile } from "@/domain/partners/xml-import";
import { XML_LAYOUT_LABELS, tallyFacts } from "@/domain/partners/xml-texts";
import type { XmlExportRow, XmlImportRow, XmlMoveRow } from "@/server/accountant-portal/xml";
import type { XmlTurn } from "@/server/accountant-portal/xml-actions";
import { formatDateTime, formatNumber } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toast";
import { inTurns, useRun, type PortalAction } from "./use-run";
import { xmlExportHref, xmlHref } from "./xml-path";

/** "120 notas novas · 5 eventos · 8 repetidas" */
export function ImportFacts({ tally }: { tally: XmlTally }) {
  const facts = tallyFacts(tally);
  if (!facts.length) return "Nenhum documento lido.";
  return facts.map(({ n, label, hint }, i) => (
    <span key={label} title={hint}>
      {i ? " · " : ""}
      <b className="font-semibold text-foreground tabular-nums">{formatNumber(n)}</b> {label}
    </span>
  ));
}

/** Arquivos que não entraram, reunidos pelo motivo: numa pasta grande, quase sempre é o mesmo para todos. */
export function ProblemList({ refused, problems, open }: { refused: number; problems: readonly XmlProblemFile[]; open?: boolean }) {
  if (!refused) return null;
  const reasons = new Map<string, string[]>();
  for (const { reason, file } of problems) reasons.set(reason, [...(reasons.get(reason) ?? []), file]);
  return (
    <details className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger-fg" open={open || problems.length <= 3}>
      <summary className="cursor-pointer font-medium">{refused === 1 ? "1 arquivo não entrou" : `${formatNumber(refused)} arquivos não entraram`}</summary>
      <dl className="mt-2 flex max-h-52 flex-col gap-2 overflow-y-auto scrollbar-thin">
        {[...reasons].map(([reason, files]) => (
          <div key={reason} className="[overflow-wrap:anywhere]">
            <dt className="font-medium">{reason}</dt>
            <dd className="text-foreground">{files.join(", ")}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function UndoImportButton({ officeId, row, undo, onDone, className }: { officeId: string; row: Pick<XmlImportRow, "id" | "status" | "tally">; undo: PortalAction<XmlTurn>; onDone?: () => void; className?: string }) {
  const [open, setOpen] = React.useState(false);
  const { pending, run } = useRun(inTurns(undo), () => onDone?.(), toast.error);
  const { added } = row.tally;
  const undone = ({ notes }: XmlTurn): string => {
    const left = notes ? (notes === 1 ? "saiu 1 nota" : `saíram ${formatNumber(notes)} notas`) : added ? "as notas ficaram, porque vieram também em outra importação" : "";
    return `Importação desfeita${left ? `: ${left}` : ""}`;
  };
  return (
    <>
      <Button variant="ghost" size="sm" className={className} loading={pending} onClick={() => setOpen(true)}>
        <Undo2 /> Desfazer
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        destructive
        title="Desfazer a importação?"
        description={`${row.status === "andamento" ? "Ela ainda está em andamento, e o que falta chegar não entra mais. " : ""}${added ? `Sai o que só veio nela: ${added === 1 ? "1 nota" : `até ${formatNumber(added)} notas`}. ` : ""}O que ela completou em notas que já estavam aqui continua valendo.`}
        confirmLabel="Desfazer"
        onConfirm={() => run({ officeId, id: row.id }, undone)}
      />
    </>
  );
}

const AGAIN = "Para o resto, importe de novo: nada entra duas vezes.";

const STATUS_NOTES: Partial<Record<XmlImportRow["status"], string>> = {
  andamento: "Em andamento.",
  interrompida: `A página foi fechada no meio, e o que já tinha chegado entrou. ${AGAIN}`,
  desfazendo: "Parou no meio de desfazer. Desfaça de novo para terminar.",
};

const noteOf = ({ status, unsent }: XmlImportRow): string | undefined =>
  STATUS_NOTES[status] ?? (unsent ? `Parou antes do fim: ${unsent === 1 ? "1 arquivo não chegou" : `${formatNumber(unsent)} arquivos não chegaram`}. ${AGAIN}` : undefined);

function ImportMove({ row, officeId, undo }: { row: XmlImportRow; officeId: string; undo?: PortalAction<XmlTurn> }) {
  const { status, undone } = row;
  const gone = status === "desfeita";
  const note = noteOf(row);
  const more = row.clientCount - row.clients.length;
  return (
    <>
      <p className={gone ? "text-muted line-through" : "text-muted"}>
        <ImportFacts tally={row.tally} />
      </p>
      {gone && undone ? (
        <p className="text-muted">
          Desfeita por {undone.byName} em {formatDateTime(undone.at)}.
        </p>
      ) : (
        <>
          {note ? <p className="text-warning-fg">{note}</p> : null}
          {row.months.length ? (
            <p className="text-muted">
              {row.months.map((m, i) => (
                <React.Fragment key={m.month}>
                  {i ? ", " : ""}
                  <Link href={xmlHref("clientes", { mes: m.month })} className="text-brand-fg hover:underline">
                    {monthLabel(m.month)}
                  </Link>{" "}
                  ({formatNumber(m.n)})
                </React.Fragment>
              ))}
              {row.clients.length ? `: ${row.clients.map((c) => c.name).join(", ")}${more ? ` e mais ${formatNumber(more)}` : ""}` : ""}
            </p>
          ) : null}
        </>
      )}
      <ProblemList refused={row.refused} problems={row.problems} />
      {undo && row.tally.read && !gone ? <UndoImportButton officeId={officeId} row={row} undo={undo} className="-ml-3 self-start" /> : null}
    </>
  );
}

function ExportMove({ row, canExport }: { row: XmlExportRow; canExport: boolean }) {
  const more = row.clientCount - row.clients.length;
  const months = row.months.length > 2 ? `${monthLabel(row.months[0])} a ${monthLabel(row.months.at(-1)!)}` : row.months.map(monthLabel).join(" e ");
  return (
    <>
      <p className="text-muted">
        <b className="font-semibold text-foreground tabular-nums">{formatNumber(row.notes)}</b> {row.notes === 1 ? "nota" : "notas"} de {months}: {row.clients.map((c) => c.name).join(", ")}
        {more ? ` e mais ${formatNumber(more)}` : ""}
      </p>
      <p className="text-muted">
        {XML_LAYOUT_LABELS[row.layout]}
        {row.onlyNew ? ", só o que era novo" : ""}
      </p>
      {row.delivered ? null : <p className="text-warning-fg">O arquivo não chegou inteiro, e os meses não foram marcados como exportados.</p>}
      {canExport ? (
        <a href={xmlExportHref(row.id)} className={buttonVariants({ size: "sm", variant: "outline", className: "self-start" })}>
          <Download /> {row.delivered ? "Baixar de novo" : "Baixar"}
        </a>
      ) : null}
    </>
  );
}

export function XmlMoveList({ officeId, rows, canExport, undo }: { officeId: string; rows: readonly XmlMoveRow[]; canExport: boolean; undo?: PortalAction<XmlTurn> }) {
  return (
    <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
      {rows.map((row) => (
        <li key={row.id} className="flex gap-3 p-3 sm:p-4">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-hover text-muted [&_svg]:size-4" aria-hidden>
            {row.type === "importacao" ? <Upload /> : <PackageOpen />}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm">
            <p className="flex flex-wrap items-baseline justify-between gap-x-4">
              <b className="font-semibold text-foreground">{row.type === "importacao" ? "Importação" : "Exportação"}</b>
              <span className="text-muted">
                {row.byName}, {formatDateTime(row.at)}
              </span>
            </p>
            {row.type === "importacao" ? <ImportMove row={row} officeId={officeId} undo={undo} /> : <ExportMove row={row} canExport={canExport} />}
          </div>
        </li>
      ))}
    </ul>
  );
}
