/**
 * ConnectInter (seção 8.9): o que está sendo escrito em cada conversa e a fila do que está saindo. Cada mensagem leva o id
 * do clique: sem internet, ela tenta de novo sozinha, e nunca chega duas vezes. As de uma conversa saem na ordem; um arquivo
 * grande não segura o texto escrito depois. Fica fora do React de propósito: continua quando a página muda.
 */
import { createStore } from "@/lib/store";
import { TransferError } from "@/components/files/stored-file-transfer";
import type { MessageView } from "@/server/accountant-portal/chat";
import { EMPTY_DRAFT, isBlank, type Draft, type NewMessage, type Outgoing } from "./chat-state";

export function createDrafts() {
  const all = createStore<ReadonlyMap<string, Draft>>(new Map());
  const put = (chatId: string, draft: Draft) => {
    const next = new Map(all.get());
    if (isBlank(draft)) next.delete(chatId);
    else next.set(chatId, draft);
    all.set(next);
  };
  const get = (chatId: string): Draft => all.get().get(chatId) ?? EMPTY_DRAFT;
  return {
    all: all.get,
    get,
    subscribe: all.subscribe,
    change: (chatId: string, patch: Partial<Draft>) => put(chatId, { ...get(chatId), ...patch }),
    drop: (chatId: string) => put(chatId, EMPTY_DRAFT),
    /** Os que ficaram guardados. O que já se escreveu depois vale mais. */
    restore: (kept: readonly (readonly [string, Draft])[]) => all.set(new Map([...kept, ...all.get()])),
  };
}

export type Drafts = ReturnType<typeof createDrafts>;

/** Por quanto tempo insistir quando a internet falha, e o maior intervalo entre uma tentativa e outra. */
const INSIST_MS = 2 * 60_000;
const MAX_PAUSE_MS = 10_000;
/** O mais que uma tentativa conta nesse tempo: se durou além disso, o celular dormiu no meio dela. */
const MAX_TRY_MS = 30_000;

/** Repete enquanto a internet falha. O tempo com o celular dormindo não conta: ao acordar, ele ainda insiste. */
export async function insist<T>(run: () => Promise<T>): Promise<T> {
  let spent = 0;
  for (let pause = 1_000; ; pause = Math.min(pause * 2, MAX_PAUSE_MS)) {
    const began = Date.now();
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof TransferError) || !error.retryable || spent >= INSIST_MS) throw error;
    }
    spent += Math.min(Date.now() - began, MAX_TRY_MS) + pause;
    await new Promise((done) => setTimeout(done, pause));
  }
}

/** Como a fila fala com o servidor e com a tela. */
export interface QueueWire {
  /** Sobe o arquivo do computador; devolve o código dele. */
  upload: (file: File, signal: AbortSignal, onProgress: (percent: number) => void) => Promise<string>;
  /** Manda a mensagem, ou guarda o recado. Falha com `TransferError`. */
  post: (o: Outgoing) => Promise<MessageView>;
  /** `more`: outras desta conversa ainda estão saindo. */
  sent: (o: Outgoing, view: MessageView, more: boolean) => void;
  /** Com o motivo em `error`. */
  failed: (o: Outgoing) => void;
}

export function createQueue() {
  const items = createStore<readonly Outgoing[]>([]);
  let wire: QueueWire;
  /** A fila de cada conversa: uma de textos e outra de arquivos. */
  const lines = new Map<string, Promise<void>>();
  const stops = new Map<string, AbortController>();

  const patch = (requestId: string, change: Partial<Outgoing>) => items.set(items.get().map((o) => (o.requestId === requestId ? { ...o, ...change } : o)));
  const drop = (requestId: string) => items.set(items.get().filter((o) => o.requestId !== requestId));

  const run = async (o: Outgoing, { signal }: AbortController): Promise<void> => {
    let leaving = false;
    try {
      let { uploadId } = o;
      if (o.file && !uploadId && !signal.aborted) {
        patch(o.requestId, { state: "subindo", progress: 0 });
        uploadId = await wire.upload(o.file, signal, (progress) => patch(o.requestId, { progress }));
      }
      if (signal.aborted) return;
      leaving = true;
      patch(o.requestId, { state: "saindo", progress: undefined, uploadId });
      const view = await insist(() => wire.post({ ...o, uploadId }));
      wire.sent(
        o,
        view,
        items.get().some((x) => x.chatId === o.chatId && x.requestId !== o.requestId && x.state !== "falhou"),
      );
      drop(o.requestId);
    } catch (error) {
      if (signal.aborted) return;
      const known = error instanceof TransferError ? error : new TransferError("Algo deu errado neste navegador. Tente de novo.");
      const failed: Partial<Outgoing> = { state: "falhou", progress: undefined, error: known.message, unsure: (leaving && known.retryable) || undefined };
      patch(o.requestId, failed);
      wire.failed({ ...o, ...failed });
    } finally {
      stops.delete(o.requestId);
    }
  };

  const enqueue = (o: Outgoing) => {
    const line = `${o.chatId}/${o.file || o.drive ? "arquivos" : "textos"}`;
    const stop = new AbortController();
    stops.set(o.requestId, stop);
    lines.set(
      line,
      (lines.get(line) ?? Promise.resolve()).then(() => run(o, stop)),
    );
  };

  /** Desiste: a que está subindo para, a que não foi some. A que já está saindo não volta. */
  const discard = (requestId: string) => {
    stops.get(requestId)?.abort();
    drop(requestId);
  };

  return {
    get: items.get,
    subscribe: items.subscribe,
    /** Antes da primeira mensagem, e a cada mudança. */
    connect: (next: QueueWire) => {
      wire = next;
    },
    send: (to: { id: string; name: string }, messages: readonly NewMessage[]) => {
      const at = Date.now();
      const added = messages.map((m, i): Outgoing => ({ ...m, chatId: to.id, to: to.name, requestId: crypto.randomUUID(), at: new Date(at + i).toISOString(), state: "espera" }));
      items.set([...items.get(), ...added]);
      added.forEach(enqueue);
    },
    retry: (requestId: string) => {
      const found = items.get().find((o) => o.requestId === requestId);
      if (found?.state !== "falhou") return;
      const again: Outgoing = { ...found, state: "espera", error: undefined, unsure: undefined };
      patch(requestId, again);
      enqueue(again);
    },
    discard,
    /** As que ficaram guardadas. */
    restore: (kept: readonly Outgoing[]) => {
      const here = new Set(items.get().map((o) => o.requestId));
      items.set([...kept.filter((o) => !here.has(o.requestId)), ...items.get()]);
    },
    stop: () => {
      for (const stop of stops.values()) stop.abort();
    },
  };
}

export type Queue = ReturnType<typeof createQueue>;
