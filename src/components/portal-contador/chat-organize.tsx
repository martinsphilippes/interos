"use client";

/** Janelas de organizar uma conversa: passar, ligar a clientes, dar nome, criar tarefa, guardar arquivo, particular e excluir. */
import * as React from "react";
import { X } from "lucide-react";
import { CHAT_NAME_MAX } from "@/domain/partners/office-chat";
import { addBusinessDays } from "@/domain/partners/bank-calendar";
import { OFFICE_DEPARTMENTS, OFFICE_DEPARTMENT_LABELS, type OfficeDepartment } from "@/domain/partners/office-clients";
import { OFFICE_OWN, competenceOptions, placeGuesser } from "@/domain/partners/office-drive";
import type { ChatDetail, MessageView } from "@/server/accountant-portal/chat";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogError, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { LoadingBlock } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { useChatScreen } from "./chat-context";
import { ClientSelect } from "./client-select";
import { OWN_OPTION } from "./drive-file";
import { useRun } from "./use-run";

/** A janela aberta. */
export type Organizing = { kind: "passar" | "clientes" | "nome" | "particular" | "excluir" } | { kind: "tarefa"; message?: MessageView } | { kind: "guardar"; message: MessageView };

/** Prazo que já vem na tarefa, em dias úteis. */
const TASK_DAYS = 2;
/** Mensagem que cabe no título da tarefa; maior que isso, vai para a anotação. */
const TITLE_FITS = 100;

interface OrganizeProps {
  chat: ChatDetail;
  onClose: () => void;
}

