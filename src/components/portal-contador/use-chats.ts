"use client";

/**
 * O que a tela de conversas mostra, sempre em dia (seção 8.9). De poucos em poucos segundos ela pergunta se mudou alguma
 * coisa; só se mudou, a lista e a conversa aberta vêm de novo. Com a aba escondida, não pergunta nada.
 */
import * as React from "react";
import { CHATS_IN_VIEWS, CHAT_PAGE } from "@/domain/partners/office-chat";
import { TransferError, readJson, request } from "@/components/files/stored-file-transfer";
import type { ChatHome, ChatList, ChatNews, MessagePage, MessageView, OpenChat } from "@/server/accountant-portal/chat";
import { CHAT_API, chatApi, filterParams, type ChatFilters } from "./chat-path";
import { addOlder, addSent, firstUnread, mergeOpen, readingOrder } from "./chat-state";

/** De quanto em quanto tempo perguntar: com alguém mexendo na tela, e com ela parada. */
const ASK_MS = 5_000;
const QUIET_ASK_MS = 20_000;
const QUIET_AFTER_MS = 3 * 60_000;
/** De tempos em tempos vem tudo: o nome de um cliente que mudou no cadastro, por exemplo, não é novidade da conversa. */
const WHOLE_MS = 60_000;
/** E, bem de vez em quando, também o que fica em volta: modelos, respostas prontas, equipe e clientes. */
const HOME_MS = 10 * 60_000;

/**
 * O que a página já trouxe pronto, e do que é: no Voltar do navegador ela volta como veio do servidor, com o endereço de
 * agora, que pode ser o de outra conversa e de outros filtros.
 */
export interface ChatStart {
  at: number;
  pulse: string;
  /** Os filtros da lista (`filterParams`). */
  key: string;
  list: ChatList;
  chatId?: string;
  /** A conversa de `chatId`; null = não existe, ou não é para esta pessoa. */
  open?: OpenChat | null;
}

export interface Trouble {
  text: string;
  /** Só recarregando: a sessão acabou, ou o escritório mudou em outra aba. */
  final: boolean;
}

const troubleOf = (error: unknown): Trouble => (error instanceof TransferError ? { text: error.message, final: !error.retryable } : { text: "Não foi possível atualizar as conversas.", final: false });

