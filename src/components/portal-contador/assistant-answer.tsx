"use client";

/** Uma pergunta e a resposta dela: o texto com as fontes, copiar, avaliar e o que fazer quando não houve resposta. */
import * as React from "react";
import { Copy, Paperclip, ThumbsDown, ThumbsUp } from "lucide-react";
import { ASSISTANT_MAX_FEEDBACK, officialUrl, sourceHost, type TurnView } from "@/domain/partners/office-assistant";
import { formatDate, formatDateTime } from "@/lib/format";
import { markdownText } from "@/lib/markdown";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/form-error";
import { Label } from "@/components/ui/label";
import { Markdown } from "@/components/ui/markdown";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { copyText } from "./copy-text";
import { useRun, type PortalAction } from "./use-run";

/** A guardada no servidor ou, com `search`, a que está sendo respondida agora. */
export interface ShownTurn extends TurnView {
  /** O que está sendo pesquisado. */
  search?: string;
}

export interface ExchangeProps {
  officeId: string;
  turn: ShownTurn;
  /** Só quem perguntou avalia. */
  rate?: PortalAction;
  /** Devolve ao campo a pergunta que ficou sem resposta. */
  again?: () => void;
  className?: string;
  ref?: React.Ref<HTMLElement>;
}

export const Exchange = React.memo(function Exchange({ officeId, turn, rate, again, className, ref }: ExchangeProps) {
  return (
    <article ref={ref} className={cn("flex scroll-mt-20 flex-col gap-4", className)}>
      <div className="ml-auto max-w-[90%] rounded-2xl rounded-br-md bg-surface-hover px-4 py-2.5 text-[15px] text-foreground md:max-w-[75%]">
        {turn.file ? (
          <p className="mb-1 flex items-center gap-1.5 text-sm text-muted">
            <Paperclip className="size-3.5 shrink-0" aria-hidden /> <span className="truncate">{turn.file.name}</span>
          </p>
        ) : null}
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{turn.question}</p>
      </div>
      {turn.status === "falhou" ? (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-border bg-surface p-4 text-sm text-foreground">
          <p>{turn.failure}</p>
          {again ? (
            <Button variant="outline" size="sm" onClick={again}>
              Refazer a pergunta
            </Button>
          ) : null}
        </div>
      ) : (
        <Answer officeId={officeId} turn={turn} rate={rate} />
      )}
    </article>
  );
});

function Answer({ officeId, turn, rate }: Pick<ExchangeProps, "officeId" | "turn" | "rate">) {
  const { answer = "", sources } = turn;
  const noteOf = (n: number) => (sources[n - 1] ? { href: sources[n - 1].url, title: sources[n - 1].title } : null);
  return (
    <div className="flex flex-col gap-4">
      {answer ? <Markdown source={answer} escapes linkOf={officialUrl} noteOf={noteOf} /> : null}
      {turn.status === "respondendo" ? (
        <div className="flex flex-col gap-1">
          <Spinner size="sm" label={turn.search ? `Pesquisando: ${turn.search}` : answer ? "Escrevendo…" : "Pensando…"} />
          {answer ? null : <p className="text-xs text-muted">Pode sair da tela: a resposta fica guardada na conversa.</p>}
        </div>
      ) : (
        <>
          {turn.cut ? <p className="text-sm text-warning-fg">A resposta chegou ao tamanho máximo e parou aqui. Peça a continuação.</p> : null}
          <Sources sources={sources} />
          {turn.old ? <p className="text-sm text-warning-fg">Resposta de {formatDate(turn.at)}. Regra e prazo mudam: pergunte de novo antes de usar.</p> : null}
          <Toolbar officeId={officeId} turn={turn} rate={rate} />
        </>
      )}
    </div>
  );
}

