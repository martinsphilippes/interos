"use client";

/** Escrever numa conversa do ConnectInter: mensagem ou recado interno, arquivos, áudio, resposta pronta (`/`) e modelo. */
import * as React from "react";
import Link from "next/link";
import { FolderSearch, Lock, MessageSquareText, Paperclip, Plus, SendHorizontal, Smartphone, X, Zap } from "lucide-react";
import { CHAT_NOTE_MAX, CHAT_TEXT_MAX, chatTextProblem, filterQuickReplies, quickReplyQuery, type QuickReply } from "@/domain/partners/office-chat";
import { formatBytes } from "@/domain/stored-files";
import { WHATSAPP_ATTACHMENT_ACCEPT, attachmentMimeType, attachmentProblem } from "@/domain/whatsapp-media";
import type { ChannelOption, ChatDetail } from "@/server/accountant-portal/chat";
import { formatTime, formatWhen } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AudioRecorder } from "@/components/files/audio-recorder";
import { DropHint, useFileDrop, useWindowDrop } from "@/components/files/file-drop-zone";
import { normalizePickedFile } from "@/components/files/stored-file-transfer";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { toast } from "@/components/ui/toast";
import { useChatScreen } from "./chat-context";
import { DrivePicker } from "./chat-drive-picker";
import { CHAT_SETTINGS_PATH } from "./chat-path";
import { EMPTY_DRAFT, splitMessages, type Draft, type DrivePick, type NewMessage } from "./chat-state";
import { TemplateDialog } from "./chat-template";

/** Arquivos por mensagem: para mandar mais, há os envios em lote. */
const MAX_FILES = 20;
/** Com quanto tempo de sobra avisar que as 24 horas estão acabando. */
const ENDING_MS = 4 * 3_600_000;
const PASTED: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "application/pdf": "pdf" };

export const finePointer = (): boolean => window.matchMedia("(pointer: fine)").matches;
const never = () => () => {};

const isAudio = (name: string) => attachmentMimeType(name)?.startsWith("audio/") ?? false;

