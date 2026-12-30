"use client";

/** Começar uma conversa: com um cliente do cadastro, ou com um telefone. */
import * as React from "react";
import { MessageSquarePlus } from "lucide-react";
import { CHAT_NAME_MAX, phoneText, phoneToWrite } from "@/domain/partners/office-chat";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogError, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { goTo, useChatScreen } from "./chat-context";
import { chatHref } from "./chat-path";
import { ClientSelect } from "./client-select";
import { useRun } from "./use-run";

export function NewChat({ clientId }: { /** Cliente que já vem escolhido. */ clientId?: string }) {
  const { actions, channels } = useChatScreen();
  const [open, setOpen] = React.useState(Boolean(clientId));
  const usable = channels.filter((c) => c.status === "ativo");
  if (!actions.open || !usable.length) return null;
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)} className="max-md:h-11">
        <MessageSquarePlus /> Nova conversa
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <NewChatForm channels={usable} clientId={clientId} onClose={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function NewChatForm({ channels, clientId, onClose }: { channels: { id: string; label: string }[]; clientId?: string; onClose: () => void }) {
  const { officeId, home, actions, reload } = useChatScreen();
  const active = home.clients.filter((c) => !c.inactive);
  const from = (id: string) => {
    const client = active.find((c) => c.id === id);
    const phone = phoneToWrite(client?.phone);
    return { clientId: client?.id ?? "", phone: phone ? phoneText(phone) : (client?.phone ?? ""), name: client?.contact ?? "" };
  };
  const [f, setF] = React.useState(() => ({ channelId: channels[0].id, ...from(clientId ?? "") }));
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const { error, pending, run } = useRun(actions.open, () => undefined, undefined, reload);
  /** Desistiu enquanto a conversa abria: quem já escreve em outra não é levado para ela. */
  const waiting = React.useRef(true);
  React.useEffect(() => {
    waiting.current = true;
    return () => {
      waiting.current = false;
    };
  }, []);
  const chosen = active.find((c) => c.id === f.clientId);
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        run({ officeId, ...f }, null, ({ id }) => {
          if (!waiting.current) return;
          onClose();
          goTo(chatHref(id));
        });
      }}
    >
      <DialogHeader>
        <DialogTitle>Nova conversa</DialogTitle>
        <DialogDescription>Se já houver uma conversa com este telefone, é ela que abre.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 py-3">
        <FormField label="Cliente" hint={chosen && !chosen.phone ? "O cadastro deste cliente está sem telefone." : undefined}>
          <ClientSelect clients={active} extra={[{ id: "", name: "Não é cliente" }]} value={f.clientId} onChange={(id) => set(from(id))} label="Cliente" placeholder="Não é cliente" />
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Telefone com DDD" htmlFor="nc-phone" required>
            <Input id="nc-phone" type="tel" inputMode="tel" autoComplete="off" value={f.phone} onChange={(e) => set({ phone: e.target.value })} required maxLength={40} placeholder="(88) 99999-0000" />
          </FormField>
          <FormField label="Nome do contato" htmlFor="nc-name">
            <Input id="nc-name" autoComplete="off" value={f.name} onChange={(e) => set({ name: e.target.value })} maxLength={CHAT_NAME_MAX} placeholder="Opcional" />
          </FormField>
        </div>
        {channels.length > 1 ? (
          <FormField label="Pelo número" htmlFor="nc-channel">
            <Select id="nc-channel" value={f.channelId} onChange={(e) => set({ channelId: e.target.value })} options={channels.map((c) => ({ value: c.id, label: c.label }))} />
          </FormField>
        ) : null}
      </DialogBody>
      <DialogError message={error} />
      <DialogFooter className="max-md:[&_button]:h-11">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          Abrir a conversa
        </Button>
      </DialogFooter>
    </form>
  );
}
