"use client";

import * as React from "react";
import { Plus, RotateCcw } from "lucide-react";
import type { BoletoMessages, MetaSendStatus } from "@/server/finance/boleto-send";
import { saveBoletoMetaTextAction, saveBoletoTextAction } from "@/server/finance/boleto-send-actions";
import { BOLETO_META_FIELDS, boletoMetaText, boletoMetaTextNotes, boletoMetaTextProblem, DEFAULT_BOLETO_META_TEXT, normalizeBoletoMetaText } from "@/domain/boleto-meta-text";
import { BOLETO_TEXT_FIELDS, boletoText, boletoTextNotes, boletoTextProblem, DEFAULT_BOLETO_TEXT, normalizeBoletoText, type BoletoTextField } from "@/domain/boleto-text";
import { formatDateTime, formatNumber } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { ScrollRow } from "@/components/ui/scroll-row";
import { Textarea } from "@/components/ui/textarea";
import { callAction } from "@/components/portal-contador/use-run";
import { MessageBubble, MetaMessage, Notice, useMessageExample } from "./boleto-send-parts";
import { useFinanceAction } from "./use-finance-action";

/** O que muda de uma via para a outra. As funções recebem o texto como está sendo escrito. */
interface EditorProps {
  title: string;
  description: string;
  /** O texto em uso e quem mudou por último. */
  saved: { text: string; changed?: { at: string; byName: string } };
  /** Para onde dá para voltar num toque. */
  back: { label: string; text: string };
  fields: readonly BoletoTextField[];
  normalize: (text: string) => string;
  problemOf: (text: string) => string | null;
  notesOf: (text: string) => string[];
  /** Aviso acima do texto. */
  notice?: (text: string) => React.ReactNode;
  preview: (text: string) => React.ReactNode;
  saveLabel?: string;
  pending: boolean;
  onSave: (text: string) => Promise<boolean>;
  onClose: () => void;
}

