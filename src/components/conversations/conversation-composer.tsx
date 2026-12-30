"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, ExternalLink, FileText, Info, Lock, MessageCircle, Paperclip, Reply, Send, StickyNote, X } from "lucide-react";
import { addConversationNoteAction, sendConversationMessageAction, sendConversationTemplateAction } from "@/server/conversations/actions";
import { MESSAGE_VARIABLES, fillPlaceholders, type MessageVariableKey } from "@/domain/message-variables";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { ConversationDetail } from "@/server/conversations/queries";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/ui/status-dot";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { WHATSAPP_ATTACHMENT_ACCEPT, WHATSAPP_CAPTION_MAX, attachmentKind, attachmentMimeType, attachmentProblem } from "@/domain/whatsapp-media";
import { formatBytes } from "@/domain/stored-files";
import { TransferError, normalizePickedFile, sha256OfBlob, uploadInParts } from "@/components/files/stored-file-transfer";
import { cn } from "@/lib/utils";
import { AudioRecorder } from "@/components/files/audio-recorder";
import { CHANNEL_LABELS, manualHref } from "./model";
import { ChannelGlyph } from "./channel-icon";

type Mode = "cliente" | "nota";

/** Mensagem que a próxima resposta vai citar (WhatsApp). */
export interface ReplyTarget {
  id: string;
  conversationId: string;
  authorName: string;
  text: string;
}

const PASTED_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "application/pdf": "pdf" };

interface ManualNotice {
  href: string | null;
  text: string;
}