export function ChatOrganize({ chat, doing, onClose, onGone }: OrganizeProps & { doing: Organizing | null; /** A conversa deixou de existir aqui. */ onGone: () => void }) {
  const { officeId, actions, reload } = useChatScreen();
  const restrict = useRun(actions.restrict, onGone, toast.error, reload);
  const remove = useRun(actions.remove, onGone, toast.error, reload);
  const close = (open: boolean) => !open && onClose();
  if (restrict.pending || remove.pending) {
    return <LoadingBlock className="absolute inset-0 z-20 min-h-0 bg-surface/90 lg:rounded-xl" label={remove.pending ? "Excluindo a conversa…" : "Apagando as mensagens…"} />;
  }
  if (doing?.kind === "particular") {
    return (
      <ConfirmDialog
        open
        onOpenChange={close}
        title={`Marcar ${chat.name} como particular?`}
        description="As mensagens e os arquivos desta conversa são apagados do ConnectInter agora e não voltam. O que vier depois também não é guardado aqui. No celular nada muda. A marca sai em Ajustes."
        confirmLabel="Apagar e marcar"
        destructive
        onConfirm={() => restrict.run({ officeId, id: chat.id, change: { kind: "particular", on: true } }, "Contato marcado como particular")}
      />
    );
  }
  if (doing?.kind === "excluir") {
    return (
      <ConfirmDialog
        open
        onOpenChange={close}
        title={`Excluir a conversa com ${chat.name}?`}
        description="As mensagens e os arquivos dela somem do ConnectInter e não voltam. O que foi guardado no DriveInter continua lá, e no celular nada muda. Se a pessoa escrever de novo, começa outra conversa."
        confirmLabel="Excluir"
        destructive
        onConfirm={() => remove.run({ officeId, id: chat.id }, "Conversa excluída")}
      />
    );
  }
  return (
    <Dialog open={doing !== null} onOpenChange={close}>
      <DialogContent size={doing?.kind === "nome" ? "sm" : "md"}>
        {doing?.kind === "passar" ? <PassList chat={chat} onClose={onClose} /> : null}
        {doing?.kind === "clientes" ? <ChatClients chat={chat} onClose={onClose} /> : null}
        {doing?.kind === "nome" ? <NameForm chat={chat} onClose={onClose} /> : null}
        {doing?.kind === "tarefa" ? <TaskForm chat={chat} message={doing.message} onClose={onClose} /> : null}
        {doing?.kind === "guardar" ? <KeepForm chat={chat} message={doing.message} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** Um toque passa: para uma pessoa, um departamento ou de volta para quem puder. */
function PassList({ chat, onClose }: OrganizeProps) {
  const { officeId, home, actions, nameOf, reload } = useChatScreen();
  const { error, pending, run } = useRun(actions.change, onClose, undefined, reload);
  const [chosen, setChosen] = React.useState("");
  const pass = (key: string, to: { personId?: string; department?: OfficeDepartment }, done: string) => {
    setChosen(key);
    run({ officeId, id: chat.id, change: { kind: "passar", ...to } }, done);
  };
  const people = home.people.filter((p) => p.id !== chat.assigneeId);
  return (
    <>
      <DialogHeader>
        <DialogTitle>Passar a conversa</DialogTitle>
        <DialogDescription>{chat.assigneeId ? `Agora está com ${nameOf(chat.assigneeId) ?? "outra pessoa"}. ` : ""}Quem receber é avisado.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        {people.length ? (
          <PassGroup label="Para uma pessoa">
            {people.map((p) => (
              <Button key={p.id} type="button" variant="outline" className="max-md:h-11" loading={pending && chosen === p.id} disabled={pending} onClick={() => pass(p.id, { personId: p.id }, p.id === home.me ? "A conversa está com você" : `Conversa passada para ${p.name}`)}>
                {nameOf(p.id)}
              </Button>
            ))}
          </PassGroup>
        ) : null}
        <PassGroup label="Para um departamento" hint="Vai para quem cuida dele neste cliente. Se ninguém cuida, fica sem dono.">
          {OFFICE_DEPARTMENTS.map((d) => (
            <Button key={d} type="button" variant="outline" className="max-md:h-11" loading={pending && chosen === d} disabled={pending} onClick={() => pass(d, { department: d }, `Conversa passada para ${OFFICE_DEPARTMENT_LABELS[d]}`)}>
              {OFFICE_DEPARTMENT_LABELS[d]}
            </Button>
          ))}
        </PassGroup>
        {chat.assigneeId ? (
          <PassGroup label="Para quem puder">
            <Button type="button" variant="outline" className="max-md:h-11" loading={pending && chosen === "livre"} disabled={pending} onClick={() => pass("livre", {}, "Conversa sem dono: qualquer pessoa pode assumir")}>
              Deixar sem dono
            </Button>
          </PassGroup>
        ) : null}
      </DialogBody>
      <DialogError message={error} />
    </>
  );
}

function PassGroup({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  const id = React.useId();
  return (
    <div role="group" aria-labelledby={id}>
      <p id={id} className="text-sm font-medium text-foreground">
        {label}
      </p>
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
      <div className="mt-2 flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function ChatClients({ chat, onClose }: OrganizeProps) {
  const { officeId, home, actions, reload } = useChatScreen();
  const { error, pending, run } = useRun(actions.change, () => undefined, undefined, reload);
  const change = (clientId: string, on: boolean) => run({ officeId, id: chat.id, change: { kind: "cliente", clientId, on } }, null);
  const linked = new Set(chat.linked.map((c) => c.id));
  return (
    <>
      <DialogHeader>
        <DialogTitle>Clientes desta conversa</DialogTitle>
        <DialogDescription>De quem {chat.name} fala. O telefone do cadastro já liga sozinho; aqui dá para acrescentar ou tirar.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3 py-3">
        {chat.linked.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {chat.linked.map((c) => (
              <li key={c.id} className="flex min-h-11 items-center gap-2 pl-3 pr-1 text-sm">
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <Button type="button" size="icon" variant="ghost" className="max-md:size-11" disabled={pending} aria-label={`Tirar ${c.name}`} onClick={() => change(c.id, false)}>
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg border border-dashed border-border-strong px-3 py-3 text-sm text-muted">Nenhum cliente ligado ainda.</p>
        )}
        <ClientSelect clients={home.clients.filter((c) => !linked.has(c.id))} value="" onChange={(id) => change(id, true)} label="Ligar a um cliente" placeholder={chat.linked.length ? "Ligar a mais um cliente" : "Escolher o cliente"} disabled={pending} />
      </DialogBody>
      <DialogError message={error} />
      <DialogFooter className="max-md:[&_button]:h-11">
        <Button type="button" onClick={onClose}>
          Pronto
        </Button>
      </DialogFooter>
    </>
  );
}

function NameForm({ chat, onClose }: OrganizeProps) {
  const { officeId, actions, reload } = useChatScreen();
  const [name, setName] = React.useState(chat.ownName ?? "");
  const { error, pending, run } = useRun(actions.change, onClose, undefined, reload);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run({ officeId, id: chat.id, change: { kind: "nome", name } }, "Nome salvo");
      }}
    >
      <DialogHeader>
        <DialogTitle>Nome do contato</DialogTitle>
        <DialogDescription>Só o escritório vê. Em branco, vale o do WhatsApp: {chat.baseName}.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3 py-3">
        <Input aria-label="Nome do contato" value={name} onChange={(e) => setName(e.target.value)} placeholder={chat.baseName} maxLength={CHAT_NAME_MAX} autoFocus />
      </DialogBody>
      <DialogError message={error} />
      <DialogFooter className="max-md:[&_button]:h-11">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending} disabled={name.trim() === (chat.ownName ?? "")}>
          Salvar
        </Button>
      </DialogFooter>
    </form>
  );
}

function TaskForm({ chat, message, onClose }: OrganizeProps & { message?: MessageView }) {
  const { officeId, home, actions, reload } = useChatScreen();
  const [f, setF] = React.useState(() => {
    const said = message?.text.replace(/\s+/g, " ").trim() ?? "";
    const fits = said.length <= TITLE_FITS;
    const only = chat.linked.length === 1 ? chat.linked[0].id : "";
    // Com cliente, a tarefa vai para quem cuida dele; sem, para quem está com a conversa.
    return { title: fits ? said : "", note: fits ? "" : (message?.text.trim() ?? ""), department: (chat.department ?? "") as OfficeDepartment | "", dueDate: addBusinessDays(home.today, TASK_DAYS), clientId: only, assigneeId: only ? "" : (chat.assigneeId ?? home.me) };
  });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const { error, pending, run } = useRun(actions.task, onClose, undefined, reload);
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        run({ officeId, chatId: chat.id, messageId: message?.id, ...f }, "Tarefa criada");
      }}
    >
      <DialogHeader>
        <DialogTitle>Criar tarefa</DialogTitle>
        <DialogDescription>{message ? "Fica ligada a esta mensagem, no TaskInter." : `Da conversa com ${chat.name}, no TaskInter.`}</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 py-3 sm:grid-cols-2">
        <FormField label="O que precisa ser feito" htmlFor="ct-title" required className="sm:col-span-2">
          <Input id="ct-title" value={f.title} onChange={(e) => set({ title: e.target.value })} required minLength={3} maxLength={160} autoFocus />
        </FormField>
        <FormField label="Cliente">
          <ClientSelect clients={home.clients} extra={[{ id: "", name: "Sem cliente" }]} value={f.clientId} onChange={(clientId) => set({ clientId })} label="Cliente" placeholder="Sem cliente" />
        </FormField>
        <FormField label="Departamento" htmlFor="ct-department" required>
          <Select id="ct-department" required value={f.department} onChange={(e) => set({ department: e.target.value as OfficeDepartment })} options={[...(f.department ? [] : [{ value: "", label: "Escolha" }]), ...OFFICE_DEPARTMENTS.map((d) => ({ value: d, label: OFFICE_DEPARTMENT_LABELS[d] }))]} />
        </FormField>
        <FormField label="Prazo" htmlFor="ct-due" required>
          <DateInput id="ct-due" value={f.dueDate} onChange={(e) => set({ dueDate: e.target.value })} required />
        </FormField>
        <FormField label="Responsável" htmlFor="ct-person">
          <Select id="ct-person" value={f.assigneeId} onChange={(e) => set({ assigneeId: e.target.value })} options={[{ value: "", label: "Automático: quem cuida do cliente" }, ...home.people.map((p) => ({ value: p.id, label: p.name }))]} />
        </FormField>
        <FormField label="Anotação" htmlFor="ct-note" className="sm:col-span-2">
          <Textarea id="ct-note" value={f.note} onChange={(e) => set({ note: e.target.value })} rows={3} maxLength={2000} />
        </FormField>
      </DialogBody>
      <DialogError message={error} />
      <DialogFooter className="max-md:[&_button]:h-11">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          Criar tarefa
        </Button>
      </DialogFooter>
    </form>
  );
}

