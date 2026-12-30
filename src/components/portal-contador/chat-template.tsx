"use client";

/** Mandar um modelo aprovado: o único jeito de escrever primeiro, ou depois de 24 horas sem resposta. Vem quase todo preenchido. */
import * as React from "react";
import Link from "next/link";
import { FileText, FolderSearch, MessageSquareText, Paperclip, X } from "lucide-react";
import { CHAT_PRICES } from "@/domain/partners/office-chat";
import { documentTitle, firstName, joinNames } from "@/domain/partners/office-chat-batch";
import { FIELD_MAX, templateReading, templateText, templateValues, type AutoValues, type StandardTemplate } from "@/domain/partners/office-chat-templates";
import { addMonths, monthOf } from "@/domain/partners/bank-calendar";
import { monthLabel } from "@/domain/partners/office-tasks";
import { attachmentProblem } from "@/domain/whatsapp-media";
import type { ChatDetail, TemplateOption } from "@/server/accountant-portal/chat";
import { formatDecimal } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useFileDrop } from "@/components/files/file-drop-zone";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { useChatScreen } from "./chat-context";
import { DrivePicker } from "./chat-drive-picker";
import { CHAT_TEMPLATES_PATH } from "./chat-path";
import type { DrivePick, NewMessage } from "./chat-state";

/** Modelo com arquivo: a Meta só aceita PDF. */
const pdfProblem = (file: { name: string; size: number }): string | null => (/\.pdf$/i.test(file.name) ? attachmentProblem(file) : "Fora das 24 horas, o WhatsApp só leva PDF.");

export interface TemplateDialogProps {
  chat: ChatDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** O que já estava anexado no campo. */
  files: readonly (File | DrivePick)[];
  /** Qual vem escolhido. */
  suggest: StandardTemplate;
  onSend: (message: NewMessage) => void;
}

