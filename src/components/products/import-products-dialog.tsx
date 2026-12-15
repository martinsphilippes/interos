"use client";
/**
 * Importação da planilha de cadastro de produtos (modelo 1.0): baixar o modelo (com o cadastro atual ou em branco) →
 * envio do .xlsx → prévia (o que será criado, alterado ou fica igual, com o de → para de cada campo, erros e avisos por
 * aba, linha e coluna) → gravação → relatório.
 * Nada é gravado antes da confirmação; a gravação recalcula tudo no servidor e recusa se o cadastro mudou desde a prévia.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, CheckCircle2, FileSpreadsheet, MessageSquareText, Upload, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { useLeaveGuard } from "@/components/files/file-drop-zone";
import { cn } from "@/lib/utils";
import { formatNumber } from "@/lib/format";
import { applyProductImportAction, previewProductImportAction } from "@/server/products/import-actions";
import type { EntryKind, ImportIssue, ImportPreview, ImportReport, PreviewEntry, PreviewSection } from "@/server/products/import/types";
import { DownloadProductTemplateStep } from "./download-product-template";

/** Mesmo limite do servidor (src/server/products/import/workbook.ts). */
const MAX_BYTES = 1_500_000;
const ACCEPT = ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const KIND_LABEL: Record<EntryKind, string> = { create: "Novo", update: "Alterado", unchanged: "Sem mudança" };
const KIND_VARIANT: Record<EntryKind, "success" | "info" | "muted"> = { create: "success", update: "info", unchanged: "muted" };

function fileProblem(file: File): string | null {
  if (!/\.xlsx$/i.test(file.name)) return "Envie a planilha em .xlsx (o modelo de cadastro do INTEROS).";
  if (file.size > MAX_BYTES) return "Arquivo grande demais (máximo 1,5 MB). Apague imagens e abas extras e tente de novo.";
  if (file.size === 0) return "O arquivo está vazio.";
  return null;
}

function formOf(file: File, planHash?: string): FormData {
  const form = new FormData();
  form.set("arquivo", file);
  if (planHash) form.set("planHash", planHash);
  return form;
}

export function ImportProductsDialog() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [file, setFile] = React.useState<File | null>(null);
  const [preview, setPreview] = React.useState<ImportPreview | null>(null);
  const [report, setReport] = React.useState<ImportReport | null>(null);
  const [pending, startTransition] = React.useTransition();
  useLeaveGuard(pending);

  const reset = () => {
    setFile(null);
    setPreview(null);
    setReport(null);
  };

  const close = (value: boolean) => {
    if (pending) return;
    setOpen(value);
    if (!value) {
      if (report) router.refresh();
      reset();
    }
  };

  const choose = (chosen: File | undefined) => {
    if (!chosen) return;
    const problem = fileProblem(chosen);
    if (problem) {
      toast.error(problem);
      return;
    }
    setFile(chosen);
    setPreview(null);
    startTransition(async () => {
      const result = await previewProductImportAction(formOf(chosen));
      if (!result.ok) {
        toast.error(result.error);
        setFile(null);
        return;
      }
      setPreview(result.data);
    });
  };

  const apply = () => {
    if (!file || !preview) return;
    startTransition(async () => {
      const result = await applyProductImportAction(formOf(file, preview.planHash));
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setReport(result.data);
      if (result.data.failures.length) toast.warning(`Importação concluída com ${result.data.failures.length} falha(s): veja o relatório.`);
      else toast.success("Planilha importada.");
      router.refresh();
    });
  };

  const canApply = Boolean(preview && file && preview.errors === 0 && preview.changes > 0);

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <FileSpreadsheet /> Importar planilha
      </Button>
      <Dialog open={open} onOpenChange={close}>
        <DialogContent size="xl">
          <DialogHeader>
            <DialogTitle>Importar planilha de cadastro</DialogTitle>
            <DialogDescription>
              Produtos, equipamentos, roteiros de implantação, módulos e pacotes do ERP pelo modelo de cadastro (.xlsx). Primeiro vem a prévia; nada é gravado antes da sua confirmação.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4 pb-4">
            {report ? (
              <ReportView report={report} />
            ) : preview ? (
              <PreviewView preview={preview} />
            ) : (
              <>
                <Step n={1} title="Baixe o modelo">
                  <DownloadProductTemplateStep />
                </Step>
                <Step n={2} title="Envie a planilha preenchida">
                  <FilePicker disabled={pending} pending={pending} fileName={file?.name} onFile={choose} />
                </Step>
              </>
            )}
          </DialogBody>
          <DialogFooter>
            {report ? (
              <Button onClick={() => close(false)}>Concluir</Button>
            ) : preview ? (
              <>
                <Button variant="outline" onClick={reset} disabled={pending}>
                  Escolher outro arquivo
                </Button>
                <Button onClick={apply} loading={pending} disabled={!canApply}>
                  {preview.errors > 0 ? "Corrija os erros para importar" : preview.changes === 0 ? "Nada a gravar" : `Gravar ${formatNumber(preview.changes)} ${preview.changes === 1 ? "registro" : "registros"}`}
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => close(false)} disabled={pending}>
                Cancelar
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------------------
// Passos: baixar o modelo e escolher o arquivo
// ---------------------------------------------------------------------------

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="flex gap-3">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand-fg" aria-hidden>
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <h3 className="text-sm font-semibold leading-6 text-foreground">
          <span className="sr-only">Passo {n}: </span>
          {title}
        </h3>
        {children}
      </div>
    </section>
  );
}

