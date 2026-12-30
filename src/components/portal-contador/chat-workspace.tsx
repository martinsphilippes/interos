"use client";

/** Tela de conversas do ConnectInter (seção 8.9): a lista e a conversa lado a lado; no celular, uma de cada vez. */
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, MessagesSquare } from "lucide-react";
import { quoteText } from "@/domain/partners/office-chat";
import { cn } from "@/lib/utils";
import type { ChannelOption, ChatHome, MessageView, OpenChat } from "@/server/accountant-portal/chat";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { LoadingBlock } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { ChatComposer } from "./chat-composer";
import { ChatScreenProvider, ScreenLink, goTo, isOpenHere, useChatScreen, useNow, type ChatActions, type ChatScreen } from "./chat-context";
import { ChatHeader } from "./chat-header";
import { ChatListPane } from "./chat-list";
import type { MessageTools } from "./chat-message";
import { ChatNav } from "./chat-nav";
import { NewChat } from "./chat-new";
import { ChatOrganize, type Organizing } from "./chat-organize";
import { useChatOutbox } from "./chat-outbox";
import { CHAT_SETTINGS_PATH, chatHref, readFilters, type ChatFilters } from "./chat-path";
import type { Outgoing } from "./chat-state";
import { ChatThread } from "./chat-thread";
import { useChats, type Chats, type ChatStart } from "./use-chats";
import { useRun } from "./use-run";

export interface ChatWorkspaceProps {
  officeId: string;
  /** Como a pessoa se chama para o cliente. */
  myName: string;
  home: ChatHome;
  start: ChatStart;
  actions: ChatActions;
}

export function ChatWorkspace({ officeId, myName, home: homeAtStart, start, actions }: ChatWorkspaceProps) {
  const params = useSearchParams();
  const filters = React.useMemo(() => readFilters((name) => params.get(name)), [params]);
  const chatId = params.get("conversa") || undefined;
  const now = useNow(start.at);
  const chats = useChats(officeId, filters, chatId, homeAtStart, start);
  const { home, channels, read, sent } = chats;
  const { watch } = useChatOutbox();
  React.useEffect(() => watch(sent), [watch, sent]);

  const screen = React.useMemo<ChatScreen>(() => {
    const names = new Map(home.people.map((p) => [p.id, p.name]));
    return { officeId, home, channels, actions, now, myName, nameOf: (id) => (id === home.me ? "Você" : id && names.get(id)), reload: read };
  }, [officeId, home, channels, actions, now, myName, read]);

  const wide = chatId ? "max-lg:hidden" : undefined;
  return (
    <ChatScreenProvider value={screen}>
      <PageContainer size="full" className={cn("flex flex-1 flex-col lg:h-[calc(100dvh-var(--spacing-topbar))] lg:min-h-[620px] lg:flex-none lg:pb-4", chatId && "max-lg:h-[calc(100dvh-var(--spacing-topbar))] max-lg:flex-none max-lg:p-0!")}>
        <PageHeader title="Conversas do WhatsApp" className={cn("mb-4", wide)} actions={<NewChat />} />
        <ChatNav active="conversas" settings={home.responsible} className={cn("mb-4", wide)} />
        <Notices trouble={chats.trouble} channels={channels} />
        <div className="min-h-0 flex-1 lg:grid lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[360px_minmax(0,1fr)] lg:gap-4">
          <ChatListPane chats={chats} filters={filters} chatId={chatId} className={cn("flex h-full", wide)} />
          {chatId ? (
            <OpenedChat key={chatId} chatId={chatId} chats={chats} filters={filters} />
          ) : (
            <section className="flex min-w-0 items-center justify-center rounded-xl border border-border bg-surface max-lg:hidden">
              <EmptyState icon={<MessagesSquare />} title="Nenhuma conversa aberta" description="Escolha uma na lista ao lado." />
            </section>
          )}
        </div>
      </PageContainer>
    </ChatScreenProvider>
  );
}

