/**
 * Gravar áudio no navegador no formato do WhatsApp. O Chrome grava WebM, que a Meta recusa: o contêiner é trocado para
 * Ogg sem recodificar (src/domain/recorded-audio.ts). Firefox (Ogg) e Safari (MP4) já gravam no formato aceito.
 */
import { mimeBase } from "@/domain/whatsapp-media";
import { opusChannels, recordingFormat, recordingTarget, webmOpusToOgg } from "@/domain/recorded-audio";

const NOT_READY = "Não foi possível preparar o áudio. Grave de novo ou anexe um arquivo.";
const ONLY_MONO = "O WhatsApp só aceita áudio mono, e este microfone gravou em estéreo. Use outro microfone ou anexe um arquivo.";

function audioFileName(now: Date, ext: string): string {
  const d = (n: number) => String(n).padStart(2, "0");
  return `audio-${now.getFullYear()}-${d(now.getMonth() + 1)}-${d(now.getDate())}-${d(now.getHours())}${d(now.getMinutes())}${d(now.getSeconds())}.${ext}`;
}

export async function recordedFile(blob: Blob, recordedMime: string, now = new Date()): Promise<{ file: File } | { error: string }> {
  const target = recordingTarget(recordedMime);
  if (!target) return { error: NOT_READY };
  try {
    const raw = new Uint8Array(await blob.arrayBuffer());
    const bytes = target === "ogg" ? webmOpusToOgg(raw) : raw;
    const type = target === "ogg" ? "audio/ogg" : mimeBase(recordedMime);
    // A Meta só aceita Ogg/Opus mono. Pedir um canal ao microfone costuma bastar, mas o navegador pode ignorar.
    if (type === "audio/ogg" && opusChannels(bytes) !== 1) return { error: ONLY_MONO };
    return { file: new File([bytes], audioFileName(now, type === "audio/ogg" ? "ogg" : "m4a"), { type }) };
  } catch {
    return { error: NOT_READY };
  }
}

export interface Recording {
  mime: string;
  stop: () => Promise<Blob>;
  cancel: () => void;
}

export type RecordingFailure = "sem-suporte" | "sem-permissao" | "sem-microfone";

/** Liga o microfone e grava. O microfone é solto ao parar, cancelar ou falhar. */
export async function startRecording(): Promise<Recording | { failure: RecordingFailure }> {
  if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) return { failure: "sem-suporte" };
  const mime = recordingFormat((t) => MediaRecorder.isTypeSupported(t));
  if (!mime) return { failure: "sem-suporte" };
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  } catch (error) {
    return { failure: error instanceof DOMException && error.name === "NotFoundError" ? "sem-microfone" : "sem-permissao" };
  }
  const release = () => stream.getTracks().forEach((t) => t.stop());
  const parts: Blob[] = [];
  let recorder: MediaRecorder;
  let stopped: Promise<void>;
  try {
    recorder = new MediaRecorder(stream, { mimeType: mime });
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) parts.push(e.data);
    };
    stopped = new Promise((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.start(1000);
  } catch {
    release();
    return { failure: "sem-suporte" };
  }
  const halt = () => {
    if (recorder.state !== "inactive") recorder.stop();
  };
  return {
    mime: recorder.mimeType || mime,
    stop: async () => {
      halt();
      await stopped;
      release();
      return new Blob(parts, { type: recorder.mimeType || mime });
    },
    cancel: () => {
      halt();
      release();
    },
  };
}