/** Arquivo escolhido, antes de enviar: miniatura da foto, áudio para ouvir, nome e tamanho; durante o envio, o progresso. */
function AttachmentPreview({ file, audio, progress, disabled, onRemove }: { file: File; audio: boolean; progress: number | null; disabled: boolean; onRemove: () => void }) {
  const [url, setUrl] = React.useState<string | null>(null);
  React.useEffect(() => {
    const next = URL.createObjectURL(file);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- o endereço é criado e revogado junto com o arquivo
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-2.5 py-2 text-xs">
      {url && file.type.startsWith("image/") ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="size-12 shrink-0 rounded object-cover" />
      ) : (
        <Paperclip className="size-4 shrink-0 text-muted" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{file.name}</p>
        <p className="text-muted" role="status">
          {formatBytes(file.size)}
          {progress !== null ? ` · enviando ${progress}%` : ""}
        </p>
        {url && audio ? <audio controls src={url} className="mt-1 h-9 w-full max-w-72" aria-label="Ouvir antes de enviar" /> : null}
      </div>
      <Button type="button" size="icon" variant="ghost" onClick={onRemove} disabled={disabled && progress === null} aria-label={progress !== null ? "Cancelar envio" : "Remover arquivo"} className="size-8">
        <X />
      </Button>
    </div>
  );
}

/**
 * Campo de resposta da conversa: «Responder ao cliente» ou «Nota interna (privada)». No WhatsApp, fora da janela de
 * 24 h e com o canal conectado, a Meta recusa texto livre: o envio vira «pelo WhatsApp do aparelho» (registro manual).
 * Para quem não mostra o telefone não há esse caminho: no lugar do campo, o motivo e o modelo aprovado.
 */
export function ConversationComposer({ detail, replyTo, onClearReply, className }: { detail: ConversationDetail; replyTo?: ReplyTarget | null; onClearReply?: () => void; className?: string }) {
  const router = useRouter();
  const { conversation, capabilities, window: win, channelConnected } = detail;
  const [mode, setMode] = React.useState<Mode>(capabilities.reply ? "cliente" : "nota");
  const [text, setText] = React.useState("");
  const [manual, setManual] = React.useState<ManualNotice | null>(null);
  const [quickReplyId, setQuickReplyId] = React.useState<string | undefined>();
  const [templatesOpen, setTemplatesOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const [attachment, setAttachment] = React.useState<File | null>(null);
  const [progress, setProgress] = React.useState<number | null>(null);
  const [recording, setRecording] = React.useState(false);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const upload = React.useRef<AbortController | null>(null);
  // Trocou de conversa ou saiu da tela: o envio do arquivo para (a mensagem só sai depois dele).
  React.useEffect(() => () => upload.current?.abort(), []);
  const note = mode === "nota";
  const blocked = note ? undefined : detail.unreachable;
  // «/atalho»: sugestões enquanto o texto é só a barra e o começo do atalho.
  const slash = !note && /^\/[\w-]*$/.test(text) ? text.slice(1).toLowerCase() : null;
  const suggestions = slash === null ? [] : detail.quickReplies.filter((r) => r.shortcut.startsWith(slash)).slice(0, 6);
  /** Variáveis que ficaram sem valor ({cliente} de um contato não identificado): bloqueiam o envio. */
  const unresolved = note ? [] : Array.from(text.matchAll(/\{(\w+)\}/g), (m) => m[1]).filter((k) => k in MESSAGE_VARIABLES);
  const pickReply = (id: string) => {
    const reply = detail.quickReplies.find((r) => r.id === id);
    if (!reply) return;
    const filled = fillPlaceholders(reply.body, detail.values);
    setText(filled.text);
    setQuickReplyId(reply.id);
    if (filled.missing.length) toast.warning(`Complete antes de enviar: ${filled.missing.map((m) => MESSAGE_VARIABLES[m as MessageVariableKey]?.label ?? m).join(", ")}`);
  };
  const sendTemplate = (templateId: string) =>
    startTransition(async () => {
      const r = await sendConversationTemplateAction({ conversationId: conversation.id, templateId });
      if (!r.ok) return void toast.error(r.error);
      setTemplatesOpen(false);
      if (r.data.delivery === "manual") toast.success("Modelo registrado. WhatsApp não conectado: envie pelo aparelho.");
      else toast.success("Modelo enviado");
      router.refresh();
    });
  const channelLabel = CHANNEL_LABELS[conversation.channel];
  /** Só dá para mandar pelo aparelho (WhatsApp conectado, janela fechada). */
  const onlyManual = conversation.channel === "whatsapp" && channelConnected && !win.open;
  /** Arquivo e citação só saem pela API: WhatsApp conectado e janela aberta. */
  const rich = !note && detail.canAttach;
  /** O WhatsApp ligado parou: o clipe e o microfone continuam no lugar, inativos. O motivo está no alto da conversa. */
  const stopped = !note && !blocked && win.open && Boolean(detail.whatsapp?.stop);
  const templateStop = detail.whatsapp?.templateStop;
  const file = rich ? attachment : null;
  const quote = rich ? replyTo : null;
  const audio = file ? attachmentKind(attachmentMimeType(file.name) ?? "") === "audio" : false;
  const fileProblem = file && audio && text.trim() ? "O WhatsApp não aceita texto junto com áudio: envie um de cada vez" : file && text.trim().length > WHATSAPP_CAPTION_MAX ? `A legenda pode ter até ${WHATSAPP_CAPTION_MAX} caracteres` : null;
  const canSend = (text.trim().length > 0 || Boolean(file)) && !pending && !recording && unresolved.length === 0 && !fileProblem && !blocked;

  const attach = (picked: File | null | undefined) => {
    if (!picked) return;
    const next = normalizePickedFile(picked, attachmentMimeType, (type) => PASTED_EXT[type] ?? null);
    const problem = attachmentProblem(next);
    if (problem) return void toast.error(problem);
    setAttachment(next);
  };

  /** Sobe o arquivo em partes para o INTEROS e devolve o id (null = não subiu; o aviso já saiu). */
  const uploadFile = async (f: File): Promise<string | null> => {
    const controller = new AbortController();
    upload.current = controller;
    setProgress(0);
    try {
      const start = { name: f.name, size: f.size, sha256: await sha256OfBlob(f) };
      const stored = await uploadInParts<{ id: string }>(`/api/conversas/${encodeURIComponent(conversation.id)}/anexos`, f, start, { signal: controller.signal, onProgress: (p) => setProgress(Math.round((p.done / p.total) * 100)) });
      return stored.id;
    } catch (error) {
      if (!controller.signal.aborted) toast.error(error instanceof TransferError ? error.message : "Não foi possível enviar o arquivo");
      return null;
    } finally {
      upload.current = null;
      setProgress(null);
    }
  };

  const submit = (forceManual = false) =>
    startTransition(async () => {
      const body = text.trim();
      if (!body && !file) return;
      if (note) {
        const r = await addConversationNoteAction({
          conversationId: conversation.id,
          body,
        });
        if (!r.ok) return void toast.error(r.error);
        toast.success("Nota interna salva (o cliente não vê)");
        setText("");
        return router.refresh();
      }
      const attachmentId = file ? await uploadFile(file) : undefined;
      if (attachmentId === null) return;
      const r = await sendConversationMessageAction({
        conversationId: conversation.id,
        body,
        attachmentId,
        replyToId: quote?.id,
        manual: forceManual || onlyManual,
        quickReplyId,
      });
      if (!r.ok) return void toast.error(r.error);
      if (r.data.delivery === "manual") {
        setManual({
          href: r.data.manualUrl ?? manualHref(conversation.channel, conversation.address, body),
          text: body,
        });
        toast.success("Registrado na conversa. Envie pelo aparelho.");
      } else {
        setManual(null);
        toast.success("Mensagem enviada");
      }
      setText("");
      setAttachment(null);
      onClearReply?.();
      setQuickReplyId(undefined);
      router.refresh();
    });

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Texto copiado");
    } catch {
      toast.error("Não foi possível copiar");
    }
  };

  if (conversation.status === "encerrada") {
    return (
      <p className={cn("rounded-lg border border-dashed border-border px-4 py-3 text-center text-sm text-muted", className)}>
        Atendimento encerrado. Se o cliente escrever de novo, uma nova conversa é aberta.
      </p>
    );
  }

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {manual ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-info/35 bg-info-soft px-3 py-2 text-xs text-foreground" role="status">
          <Info className="size-4 shrink-0 text-info-fg" aria-hidden />
          <span className="min-w-0 flex-1 basis-40">Registrado na conversa. Envie pelo {conversation.channel === "whatsapp" ? "WhatsApp do aparelho" : "seu e-mail"}:</span>
          {manual.href ? (
            <Button asChild size="sm" variant={conversation.channel === "whatsapp" ? "success" : "secondary"} className="min-h-[36px] md:min-h-8">
              <a href={manual.href} target="_blank" rel="noreferrer">
                <ChannelGlyph channel={conversation.channel} />
                {conversation.channel === "whatsapp" ? "Abrir no WhatsApp" : "Abrir e-mail"} <ExternalLink />
              </a>
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => copy(manual.text)} className="min-h-[36px] md:min-h-8">
            <Copy /> Copiar
          </Button>
          <Button size="icon" variant="ghost" onClick={() => setManual(null)} aria-label="Fechar aviso" className="size-8">
            <X />
          </Button>
        </div>
      ) : null}

      <div role="tablist" aria-label="Tipo de mensagem" className="flex gap-1">
        {capabilities.reply ? (
          <button
            type="button"
            role="tab"
            aria-selected={!note}
            onClick={() => setMode("cliente")}
            className={cn(
              "inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors",
              !note ? "bg-brand-soft text-brand-fg" : "text-muted hover:bg-surface-hover hover:text-foreground",
            )}
          >
            <Send className="size-3.5" aria-hidden /> Responder ao cliente
          </button>
        ) : null}
        {capabilities.note ? (
          <button
            type="button"
            role="tab"
            aria-selected={note}
            onClick={() => setMode("nota")}
            className={cn(
              "inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors",
              note ? "bg-warning-soft text-warning-fg" : "text-muted hover:bg-surface-hover hover:text-foreground",
            )}
          >
            <Lock className="size-3.5" aria-hidden /> Nota interna (privada)
          </button>
        ) : null}
      </div>

      <form
        className={cn(
          "flex flex-col gap-2 rounded-xl border bg-surface-muted p-2.5 transition-colors",
          note ? "border-warning/50 bg-warning-soft/40" : "border-border-strong focus-within:border-brand/50",
        )}
        onSubmit={(e) => {
          e.preventDefault();
          if (canSend) submit();
        }}
      >
        {suggestions.length > 0 ? (
          <ul role="listbox" aria-label="Respostas rápidas" className="flex flex-col gap-0.5 rounded-lg border border-border-strong bg-card-elevated p-1 text-sm">
            {suggestions.map((r) => (
              <li key={r.id}>
                <button type="button" role="option" aria-selected={false} onClick={() => pickReply(r.id)} className="w-full rounded-md px-2 py-1.5 text-left hover:bg-surface-hover">
                  <span className="font-mono text-xs text-brand-fg">/{r.shortcut}</span>{" "}
                  <span className="text-muted">— {fillPlaceholders(r.body, detail.values).text.slice(0, 90)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {quote ? (
          <div className="flex items-start gap-2 rounded-lg border-l-2 border-brand bg-surface px-2.5 py-1.5 text-xs">
            <Reply className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden />
            <p className="min-w-0 flex-1">
              <span className="block font-medium">Respondendo a {quote.authorName}</span>
              <span className="line-clamp-2 break-words text-muted">{quote.text}</span>
            </p>
            <Button type="button" size="icon" variant="ghost" onClick={onClearReply} disabled={pending} aria-label="Não citar a mensagem" className="size-8">
              <X />
            </Button>
          </div>
        ) : null}
        {file ? <AttachmentPreview file={file} audio={audio} progress={progress} disabled={pending} onRemove={() => (progress !== null ? upload.current?.abort() : setAttachment(null))} /> : null}
        {blocked ? (
          <p className="px-1.5 py-1 text-sm text-muted">
            {blocked}
            {channelConnected && !templateStop && detail.templates.length === 0 ? " Ainda não há modelo aprovado: cadastre em Canais e filas › Modelos." : null}
          </p>
        ) : (
          <Textarea
            onPaste={(e) => {
              const pasted = rich && !pending && !recording ? e.clipboardData.files[0] : undefined;
              if (!pasted) return;
              e.preventDefault();
              attach(pasted);
            }}
            aria-label={note ? "Texto da nota interna" : "Mensagem ao cliente"}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (!e.target.value) setQuickReplyId(undefined);
            }}
            placeholder={
              note ? "Só a equipe vê: diagnóstico, combinados, próximos passos…" : onlyManual ? "Fora da janela de 24 h: escreva e envie pelo WhatsApp do aparelho…" : file ? (audio ? "Áudio vai sem texto" : "Legenda (opcional)…") : `Mensagem por ${channelLabel}…`
            }
            className="min-h-[52px] resize-none border-0 bg-transparent px-1.5 py-1.5 shadow-none focus-visible:ring-0"
            rows={2}
            onKeyDown={(e) => {
              if (e.key === "Enter" && suggestions.length > 0 && !e.shiftKey) {
                e.preventDefault();
                return pickReply(suggestions[0].id);
              }
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canSend) submit();
            }}
          />
        )}
        <div className="flex flex-col gap-2 px-1">
          {blocked ? null : (
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-4 text-muted">
              {note ? (
                <>
                  <Lock className="size-3 shrink-0" aria-hidden /> Nota interna: nunca é enviada ao cliente.
                </>
              ) : onlyManual ? (
                <>
                  <StatusDot tone="warning" size="sm" /> Janela de 24 h fechada: {templateStop ? "o envio fica" : "a Meta só aceita modelo aprovado. O envio fica"} como registro manual.
                </>
              ) : channelConnected ? (
                <>
                  <StatusDot tone="success" size="sm" /> {channelLabel} conectado: a mensagem vai para o cliente.
                  {conversation.channel === "whatsapp" && win.closesAt ? (
                    <span suppressHydrationWarning>
                      {" "}
                      · janela aberta até{" "}
                      {new Date(win.closesAt).toLocaleTimeString("pt-BR", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  ) : null}
                </>
              ) : (
                <>
                  <StatusDot tone={detail.whatsapp?.stop ? "warning" : "muted"} size="sm" /> {channelLabel} {detail.whatsapp?.stop ? "parado" : "não conectado"}: registro manual (você envia pelo aparelho).
                </>
              )}
              {!note && detail.templates.length > 0 && templateStop && !detail.whatsapp?.stop ? <span className="font-medium text-warning-fg"> · Modelo parado: {templateStop}</span> : null}
              {!note && detail.windowNote ? <span className="font-medium text-warning-fg"> · {detail.windowNote}</span> : null}
              {!note && !conversation.firstResponseAt ? <span className="font-medium text-warning-fg"> · primeira resposta (conta no SLA)</span> : null}
              {!note && detail.quickReplies.length > 0 && !text ? <span> · digite «/» para as respostas rápidas</span> : null}
              {fileProblem ? <span className="font-medium text-danger-fg"> · {fileProblem}</span> : null}
              {unresolved.length ? <span className="font-medium text-danger-fg"> · complete: {unresolved.map((k) => `{${k}}`).join(", ")}</span> : null}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {rich || stopped ? (
              <div className="mr-auto flex items-center gap-1">
                <input
                  ref={fileInput}
                  type="file"
                  accept={WHATSAPP_ATTACHMENT_ACCEPT}
                  className="hidden"
                  aria-hidden
                  tabIndex={-1}
                  onChange={(e) => {
                    attach(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <Button type="button" size="icon" variant="ghost" onClick={() => fileInput.current?.click()} disabled={!rich || pending || recording} aria-label="Anexar arquivo" title="Anexar foto, áudio, vídeo ou documento" className="size-10 md:size-8">
                  <Paperclip />
                </Button>
                <AudioRecorder disabled={!rich || pending || Boolean(file)} onReady={attach} onError={(m) => toast.error(m)} onBusy={setRecording} />
              </div>
            ) : null}
            {!note && conversation.channel === "whatsapp" && detail.templates.length > 0 && (channelConnected || templateStop || !blocked) ? (
              <Popover open={templatesOpen} onOpenChange={setTemplatesOpen}>
                <PopoverTrigger asChild>
                  <Button type="button" size="sm" variant={onlyManual ? "primary" : "outline"} disabled={Boolean(templateStop)} className="min-h-[40px] md:min-h-8">
                    <FileText /> Enviar modelo
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-96 max-w-[calc(100vw-2rem)]">
                  <p className="mb-2 text-sm font-medium">Modelos aprovados pela Meta</p>
                  <p className="mb-3 text-xs text-muted">Aceitos mesmo quando o cliente não escreveu nas últimas 24 h. O texto sai como abaixo.</p>
                  <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
                    {detail.templates.map((t) => (
                      <li key={t.id} className="rounded-lg border border-border p-2.5">
                        <p className="font-mono text-xs text-secondary-fg">{t.name}</p>
                        <p className="mt-1 whitespace-pre-line text-[13px]">{t.preview}</p>
                        {t.missing.length ? (
                          <p className="mt-1 text-xs text-danger-fg">Falta: {t.missing.map((m) => MESSAGE_VARIABLES[m as MessageVariableKey]?.label ?? m).join(", ")}</p>
                        ) : null}
                        <div className="mt-2 flex justify-end">
                          <Button type="button" size="sm" loading={pending} disabled={t.missing.length > 0} onClick={() => sendTemplate(t.id)}>
                            <Send /> Enviar este
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </PopoverContent>
              </Popover>
            ) : null}
            {blocked ? null : (
              <>
                <span className="hidden text-[11px] text-muted 2xl:inline">Ctrl + Enter</span>
                <Button type="submit" size="sm" variant={note ? "secondary" : "primary"} loading={pending} disabled={!canSend} className="min-h-[40px] md:min-h-8">
                  {note ? <StickyNote /> : onlyManual || !channelConnected ? <MessageCircle /> : <Send />}
                  {note ? "Salvar nota" : onlyManual || !channelConnected ? "Registrar e enviar pelo aparelho" : "Enviar"}
                </Button>
              </>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
