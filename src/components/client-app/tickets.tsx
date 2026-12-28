"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BadgeCheck, Building2, CheckCheck, FileText, MessageCircleQuestion, Paperclip, Receipt, SendHorizontal, Users, Wallet } from "lucide-react";
import { appPath } from "@/domain/partners/client-app";
import { MAX_TICKET_FILES, MAX_TICKET_TEXT, TICKET_KINDS, TICKET_KIND_DEFS, type TicketKind, type TicketKindDef } from "@/domain/partners/client-app-tickets";
import { formatDateTime } from "@/lib/format";
import { changeTicketAction, openTicketAction, replyTicketAction } from "@/server/client-app/actions";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useSendId } from "@/lib/use-send-id";
import { cn } from "@/lib/utils";
import { attempt } from "./attempt";
import { FilePicker, useOutbox } from "./outbox";
import { Note, Panel, Problem, appButton, appSelect } from "./ui";

const ICONS: Record<TicketKindDef["icon"], React.ComponentType<{ className?: string }>> = { Receipt, BadgeCheck, Users, FileText, Building2, Wallet, MessageCircleQuestion };
export function KindIcon({ kind, className }: { kind: TicketKind; className?: string }) {
  const Icon = ICONS[TICKET_KIND_DEFS[kind].icon];
  return <Icon className={className} />;
}

export interface NewTicketProps {
  slug: string;
  clients: { id: string; name: string }[];
  /** Vindo de um documento ("pedir guia atualizada"). */
  about?: { id: string; name: string; clientId: string };
  kind?: TicketKind;
  /** Texto pronto, quando já se sabe o que a pessoa quer, e o que falta fazer. */
  draft?: { text: string; hint: string };
  /** Comprovante de uma conta com o escritório: sem o anexo não há o que mandar, e mandar já avisa que pagou. */
  receipt?: { billId: string; clientId: string; text: string };
}

