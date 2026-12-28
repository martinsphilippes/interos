"use client";

import * as React from "react";
import { FolderPlus, Folders, Lock, Pencil, Trash2 } from "lucide-react";
import { MAX_DRIVE_FOLDERS, type DriveFolder } from "@/domain/partners/office-drive";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useRun, type PortalAction } from "./use-run";

export interface DriveFoldersProps {
  officeId: string;
  /** Pastas que já vêm prontas (os departamentos). */
  fixed: readonly string[];
  own: readonly DriveFolder[];
  /** O escritório tem o app: mudar quem vê a pasta muda também o que os clientes veem. */
  app?: boolean;
  save: PortalAction;
  remove: PortalAction;
}

export function DriveFoldersButton(props: DriveFoldersProps) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Folders /> Pastas
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>{open ? <FoldersForm {...props} onClose={() => setOpen(false)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

const EMPTY = { id: undefined as string | undefined, name: "", restricted: false };
const IN_APP = {
  reserving: "No app, os documentos desta pasta deixam de aparecer. Em Acessos, libere os clientes que precisam ver.",
  opening: "No app, os documentos desta pasta que já foram publicados passam a aparecer para quem vê todas as pastas do cliente.",
};

/** As mesmas pastas valem para todos os clientes. */
function FoldersForm({ officeId, fixed, own, app, save, remove, onClose }: DriveFoldersProps & { onClose: () => void }) {
  const [draft, setDraft] = React.useState(EMPTY);
  const [doomed, setDoomed] = React.useState<DriveFolder | null>(null);
  const saving = useRun(save, () => setDraft(EMPTY));
  const removing = useRun(remove, () => setDraft(EMPTY));
  const editing = draft.id !== undefined;
  const before = own.find((f) => f.id === draft.id);
  const change = app && before && Boolean(before.restricted) !== draft.restricted ? (draft.restricted ? "reserving" : "opening") : null;
  return (
    <>
      <DialogHeader>
        <DialogTitle>Pastas do escritório</DialogTitle>
        <DialogDescription>Valem para todos os clientes. Já vêm prontas: {fixed.join(", ")}.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        {own.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
            {own.map((f) => (
              <li key={f.id} className="flex items-center gap-2 px-3 py-2">
                <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-foreground">
                  <span className="truncate">{f.name}</span>
                  {f.restricted ? <Lock className="size-3.5 shrink-0 text-muted" aria-label="Só o responsável vê" /> : null}
                </span>
                <Button size="icon" variant="ghost" onClick={() => setDraft({ id: f.id, name: f.name, restricted: Boolean(f.restricted) })} aria-label={`Editar a pasta ${f.name}`}>
                  <Pencil />
                </Button>
                <Button size="icon" variant="ghost" onClick={() => setDoomed(f)} aria-label={`Excluir a pasta ${f.name}`}>
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        {editing || own.length < MAX_DRIVE_FOLDERS ? (
          <form
            className="flex flex-col gap-3 rounded-lg border border-border p-3"
            onSubmit={(e) => {
              e.preventDefault();
              saving.run({ officeId, ...draft }, editing ? "Pasta alterada" : "Pasta criada");
            }}
          >
            <FormField label={editing ? "Nome da pasta" : "Nova pasta"} htmlFor="fd-name">
              <Input id="fd-name" value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} required minLength={2} maxLength={40} placeholder="Ex.: Contratos, Certidões, Sócios" />
            </FormField>
            <Switch checked={draft.restricted} onCheckedChange={(restricted) => setDraft((d) => ({ ...d, restricted }))} label="Só o responsável vê" description="Para o que o resto da equipe não precisa ver, como contratos dos sócios." />
            {change ? (
              <p className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg" role="status">
                {IN_APP[change]}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              {editing ? (
                <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(EMPTY)}>
                  Cancelar
                </Button>
              ) : null}
              <Button type="submit" size="sm" loading={saving.pending} disabled={!draft.name.trim()}>
                <FolderPlus /> {editing ? "Salvar" : "Criar pasta"}
              </Button>
            </div>
          </form>
        ) : (
          <p className="text-sm text-muted">O escritório já tem {MAX_DRIVE_FOLDERS} pastas próprias, o limite.</p>
        )}
        <FormError message={saving.error ?? removing.error} />
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Fechar
        </Button>
      </DialogFooter>
      <ConfirmDialog
        open={Boolean(doomed)}
        onOpenChange={(o) => !o && setDoomed(null)}
        title={`Excluir a pasta ${doomed?.name ?? ""}?`}
        description="Só pastas vazias podem ser excluídas."
        confirmLabel="Excluir"
        destructive
        onConfirm={() => removing.run({ officeId, id: doomed!.id }, "Pasta excluída")}
      />
    </>
  );
}
