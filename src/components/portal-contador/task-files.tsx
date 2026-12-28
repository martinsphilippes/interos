"use client";

import * as React from "react";
import { Send, Smartphone, Trash2 } from "lucide-react";
import { DRIVE_ACCEPT, driveFileProblem, placeLabel } from "@/domain/partners/office-drive";
import type { TaskRow } from "@/domain/partners/office-tasks";
import { formatBytes } from "@/domain/stored-files";
import type { ActionResult } from "@/domain/types";
import type { FilesOutcome, TaskFile } from "@/server/accountant-portal/drive";
import type { ShareResult } from "@/server/accountant-portal/drive-actions";
import { formatDateTime } from "@/lib/format";
import { FileDropZone, useLeaveGuard } from "@/components/files/file-drop-zone";
import { TransferError } from "@/components/files/stored-file-transfer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/form-error";
import { Progress } from "@/components/ui/progress";
import { toast } from "@/components/ui/toast";
import { DocBadges } from "./app-parts";
import { PublishDialog, type AppFilesAccess } from "./app-publish";
import { ShareDialog, type ShareTarget } from "./drive-share";
import { DRIVE_API, fileHref, pickedFile, sendDriveFile } from "./drive-file";
import type { PortalAction } from "./use-run";

/** O que a pessoa pode no DriveInter; sem as ações, só vê e baixa. */
export interface TaskFilesAccess {
  change?: PortalAction<FilesOutcome>;
  share?: PortalAction<ShareResult>;
  publish?: AppFilesAccess["publish"];
}

async function listFiles(taskId: string): Promise<ActionResult<TaskFile[]>> {
  try {
    return (await (await fetch(`${DRIVE_API}?tarefa=${encodeURIComponent(taskId)}`)).json()) as ActionResult<TaskFile[]>;
  } catch {
    return { ok: false, error: "Não foi possível carregar os arquivos. Confira a internet e abra a tarefa de novo." };
  }
}

/**
 * Arquivos da tarefa, guardados no DriveInter. O lugar já se sabe (cliente, pasta do departamento e mês da tarefa):
 * anexar é escolher o arquivo e mais nada.
 */
