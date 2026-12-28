"use client";

/**
 * A pergunta em andamento no Assistente de IA (seção 8.7): manda, mostra a resposta conforme ela chega e, se a conexão
 * cair no meio, espera o servidor terminar. Mandar de novo depois de uma falha de rede não conta duas vezes.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { assistantTurnId, type AssistantLine, type TurnView } from "@/domain/partners/office-assistant";
import { readJsonLines } from "@/lib/ndjson";
import { useSendId } from "@/lib/use-send-id";

export interface Question {
  /** Ausente = conversa nova. */
  chatId?: string;
  /** Cliente de quem se fala: só na conversa nova. */
  clientId?: string;
  text: string;
  file?: PickedFile;
}

/** O arquivo escolhido, já pronto para ir. */
export interface PickedFile {
  data: File;
  /** Impressão digital, a mesma que o servidor calcula. Ausente = o navegador não calcula nesta conexão. */
  sha256?: string;
}

/** A pergunta feita agora, por cima do que o servidor já trouxe. */
export interface LiveQuestion {
  /** O mesmo id que ela tem no servidor. */
  id: string;
  /** Na conversa nova, só depois de recebida. */
  chatId?: string;
  /** Recebida: a resposta sai, mesmo que a tela feche. */
  received: boolean;
  question: string;
  file?: TurnView["file"];
  answer: string;
  /** O que está sendo pesquisado. */
  search?: string;
  /** Fechada: a resposta inteira, ou por que não houve uma. */
  turn?: TurnView;
  /** A conexão caiu depois de recebida: falta o servidor contar como terminou. */
  lost?: boolean;
}

const refusal = async (response: Response): Promise<string> => {
  // O tamanho a própria hospedagem recusa, sem o nosso texto.
  if (response.status === 413) return "O arquivo passou do tamanho permitido. Envie só as páginas da dúvida.";
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? "Não foi possível perguntar agora. Tente de novo.";
};

export interface AssistantEvents {
  received: (question: Question, chatId: string) => void;
  /** Não foi recebida: a pergunta continua no campo da conversa dela. */
  refused: (question: Question, message: string) => void;
  finished: (question: Question, chatId: string, turn: TurnView) => void;
}

export function useAssistant(officeId: string, on: AssistantEvents) {
  const router = useRouter();
  const sendId = useSendId();
  const [live, setLive] = React.useState<LiveQuestion | null>(null);
  const reading = React.useRef<AbortController>(null);
  // Sair da tela só para de ler: o servidor termina a resposta e grava.
  React.useEffect(() => () => reading.current?.abort(), []);

  const ask = async (q: Question) => {
    const code = sendId.idFor([officeId, q.chatId, q.clientId, q.text, q.file && [q.file.data.name, q.file.data.size, q.file.data.lastModified]]);
    const abort = new AbortController();
    reading.current = abort;
    const change = (next: (l: LiveQuestion) => Partial<LiveQuestion>) => setLive((l) => l && { ...l, ...next(l) });
    const refuse = (message: string) => {
      setLive(null);
      on.refused(q, message);
    };
    let chatId: string | undefined;
    let turn: TurnView | undefined;
    setLive({ id: assistantTurnId(officeId, code), chatId: q.chatId, received: false, question: q.text.trim(), file: q.file && { name: q.file.data.name, sha256: q.file.sha256 ?? "" }, answer: "" });
    try {
      const form = new FormData();
      form.set("dados", JSON.stringify({ officeId, code, chatId: q.chatId, clientId: q.clientId, question: q.text }));
      if (q.file) form.set("arquivo", q.file.data);
      const response = await fetch("/api/portal-contador/assistente", { method: "POST", body: form, signal: abort.signal });
      if (!response.ok || !response.body) return refuse(await refusal(response));
      for await (const line of readJsonLines<AssistantLine>(response.body)) {
        switch (line.kind) {
          case "inicio":
            chatId = line.chatId;
            sendId.sent();
            change(() => ({ chatId: line.chatId, received: true, question: line.question }));
            on.received(q, line.chatId);
            break;
          case "busca":
            change(() => ({ search: line.query }));
            break;
          case "texto":
            change((l) => ({ answer: l.answer + line.text, search: undefined }));
            break;
          case "fim":
            turn = line.turn;
        }
      }
    } catch {
      if (abort.signal.aborted) return;
    }
    if (!chatId) return refuse("Sem conexão com o servidor. A pergunta continua no campo: envie de novo.");
    if (turn && turn.status !== "respondendo") {
      change(() => ({ turn }));
      on.finished(q, chatId, turn);
    } else change(() => ({ lost: true }));
    router.refresh();
  };

  return { live, ask };
}
