"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Download, FolderInput, History, MessagesSquare, MoreVertical, Pencil, RotateCcw, Send, Smartphone, Trash2, Undo2 } from "lucide-react";
import { isReachable } from "@/domain/partners/client-app-office";
import { DRIVE_TRASH_DAYS, OFFICE_OWN, competenceOptions, opensInBrowser, type FolderOption } from "@/domain/partners/office-drive";
import { brDate } from "@/domain/partners/office-tasks";
import { formatBytes } from "@/domain/stored-files";
import type { AppDocRow } from "@/server/accountant-portal/client-app-docs";
import type { DriveClientOption, DriveRow, FilesOutcome } from "@/server/accountant-portal/drive";
import type { ShareResult } from "@/server/accountant-portal/drive-actions";
import { formatDateTime } from "@/lib/format";
import { FileThumb } from "@/components/files/file-drop-zone";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { AccessBadge, DocBadges, WhatsAppLink } from "./app-parts";
import { PublishDialog, type AppFilesAccess } from "./app-publish";
import { newBatchHref } from "./chat-path";
import { ClientSelect } from "./client-select";
import { ShareDialog, type ShareTarget } from "./drive-share";
import { DRIVE_API, OWN_OPTION, fileHref } from "./drive-file";
import { BulkBar, MarkAll, useMarked } from "./marked";
import { useRun, type PortalAction } from "./use-run";

/** O que mudou e o que não deu, num aviso só. */
function tell(outcome: FilesOutcome, done: string, undo?: () => void) {
  const [first] = outcome.refused;
  if (first) toast.error(outcome.refused.length === 1 ? `${first.name}: ${first.reason}` : `${outcome.refused.length} arquivos não mudaram. ${first.name}: ${first.reason}`);
  if (outcome.changed) toast.success(outcome.changed === 1 ? done : `${done} (${outcome.changed})`, undo ? { action: { label: "Desfazer", onClick: undo } } : undefined);
}

export interface DriveFileListProps {
  officeId: string;
  today: string;
  /** No AppInter, cada arquivo diz também se alguém do cliente usa o app e como avisar quem não abriu. */
  rows: readonly (DriveRow & Partial<AppDocRow>)[];
  clients: readonly DriveClientOption[];
  folders: readonly FolderOption[];
  /** Sem elas (quem só consulta), a lista abre e baixa. */
  change?: PortalAction<FilesOutcome>;
  share?: PortalAction<ShareResult>;
  /** AppInter ligado: mostra o que está no app do cliente e, com as ações, põe e tira. */
  app?: Partial<AppFilesAccess>;
  /** Mandar pelo número do escritório, no ConnectInter. */
  whatsapp?: boolean;
}

type Editing = { kind: "renomear" | "historico"; row: DriveRow } | { kind: "mover"; rows: readonly DriveRow[] };

