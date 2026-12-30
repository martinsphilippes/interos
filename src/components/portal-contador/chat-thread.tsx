"use client";

/** As mensagens de uma conversa do ConnectInter, por dia, com as mais antigas ao rolar para cima. */
import * as React from "react";
import { ArrowDown } from "lucide-react";
import { quoteText } from "@/domain/partners/office-chat";
import type { OpenChat } from "@/server/accountant-portal/chat";
import { dateKey, formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { finePointer } from "./chat-composer";
import { useChatScreen } from "./chat-context";
import { ChatMessageRow, messageDomId, type MessageTools } from "./chat-message";
import { continues, threadLines, type Line, type Outgoing } from "./chat-state";
import type { Chats } from "./use-chats";

/** Folga para considerar que a pessoa está no fim da conversa. */
const END_SLACK = 48;
/** A que distância do começo já buscar as mais antigas. */
const OLDER_AT = 300;
/** Quanto tempo a mensagem procurada fica destacada. */
const FOUND_MS = 1_800;

function byDay(lines: readonly Line[]): { day: string; at: string; lines: Line[] }[] {
  const days: { day: string; at: string; lines: Line[] }[] = [];
  for (const line of lines) {
    const day = dateKey(line.m.at);
    const last = days[days.length - 1];
    if (last?.day === day) last.lines.push(line);
    else days.push({ day, at: line.m.at, lines: [line] });
  }
  return days;
}

export interface ChatThreadProps {
  open: OpenChat;
  outgoing: readonly Outgoing[];
  older: Chats["older"];
  loadOlder: () => Promise<void>;
  /** A primeira não lida, quando a conversa foi aberta. */
  unreadFrom?: string;
  /** Diz a todos que alguém leu; ausente = esta pessoa só consulta. */
  markSeen?: Chats["markSeen"];
  tools: Omit<MessageTools, "find">;
  retry: (requestId: string) => void;
  discard: (requestId: string) => void;
  edit: (o: Outgoing) => void;
}

/** Uma por conversa (`key`): cada uma abre no fim, ou nas que ninguém leu ainda. */
export function ChatThread({ open, outgoing, older, loadOlder, unreadFrom, markSeen, tools, retry, discard, edit }: ChatThreadProps) {
  const { chat, messages, before } = open;
  const { me } = useChatScreen().home;
  const box = React.useRef<HTMLDivElement>(null);
  const atEnd = React.useRef(true);
  const [away, setAway] = React.useState(false);
  /** A última mensagem quando a pessoa saiu do fim da conversa. */
  const [seenAt, setSeenAt] = React.useState("");
  const [found, setFound] = React.useState<string>();

  const days = React.useMemo(() => byDay(threadLines(messages, outgoing, me)), [messages, outgoing, me]);
  const ids = React.useMemo(() => new Set(messages.map((m) => m.id)), [messages]);
  const news = away ? messages.filter((m) => m.at > seenAt && m.from === "cliente").length : 0;
  /** A que chega com a conversa aberta é dita a quem usa leitor de tela. */
  const latest = messages.findLast((m) => m.from === "cliente");
  const [heard] = React.useState(latest?.at ?? "");

  const toEnd = (behavior: ScrollBehavior = "auto") => box.current?.scrollTo({ top: box.current.scrollHeight, behavior });
  const isAtEnd = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < END_SLACK;

  /** Onde estava a primeira mensagem antes desta mudança: as antigas entram acima sem tirar do lugar o que se lê. */
  const first = React.useRef<{ id: string; top: number } | undefined>(undefined);
  const leaving = React.useRef(0);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const was = first.current;
    const node = was && document.getElementById(messageDomId(was.id));
    // Quem escreveu quer ver a própria mensagem, mesmo que estivesse lendo lá em cima.
    const wrote = outgoing.length > leaving.current;
    leaving.current = outgoing.length;
    if (wrote || (atEnd.current && was?.id === messages[0]?.id) || !was) el.scrollTop = el.scrollHeight;
    else if (node) el.scrollTop += node.offsetTop - was.top;
    const now = messages[0] && document.getElementById(messageDomId(messages[0].id));
    first.current = now ? { id: messages[0].id, top: now.offsetTop } : undefined;
  }, [messages, outgoing]);
  // As não lidas: o começo delas no alto da tela.
  React.useLayoutEffect(() => {
    const [el, node] = [box.current, unreadFrom && document.getElementById(messageDomId(unreadFrom))];
    if (!el || !node) return;
    // Sobra lugar para a faixa da data e a linha "Novas mensagens".
    el.scrollTop = node.offsetTop - 76;
    atEnd.current = isAtEnd(el);
  }, [unreadFrom]);
  // O campo de escrever cresceu, ou o teclado abriu: quem está no fim continua no fim.
  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(() => {
      if (atEnd.current) el.scrollTop = el.scrollHeight;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // Leu: as não lidas somem para a equipe toda, então só com o fim da conversa diante de alguém. No celular, janela à vista
  // é janela em uso. Se falhar, a leitura seguinte tenta de novo.
  const marking = React.useRef(false);
  const see = () => {
    if (!markSeen || !chat.unread || marking.current || !atEnd.current || document.visibilityState !== "visible" || (finePointer() && !document.hasFocus())) return;
    marking.current = true;
    markSeen(chat.id)
      .catch(() => undefined)
      .finally(() => {
        marking.current = false;
      });
  };
  const turn = React.useEffectEvent(see);
  React.useEffect(() => turn(), [open]);
  React.useEffect(() => {
    const back = () => turn();
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, []);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    atEnd.current = isAtEnd(el);
    see();
    if (atEnd.current === away) {
      setAway(!atEnd.current);
      setSeenAt(messages[messages.length - 1]?.at ?? "");
    }
    if (el.scrollTop < OLDER_AT && before && !older) void loadOlder();
  };

  const flash = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(flash.current), []);
  const find = React.useCallback(
    (id: string) =>
      ids.has(id)
        ? () => {
            document.getElementById(messageDomId(id))?.scrollIntoView({ block: "center", behavior: "smooth" });
            setFound(id);
            clearTimeout(flash.current);
            flash.current = setTimeout(() => setFound(undefined), FOUND_MS);
          }
        : undefined,
    [ids],
  );
  const allTools = React.useMemo(() => ({ ...tools, find }), [tools, find]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <p role="status" className="sr-only">
        {latest && latest.at > heard ? <span key={latest.id}>{`${chat.name}: ${quoteText(latest, latest.file?.name)}`}</span> : null}
      </p>
      {/* Área que rola: recebe o foco do teclado. */}
      <div ref={box} onScroll={onScroll} onLoadCapture={() => atEnd.current && toEnd()} tabIndex={0} role="region" aria-label="Mensagens" className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 scrollbar-thin focus-visible:outline-none md:px-4">
        {before ? (
          <div className="flex flex-col items-center gap-1 py-3">
            {older?.problem ? <p className="text-xs text-danger-fg">{older.problem}</p> : null}
            <Button type="button" variant="outline" size="sm" className="max-md:h-11" loading={Boolean(older && !older.problem)} onClick={() => void loadOlder()}>
              Mensagens mais antigas
            </Button>
          </div>
        ) : null}
        {days.map((day) => (
          <section key={day.day} aria-label={formatDay(day.at)}>
            {/* Faixa de ponta a ponta: as mensagens passam por baixo dela, sem a data cobrir o texto. */}
            <p className="sticky top-0 z-10 -mx-3 flex justify-center bg-surface py-1.5 md:-mx-4">
              <span className="rounded-full border border-border bg-surface px-3 py-1 text-xs text-muted">{formatDay(day.at)}</span>
            </p>
            <ol>
              {day.lines.map(({ m, outgoing: o }, i) => (
                <React.Fragment key={m.id}>
                  {m.id === unreadFrom ? (
                    <li className="my-3 flex items-center gap-3 text-xs font-medium text-brand-fg">
                      <span className="h-px flex-1 bg-brand/40" aria-hidden /> Novas mensagens <span className="h-px flex-1 bg-brand/40" aria-hidden />
                    </li>
                  ) : null}
                  <ChatMessageRow m={m} outgoing={o} joined={m.id !== unreadFrom && continues(day.lines[i - 1]?.m, m)} tools={allTools} found={found === m.id} retry={retry} discard={discard} edit={edit} />
                </React.Fragment>
              ))}
            </ol>
          </section>
        ))}
      </div>
      {away ? (
        <Button type="button" variant="secondary" size={news ? "sm" : "icon"} onClick={() => toEnd("smooth")} aria-label={news ? undefined : "Ir para o fim da conversa"} className={cn("absolute bottom-3 right-4 z-10 rounded-full shadow-pop", news ? "h-10 px-4" : "size-10")}>
          <ArrowDown /> {news === 1 ? "1 mensagem nova" : news ? `${news} mensagens novas` : null}
        </Button>
      ) : null}
    </div>
  );
}
