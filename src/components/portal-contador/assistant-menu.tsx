"use client";

/** O que se faz com uma conversa: mudar o nome, compartilhar com o escritório e excluir. */
import * as React from "react";
import { Lock, MoreVertical, Pencil, Trash2, Users } from "lucide-react";
import { ASSISTANT_MAX_TITLE } from "@/domain/partners/office-assistant";
import type { ChatRow } from "@/server/accountant-portal/assistant";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { useRun, type PortalAction } from "./use-run";

export interface ChatMenuProps {
  officeId: string;
  chat: Pick<ChatRow, "id" | "title" | "mine" | "shared">;
  change: PortalAction;
  remove: PortalAction;
  /** A resposta está saindo: ainda não dá para excluir. */
  answering: boolean;
  /** Sai da conversa. */
  leave: () => void;
}

export function ChatMenu({ officeId, chat, change, remove, answering, leave }: ChatMenuProps) {
  const [renaming, setRenaming] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);
  const share = useRun(change, () => undefined, toast.error);
  const removal = useRun(remove, () => undefined, toast.error);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-11 md:size-9" aria-label="Opções da conversa" loading={share.pending || removal.pending}>
            <MoreVertical />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {chat.mine ? (
            <>
              <DropdownMenuItem onSelect={() => setRenaming(true)}>
                <Pencil /> Mudar o nome
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  share.run({ officeId, chatId: chat.id, kind: "compartilhar", shared: !chat.shared }, chat.shared ? "A conversa voltou a ser só sua" : "Compartilhada: o escritório inteiro pode ler")
                }
              >
                {chat.shared ? <Lock /> : <Users />} {chat.shared ? "Deixar de compartilhar" : "Compartilhar com o escritório"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuItem destructive disabled={answering} onSelect={() => setRemoving(true)}>
            <Trash2 /> Excluir
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent size="sm">{renaming ? <NameForm officeId={officeId} chat={chat} change={change} onClose={() => setRenaming(false)} /> : null}</DialogContent>
      </Dialog>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={`Excluir a conversa “${chat.title}”?`}
        description={`As perguntas e as respostas são apagadas${chat.shared ? " para o escritório inteiro" : ""}, e não dá para recuperar. O que já contou no mês continua contado.`}
        confirmLabel="Excluir"
        destructive
        onConfirm={() => {
          // Sai antes de excluir: se a pessoa escolher outra conversa enquanto isso, é para ela que vai.
          leave();
          removal.run({ officeId, chatId: chat.id }, "Conversa excluída");
        }}
      />
    </>
  );
}

function NameForm({ officeId, chat, change, onClose }: Pick<ChatMenuProps, "officeId" | "chat" | "change"> & { onClose: () => void }) {
  const [title, setTitle] = React.useState(chat.title);
  const { error, pending, run } = useRun(change, onClose);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run({ officeId, chatId: chat.id, kind: "nome", title }, "Nome mudado");
      }}
    >
      <DialogHeader>
        <DialogTitle>Nome da conversa</DialogTitle>
        <DialogDescription className="sr-only">É por ele que a conversa é achada na lista.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3">
        <FormField label="Nome" htmlFor="ac-title">
          <Input id="ac-title" value={title} maxLength={ASSISTANT_MAX_TITLE} onChange={(e) => setTitle(e.target.value)} />
        </FormField>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending} disabled={!title.trim() || title.trim() === chat.title}>
          Salvar
        </Button>
      </DialogFooter>
    </form>
  );
}
