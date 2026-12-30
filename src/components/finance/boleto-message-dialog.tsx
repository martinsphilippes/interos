"use client";

import * as React from "react";
import { Plus, RotateCcw } from "lucide-react";
import type { BoletoMessages } from "@/server/finance/boleto-send";
import { saveBoletoTextAction } from "@/server/finance/boleto-send-actions";
import { BOLETO_TEXT_FIELDS, boletoText, boletoTextNotes, boletoTextProblem, DEFAULT_BOLETO_TEXT, normalizeBoletoText, type BoletoTextField } from "@/domain/boleto-text";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { ScrollRow } from "@/components/ui/scroll-row";
import { Textarea } from "@/components/ui/textarea";
import { callAction } from "@/components/portal-contador/use-run";
import { MessageBubble, useMessageExample } from "./boleto-send-parts";
import { useFinanceAction } from "./use-finance-action";

const FIELDS = Object.entries(BOLETO_TEXT_FIELDS) as [BoletoTextField, string][];

/** «Editar a mensagem»: o texto, os dados que o INTEROS preenche e, ao lado, como o cliente recebe. */
export function BoletoMessageDialog({ message, onClose }: { message: BoletoMessages["device"]; onClose: () => void }) {
  const id = React.useId();
  const { pending, run } = useFinanceAction();
  const [text, setText] = React.useState(message.text);
  /** A prévia mostra o texto como foi escrito ou um exemplo com as palavras trocadas. */
  const [varied, setVaried] = React.useState(false);
  const write = (next: string) => {
    setText(next);
    setVaried(false);
  };
  /** O que estava escrito antes de «Voltar ao texto padrão». */
  const [replaced, setReplaced] = React.useState<string | null>(null);
  const [leaving, setLeaving] = React.useState(false);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const hasCursor = React.useRef(false);

  const problem = boletoTextProblem(text) ?? undefined;
  const changed = normalizeBoletoText(text) !== message.text;
  const isDefault = normalizeBoletoText(text) === DEFAULT_BOLETO_TEXT;
  const { example, another } = useMessageExample({ ...message, text: normalizeBoletoText(text) });

  /**
   * Põe o dado onde está o cursor, com espaço quando ele encosta numa palavra. Quem ainda não tocou no texto recebe o
   * dado no fim, com o cursor lá, para ver onde entrou.
   */
  const insert = (key: BoletoTextField) => {
    const el = field.current;
    if (!el) return;
    const untouched = !hasCursor.current;
    if (untouched) el.setSelectionRange(el.value.length, el.value.length);
    const before = /[\p{L}\d.,:;!?})]$/u.test(el.value.slice(0, el.selectionStart)) ? " " : "";
    const after = /^[\p{L}\d{(]/u.test(el.value.slice(el.selectionEnd)) ? " " : "";
    el.setRangeText(`${before}{${key}}${after}`, el.selectionStart, el.selectionEnd, "end");
    write(el.value);
    if (untouched) el.focus();
  };

  const close = () => {
    if (pending) return;
    if (changed) setLeaving(true);
    else onClose();
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem) field.current?.focus();
    // `callAction`: se a internet cair, avisa e o texto digitado continua na janela.
    else if (await run(() => callAction(() => saveBoletoTextAction({ text })), "Mensagem salva. Vale da próxima conversa em diante.")) onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>Mensagem do boleto</DialogTitle>
          <DialogDescription>
            O texto que abre escrito em cada conversa pelo WhatsApp do aparelho, para todos que enviam. A mensagem da Meta é outra.
            {message.changed ? ` Mudado por ${message.changed.byName} em ${formatDateTime(message.changed.at)}.` : null}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
          <DialogBody className="flex flex-col gap-4 pb-4 pt-0 [&>*]:shrink-0">
            <p className="pt-2 text-[13px] font-medium">Toque num dado para colocar no texto, onde está o cursor</p>
            {/* Ficam à vista enquanto a pessoa rola um texto comprido. */}
            <div className="sticky top-0 z-10 -mx-5 -mt-4 bg-card-elevated py-2">
              <ScrollRow revealActive={false} className="gap-2 px-5 md:flex-wrap">
                {FIELDS.map(([key, label]) => (
                  // O toque não tira o cursor do texto (nem fecha o teclado do iPad).
                  <Button key={key} variant="outline" size="sm" className="h-11 shrink-0 md:h-9 pointer-coarse:h-11" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(key)}>
                    <Plus /> {label}
                  </Button>
                ))}
              </ScrollRow>
            </div>
            <div className="-mt-2 grid gap-4 md:grid-cols-2">
              <FormField label="Texto" htmlFor={id} error={problem} hint="Para destacar, use asteriscos: *assim* sai em negrito." className="[&>div]:flex-1">
                <Textarea
                  ref={field}
                  id={id}
                  value={text}
                  onChange={(e) => write(e.target.value)}
                  onFocus={() => (hasCursor.current = true)}
                  invalid={Boolean(problem)}
                  className="min-h-72 flex-1 resize-none field-sizing-content text-base md:text-sm pointer-coarse:text-base"
                />
              </FormField>
              <div className="flex flex-col gap-1.5">
                <p className="text-[13px] font-medium leading-none">
                  Como o cliente recebe <span className="font-normal text-muted">(dados inventados)</span>
                </p>
                {another ? (
                  <Button variant="outline" size="sm" className="h-11 self-start md:h-8" onClick={() => (varied ? another() : setVaried(true))}>
                    {varied ? "Ver outro exemplo" : "Ver com as palavras trocadas"}
                  </Button>
                ) : null}
                <MessageBubble>{varied ? example : boletoText(normalizeBoletoText(text), message.sample)}</MessageBubble>
                {boletoTextNotes(text).map((note) => (
                  <p key={note} className="text-xs text-warning-fg">
                    {note}
                  </p>
                ))}
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            {!isDefault || replaced !== null ? (
              <Button
                variant="ghost"
                className="h-11 sm:mr-auto md:h-9"
                onClick={() => {
                  write(isDefault && replaced !== null ? replaced : DEFAULT_BOLETO_TEXT);
                  setReplaced(isDefault ? null : text);
                }}
              >
                <RotateCcw /> {isDefault ? "Desfazer" : "Voltar ao texto padrão"}
              </Button>
            ) : null}
            <Button variant="outline" onClick={close} disabled={pending} className="h-11 md:h-9">
              Cancelar
            </Button>
            <Button type="submit" loading={pending} disabled={!changed} className="h-11 md:h-9">
              Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title="Sair sem salvar?"
        description="O texto que você mudou será perdido."
        cancelLabel="Continuar editando"
        confirmLabel="Descartar e fechar"
        destructive
        onConfirm={onClose}
      />
    </Dialog>
  );
}
