"use client";

/** XMLInter: exportar as notas em .zip ou planilha (seção 8.8), com o andamento do arquivo. */
import * as React from "react";
import { useRouter } from "next/navigation";
import { PackageOpen, RotateCcw } from "lucide-react";
import { addMonths } from "@/domain/partners/bank-calendar";
import { XML_LAYOUTS, type XmlLayout } from "@/domain/partners/xml-export";
import { XML_LAYOUT_LABELS } from "@/domain/partners/xml-texts";
import { formatBytes } from "@/domain/stored-files";
import { formatNumber } from "@/lib/format";
import { useLeaveGuard } from "@/components/files/file-drop-zone";
import { CONNECTION_LOST, TransferError, fetchFile, saveBlob } from "@/components/files/stored-file-transfer";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Progress } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { callAction, useRaise, type PortalAction } from "./use-run";
import { xmlExportHref } from "./xml-path";

export type StartExport = PortalAction<{ id: string; notes: number }>;

export interface XmlExportTarget {
  /** null = todos os que têm nota nos meses escolhidos. */
  clientIds: readonly string[] | null;
  /** "Todos os clientes com notas", "3 clientes", o nome de um */
  who: string;
  month: string;
  /** Já foi exportado e mudou: começa em só o que é novo. */
  onlyNew?: boolean;
}

export interface XmlExportProps {
  officeId: string;
  /** Meses oferecidos, do mais recente ao mais antigo. */
  months: readonly { value: string; label: string }[];
  start: StartExport;
}

const MAX_MONTHS = 12;
const LAYOUT_HINTS: Record<XmlLayout, string> = {
  pastas: "Um .zip com uma pasta por cliente e mês, e dentro dela saídas e entradas separadas. Leva junto a planilha das notas.",
  unica: "Um .zip com todos os XML juntos, para o sistema contábil que importa de uma pasta só. Leva junto a planilha das notas.",
  planilha: "Um arquivo do Excel com uma linha por nota, sem os XML.",
};

export function XmlExportButton({ target, children, variant = "outline", size, ...props }: XmlExportProps & { target: XmlExportTarget; children: React.ReactNode } & Pick<ButtonProps, "variant" | "size">) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant={variant} size={size} onClick={() => setOpen(true)}>
        <PackageOpen /> {children}
      </Button>
      <XmlExportDialog {...props} target={open ? target : null} onClose={() => setOpen(false)} />
    </>
  );
}

export function XmlExportDialog({ target, onClose, ...props }: XmlExportProps & { target: XmlExportTarget | null; onClose: (done: boolean) => void }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && !busy && onClose(false)}>
      <DialogContent hideClose={busy}>{target ? <ExportForm {...props} target={target} onBusy={setBusy} onClose={onClose} /> : null}</DialogContent>
    </Dialog>
  );
}

function ExportForm({ officeId, months, start, target, onBusy, onClose }: XmlExportProps & { target: XmlExportTarget; onBusy: (busy: boolean) => void; onClose: (done: boolean) => void }) {
  const router = useRouter();
  const raise = useRaise();
  const [from, setFrom] = React.useState(target.month);
  const [to, setTo] = React.useState(target.month);
  const [layout, setLayout] = React.useState<XmlLayout>("pastas");
  const [onlyNew, setOnlyNew] = React.useState(Boolean(target.onlyNew));
  const [error, setError] = React.useState<string | null>(null);
  const [step, setStep] = React.useState<"escolher" | "montando" | "baixando">("escolher");
  const [bytes, setBytes] = React.useState({ done: 0, total: 0 });
  /** Já aberta no servidor: se o arquivo não chegar, é ele que se pede de novo. */
  const [ready, setReady] = React.useState<{ id: string; notes: number } | null>(null);
  const abort = React.useRef<AbortController | null>(null);
  const busy = step !== "escolher";
  useLeaveGuard(busy);

  const chosen: string[] = [];
  for (let month = from; month <= to && chosen.length <= MAX_MONTHS; month = addMonths(month, 1)) chosen.push(month);
  const problem = !chosen.length ? "O último mês vem antes do primeiro." : chosen.length > MAX_MONTHS ? `Escolha até ${MAX_MONTHS} meses por vez.` : null;
  const change = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setReady(null);
    setError(null);
  };

  const move = (next: typeof step) => {
    setStep(next);
    onBusy(next !== "escolher");
  };
  const run = async () => {
    setError(null);
    setBytes({ done: 0, total: 0 });
    let opened = ready;
    if (!opened) {
      move("montando");
      const result = await callAction(() => start({ officeId, clientIds: target.clientIds, months: chosen, layout, onlyNew })).catch(raise);
      if (!result) return;
      if (!result.ok) {
        setError(result.error);
        return move("escolher");
      }
      setReady((opened = result.data));
    }
    move("baixando");
    const { signal } = (abort.current = new AbortController());
    try {
      const { blob, name } = await fetchFile(xmlExportHref(opened.id), { signal, onProgress: setBytes });
      saveBlob(blob, name ?? (layout === "planilha" ? "notas.xlsx" : "notas.zip"));
      toast.success(opened.notes === 1 ? "1 nota exportada" : `${formatNumber(opened.notes)} notas exportadas`);
      onBusy(false);
      onClose(true);
      router.refresh();
    } catch (e) {
      if (!signal.aborted) setError(e instanceof TransferError ? e.message : CONNECTION_LOST);
      move("escolher");
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem) void run();
      }}
      className="flex min-h-0 flex-col"
    >
      <DialogHeader>
        <DialogTitle>Exportar as notas</DialogTitle>
        <DialogDescription>{target.who}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        {busy ? (
          <div role="status" className="flex flex-col gap-2 text-sm text-muted">
            <Progress value={bytes.total ? (100 * bytes.done) / bytes.total : 0} showValue={bytes.total > 0} aria-label="Andamento do arquivo" />
            {step === "montando" ? "Separando as notas" : bytes.done ? `Baixando: ${formatBytes(bytes.done)}${bytes.total ? ` de ${formatBytes(bytes.total)}` : ""}` : "Montando o arquivo"}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4">
              <FormField label="De" htmlFor="xe-from">
                <Select id="xe-from" value={from} onChange={(e) => change(setFrom)(e.target.value)} options={[...months]} />
              </FormField>
              <FormField label="Até" htmlFor="xe-to">
                <Select id="xe-to" value={to} onChange={(e) => change(setTo)(e.target.value)} options={[...months]} />
              </FormField>
            </div>
            <FormField label="Como" htmlFor="xe-layout" hint={LAYOUT_HINTS[layout]}>
              <Select id="xe-layout" value={layout} onChange={(e) => change(setLayout)(e.target.value as XmlLayout)} options={XML_LAYOUTS.map((value) => ({ value, label: XML_LAYOUT_LABELS[value] }))} />
            </FormField>
            <Switch checked={onlyNew} onCheckedChange={change(setOnlyNew)} label="Só o que é novo" description="Nos meses já exportados, vai só o que chegou ou mudou depois." />
            <FormError message={problem ?? error} />
          </>
        )}
      </DialogBody>
      <DialogFooter>
        {step === "baixando" ? (
          <Button type="button" variant="outline" onClick={() => abort.current?.abort()}>
            Cancelar
          </Button>
        ) : (
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={() => onClose(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={busy} disabled={Boolean(problem)}>
              {ready ? <RotateCcw /> : <PackageOpen />} {ready ? "Tentar de novo" : "Exportar"}
            </Button>
          </>
        )}
      </DialogFooter>
    </form>
  );
}