/** Nova solicitação: o assunto primeiro, porque é ele que diz o que escrever e quem do escritório recebe. */
export function NewTicket({ slug, clients, about, kind: first, draft, receipt }: NewTicketProps) {
  const router = useRouter();
  const fixed = about?.clientId ?? receipt?.clientId;
  const box = useOutbox(slug, MAX_TICKET_FILES);
  const { idFor } = useSendId();
  const [kind, setKind] = React.useState<TicketKind | null>(first ?? null);
  const [clientId, setClientId] = React.useState(fixed ?? (clients.length === 1 ? clients[0].id : ""));
  const [text, setText] = React.useState(receipt?.text ?? draft?.text ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const ids = React.useId();

  if (!kind)
    return (
      <ul className="grid gap-2.5 sm:grid-cols-2">
        {TICKET_KINDS.map((k) => (
          <li key={k}>
            <button type="button" onClick={() => setKind(k)} className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-left text-base font-medium text-foreground shadow-card hover:bg-surface-muted">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-fg">
                <KindIcon kind={k} className="size-6" />
              </span>
              {TICKET_KIND_DEFS[k].label}
            </button>
          </li>
        ))}
      </ul>
    );

  const def = TICKET_KIND_DEFS[kind];
  const send = async () => {
    setError(null);
    if (!clientId) return setError("Escolha de qual empresa é a solicitação.");
    if (receipt && !box.items.length) return setError("Falta o comprovante: tire uma foto ou anexe o arquivo.");
    if (!text.trim() && !box.items.length) return setError("Escreva o que você precisa.");
    setPending(true);
    const files = box.items.length ? await box.send({ clientId, kind }, `Anexo - ${def.label}`) : [];
    const ticket = { clientId, kind, aboutFileId: about?.id, billId: receipt?.billId, text, fileIds: files?.map((f) => f.id) };
    const r = files ? await attempt(openTicketAction(slug, { ...ticket, requestId: idFor(ticket) })) : null;
    if (r?.ok) return router.replace(appPath(slug, `/solicitacoes/${r.data.id}`));
    setPending(false);
    setError(r ? r.error : "Um dos anexos não foi enviado. Tente de novo ou tire o anexo.");
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {receipt ? null : (
        <Panel className="flex items-center gap-3 p-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-fg">
            <KindIcon kind={kind} className="size-6" />
          </span>
          <span className="min-w-0 flex-1 text-base font-semibold text-foreground">
            {def.label}
            {about ? <span className="block truncate text-sm font-normal text-muted">Sobre: {about.name}</span> : null}
          </span>
          {fixed ? null : (
            <button type="button" className="min-h-11 shrink-0 px-2 text-base font-medium text-brand-fg" disabled={pending} onClick={() => setKind(null)}>
              Trocar
            </button>
          )}
        </Panel>
      )}
      {clients.length > 1 && !fixed ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${ids}e`} className="text-base">
            De qual empresa?
          </Label>
          <Select id={`${ids}e`} className={appSelect} value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Escolha" options={clients.map((c) => ({ value: c.id, label: c.name }))} disabled={pending} />
        </div>
      ) : null}
      {receipt ? <FilePicker box={box} label="Anexar" /> : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${ids}t`} className="text-base">
          {receipt ? "Mensagem" : "O que você precisa?"}
        </Label>
        {receipt ? null : (
          <p id={`${ids}h`} className="text-base text-muted">
            {draft?.hint ?? def.hint}
          </p>
        )}
        <Textarea id={`${ids}t`} aria-describedby={receipt ? undefined : `${ids}h`} value={text} maxLength={MAX_TICKET_TEXT} onChange={(e) => setText(e.target.value)} disabled={pending} className={cn("rounded-xl bg-surface text-base", receipt ? "min-h-20" : "min-h-36")} />
      </div>
      {receipt ? null : <FilePicker box={box} small label="Anexar" />}
      <Problem message={error} />
      <button type="submit" className={appButton("primary", "min-h-14 text-lg")} disabled={pending}>
        <SendHorizontal /> {pending ? "Enviando…" : "Enviar ao escritório"}
      </button>
    </form>
  );
}

export interface ThreadMessage {
  id: string;
  mine: boolean;
  fromOffice: boolean;
  byName: string;
  at: string;
  text: string;
  files: { id: string; name: string; available: boolean }[];
}

export function Messages({ slug, messages }: { slug: string; messages: readonly ThreadMessage[] }) {
  const end = React.useRef<HTMLLIElement>(null);
  const last = messages[messages.length - 1]?.id;
  React.useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [last]);
  return (
    <ol className="flex flex-col gap-3" aria-label="Conversa">
      {messages.map((m) => (
        <li key={m.id} ref={m.id === last ? end : undefined} className={cn("flex scroll-mb-56 flex-col", m.fromOffice ? "items-start pr-8" : "items-end pl-8")}>
          <div className={cn("max-w-full rounded-2xl border px-4 py-2.5 text-base", m.fromOffice ? "rounded-bl-md border-border bg-surface" : "rounded-br-md border-transparent bg-brand-soft")}>
            {m.text ? <p className="whitespace-pre-wrap break-words text-foreground">{m.text}</p> : null}
            {m.files.length ? (
              <ul className={cn("flex flex-col gap-1.5", m.text && "mt-2")}>
                {m.files.map((f) => (
                  <li key={f.id}>
                    {f.available ? (
                      <Link href={appPath(slug, `/documentos/${f.id}`)} className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl border border-border bg-surface px-3 text-[15px] font-medium text-brand-fg">
                        <Paperclip className="size-4 shrink-0" aria-hidden />
                        <span className="truncate">{f.name}</span>
                      </Link>
                    ) : (
                      <span className="text-sm text-muted">{f.name} (não está mais disponível)</span>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <p className="mt-1 px-1 text-sm text-muted">
            {m.mine ? "Você" : m.byName}
            {m.fromOffice ? " (escritório)" : ""} · <time dateTime={m.at}>{formatDateTime(m.at)}</time>
          </p>
        </li>
      ))}
    </ol>
  );
}

/** Responder, concluir e marcar como lida. */
export function TicketReply({ slug, id, unread, closed, readOnly }: { slug: string; id: string; unread: boolean; closed: boolean; readOnly: boolean }) {
  const router = useRouter();
  const box = useOutbox(slug, MAX_TICKET_FILES);
  const { idFor, sent } = useSendId();
  const [text, setText] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<"enviar" | "concluir" | null>(null);

  React.useEffect(() => {
    if (unread && !readOnly) void changeTicketAction(slug, id, "ler").catch(() => undefined);
  }, [slug, id, unread, readOnly]);

  const send = async () => {
    setError(null);
    if (!text.trim() && !box.items.length) return setError("Escreva a mensagem.");
    setPending("enviar");
    const files = box.items.length ? await box.send({ ticketId: id }, "Anexo") : [];
    const message = { text, fileIds: files?.map((f) => f.id) };
    const r = files ? await attempt(replyTicketAction(slug, id, { ...message, requestId: idFor(message) })) : null;
    setPending(null);
    if (!r?.ok) return setError(r ? r.error : "Um dos anexos não foi enviado. Tente de novo ou tire o anexo.");
    sent();
    setText("");
    box.clear();
    router.refresh();
  };
  const close = async () => {
    setError(null);
    setPending("concluir");
    const r = await attempt(changeTicketAction(slug, id, "concluir"));
    setPending(null);
    if (!r.ok) return setError(r.error);
    router.refresh();
  };
  return (
    <div className="flex flex-col gap-3">
      {closed ? <Note tone="success">Esta solicitação foi concluída. Se ainda precisar, é só escrever: ela volta para o escritório.</Note> : null}
      <Panel className="flex flex-col gap-3 p-3">
        <Textarea value={text} maxLength={MAX_TICKET_TEXT} onChange={(e) => setText(e.target.value)} disabled={pending !== null || readOnly} placeholder="Escreva sua mensagem" aria-label="Sua mensagem" className="min-h-20 rounded-xl bg-surface text-base" />
        <FilePicker box={box} small label="Anexar" />
        <Problem message={error} />
        <button type="button" className={appButton()} disabled={pending !== null || readOnly} onClick={() => void send()}>
          <SendHorizontal /> {pending === "enviar" ? "Enviando…" : "Enviar"}
        </button>
      </Panel>
      {closed ? null : (
        <button type="button" className={appButton("ghost")} disabled={pending !== null || readOnly} onClick={() => void close()}>
          <CheckCheck /> {pending === "concluir" ? "Concluindo…" : "Já resolvi, pode concluir"}
        </button>
      )}
    </div>
  );
}
