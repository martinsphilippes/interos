"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, ExternalLink, Info, Mail, MessageCircle, Mic, Paperclip, Phone, Send, StickyNote, X } from "lucide-react";
import type { TicketDetail } from "@/server/support/queries";
import { addAttachmentAction, addNoteAction, registerCallAction, replyTicketAction } from "@/server/support/actions";
import type { ReplyChannel } from "@/server/support/schemas";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { StatusDot } from "@/components/ui/status-dot";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { contactTarget, mailtoHref, whatsappTextHref } from "./workspace-model";
import type { SupportCapabilities } from "./access-model";

/** Estado real das integrações (vem do servidor; nunca presuma conectado). */
export interface ChannelStatus {
  whatsapp: boolean;
  voip: boolean;
  email: boolean;
  /** Janela de 24 h do WhatsApp com o contato, quando conhecida. Fechada = registro manual, pelo aparelho. */
  whatsappWindow?: "aberta" | "fechada";
  /** Por que o texto não chega ao contato pelo WhatsApp (quem não mostra o telefone). */
  whatsappUnreachable?: string;
  /** Por que o WhatsApp ligado parou de enviar. */
  whatsappStop?: string;
  /** Há telefone e e-mail para onde mandar (ausente = não se sabe). */
  hasPhone?: boolean;
  hasEmail?: boolean;
}

type ComposerChannel = ReplyChannel | "ligacao";

const CHANNEL_OPTIONS: { value: ComposerChannel; label: string }[] = [
  { value: "whatsapp", label: "WhatsApp" },
  { value: "email", label: "E-mail" },
  { value: "portal", label: "Portal (interno)" },
  { value: "ligacao", label: "Ligação" },
];

/** O nome do canal já diz por onde a resposta vai. */
function whatsappLabel(c: ChannelStatus): string {
  if (c.whatsappStop) return "WhatsApp (parado)";
  if (!c.whatsapp || !c.whatsappWindow) return "WhatsApp";
  if (c.whatsappUnreachable) return "WhatsApp (só modelo, pela Central)";
  return c.whatsappWindow === "aberta" ? "WhatsApp (janela aberta)" : "WhatsApp (pelo aparelho)";
}

type ComposerCapabilities = Pick<SupportCapabilities, "reply" | "register" | "attach">;
const FULL: ComposerCapabilities = { reply: true, register: true, attach: true };

interface ManualSend {
  channel: "whatsapp" | "email";
  href: string | null;
  text: string;
}

/**
 * Composer do chamado: resposta ao cliente (WhatsApp, e-mail, portal), ligação, nota interna (switch) e anexo por
 * URL. Sem integração conectada a resposta vira REGISTRO MANUAL e o atendente recebe o atalho wa.me/mailto
 * com o texto para enviar pelo app.
 *
 * `can` (servidor): responder ao cliente (enviar), ligação/nota interna (registrar) e anexo (anexar); cada controle
 * aparece só com a sua capacidade. Ausente = tudo liberado (chamadores antigos).
 *
 * `collapsible`: no celular (abaixo de 768px) a caixa fixa no rodapé fica compacta — só o campo de texto, ~1 linha —
 * até receber foco; ao tocar mostra anexo, canal, nota interna, enviar e o aviso do canal, e volta a ficar compacta,
 * sem texto digitado, quando o foco vai para fora dela ou a pessoa toca fora dela. Assim ela não cobre a conversa
 * enquanto a pessoa lê.
 */
