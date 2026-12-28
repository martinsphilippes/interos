"use client";

/** Campo de pergunta do Assistente de IA: texto, um arquivo e, na conversa nova, o cliente de quem se fala. */
import * as React from "react";
import { ArrowUp, Paperclip, X } from "lucide-react";
import { ASSISTANT_FILE_ACCEPT, ASSISTANT_FILE_WEIGHT, ASSISTANT_MAX_QUESTION, assistantFileKind, assistantFileProblem } from "@/domain/partners/office-assistant";
import { formatBytes } from "@/domain/stored-files";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useFileDrop } from "@/components/files/file-drop-zone";
import { normalizePickedFile, shrinkPhoto } from "@/components/files/stored-file-transfer";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/form-error";
import { ClientSelect, type ClientSelectOption } from "./client-select";

/** O que ainda não foi enviado, de uma conversa só: trocar de conversa não leva o arquivo de uma para a outra. */
export interface Draft {
  chatId?: string;
  text: string;
  file?: File;
  /** O arquivo já foi lido nesta conversa: não conta de novo no mês. */
  counted?: boolean;
  clientId: string;
}

export interface ComposerProps {
  draft: Draft;
  change: (patch: Partial<Draft>) => void;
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
  error: string | null;
  onSend: () => void;
  ref?: React.Ref<HTMLTextAreaElement>;
}

/** Maior lado da foto que vai para a IA: acima disso ela reduz de qualquer jeito, e o envio só demora mais. */
const PHOTO_SIDE = 2000;
const extensionFor = (type: string) => ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "application/pdf": "pdf" })[type] ?? null;

export function Composer({ draft, change, clients, lostFile, sending, busy, problem, error, onSend, ref }: ComposerProps) {
  const { text, file, counted, clientId } = draft;
  const [fileProblem, setFileProblem] = React.useState<string | null>(null);
  const pick = async ([first, ...more]: File[]) => {
    const picked = await shrinkPhoto(normalizePickedFile(first, assistantFileKind, extensionFor), PHOTO_SIDE);
    const problem = assistantFileProblem(picked);
    setFileProblem(problem ?? (more.length ? "Vai um arquivo por pergunta: ficou só o primeiro." : null));
    if (!problem) change({ file: picked, counted: false });
  };
  const { over, open, zone, input } = useFileDrop({ onFiles: (files) => void pick(files), accept: ASSISTANT_FILE_ACCEPT, single: true });
  const length = text.trim().length;
  const tooLong = length > ASSISTANT_MAX_QUESTION ? `A pergunta tem ${formatNumber(length)} letras, e o limite é ${formatNumber(ASSISTANT_MAX_QUESTION)}. Resuma ou mande o texto como arquivo.` : null;
  const ready = length > 0 && !tooLong && !problem && !busy && !sending;
  const kind = file && assistantFileKind(file.name);

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        setFileProblem(null);
        onSend();
      }}
    >
      <FormError message={tooLong ?? problem ?? fileProblem ?? error} />
      <div className={cn("rounded-xl border border-border-strong bg-surface-muted transition-colors focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/25", over && "border-brand bg-brand-soft/40")} {...zone}>
        {file ? (
          <div className="flex items-center gap-2 border-b border-border py-1 pl-4 pr-1 text-sm">
            <Paperclip className="size-4 shrink-0 text-muted" aria-hidden />
            <p className="min-w-0 flex-1 py-1">
              <span className="block truncate text-foreground">
                {file.name} <span className="text-muted">· {formatBytes(file.size)}</span>
              </span>
              <span className="block text-xs text-muted">
                {counted
                  ? "Continua valendo nas próximas perguntas, sem contar de novo."
                  : `${kind === "pdf" || kind === "imagem" ? "Vai inteiro para a IA, com o que houver nele." : "Vai para a IA sem CPF, PIS, e-mail e telefone."} Não fica guardado. Conta por ${ASSISTANT_FILE_WEIGHT} perguntas.`}
              </span>
            </p>
            <Button type="button" variant="ghost" size="icon" className="size-11 md:size-9" aria-label={`Tirar ${file.name}`} onClick={() => change({ file: undefined, counted: false })}>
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
          <Button type="button" variant="ghost" size="icon" className="size-11 md:size-9" aria-label="Anexar PDF, foto, XML, planilha ou texto" title="Anexar PDF, foto, XML, planilha ou texto" onClick={open}>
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
        {clients ? "CPF, PIS, e-mail e telefone saem da pergunta antes de ela ir para a IA. " : null}
        {clientId && clients ? "Do cliente vão só o regime, a cidade e as etiquetas, nunca o nome nem o CNPJ. " : null}{lostFile ? `Para perguntar mais sobre ${lostFile}, anexe de novo: não conta outra vez. ` : null}A IA pode errar: confira a fonte.
      </p>
    </form>
  );
}