/** O arquivo que o cliente mandou vai para o lugar dele no DriveInter; a tela sugere pelo nome e pelo cliente da conversa. */
function KeepForm({ chat, message, onClose }: OrganizeProps & { message: MessageView }) {
  const { officeId, home, actions, reload } = useChatScreen();
  const fileName = message.file?.name ?? "";
  const [f, setF] = React.useState(() => {
    const own = home.folders.filter((x) => !(OFFICE_DEPARTMENTS as readonly string[]).includes(x.key)).map((x) => ({ id: x.key, name: x.label }));
    const guess = placeGuesser(home.clients, own, home.today)(fileName);
    const only = chat.linked.length === 1 ? chat.linked[0].id : undefined;
    const fits = guess.client && (!chat.linked.length || chat.linked.some((c) => c.id === guess.client?.id)) ? guess.client.id : undefined;
    return { name: fileName, client: fits ?? only ?? "", folder: guess.folder ?? chat.department ?? home.folders[0]?.key ?? "", competence: guess.competence ?? "" };
  });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const [asked, setAsked] = React.useState(false);
  const { error, pending, run } = useRun(actions.keep, onClose, undefined, reload);
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        setAsked(true);
        if (f.client) run({ officeId, messageId: message.id, clientId: f.client === OFFICE_OWN ? null : f.client, folder: f.folder, competence: f.competence || null, name: f.name }, "Arquivo guardado no DriveInter");
      }}
    >
      <DialogHeader>
        <DialogTitle>Guardar no DriveInter</DialogTitle>
        <DialogDescription>O arquivo continua também aqui na conversa.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 py-3 sm:grid-cols-2">
        <FormField label="Nome" htmlFor="ck-name" required className="sm:col-span-2">
          <Input id="ck-name" value={f.name} onChange={(e) => set({ name: e.target.value })} required maxLength={120} />
        </FormField>
        <FormField label="Cliente" required className="sm:col-span-2" error={asked && !f.client ? "Escolha de quem é o arquivo." : undefined}>
          <ClientSelect clients={home.clients} extra={[OWN_OPTION]} value={f.client} onChange={(client) => set({ client })} label="Cliente" placeholder="Escolha o cliente" invalid={asked && !f.client} />
        </FormField>
        <FormField label="Pasta" htmlFor="ck-folder">
          <Select id="ck-folder" value={f.folder} onChange={(e) => set({ folder: e.target.value })} options={home.folders.map((x) => ({ value: x.key, label: x.label }))} />
        </FormField>
        <FormField label="Mês" htmlFor="ck-month">
          <Select id="ck-month" value={f.competence} onChange={(e) => set({ competence: e.target.value })} options={[{ value: "", label: "Sem mês" }, ...competenceOptions(home.today, f.competence || undefined)]} />
        </FormField>
      </DialogBody>
      <DialogError message={error} />
      <DialogFooter className="max-md:[&_button]:h-11">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          Guardar
        </Button>
      </DialogFooter>
    </form>
  );
}
