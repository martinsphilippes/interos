"use client";

import * as React from "react";
import { Check, Mic, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { recordedFile, startRecording, type Recording, type RecordingFailure } from "./audio-recording";

/** Limite de uma gravação. */
const MAX_MS = 10 * 60_000;

const FAILURE: Record<RecordingFailure, string> = {
  "sem-suporte": "Este navegador não grava áudio. Use o Chrome, o Edge, o Firefox ou o Safari.",
  "sem-permissao": "O navegador não deu acesso ao microfone. Libere o microfone para este site.",
  "sem-microfone": "Nenhum microfone encontrado neste aparelho.",
};
const FAILED = "Não foi possível gravar o áudio. Tente de novo ou anexe um arquivo.";

function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Botão de gravar áudio: grava, para e entrega o arquivo pronto, que o campo de resposta mostra antes de enviar. */
export function AudioRecorder({ disabled, onReady, onError, onBusy }: { disabled?: boolean; onReady: (file: File) => void; onError: (message: string) => void; onBusy: (busy: boolean) => void }) {
  const [state, setState] = React.useState<"parado" | "iniciando" | "gravando" | "preparando">("parado");
  const [elapsed, setElapsed] = React.useState(0);
  const recording = React.useRef<Recording | null>(null);
  const timer = React.useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  // Trava síncrona: o estado só muda na próxima renderização e o segundo clique chegaria antes.
  const busy = React.useRef(false);
  const mounted = React.useRef(true);
  const tell = React.useRef(onBusy);
  React.useEffect(() => {
    tell.current = onBusy;
  });

  // Saiu da tela gravando: solta o microfone, e o campo de resposta, que esconde o resto enquanto grava, volta ao normal.
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearInterval(timer.current);
      recording.current?.cancel();
      recording.current = null;
      if (busy.current) tell.current(false);
    };
  }, []);

  const settle = () => {
    busy.current = false;
    if (!mounted.current) return;
    setState("parado");
    onBusy(false);
  };

  const finish = async () => {
    const current = recording.current;
    if (!current) return;
    recording.current = null;
    clearInterval(timer.current);
    setState("preparando");
    try {
      const result = await recordedFile(await current.stop(), current.mime);
      if (!mounted.current) return;
      if ("file" in result) onReady(result.file);
      else onError(result.error);
    } catch {
      if (mounted.current) onError(FAILED);
    } finally {
      settle();
    }
  };

  const start = async () => {
    if (busy.current) return;
    busy.current = true;
    setState("iniciando");
    onBusy(true);
    const result = await startRecording().catch(() => null);
    // Saiu da tela enquanto o navegador pedia o microfone: ninguém mais pararia esta gravação.
    if (!mounted.current) {
      if (result && !("failure" in result)) result.cancel();
      return;
    }
    if (!result || "failure" in result) {
      onError(result ? FAILURE[result.failure] : FAILED);
      return settle();
    }
    recording.current = result;
    const began = Date.now();
    setElapsed(0);
    setState("gravando");
    timer.current = setInterval(() => {
      const passed = Date.now() - began;
      setElapsed(passed);
      if (passed >= MAX_MS) void finish();
    }, 500);
  };

  const discard = () => {
    if (!recording.current) return;
    clearInterval(timer.current);
    recording.current.cancel();
    recording.current = null;
    settle();
  };

  if (state === "parado" || state === "iniciando") {
    return (
      <Button type="button" size="icon" variant="ghost" onClick={() => void start()} disabled={disabled || state === "iniciando"} aria-label="Gravar áudio" title="Gravar áudio" className="size-11 md:size-8">
        <Mic />
      </Button>
    );
  }
  return (
    <div className="flex items-center gap-1 rounded-lg bg-danger-soft px-2 text-xs text-danger-fg">
      <span className="size-2 animate-pulse rounded-full bg-danger" aria-hidden />
      <span className="px-1 tabular-nums">{state === "preparando" ? "Preparando…" : `Gravando ${clock(elapsed)}`}</span>
      <Button type="button" size="icon" variant="ghost" onClick={discard} disabled={state !== "gravando"} aria-label="Descartar gravação" title="Descartar" className="size-11 md:size-8">
        <X />
      </Button>
      <Button type="button" size="icon" variant="ghost" onClick={() => void finish()} disabled={state !== "gravando"} aria-label="Parar e anexar" title="Parar e anexar" className="size-11 md:size-8">
        <Check />
      </Button>
    </div>
  );
}
