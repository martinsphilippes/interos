"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Download, FileSpreadsheet, Pencil, Trash2 } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import {
  OFFICE_CLIENT_FIELDS,
  OFFICE_CLIENT_FIELD_LABELS,
  formatAnyDocument,
  importTemplateCsv,
  reviewImport,
  type ImportRowSituation,
  type OfficeClientDraft,
} from "@/domain/partners/office-clients";
import type { ImportPreview } from "@/server/accountant-portal/office-client-actions";
import { formatNumber } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Pagination, paginate } from "@/components/ui/pagination";
import { Switch } from "@/components/ui/switch";

interface Outcome {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
}
interface Row {
  line: number;
  draft: OfficeClientDraft;
}

const SITUATION: Record<ImportRowSituation, { label: string; plural: string; variant: "success" | "info" | "muted" | "danger" }> = {
  novo: { label: "Novo", plural: "Novos", variant: "success" },
  existente: { label: "Já cadastrado", plural: "Já cadastrados", variant: "info" },
  repetido: { label: "Repetido no arquivo", plural: "Repetidos", variant: "muted" },
  erro: { label: "Corrigir", plural: "Para corrigir", variant: "danger" },
};
const SITUATIONS = ["novo", "existente", "repetido", "erro"] as const;
const PAGE_SIZE = 25;

