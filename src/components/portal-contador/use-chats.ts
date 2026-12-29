"use client";

/**
 * O que a tela de conversas mostra, sempre em dia (seção 8.9). De poucos em poucos segundos ela pergunta se mudou alguma
 * coisa; só se mudou, a lista e a conversa aberta vêm de novo. Com a aba escondida, não pergunta nada.
 */
import * as React from "react";
import { CHATS_IN_VIEWS, CHAT_PAGE } from "@/domain/partners/office-chat";
import { TransferError, readJson, request } from "@/components/files/stored-file-transfer";
import type { ChannelOption, ChatList, ChatNews, MessagePage, MessageView, OpenChat } from "@/server/accountant-portal/chat";
import { CHAT_API, chatApi, filterParams, type ChatFilters } from "./chat-path";
import { addOlder, addSent, firstUnread, mergeOpen } from "./chat-state";

/** De quanto em quanto tempo perguntar: com alguém mexendo na tela, e com ela parada. */
const ASK_MS = 5_000;
const QUIET_ASK_MS = 20_000;
const QUIET_AFTER_MS = 3 * 60_000;
/** De tempos em tempos vem tudo: o nome de um cliente que mudou no cadastro, por exemplo, não é novidade da conversa. */
const WHOLE_MS = 60_000;

/** O que a página já trouxe pronto. */
export interface ChatStart {
  at: number;
  pulse: string;
  list: ChatList;
  /** A conversa do endereço; null = não existe, ou não é para esta pessoa. */
  open?: OpenChat | null;
}

export interface Trouble {
  text: string;
  /** Só recarregando: a sessão acabou, ou o escritório mudou em outra aba. */
  final: boolean;
}

const troubleOf = (error: unknown): Trouble => (error instanceof TransferError ? { text: error.message, final: !error.retryable } : { text: "Não foi possível atualizar as conversas.", final: false });