/** O que atrapalha a tela inteira: sem conexão, número caído, conversas do celular ainda chegando. */
function Notices({ trouble, channels }: { trouble: Chats["trouble"]; channels: readonly ChannelOption[] }) {
  const { home } = useChatScreen();
  const down = channels.filter((c) => c.status === "caiu");
  const coming = channels.filter((c) => c.status === "ativo" && c.history && ["pedida", "chegando"].includes(c.history.state));
  if (!trouble && !down.length && !coming.length) return null;
  return (
    <div className="flex flex-col gap-2 max-lg:px-3 max-lg:py-2 lg:mb-4" role="status">
      {trouble ? (
        <Notice alert action={trouble.final ? <Button size="sm" variant="outline" className="max-md:h-11" onClick={() => window.location.reload()}>Recarregar</Button> : null}>
          {trouble.text}
          {trouble.final ? "" : " As conversas voltam a se atualizar sozinhas."}
        </Notice>
      ) : null}
      {down.map((c) => (
        <Notice
          key={c.id}
          alert
          action={
            home.responsible ? (
              <Button asChild size="sm" variant="outline" className="max-md:h-11">
                <Link href={CHAT_SETTINGS_PATH}>Ligar de novo</Link>
              </Button>
            ) : null
          }
        >
          O número {c.label} caiu e não recebe nem manda mensagens. {c.reason}
          {home.responsible ? "" : " Avise o responsável pelo escritório."}
        </Notice>
      ))}
      {coming.map((c) => (
        <Notice key={c.id}>
          Trazendo as conversas antigas do celular{channels.length > 1 ? ` (${c.label})` : ""}
          {c.history?.progress ? `: ${c.history.progress}%` : "…"}
        </Notice>
      ))}
    </div>
  );
}

function Notice({ alert, action, children }: { alert?: boolean; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 text-sm", alert ? "border-warning/40 bg-warning-soft text-warning-fg" : "border-border bg-surface text-muted")}>
      {alert ? <AlertTriangle className="size-4 shrink-0" aria-hidden /> : null}
      <p className="min-w-0 flex-1">{children}</p>
      {action}
    </div>
  );
}

function OpenedChat({ chatId, chats, filters }: { chatId: string; chats: Chats; filters: ChatFilters }) {
  const { open, closed } = chats;
  const back = chatHref(undefined, filters);
  return (
    <section aria-label={open ? `Conversa com ${open.chat.name}` : "Conversa"} className="relative flex h-full min-h-0 min-w-0 flex-col bg-surface lg:rounded-xl lg:border lg:border-border">
      {open ? (
        <Conversation chatId={chatId} chats={chats} open={open} back={back} />
      ) : closed || open === null ? (
        <EmptyState
          className="flex-1"
          icon={<MessagesSquare />}
          title={closed ? "A conversa não abriu" : "Esta conversa não está aqui"}
          description={closed ? closed.text : "Ela foi excluída, ou só o responsável pelo escritório a vê."}
          action={
            <>
              {closed ? <Button onClick={chats.openAgain}>Tentar de novo</Button> : null}
              <Button asChild variant="outline">
                <ScreenLink href={back}>Ver as outras</ScreenLink>
              </Button>
            </>
          }
        />
      ) : (
        <LoadingBlock className="flex-1" label="Abrindo a conversa…" />
      )}
    </section>
  );
}

/** Um recado que vira mensagem por engano chegaria ao cliente: o que já está no campo resolve-se antes. */
const noteInTheWay = (then: string) => void toast.warning(`Há um recado interno no campo. Guarde ou apague antes de ${then}.`);