export function TicketComposer({
  detail,
  channels,
  className,
  onSent,
  can = FULL,
  collapsible = false,
}: {
  detail: TicketDetail;
  channels: ChannelStatus;
  className?: string;
  onSent?: () => void;
  can?: ComposerCapabilities;
  collapsible?: boolean;
}) {
  const router = useRouter();
  const { ticket } = detail;
  const target = contactTarget(detail);
  const channelOptions = CHANNEL_OPTIONS.filter((o) => (o.value === "ligacao" ? can.register : can.reply)).map((o) =>
    o.value === "whatsapp" ? { ...o, label: whatsappLabel(channels) } : o,
  );
  const preferred: ComposerChannel = ticket.channel === "email" ? "email" : ticket.channel === "portal" || ticket.channel === "interno" ? "portal" : ticket.channel === "telefone" ? "ligacao" : "whatsapp";
  const defaultChannel: ComposerChannel = channelOptions.some((o) => o.value === preferred) ? preferred : (channelOptions[0]?.value ?? preferred);
  const [channel, setChannel] = React.useState<ComposerChannel>(defaultChannel);
  // Só registrar (sem responder ao cliente): começa como nota interna.
  const [internal, setInternal] = React.useState(!can.reply && can.register);
  const [text, setText] = React.useState("");
  const [minutes, setMinutes] = React.useState("5");
  const [direction, setDirection] = React.useState<"saida" | "entrada">("saida");
  const [manual, setManual] = React.useState<ManualSend | null>(null);
  const [pending, startTransition] = React.useTransition();
  const [focused, setFocused] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement>(null);
  // Toque/clique em andamento (do pointerdown ao click) que começou dentro da caixa.
  const pointerInside = React.useRef(false);
  const id = React.useId();
  // Compacta (só no celular) enquanto ninguém está usando: sem foco nem toque na caixa, sem texto e sem envio em andamento.
  const compact = collapsible && !focused && text.trim() === "" && !pending;
  const hideWhenCompact = compact ? "max-md:hidden" : undefined;

  // Recolher (`collapsible`). Um toque em algo que não recebe foco gera blur sem destino (relatedTarget nulo): no iPhone
  // nenhum botão recebe foco no toque (switch, anexar, botões do popover) e, em qualquer navegador, o texto do <label>
  // do switch. Se o toque começou dentro da caixa ela continua aberta — recolher já no mousedown sumiria com o controle
  // antes do clique. Um toque fora com o foco já fora da caixa (ex.: depois de tocar num botão dela no iPhone) não gera
  // blur: recolhe aqui. Com o foco ainda dentro (ex.: rolando a conversa com o teclado aberto), decide o blur.
  React.useEffect(() => {
    if (!collapsible) return;
    const onPointerDown = (e: PointerEvent) => {
      pointerInside.current = insideComposer(rootRef.current, e.target);
      if (!pointerInside.current && !insideComposer(rootRef.current, document.activeElement)) setFocused(false);
    };
    const onPointerEnd = () => {
      pointerInside.current = false;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointercancel", onPointerEnd, true);
    document.addEventListener("click", onPointerEnd, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointercancel", onPointerEnd, true);
      document.removeEventListener("click", onPointerEnd, true);
    };
  }, [collapsible]);

  const connected = channel === "portal" || (channel === "ligacao" ? channels.voip : channel === "whatsapp" ? channels.whatsapp : channels.email);
  const unreachable = channel === "whatsapp" ? channels.whatsappUnreachable : undefined;
  const stop = channel === "whatsapp" ? channels.whatsappStop : undefined;
  // Sem o canal, sem telefone ou e-mail no cadastro, ou fora das 24 h do WhatsApp, o texto não sai daqui: fica registrado.
  const noAddress = (channel === "whatsapp" && channels.hasPhone === false) || (channel === "email" && channels.hasEmail === false);
  const windowClosed = channel === "whatsapp" && connected && channels.whatsappWindow === "fechada";
  const recordOnly = !unreachable && (channel === "ligacao" || !connected || windowClosed || noAddress);
  const canSend = text.trim().length > 0 && (internal || (!unreachable && (channel !== "ligacao" || Number(minutes) >= 1)));

  /** O que acontece com o que for escrito (linha abaixo da caixa). */
  const describeSend = () => {
    if (unreachable) return unreachable;
    if (noAddress) return `Sem ${channel === "whatsapp" ? "telefone" : "e-mail"} no cadastro: a resposta fica só registrada no chamado.`;
    if (stop) return `${stop} A resposta fica registrada e você envia pelo aparelho.`;
    if (channel === "portal") return "Resposta publicada no chamado (portal).";
    if (windowClosed) return "Sem mensagem do cliente nas últimas 24 h: registro manual (você envia pelo aparelho).";
    if (connected) return "Integração conectada: a mensagem é enviada ao cliente.";
    if (channel === "ligacao") return "VoIP não conectado: registre a ligação feita pelo discador (sem gravação).";
    return `${channel === "whatsapp" ? "WhatsApp" : "E-mail"} não conectado: registro manual (você envia pelo app).`;
  };

  const finish = (message: string) => {
    toast.success(message);
    setText("");
    router.refresh();
    setTimeout(() => onSent?.(), 250);
  };

  const submit = () =>
    startTransition(async () => {
      const body = text.trim();
      setManual(null);
      if (internal) {
        const result = await addNoteAction({ ticketId: ticket.id, body });
        if (!result.ok) return void toast.error(result.error);
        return finish("Nota interna registrada");
      }
      if (channel === "ligacao") {
        const result = await registerCallAction({ ticketId: ticket.id, direction, durationMinutes: Number(minutes), summary: body });
        if (!result.ok) return void toast.error(result.error);
        return finish(channels.voip ? "Ligação registrada" : "Ligação registrada manualmente (sem gravação)");
      }
      const result = await replyTicketAction({ ticketId: ticket.id, channel, body });
      if (!result.ok) return void toast.error(result.error);
      if (result.data.manual && (channel === "whatsapp" || channel === "email")) {
        const href = channel === "whatsapp" ? whatsappTextHref(result.data.to ?? target.whatsapp, body) : mailtoHref(result.data.to ?? target.email, `Chamado ${ticket.number} — ${ticket.subject}`, body);
        setManual({ channel, href, text: body });
        return finish("Resposta registrada no chamado (registro manual)");
      }
      setManual(null);
      finish(channel === "portal" ? "Resposta publicada no portal" : "Resposta enviada");
    });

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Texto copiado");
    } catch {
      toast.error("Não foi possível copiar");
    }
  };

  if (ticket.status === "fechado") {
    return (
      <p className={cn("rounded-lg border border-dashed border-border px-4 py-3 text-center text-sm text-muted", className)}>
        Chamado fechado. Para continuar o atendimento, reabra o chamado (a reabertura conta como reincidência).
      </p>
    );
  }

  return (
    <div
      ref={rootRef}
      className={cn("flex flex-col gap-2", className)}
      onBlur={
        collapsible
          ? (e) => {
              // Foco indo para outro ponto da caixa (inclusive o popover do anexo), ou blur sem destino causado por um
              // toque dentro dela: continua aberta.
              if (e.relatedTarget ? insideComposer(rootRef.current, e.relatedTarget) : pointerInside.current) return;
              setFocused(false);
            }
          : undefined
      }
    >
      {manual ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-info/35 bg-info-soft px-3 py-2 text-xs text-foreground" role="status">
          <Info className="size-4 shrink-0 text-info-fg" aria-hidden />
          <span className="min-w-0 flex-1 basis-40">
            Registrado no chamado, mas ainda não enviado. Envie pelo app:
          </span>
          {manual.href ? (
            <Button asChild size="sm" variant={manual.channel === "whatsapp" ? "success" : "secondary"} className="min-h-[36px] md:min-h-8">
              <a href={manual.href} target={manual.channel === "whatsapp" ? "_blank" : undefined} rel="noreferrer">
                {manual.channel === "whatsapp" ? <MessageCircle /> : <Mail />}
                {manual.channel === "whatsapp" ? "Abrir no WhatsApp" : "Abrir e-mail"} <ExternalLink />
              </a>
            </Button>
          ) : (
            <span className="text-muted">Cliente sem {manual.channel === "whatsapp" ? "telefone" : "e-mail"} cadastrado.</span>
          )}
          <Button size="sm" variant="ghost" onClick={() => copy(manual.text)} className="min-h-[36px] md:min-h-8">
            <Copy /> Copiar
          </Button>
          <Button size="icon" variant="ghost" onClick={() => setManual(null)} aria-label="Fechar aviso" className="size-8">
            <X />
          </Button>
        </div>
      ) : null}

      <form
        className={cn("flex flex-col gap-2 rounded-xl border bg-surface-muted p-2.5 transition-colors", internal ? "border-warning/50 bg-warning-soft/40" : "border-border-strong focus-within:border-brand/50", compact && "max-md:p-1.5")}
        onSubmit={(e) => {
          e.preventDefault();
          if (canSend) submit();
        }}
        // Abre só com foco no formulário (não no aviso acima dele): abrir muda a altura e moveria o aviso sob o dedo.
        onFocus={collapsible ? () => setFocused(true) : undefined}
      >
        <div className="flex items-start gap-2">
          <Textarea
            aria-label={internal ? "Texto da nota interna" : channel === "ligacao" ? "Resumo da ligação" : "Mensagem ao cliente"}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={internal ? "Nota interna — visível só para a equipe (diagnóstico, acessos, próximos passos)…" : channel === "ligacao" ? "Resumo da ligação: o que foi tratado, testes, combinados…" : "Digite sua mensagem…"}
            className="min-h-[44px] flex-1 resize-none border-0 bg-transparent px-1.5 py-1.5 shadow-none focus-visible:ring-0 md:min-h-[52px]"
            rows={compact ? 1 : 2}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canSend) submit();
            }}
          />
          {/* Áudio depende do canal conectado: fica visível, mas desabilitado. */}
          <Button type="button" size="icon" variant="ghost" disabled className="size-11 shrink-0 md:hidden" aria-label="Enviar áudio (indisponível: integração não conectada)" title="Áudio indisponível: integração não conectada">
            <Mic />
          </Button>
        </div>

        {channel === "ligacao" && !internal ? (
          <div className={cn("grid grid-cols-[minmax(0,1fr)_110px] gap-2 px-1", hideWhenCompact)}>
            <FormField label="Tipo" htmlFor={`${id}-dir`}>
              <Select id={`${id}-dir`} size="sm" value={direction} onChange={(e) => setDirection(e.target.value as "saida" | "entrada")} options={[{ value: "saida", label: "Feita para o cliente" }, { value: "entrada", label: "Recebida do cliente" }]} />
            </FormField>
            <FormField label="Duração (min)" htmlFor={`${id}-min`}>
              <Input id={`${id}-min`} type="number" inputMode="numeric" min={1} max={600} value={minutes} onChange={(e) => setMinutes(e.target.value)} className="h-9" />
            </FormField>
          </div>
        ) : null}

        <div className={cn("flex flex-wrap items-center gap-2 px-1", hideWhenCompact)}>
          {can.attach ? <AttachButton ticketId={ticket.id} onDone={() => router.refresh()} /> : null}
          {channelOptions.length > 0 ? (
            <Select
              aria-label="Canal da resposta"
              size="sm"
              value={channel}
              onChange={(e) => setChannel(e.target.value as ComposerChannel)}
              disabled={internal}
              options={channelOptions}
              className="w-[140px]"
            />
          ) : null}
          {can.register ? (
            <Switch size="sm" label={<span className="text-xs font-medium text-muted">Nota interna</span>} checked={internal} onCheckedChange={setInternal} className="min-h-[40px] gap-2 md:min-h-0" />
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden text-[11px] text-muted 2xl:inline">Ctrl + Enter</span>
            <Button type="submit" size="sm" variant={internal ? "secondary" : "primary"} loading={pending} disabled={!canSend} className="min-h-[40px] md:min-h-8">
              {internal ? <StickyNote /> : channel === "ligacao" ? <Phone /> : <Send />}
              {internal ? "Salvar nota" : recordOnly ? "Registrar" : "Enviar"}
            </Button>
          </div>
        </div>
        {!internal ? (
          <p className={cn("flex items-center gap-1.5 px-1 text-[11px] leading-4 text-muted", hideWhenCompact)}>
            <StatusDot tone={stop ? "warning" : connected && !windowClosed && !noAddress ? "success" : "muted"} size="sm" />
            {describeSend()}
            {!ticket.firstResponseAt ? <span className="font-medium text-warning-fg"> · primeira resposta (conta para o SLA)</span> : null}
          </p>
        ) : null}
      </form>
    </div>
  );
}

