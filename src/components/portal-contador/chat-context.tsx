"use client";

/** O que as peças da tela de conversas dividem: quem está usando, o cadastro do escritório, as ações e o relógio. */
import * as React from "react";
import type { ChannelOption, ChatFileView, ChatHome } from "@/server/accountant-portal/chat";
import { CHAT_PATH } from "./chat-path";
import type { PortalAction } from "./use-run";

/** Ausente = esta pessoa não pode, ou o módulo está desligado. */
export interface ChatActions {
  open?: PortalAction<{ id: string }>;
  change?: PortalAction;
  /** Guarda no DriveInter. */
  keep?: PortalAction<{ id: string }>;
  /** Cria tarefa no TaskInter. */
  task?: PortalAction;
  /** Daqui para baixo, só o responsável. */
  restrict?: PortalAction;
  remove?: PortalAction<{ messages: number }>;
  reveal?: PortalAction<{ text: string; file?: ChatFileView }>;
}

export interface ChatScreen {
  officeId: string;
  home: ChatHome;
  channels: readonly ChannelOption[];
  actions: ChatActions;
  /** Anda de meio em meio minuto: espera e prazo de resposta se atualizam sozinhos. */
  now: Date;
  /** Como a pessoa se chama para o cliente. */
  myName: string;
  /** Nome de quem atende; "Você" para quem está usando. */
  nameOf: (personId: string | undefined) => string | undefined;
  /** Busca de novo a lista e a conversa aberta. */
  reload: () => Promise<void>;
}

const Screen = React.createContext<ChatScreen | null>(null);
export const ChatScreenProvider = Screen.Provider;

export function useChatScreen(): ChatScreen {
  const screen = React.useContext(Screen);
  if (!screen) throw new Error("Fora da tela de conversas");
  return screen;
}

export function useNow(start: number): Date {
  const [at, setAt] = React.useState(start);
  React.useEffect(() => {
    const tick = () => setAt(Date.now());
    // Logo ao abrir também: o Voltar do navegador devolve a página com a hora em que ela veio do servidor.
    const first = setTimeout(tick);
    const timer = setInterval(tick, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
  return React.useMemo(() => new Date(at), [at]);
}

/** Troca o endereço sem recarregar: a tela já está aberta, e o Voltar do navegador (e o do celular) desfaz. */
export const goTo = (href: string): void => window.history.pushState(null, "", href);

/** É a conversa aberta na tela agora? Quem termina depois pergunta antes de mexer no endereço. */
export const isOpenHere = (chatId: string): boolean => window.location.pathname === CHAT_PATH && new URLSearchParams(window.location.search).get("conversa") === chatId;

/** Link para outra parte desta mesma tela. Com Ctrl ou o botão do meio, abre outra aba, como qualquer link. */
export function ScreenLink({ href, onClick, ...props }: React.ComponentPropsWithoutRef<"a"> & { href: string }) {
  return (
    <a
      {...props}
      href={href}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        goTo(href);
      }}
    />
  );
}
