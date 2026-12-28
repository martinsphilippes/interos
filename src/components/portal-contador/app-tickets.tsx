"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CheckCheck, CircleUserRound, ListPlus, ListTodo, MessageCirclePlus, Paperclip, RotateCcw, SendHorizontal, Wallet, X } from "lucide-react";
import { addBusinessDays, monthOf } from "@/domain/partners/bank-calendar";
import { payDueText } from "@/domain/partners/client-app";
import { INACTIVE_CLIENT, isReachable, ticketStatus } from "@/domain/partners/client-app-office";
import { MAX_TICKET_FILES, MAX_TICKET_SUBJECT, MAX_TICKET_TEXT, TICKET_KINDS, TICKET_KIND_DEFS, type TicketKind } from "@/domain/partners/client-app-tickets";
import { OFFICE_DEPARTMENTS, OFFICE_DEPARTMENT_LABELS, type OfficeDepartment } from "@/domain/partners/office-clients";
import { DRIVE_ACCEPT, driveFileProblem, type PaymentInfo } from "@/domain/partners/office-drive";
import { TASK_STATUS_LABELS } from "@/domain/partners/office-tasks";
import type { AppClientOption } from "@/server/accountant-portal/client-app";
import type { TicketDetail, TicketRow } from "@/server/accountant-portal/client-app-tickets";
import type { TaskPerson } from "@/server/accountant-portal/tasks";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { FileDropZone, useLeaveGuard } from "@/components/files/file-drop-zone";
import { TransferError } from "@/components/files/stored-file-transfer";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Checkbox } from "@/components/ui/checkbox";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerBody, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { EmptyState } from "@/components/ui/empty-state";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { StatusBadge, focusPanel } from "./app-parts";
import { appHref } from "./app-path";
import { GuideFields, NO_GUIDE, guideInfo, isReadable, readGuideDraft, readGuideDrafts, type GuideDraft } from "./app-publish";
import { ClientSelect } from "./client-select";
import { fileHref, pickedFile, sendDriveFile, type FilePlace } from "./drive-file";
import { FINANCE_PATH } from "./finance-views";
import { useRun, type PortalAction } from "./use-run";

export interface TicketActions {
  reply: PortalAction;
  change: PortalAction;
  /** Levar para o TaskInter, para quem executa tarefas. */
  createTask?: PortalAction;
  /** Guarda anexos no DriveInter. */
  attach: boolean;
}

export interface TicketListProps {
  officeId: string;
  today: string;
  rows: readonly TicketRow[];
  people: readonly TaskPerson[];
  /** Aberta pelo endereço. null = a do endereço não existe mais. */
  ticket?: TicketDetail | null;
  /** Sem elas (quem só consulta), a conversa é de leitura. */
  actions?: TicketActions;
}

