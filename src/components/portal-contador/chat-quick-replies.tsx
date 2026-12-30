"use client";

/** Respostas prontas do escritório: o que a equipe mais repete, chamado com "/" na conversa. */
import * as React from "react";
import { Pencil, Plus, Trash2, Zap } from "lucide-react";
import { MAX_QUICK_REPLIES, QUICK_REPLY_TEXT_MAX, QUICK_REPLY_TITLE_MAX, checkQuickReply, type QuickReply } from "@/domain/partners/office-chat";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { useRun, type PortalAction } from "./use-run";

export interface QuickReplyActions {
  saveReply: PortalAction<QuickReply>;
  removeReply: PortalAction;
}

export function QuickRepliesCard({ officeId, replies, actions }: { officeId: string; replies: readonly QuickReply[]; actions: QuickReplyActions }) {
  /** "nova", ou a que está sendo mudada. */
  const [editing, setEditing] = React.useState<QuickReply | "nova" | null>(null);
  const [removing, setRemoving] = React.useState<QuickReply | null>(null);
  const remove = useRun(actions.removeReply, () => undefined, toast.error);
  const full = replies.length >= MAX_QUICK_REPLIES;
  const add = (
    <Button size="sm" variant="outline" className="max-md:h-11" onClick={() => setEditing("nova")}>
      <Plus /> Nova resposta
    </Button>
  );
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <CardTitle>Respostas prontas</CardTitle>
          <CardDescription>Na conversa, digite / para escolher uma.</CardDescription>
        </div>
        {replies.length && !full ? add : null}
      </CardHeader>
      <CardContent className="pt-0">
        {replies.length ? (
          <ul className="divide-y divide-border">
            {replies.map((r) => (
              <li key={r.id} className="flex items-start gap-2 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{r.title}</p>
                  <p className="line-clamp-2 whitespace-pre-line text-sm text-muted [overflow-wrap:anywhere]">{r.text}</p>
                </div>
                <Button size="icon" variant="ghost" className="max-md:size-11" onClick={() => setEditing(r)} aria-label={`Mudar ${r.title}`}>
                  <Pencil />
                </Button>
                <Button size="icon" variant="ghost" className="max-md:size-11" disabled={remove.pending} onClick={() => setRemoving(r)} aria-label={`Excluir ${r.title}`}>
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState size="sm" icon={<Zap />} title="Nenhuma resposta pronta" description="Comece pelo que a equipe mais repete: o horário, o prazo das guias, os documentos de uma admissão." action={add} />
        )}
        {full ? <p className="mt-2 text-xs text-muted">O escritório chegou às {MAX_QUICK_REPLIES} respostas. Exclua uma para criar outra.</p> : null}
      </CardContent>
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>{editing ? <ReplyForm officeId={officeId} reply={editing === "nova" ? undefined : editing} save={actions.saveReply} onClose={() => setEditing(null)} /> : null}</DialogContent>
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Excluir “${removing?.title ?? ""}”?`}
        description="A resposta sai da lista para a equipe toda. O que já foi mandado não muda."
        confirmLabel="Excluir"
        destructive
        onConfirm={() => remove.run({ officeId, id: removing?.id }, "Resposta excluída")}
      />
    </Card>
  );
}

function ReplyForm({ officeId, reply, save, onClose }: { officeId: string; reply?: QuickReply; save: PortalAction<QuickReply>; onClose: () => void }) {
  const [f, setF] = React.useState({ title: reply?.title ?? "", text: reply?.text ?? "" });
  const { error, setError, pending, run } = useRun(save, onClose);
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        const checked = checkQuickReply(f.title, f.text);
        if ("error" in checked) return setError(checked.error);
        run({ officeId, id: reply?.id, ...checked }, "Resposta salva");
      }}
    >
      <DialogHeader>
        <DialogTitle>{reply ? "Mudar a resposta" : "Nova resposta pronta"}</DialogTitle>
        <DialogDescription>O texto entra na conversa e ainda dá para mudar antes de mandar.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        <FormField label="Nome" htmlFor="qr-title" required hint="Só a equipe vê. É por ele que se procura.">
          <Input id="qr-title" value={f.title} onChange={(e) => setF((x) => ({ ...x, title: e.target.value }))} maxLength={QUICK_REPLY_TITLE_MAX} placeholder="Prazo das guias" autoFocus={!reply} />
        </FormField>
        <FormField label="Mensagem" htmlFor="qr-text" required>
          <Textarea id="qr-text" value={f.text} onChange={(e) => setF((x) => ({ ...x, text: e.target.value }))} rows={6} maxLength={QUICK_REPLY_TEXT_MAX} />
        </FormField>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          Salvar
        </Button>
      </DialogFooter>
    </form>
  );
}
