/**
 * XMLInter (seção 8.8): uma importação, do que foi solto até o resumo. Fica fora do React de propósito: continua quando a
 * página muda, e quem a mostra só lê a etapa.
 */
import { MAX_PROBLEMS } from "@/domain/partners/xml-import";
import type { XmlImportRow } from "@/server/accountant-portal/xml";
import { createStore } from "@/lib/store";
import { CONNECTION_LOST, TransferError } from "@/components/files/stored-file-transfer";
import { collectXmls, sendXmls, type PickFiles, type XmlBatch, type XmlLeftOut, type XmlSent } from "./xml-send";

/** Como terminou. */
export interface XmlEnd extends XmlSent {
  /** Ausente: nada saiu daqui, ou o resumo não voltou. */
  result?: XmlImportRow;
  left: XmlLeftOut;
}

export type XmlStage =
  | { kind: "lendo"; found: number }
  | { kind: "enviando" | "encerrando"; done: number; total: number }
  /** Nada passa: espera a pessoa decidir. `ending`: tudo o que ia já foi, e falta encerrar. `alone`: tenta de novo sozinha. */
  | { kind: "caiu"; done: number; total: number; message: string; ending: boolean; alone: boolean }
  | ({ kind: "pronto" } & XmlEnd);

/** O que o navegador conta ao encerrar. */
export interface XmlFinish extends XmlLeftOut {
  /** Parou antes do fim: arquivos que deviam ter chegado. */
  expected?: number;
}

export interface XmlImportSource {
  pick: PickFiles;
  /** Um lote. Falha com `TransferError`; o mesmo lote pode ser mandado de novo. */
  send: (code: string, batch: XmlBatch, signal: AbortSignal) => Promise<unknown>;
  /** Falha com `TransferError`; encerrar de novo devolve o mesmo resultado. */
  finish: (code: string, end: XmlFinish) => Promise<XmlImportRow>;
}

/** Sem resposta, tenta de novo sozinha: quem solta uma pasta grande sai de perto do computador. */
export const AGAIN_MS = 30_000;
/** A etapa que acabou de aparecer não atende cliques: o segundo de um duplo clique cairia no botão que tomou o lugar do outro. */
export const CLICK_MS = 500;

export function createXmlImport() {
  const stage = createStore<XmlStage | null>(null);
  let abort = new AbortController();
  let answer: (again: boolean) => void = () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shownAt = 0;

  const show = (next: XmlStage | null) => {
    if (next?.kind !== stage.get()?.kind) shownAt = Date.now();
    clearTimeout(timer);
    answer = () => undefined;
    stage.set(next);
  };
  const ask = (at: Omit<Extract<XmlStage, { kind: "caiu" }>, "kind">, reply: (again: boolean) => void) => {
    show({ kind: "caiu", ...at });
    answer = reply;
    if (at.alone) timer = setTimeout(() => reply(true), AGAIN_MS);
  };

  /** Verdadeiro: algo pode ter chegado ao servidor. */
  const run = async ({ pick, send, finish }: XmlImportSource, left: XmlLeftOut): Promise<boolean> => {
    const { signal } = (abort = new AbortController());
    show({ kind: "lendo", found: 0 });
    const sources = await collectXmls(await pick(left, signal), left, { signal, onFound: (found) => signal.aborted || show({ kind: "lendo", found }) });
    if (signal.aborted) return false;
    const total = sources.length;
    const code = crypto.randomUUID();
    let done = 0;
    const move = (kind: "enviando" | "encerrando") => show({ kind, done, total });
    if (total) move("enviando");
    const end: XmlEnd = {
      ...(await sendXmls(sources, left, {
        abort,
        send: (batch) => send(code, batch, signal),
        onProgress: (files) => {
          done = files;
          move("enviando");
        },
        ask: (message, reply) =>
          ask({ done, total, message, ending: false, alone: true }, (again) => {
            move("enviando");
            reply(again);
          }),
      })),
      left,
    };
    const { sent, missing, tried, stopped } = end;
    // Mesmo sem confirmação nenhuma, um lote pode ter chegado: quem sabe é o servidor, e encerrar fecha a porta para ele.
    for (let again = tried; again; ) {
      move("encerrando");
      try {
        end.result = await finish(code, { ...left, problems: left.problems.slice(0, MAX_PROBLEMS), expected: stopped === undefined ? undefined : sent + missing });
        break;
      } catch (error) {
        const { message, retryable } = error instanceof TransferError ? error : new TransferError(CONNECTION_LOST, true);
        again = await new Promise<boolean>((resolve) => ask({ done, total, message, ending: true, alone: retryable }, resolve));
      }
    }
    show({ kind: "pronto", ...end });
    return tried;
  };

  const busy = () => stage.get() !== null && stage.get()?.kind !== "pronto";
  /** Só o que a pessoa clicou depois de ver a etapa. */
  const seen = (act: () => void) => (Date.now() - shownAt < CLICK_MS ? undefined : act());
  return {
    get: stage.get,
    subscribe: stage.subscribe,
    /** Uma por vez. Termina com o resumo na tela; verdadeiro: algo pode ter chegado ao servidor. */
    start: async (source: XmlImportSource): Promise<boolean> => {
      if (busy()) return false;
      const left: XmlLeftOut = { skipped: 0, refused: 0, problems: [] };
      try {
        return await run(source, left);
      } catch (error) {
        console.error("[xmlinter] a importação parou", error);
        show({ kind: "pronto", sent: 0, missing: 0, tried: true, stopped: "Algo deu errado neste navegador. Recarregue a página e importe de novo.", left });
        return true;
      }
    },
    /** Para a busca ou o envio. */
    stop: () =>
      seen(() => {
        abort.abort();
        if (stage.get()?.kind === "lendo") show(null);
      }),
    /** Responde à etapa "caiu". */
    answer: (again: boolean) => seen(() => answer(again)),
    close: () => seen(() => (busy() ? undefined : show(null))),
  };
}

export type XmlImportRun = ReturnType<typeof createXmlImport>;
