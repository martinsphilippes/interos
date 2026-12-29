"use client";

/**
 * Assistente de IA (seção 8.7): a conversa aberta, com as outras ao lado. A conversa, a busca e a página da lista ficam na
 * URL. A pergunta em andamento fica aqui e continua chegando mesmo que a pessoa vá ler outra conversa.
 */
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, MessageSquareOff, MessagesSquare, Plus } from "lucide-react";
import { ASSISTANT_EXAMPLES, ASSISTANT_MAX_CHAT_QUESTIONS, chatTitle, isChatFull, questionWeight, quotaProblem } from "@/domain/partners/office-assistant";
import type { AssistantHome } from "@/server/accountant-portal/assistant";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button-variants";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "@/components/ui/toast";
import { Exchange, type ShownTurn } from "./assistant-answer";
import { Composer, type Draft } from "./assistant-composer";
import { ChatList, QuotaCard } from "./assistant-list";
import { ChatMenu } from "./assistant-menu";
import { useAssistant, type LiveQuestion } from "./use-assistant";
import type { PortalAction } from "./use-run";

const PATH = "/portal-contador/assistente";
/** Resposta que segue no servidor, sem a tela ouvindo: de quanto em quanto tempo conferir. */
const CHECK_MS = 4000;

export interface AssistantProps {
  officeId: string;
  home: AssistantHome;
  pageSize: number;
  q: string;
  /** Ausentes = só lê o que foi compartilhado. */
  actions?: { change: PortalAction; remove: PortalAction; rate: PortalAction };
  /** O responsável também exclui o que os outros compartilharam. */
  canRemoveShared: boolean;
}

const finePointer = () => window.matchMedia("(pointer: fine)").matches;
const shownOf = (l: LiveQuestion): ShownTurn => l.turn ?? { id: l.id, question: l.question, file: l.file, status: "respondendo", answer: l.answer, sources: [], search: l.search, at: "" };
const EMPTY: Draft = { text: "", clientId: "" };
const isExample = (text: string) => ASSISTANT_EXAMPLES.some((e) => e.question === text);