/** Um arquivo esperando para sair: a foto aparece, e o áudio dá para ouvir antes. */
function Attached({ file, onRemove }: { file: File | DrivePick; onRemove: () => void }) {
  const [url, setUrl] = React.useState<string | null>(null);
  const local = "id" in file ? null : file;
  const shows = local && (local.type.startsWith("image/") || isAudio(local.name)) ? local : null;
  React.useEffect(() => {
    if (!shows) return;
    const next = URL.createObjectURL(shows);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- o endereço é criado e revogado junto com o arquivo
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [shows]);
  const stranger = "stranger" in file ? file.stranger : undefined;
  return (
    <li className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-surface px-2 py-1.5 text-xs">
      {url && local?.type.startsWith("image/") ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="size-10 shrink-0 rounded object-cover" />
      ) : local ? (
        <Paperclip className="size-4 shrink-0 text-muted" aria-hidden />
      ) : (
        <FolderSearch className="size-4 shrink-0 text-muted" aria-hidden />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-foreground">{file.name}</span>
        <span className="block text-muted">{formatBytes(file.size)}</span>
        {stranger ? <span className="block text-warning-fg">De outro cliente: {stranger}</span> : null}
        {url && isAudio(file.name) ? <audio controls src={url} className="mt-1 h-9 w-full max-w-72" aria-label="Ouvir antes de mandar" /> : null}
      </span>
      <Button type="button" size="icon" variant="ghost" className="size-11 md:size-8" onClick={onRemove} aria-label={`Tirar ${file.name}`}>
        <X />
      </Button>
    </li>
  );
}

/** Respostas prontas que combinam com o que foi digitado depois da barra. */
function QuickReplies({ found, active, onActive, onPick, listId }: { found: readonly QuickReply[]; active: number; onActive: (i: number) => void; onPick: (r: QuickReply) => void; listId: string }) {
  return (
    <ul id={listId} role="listbox" aria-label="Respostas prontas" className="absolute inset-x-3 bottom-full z-20 mb-1 max-h-64 overflow-y-auto rounded-xl border border-border-strong bg-card-elevated p-1 shadow-pop scrollbar-thin">
      {found.map((r, i) => (
        <li
          key={r.id}
          id={`${listId}-${i}`}
          role="option"
          aria-selected={i === active}
          // O foco continua no campo de escrever.
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onPick(r)}
          onMouseMove={() => i !== active && onActive(i)}
          className={cn("min-h-11 cursor-pointer rounded-lg px-3 py-2", i === active && "bg-surface-hover")}
        >
          <span className="block text-sm font-medium text-foreground">{r.title}</span>
          <span className="line-clamp-1 text-xs text-muted">{r.text}</span>
        </li>
      ))}
      {found.length ? null : <li className="px-3 py-2 text-sm text-muted">Nenhuma resposta pronta com esse nome.</li>}
    </ul>
  );
}

export interface ChatComposerProps {
  chat: ChatDetail;
  channel?: ChannelOption;
  draft: Draft;
  onDraft: (patch: Partial<Draft>) => void;
  send: (messages: NewMessage[]) => void;
}

/** Uma por conversa (`key`). */
export function ChatComposer({ chat, channel, draft, onDraft, send }: ChatComposerProps) {
  const { home, now, myName } = useChatScreen();
  const field = React.useRef<HTMLTextAreaElement>(null);
  const keyboard = React.useSyncExternalStore(never, finePointer, () => false);
  const listId = React.useId();
  const [recording, setRecording] = React.useState(false);
  const [listing, setListing] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const [dismissed, setDismissed] = React.useState<string>();
  const [picking, setPicking] = React.useState(false);
  const [template, setTemplate] = React.useState(false);
  const { note, text, files, quote } = draft;
  const off = channel?.status !== "ativo";
  const why = !chat.started ? "Para escrever primeiro, o WhatsApp exige um modelo aprovado" : "Fora das 24 horas, o WhatsApp só leva modelos aprovados";
  const until = chat.windowUntil ? Date.parse(chat.windowUntil) : 0;
  const closed = until <= now.getTime();
  const blocked = !note && (off || closed);
  const asked = !off && chat.dial ? chat.templateAt : undefined;

  // Ao abrir a conversa, e ao escolher responder a uma mensagem, dá para sair digitando.
  React.useEffect(() => {
    if (quote || finePointer()) field.current?.focus({ preventScroll: true });
  }, [quote]);

  const add = (picked: readonly (File | DrivePick)[]) => {
    const problems = new Set<string>();
    const good = picked.flatMap((p) => {
      const file = "id" in p ? p : normalizePickedFile(p, attachmentMimeType, (type) => PASTED[type] ?? null);
      const problem = attachmentProblem(file);
      if (problem) problems.add(picked.length > 1 ? `${file.name}: ${problem}` : problem);
      return problem ? [] : [file];
    });
    if (files.length + good.length > MAX_FILES) problems.add(`Até ${MAX_FILES} arquivos por vez. Para mandar mais, use os envios em lote.`);
    for (const problem of [...problems].slice(0, 3)) toast.error(problem);
    onDraft({ files: [...files, ...good].slice(0, MAX_FILES) });
    field.current?.focus({ preventScroll: true });
  };
  const noFiles = note || blocked;
  const drop = useFileDrop({ onFiles: add, accept: WHATSAPP_ATTACHMENT_ACCEPT, disabled: noFiles });
  const over = useWindowDrop(!noFiles && !template && !picking, (data) => add([...data.files]));

  const slash = note || dismissed === text ? null : quickReplyQuery(text);
  const query = slash ?? (listing ? "" : null);
  const found = query === null ? [] : filterQuickReplies(home.quickReplies, query);
  const listOpen = query !== null && home.quickReplies.length > 0;
  const insert = (r: QuickReply) => {
    onDraft({ text: slash === null && text.trim() ? `${text.trimEnd()}\n${r.text}` : r.text });
    setListing(false);
    setActive(0);
    field.current?.focus({ preventScroll: true });
  };

  const problem = text.trim() ? chatTextProblem(text, note ? CHAT_NOTE_MAX : CHAT_TEXT_MAX) : null;
  const ready = !problem && !recording && !blocked && (text.trim() !== "" || (!note && files.length > 0));
  const submit = () => {
    if (!ready) return;
    const [first, ...others] = note ? [{ note: true as const, text: text.trim() }] : splitMessages(text, files, myName);
    send([{ ...first, quote: note ? undefined : quote }, ...others]);
    onDraft({ ...EMPTY_DRAFT, note });
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (listOpen && found.length) {
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (step) {
        e.preventDefault();
        return setActive((i) => (i + step + found.length) % found.length);
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        return insert(found[Math.min(active, found.length - 1)]);
      }
    }
    if (e.key === "Escape" && (listOpen || quote)) {
      e.preventDefault();
      if (!listOpen) return onDraft({ quote: undefined });
      setListing(false);
      return setDismissed(text);
    }
    // No celular, Enter quebra a linha: quem manda é o botão.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && finePointer()) {
      e.preventDefault();
      submit();
    }
  };
  const phoneHref = chat.dial && channel?.onApp ? `https://wa.me/${chat.dial}${text.trim() && !note ? `?text=${encodeURIComponent(text.trim())}` : ""}` : undefined;
  return (
    <div className="relative border-t border-border px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5" onPaste={drop.zone.onPaste}>
      {over ? <DropHint>Solte para mandar a {chat.name}</DropHint> : null}
      <div className="mb-2 flex items-center justify-between gap-3">
        <SegmentedControl
          aria-label="O que escrever"
          size="sm"
          className="[&_button]:max-md:h-9"
          value={note ? "recado" : "mensagem"}
          onChange={(v) => onDraft({ note: v === "recado" })}
          options={[
            { value: "mensagem", label: "Mensagem" },
            { value: "recado", label: "Recado interno", icon: <Lock /> },
          ]}
        />
        {!note && !blocked && until - now.getTime() < ENDING_MS ? (
          <p className="text-right text-xs text-warning-fg" title="São 24 horas desde a última mensagem do cliente.">
            Livre até {formatTime(new Date(until))}. Depois, só com modelo.
          </p>
        ) : null}
      </div>
      {blocked ? (
        <div className="rounded-xl border border-border-strong bg-surface-muted px-4 py-3 text-sm">
          <p className="font-medium text-foreground">{off ? (channel ? `O número ${channel.label} não está ligado` : "O número desta conversa não está mais aqui") : asked ? "Modelo mandado. Falta a resposta" : why}</p>
          <p className="mt-0.5 text-muted">
            {off
              ? [channel?.reason, home.responsible ? "Ligue de novo em Ajustes." : "O responsável pelo escritório pode ligar de novo em Ajustes."].filter(Boolean).join(" ")
              : chat.dial
                ? asked
                  ? `Saiu ${formatWhen(asked)}. Quando ${chat.name} responder, a conversa volta a ser livre.`
                  : `Mande um. Quando ${chat.name} responder, a conversa volta a ser livre.`
                : "Esta pessoa esconde o telefone, e o WhatsApp pode recusar o modelo. Se recusar, espere ela escrever."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {off ? (
              home.responsible ? (
                <Link href={CHAT_SETTINGS_PATH} className={buttonVariants({ className: "max-md:h-11" })}>
                  Abrir os ajustes
                </Link>
              ) : null
            ) : (
              <Button type="button" variant={asked ? "outline" : "primary"} className="max-md:h-11" onClick={() => setTemplate(true)}>
                <MessageSquareText /> {asked ? "Mandar outro modelo" : "Escolher um modelo"}
              </Button>
            )}
            {phoneHref ? (
              <a href={phoneHref} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline", className: "max-md:h-11" })} title="Abre o WhatsApp do escritório neste aparelho. Não tem custo, e a conversa aparece aqui também.">
                <Smartphone /> Escrever pelo celular
              </a>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          {listOpen ? <QuickReplies found={found} active={Math.min(active, Math.max(0, found.length - 1))} onActive={setActive} onPick={insert} listId={listId} /> : null}
          {quote && !note ? (
            <div className="mb-2 flex items-center gap-2 rounded-lg border-l-2 border-brand bg-surface-muted px-3 py-1.5 text-xs">
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-foreground">Respondendo a {quote.author}</span>
                <span className="line-clamp-1 text-muted">{quote.text}</span>
              </span>
              <Button type="button" size="icon" variant="ghost" className="size-11 md:size-8" onClick={() => onDraft({ quote: undefined })} aria-label="Não responder a esta mensagem">
                <X />
              </Button>
            </div>
          ) : null}
          {files.length && !note ? (
            <ul className="mb-2 grid max-h-52 gap-2 overflow-y-auto scrollbar-thin sm:grid-cols-2">
              {files.map((f, i) => (
                <Attached key={"id" in f ? f.id : `${f.name}-${f.size}-${i}`} file={f} onRemove={() => onDraft({ files: files.filter((_, at) => at !== i) })} />
              ))}
            </ul>
          ) : null}
          <div className={cn("flex items-end gap-1 rounded-xl border p-1 transition-colors focus-within:ring-2", note ? "border-warning/40 bg-warning-soft focus-within:border-warning focus-within:ring-warning/25" : "border-border-strong bg-surface-muted focus-within:border-brand focus-within:ring-brand/25")}>
            {note || recording ? null : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" size="icon" variant="ghost" className="size-11 md:size-9" aria-label="Anexar ou usar um texto pronto">
                    <Plus />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="top">
                  <DropdownMenuItem onSelect={drop.open}>
                    <Paperclip /> Foto ou arquivo
                  </DropdownMenuItem>
                  {home.folders.length ? (
                    <DropdownMenuItem onSelect={() => setPicking(true)}>
                      <FolderSearch /> Do DriveInter
                    </DropdownMenuItem>
                  ) : null}
                  {home.quickReplies.length ? (
                    <DropdownMenuItem onSelect={() => setListing(true)}>
                      <Zap /> Resposta pronta
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem onSelect={() => setTemplate(true)}>
                    <MessageSquareText /> Modelo
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <textarea
              ref={field}
              value={text}
              rows={2}
              aria-label={note ? "Recado para a equipe" : `Mensagem para ${chat.name}`}
              aria-invalid={Boolean(problem)}
              aria-controls={listOpen ? listId : undefined}
              aria-activedescendant={listOpen && found.length ? `${listId}-${Math.min(active, found.length - 1)}` : undefined}
              placeholder={note ? "Só a equipe vê este recado" : keyboard && home.quickReplies.length ? "Escreva, ou / para uma resposta pronta" : "Mensagem"}
              onChange={(e) => {
                onDraft({ text: e.target.value });
                setListing(false);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              className={cn("max-h-40 min-h-11 min-w-0 flex-1 resize-none bg-transparent px-2 py-2.5 text-base leading-6 text-foreground field-sizing-content placeholder:text-muted focus:outline-none md:min-h-9 md:py-1.5 md:text-sm", recording && "hidden")}
            />
            {note ? null : (
              <div className={cn("flex items-center", recording && "min-h-11 flex-1 justify-end", (text.trim() || files.length) && !recording && "max-md:hidden")}>
                <AudioRecorder onReady={(file) => add([file])} onError={(message) => toast.error(message)} onBusy={setRecording} />
              </div>
            )}
            {recording ? null : (
              // O toque no botão não tira o foco do campo: o teclado do celular continua aberto.
              <Button type="button" size="icon" className="size-11 md:size-9" disabled={!ready} onPointerDown={(e) => e.preventDefault()} onClick={submit} aria-label={note ? "Guardar o recado" : "Mandar"}>
                <SendHorizontal />
              </Button>
            )}
          </div>
          {problem ? <p className="mt-1.5 text-xs text-danger-fg">{problem}</p> : null}
          {drop.input}
        </>
      )}
      <DrivePicker open={picking} onOpenChange={setPicking} chat={chat} max={MAX_FILES - files.length} problem={attachmentProblem} onPick={add} />
      <TemplateDialog
        chat={chat}
        open={template}
        onOpenChange={setTemplate}
        files={files}
        suggest={closed ? "retomar" : "documento"}
        onSend={(message) => {
          send([message]);
          onDraft({ files: [], quote: undefined });
        }}
      />
    </div>
  );
}