/** Arquivos da tela: o nome abre, o menu faz o resto, e a caixa marca vários. */
export function DriveFileList({ officeId, today, rows, clients, folders, change, share, app, whatsapp }: DriveFileListProps) {
  const router = useRouter();
  const marked = useMarked(rows);
  const [editing, setEditing] = React.useState<Editing | null>(null);
  const [target, setTarget] = React.useState<ShareTarget | null>(null);
  const [publishing, setPublishing] = React.useState<readonly DriveRow[] | null>(null);
  const takeOut = useRun(app?.unpublish, marked.clear, toast.error);
  const [busy, start] = React.useTransition();
  const { selected } = marked;
  /** Do cliente, mandado pelo escritório. O que o próprio cliente mandou já está lá por natureza. */
  const canPublish = (r: DriveRow) => Boolean(app?.publish && r.clientId && !r.fromClient);
  /** Vão também os do escritório: a janela diz que ficam de fora. */
  const toPublish = selected.some((r) => canPublish(r) && !r.app) ? selected.filter((r) => !r.fromClient && !r.app) : [];
  const forWhatsApp = (list: readonly DriveRow[]) => (whatsapp ? list.filter((r) => r.clientId && !r.fromClient).map((r) => r.id) : []);
  const toWhatsApp = forWhatsApp(selected);
  const send = (list: readonly DriveRow[]) => setTarget({ ids: list.map((r) => r.id), names: list.map((r) => r.name), clients: list.map((r) => r.clientName) });
  const trash = (ids: readonly string[], back = false) => {
    if (!change) return;
    start(async () => {
      const result = await change({ officeId, ids, change: { kind: back ? "restaurar" : "excluir" } });
      if (!result.ok) return void toast.error(result.error);
      if (back) toast.success("Restaurado");
      else tell(result.data, "Na lixeira", () => trash(ids, true));
      marked.clear();
      router.refresh();
    });
  };
  const close = (changed: boolean) => {
    setEditing(null);
    if (changed) marked.clear();
  };
  return (
    <>
      <MarkAll marked={marked} total={rows.length} />
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 p-3">
            <Checkbox checked={marked.has(r.id)} aria-label={`Marcar ${r.name}`} onCheckedChange={(on) => marked.toggle(r.id, on === true)} />
            <FileThumb mimeType={r.mimeType} className="max-sm:hidden" />
            <div className="min-w-0 flex-1">
              <a href={fileHref(r.id)} target="_blank" rel="noreferrer" className="break-words font-medium text-foreground hover:text-brand-fg hover:underline" title={opensInBrowser(r.mimeType) ? "Abrir" : "Baixar"}>
                {r.name}
              </a>
              <p className="text-sm text-muted">{r.place}</p>
              <p className="text-xs text-muted">
                {formatBytes(r.size)} · {r.sentBy}, {formatDateTime(r.sentAt)}
              </p>
              {app && (r.app || r.fromClient) ? (
                <p className="mt-1.5 flex flex-wrap gap-1.5">
                  <Badge size="sm" variant="brand">
                    {r.fromClient ? "Enviado pelo cliente" : "No app"}
                  </Badge>
                  <DocBadges file={r} today={today} />
                  {r.access ? <AccessBadge access={r.access} /> : null}
                </p>
              ) : null}
              {app?.publish && r.tell && isReachable(r.access) ? (
                <WhatsAppLink href={r.tell} label={`Avisar no WhatsApp sobre ${r.name}`} className="mt-2 sm:hidden">
                  Avisar
                </WhatsAppLink>
              ) : null}
            </div>
            {app?.publish && r.tell && isReachable(r.access) ? (
              <WhatsAppLink href={r.tell} label={`Avisar no WhatsApp sobre ${r.name}`} className="max-sm:hidden">
                Avisar
              </WhatsAppLink>
            ) : share && !isReachable(r.access) ? (
              <Button size="sm" variant="outline" className="max-sm:hidden" onClick={() => send([r])} aria-label={`Mandar ${r.name} para o cliente`}>
                <Send /> Mandar
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon" variant="ghost" className="max-md:size-11" aria-label={`Opções de ${r.name}`}>
                  <MoreVertical />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <a href={fileHref(r.id, true)}>
                    <Download /> Baixar
                  </a>
                </DropdownMenuItem>
                {share ? (
                  <DropdownMenuItem onSelect={() => send([r])}>
                    <Send /> Mandar para o cliente
                  </DropdownMenuItem>
                ) : null}
                {forWhatsApp([r]).length ? (
                  <DropdownMenuItem asChild>
                    <Link href={newBatchHref([r.id])}>
                      <MessagesSquare /> Mandar pelo WhatsApp
                    </Link>
                  </DropdownMenuItem>
                ) : null}
                {canPublish(r) ? (
                  <DropdownMenuItem onSelect={() => setPublishing([r])}>
                    {r.app ? <CheckCircle2 /> : <Smartphone />} {r.app ? "Corrigir a guia no app" : "Pôr no app do cliente"}
                  </DropdownMenuItem>
                ) : null}
                {canPublish(r) && r.app ? (
                  <DropdownMenuItem onSelect={() => takeOut.run({ officeId, ids: [r.id] }, null, (outcome) => tell(outcome, "Saiu do app do cliente"))}>
                    <Undo2 /> Tirar do app
                  </DropdownMenuItem>
                ) : null}
                {change ? (
                  <>
                    <DropdownMenuItem onSelect={() => setEditing({ kind: "renomear", row: r })}>
                      <Pencil /> Renomear
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setEditing({ kind: "mover", rows: [r] })}>
                      <FolderInput /> Mudar cliente, pasta ou mês
                    </DropdownMenuItem>
                  </>
                ) : null}
                <DropdownMenuItem onSelect={() => setEditing({ kind: "historico", row: r })}>
                  <History /> Histórico
                </DropdownMenuItem>
                {change ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem destructive onSelect={() => trash([r.id])}>
                      <Trash2 /> Excluir
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ))}
      </ul>
      <BulkBar label="Arquivos marcados" count={selected.length} onClear={marked.clear}>
        {share ? (
          <Button size="sm" onClick={() => send(selected)}>
            <Send /> Mandar
          </Button>
        ) : null}
        {toWhatsApp.length ? (
          <Button asChild size="sm" variant="outline">
            <Link href={newBatchHref(toWhatsApp)}>
              <MessagesSquare /> Pelo WhatsApp
            </Link>
          </Button>
        ) : null}
        {toPublish.length ? (
          <Button size="sm" variant="outline" onClick={() => setPublishing(toPublish)}>
            <Smartphone /> Pôr no app
          </Button>
        ) : null}
        <Button asChild size="sm" variant="outline">
          <a href={selected.length === 1 ? fileHref(selected[0].id, true) : `${DRIVE_API}/zip?ids=${selected.map((r) => encodeURIComponent(r.id)).join(",")}`}>
            <Download /> Baixar
          </a>
        </Button>
        {change ? (
          <>
            <Button size="sm" variant="outline" onClick={() => setEditing({ kind: "mover", rows: selected })}>
              <FolderInput /> Mover
            </Button>
            <Button size="sm" variant="outline" loading={busy} onClick={() => trash(selected.map((r) => r.id))}>
              <Trash2 /> Excluir
            </Button>
          </>
        ) : null}
      </BulkBar>
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && close(false)}>
        <DialogContent>
          {editing?.kind === "renomear" && change ? <RenameForm officeId={officeId} row={editing.row} change={change} onClose={close} /> : null}
          {editing?.kind === "mover" && change ? <MoveForm officeId={officeId} today={today} rows={editing.rows} clients={clients} folders={folders} change={change} onClose={close} /> : null}
          {editing?.kind === "historico" ? <FileHistory row={editing.row} onClose={() => close(false)} /> : null}
        </DialogContent>
      </Dialog>
      {share ? <ShareDialog officeId={officeId} target={target} create={share} onClose={() => setTarget(null)} /> : null}
      {app?.publish ? (
        <PublishDialog
          officeId={officeId}
          today={today}
          targets={publishing}
          publish={app.publish}
          onClose={(changed) => {
            setPublishing(null);
            if (changed) marked.clear();
          }}
        />
      ) : null}
    </>
  );
}