export function Assistant({ officeId, home, pageSize, q, actions, canRemoveShared }: AssistantProps) {
  const router = useRouter();
  const params = useSearchParams();
  const openId = params.get("conversa") ?? undefined;
  const hrefOf = (chatId?: string) => {
    const next = new URLSearchParams(params.toString());
    if (chatId) next.set("conversa", chatId);
    else next.delete("conversa");
    const query = next.toString();
    return query ? `${PATH}?${query}` : PATH;
  };
  /** A conversa aberta, ou a escolhida que ainda está chegando, para o que termina depois: a pessoa pode ter mudado no meio. */
  const openNow = React.useRef(openId);
  React.useEffect(() => {
    openNow.current = openId;
  }, [openId]);

  /** Um rascunho por conversa; "" = a nova. */
  const [drafts, setDrafts] = React.useState<Readonly<Record<string, Draft>>>({});
  const changeIn = (key: string, patch: Partial<Draft> | ((d: Draft) => Partial<Draft>)) =>
    setDrafts((all) => {
      const d = all[key] ?? EMPTY;
      return { ...all, [key]: { ...d, ...(typeof patch === "function" ? patch(d) : patch) } };
    });
  const key = openId ?? "";
  const draft = drafts[key] ?? EMPTY;
  // Presa à conversa de agora: a foto que fica pronta depois volta para o campo em que foi escolhida.
  const change = (patch: Partial<Draft> | ((d: Draft) => Partial<Draft>)) => changeIn(key, patch);
  const field = React.useRef<HTMLTextAreaElement>(null);
  /** Põe um texto no campo; o que a pessoa já tinha escrito volta com um toque. */
  const fill = (text: string, notice?: string) => {
    const { text: before, notice: noticeBefore } = draft;
    change({ text, notice, error: undefined });
    field.current?.focus();
    if (before.trim() && before !== text && !isExample(before)) toast("O texto que estava no campo foi trocado", { action: { label: "Desfazer", onClick: () => change({ text: before, notice: noticeBefore }) } });
  };

  const { live, ask } = useAssistant(officeId, {
    received: (sent, chatId) => {
      // O arquivo continua anexado; na conversa nova, o rascunho vai junto com ela.
      setDrafts(({ [sent.chatId ?? ""]: d = EMPTY, ...others }) => ({ ...others, [chatId]: { ...d, clientId: "", text: d.text === sent.text ? "" : d.text } }));
      if (sent.chatId || openNow.current) return;
      const next = new URLSearchParams(window.location.search);
      next.set("conversa", chatId);
      window.history.replaceState(null, "", `${PATH}?${next}`);
    },
    refused: (sent, message) => {
      changeIn(sent.chatId ?? "", { error: message });
      if (openNow.current !== sent.chatId) toast.error("A pergunta da outra conversa não foi enviada: continua no campo dela");
    },
    finished: (_, chatId, turn) => {
      if (openNow.current === chatId) return;
      if (turn.status === "pronta") toast.success("A resposta está pronta na outra conversa");
      else toast.error("A pergunta da outra conversa ficou sem resposta");
    },
  });

  const { chat, quota } = home;
  const saved = chat?.turns ?? [];
  const twin = live && saved.find((t) => t.id === live.id);
  // A do servidor assume quando chega fechada; se a conexão caiu, assume como estiver.
  const onTop = live && live.chatId === openId && !(twin && (live.lost || twin.status !== "respondendo")) ? live : null;
  const turns: ShownTurn[] = onTop ? [...saved.filter((t) => t.id !== onTop.id && t.status === "pronta"), shownOf(onTop)] : saved;
  const answering = live !== null && !live.turn && !live.lost;
  const waiting = onTop ? onTop.lost === true : saved.some((t) => t.status === "respondendo");
  React.useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => router.refresh(), CHECK_MS);
    return () => clearInterval(timer);
  }, [waiting, router]);

  // A última pergunta no alto da tela, com a resposta embaixo: na conversa que se abre e na pergunta que se faz.
  const last = turns.at(-1);
  const lastRef = React.useRef<HTMLElement>(null);
  const [lastId, justAsked, many] = [last?.id, last !== undefined && last.id === live?.id, turns.length > 1];
  React.useEffect(() => {
    if (lastId && (justAsked || many)) lastRef.current?.scrollIntoView({ block: "start" });
    else window.scrollTo({ top: 0 });
  }, [openId, lastId, justAsked, many]);
  React.useEffect(() => {
    if (!openId && finePointer()) field.current?.focus({ preventScroll: true });
  }, [openId]);

  const started = openId !== undefined || turns.length > 0;
  const mine = chat?.mine ?? true;
  const full = isChatFull(turns);
  const blocked = !home.on ? "O assistente ainda não está ligado neste ambiente. Avise a Intercert." : full ? `Esta conversa chegou a ${ASSISTANT_MAX_CHAT_QUESTIONS} perguntas. Em outra, a resposta sai mais rápida e melhor.` : quotaProblem(quota, 1);
  const weight = questionWeight(draft.file && { sha256: draft.file.sha256 ?? "" }, turns);
  const problem = quotaProblem(quota, weight);
  const newChat = (label: string) => (
    <Link href={hrefOf()} scroll={false} className={buttonVariants({ size: "sm", variant: "outline" })}>
      <Plus /> {label}
    </Link>
  );

  return (
    <div className="grid gap-x-8 gap-y-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <section aria-label="Conversa" className={cn("flex min-w-0 flex-col gap-6 lg:col-start-2 lg:row-start-1", started ? "min-h-[calc(100dvh-9rem)] md:min-h-[calc(100dvh-10rem)]" : actions ? null : "max-lg:hidden")}>
        {chat === null ? (
          <EmptyState icon={<MessageSquareOff />} title="Conversa não encontrada" description="Ela foi excluída ou deixou de ser compartilhada com o escritório." action={newChat(actions ? "Nova conversa" : "Outras conversas")} />
        ) : (
          <>
            {started ? (
              <header className="flex flex-col gap-1 lg:pt-1">
                <div className="flex items-center justify-between gap-2 lg:hidden">
                  <Link href={hrefOf()} scroll={false} className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm text-brand-fg hover:underline">
                    <ChevronLeft className="size-4" aria-hidden /> Conversas
                  </Link>
                  {actions ? newChat("Nova") : null}
                </div>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <h2 className="line-clamp-1 text-base font-semibold text-foreground [overflow-wrap:anywhere]">{chat?.title ?? chatTitle(last?.question ?? "")}</h2>
                    {chat ? <p className="text-sm text-muted">{[chat.mine ? null : `De ${chat.ownerName}`, chat.mine && chat.shared ? "Compartilhada com o escritório" : null, chat.clientName && `Sobre ${chat.clientName}`].filter(Boolean).join(" · ")}</p> : null}
                  </div>
                  {chat && actions && (chat.mine || canRemoveShared) ? (
                    <ChatMenu
                      key={chat.id}
                      officeId={officeId}
                      chat={chat}
                      change={actions.change}
                      remove={actions.remove}
                      answering={answering && onTop !== null}
                      leave={() => router.replace(hrefOf(), { scroll: false })}
                    />
                  ) : null}
                </div>
              </header>
            ) : actions ? (
              <div className="lg:pt-1">
                <h2 className="text-lg font-semibold text-foreground">Qual é a dúvida?</h2>
                <p className="mt-1 max-w-2xl text-sm text-muted">Fiscal, contábil, folha ou abertura de empresa. A resposta vem com a fonte oficial: lei, Receita, eSocial, estado ou prefeitura.</p>
              </div>
            ) : (
              <EmptyState icon={<MessagesSquare />} title="Conversas do escritório" description="Abra ao lado uma conversa que o responsável ou um operador compartilhou." />
            )}
            {turns.map((t) => (
              <Exchange
                key={t.id}
                ref={t === last ? lastRef : undefined}
                officeId={officeId}
                turn={t}
                rate={mine ? actions?.rate : undefined}
                again={mine && actions && t === last && t.status === "falhou" && !blocked ? () => fill(t.question, t.file && !draft.file ? `Anexe ${t.file.name} de novo: o arquivo não fica guardado.` : undefined) : undefined}
                className={t === last && justAsked ? "min-h-[calc(100dvh-16rem)]" : undefined}
              />
            ))}
            <p role="status" className="sr-only">
              {live?.turn && live.chatId === openId ? (live.turn.status === "pronta" ? "Resposta pronta" : live.turn.failure) : ""}
            </p>
            {!actions || !mine ? null : blocked ? (
              <div className={cn("flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-4 text-sm text-foreground", started && "mt-auto")}>
                <p className="min-w-0 flex-[1_1_16rem]">{blocked}</p>
                {full ? newChat("Nova conversa") : null}
              </div>
            ) : (
              <div className={cn("flex flex-col gap-2", started && "sticky bottom-0 z-10 -mb-4 mt-auto bg-canvas pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 md:-mb-6 md:pb-6")}>
                {answering && !onTop ? <p className="text-sm text-muted">A resposta da outra conversa ainda está saindo. Dá para escrever; o envio volta quando ela terminar.</p> : null}
                {quota.state === "perto" && !problem && !draft.error ? <p className="text-sm text-warning-fg">{quota.left === 1 ? "Resta 1 pergunta" : `Restam ${quota.left} perguntas`} do escritório neste mês.</p> : null}
                <Composer
                  ref={field}
                  draft={draft}
                  change={change}
                  weight={weight}
                  clients={started ? undefined : home.clients}
                  lostFile={!draft.file && last?.status === "pronta" ? last.file?.name : undefined}
                  sending={onTop !== null && !onTop.received}
                  busy={answering || waiting}
                  problem={problem}
                  onSend={() => {
                    change({ notice: undefined, error: undefined });
                    // No computador, pronto para a próxima; no celular, o teclado sai da frente da resposta.
                    if (finePointer()) field.current?.focus({ preventScroll: true });
                    else field.current?.blur();
                    void ask({ chatId: openId, clientId: (!openId && draft.clientId) || undefined, text: draft.text, file: draft.file });
                  }}
                />
              </div>
            )}
            {started || !actions || blocked ? null : (
              // Quem já tem conversa conhece o caminho: no celular, a lista dela vem primeiro.
              <ul aria-label="Exemplos" className={cn("grid gap-2 sm:grid-cols-2", (q || home.chats.some((c) => c.mine)) && "max-lg:hidden")}>
                {ASSISTANT_EXAMPLES.map((e) => (
                  <li key={e.subject}>
                    <button
                      type="button"
                      className="flex h-full w-full flex-col gap-1 rounded-lg border border-border bg-surface p-3 text-left transition-colors hover:border-border-strong hover:bg-surface-hover"
                      onClick={() => fill(e.question, draft.notice)}
                    >
                      <span className="text-xs font-semibold text-brand-fg">{e.subject}</span>
                      <span className="text-sm text-foreground">{e.question}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
      <aside className={cn("flex min-w-0 flex-col gap-4 lg:sticky lg:top-20 lg:col-start-1 lg:row-start-1 lg:max-h-[calc(100dvh-10rem)] lg:self-start", started && "max-lg:hidden")}>
        <ChatList chats={home.chats} total={home.total} page={home.page} pageSize={pageSize} q={q} openId={openId} hrefOf={hrefOf} onOpen={(id) => (openNow.current = id)} canStart={started && actions !== undefined} readOnly={!actions} />
        <QuotaCard quota={quota} people={home.people} />
      </aside>
    </div>
  );
}