/** Importação em três passos: arquivo → revisão (corrigir ou remover linhas) → resultado. Nada é gravado antes da revisão. */
export function ImportOfficeClients({
  officeId,
  read,
  save,
}: {
  officeId: string;
  read: (form: FormData) => Promise<ActionResult<ImportPreview>>;
  save: (input: Record<string, unknown>) => Promise<ActionResult<Outcome>>;
}) {
  const router = useRouter();
  const [preview, setPreview] = React.useState<ImportPreview | null>(null);
  const [rows, setRows] = React.useState<Row[]>([]);
  const [filter, setFilter] = React.useState<ImportRowSituation | null>(null);
  const [page, setPage] = React.useState(1);
  const [editing, setEditing] = React.useState<Row | null>(null);
  const [updateExisting, setUpdateExisting] = React.useState(false);
  const [outcome, setOutcome] = React.useState<Outcome | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();

  const existing = React.useMemo(() => new Set(preview?.existing ?? []), [preview]);
  const reviewed = React.useMemo(() => {
    const checks = reviewImport(rows.map((r) => r.draft), existing);
    return rows.map((r, i) => ({ ...r, ...checks[i] }));
  }, [rows, existing]);
  const count = (s: ImportRowSituation) => reviewed.filter((r) => r.situation === s).length;
  const toSave = count("novo") + (updateExisting ? count("existente") : 0);

  const readFile = (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const form = new FormData();
    form.set("officeId", officeId);
    form.set("arquivo", file);
    start(async () => {
      const result = await read(form);
      if (!result.ok) return setError(result.error);
      setPreview(result.data);
      setRows(result.data.rows);
      setFilter(null);
      setPage(1);
    });
  };

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([importTemplateCsv()], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "modelo-clientes.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const submit = () => {
    setError(null);
    const wanted = reviewed.filter((r) => r.situation === "novo" || (updateExisting && r.situation === "existente")).map((r) => r.draft);
    start(async () => {
      const result = await save({ officeId, rows: wanted, updateExisting });
      if (!result.ok) return setError(result.error);
      setOutcome(result.data);
      router.refresh();
    });
  };

  if (outcome) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CheckCircle2 className="size-5 text-success" aria-hidden /> Importação concluída
          </CardTitle>
          <CardDescription>
            {formatNumber(outcome.created)} cliente(s) novo(s), {formatNumber(outcome.updated)} atualizado(s) e {formatNumber(outcome.unchanged)} já estava(m) igual(is).
            {outcome.skipped + outcome.failed > 0 ? ` ${formatNumber(outcome.skipped + outcome.failed)} não entrou(aram): o cadastro mudou depois da revisão.` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/portal-contador/meus-clientes">Ver meus clientes</Link>
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setOutcome(null);
              setPreview(null);
              setRows([]);
            }}
          >
            Importar outra planilha
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!preview) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Envie a planilha</CardTitle>
          <CardDescription>
            Excel (.xlsx) ou CSV, até 1,5 MB e 2.000 clientes. Pode ser o relatório do seu sistema contábil: basta ter as colunas de CPF ou CNPJ e de nome ou razão social. Você revisa tudo antes de gravar.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-border-strong p-8 text-center focus-within:border-brand hover:bg-surface-hover">
            <FileSpreadsheet className="size-8 text-muted" aria-hidden />
            <span className="font-medium text-foreground">{pending ? "Lendo a planilha…" : "Escolher planilha"}</span>
            <input type="file" accept=".xlsx,.csv,.txt" className="sr-only" disabled={pending} onChange={(e) => readFile(e.target.files?.[0])} onClick={(e) => (e.currentTarget.value = "")} />
          </label>
          <FormError message={error} />
          <Button variant="outline" onClick={downloadTemplate} className="self-start">
            <Download /> Baixar modelo
          </Button>
        </CardContent>
      </Card>
    );
  }

  const shown = filter ? reviewed.filter((r) => r.situation === filter) : reviewed;
  const current = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE_SIZE)));
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" role="group" aria-label="Filtrar por situação">
        {SITUATIONS.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={filter === s}
            onClick={() => {
              setFilter(filter === s ? null : s);
              setPage(1);
            }}
            className={`rounded-lg border bg-surface p-3 text-left transition-colors hover:bg-surface-hover ${filter === s ? "border-brand" : "border-border"}`}
          >
            <span className="block text-2xl font-semibold tabular-nums text-foreground">{formatNumber(count(s))}</span>
            <span className="text-sm text-muted">{SITUATION[s].plural}</span>
          </button>
        ))}
      </div>
      <p className="text-sm text-muted">
        Colunas lidas: {preview.recognized.map((f) => OFFICE_CLIENT_FIELD_LABELS[f]).join(", ")}.{preview.ignored.length ? ` Ignoradas: ${preview.ignored.slice(0, 12).join(", ")}${preview.ignored.length > 12 ? "…" : ""}.` : ""}
      </p>
      {count("existente") ? (
        <Switch checked={updateExisting} onCheckedChange={setUpdateExisting} label="Atualizar os já cadastrados" description="Troca os dados pelos da planilha. Célula vazia não apaga nada." />
      ) : null}
      {shown.length ? (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
          {paginate(shown, current, PAGE_SIZE).map((r) => (
            <li key={r.line} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted">Linha {r.line}</span>
                  <span className="font-medium text-foreground">{r.data?.tradeName ?? r.draft.tradeName ?? r.draft.legalName ?? "Sem nome"}</span>
                  <Badge size="sm" variant={SITUATION[r.situation].variant}>
                    {SITUATION[r.situation].label}
                  </Badge>
                </p>
                <p className="text-xs text-muted">{[r.data ? formatAnyDocument(r.data.document) : r.draft.document, r.draft.taxRegime, r.draft.email, r.draft.city].filter(Boolean).join(" · ")}</p>
                {r.situation === "erro" ? <p className="text-sm text-danger-fg">{Object.values(r.errors).join(" · ")}</p> : null}
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setEditing(r)} aria-label={`Editar linha ${r.line}`}>
                  <Pencil /> Editar
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setRows((x) => x.filter((y) => y.line !== r.line))} aria-label={`Remover linha ${r.line} da importação`}>
                  <Trash2 /> Remover
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-border bg-surface p-6 text-center text-sm text-muted">Nenhuma linha nesta situação.</p>
      )}
      {shown.length > PAGE_SIZE ? <Pagination page={current} pageSize={PAGE_SIZE} total={shown.length} onPageChange={setPage} /> : null}
      <FormError message={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={() => setPreview(null)} disabled={pending}>
          Voltar
        </Button>
        <Button onClick={submit} loading={pending} disabled={!toSave}>
          {toSave ? `Importar ${formatNumber(toSave)} cliente(s)` : "Nada para importar"}
        </Button>
      </div>
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent size="lg">
          {editing ? (
            <RowForm
              key={editing.line}
              row={editing}
              onClose={() => setEditing(null)}
              onSave={(draft) => {
                setRows((x) => x.map((y) => (y.line === editing.line ? { ...y, draft } : y)));
                setEditing(null);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RowForm({ row, onSave, onClose }: { row: Row; onSave: (draft: OfficeClientDraft) => void; onClose: () => void }) {
  const [draft, setDraft] = React.useState<OfficeClientDraft>(row.draft);
  const errors = reviewImport([draft], new Set())[0].errors;
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
    >
      <DialogHeader>
        <DialogTitle>Linha {row.line}</DialogTitle>
        <DialogDescription>A correção vale só para esta importação; o arquivo não muda.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 py-3 sm:grid-cols-2">
        {OFFICE_CLIENT_FIELDS.map((f) => (
          <FormField key={f} label={OFFICE_CLIENT_FIELD_LABELS[f]} htmlFor={`ir-${f}`} error={errors[f]}>
            <Input id={`ir-${f}`} value={draft[f] ?? ""} onChange={(e) => setDraft((d) => ({ ...d, [f]: e.target.value }))} maxLength={200} />
          </FormField>
        ))}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit">Aplicar</Button>
      </DialogFooter>
    </form>
  );
}