function RenameForm({ officeId, row, change, onClose }: { officeId: string; row: DriveRow; change: PortalAction<FilesOutcome>; onClose: (changed: boolean) => void }) {
  const [name, setName] = React.useState(row.name);
  const { error, pending, run } = useRun(change, () => onClose(true));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run({ officeId, ids: [row.id], change: { kind: "renomear", name } }, "Nome alterado");
      }}
    >
      <DialogHeader>
        <DialogTitle>Renomear</DialogTitle>
        <DialogDescription>O final do nome (.pdf, .xlsx…) continua o mesmo, para o arquivo abrir.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3 py-3">
        <FormField label="Nome" htmlFor="df-name" required>
          <Input id="df-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} autoFocus />
        </FormField>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onClose(false)}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending} disabled={!name.trim() || name.trim() === row.name}>
          Salvar
        </Button>
      </DialogFooter>
    </form>
  );
}

const KEEP = "";
const NO_MONTH = "sem";

/** Um arquivo já vem com o lugar dele; vários, com "não mudar" em cada campo. */
function MoveForm({ officeId, today, rows, clients, folders, change, onClose }: { officeId: string; today: string; rows: readonly DriveRow[]; clients: readonly DriveClientOption[]; folders: readonly FolderOption[]; change: PortalAction<FilesOutcome>; onClose: (changed: boolean) => void }) {
  const one = rows.length === 1 ? rows[0] : null;
  const [initial] = React.useState({ client: one ? (one.clientId ?? OFFICE_OWN) : KEEP, folder: one?.folder ?? KEEP, competence: one ? (one.competence ?? NO_MONTH) : KEEP });
  const [place, setPlace] = React.useState(initial);
  const { error, pending, run } = useRun(change, () => undefined);
  const keep = one ? [] : [{ value: KEEP, label: "Não mudar" }];
  const { client, folder, competence } = place;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(
          {
            officeId,
            ids: rows.map((r) => r.id),
            change: { kind: "mover", ...(client ? { clientId: client === OFFICE_OWN ? null : client } : {}), ...(folder ? { folder } : {}), ...(competence ? { competence: competence === NO_MONTH ? null : competence } : {}) },
          },
          (r) =>
            r.refused.length ? `${r.changed} mudaram; ${r.refused.length} não: ${r.refused[0].reason}` : r.changed === 0 ? "Já estavam nesse lugar" : r.changed === 1 ? "Arquivo mudou de lugar" : `${r.changed} arquivos mudaram de lugar`,
          () => onClose(true),
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{one ? "Mudar de lugar" : `Mudar ${rows.length} arquivos de lugar`}</DialogTitle>
        <DialogDescription>{one ? one.name : "Escolha só o que muda; o resto fica como está em cada um."}</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 py-3 sm:grid-cols-2">
        <FormField label="Cliente" className="sm:col-span-2">
          <ClientSelect clients={clients} extra={[...(one ? [] : [{ id: KEEP, name: "Não mudar" }]), OWN_OPTION]} value={client} onChange={(id) => setPlace((p) => ({ ...p, client: id }))} label="Cliente" placeholder="Não mudar" />
        </FormField>
        <FormField label="Pasta" htmlFor="mv-folder">
          <Select id="mv-folder" value={folder} onChange={(e) => setPlace((p) => ({ ...p, folder: e.target.value }))} options={[...keep, ...folders.map((f) => ({ value: f.key, label: f.label }))]} />
        </FormField>
        <FormField label="Mês" htmlFor="mv-month">
          <Select id="mv-month" value={competence} onChange={(e) => setPlace((p) => ({ ...p, competence: e.target.value }))} options={[...keep, { value: NO_MONTH, label: "Sem mês" }, ...competenceOptions(today, one?.competence ?? undefined)]} />
        </FormField>
        <div className="sm:col-span-2">
          <FormError message={error} />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onClose(false)}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending} disabled={client === initial.client && folder === initial.folder && competence === initial.competence}>
          Mudar
        </Button>
      </DialogFooter>
    </form>
  );
}

