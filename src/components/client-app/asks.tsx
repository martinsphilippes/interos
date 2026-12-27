"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileX2, PencilLine, SendHorizontal } from "lucide-react";
import { appPath } from "@/domain/partners/client-app";
import { MAX_ASK_ANSWER } from "@/domain/partners/client-app-asks";
import { answerAskAction } from "@/server/client-app/actions";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { attempt } from "./attempt";
import { FilePicker, pickedText, useOutbox } from "./outbox";
import { Note, Panel, Problem, appButton, appField, appSelect } from "./ui";

const filesText = (n: number) => (n === 1 ? "1 arquivo" : `${n} arquivos`);

export interface AskReplyProps {
  slug: string;
  id: string;
  /** Nome que as fotos ganham. */
  fileName: string;
  open: boolean;
  /** O próximo pedido em aberto: quem está mandando costuma mandar tudo de uma vez. */
  next?: { id: string; name: string };
}

type Mode = "arquivos" | "escrever" | "nao_tenho";

/** Responder um pedido: com arquivo, por escrito ou dizendo que não tem. */
export function AskReply({ slug, id, fileName, open, next }: AskReplyProps) {
  const router = useRouter();
  const box = useOutbox(slug);
  const [mode, setMode] = React.useState<Mode>("arquivos");
  const [text, setText] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const [done, setDone] = React.useState<string | null>(null);
  const [more, setMore] = React.useState(false);

  const finish = (message: string) => {
    setDone(message);
    setMore(false);
    setMode("arquivos");
    setText("");
    box.clear();
    router.refresh();
  };
  const sendFiles = async () => {
    setError(null);
    const sent = await box.send({ askId: id }, fileName);
    if (sent) finish(sent.length === 1 ? "Arquivo recebido. O escritório já foi avisado." : `${filesText(sent.length)} recebidos. O escritório já foi avisado.`);
    else router.refresh();
  };
  const answer = async (value: { kind: "escrever"; text: string } | { kind: "nao_tenho"; reason?: string }) => {
    setPending(true);
    setError(null);
    const r = await attempt(answerAskAction(slug, id, value));
    setPending(false);
    if (r.ok) finish("Resposta enviada ao escritório.");
    else setError(r.error);
  };

  if (!more && (done || !open))
    return (
      <div className="flex flex-col gap-3">
        {done ? (
          <Note tone="success" icon={<CheckCircle2 aria-hidden />} role="status">
            {done}
          </Note>
        ) : null}
        {next ? (
          <Link href={appPath(slug, `/enviar/${next.id}`)} className={appButton()}>
            Próximo: {next.name}
          </Link>
        ) : null}
        <button type="button" className={appButton("outline")} onClick={() => setMore(true)}>
          Mandar mais alguma coisa neste pedido
        </button>
      </div>
    );

  const waiting = box.items.length;
  return (
    <div className="flex flex-col gap-4">
      {mode === "arquivos" ? (
        <>
          <FilePicker box={box} />
          {waiting && box.progress === null ? (
            <button type="button" className={appButton("primary", "min-h-14 text-lg")} onClick={() => void sendFiles()}>
              <SendHorizontal /> Enviar {pickedText(box)}
            </button>
          ) : null}
          {!waiting ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" className={appButton("outline")} onClick={() => setMode("escrever")}>
                <PencilLine /> Responder por escrito
              </button>
              {open ? (
                <button type="button" className={appButton("outline")} onClick={() => setMode("nao_tenho")}>
                  <FileX2 /> Não tenho este documento
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : (
        <Panel className="p-4">
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void answer(mode === "escrever" ? { kind: "escrever", text } : { kind: "nao_tenho", reason: text || undefined });
            }}
          >
            <Label htmlFor="resposta" className="text-base">
              {mode === "escrever" ? "Sua resposta" : "Por quê? (opcional)"}
            </Label>
            <Textarea
              id="resposta"
              autoFocus
              required={mode === "escrever"}
              maxLength={mode === "escrever" ? MAX_ASK_ANSWER : 300}
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="min-h-28 rounded-xl bg-surface text-base"
              placeholder={mode === "escrever" ? "Ex.: vendi R$ 5.000 no mês, tudo no Pix." : "Ex.: a empresa ficou parada neste mês."}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className={appButton("outline")}
                disabled={pending}
                onClick={() => {
                  setMode("arquivos");
                  setText("");
                  setError(null);
                }}
              >
                Voltar
              </button>
              <button type="submit" className={appButton()} disabled={pending}>
                {pending ? "Enviando…" : mode === "escrever" ? "Enviar" : "Não tenho"}
              </button>
            </div>
          </form>
        </Panel>
      )}
      <Problem message={error} />
    </div>
  );
}

/** Mandar algo que ninguém pediu. */
export function LooseSend({ slug, clients }: { slug: string; clients: { id: string; name: string }[] }) {
  const router = useRouter();
  const box = useOutbox(slug);
  const [clientId, setClientId] = React.useState(clients.length === 1 ? clients[0].id : "");
  const [about, setAbout] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const ids = React.useId();

  const send = async () => {
    setError(null);
    if (!clientId) return setError("Escolha de qual empresa são os arquivos.");
    const sent = await box.send({ clientId }, fileNameOf(about) || "Foto");
    router.refresh();
    if (!sent) return;
    setDone(`${sent.length === 1 ? "Arquivo recebido" : `${filesText(sent.length)} recebidos`}. O escritório já foi avisado.`);
    setAbout("");
    box.clear();
  };
  return (
    <div className="flex flex-col gap-3">
      {done && !box.items.length ? (
        <Note tone="success" icon={<CheckCircle2 aria-hidden />} role="status">
          {done}
        </Note>
      ) : null}
      <FilePicker box={box} />
      {box.items.length ? (
        <Panel className="flex flex-col gap-4 p-4">
          {clients.length > 1 ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}e`} className="text-base">
                De qual empresa?
              </Label>
              <Select id={`${ids}e`} className={appSelect} value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Escolha" options={clients.map((c) => ({ value: c.id, label: c.name }))} disabled={box.progress !== null} />
            </div>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${ids}o`} className="text-base">
              O que é? (opcional)
            </Label>
            <Input id={`${ids}o`} className={appField} value={about} maxLength={80} onChange={(e) => setAbout(e.target.value)} placeholder="Ex.: recibo do aluguel de novembro" disabled={box.progress !== null} />
          </div>
          <Problem message={error} />
          {box.progress === null ? (
            <button type="button" className={appButton("primary", "min-h-14 text-lg")} onClick={() => void send()}>
              <SendHorizontal /> Enviar {pickedText(box)}
            </button>
          ) : null}
        </Panel>
      ) : null}
    </div>
  );
}

/** O que a pessoa escreveu vira o nome das fotos, sem o que o nome de um arquivo não aceita. */
const fileNameOf = (text: string) => text.replace(/(?<=\d)\/(?=\d)/g, "-").replace(/[\\/:*?"<>|\s]+/g, " ").trim();
