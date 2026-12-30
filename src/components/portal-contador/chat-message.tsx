"use client";

/** Uma mensagem do ConnectInter: quem mandou, o que diz, o arquivo, como está a entrega e o que dá para fazer com ela. */
import * as React from "react";
import Link from "next/link";
import { AlertTriangle, Ban, Check, CheckCheck, CircleAlert, ClipboardList, Clock3, Copy, Download, ExternalLink, FileText, FolderInput, History, Loader2, Lock, MoreHorizontal, Reply, RotateCcw, Send, Smartphone } from "lucide-react";
import { MESSAGE_STATE_LABELS } from "@/domain/partners/office-chat";
import { opensInBrowser } from "@/domain/partners/office-drive";
import { formatBytes } from "@/domain/stored-files";
import type { ChatFileView, MessageView } from "@/server/accountant-portal/chat";
import { formatDateTime, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { toast } from "@/components/ui/toast";
import { useChatScreen } from "./chat-context";
import { batchHref, mediaHref } from "./chat-path";
import { textParts, type Outgoing } from "./chat-state";
import { copyText } from "./copy-text";
import { callAction, useRaise } from "./use-run";

export const messageDomId = (id: string): string => `mensagem-${id}`;

/** O que dá para fazer com uma mensagem; ausente = esta pessoa não pode, ou agora não dá. */
export interface MessageTools {
  /** O campo aceita mensagem agora: a que não foi pode voltar para ele. */
  writes: boolean;
  reply?: (m: MessageView) => void;
  keep?: (m: MessageView) => void;
  task?: (m: MessageView) => void;
  again?: (m: MessageView) => void;
  /** Leva à mensagem respondida, quando ela está na tela. */
  find: (id: string) => (() => void) | undefined;
}

/** Texto com os endereços como links. */
export function LinkedText({ text, className }: { text: string; className?: string }) {
  return (
    <p className={cn("whitespace-pre-wrap [overflow-wrap:anywhere]", className)}>
      {textParts(text).map((part, i) =>
        part.href ? (
          <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" className="text-info-fg underline underline-offset-2">
            {part.text}
          </a>
        ) : (
          part.text
        ),
      )}
    </p>
  );
}

const STATE_ICONS = { enviando: Clock3, incerta: AlertTriangle, enviada: Check, falhou: CircleAlert, entregue: CheckCheck, lida: CheckCheck } as const;
const STATE_TONES = { enviando: "text-muted", incerta: "text-warning-fg", enviada: "text-muted", falhou: "text-danger-fg", entregue: "text-muted", lida: "text-info-fg" } as const;

function DeliveryMark({ m }: { m: MessageView }) {
  if (!m.state) return null;
  const Icon = STATE_ICONS[m.state];
  const when = [m.deliveredAt && `Entregue ${formatDateTime(m.deliveredAt)}`, m.readAt && `Lida ${formatDateTime(m.readAt)}`].filter(Boolean).join(" · ");
  return (
    <span className={cn("inline-flex", STATE_TONES[m.state])} title={when || MESSAGE_STATE_LABELS[m.state]}>
      <Icon className="size-3.5" aria-hidden />
      <span className="sr-only">{MESSAGE_STATE_LABELS[m.state]}</span>
    </span>
  );
}

const FILE_NAMES: Partial<Record<MessageView["kind"], string>> = { imagem: "Foto", audio: "Áudio", video: "Vídeo", documento: "Documento", figurinha: "Figurinha" };
const NOTE = "flex items-start gap-2 rounded-lg border border-dashed border-border-strong px-3 py-2 text-xs text-muted";

const fileName = (m: Pick<MessageView, "kind">, file: ChatFileView): string => file.name ?? FILE_NAMES[m.kind] ?? "Arquivo";

/** O arquivo que ainda sai daqui: o servidor não o tem, e não há o que abrir. */
function LeavingFile({ name, outgoing }: { name: string; outgoing: Outgoing }) {
  return (
    <div className="flex w-64 max-w-full items-start gap-2 text-xs">
      <FileText className="mt-px size-4 shrink-0 text-muted" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-foreground [overflow-wrap:anywhere]">{name}</p>
        {outgoing.state === "subindo" ? <Progress className="mt-1.5" value={outgoing.progress ?? 0} aria-label={`Enviando ${name}`} /> : null}
        {outgoing.state === "espera" ? <p className="mt-0.5 text-muted">Na fila</p> : null}
      </div>
    </div>
  );
}

function FilePart({ m, file }: { m: Pick<MessageView, "id" | "kind">; file: ChatFileView }) {
  const name = fileName(m, file);
  if (file.state === "chegando" && !file.error) {
    return (
      <p className={NOTE}>
        <Loader2 className="mt-px size-4 shrink-0 animate-spin" aria-hidden />
        <span className="min-w-0 [overflow-wrap:anywhere]">{file.name ? `${file.name}…` : `${name} chegando…`}</span>
      </p>
    );
  }
  if (file.state !== "pronto") {
    return (
      <p className={NOTE}>
        <AlertTriangle className="mt-px size-4 shrink-0 text-warning-fg" aria-hidden />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {name}: {file.state === "fora" ? "não está mais disponível aqui." : (file.error ?? "o arquivo não chegou. Peça para mandar de novo.")}
          {file.state === "chegando" && " O arquivo chega sozinho quando couber."}
        </span>
      </p>
    );
  }
  const href = mediaHref(m.id);
  if (m.kind === "imagem" || m.kind === "figurinha") {
    return (
      <a href={href} target="_blank" rel="noreferrer" className="block w-fit" title="Abrir em tamanho real">
        {/* Arquivo privado, servido com a permissão de quem vê: não passa pelo otimizador de imagens. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={href} alt={`${name} da conversa`} loading="lazy" className={cn("rounded-lg object-contain", m.kind === "figurinha" ? "size-28" : "max-h-72 min-h-16 max-w-full")} />
      </a>
    );
  }
  if (m.kind === "audio") return <audio controls preload="metadata" src={href} className="w-64 max-w-full" aria-label={file.voice ? "Áudio gravado" : name} />;
  if (m.kind === "video") return <video controls preload="metadata" src={href} className="max-h-72 max-w-full rounded-lg" aria-label={name} />;
  const opens = opensInBrowser(file.mime ?? "");
  return (
    <a href={opens ? href : mediaHref(m.id, true)} target={opens ? "_blank" : undefined} rel="noreferrer" className="flex min-h-11 max-w-full items-center gap-2.5 rounded-lg border border-border-strong bg-surface-muted px-3 py-2 text-foreground hover:border-brand/40">
      <FileText className="size-5 shrink-0 text-muted" aria-hidden />
      <span className="min-w-0">
        <span className="line-clamp-2 text-[13px] [overflow-wrap:anywhere]">{name}</span>
        {file.size ? <span className="block text-xs text-muted">{formatBytes(file.size)}</span> : null}
      </span>
    </a>
  );
}

/** O que dizia a mensagem apagada, ou como era antes da edição. Só o responsável abre, e a abertura fica registrada. */
function useOriginal(m: MessageView) {
  const { officeId, actions, reload } = useChatScreen();
  const raise = useRaise();
  const [original, setOriginal] = React.useState<{ text: string; file?: ChatFileView } | null>(null);
  const [opening, setOpening] = React.useState(false);
  const { reveal } = actions;
  const open = () => {
    setOpening(true);
    callAction(() => reveal!({ officeId, id: m.id }))
      .then((result) => {
        if (!result.ok) return void toast.error(result.error);
        setOriginal(result.data);
        void reload();
      })
      .catch(raise)
      .finally(() => setOpening(false));
  };
  return { original, opening, open: m.hasOriginal && reveal && !original ? open : undefined };
}

const canCopy = (m: MessageView) => Boolean(m.text) && !m.deletedAt;

function Menu({ m, tools, original }: { m: MessageView; tools: MessageTools; original?: () => void }) {
  const file = m.file?.state === "pronto" && !m.deletedAt;
  const { reply, keep, task } = tools;
  /** Escolheu responder: só depois de o menu fechar, que até lá prende o foco. Daí ele vai ao campo de escrever. */
  const replying = React.useRef(false);
  const items = [
    reply && m.quotable && (
      <DropdownMenuItem
        key="responder"
        onSelect={() => {
          replying.current = true;
        }}
      >
        <Reply /> Responder
      </DropdownMenuItem>
    ),
    canCopy(m) && (
      <DropdownMenuItem key="copiar" onSelect={() => void copyText(m.text, "Mensagem copiada")}>
        <Copy /> Copiar o texto
      </DropdownMenuItem>
    ),
    file && (
      <DropdownMenuItem key="baixar" asChild>
        <a href={mediaHref(m.id, true)}>
          <Download /> Baixar
        </a>
      </DropdownMenuItem>
    ),
    file && keep && m.from === "cliente" && !m.file?.inDrive && (
      <DropdownMenuItem key="guardar" onSelect={() => keep(m)}>
        <FolderInput /> Guardar no DriveInter
      </DropdownMenuItem>
    ),
    task && !m.task && !m.deletedAt && (
      <DropdownMenuItem key="tarefa" onSelect={() => task(m)}>
        <ClipboardList /> Criar tarefa
      </DropdownMenuItem>
    ),
    original && !m.deletedAt && (
      <DropdownMenuItem key="antes" onSelect={original}>
        <History /> Ver como era antes
      </DropdownMenuItem>
    ),
  ].filter(Boolean);
  if (!items.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Opções da mensagem"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted transition-opacity hover:bg-surface-hover hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100 md:size-8 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/msg:opacity-100"
      >
        <MoreHorizontal className="size-4" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(e) => {
          if (!replying.current) return;
          replying.current = false;
          e.preventDefault();
          reply?.(m);
        }}
      >
        {items}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const AUTO_LABELS = { menu: "Automática: menu", fechado: "Automática: fora do horário" } as const;

/** De quem é a mensagem do escritório. */
function Author({ m }: { m: MessageView }) {
  const { nameOf } = useChatScreen();
  if (m.from === "recado") {
    return (
      <span className="inline-flex items-center gap-1 text-warning-fg">
        <Lock className="size-3" aria-hidden /> Recado interno · {nameOf(m.byId) ?? m.byName}
      </span>
    );
  }
  if (m.batchId) {
    return (
      <Link href={batchHref(m.batchId)} className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
        <Send className="size-3" aria-hidden /> Envio em lote{m.byName ? ` · ${nameOf(m.byId) ?? m.byName}` : ""}
      </Link>
    );
  }
  if (m.byPhone) {
    return (
      <span className="inline-flex items-center gap-1">
        <Smartphone className="size-3" aria-hidden /> Pelo celular
      </span>
    );
  }
  return m.auto ? AUTO_LABELS[m.auto] : (nameOf(m.byId) ?? m.byName ?? "Você");
}

function TaskLink({ task }: { task: NonNullable<MessageView["task"]> }) {
  const params = new URLSearchParams({ quem: "todos", mes: task.dueMonth });
  if (task.clientId) params.set("cliente", task.clientId);
  return (
    <Link href={`/portal-contador/tarefas?${params}`} className="mt-1.5 flex w-fit max-w-full items-center gap-1.5 rounded-md border border-border-strong bg-surface-muted px-2 py-1 text-xs text-muted hover:text-foreground">
      <ClipboardList className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {task.done ? "Tarefa concluída" : "Tarefa"}: {task.title}
      </span>
    </Link>
  );
}

const TONES = {
  cliente: "rounded-bl-md border-border-strong bg-surface-hover",
  escritorio: "rounded-br-md border-brand/25 bg-brand-soft",
  recado: "rounded-br-md border-warning/35 bg-warning-soft",
} as const;

export interface ChatMessageProps {
  m: MessageView;
  /** Vem logo depois de outra da mesma pessoa. */
  joined: boolean;
  /** Ainda saindo daqui. */
  outgoing?: Outgoing;
  tools: MessageTools;
  /** Acabou de ser procurada pela resposta que a cita. */
  found: boolean;
  retry: (requestId: string) => void;
  discard: (requestId: string) => void;
  /** Volta ao campo de escrever. */
  edit: (o: Outgoing) => void;
}

export const ChatMessageRow = React.memo(function ChatMessageRow({ m, joined, outgoing, tools, found, retry, discard, edit }: ChatMessageProps) {
  const { original, opening, open } = useOriginal(m);
  if (m.from === "sistema") {
    return (
      <li id={messageDomId(m.id)} className="my-2 px-6 text-center text-xs text-muted">
        {m.text} <time dateTime={m.at} className="tabular-nums text-muted-light">{formatTime(m.at)}</time>
      </li>
    );
  }
  const ours = m.from !== "cliente";
  const goToQuote = m.quote?.id ? tools.find(m.quote.id) : undefined;
  const reactions = [m.reactions?.cliente, m.reactions?.escritorio].filter(Boolean).join(" ");
  const failed = m.state === "falhou";
  const again = !outgoing && tools.again && (failed || m.state === "incerta") && !m.batchId && !m.byPhone ? tools.again : undefined;
  return (
    <li id={messageDomId(m.id)} className={cn("group/msg flex flex-col", ours ? "items-end" : "items-start", joined ? "mt-1" : "mt-3 first:mt-0")}>
      <div className={cn("flex w-full items-center gap-0.5 md:gap-1", ours && "flex-row-reverse")}>
        <div className={cn("min-w-0 max-w-[85%] rounded-2xl border px-3 py-2 text-sm text-foreground transition-shadow sm:max-w-[75%]", TONES[m.from], failed && "border-danger/40", found && "ring-2 ring-brand")}>
          {ours && !joined ? (
            <p className="mb-0.5 text-xs font-medium text-muted">
              <Author m={m} />
            </p>
          ) : null}
          {m.forwarded ? <p className="mb-0.5 text-xs italic text-muted">Encaminhada</p> : null}
          {m.quote ? (
            <button type="button" onClick={goToQuote} disabled={!goToQuote} className="mb-1.5 block w-full rounded-md border-l-2 border-brand bg-surface-muted/70 px-2 py-1 text-left text-xs text-muted enabled:hover:text-foreground" aria-label={`Em resposta a: ${m.quote.text}`}>
              <span className="block font-medium text-foreground/90">{m.quote.from === "cliente" ? "Cliente" : "Escritório"}</span>
              <span className="line-clamp-2 [overflow-wrap:anywhere]">{m.quote.text}</span>
            </button>
          ) : null}
          {m.deletedAt ? (
            <p className="flex items-center gap-1.5 italic text-muted">
              <Ban className="size-3.5 shrink-0" aria-hidden /> Mensagem apagada {m.deletedBy === "cliente" ? "pelo cliente" : "pelo escritório"}
            </p>
          ) : null}
          {m.file && !m.deletedAt ? outgoing ? <LeavingFile name={fileName(m, m.file)} outgoing={outgoing} /> : <FilePart m={m} file={m.file} /> : null}
          {m.text && !m.deletedAt ? <LinkedText text={m.text} className={m.file ? "mt-1.5" : undefined} /> : null}
          {original ? (
            <div className="mt-1.5 rounded-lg border border-border-strong bg-surface-muted px-2.5 py-2 text-[13px]">
              <p className="mb-1 text-xs font-medium text-muted">{m.deletedAt ? "O que dizia" : "Antes de ser editada"}</p>
              {original.file ? <FilePart m={m} file={original.file} /> : null}
              {original.text ? <LinkedText text={original.text} /> : original.file ? null : <p className="text-muted">Sem texto.</p>}
            </div>
          ) : m.deletedAt && open ? (
            <Button type="button" size="sm" variant="outline" className="mt-1.5 max-md:h-11" loading={opening} onClick={open} title="A abertura fica registrada na conversa">
              Ver o que dizia
            </Button>
          ) : null}
          {m.task ? <TaskLink task={m.task} /> : null}
          <p className="mt-1 flex flex-wrap items-center justify-end gap-x-1.5 text-[11px] text-muted">
            {reactions ? (
              <span className="mr-auto text-sm leading-none" title="Reação">
                {reactions}
              </span>
            ) : null}
            {m.file?.inDrive && m.from === "cliente" ? <span>No DriveInter</span> : null}
            {m.template ? <span>Modelo: {m.template}</span> : null}
            {m.editedAt && !m.deletedAt ? <span>editada</span> : null}
            <time dateTime={m.at} title={formatDateTime(m.at)} className="tabular-nums">
              {formatTime(m.at)}
            </time>
            <DeliveryMark m={m} />
          </p>
        </div>
        {outgoing ? null : <Menu m={m} tools={tools} original={open} />}
      </div>
      {outgoing?.state === "subindo" || (outgoing?.state === "espera" && m.file) ? (
        <Button type="button" variant="ghost" size="sm" className="max-md:h-11" onClick={() => discard(outgoing.requestId)}>
          Cancelar
        </Button>
      ) : null}
      {failed || m.state === "incerta" ? (
        <div className="mt-1 max-w-[85%] text-right text-xs sm:max-w-[75%]">
          <p className={failed ? "text-danger-fg" : "text-warning-fg"} role={outgoing ? "alert" : undefined}>
            {m.error ?? (failed ? "A mensagem não foi." : "O WhatsApp não confirmou. Ela pode ter chegado: confira com a pessoa antes de mandar de novo.")}
            {outgoing?.unsure ? (outgoing.note ? " O recado pode ter sido guardado, e tentar de novo não o repete." : " Ela pode ter ido, e tentar de novo não manda duas vezes.") : null}
          </p>
          {outgoing ? (
            <span className="mt-1 flex flex-wrap justify-end gap-2">
              <Button type="button" size="sm" variant="outline" className="max-md:h-11" onClick={() => retry(outgoing.requestId)}>
                <RotateCcw /> Tentar de novo
              </Button>
              {outgoing.unsure || outgoing.template || outgoing.again || !(outgoing.note || tools.writes) ? (
                <Button type="button" size="sm" variant="ghost" className="max-md:h-11" onClick={() => discard(outgoing.requestId)}>
                  Descartar
                </Button>
              ) : (
                <Button type="button" size="sm" variant="ghost" className="max-md:h-11" onClick={() => edit(outgoing)}>
                  Editar
                </Button>
              )}
            </span>
          ) : again ? (
            <Button type="button" size="sm" variant="outline" className="mt-1 max-md:h-11" onClick={() => again(m)}>
              <RotateCcw /> Mandar de novo
            </Button>
          ) : m.batchId && failed ? (
            <Link href={batchHref(m.batchId)} className="mt-1 inline-flex items-center gap-1 text-muted hover:text-foreground hover:underline">
              Mandar de novo em Envios <ExternalLink className="size-3" aria-hidden />
            </Link>
          ) : null}
        </div>
      ) : null}
    </li>
  );
});