/** «Editar a mensagem»: o texto, os dados que o INTEROS preenche e, ao lado, como o cliente recebe. */
function MessageEditor({ title, description, saved, back, fields, normalize, problemOf, notesOf, notice, preview, saveLabel = "Salvar", pending, onSave, onClose }: EditorProps) {
  const id = React.useId();
  const [text, setText] = React.useState(saved.text);
  /** O que estava escrito antes de voltar ao texto de antes. */
  const [replaced, setReplaced] = React.useState<string | null>(null);
  const [leaving, setLeaving] = React.useState(false);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const hasCursor = React.useRef(false);

  const problem = problemOf(text) ?? undefined;
  const ready = normalize(text);
  const changed = ready !== saved.text;
  const isBack = ready === back.text;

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
    setText(el.value);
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
    else if (await onSave(text)) onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {description}
            {saved.changed ? ` Mudado por ${saved.changed.byName} em ${formatDateTime(saved.changed.at)}.` : null}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
          <DialogBody className="flex flex-col gap-4 pb-4 pt-0 [&>*]:shrink-0">
            {notice?.(ready)}
            <p className="pt-2 text-[13px] font-medium">Toque num dado para colocar no texto, onde está o cursor</p>
            {/* Ficam à vista enquanto a pessoa rola um texto comprido. */}
            <div className="sticky top-0 z-10 -mx-5 -mt-4 bg-card-elevated py-2">
              <ScrollRow revealActive={false} className="gap-2 px-5 md:flex-wrap">
                {fields.map((key) => (
                  // O toque não tira o cursor do texto (nem fecha o teclado do iPad).
                  <Button key={key} variant="outline" size="sm" className="h-11 shrink-0 md:h-9 pointer-coarse:h-11" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(key)}>
                    <Plus /> {BOLETO_TEXT_FIELDS[key]}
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
                  onChange={(e) => setText(e.target.value)}
                  onFocus={() => (hasCursor.current = true)}
                  invalid={Boolean(problem)}
                  className="min-h-72 flex-1 resize-none field-sizing-content text-base md:text-sm pointer-coarse:text-base"
                />
              </FormField>
              <div className="flex flex-col gap-1.5">
                <p className="text-[13px] font-medium leading-none">
                  Como o cliente recebe <span className="font-normal text-muted">(dados inventados)</span>
                </p>
                {preview(ready)}
                {notesOf(text).map((note) => (
                  <p key={note} className="text-xs text-warning-fg">
                    {note}
                  </p>
                ))}
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            {!isBack || replaced !== null ? (
              <Button
                variant="ghost"
                className="h-11 sm:mr-auto md:h-9"
                onClick={() => {
                  setText(isBack && replaced !== null ? replaced : back.text);
                  setReplaced(isBack ? null : text);
                }}
              >
                <RotateCcw /> {isBack ? "Desfazer" : back.label}
              </Button>
            ) : null}
            <Button variant="outline" onClick={close} disabled={pending} className="h-11 md:h-9">
              Cancelar
            </Button>
            <Button type="submit" loading={pending} disabled={!changed} className="h-11 md:h-9">
              {saveLabel}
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

const DEVICE_FIELDS = Object.keys(BOLETO_TEXT_FIELDS) as BoletoTextField[];

/** A mensagem que abre escrita no WhatsApp do aparelho. */
export function DeviceMessageDialog({ message, onClose }: { message: BoletoMessages["device"]; onClose: () => void }) {
  const { pending, run } = useFinanceAction();
  return (
    <MessageEditor
      title="Mensagem do boleto"
      description="O texto que abre escrito em cada conversa pelo WhatsApp do aparelho, para todos que enviam. A mensagem da Meta é outra."
      saved={message}
      back={{ label: "Voltar ao texto padrão", text: DEFAULT_BOLETO_TEXT }}
      fields={DEVICE_FIELDS}
      normalize={normalizeBoletoText}
      problemOf={boletoTextProblem}
      notesOf={boletoTextNotes}
      // A chave volta a prévia para o texto como foi escrito a cada letra.
      preview={(text) => <DevicePreview key={text} message={{ ...message, text }} />}
      pending={pending}
      // `callAction`: se a internet cair, avisa e o texto digitado continua na janela.
      onSave={(text) => run(() => callAction(() => saveBoletoTextAction({ text })), "Mensagem salva. Vale da próxima conversa em diante.")}
      onClose={onClose}
    />
  );
}

/** O texto como foi escrito ou, quando ele varia, um exemplo com as palavras trocadas. */
function DevicePreview({ message }: { message: BoletoMessages["device"] }) {
  const [varied, setVaried] = React.useState(false);
  const { example, another } = useMessageExample(message);
  return (
    <>
      {another ? (
        <Button variant="outline" size="sm" className="h-11 self-start md:h-8" onClick={() => (varied ? another() : setVaried(true))}>
          {varied ? "Ver outro exemplo" : "Ver com as palavras trocadas"}
        </Button>
      ) : null}
      <MessageBubble>{varied ? example : boletoText(message.text, message.sample)}</MessageBubble>
    </>
  );
}

const META_SAVED: Partial<Record<MetaSendStatus["template"]["state"], string>> = {
  aprovada: "Mensagem salva. A Meta já aprovou este texto: vale do próximo envio em diante.",
  em_analise: "Mensagem salva e enviada para a análise da Meta.",
  pausada: "Mensagem salva, mas a Meta pausou este texto. Escreva de outro jeito.",
};

/** A mensagem que o INTEROS manda pela Meta: cada texto novo passa pela análise dela antes de sair. */
export function MetaMessageDialog({ message, meta, queued, onClose }: { message: BoletoMessages["meta"]; meta: MetaSendStatus; queued: number; onClose: () => void }) {
  const { pending, run } = useFinanceAction();
  const { lastApproved, kind } = meta.template;
  const notice = (text: string) => {
    if (!meta.account) return <Notice className="mt-1">O texto fica guardado e vai para a análise quando a conta da Meta estiver ligada.</Notice>;
    if (text === lastApproved) return <Notice className="mt-1">A Meta já aprovou este texto: vale do próximo envio em diante.</Notice>;
    return (
      <Notice tone="warning" className="mt-1">
        A Meta precisa aprovar cada texto novo, o que leva de alguns minutos a 24 horas. Até lá, nada sai por aqui
        {queued > 0 ? `: ${queued === 1 ? "o boleto que está na fila espera" : `os ${formatNumber(queued)} boletos da fila esperam`}` : ""}.
      </Notice>
    );
  };
  return (
    <MessageEditor
      title="Mensagem pela Meta"
      description="O texto que o INTEROS manda sozinho para cada cliente, com o PDF do boleto. A mensagem do WhatsApp do aparelho é outra."
      saved={message}
      back={lastApproved ? { label: "Voltar ao texto aprovado", text: lastApproved } : { label: "Voltar ao texto padrão", text: DEFAULT_BOLETO_META_TEXT }}
      fields={BOLETO_META_FIELDS}
      normalize={normalizeBoletoMetaText}
      problemOf={boletoMetaTextProblem}
      notesOf={boletoMetaTextNotes}
      notice={notice}
      preview={(text) => <MetaMessage text={boletoMetaText(text, message.sample)} buttons={kind !== "codigo"} />}
      saveLabel={meta.account ? "Salvar e mandar para a Meta" : "Salvar"}
      pending={pending}
      onSave={(text) =>
        run(
          () => callAction(() => saveBoletoMetaTextAction({ text })),
          (r) => META_SAVED[r.state] ?? "Mensagem salva. Vai para a análise quando a conta da Meta estiver ligada.",
          undefined,
          (r) => (r.state === "pausada" ? "warning" : "success"),
        )
      }
      onClose={onClose}
    />
  );
}
