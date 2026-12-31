"use client";

/** Carnê do contrato: «Gerar carnê» (escolher os meses, emitir os boletos e abrir o PDF) e a situação dos já gerados. */
import * as React from "react";
import { AlertTriangle, BookOpen, Landmark, Printer, Square, Undo2 } from "lucide-react";
import { CARNE_DEFAULT_MONTHS, CARNE_MAX_MONTHS, CARNE_MONTH_CHOICES, carnePdfHref, carnesOf } from "@/domain/carne";
import type { Billing } from "@/domain/types";
import { formatCurrency, formatDate, plural } from "@/lib/format";
import { previewBulkEmissionAction } from "@/server/finance/actions";
import { prepareCarneAction, previewCarneAction, undoCarneAction } from "@/server/finance/carne-actions";
import type { CarnePreview } from "@/server/finance/carne";
import type { BulkEmissionPreview } from "@/server/finance/bulk";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { BulkEmissionDialog, emitOne, Lines, PreviewButton, useBulkRunner, useListRefresh, type Line } from "./bulk-actions";
import { useFinanceAccess } from "./finance-access";
import { useFinanceAction } from "./use-finance-action";

export function CarneBadge({ billing }: { billing: Pick<Billing, "carne" | "status"> }) {
  if (!billing.carne || billing.status === "cancelada") return null;
  return (
    <Badge variant="outline" size="sm" title="Folha de carnê impresso: fica fora do envio pelo WhatsApp">
      Carnê {billing.carne.sheet}/{billing.carne.total}
    </Badge>
  );
}

function PdfLink({ contractId, carneId }: { contractId: string; carneId: string }) {
  return (
    <a href={carnePdfHref(contractId, carneId)} target="_blank" rel="noopener noreferrer" className={buttonVariants({ className: "h-11 md:h-9" })}>
      <Printer /> Abrir para imprimir
    </a>
  );
}