function Sources({ sources }: Pick<TurnView, "sources">) {
  if (!sources.length) return <p className="text-sm text-muted">Sem fonte oficial nesta resposta: confira antes de usar.</p>;
  return (
    <div>
      <h3 className="text-xs font-semibold text-muted">Fontes</h3>
      <ol className="mt-1 flex flex-col">
        {sources.map((s, i) => (
          <li key={s.url} className="flex gap-2 text-sm">
            <span className="min-w-4 py-1.5 text-right tabular-nums text-muted">{i + 1}</span>
            <a href={s.url} target="_blank" rel="noreferrer" className="min-w-0 py-1.5 text-brand-fg [overflow-wrap:anywhere] hover:underline">
              {s.title}
              {s.title === sourceHost(s.url) ? null : <span className="text-muted"> · {sourceHost(s.url)}</span>}
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** A resposta como se cola num e-mail ou no WhatsApp, com os endereços das fontes. */
const plainAnswer = ({ answer = "", sources }: TurnView): string =>
  [
    markdownText(answer, { escapes: true, linkOf: (url, label) => (officialUrl(url) && label !== url ? `${label} (${url})` : label) }),
    sources.length ? `Fontes:\n${sources.map((s, i) => `${i + 1}. ${s.title}: ${s.url}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

function Toolbar({ officeId, turn, rate }: Pick<ExchangeProps, "officeId" | "turn" | "rate">) {
  // O que a pessoa acabou de tocar vale antes de o servidor devolver a página.
  const [choice, setChoice] = React.useState<boolean>();
  const helpful = choice ?? turn.helpful;
  const { pending, run } = useRun(
    rate,
    () => undefined,
    (message) => {
      setChoice(undefined);
      toast.error(message);
    },
  );
  const vote = (value: boolean) => {
    setChoice(value);
    run({ officeId, turnId: turn.id, helpful: value }, null);
  };
  const button = "size-11 text-muted aria-pressed:bg-brand-soft aria-pressed:text-brand-fg md:size-8";
  return (
    <>
      <div className="flex flex-wrap items-center gap-1">
        <Button variant="ghost" size="icon" className={button} aria-label="Copiar a resposta" title="Copiar a resposta" onClick={() => void copyText(plainAnswer(turn), "Resposta copiada, com as fontes")}>
          <Copy />
        </Button>
        {rate ? (
          <>
            <Button variant="ghost" size="icon" className={button} aria-label="A resposta ajudou" title="A resposta ajudou" aria-pressed={helpful === true} disabled={pending} onClick={() => vote(true)}>
              <ThumbsUp />
            </Button>
            <Button variant="ghost" size="icon" className={button} aria-label="A resposta não ajudou" title="A resposta não ajudou" aria-pressed={helpful === false} disabled={pending} onClick={() => vote(false)}>
              <ThumbsDown />
            </Button>
          </>
        ) : null}
        <span className="ml-1 text-xs text-muted">{formatDateTime(turn.at)}</span>
      </div>
      {rate && helpful === false ? turn.told ? <p className="text-sm text-muted">O que faltou já foi enviado à Intercert.</p> : <Missing officeId={officeId} turnId={turn.id} rate={rate} justOpened={choice === false} /> : null}
    </>
  );
}

function Missing({ officeId, turnId, rate, justOpened }: { officeId: string; turnId: string; rate: PortalAction; justOpened: boolean }) {
  const [text, setText] = React.useState("");
  const { error, pending, run } = useRun(rate, () => undefined);
  const id = React.useId();
  const form = React.useRef<HTMLFormElement>(null);
  // Abre embaixo da resposta, onde o campo da pergunta cobriria.
  React.useEffect(() => {
    if (justOpened) form.current?.scrollIntoView({ block: "center" });
  }, [justOpened]);
  return (
    <form
      ref={form}
      className="flex max-w-xl flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        run({ officeId, turnId, helpful: false, feedback: text }, "Enviado à Intercert");
      }}
    >
      <Label htmlFor={id}>O que faltou? (opcional)</Label>
      <Textarea id={id} rows={2} className="min-h-0" value={text} maxLength={ASSISTANT_MAX_FEEDBACK} onChange={(e) => setText(e.target.value)} />
      <p className="text-xs text-muted">Ao enviar, a Intercert lê esta pergunta, a resposta e o que você escrever aqui.</p>
      <FormError message={error} />
      <Button type="submit" variant="outline" size="sm" className="self-start" loading={pending} disabled={!text.trim()}>
        Enviar à Intercert
      </Button>
    </form>
  );
}