function FilePicker({ disabled, pending, fileName, onFile }: { disabled: boolean; pending: boolean; fileName?: string; onFile: (file: File | undefined) => void }) {
  const input = React.useRef<HTMLInputElement>(null);
  const [over, setOver] = React.useState(false);
  return (
    <div
      className={cn("flex flex-col items-center gap-3 rounded-lg border border-dashed border-border-strong px-4 py-8 text-center transition-colors", over && "border-brand bg-brand-soft/40", disabled && "opacity-70")}
      onDragOver={(e) => {
        if (disabled || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (disabled) return;
        e.preventDefault();
        onFile(e.dataTransfer.files?.[0]);
      }}
    >
      <FileSpreadsheet className="size-8 text-muted" aria-hidden />
      {pending ? (
        <p className="text-sm text-muted">Lendo {fileName ?? "a planilha"} e comparando com o cadastro…</p>
      ) : (
        <>
          <p className="text-sm text-foreground">Arraste a planilha preenchida para cá ou escolha o arquivo.</p>
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => input.current?.click()}>
            <Upload /> Escolher planilha (.xlsx)
          </Button>
          <p className="max-w-md text-xs text-muted">
            Use o modelo do passo 1 sem mover, renomear ou apagar abas e colunas (até 1,5 MB). Registros que já existem são encontrados pelo código do produto, SKU do equipamento, código do módulo ou nome do roteiro e
            do pacote: importar de novo atualiza, não duplica. Apagar uma linha não apaga nada no INTEROS (para tirar um produto de uso, marque Ativo? = Não).
          </p>
        </>
      )}
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        tabIndex={-1}
        disabled={disabled}
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          e.target.value = "";
          onFile(chosen);
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Prévia
// ---------------------------------------------------------------------------

function PreviewView({ preview }: { preview: ImportPreview }) {
  const totals = preview.sections.reduce(
    (acc, s) => ({ create: acc.create + s.counts.create, update: acc.update + s.counts.update, unchanged: acc.unchanged + s.counts.unchanged }),
    { create: 0, update: 0, unchanged: 0 },
  );
  const errors = preview.issues.filter((i) => i.severity === "error");
  const warnings = preview.issues.filter((i) => i.severity === "warning");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="mr-1 font-medium text-foreground">{preview.fileName}</span>
        <Badge variant="success">{formatNumber(totals.create)} novos</Badge>
        <Badge variant="info">{formatNumber(totals.update)} alterados</Badge>
        <Badge variant="muted">{formatNumber(totals.unchanged)} sem mudança</Badge>
        {errors.length ? <Badge variant="danger">{formatNumber(errors.length)} erros</Badge> : null}
        {warnings.length ? <Badge variant="warning">{formatNumber(warnings.length)} avisos</Badge> : null}
      </div>

      {errors.length ? (
        <div className="rounded-md border border-danger/35 bg-danger-soft p-3 text-sm text-danger-fg">
          <p className="flex items-center gap-2 font-medium">
            <XCircle className="size-4 shrink-0" aria-hidden /> Corrija {errors.length === 1 ? "o erro abaixo" : `os ${formatNumber(errors.length)} erros abaixo`} na planilha e envie de novo. Nada foi gravado.
          </p>
          <IssueList issues={errors} />
        </div>
      ) : preview.changes === 0 ? (
        <p className="rounded-md border border-border bg-surface-hover p-3 text-sm text-muted">Tudo o que está na planilha já está igual no INTEROS: não há nada a gravar.</p>
      ) : (
        <p className="flex items-center gap-2 rounded-md border border-success/30 bg-success-soft p-3 text-sm text-success-fg">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden /> Planilha sem erros. Confira o que muda e grave.
        </p>
      )}

      {warnings.length ? (
        <details className="rounded-md border border-warning/30 bg-warning-soft p-3 text-sm text-warning-fg" open={!errors.length}>
          <summary className="cursor-pointer font-medium">
            <AlertTriangle className="mr-1 inline size-4 align-text-bottom" aria-hidden /> {formatNumber(warnings.length)} {warnings.length === 1 ? "aviso" : "avisos"} para revisar (não impedem a importação)
          </summary>
          <IssueList issues={warnings} />
        </details>
      ) : null}

      {preview.sections
        .filter((s) => s.entries.length)
        .map((section) => (
          <SectionView key={section.key} section={section} />
        ))}

      {preview.notes.length ? (
        <div className="rounded-md border border-border p-3 text-sm">
          <p className="mb-2 flex items-center gap-2 font-medium text-foreground">
            <MessageSquareText className="size-4" aria-hidden /> Observações da equipe na planilha
          </p>
          <ul className="flex flex-col gap-1.5">
            {preview.notes.map((n, i) => (
              <li key={i} className="text-muted">
                <span className="text-foreground">{n.label}</span> ({n.sheet}, {n.where}): {n.text}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function IssueList({ issues }: { issues: ImportIssue[] }) {
  return (
    <ul className="mt-2 flex max-h-64 flex-col gap-1 overflow-y-auto pr-1">
      {issues.map((issue, i) => (
        <li key={i} className="leading-snug">
          <span className="font-medium">
            {issue.sheet}
            {issue.row ? `, linha ${issue.row}` : ""}
            {issue.column ? `, coluna ${issue.column}` : ""}
            {issue.field ? ` (${issue.field})` : ""}:
          </span>{" "}
          {issue.message}
        </li>
      ))}
    </ul>
  );
}

function SectionView({ section }: { section: PreviewSection }) {
  const changed = section.entries.filter((e) => e.kind !== "unchanged");
  const unchanged = section.entries.filter((e) => e.kind === "unchanged");
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-foreground">
        {section.title}
        <span className="text-xs font-normal text-muted">
          aba {section.sheet} · {formatNumber(section.counts.create)} novos · {formatNumber(section.counts.update)} alterados · {formatNumber(section.counts.unchanged)} sem mudança
        </span>
      </h3>
      {changed.length ? (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          {changed.map((entry, i) => (
            <EntryView key={i} entry={entry} />
          ))}
        </ul>
      ) : null}
      {unchanged.length ? (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer">{formatNumber(unchanged.length)} sem mudança</summary>
          <p className="mt-1">{unchanged.map((e) => e.label).join(" · ")}</p>
        </details>
      ) : null}
    </section>
  );
}

function EntryView({ entry }: { entry: PreviewEntry }) {
  return (
    <li className="flex flex-col gap-1.5 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={KIND_VARIANT[entry.kind]} size="sm">
          {KIND_LABEL[entry.kind]}
        </Badge>
        <span className="font-medium text-foreground">{entry.label}</span>
        <span className="text-xs text-muted">{entry.where}</span>
      </div>
      {entry.matchedBy ? <p className="text-xs text-warning-fg">Cadastro existente {entry.matchedBy}.</p> : null}
      {entry.kind === "create" && entry.summary ? <p className="text-xs text-muted">{entry.summary}</p> : null}
      {entry.changes.length ? (
        <dl className="grid gap-x-3 gap-y-1 text-xs sm:grid-cols-[minmax(8rem,auto)_1fr]">
          {entry.changes.map((c, i) => (
            <React.Fragment key={i}>
              <dt className="text-muted">{c.field}</dt>
              <dd className="flex flex-wrap items-center gap-1.5 text-foreground">
                <span className="text-muted line-through decoration-muted/60">{c.from}</span>
                <ArrowRight className="size-3 shrink-0 text-muted" aria-label="para" />
                <span>{c.to}</span>
              </dd>
            </React.Fragment>
          ))}
        </dl>
      ) : null}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Relatório
// ---------------------------------------------------------------------------

function ReportView({ report }: { report: ImportReport }) {
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className={cn("flex items-start gap-2 rounded-md border p-3", report.failures.length ? "border-warning/30 bg-warning-soft text-warning-fg" : "border-success/30 bg-success-soft text-success-fg")}>
        {report.failures.length ? <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />}
        <p>
          {report.fileName}: {formatNumber(report.created)} criados, {formatNumber(report.updated)} alterados e {formatNumber(report.unchanged)} sem mudança.
          {report.failures.length ? ` ${formatNumber(report.failures.length)} não puderam ser gravados: corrija e importe o mesmo arquivo de novo (o que já foi gravado não é duplicado).` : ""}
        </p>
      </div>
      {report.failures.length ? (
        <div>
          <p className="mb-1 font-medium text-foreground">Não gravados</p>
          <ul className="flex flex-col gap-1">
            {report.failures.map((f, i) => (
              <li key={i}>
                <span className="font-medium text-foreground">
                  {f.section} · {f.label}:
                </span>{" "}
                <span className="text-danger-fg">{f.error}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {report.warnings.length ? (
        <div>
          <p className="mb-1 font-medium text-foreground">Avisos da gravação</p>
          <ul className="flex flex-col gap-1 text-muted">
            {report.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="text-xs text-muted">Cada registro gravado entra no histórico (auditoria) do próprio cadastro, e a importação inteira fica registrada como “Planilha de produtos importada”.</p>
    </div>
  );
}