function FileHistory({ row, onClose }: { row: DriveRow; onClose: () => void }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Histórico</DialogTitle>
        <DialogDescription className="break-words">{row.name}</DialogDescription>
      </DialogHeader>
      <DialogBody className="py-3">
        <ol className="flex flex-col gap-3 text-sm">
          {[...row.log].reverse().map((l, i) => (
            <li key={i}>
              <span className="break-words text-foreground">{l.text}</span>
              <span className="block text-xs text-muted">
                {l.byName} · {formatDateTime(l.at)}
              </span>
            </li>
          ))}
        </ol>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>Fechar</Button>
      </DialogFooter>
    </>
  );
}

/** Lixeira: volta com um clique; apagar de vez pede confirmação. */
export function DriveTrashList({ officeId, rows, change, purge }: { officeId: string; rows: readonly DriveRow[]; change: PortalAction<FilesOutcome>; /** Só o responsável. */ purge?: PortalAction<{ purged: number; more: boolean }> }) {
  const marked = useMarked(rows);
  const [doomed, setDoomed] = React.useState<{ ids: readonly string[] | "tudo"; label: string } | null>(null);
  const restore = useRun(change, marked.clear);
  const erase = useRun(purge, marked.clear);
  const back = (ids: readonly string[]) => restore.run({ officeId, ids, change: { kind: "restaurar" } }, (r) => (r.changed === 1 ? "Arquivo restaurado" : `${r.changed} arquivos restaurados`));
  const { selected } = marked;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">Os arquivos saem de vez {DRIVE_TRASH_DAYS} dias depois de excluídos. Até lá, ocupam espaço.</p>
        {purge ? (
          <Button size="sm" variant="outline" loading={erase.pending} onClick={() => setDoomed({ ids: "tudo", label: "Esvaziar a lixeira?" })}>
            <Trash2 /> Esvaziar a lixeira
          </Button>
        ) : null}
      </div>
      <FormError message={restore.error ?? erase.error} />
      <MarkAll marked={marked} total={rows.length} />
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 p-3">
            <Checkbox checked={marked.has(r.id)} aria-label={`Marcar ${r.name}`} onCheckedChange={(on) => marked.toggle(r.id, on === true)} />
            <div className="min-w-0 flex-1 basis-56">
              <a href={fileHref(r.id)} target="_blank" rel="noreferrer" className="break-words font-medium text-foreground hover:text-brand-fg hover:underline">
                {r.name}
              </a>
              <p className="text-sm text-muted">{r.place}</p>
              <p className="text-xs text-muted">
                {formatBytes(r.size)} · Excluído por {r.trashedByName} · Sai em {brDate(r.purgeOn ?? "")}
              </p>
            </div>
            <Button size="sm" variant="outline" disabled={restore.pending} onClick={() => back([r.id])} aria-label={`Restaurar ${r.name}`}>
              <RotateCcw /> Restaurar
            </Button>
          </li>
        ))}
      </ul>
      <BulkBar label="Arquivos marcados" count={selected.length} onClear={marked.clear}>
        <Button size="sm" loading={restore.pending} onClick={() => back(selected.map((r) => r.id))}>
          <RotateCcw /> Restaurar
        </Button>
        {purge ? (
          <Button size="sm" variant="destructive" loading={erase.pending} onClick={() => setDoomed({ ids: selected.map((r) => r.id), label: selected.length === 1 ? "Apagar 1 arquivo de vez?" : `Apagar ${selected.length} arquivos de vez?` })}>
            <Trash2 /> Apagar de vez
          </Button>
        ) : null}
      </BulkBar>
      <ConfirmDialog
        open={Boolean(doomed)}
        onOpenChange={(o) => !o && setDoomed(null)}
        title={doomed?.label ?? ""}
        description="Não dá para desfazer."
        confirmLabel="Apagar de vez"
        destructive
        onConfirm={() => erase.run({ officeId, ids: doomed!.ids }, (r) => (r.more ? `${r.purged} arquivos apagados. Ainda há mais: esvazie de novo.` : r.purged === 1 ? "1 arquivo apagado" : `${r.purged} arquivos apagados`))}
      />
    </>
  );
}