function Conversation({ chatId, chats, open, back }: { chatId: string; chats: Chats; open: OpenChat; back: string }) {
  const { officeId, channels, actions, now, nameOf, reload } = useChatScreen();
  const { items, drafts, send, retry, discard, forget } = useChatOutbox();
  const { chat, messages } = open;
  const { name } = chat;
  const channel = channels.find((c) => c.id === chat.channelId);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const [doing, setDoing] = React.useState<Organizing | null>(null);
  const restrict = useRun(actions.restrict, () => undefined, toast.error, reload);

  const outgoing = React.useMemo(() => items.filter((o) => o.chatId === chatId), [items, chatId]);
  // Aqui constava que não foi, e o servidor a tem: só a resposta se perdeu.
  React.useEffect(() => {
    const landed = new Set(messages.flatMap((m) => m.requestId ?? []));
    for (const o of outgoing) if (o.state === "falhou" && landed.has(o.requestId)) discard(o.requestId);
  }, [messages, outgoing, discard]);

  const writes = Boolean(actions.change) && channel?.status === "ativo" && Date.parse(chat.windowUntil ?? "") > now.getTime();
  const { keep, task, change: attends } = actions;
  const tools = React.useMemo<Omit<MessageTools, "find">>(
    () => ({
      writes,
      reply: writes
        ? (m) => {
            const { note, text } = drafts.get(chatId);
            if (note && text.trim()) return noteInTheWay("responder ao cliente");
            drafts.change(chatId, { note: false, quote: { id: m.id, author: m.from === "cliente" ? name : (nameOf(m.byId) ?? "Escritório"), text: quoteText(m, m.file?.name), fromClient: m.from === "cliente" } });
          }
        : undefined,
      keep: keep && attends ? (m) => setDoing({ kind: "guardar", message: m }) : undefined,
      task: task && attends ? (m) => setDoing({ kind: "tarefa", message: m }) : undefined,
      again: attends ? (m: MessageView) => send({ id: chatId, name }, [{ text: m.text, again: m }]) : undefined,
    }),
    [writes, name, nameOf, keep, task, attends, chatId, drafts, send],
  );
  /** A que não foi volta ao campo, junto do que já estiver lá. */
  const edit = React.useCallback(
    (o: Outgoing) => {
      const draft = drafts.get(chatId);
      const note = Boolean(o.note);
      if (draft.text.trim() && draft.note !== note) return draft.note ? noteInTheWay("editar a mensagem") : void toast.warning("Há uma mensagem no campo. Mande ou apague antes de editar o recado.");
      discard(o.requestId);
      const file = o.file ?? o.drive;
      drafts.change(chatId, { note, text: [draft.text.trim(), o.text].filter(Boolean).join("\n"), files: file ? [...draft.files, file] : draft.files, quote: o.quote ?? draft.quote });
      field.current?.focus();
    },
    [drafts, chatId, discard],
  );
  const gone = () => {
    forget(chatId);
    // Quem já foi para outra conversa enquanto esta era apagada continua onde está.
    if (isOpenHere(chatId)) goTo(back);
  };
  return (
    <>
      <ChatHeader chat={chat} back={back} organize={setDoing} />
      {chat.oldHidden && actions.restrict ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-surface-muted px-3 py-2 text-xs text-muted md:px-4">
          <p className="min-w-0 flex-1">Só o responsável vê as mensagens de antes de ligar o número.</p>
          <Button type="button" size="sm" variant="outline" className="max-md:h-11" loading={restrict.pending} onClick={() => restrict.run({ officeId, id: chatId, change: { kind: "liberar-antigas" } }, "A equipe já vê as mensagens antigas")}>
            Mostrar à equipe
          </Button>
        </div>
      ) : null}
      {messages.length || outgoing.length || open.before ? (
        <ChatThread
          open={open}
          outgoing={outgoing}
          older={chats.older}
          loadOlder={chats.loadOlder}
          unreadFrom={chats.unreadFrom}
          markSeen={actions.change ? chats.markSeen : undefined}
          tools={tools}
          retry={retry}
          discard={discard}
          edit={edit}
        />
      ) : (
        <EmptyState className="flex-1" size="sm" icon={<MessagesSquare />} title="Nenhuma mensagem ainda" description={actions.change ? "Mande a primeira logo abaixo." : undefined} />
      )}
      {actions.change ? <ChatComposer chat={chat} channel={channel} field={field} /> : <p className="border-t border-border px-4 py-3 text-center text-xs text-muted">Seu perfil só consulta as conversas.</p>}
      <ChatOrganize chat={chat} doing={doing} onClose={() => setDoing(null)} onGone={gone} />
    </>
  );
}
