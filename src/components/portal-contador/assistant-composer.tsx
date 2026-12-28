"use client";

/** Campo de pergunta do Assistente de IA: texto, um arquivo e, na conversa nova, o cliente de quem se fala. */
import * as React from "react";
import { ArrowUp, Paperclip, X } from "lucide-react";
import { ASSISTANT_FILE_ACCEPT, ASSISTANT_FILE_WEIGHT, ASSISTANT_MAX_QUESTION, assistantFileKind, assistantFileProblem } from "@/domain/partners/office-assistant";
import { formatBytes } from "@/domain/stored-files";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useFileDrop } from "@/components/files/file-drop-zone";
import { normalizePickedFile, sha256OfBlob, shrinkPhoto } from "@/components/files/stored-file-transfer";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/form-error";
import { Spinner } from "@/components/ui/spinner";
import { ClientSelect, type ClientSelectOption } from "./client-select";
import type { PickedFile } from "./use-assistant";

/** O que ainda não foi enviado numa conversa: trocar de conversa não leva nada de uma para a outra. */
export interface Draft {
  text: string;
  /** Cliente de quem se fala: só na conversa nova. */
  clientId: string;
  file?: PickedFile;
  /** O arquivo escolhido que ainda não ficou pronto (a foto é diminuída antes): a pergunta espera por ele. */
  preparing?: File;
  /** Sobre o arquivo: por que não serviu, ou o que falta anexar. */
  notice?: string;
  /** Por que a pergunta não foi recebida. */
  error?: string;
}

export interface ComposerProps {
  draft: Draft;
  change: (patch: Partial<Draft> | ((draft: Draft) => Partial<Draft>)) => void;
  /** Quanto a pergunta conta no mês, com o arquivo. */
  weight: number;
  /** Conversa nova: campo maior e escolha do cliente. */
  clients?: readonly ClientSelectOption[];
  /** Arquivo da pergunta anterior, que não está mais no navegador. */
  lostFile?: string;
  /** A pergunta está indo: ela já aparece na conversa, e o campo parece vazio. */
  sending: boolean;
  /** Uma resposta por vez: dá para escrever a próxima, não para enviar. */
  busy: boolean;
  /** Por que não cabe no mês: some quando a pessoa tira o arquivo. */
  problem: string | null;
  onSend: () => void;
  ref?: React.Ref<HTMLTextAreaElement>;
}

/** Maior lado da foto que vai para a IA: acima disso ela reduz de qualquer jeito, e o envio só demora mais. */
const PHOTO_SIDE = 2000;
const extensionFor = (type: string) => ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "application/pdf": "pdf" })[type] ?? null;

async function prepare(picked: File): Promise<PickedFile | { problem: string }> {
  const data = await shrinkPhoto(normalizePickedFile(picked, assistantFileKind, extensionFor), PHOTO_SIDE);
  const problem = assistantFileProblem(data);
  if (problem) return { problem };
  // Sem a impressão digital a tela não sabe se o arquivo já foi contado; o servidor sabe.
  const tag = await sha256OfBlob(data).catch(() => undefined);
  return { data, sha256: tag?.replace("sha256:", "") };
}

