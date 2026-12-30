"use client";

/**
 * O que está sendo escrito e o que está saindo nas conversas do WhatsApp, para o portal inteiro (seção 8.9). Fica no layout:
 * ir a outra tela não perde o texto nem para a mensagem, e a que não foi avisa onde a pessoa estiver.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { isNewVersionError } from "@/lib/version";
import type { MessageView } from "@/server/accountant-portal/chat";
import { useLeaveGuard } from "@/components/files/file-drop-zone";
import { CONNECTION_LOST, TransferError, readJson, request, sha256OfBlob, uploadPartsOnly } from "@/components/files/stored-file-transfer";
import { toast } from "@/components/ui/toast";
import { goTo, isOpenHere } from "./chat-context";
import { dropWriting, keepWriting, takeWriting } from "./chat-keep";
import { CHAT_API, CHAT_PATH, chatHref } from "./chat-path";
import { EMPTY_DRAFT, type Draft, type Outgoing } from "./chat-state";
import { createDrafts, createQueue, type Drafts, type Queue } from "./chat-writing";
import { callAction, type PortalAction } from "./use-run";

/** Uma mensagem chegou ao servidor. `again`: a que ela repete; `more`: outras desta conversa ainda estão saindo. */
export type SentListener = (chatId: string, message: MessageView, again: string | undefined, more: boolean) => void;

export interface ChatOutbox extends Pick<Queue, "send" | "retry" | "discard"> {
  /** As que ainda saem daqui, de todas as conversas, e as que não foram. */
  items: readonly Outgoing[];
  drafts: Drafts;
  /** Avisa de cada uma que chegou; devolve como parar. */
  watch: (listener: SentListener) => () => void;
  /** A conversa deixou de existir: o que se escrevia nela também. */
  forget: (chatId: string) => void;
}

const Context = React.createContext<ChatOutbox | null>(null);

export function useChatOutbox(): ChatOutbox {
  const outbox = React.useContext(Context);
  if (!outbox) throw new Error("Fora do Portal do Contador");
  return outbox;
}

export function useDraft(chatId: string): Draft {
  const { drafts } = useChatOutbox();
  return React.useSyncExternalStore(
    drafts.subscribe,
    () => drafts.get(chatId),
    () => EMPTY_DRAFT,
  );
}

const hasLocalFile = (d: Draft) => d.files.some((f) => !("id" in f));

export interface ChatOutboxProviderProps {
  officeId: string;
  userId: string;
  /** Guarda um recado interno. */
  note: PortalAction<MessageView>;
  children: React.ReactNode;
}

export function ChatOutboxProvider({ officeId, userId, note, children }: ChatOutboxProviderProps) {
  const router = useRouter();
  const [queue] = React.useState(createQueue);
  const [drafts] = React.useState(createDrafts);
  const listeners = React.useRef(new Set<SentListener>());
  // Estado do React, e não leitura direta da fila: a mensagem que sai dela e entra na conversa troca de lugar de uma vez só.
  const [items, setItems] = React.useState(queue.get);
  React.useEffect(() => queue.subscribe(() => setItems(queue.get())), [queue]);

  const tellFailure = (o: Outgoing) => {
    // Na conversa aberta, o motivo aparece na própria mensagem.
    if (isOpenHere(o.chatId)) return;
    const what = o.note ? `O recado sobre ${o.to} ${o.unsure ? "pode não ter sido guardado" : "não foi guardado"}.` : `A mensagem para ${o.to} ${o.unsure ? "pode não ter ido" : "não foi"}.`;
    const href = chatHref(o.chatId);
    toast.error(`${what} ${o.error}`, { action: { label: "Ver", onClick: () => (window.location.pathname === CHAT_PATH ? goTo(href) : router.push(href)) } });
  };
  const tellKept = React.useEffectEvent(tellFailure);
  React.useEffect(() => {
    queue.connect({
      upload: async (file, signal, onProgress) => {
        const start = { officeId, name: file.name, size: file.size, sha256: await sha256OfBlob(file) };
        return uploadPartsOnly(`${CHAT_API}/anexos`, file, start, { signal, release: true, onProgress: ({ done, total }) => onProgress(Math.round((done / total) * 100)) });
      },
      post: async (o) => {
        const { chatId, requestId } = o;
        if (o.note) {
          const result = await callAction(() => note({ officeId, chatId, requestId, text: o.text })).catch((error) => {
            // Aqui não cabe trocar a tela pela de erro: a pessoa pode estar no meio de outra coisa.
            throw new TransferError(isNewVersionError(error) ? "O portal foi atualizado. Recarregue a página e tente de novo." : "Sua sessão expirou. Entre de novo.");
          });
          if (!result.ok) throw new TransferError(result.error, result.error === CONNECTION_LOST);
          return result.data;
        }
        const content = o.again ? { again: o.again.id } : { text: o.template ? undefined : o.text, quoteId: o.quote?.id, uploadId: o.uploadId, driveFileId: o.drive?.id, templateId: o.template?.id, values: o.template?.values };
        const body = JSON.stringify({ officeId, requestId, ...content });
        return request(`${CHAT_API}/${encodeURIComponent(chatId)}`, { method: "POST", headers: { "content-type": "application/json" }, body }, (r) => readJson<MessageView>(r));
      },
      sent: (o, view, more) => {
        for (const listener of listeners.current) listener(o.chatId, view, o.again?.id, more);
      },
      failed: tellFailure,
    });
  });

  // O que não foi mandado espera na própria aba enquanto a página não está à vista: recarregar, ou o celular fechar a
  // página para poupar memória, não apaga nada.
  React.useEffect(() => {
    const who = { userId, officeId };
    const kept = takeWriting(who);
    if (kept) {
      drafts.restore(kept.drafts);
      queue.restore(kept.items);
      // Depois de a página montar: antes disso, ainda não há onde o aviso aparecer.
      setTimeout(() => kept.items.forEach((o) => tellKept(o)));
    }
    const keep = () => keepWriting(who, { drafts: [...drafts.all()], items: [...queue.get()] });
    const turn = () => (document.visibilityState === "visible" ? dropWriting(who) : keep());
    document.addEventListener("visibilitychange", turn);
    window.addEventListener("pagehide", keep);
    return () => {
      document.removeEventListener("visibilitychange", turn);
      window.removeEventListener("pagehide", keep);
      keep();
      queue.stop();
    };
  }, [userId, officeId, drafts, queue]);
  // Arquivo do computador não dá para guardar: aí o navegador pergunta antes de sair.
  const attached = React.useSyncExternalStore(
    drafts.subscribe,
    () => [...drafts.all().values()].some(hasLocalFile),
    () => false,
  );
  useLeaveGuard(attached || items.some((o) => o.state !== "falhou" || o.file));

  const outbox = React.useMemo<ChatOutbox>(
    () => ({
      items,
      drafts,
      send: queue.send,
      retry: queue.retry,
      discard: queue.discard,
      watch: (listener) => {
        listeners.current.add(listener);
        return () => void listeners.current.delete(listener);
      },
      forget: (chatId) => {
        drafts.drop(chatId);
        for (const o of queue.get()) if (o.chatId === chatId) queue.discard(o.requestId);
      },
    }),
    [items, drafts, queue],
  );
  return <Context.Provider value={outbox}>{children}</Context.Provider>;
}
