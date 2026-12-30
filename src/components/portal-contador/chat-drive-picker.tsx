"use client";

/** Escolher arquivos do DriveInter para mandar numa conversa: vêm primeiro os dos clientes de quem a pessoa fala. */
import * as React from "react";
import { FolderSearch } from "lucide-react";
import { formatBytes } from "@/domain/stored-files";
import type { ChatDetail } from "@/server/accountant-portal/chat";
import type { ChatDriveFile, ChatDriveFiles } from "@/server/accountant-portal/chat-drive";
import { formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormError } from "@/components/ui/form-error";
import { SearchInput } from "@/components/ui/search-input";
import { Spinner } from "@/components/ui/spinner";
import { useChatScreen } from "./chat-context";
import { CHAT_API } from "./chat-path";
import type { DrivePick } from "./chat-state";
import { useApi } from "./use-api";

interface PickerProps {
  chat: Pick<ChatDetail, "id" | "linked" | "name">;
  /** Quantos ainda cabem na mensagem. */
  max: number;
  /** Por que um arquivo não serve; null = serve. */
  problem: (file: { name: string; size: number }) => string | null;
  onPick: (files: DrivePick[]) => void;
}

export function DrivePicker({ open, onOpenChange, onCloseAutoFocus, ...props }: PickerProps & { open: boolean; onOpenChange: (open: boolean) => void; onCloseAutoFocus?: (event: Event) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" onCloseAutoFocus={onCloseAutoFocus}>
        <Files
          {...props}
          onPick={(files) => {
            onOpenChange(false);
            props.onPick(files);
          }}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function Files({ chat, max, problem, onPick, onClose }: PickerProps & { onClose: () => void }) {
  const { officeId } = useChatScreen();
  const [q, setQ] = React.useState("");
  const [everyone, setEveryone] = React.useState(false);
  const [chosen, setChosen] = React.useState<ReadonlyMap<string, ChatDriveFile>>(new Map());
  const all = everyone || !chat.linked.length;
  const query = new URLSearchParams({ escritorio: officeId });
  if (q.trim()) query.set("busca", q.trim());
  if (all) query.set("todos", "1");
  const { data, problem: failed, late } = useApi<ChatDriveFiles>(`${CHAT_API}/${encodeURIComponent(chat.id)}/documentos?${query}`, "Não foi possível carregar os arquivos.");
  const ours = new Set(chat.linked.map((c) => c.id));
  const strangerOf = (f: ChatDriveFile) => (f.clientId && !ours.has(f.clientId) ? f.clientName : undefined);
  const toggle = (f: ChatDriveFile) => {
    const next = new Map(chosen);
    if (!next.delete(f.id)) next.set(f.id, f);
    setChosen(next);
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>Do DriveInter</DialogTitle>
        <DialogDescription>{all ? "Arquivos de todos os clientes." : `Arquivos de ${chat.linked.map((c) => c.name).join(", ")}.`}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-2 px-5 pb-2">
        <SearchInput value={q} onChange={setQ} debounceMs={350} placeholder="Nome do arquivo, cliente ou mês" aria-label="Buscar arquivo" maxLength={100} autoFocus />
        {chat.linked.length ? <Checkbox label="Procurar nos outros clientes também" checked={everyone} onCheckedChange={(on) => setEveryone(on === true)} /> : null}
      </div>
      <DialogBody className="min-h-64">
        <FormError message={failed} />
        {!data ? (
          failed ? null : (
            <div className="flex justify-center py-10">
              <Spinner label="Buscando os arquivos…" />
            </div>
          )
        ) : data.files.length ? (
          <ul className={cn("flex flex-col gap-1 transition-opacity", late && "opacity-60")} aria-busy={late}>
            {data.files.map((f) => {
              const unfit = problem(f);
              const on = chosen.has(f.id);
              const stranger = strangerOf(f);
              return (
                <li key={f.id}>
                  <Checkbox
                    checked={on}
                    disabled={Boolean(unfit) || (!on && chosen.size >= max)}
                    onCheckedChange={() => toggle(f)}
                    className={cn("rounded-lg border px-3 md:py-2", on ? "border-brand/50 bg-brand-soft" : "border-transparent", unfit ? "opacity-60" : "hover:bg-surface-hover")}
                    label={<span className="[overflow-wrap:anywhere]">{f.name}</span>}
                    description={
                      <>
                        {unfit ?? `${f.place} · ${formatDay(f.sentAt)} · ${formatBytes(f.size)}`}
                        {stranger && !unfit ? <span className="block text-warning-fg">De outro cliente: confira se é mesmo para {chat.name}.</span> : null}
                      </>
                    }
                  />
                </li>
              );
            })}
            {data.more ? <li className="px-3 py-2 text-xs text-muted">Mostrando os mais novos. Procure pelo nome para achar os outros.</li> : null}
          </ul>
        ) : (
          <EmptyState size="sm" icon={<FolderSearch />} title="Nenhum arquivo encontrado" description={q ? "Procure por outro nome, ou nos outros clientes." : "O que for guardado no DriveInter aparece aqui."} />
        )}
      </DialogBody>
      <DialogFooter className="max-md:[&_button]:h-11">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="button" disabled={!chosen.size} onClick={() => onPick([...chosen.values()].map((f) => ({ id: f.id, name: f.name, size: f.size, stranger: strangerOf(f) })))}>
          {chosen.size > 1 ? `Anexar ${chosen.size}` : "Anexar"}
        </Button>
      </DialogFooter>
    </>
  );
}