export function useChats(officeId: string, filters: ChatFilters, chatId: string | undefined, channelsAtStart: ChannelOption[], start: ChatStart) {
  const key = filterParams(filters).toString();
  const [shown, setShown] = React.useState({ key, list: start.list });
  const [size, setSize] = React.useState({ key, rows: CHAT_PAGE });
  const rows = size.key === key ? size.rows : CHAT_PAGE;
  const [channels, setChannels] = React.useState(channelsAtStart);
  const [chats, setChats] = React.useState<Readonly<Record<string, OpenChat | null>>>(() => (chatId && start.open !== undefined ? { [chatId]: start.open } : {}));
  const [closed, setClosed] = React.useState<(Trouble & { id: string }) | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  /** Onde começavam as não lidas quando a conversa foi aberta. */
  const [unreadFrom, setUnreadFrom] = React.useState(() => ({ id: chatId, message: start.open ? firstUnread(start.open.messages, start.open.chat.unread) : undefined }));
  const [older, setOlder] = React.useState<{ id: string; problem?: string } | null>(null);
  const [trouble, setTrouble] = React.useState<Trouble | null>(null);
  const open = chatId ? chats[chatId] : undefined;

  /** O que está na tela agora, para o que termina depois. */
  const now = React.useRef({ key, rows, chatId, before: open?.before });
  React.useEffect(() => {
    now.current = { key, rows, chatId, before: open?.before };
  });
  const pulse = React.useRef<string | undefined>(start.pulse);
  const wholeAt = React.useRef(start.at);
  /** A que filtro e a quantas linhas responde a lista que está na tela. */
  const held = React.useRef(`${key}#${CHAT_PAGE}`);
  const reading = React.useRef<AbortController | null>(null);
  const misses = React.useRef(0);
  const over = React.useRef(false);
  /** Mensagens indo para o servidor neste momento, por conversa. */
  const flying = React.useRef(new Map<string, number>());

  const read = React.useCallback(
    async (whole = true): Promise<void> => {
      const asked = now.current;
      const wanted = `${asked.key}#${asked.rows}`;
      reading.current?.abort();
      const turn = new AbortController();
      reading.current = turn;
      const query = new URLSearchParams(asked.key);
      query.set("escritorio", officeId);
      query.set("linhas", String(asked.rows));
      if (asked.chatId) query.set("conversa", asked.chatId);
      if (!whole && pulse.current && held.current === wanted) query.set("pulso", pulse.current);
      try {
        const news = await request(`${CHAT_API}?${query}`, {}, (r) => readJson<ChatNews>(r), turn.signal);
        misses.current = 0;
        setTrouble(null);
        if (!news.list) return;
        wholeAt.current = Date.now();
        held.current = wanted;
        setShown({ key: asked.key, list: news.list });
        if (news.channels) setChannels(news.channels);
        const { chatId: id } = asked;
        // Uma mensagem está saindo agora: a leitura pode tê-la pego no meio do caminho, repetida. A próxima traz.
        const busy = id !== undefined && flying.current.has(id);
        pulse.current = busy ? undefined : news.pulse;
        const { open: fresh } = news;
        if (id && fresh !== undefined && !busy) setChats((all) => ({ ...all, [id]: fresh && mergeOpen(all[id], fresh) }));
      } catch (error) {
        if (turn.signal.aborted) return;
        misses.current += 1;
        const found = troubleOf(error);
        over.current = found.final;
        // Uma falha solta não aparece: a próxima pergunta vem em segundos.
        if (found.final || misses.current > 1 || held.current !== wanted) setTrouble(found);
      } finally {
        if (reading.current === turn) reading.current = null;
      }
    },
    [officeId],
  );

  React.useEffect(() => {
    let [used, asked] = [Date.now(), Date.now()];
    const ask = (whole: boolean) => {
      asked = Date.now();
      void read(whole);
    };
    const tick = () => {
      const at = Date.now();
      if (document.visibilityState !== "visible" || reading.current || over.current) return;
      if (at - used > QUIET_AFTER_MS && at - asked < QUIET_ASK_MS) return;
      ask(at - wholeAt.current > WHOLE_MS);
    };
    const back = () => {
      if (document.visibilityState === "visible" && !over.current) ask(true);
    };
    const touch = () => (used = Date.now());
    const timer = setInterval(tick, ASK_MS);
    const uses = ["pointermove", "pointerdown", "keydown"] as const;
    for (const name of uses) window.addEventListener(name, touch, { passive: true });
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => {
      clearInterval(timer);
      for (const name of uses) window.removeEventListener(name, touch);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
    };
  }, [read]);
  // Saiu da tela: a leitura em andamento não interessa mais.
  React.useEffect(() => () => reading.current?.abort(), []);

  // Outro filtro, ou mais linhas.
  const wanted = `${key}#${rows}`;
  React.useEffect(() => {
    if (held.current !== wanted) void read();
  }, [wanted, read]);

  /** A conversa do endereço que a página já trouxe. */
  const ready = React.useRef(start.open === undefined ? undefined : chatId);
  React.useEffect(() => {
    if (!chatId) return;
    if (ready.current === chatId) return void (ready.current = undefined);
    ready.current = undefined;
    const turn = new AbortController();
    request(chatApi(chatId, officeId), {}, (r) => readJson<OpenChat>(r), turn.signal).then(
      (fresh) => {
        setClosed(null);
        setUnreadFrom({ id: chatId, message: firstUnread(fresh.messages, fresh.chat.unread) });
        setChats((all) => ({ ...all, [chatId]: mergeOpen(all[chatId], fresh) }));
      },
      (error) => {
        if (!turn.signal.aborted) setClosed({ id: chatId, ...troubleOf(error) });
      },
    );
    return () => turn.abort();
  }, [chatId, officeId, attempt]);

  const change = React.useCallback((id: string, to: (shown: OpenChat) => OpenChat) => setChats((all) => (all[id] ? { ...all, [id]: to(all[id]) } : all)), []);

  const loadOlder = React.useCallback(async (): Promise<void> => {
    const { chatId: id, before } = now.current;
    if (!id || !before) return;
    // Uma página por vez: quem rola depressa pede várias.
    now.current = { ...now.current, before: undefined };
    setOlder({ id });
    try {
      const page = await request(`${chatApi(id, officeId)}&antes=${encodeURIComponent(before)}`, {}, (r) => readJson<MessagePage>(r));
      change(id, (chat) => (chat.before === before ? addOlder(chat, page) : chat));
      setOlder(null);
    } catch (error) {
      setOlder({ id, problem: troubleOf(error).text });
    }
  }, [officeId, change]);

  /** A mensagem que saiu entra na conversa; a lista vem logo depois. */
  const sent = React.useCallback(
    (id: string, message: MessageView, again?: string) => {
      change(id, (chat) => addSent(chat, message, again));
      if (!flying.current.has(id)) void read(false);
    },
    [change, read],
  );

  /** Marca que uma mensagem está indo; devolve como desmarcar. */
  const hold = React.useCallback((id: string) => {
    flying.current.set(id, (flying.current.get(id) ?? 0) + 1);
    return () => {
      const left = (flying.current.get(id) ?? 1) - 1;
      if (left > 0) flying.current.set(id, left);
      else flying.current.delete(id);
    };
  }, []);

  /** Alguém leu aqui: a contagem some sem esperar o servidor. */
  const seen = React.useCallback(
    (id: string) => {
      change(id, (chat) => ({ ...chat, chat: { ...chat.chat, unread: 0 } }));
      setShown((s) => ({ ...s, list: { ...s.list, rows: s.list.rows.map((r) => (r.id === id ? { ...r, unread: 0 } : r)) } }));
    },
    [change],
  );

  return {
    list: shown.list,
    /** A lista na tela ainda é a do filtro anterior. */
    late: shown.key !== key,
    more: rows < CHATS_IN_VIEWS ? () => setSize({ key, rows: Math.min(rows + CHAT_PAGE, CHATS_IN_VIEWS) }) : undefined,
    channels,
    /** undefined = abrindo; null = não existe mais, ou não é para esta pessoa. */
    open,
    /** Por que a conversa não abriu. */
    closed: open === undefined && closed?.id === chatId ? closed : null,
    openAgain: () => {
      setClosed(null);
      setAttempt((n) => n + 1);
    },
    unreadFrom: unreadFrom.id === chatId ? unreadFrom.message : undefined,
    older: older?.id === chatId ? older : null,
    loadOlder,
    trouble,
    read,
    sent,
    hold,
    seen,
  };
}

export type Chats = ReturnType<typeof useChats>;