/**
 * O nó está dentro da caixa de resposta: no composer (formulário e aviso de envio manual) ou no popover do anexo, que é
 * renderizado fora dele (portal).
 */
function insideComposer(root: HTMLElement | null, node: EventTarget | null): boolean {
  return node instanceof Element && (Boolean(root?.contains(node)) || node.closest("[data-radix-popper-content-wrapper]") !== null);
}

/** Anexo por URL (documento já hospedado): vira documento do chamado e aparece na conversa. */
function AttachButton({ ticketId, onDone }: { ticketId: string; onDone: () => void }) {
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [pending, startTransition] = React.useTransition();
  const id = React.useId();
  const submit = () =>
    startTransition(async () => {
      const result = await addAttachmentAction({ ticketId, name, url });
      if (!result.ok) return void toast.error(result.error);
      toast.success("Anexo adicionado ao chamado");
      setName("");
      setUrl("");
      setOpen(false);
      onDone();
    });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="min-h-[40px] md:min-h-8" title="Anexar arquivo (link)">
          <Paperclip />
          <span className="sr-only 2xl:not-sr-only">Anexar arquivo</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <div className="flex flex-col gap-3">
          <p className="text-sm font-medium">Anexar por link</p>
          <p className="text-xs text-muted">Informe o link do arquivo (print, log, vídeo) já salvo em um drive ou no portal.</p>
          <FormField label="Nome" htmlFor={`${id}-name`}>
            <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: erro_tef.jpg" />
          </FormField>
          <FormField label="URL" htmlFor={`${id}-url`}>
            <Input id={`${id}-url`} type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
              Cancelar
            </Button>
            <Button type="button" size="sm" loading={pending} disabled={name.trim().length < 2 || !url.trim()} onClick={submit}>
              Anexar
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