/** Solicitações da tela. A conversa vem do servidor quando se abre; enquanto isso, a gaveta já mostra do que se trata. */
export function TicketList({ officeId, today, rows, people, ticket, actions }: TicketListProps) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // O que a pessoa acabou de abrir ou fechar vale antes de o endereço mudar.
  const [row, setRow] = React.useState<TicketRow | null>(null);
  const [closed, setClosed] = React.useState<string | null>(null);
  const [loading, start] = React.useTransition();
  if (ticket === undefined && closed !== null) setClosed(null);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const go = (id: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (id) next.set("id", id);
    else next.delete("id");
    start(() => router.push(`${pathname}?${next}`, { scroll: false }));
  };
  const opening = row && row.id !== ticket?.id ? row : null;
  const detail = ticket && !opening && ticket.id !== closed ? ticket : null;
  /** Nada carregando, e o servidor não achou a conversa. */
  const gone = !loading && !detail && (Boolean(opening) || (ticket === null && closed === null));
  const open = (t: TicketRow) => {
    setRow(t);
    setClosed(null);
    go(t.id);
  };
  const close = () => {
    setRow(null);
    setClosed(ticket?.id ?? "");
    go(null);
  };
  return (
    <>
      {rows.length ? (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
          {rows.map((t) => {
            const holder = t.holderId ? names.get(t.holderId) : undefined;
            return (
              <li key={t.id}>
                <button type="button" onClick={() => open(t)} className="group flex w-full flex-col gap-2 p-3 text-left md:flex-row md:items-center md:gap-4">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start gap-2">
                      {t.unread ? <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" aria-label="Mensagem nova" role="img" /> : null}
                      <span className={cn("min-w-0 break-words group-hover:text-brand-fg group-hover:underline", t.unread ? "font-semibold text-foreground" : "font-medium text-foreground")}>{t.subject}</span>
                    </span>
                    <span className="mt-0.5 block text-sm text-muted">
                      {t.clientName} · {OFFICE_DEPARTMENT_LABELS[t.department]}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5 md:justify-end">
                    <StatusBadge status={ticketStatus(t, today)} />
                    <span className="flex min-w-0 items-center gap-1.5 text-sm text-muted md:w-36" title={holder ?? "Sem responsável"}>
                      {holder ? <Avatar name={holder} size="xs" /> : <CircleUserRound className="size-5 shrink-0" aria-hidden />}
                      <span className="truncate">{holder?.split(" ")[0] ?? "Sem responsável"}</span>
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <Drawer open={Boolean(detail || opening) || gone} onOpenChange={(o) => !o && close()}>
        <DrawerContent size="lg" onOpenAutoFocus={focusPanel}>
          {detail ? (
            <TicketThread key={detail.id} officeId={officeId} today={today} ticket={detail} people={people} actions={actions} onClose={close} />
          ) : (
            <>
              <DrawerHeader>
                <DrawerTitle>{opening?.subject ?? "Solicitação"}</DrawerTitle>
                {opening ? <DrawerDescription>{opening.clientName}</DrawerDescription> : null}
              </DrawerHeader>
              <DrawerBody>{gone ? <EmptyState size="sm" title="Esta solicitação não está mais disponível" /> : <p className="text-sm text-muted">Carregando a conversa…</p>}</DrawerBody>
            </>
          )}
        </DrawerContent>
      </Drawer>
    </>
  );
}

// ---------------------------------------------------------------------------
// Anexos
// ---------------------------------------------------------------------------

/** Arquivo escolhido e, se for uma guia, o vencimento, o valor e o código dela. */
interface Attachment {
  file: File;
  guide: GuideDraft;
}
interface SentAttachments {
  fileIds: string[];
  guides: ({ id: string } & PaymentInfo)[];
}

/** Anexos de uma mensagem: só vão para o DriveInter quando a mensagem é mandada, para nada ficar solto na pasta do cliente. */
function useAttachments(officeId: string, today: string) {
  const [items, setItems] = React.useState<readonly Attachment[]>([]);
  const [asked, setAsked] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState<string | null>(null);
  /** O que já subiu numa tentativa que falhou no meio não sobe de novo. */
  const stored = React.useRef(new Map<File, string>());
  useLeaveGuard(sending !== null);
  const setGuide = (file: File, guide: GuideDraft) => setItems((list) => list.map((i) => (i.file === file ? { file, guide } : i)));
  const wrong = asked ? items.filter((i) => "error" in guideInfo(i.guide)).length : 0;
  return {
    items,
    /** Já tentou mandar: o que falta na guia aparece no campo. */
    asked,
    /** Para mostrar perto do botão de mandar: com vários anexos, a guia errada pode estar fora da tela. */
    problem: problem ?? (wrong ? (wrong === 1 ? "Confira a guia." : `Confira ${wrong} guias.`) : null),
    sending,
    reading: items.some((i) => i.guide.from === "lendo"),
    hasGuide: items.some((i) => i.guide.on),
    setGuide,
    add: (picked: readonly File[]) => {
      const list = picked.map(pickedFile);
      const bad = list.find((f) => driveFileProblem(f));
      const room = MAX_TICKET_FILES - items.length;
      const fresh = list
        .filter((f) => !driveFileProblem(f))
        .slice(0, room)
        .map((file): Attachment => ({ file, guide: isReadable({ mimeType: file.type, size: file.size }) ? { ...NO_GUIDE, from: "lendo" } : NO_GUIDE }));
      setItems((current) => [...current, ...fresh]);
      setProblem(bad ? `${bad.name}: ${driveFileProblem(bad)}` : list.length > room ? `No máximo ${MAX_TICKET_FILES} arquivos por mensagem.` : null);
      void readGuideDrafts(
        fresh.filter((i) => i.guide.from),
        (i) => readGuideDraft(() => i.file.arrayBuffer(), today),
        (i, guide) => setGuide(i.file, guide),
      );
    },
    drop: (file: File) => setItems((current) => current.filter((i) => i.file !== file)),
    clear: () => {
      setItems([]);
      setAsked(false);
      setProblem(null);
      stored.current.clear();
    },
    /** Guarda no DriveInter; null = falta acertar uma guia, ou um arquivo falhou (o motivo fica em `problem`). */
    send: async (place: FilePlace): Promise<SentAttachments | null> => {
      setAsked(true);
      setProblem(null);
      const checked = items.map((i) => ({ file: i.file, guide: guideInfo(i.guide) }));
      if (checked.some((c) => "error" in c.guide)) return null;
      try {
        for (const { file } of items) {
          if (stored.current.has(file)) continue;
          setSending(file.name);
          stored.current.set(file, (await sendDriveFile(officeId, file, place)).id);
        }
        return {
          fileIds: items.map((i) => stored.current.get(i.file)!),
          guides: checked.flatMap(({ file, guide }) => ("info" in guide && guide.info.dueDate ? [{ id: stored.current.get(file)!, ...guide.info }] : [])),
        };
      } catch (error) {
        setProblem(error instanceof TransferError ? error.message : "Não foi possível ler um dos arquivos. Ele pode ter sido movido ou alterado.");
        return null;
      } finally {
        setSending(null);
      }
    },
  };
}

/** `kind` guia: o anexo que o sistema não reconheceu pode ser marcado como guia; nos outros assuntos, só os reconhecidos. */
function Attachments({ box, kind, disabled }: { box: ReturnType<typeof useAttachments>; kind: TicketKind; disabled?: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      {box.items.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Anexos">
          {box.items.map(({ file, guide }, i) => {
            const info = guideInfo(guide);
            const asGuide = guide.on || Boolean(guide.from) || kind === "guia";
            return (
              <li key={`${file.name}${i}`} className={cn("flex min-w-0 max-w-full flex-col items-start gap-1.5", asGuide && "basis-full")}>
                <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-surface-muted pl-3 text-sm text-foreground">
                  <span className="truncate">{file.name}</span>
                  <button type="button" className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:text-foreground md:size-7" disabled={disabled} onClick={() => box.drop(file)} aria-label={`Tirar ${file.name}`}>
                    <X className="size-4" />
                  </button>
                </span>
                {asGuide ? (
                  <div className="w-full">
                    <GuideFields name={file.name} value={guide} disabled={disabled} error={box.asked && "error" in info ? info.error : undefined} onChange={(next) => box.setGuide(file, next)} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {box.items.length < MAX_TICKET_FILES ? <FileDropZone onFiles={box.add} disabled={disabled} label="Anexar" accept={DRIVE_ACCEPT} hint={box.items.length ? null : "Vai para a pasta do cliente e aparece no app dele."} className="p-2" /> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Conversa
// ---------------------------------------------------------------------------

function TicketThread({ officeId, today, ticket, people, actions, onClose }: { officeId: string; today: string; ticket: TicketDetail; people: readonly TaskPerson[]; actions?: TicketActions; onClose: () => void }) {
  const router = useRouter();
  const [text, setText] = React.useState("");
  const [tasking, setTasking] = React.useState(false);
  const [replaces, setReplaces] = React.useState(true);
  const box = useAttachments(officeId, today);
  const { error, setError, pending, run } = useRun(actions?.change, () => undefined);
  const [replying, start] = React.useTransition();
  const closed = ticket.view === "concluidas";
  const busy = pending || replying;
  const writing = Boolean(text.trim() || box.items.length);
  /** Guia de que o cliente falou, ainda no app: a do anexo pode ficar no lugar dela. */
  const old = box.hasGuide ? ticket.about?.guide : undefined;
  const names = new Map(people.map((p) => [p.id, p.name]));
  const { id, unread } = ticket;

  const change = actions?.change;
  React.useEffect(() => {
    if (!unread || !change) return;
    // Quem abriu, leu: a marca de mensagem nova sai da lista e do menu.
    void change({ officeId, id, change: { kind: "ler" } }).then((r) => r.ok && router.refresh());
  }, [unread, change, officeId, id, router]);

  const send = (close: boolean) => {
    if (!actions || !writing) return;
    setError(null);
    start(async () => {
      const sent = await box.send({ clientId: ticket.clientId, folder: old?.folder ?? ticket.department, competence: old ? old.competence : monthOf(today) });
      if (!sent) return;
      const r = await actions.reply({ officeId, id, text, ...sent, close, replaces: Boolean(old && replaces) });
      if (!r.ok) return setError(r.error);
      setText("");
      box.clear();
      toast.success(close ? "Respondida e concluída. O cliente foi avisado." : "Resposta enviada. O cliente foi avisado.");
      if (close) onClose();
      router.refresh();
    });
  };

  return (
    <>
      <DrawerHeader>
        <DrawerTitle className="break-words">{ticket.subject}</DrawerTitle>
        <DrawerDescription>
          {ticket.clientName} · {ticket.openedByName}
        </DrawerDescription>
        <div className="mt-1 flex flex-wrap gap-1.5">
          <StatusBadge status={ticketStatus(ticket, today)} />
        </div>
      </DrawerHeader>
      <DrawerBody className="flex flex-col gap-5">
        <section aria-label="Quem cuida" className="grid gap-3 sm:grid-cols-2">
          <FormField label="Responsável" htmlFor="tk-person">
            <Select
              id="tk-person"
              value={ticket.assigneeId ?? ""}
              disabled={!actions || busy}
              onChange={(e) => run({ officeId, id, change: { kind: "atribuir", assigneeId: e.target.value || null } }, e.target.value ? `Agora com ${names.get(e.target.value)}` : "Agora com quem cuida do departamento")}
              options={[
                { value: "", label: ticket.holderId && !ticket.assigneeId ? `Quem cuida do cliente: ${names.get(ticket.holderId) ?? ""}` : "Quem cuida do cliente" },
                ...(ticket.assigneeId && !names.has(ticket.assigneeId) ? [{ value: ticket.assigneeId, label: "Quem saiu do escritório" }] : []),
                ...people.map((p) => ({ value: p.id, label: p.name })),
              ]}
            />
          </FormField>
          <FormField label="Departamento" htmlFor="tk-department">
            <Select id="tk-department" value={ticket.department} disabled={!actions || busy} onChange={(e) => run({ officeId, id, change: { kind: "departamento", department: e.target.value } }, `Passou para ${OFFICE_DEPARTMENT_LABELS[e.target.value as OfficeDepartment]}`)} options={OFFICE_DEPARTMENTS.map((d) => ({ value: d, label: OFFICE_DEPARTMENT_LABELS[d] }))} />
          </FormField>
          {ticket.about ? (
            <p className="text-sm text-muted sm:col-span-2">
              Sobre: {ticket.about.available ? <FileLink id={ticket.about.id} name={ticket.about.name} /> : `${ticket.about.name} (não está mais disponível)`}
            </p>
          ) : null}
          {ticket.bill ? (
            <Link href={`${FINANCE_PATH}?situacao=${ticket.bill.situation}&mes=${ticket.bill.month}&cliente=${encodeURIComponent(ticket.clientId)}`} className="flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:border-border-strong sm:col-span-2">
              <Wallet className="size-4 shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-foreground">
                  {ticket.bill.title}, <b className="tabular-nums">{formatCurrency(ticket.bill.amount)}</b>
                </span>
                <span className="block text-xs text-muted">{ticket.bill.stateText}</span>
              </span>
            </Link>
          ) : null}
          {ticket.task ? (
            <Link href={`/portal-contador/tarefas?cliente=${encodeURIComponent(ticket.clientId)}&mes=${ticket.task.dueMonth}&quem=todos`} className="flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:border-border-strong sm:col-span-2">
              <ListTodo className="size-4 shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 flex-1 truncate">Tarefa: {ticket.task.title}</span>
              <Badge size="sm" variant={ticket.task.status === "concluida" ? "success" : "outline"}>
                {TASK_STATUS_LABELS[ticket.task.status]}
              </Badge>
            </Link>
          ) : actions?.createTask && !closed ? (
            <Button size="sm" variant="outline" className="justify-self-start" onClick={() => setTasking(true)}>
              <ListPlus /> Criar tarefa
            </Button>
          ) : null}
        </section>
        <Thread messages={ticket.messages} />
        {closed ? (
          <p className="text-center text-sm text-muted">
            Concluída{ticket.closedByName ? ` por ${ticket.closedByName}` : ""}
            {ticket.closedAt ? ` em ${formatDateTime(ticket.closedAt)}` : ""}.
          </p>
        ) : null}
      </DrawerBody>
      {actions && ticket.access === "inativo" ? (
        <DrawerFooter className="sm:items-center">
          <p className="text-sm text-muted sm:mr-auto">{INACTIVE_CLIENT}</p>
          {closed ? null : (
            <Button variant="outline" loading={pending} onClick={() => run({ officeId, id, change: { kind: "concluir" } }, "Solicitação concluída", onClose)}>
              <CheckCheck /> Concluir
            </Button>
          )}
        </DrawerFooter>
      ) : actions ? (
        <DrawerFooter className="flex-col gap-3 sm:flex-col">
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              send(false);
            }}
          >
            {/* Com uma guia no anexo, o formulário passa da tela do celular: rolam os campos, e os botões ficam à vista. */}
            <div className="-m-1 flex max-h-[42dvh] flex-col gap-2 overflow-y-auto p-1 sm:max-h-[60dvh]">
              <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={MAX_TICKET_TEXT} disabled={busy} aria-label="Resposta ao cliente" placeholder={closed ? "Escrever reabre a solicitação" : "Escreva a resposta"} className="shrink-0" />
              {actions.attach ? <Attachments box={box} kind={ticket.kind} disabled={busy} /> : null}
              {old ? <Checkbox checked={replaces} disabled={busy} onCheckedChange={(on) => setReplaces(on === true)} label="Tirar a guia antiga do app" description={`${ticket.about!.name}, que ${payDueText(old.dueDate, today).toLowerCase()}. O cliente fica só com a nova.`} /> : null}
            </div>
            <FormError message={error ?? box.problem} />
            <div className="flex flex-wrap items-center justify-end gap-2">
              {box.sending ? (
                <span role="status" className="mr-auto min-w-0 truncate text-sm text-muted">
                  Enviando {box.sending}…
                </span>
              ) : null}
              {closed ? (
                <Button type="button" variant="outline" disabled={busy} onClick={() => run({ officeId, id, change: { kind: "reabrir" } }, "Solicitação reaberta")}>
                  <RotateCcw /> Reabrir
                </Button>
              ) : writing ? (
                <Button type="button" variant="outline" disabled={busy || box.reading} onClick={() => send(true)}>
                  <CheckCheck /> Responder e concluir
                </Button>
              ) : (
                <Button type="button" variant="outline" loading={pending} onClick={() => run({ officeId, id, change: { kind: "concluir" } }, "Solicitação concluída", onClose)}>
                  <CheckCheck /> Concluir
                </Button>
              )}
              <Button type="submit" loading={replying} disabled={!writing || pending || box.reading}>
                <SendHorizontal /> Responder
              </Button>
            </div>
          </form>
        </DrawerFooter>
      ) : null}
      {actions?.createTask ? (
        <Dialog open={tasking} onOpenChange={setTasking}>
          <DialogContent>{tasking ? <TaskForm officeId={officeId} today={today} ticket={ticket} people={people} create={actions.createTask} onClose={() => setTasking(false)} /> : null}</DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

const FileLink = ({ id, name }: { id: string; name: string }) => (
  <a href={fileHref(id)} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1.5 font-medium text-brand-fg [overflow-wrap:anywhere] hover:underline">
    <Paperclip className="size-3.5 shrink-0" aria-hidden /> {name}
  </a>
);

function Thread({ messages }: { messages: TicketDetail["messages"] }) {
  const end = React.useRef<HTMLLIElement>(null);
  const last = messages[messages.length - 1]?.id;
  React.useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [last]);
  return (
    <ol className="flex flex-col gap-3" aria-label="Conversa">
      {messages.map((m) => (
        <li key={m.id} ref={m.id === last ? end : undefined} className={cn("flex flex-col", m.fromOffice ? "items-end pl-8" : "items-start pr-8")}>
          <div className={cn("max-w-full rounded-2xl border px-3.5 py-2 text-sm", m.fromOffice ? "rounded-br-md border-transparent bg-brand-soft" : "rounded-bl-md border-border bg-surface-muted")}>
            {m.text ? <p className="whitespace-pre-wrap break-words text-foreground">{m.text}</p> : null}
            {m.files.length ? <ul className={cn("flex flex-col gap-1", m.text && "mt-2")}>{m.files.map((f) => <li key={f.id}>{f.available ? <FileLink id={f.id} name={f.name} /> : <span className="text-muted">{f.name} (não está mais disponível)</span>}</li>)}</ul> : null}
          </div>
          <p className="mt-1 px-1 text-xs text-muted">
            {m.byName} · <time dateTime={m.at}>{formatDateTime(m.at)}</time>
          </p>
        </li>
      ))}
    </ol>
  );
}

/** Dias úteis para resolver, se ninguém disser outra coisa. */
const TASK_DAYS = 2;

/** A tarefa já vem preenchida com o que o cliente escreveu. */
function TaskForm({ officeId, today, ticket, people, create, onClose }: { officeId: string; today: string; ticket: TicketDetail; people: readonly TaskPerson[]; create: PortalAction; onClose: () => void }) {
  const [f, setF] = React.useState({ title: ticket.subject, department: ticket.department, dueDate: addBusinessDays(today, TASK_DAYS), assigneeId: ticket.holderId ?? "", note: ticket.messages.find((m) => !m.fromOffice)?.text ?? "" });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const { error, pending, run } = useRun(create, onClose);
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        run({ officeId, id: ticket.id, ...f }, "Tarefa criada");
      }}
    >
      <DialogHeader>
        <DialogTitle>Criar tarefa</DialogTitle>
        <DialogDescription>De {ticket.clientName}, ligada a esta solicitação.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 py-3 sm:grid-cols-2">
        <FormField label="O que precisa ser feito" htmlFor="tt-title" required className="sm:col-span-2">
          <Input id="tt-title" value={f.title} onChange={(e) => set({ title: e.target.value })} required minLength={3} maxLength={160} />
        </FormField>
        <FormField label="Prazo" htmlFor="tt-due" required>
          <DateInput id="tt-due" value={f.dueDate} onChange={(e) => set({ dueDate: e.target.value })} required />
        </FormField>
        <FormField label="Responsável" htmlFor="tt-person">
          <Select id="tt-person" value={f.assigneeId} onChange={(e) => set({ assigneeId: e.target.value })} options={[{ value: "", label: "Automático: quem cuida do cliente" }, ...people.map((p) => ({ value: p.id, label: p.name }))]} />
        </FormField>
        <FormField label="Departamento" htmlFor="tt-department" className="sm:col-span-2">
          <Select id="tt-department" value={f.department} onChange={(e) => set({ department: e.target.value as OfficeDepartment })} options={OFFICE_DEPARTMENTS.map((d) => ({ value: d, label: OFFICE_DEPARTMENT_LABELS[d] }))} />
        </FormField>
        <FormField label="Anotação" htmlFor="tt-note" className="sm:col-span-2">
          <Textarea id="tt-note" value={f.note} onChange={(e) => set({ note: e.target.value })} rows={3} maxLength={2000} />
        </FormField>
        <div className="sm:col-span-2">
          <FormError message={error} />
        </div>
      </DialogBody>
      <DialogFooter>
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

// ---------------------------------------------------------------------------
// Falar com o cliente
// ---------------------------------------------------------------------------

export interface NewClientTicketProps {
  officeId: string;
  today: string;
  clients: readonly AppClientOption[];
  clientId?: string;
  open: PortalAction<{ id: string }>;
  attach: boolean;
}

export function NewClientTicketButton(props: NewClientTicketProps) {
  const [shown, setShown] = React.useState(false);
  return (
    <>
      <Button onClick={() => setShown(true)}>
        <MessageCirclePlus /> Falar com o cliente
      </Button>
      <Dialog open={shown} onOpenChange={setShown}>
        <DialogContent size="lg">{shown ? <NewClientTicketForm {...props} onClose={() => setShown(false)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

function NewClientTicketForm({ officeId, today, clients, clientId, open, attach, onClose }: NewClientTicketProps & { onClose: () => void }) {
  const router = useRouter();
  const reachable = React.useMemo(() => clients.filter((c) => isReachable(c.access)), [clients]);
  const [f, setF] = React.useState({ client: reachable.some((c) => c.id === clientId) ? clientId! : "", kind: "duvida" as TicketKind, subject: "", text: "" });
  const [asked, setAsked] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const box = useAttachments(officeId, today);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  if (!reachable.length)
    return (
      <>
        <DialogHeader>
          <DialogTitle>Falar com o cliente</DialogTitle>
          <DialogDescription>Nenhum cliente tem acesso ao app. Primeiro, dê acesso a quem vai receber a mensagem.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Link href={appHref("acessos")} className={buttonVariants()}>
            Dar acesso
          </Link>
        </DialogFooter>
      </>
    );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setAsked(true);
    setError(null);
    if (!f.client) return setError("Escolha o cliente.");
    if (!f.text.trim() && !box.items.length) return setError("Escreva a mensagem.");
    start(async () => {
      const sent = await box.send({ clientId: f.client, folder: TICKET_KIND_DEFS[f.kind].department, competence: monthOf(today) });
      if (!sent) return;
      const r = await open({ officeId, clientId: f.client, kind: f.kind, subject: f.subject, text: f.text, ...sent });
      if (!r.ok) return setError(r.error);
      toast.success("Mensagem enviada. O cliente foi avisado.");
      onClose();
      router.push(appHref("solicitacoes", { situacao: "aguardando" }));
    });
  };
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>Falar com o cliente</DialogTitle>
        <DialogDescription>Vira uma solicitação: a resposta chega aqui, com o histórico junto.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 py-3 sm:grid-cols-2">
        <FormField label="Cliente" required className="sm:col-span-2">
          <ClientSelect clients={reachable} value={f.client} invalid={asked && !f.client} onChange={(client) => set({ client })} label="Cliente" placeholder="Escolha o cliente" />
        </FormField>
        <FormField label="Sobre" htmlFor="nk-kind">
          <Select id="nk-kind" value={f.kind} onChange={(e) => set({ kind: e.target.value as TicketKind })} options={TICKET_KINDS.map((k) => ({ value: k, label: TICKET_KIND_DEFS[k].label }))} />
        </FormField>
        <FormField label="Título" htmlFor="nk-subject" hint="Opcional: sem ele, vale o começo da mensagem.">
          <Input id="nk-subject" value={f.subject} onChange={(e) => set({ subject: e.target.value })} maxLength={MAX_TICKET_SUBJECT} />
        </FormField>
        <FormField label="Mensagem" htmlFor="nk-text" className="sm:col-span-2">
          <Textarea id="nk-text" value={f.text} onChange={(e) => set({ text: e.target.value })} rows={4} maxLength={MAX_TICKET_TEXT} />
        </FormField>
        <div className="flex flex-col gap-2 sm:col-span-2">
          {attach ? <Attachments box={box} kind={f.kind} disabled={pending} /> : null}
          <FormError message={error ?? box.problem} />
        </div>
      </DialogBody>
      <DialogFooter className="sm:items-center">
        {box.sending ? (
          <span role="status" className="min-w-0 truncate text-sm text-muted sm:mr-auto">
            Enviando {box.sending}…
          </span>
        ) : null}
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending} disabled={box.reading}>
          <SendHorizontal /> Enviar
        </Button>
      </DialogFooter>
    </form>
  );
}