/** Carnês do contrato: imprimir de novo, emitir o que falta, desfazer e o aviso de recolher o papel. */
export function CarneStrip({ contractId, billings }: { contractId: string; billings: Billing[] }) {
  const { billings: access, values } = useFinanceAccess();
  const { refresh } = useListRefresh();
  const { pending, run } = useFinanceAction();
  const [preview, setPreview] = React.useState<BulkEmissionPreview | null>(null);
  const [asking, setAsking] = React.useState<string | null>(null);
  if (!access.boletoView) return null;
  const carnes = carnesOf(billings);
  if (carnes.length === 0) return null;
  return (
    <>
      <ul className="mx-4 mb-3 flex flex-col divide-y divide-border rounded-lg border border-border md:mx-5">
        {carnes.map((c) => (
          <li key={c.id} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 text-sm">
              <p className="font-medium">
                Carnê de {plural(c.total, "folha")} · {formatDate(c.firstDue)} a {formatDate(c.lastDue)}
              </p>
              <p className="text-xs text-muted">
                {[c.open.length > 0 ? `${plural(c.open.length, "folha")} a pagar` : null, c.paid > 0 ? plural(c.paid, "paga") : null, c.missing.length > 0 ? `${c.missing.length === 1 ? "falta" : "faltam"} ${plural(c.missing.length, "boleto")} para imprimir` : null].filter(Boolean).join(" · ")}
              </p>
              {c.cancelled > 0 ? (
                <p className="mt-1 flex items-start gap-1.5 text-xs text-warning-fg">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  {plural(c.cancelled, "folha")} {c.cancelled === 1 ? "foi cancelada" : "foram canceladas"}: recolha o carnê do cliente{c.open.length > 0 ? " e gere outro" : ""}.
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              {access.bankEmit && c.open.length > 0 ? (
                <Button variant="ghost" size="sm" className="h-11 md:h-9" onClick={() => setAsking(c.id)}>
                  <Undo2 /> Desfazer
                </Button>
              ) : null}
              {c.missing.length > 0 && access.bankEmit ? (
                <PreviewButton ids={c.missing} action={() => previewBulkEmissionAction({ billingIds: c.missing })} onPreview={setPreview}>
                  <Landmark /> Emitir {plural(c.missing.length, "boleto")}
                </PreviewButton>
              ) : c.missing.length === 0 && c.open.length > 0 && values ? (
                <PdfLink contractId={contractId} carneId={c.id} />
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {preview ? <BulkEmissionDialog preview={preview} onEnd={refresh} onClose={() => setPreview(null)} /> : null}
      <Dialog open={asking !== null} onOpenChange={(o) => !o && !pending && setAsking(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Desfazer o carnê?</DialogTitle>
            <DialogDescription>Os boletos continuam valendo no banco e voltam para «Enviar boletos». Se o cliente já recebeu o papel, recolha.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" className="h-11 md:h-9" onClick={() => setAsking(null)} disabled={pending}>
              Voltar
            </Button>
            <Button className="h-11 md:h-9" loading={pending} onClick={() => run(() => undoCarneAction({ contractId, carneId: asking }), "Carnê desfeito", () => setAsking(null))}>
              Desfazer o carnê
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function GenerateCarneButton({ contractId, clientName }: { contractId: string; clientName: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} className="h-11 md:h-9">
        <BookOpen /> Gerar carnê
      </Button>
      {open ? <CarneDialog contractId={contractId} clientName={clientName} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

const key = (installment: number) => `p${installment}`;

function CarneDialog({ contractId, clientName, onClose }: { contractId: string; clientName: string; onClose: () => void }) {
  const id = React.useId();
  const { refresh } = useListRefresh();
  const runner = useBulkRunner(refresh);
  const [months, setMonths] = React.useState(String(CARNE_DEFAULT_MONTHS));
  const [start, setStart] = React.useState("");
  const [loaded, setLoaded] = React.useState<{ key: string; preview?: CarnePreview; error?: string } | null>(null);
  const [checked, setChecked] = React.useState(false);
  const [carneId, setCarneId] = React.useState<string | null>(null);
  const [preparing, setPreparing] = React.useState(false);

  const count = Number(months);
  const valid = Number.isInteger(count) && count >= 1 && count <= CARNE_MAX_MONTHS;
  const wanted = `${months}|${start}`;
  // A prévia acompanha a escolha; a resposta de uma escolha antiga é descartada.
  React.useEffect(() => {
    if (!valid || carneId) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const r = await previewCarneAction({ contractId, months: count, start: start ? Number(start) : undefined });
        if (!stale) setLoaded(r.ok ? { key: wanted, preview: r.data } : { key: wanted, error: r.error });
      } catch {
        if (!stale) setLoaded({ key: wanted, error: "Sem resposta do INTEROS: confira a conexão e escolha os meses de novo" });
      }
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [valid, carneId, contractId, count, start, wanted]);

  const preview = loaded?.preview;
  const loading = valid && !carneId && loaded?.key !== wanted;
  const sheets = preview?.sheets ?? [];
  const toEmit = sheets.filter((s) => !s.ready);
  const toCheck = toEmit.filter((s) => s.needsCheck);
  const blocked = sheets.some((s) => s.problem);
  const { state, results, note } = runner;
  const started = preparing || carneId !== null;
  const okCount = results.filter((r) => r.tone !== "erro" && !r.unready && !r.stop).length;
  const allDone = carneId !== null && state !== "rodando" && okCount === toEmit.length;

  const lines = sheets.map((s): Line => ({
    id: key(s.installment),
    title: `${formatDate(s.dueDate)} · ${formatCurrency(s.amount)}`,
    detail: s.ready ? `${s.label} · boleto já emitido` : results.some((r) => r.id === key(s.installment)) ? s.label : `${s.label} · boleto a emitir`,
    ...(s.problem ? { note: { text: s.problem, tone: "erro" as const } } : {}),
  }));

  const generate = async () => {
    setPreparing(true);
    try {
      const r = await prepareCarneAction({ contractId, months: count, start: start ? Number(start) : undefined });
      if (!r.ok) return void toast.error(r.error);
      setCarneId(r.data.carneId);
      const ids = new Map(r.data.sheets.filter((s) => !s.ready).map((s) => [key(s.installment), s.billingId]));
      const manual = new Set(toCheck.map((s) => key(s.installment)));
      if (ids.size === 0) return refresh();
      await runner.start([...ids.keys()], (k) => emitOne(ids.get(k)!, manual.has(k) ? checked : undefined));
    } catch {
      toast.error("Sem resposta do INTEROS: recarregue a página do contrato e veja como ficou o carnê");
    } finally {
      setPreparing(false);
    }
  };
  const busy = preparing || state === "rodando";

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Gerar carnê</DialogTitle>
          <DialogDescription>{clientName} · boletos impressos juntos, 3 por página, com capa</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3 text-sm [&>*]:shrink-0">
          {!started ? (
            <>
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium" id={`${id}-m`}>
                  Quantos meses
                </span>
                <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby={`${id}-m`}>
                  {CARNE_MONTH_CHOICES.map((n) => (
                    <Button key={n} type="button" variant={count === n ? "primary" : "outline"} aria-pressed={count === n} className="h-11 min-w-14 md:h-9" onClick={() => setMonths(String(n))}>
                      {n}
                    </Button>
                  ))}
                  <Input type="number" inputMode="numeric" min={1} max={CARNE_MAX_MONTHS} value={months} onChange={(e) => setMonths(e.target.value)} aria-label={`Outra quantidade de meses, até ${CARNE_MAX_MONTHS}`} aria-invalid={!valid || undefined} className="h-11 w-24 md:h-9" />
                </div>
                {!valid ? <p className="text-xs text-danger-fg">Escolha de 1 a {CARNE_MAX_MONTHS} meses.</p> : null}
              </div>
              {preview && preview.starts.length > 1 ? (
                <FormField label="Primeiro vencimento" htmlFor={`${id}-s`}>
                  <Select id={`${id}-s`} value={start || String(preview.starts[0].installment)} onChange={(e) => setStart(e.target.value)} options={preview.starts.map((s) => ({ value: String(s.installment), label: formatDate(s.dueDate) }))} />
                </FormField>
              ) : null}
            </>
          ) : null}
          {loaded?.error && !loading ? (
            <p className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-xs text-danger-fg" role="alert">
              {loaded.error}
            </p>
          ) : null}
          {preview?.notReady ? (
            <p className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-xs text-danger-fg" role="alert">
              {preview.notReady}
            </p>
          ) : null}
          {!started
            ? preview?.warnings.map((w) => (
                <p key={w} className="flex items-start gap-1.5 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-fg">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {w}
                </p>
              ))
            : null}
          {started ? (
            <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface-muted px-3 py-2" role="status">
              <p className="font-medium">
                {busy
                  ? state === "rodando"
                    ? `Emitindo ${Math.min(results.length + 1, toEmit.length)} de ${toEmit.length}… não feche esta tela`
                    : "Preparando as folhas…"
                  : allDone
                    ? "Carnê pronto para imprimir"
                    : `${okCount} de ${toEmit.length} boletos emitidos. O carnê só imprime com todos: continue depois em «Emitir boletos», na página do contrato.`}
              </p>
              {note ? <p className="text-xs text-warning-fg">{note}</p> : null}
            </div>
          ) : null}
          {!started && toCheck.length > 0 && !preview?.notReady ? (
            <Checkbox checked={checked} onCheckedChange={(v) => setChecked(v === true)} label="Conferi no Net Empresa: não há boleto das mensalidades que estavam para emissão manual" description={toCheck.map((s) => s.label).join(", ")} />
          ) : null}
          {lines.length > 0 ? <Lines wide lines={lines} results={new Map(results.map((r) => [r.id, r]))} /> : loading ? <p className="text-muted">Montando as folhas…</p> : null}
          {!started && preview ? <p className="text-xs text-muted">Nada é enviado ao cliente. Os boletos do carnê ficam fora da lista «Enviar boletos».</p> : null}
        </DialogBody>
        <DialogFooter>
          {state === "rodando" ? (
            <Button variant="outline" onClick={runner.requestStop} disabled={runner.stopping} className="h-11 md:h-9">
              <Square /> {runner.stopping ? "Parando depois deste…" : "Parar"}
            </Button>
          ) : (
            <Button variant="outline" onClick={onClose} disabled={preparing} className="h-11 md:h-9">
              {started ? "Fechar" : "Voltar"}
            </Button>
          )}
          {allDone && carneId && !busy ? (
            <PdfLink contractId={contractId} carneId={carneId} />
          ) : !carneId ? (
            <Button onClick={generate} loading={preparing || loading} disabled={!valid || !preview || Boolean(loaded?.error) || Boolean(preview.notReady) || blocked || (toCheck.length > 0 && !checked)} className="h-11 md:h-9">
              <Landmark /> {toEmit.length > 0 ? `Emitir ${plural(toEmit.length, "boleto")} e gerar` : "Gerar carnê"}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