export function TaskFiles({ officeId, today, task, change, share, publish }: { officeId: string; today: string; task: TaskRow } & TaskFilesAccess) {
  const [files, setFiles] = React.useState<readonly TaskFile[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState<{ name: string; percent: number } | null>(null);
  const [target, setTarget] = React.useState<ShareTarget | null>(null);
  const [publishing, setPublishing] = React.useState<TaskFile | null>(null);
  /** Excluído agora: dá para desfazer aqui mesmo (com a gaveta aberta, o aviso do canto não recebe cliques). */
  const [trashed, setTrashed] = React.useState<TaskFile | null>(null);
  const [busy, start] = React.useTransition();
  const shown = React.useRef(true);
  useLeaveGuard(sending !== null);

  const show = (result: ActionResult<TaskFile[]>) => (result.ok ? setFiles(result.data) : setError(result.error));
  React.useEffect(() => {
    shown.current = true;
    void listFiles(task.id).then((result) => {
      if (shown.current) show(result);
    });
    return () => {
      shown.current = false;
    };
  }, [task.id]);

  const place = { clientId: task.clientId ?? null, folder: task.department, competence: task.competence ?? null };
  const attach = async (picked: readonly File[]) => {
    setError(null);
    const problems: string[] = [];
    let sent = 0;
    for (const file of picked.map(pickedFile)) {
      const problem = driveFileProblem(file);
      if (problem) {
        problems.push(`${file.name}: ${problem}`);
        continue;
      }
      setSending({ name: file.name, percent: 0 });
      try {
        await sendDriveFile(officeId, file, { ...place, taskId: task.id }, { onProgress: (done) => setSending({ name: file.name, percent: (100 * done) / file.size }) });
        sent++;
      } catch (failure) {
        problems.push(`${file.name}: ${failure instanceof TransferError ? failure.message : "não foi possível ler o arquivo."}`);
      }
    }
    setSending(null);
    // Com a gaveta fechada no meio, o envio continua e quem conta o resultado é o aviso.
    if (!shown.current) {
      if (sent) toast.success(sent === 1 ? "Arquivo anexado à tarefa" : `${sent} arquivos anexados à tarefa`);
      if (problems.length) toast.error(problems.length === 1 ? problems[0] : `${problems.length} arquivos não foram anexados`);
      return;
    }
    if (problems.length) setError(problems.join("\n"));
    if (sent) show(await listFiles(task.id));
  };
  const move = (file: TaskFile, kind: "excluir" | "restaurar") =>
    start(async () => {
      setError(null);
      const result = await change!({ officeId, ids: [file.id], change: { kind } });
      if (!result.ok) return void setError(result.error);
      setTrashed(kind === "excluir" ? file : null);
      show(await listFiles(task.id));
    });
  const send = (list: readonly TaskFile[]) => setTarget({ ids: list.map((f) => f.id), names: list.map((f) => f.name), clients: [task.clientName ?? ""] });

  if (files && !files.length && !change) return null;
  return (
    <section aria-labelledby="td-files" className="flex flex-col gap-2">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h3 id="td-files" className="text-sm font-semibold text-foreground">
          Arquivos{files?.length ? ` (${files.length})` : ""}
        </h3>
        {share && files && files.length > 1 ? (
          <Button size="sm" variant="outline" onClick={() => send(files)}>
            <Send /> Mandar todos
          </Button>
        ) : null}
      </div>
      {files === null && !error ? <p className="text-sm text-muted">Carregando…</p> : null}
      {files?.length ? (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2 py-2 pl-3 pr-2">
              <div className="min-w-0 flex-1">
                <a href={fileHref(f.id)} target="_blank" rel="noreferrer" className="break-words text-sm font-medium text-foreground hover:text-brand-fg hover:underline">
                  {f.name}
                </a>
                <p className="text-xs text-muted">
                  {formatBytes(f.size)} · {f.sentBy}, {formatDateTime(f.sentAt)}
                </p>
                {publish && f.fromClient ? (
                  <Badge size="sm" variant="brand" className="mt-1">
                    Enviado pelo cliente
                  </Badge>
                ) : publish && f.app ? (
                  <button type="button" className="mt-1 flex flex-wrap gap-1.5 rounded-sm text-left" onClick={() => setPublishing(f)} aria-label={`Corrigir a guia ${f.name} no app do cliente`}>
                    <DocBadges file={f} today={today} />
                  </button>
                ) : null}
              </div>
              {publish && task.clientId && !f.app ? (
                <Button size="sm" variant="outline" onClick={() => setPublishing(f)} aria-label={`Pôr ${f.name} no app do cliente`}>
                  <Smartphone /> App
                </Button>
              ) : null}
              {share ? (
                <Button size="sm" variant="outline" onClick={() => send([f])} aria-label={`Mandar ${f.name} para o cliente`}>
                  <Send /> Mandar
                </Button>
              ) : null}
              {change ? (
                <Button size="icon" variant="ghost" disabled={busy} onClick={() => move(f, "excluir")} aria-label={`Excluir ${f.name}`}>
                  <Trash2 />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {trashed ? (
        <div role="status" className="flex items-center justify-between gap-2 rounded-lg bg-surface-muted py-1.5 pl-3 pr-2 text-sm text-muted">
          <span className="min-w-0 break-words">{trashed.name} foi para a lixeira.</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => move(trashed, "restaurar")}>
            Desfazer
          </Button>
        </div>
      ) : null}
      {sending ? (
        <div role="status" className="flex flex-col gap-1 text-sm text-muted">
          <span className="truncate">Enviando {sending.name}</span>
          <Progress value={sending.percent} aria-label={`Envio de ${sending.name}`} />
        </div>
      ) : change ? (
        <FileDropZone onFiles={(picked) => void attach(picked)} label="Anexar" accept={DRIVE_ACCEPT} hint={`Fica no DriveInter, em ${placeLabel(place, [], () => task.clientName ?? "Cliente")}.`} />
      ) : null}
      <FormError message={error} />
      {share ? <ShareDialog officeId={officeId} target={target} create={share} onClose={() => setTarget(null)} /> : null}
      {publish ? (
        <PublishDialog
          officeId={officeId}
          today={today}
          targets={publishing ? [{ ...publishing, clientId: task.clientId ?? null, clientName: task.clientName ?? "" }] : null}
          publish={publish}
          onClose={(changed) => {
            setPublishing(null);
            if (changed) void listFiles(task.id).then(show);
          }}
        />
      ) : null}
    </section>
  );
}