export function useChats(officeId: string, filters: ChatFilters, chatId: string | undefined, homeAtStart: ChatHome, start: ChatStart) {
  const key = filterParams(filters).toString();
  const brought = chatId && start.chatId === chatId ? start.open : undefined;
  const [shown, setShown] = React.useState({ key: start.key, list: start.list });
  const [size, setSize] = React.useState({ key, rows: CHAT_PAGE });
  const rows = size.key === key ? size.rows : CHAT_PAGE;
  const [channels, setChannels] = React.useState(homeAtStart.channels);
  /** O que a tela buscou depois vale no lugar do que a página trouxe, até a página trazer outro. */
  const [newer, setNewer] = React.useState<{ than: ChatHome; home: ChatHome }>();
  const home = newer?.than === homeAtStart ? newer.home : homeAtStart;
  const [chats, setChats] = React.useState<Readonly<Record<string, OpenChat | null>>>(() => (chatId && brought !== undefined ? { [chatId]: brought } : {}));
  const [closed, setClosed] = React.useState<(Trouble & { id: string }) | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  /** Onde começavam as não lidas quando a conversa foi aberta. */
  const [unreadFrom, setUnreadFrom] = React.useState(() => ({ id: chatId, message: brought ? firstUnread(brought.messages, brought.chat.unread) : undefined }));
  const [older, setOlder] = React.useState<{ id: string; problem?: string } | null>(null);
  const [trouble, setTrouble] = React.useState<Trouble | null>(null);
  const open = chatId ? chats[chatId] : undefined;

  /** O que está na tela agora, para o que termina depois. */
  const now = React.useRef({ key, rows, chatId, before: open?.before, homeAtStart });
  React.useEffect(() => {
    now.current = { key, rows, chatId, before: open?.before, homeAtStart };
  });
  const [order] = React.useState(() => readingOrder(brought === undefined ? undefined : chatId));
  /** Até onde a tela está em dia; sem ele, a próxima pergunta traz tudo. */
  const pulse = React.useRef<string | undefined>(start.pulse);
  const wholeAt = React.useRef(start.at);
  const homeAt = React.useRef(start.at);
  /** A que filtro e a quantas linhas responde a lista que está na tela. */
  const held = React.useRef(`${start.key}#${CHAT_PAGE}`);
  const reading = React.useRef<AbortController | null>(null);
  const misses = React.useRef(0);
  const over = React.useRef(false);

  const read = React.useCallback(
    async (whole = true): Promise<void> => {
      const asked = now.current;
      const wanted = `${asked.key}#${asked.rows}`;
      reading.current?.abort();
      const stop = new AbortController();
      reading.current = stop;
      const turn = order.begin();
      const query = new URLSearchParams(asked.key);
      query.set("escritorio", officeId);
      query.set("linhas", String(asked.rows));
      if (asked.chatId) query.set("conversa", asked.chatId);
      if (!whole && pulse.current && held.current === wanted) query.set("pulso", pulse.current);
      if (whole && Date.now() - homeAt.current > HOME_MS) query.set("casa", "1");
      try {
        const news = await request(`${CHAT_API}?${query}`, {}, (r) => readJson<ChatNews>(r), stop.signal);
        misses.current = 0;
        over.current = false;
        setTrouble(null);
        if (!news.list) return;
        wholeAt.current = Date.now();
        held.current = wanted;
        setShown({ key: asked.key, list: news.list });
        if (news.channels) setChannels(news.channels);
        if (news.home) {
          homeAt.current = Date.now();
          setNewer({ than: asked.homeAtStart, home: news.home });
        }
        const { chatId: id } = asked;
        const { open: fresh } = news;
        const lands = !id || fresh === undefined || order.lands(id, turn);
        if (id && fresh !== undefined && lands) setChats((all) => ({ ...all, [id]: fresh && mergeOpen(all[id], fresh) }));
        // Só responde pela conversa que trouxe: se ela mudou no meio, ou a tela já é de outra, falta ler.
        pulse.current = lands && id === now.current.chatId ? news.pulse : undefined;
      } catch (error) {
        if (stop.signal.aborted) return;
        misses.current += 1;
        const found = troubleOf(error);
        over.current = found.final;
        // Uma falha solta não aparece: a próxima pergunta vem em segundos.
        if (found.final || misses.current > 1 || held.current !== wanted) setTrouble(found);
      } finally {
        if (reading.current === stop) reading.current = null;
      }
    },
    [officeId, order],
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
    // Mesmo depois de a sessão acabar: a pessoa pode ter entrado de novo em outra aba.
    const back = () => {
      if (document.visibilityState === "visible") ask(true);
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

  // Outro filtro, mais linhas, ou uma página que voltou como estava há tempos.
  const wanted = `${key}#${rows}`;
  React.useEffect(() => {
    if (held.current !== wanted || Date.now() - wholeAt.current > WHOLE_MS) void read();
  }, [wanted, read]);

  /** A conversa do endereço que a página já trouxe. */
  const ready = React.useRef(brought === undefined ? undefined : chatId);
  React.useEffect(() => {
    if (!chatId) return;
    if (ready.current === chatId) return void (ready.current = undefined);
    ready.current = undefined;
    const stop = new AbortController();
    const turn = order.begin();
    const show = (fresh: OpenChat | null) => order.lands(chatId, turn) && setChats((all) => ({ ...all, [chatId]: fresh && mergeOpen(all[chatId], fresh) }));
    request(chatApi(chatId, officeId), {}, (r) => readJson<OpenChat>(r), stop.signal).then(
      (fresh) => {
        setClosed(null);
        setUnreadFrom({ id: chatId, message: firstUnread(fresh.messages, fresh.chat.unread) });
        show(fresh);
      },
      (error) => {
        if (stop.signal.aborted) return;
        if (error instanceof TransferError && error.status === 404) return void show(null);
        setClosed({ id: chatId, ...troubleOf(error) });
        // A próxima pergunta traz a conversa, mesmo sem novidade no escritório.
        pulse.current = undefined;
      },
    );
    return () => stop.abort();
  }, [chatId, officeId, attempt, order]);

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

  /** A mensagem que saiu entra na conversa; a lista vem logo depois da última. */
  const sent = React.useCallback(
    (id: string, message: MessageView, again: string | undefined, more: boolean) => {
      order.changed(id);
      change(id, (chat) => addSent(chat, message, again));
      if (!more) void read(false);
    },
    [order, change, read],
  );

  /** Alguém leu aqui: as não lidas somem para a equipe toda. */
  const markSeen = React.useCallback(
    async (id: string): Promise<void> => {
      await request(chatApi(id, officeId), { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ officeId }) }, (r) => readJson(r));
      order.changed(id);
      // Outra pode ter chegado enquanto esta ia: a próxima pergunta traz tudo.
      pulse.current = undefined;
      change(id, (chat) => ({ ...chat, chat: { ...chat.chat, unread: 0 } }));
      setShown((s) => ({ ...s, list: { ...s.list, rows: s.list.rows.map((r) => (r.id === id ? { ...r, unread: 0 } : r)) } }));
    },
    [officeId, order, change],
  );

  return {
    list: shown.list,
    /** A lista na tela ainda é a do filtro anterior. */
    late: shown.key !== key,
    more: rows < CHATS_IN_VIEWS ? () => setSize({ key, rows: Math.min(rows + CHAT_PAGE, CHATS_IN_VIEWS) }) : undefined,
    channels,
    home,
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
    markSeen,
  };
}

export type Chats = ReturnType<typeof useChats>;