export function Composer({ draft, change, weight, clients, lostFile, sending, busy, problem, onSend, ref }: ComposerProps) {
  const { text, file, preparing, clientId } = draft;
  const pick = async ([first, ...more]: File[]) => {
    change({ preparing: first, notice: undefined });
    const ready = await prepare(first).catch(() => ({ problem: "Não foi possível ler o arquivo. Escolha de novo." }));
    // Enquanto isso, a pessoa pode ter tirado este ou escolhido outro.
    change((d) => (d.preparing !== first ? {} : "problem" in ready ? { preparing: undefined, notice: ready.problem } : { preparing: undefined, file: ready, notice: more.length ? "Vai um arquivo por pergunta: ficou só o primeiro." : undefined }));
  };
  const { over, open, zone, input } = useFileDrop({ onFiles: (files) => void pick(files), accept: ASSISTANT_FILE_ACCEPT, single: true, disabled: sending });
  const length = text.trim().length;
  const tooLong = length > ASSISTANT_MAX_QUESTION ? `A pergunta tem ${formatNumber(length)} letras, e o limite é ${formatNumber(ASSISTANT_MAX_QUESTION)}. Resuma ou mande o texto como arquivo.` : null;
  const ready = length > 0 && !tooLong && !problem && !busy && !sending && !preparing;
  const kind = file && assistantFileKind(file.data.name);
  const shown = preparing ?? file?.data;

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSend();
      }}
    >
      <FormError message={tooLong ?? problem ?? draft.notice ?? draft.error} />
      <div className={cn("rounded-xl border border-border-strong bg-surface-muted transition-colors focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/25", over && "border-brand bg-brand-soft/40")} {...zone}>
        {shown ? (
          <div className="flex items-center gap-2 border-b border-border py-1 pl-4 pr-1 text-sm">
            <Paperclip className="size-4 shrink-0 text-muted" aria-hidden />
            <div className="min-w-0 flex-1 py-1">
              <p className="truncate text-foreground">
                {shown.name} <span className="text-muted">· {formatBytes(shown.size)}</span>
              </p>
              {preparing ? (
                <Spinner size="sm" label="Preparando o arquivo…" />
              ) : (
                <p className="text-xs text-muted">
                  {weight < ASSISTANT_FILE_WEIGHT
                    ? "Vale para as próximas perguntas desta conversa, sem contar de novo."
                    : `${kind === "pdf" || kind === "imagem" ? "Vai inteiro para a IA, com o que houver nele." : "CPF, PIS, e-mail e telefone saem antes de ir para a IA; nomes, não."} Não fica guardado. Conta por ${ASSISTANT_FILE_WEIGHT} perguntas.`}
                </p>
              )}
            </div>
            <Button type="button" variant="ghost" size="icon" className="size-11 md:size-9" aria-label={`Tirar ${shown.name}`} onClick={() => change({ file: undefined, preparing: undefined, notice: undefined })}>
              <X />
            </Button>
          </div>
        ) : null}
        <textarea
          ref={ref}
          aria-label="Pergunta"
          value={sending ? "" : text}
          readOnly={sending}
          rows={clients ? 3 : 1}
          placeholder={clients ? "Ex.: Qual é a multa por entregar a DCTFWeb com atraso?" : "Continue a conversa"}
          onChange={(e) => change({ text: e.target.value })}
          onKeyDown={(e) => {
            // No teclado do celular, Enter quebra a linha: quem envia é o botão.
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || window.matchMedia("(pointer: coarse)").matches) return;
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }}
          className="field-sizing-content block max-h-60 w-full resize-none bg-transparent px-4 pb-1 pt-3 text-base text-foreground placeholder:text-muted-light focus:outline-none md:text-[15px]"
        />
        <div className="flex items-center gap-2 p-2">
          <Button type="button" variant="ghost" size="icon" className="size-11 md:size-9" aria-label="Anexar PDF, foto, XML, planilha ou texto" title="Anexar PDF, foto, XML, planilha ou texto" disabled={sending} onClick={open}>
            <Paperclip />
          </Button>
          {clients?.length ? <ClientSelect clients={clients} extra={[{ id: "", name: "Sem cliente específico" }]} value={clientId} onChange={(id) => change({ clientId: id })} label="Cliente de quem se fala" placeholder="Sem cliente específico" className="max-w-64 md:h-9" /> : null}
          <Button type="submit" size="icon" className="ml-auto size-11 md:size-9" aria-label="Perguntar" title="Perguntar" disabled={!ready}>
            <ArrowUp />
          </Button>
        </div>
      </div>
      {input}
      <p className="text-xs text-muted">
        {clients ? "CPF, PIS, e-mail e telefone saem da pergunta antes de ela ir para a IA; nomes, não. " : null}
        {clientId && clients ? "Do cliente vão só o regime, a cidade e as etiquetas, nunca o nome nem o CNPJ. " : null}{lostFile ? `Para perguntar mais sobre ${lostFile}, anexe de novo: não conta outra vez. ` : null}A IA pode errar: confira a fonte.
      </p>
    </form>
  );
}
