"use client";

/**
 * As mensagens que saem da tela de conversas (seção 8.9). Cada uma leva o id do clique: sem internet, ela tenta de novo
 * sozinha, e nunca chega duas vezes. As de uma conversa saem na ordem; um arquivo grande não segura o texto escrito depois.
 */
import * as React from "react";
import { useLeaveGuard } from "@/components/files/file-drop-zone";
import { CONNECTION_LOST, TransferError, readJson, request, sha256OfBlob, uploadPartsOnly } from "@/components/files/stored-file-transfer";
import type { MessageView } from "@/server/accountant-portal/chat";
import { CHAT_API } from "./chat-path";
import type { NewMessage, Outgoing } from "./chat-state";
import { callAction, useRaise, type PortalAction } from "./use-run";

/** Por quanto tempo insistir quando a internet falha, e o maior intervalo entre uma tentativa e outra. */
const INSIST_MS = 2 * 60_000;
const MAX_PAUSE_MS = 10_000;

async function insist<T>(run: () => Promise<T>): Promise<T> {
  const until = Date.now() + INSIST_MS;
  for (let pause = 1_000; ; pause = Math.min(pause * 2, MAX_PAUSE_MS)) {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof TransferError) || !error.retryable || Date.now() + pause > until) throw error;
    }
    await new Promise((done) => setTimeout(done, pause));
  }
}

export interface OutboxOptions {
  officeId: string;
  /** Guarda um recado interno. */
  note?: PortalAction<MessageView>;
  /** Avisa que uma mensagem está indo para o servidor; devolve como avisar que foi. */
  hold: (chatId: string) => () => void;
  sent: (chatId: string, message: MessageView, again?: string) => void;
  failed: (message: Outgoing, reason: string) => void;
}

export function useOutbox(options: OutboxOptions) {
  const [items, setItems] = React.useState<readonly Outgoing[]>([]);
  const now = React.useRef(options);
  React.useEffect(() => {
    now.current = options;
  });
  /** A fila de cada conversa: uma de textos e outra de arquivos. */
  const lines = React.useRef(new Map<string, Promise<void>>());
  const stops = React.useRef(new Map<string, AbortController>());
  const raise = useRaise();
  useLeaveGuard(items.some((o) => o.state !== "falhou"));

  const patch = (requestId: string, change: Partial<Outgoing>) => setItems((all) => all.map((o) => (o.requestId === requestId ? { ...o, ...change } : o)));
  const drop = (requestId: string) => setItems((all) => all.filter((o) => o.requestId !== requestId));

  const upload = async (o: Outgoing, file: File, signal: AbortSignal): Promise<string> => {
    patch(o.requestId, { state: "subindo", progress: 0 });
    const start = { officeId: options.officeId, name: file.name, size: file.size, sha256: await sha256OfBlob(file) };
    const id = await uploadPartsOnly(`${CHAT_API}/anexos`, file, start, { signal, release: true, onProgress: ({ done, total }) => patch(o.requestId, { progress: Math.round((done / total) * 100) }) });
    patch(o.requestId, { uploadId: id });
    return id;
  };

  const deliver = async (o: Outgoing, signal: AbortSignal): Promise<MessageView> => {
    const { officeId, note, hold } = now.current;
    const uploadId = o.uploadId ?? (o.file && (await upload(o, o.file, signal)));
    patch(o.requestId, { state: "saindo", progress: undefined });
    const landed = hold(o.chatId);
    try {
      if (o.note) {
        return await insist(async () => {
          const result = await callAction(() => note!({ officeId, chatId: o.chatId, requestId: o.requestId, text: o.text }));
          if (!result.ok) throw new TransferError(result.error, result.error === CONNECTION_LOST);
          return result.data;
        });
      }
      const content = o.again ? { again: o.again.id } : { text: o.template ? undefined : o.text, quoteId: o.quote?.id, uploadId, driveFileId: o.drive?.id, templateId: o.template?.id, values: o.template?.values };
      const body = JSON.stringify({ officeId, requestId: o.requestId, ...content });
      return await insist(() => request(`${CHAT_API}/${encodeURIComponent(o.chatId)}`, { method: "POST", headers: { "content-type": "application/json" }, body }, (r) => readJson<MessageView>(r)));
    } finally {
      landed();
    }
  };

  const run = async (o: Outgoing, stop: AbortController): Promise<void> => {
    if (stop.signal.aborted) return;
    try {
      const message = await deliver(o, stop.signal);
      now.current.sent(o.chatId, message, o.again?.id);
      drop(o.requestId);
    } catch (error) {
      if (stop.signal.aborted) return;
      // Versão nova do portal, ou sessão encerrada: a tela de erro e o Next sabem o que fazer.
      if (!(error instanceof TransferError)) raise(error);
      const reason = error instanceof TransferError ? error.message : "Não foi possível mandar a mensagem.";
      patch(o.requestId, { state: "falhou", progress: undefined, error: reason });
      now.current.failed(o, reason);
    } finally {
      stops.current.delete(o.requestId);
    }
  };

  const enqueue = (o: Outgoing) => {
    const line = `${o.chatId}/${o.file || o.drive ? "arquivos" : "textos"}`;
    const stop = new AbortController();
    stops.current.set(o.requestId, stop);
    lines.current.set(
      line,
      (lines.current.get(line) ?? Promise.resolve()).then(() => run(o, stop)),
    );
  };

  return {
    items,
    send: (chatId: string, messages: readonly NewMessage[]) => {
      const at = Date.now();
      const list = messages.map((m, i): Outgoing => ({ ...m, chatId, requestId: crypto.randomUUID(), at: new Date(at + i).toISOString(), state: "espera" }));
      setItems((all) => [...all, ...list]);
      list.forEach(enqueue);
    },
    retry: (requestId: string) => {
      const found = items.find((o) => o.requestId === requestId);
      if (!found) return;
      const again: Outgoing = { ...found, state: "espera", error: undefined };
      patch(requestId, again);
      enqueue(again);
    },
    /** Desiste: a que está subindo para, a que não foi some. A que já está saindo não volta. */
    discard: (requestId: string) => {
      stops.current.get(requestId)?.abort();
      drop(requestId);
    },
  };
}

export type Outbox = ReturnType<typeof useOutbox>;