export function TemplateDialog({ open, onOpenChange, ...props }: TemplateDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <TemplateForm {...props} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function TemplateForm({ chat, files, suggest, onSend, onClose }: Omit<TemplateDialogProps, "open" | "onOpenChange"> & { onClose: () => void }) {
  const { home, myName } = useChatScreen();
  const options = home.templates.filter((t) => t.channelIds.includes(chat.channelId));
  const given = files.find((f) => !pdfProblem(f));
  const wanted: StandardTemplate = given ? "documento" : suggest;
  const [id, setId] = React.useState(() => (options.find((t) => t.standard === wanted) ?? options[0])?.id);
  const [typed, setTyped] = React.useState<Record<string, (string | undefined)[]>>({});
  const [file, setFile] = React.useState<File | DrivePick | undefined>(given);
  const [picking, setPicking] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const template = options.find((t) => t.id === id);
  const take = (picked: File) => {
    const found = pdfProblem(picked);
    setProblem(found);
    if (!found) setFile(picked);
  };
  const drop = useFileDrop({ onFiles: ([picked]) => take(picked), accept: ".pdf", single: true, disabled: !template?.withFile });

  if (!template) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Mandar um modelo</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <EmptyState
            size="sm"
            icon={<MessageSquareText />}
            title="Nenhum modelo aprovado neste número"
            description="Fora das 24 horas, o WhatsApp só entrega mensagens que a Meta já aprovou. Os quatro modelos prontos são criados num clique."
            action={
              <Button asChild>
                <Link href={CHAT_TEMPLATES_PATH}>Ver os modelos</Link>
              </Button>
            }
          />
        </DialogBody>
      </>
    );
  }
  const auto: AutoValues = {
    cliente: joinNames(chat.linked.map((c) => c.name)) || undefined,
    // Sem nome guardado, a conversa leva o telefone no lugar.
    contato: chat.name === chat.phone ? undefined : firstName(chat.name),
    atendente: firstName(myName),
    documento: file && documentTitle({ name: file.name, competence: null }, home.today),
    mes: monthLabel(addMonths(monthOf(home.today), -1)),
  };
  const mine = typed[template.id] ?? [];
  const shown = template.fields.map((f, i) => mine[i] ?? (f.key === "livre" ? "" : (auto[f.key] ?? "")));
  const { values, missing } = templateValues(template.fields, {}, shown);
  const ready = !missing.length && (!template.withFile || file !== undefined);
  const price = CHAT_PRICES[template.promotional ? "divulgacao" : "utilidade"];
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    onClose();
    const attached = !template.withFile || !file ? {} : "id" in file ? { drive: file } : { file };
    onSend({ text: templateText(template, values), template: { id: template.id, title: template.title, values }, ...attached });
  };
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={send} {...drop.zone}>
      <DialogHeader>
        <DialogTitle>Mandar um modelo</DialogTitle>
        <DialogDescription>Quando {chat.name} responder, a conversa volta a ser livre por 24 horas.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        <fieldset>
          <legend className="sr-only">Modelo</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {options.map((t) => (
              <TemplateChoice key={t.id} template={t} chosen={t.id === template.id} onChoose={() => setId(t.id)} />
            ))}
          </div>
        </fieldset>
        {template.withFile ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-foreground">Documento em PDF</span>
            {file ? (
              <div className="flex items-center gap-2 rounded-lg border border-border-strong bg-surface-muted px-3 py-2 text-sm">
                <FileText className="size-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{file.name}</span>
                <Button type="button" variant="ghost" size="icon" className="max-md:size-11" aria-label="Tirar o documento" onClick={() => setFile(undefined)}>
                  <X />
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" className="max-md:h-11" onClick={drop.open}>
                  <Paperclip /> Do computador
                </Button>
                {home.folders.length ? (
                  <Button type="button" variant="outline" className="max-md:h-11" onClick={() => setPicking(true)}>
                    <FolderSearch /> Do DriveInter
                  </Button>
                ) : null}
              </div>
            )}
            {file && "stranger" in file && file.stranger ? <p className="text-xs text-warning-fg">Este arquivo é de {file.stranger}. Confira se é mesmo para {chat.name}.</p> : null}
            <FormError message={problem} />
            {drop.input}
          </div>
        ) : null}
        {template.fields.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {template.fields.map((f, i) => (
              <FormField key={`${template.id}-${i}`} label={f.label} htmlFor={`modelo-${i}`} required className={f.key === "livre" ? "sm:col-span-2" : undefined}>
                <Input
                  id={`modelo-${i}`}
                  className="max-md:h-11"
                  value={shown[i]}
                  maxLength={FIELD_MAX}
                  onChange={(e) => setTyped((all) => ({ ...all, [template.id]: template.fields.map((_, at) => (at === i ? e.target.value : mine[at])) }))}
                />
              </FormField>
            ))}
          </div>
        ) : null}
        <div>
          <p className="mb-1.5 text-sm font-medium text-foreground">Como chega</p>
          <p className="whitespace-pre-wrap rounded-2xl rounded-br-md border border-brand/25 bg-brand-soft px-3 py-2 text-sm [overflow-wrap:anywhere]">{templateText(template, template.fields.map((f, i) => values[i] || `{${f.label}}`))}</p>
          <p className="mt-1.5 text-xs text-muted">
            A Meta cobra do escritório até R$ {formatDecimal(price, 3)} por esta mensagem{template.promotional ? ", por ser divulgação" : ""}.
          </p>
        </div>
      </DialogBody>
      <DialogFooter className="max-md:[&_button]:h-11">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" disabled={!ready}>
          Mandar
        </Button>
      </DialogFooter>
      <DrivePicker open={picking} onOpenChange={setPicking} chat={chat} max={1} problem={pdfProblem} onPick={([picked]) => setFile(picked)} />
    </form>
  );
}

function TemplateChoice({ template, chosen, onChoose }: { template: TemplateOption; chosen: boolean; onChoose: () => void }) {
  return (
    <label className={cn("flex min-h-11 cursor-pointer flex-col gap-0.5 rounded-lg border px-3 py-2 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-brand/40", chosen ? "border-brand bg-brand-soft" : "border-border-strong hover:bg-surface-hover")}>
      <input type="radio" name="modelo" className="sr-only" checked={chosen} onChange={onChoose} />
      <span className="text-sm font-medium text-foreground">{template.title}</span>
      <span className="line-clamp-2 text-xs text-muted">{templateReading(template)}</span>
    </label>
  );
}
