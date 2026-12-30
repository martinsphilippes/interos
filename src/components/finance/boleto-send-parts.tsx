"use client";

/** Peças que as duas vias da tela «Enviar boletos» usam. */
import * as React from "react";
import { Copy, FileText } from "lucide-react";
import type { BoletoMessages } from "@/server/finance/boleto-send";
import type { DeviceSendLinks } from "@/domain/boleto-send";
import { boletoText } from "@/domain/boleto-text";
import { boletoTextFor, boletoVariationCount } from "@/domain/boleto-variation";
import { mobileDigits } from "@/domain/phone";
import { isIosSafari } from "@/lib/ios";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";

const NOTICE = {
  info: "border-border bg-surface-muted text-foreground",
  warning: "border-warning/40 bg-warning-soft text-warning-fg",
  danger: "border-danger/40 bg-danger-soft text-danger-fg",
};

export function Notice({ tone = "info", className, children }: { tone?: keyof typeof NOTICE; className?: string; children: React.ReactNode }) {
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("rounded-lg border px-3 py-2.5 text-sm", NOTICE[tone], className)}>
      {children}
    </div>
  );
}

/** *negrito*, _itálico_ e ~riscado~ do WhatsApp: valem com o sinal colado no texto e fora de palavra, código e endereço. */
const MARKED = /(^|[^\p{L}\d])([*_~])(\S|\S[^\n]*?\S)\2(?![\p{L}\d])/gmu;
const MARKS: Record<string, "strong" | "em" | "s"> = { "*": "strong", _: "em", "~": "s" };

/** O texto com os destaques do WhatsApp. */
function markedText(children: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (const m of children.matchAll(MARKED)) {
    const Mark = MARKS[m[2]];
    parts.push(children.slice(from, m.index), m[1], <Mark key={m.index}>{m[3]}</Mark>);
    from = m.index + m[0].length;
  }
  parts.push(children.slice(from));
  return parts;
}

/** O texto da mensagem, como o cliente vê. */
export function MessageBubble({ children }: { children: string }) {
  return <p className="whitespace-pre-wrap break-words rounded-lg border border-border bg-surface-muted px-3.5 py-3 text-sm">{markedText(children)}</p>;
}

/** A mensagem da Meta inteira: o PDF em cima, o texto e os botões que copiam, com os nomes que o WhatsApp mostra. */
export function MetaMessage({ text, buttons }: { text: string; buttons: boolean }) {
  return (
    <div className="rounded-lg border border-border bg-surface-muted text-sm">
      <p className="m-2 flex items-center gap-2 rounded-md border border-border bg-surface px-3 py-2.5 text-[13px] font-medium">
        <FileText className="size-4 shrink-0 text-danger-fg" aria-hidden /> Boleto em PDF
      </p>
      <p className="whitespace-pre-wrap break-words px-3.5 pb-3 pt-1">{markedText(text)}</p>
      {buttons
        ? ["Copiar código do boleto", "Copiar código Pix"].map((label) => (
            <p key={label} className="flex items-center justify-center gap-1.5 border-t border-border px-3 py-2.5 text-[13px] font-medium text-brand-fg">
              <Copy className="size-3.5" aria-hidden /> {label}
            </p>
          ))
        : null}
    </div>
  );
}

/** A mensagem do aparelho com dados inventados. Quando ela varia, `another` mostra uma diferente da que está na tela. */
export function useMessageExample({ text, vary, sample }: BoletoMessages["device"]): { example: string; another?: () => void } {
  const [now] = React.useState(() => new Date());
  const [n, setN] = React.useState(0);
  const exampleOf = (i: number) => boletoText(boletoTextFor({ text, vary }, sample, `exemplo ${i}`, now), sample);
  const example = exampleOf(n);
  if (!vary || boletoVariationCount(text) === 0) return { example };
  const another = () => {
    let next = n + 1;
    while (next < n + 50 && exampleOf(next) === example) next += 1;
    setN(next);
  };
  return { example, another };
}

/** A mensagem com dados inventados (`children`) e, quando a via já funciona, o teste no próprio celular. */
export function SampleDialog({
  title,
  children,
  onAnother,
  note,
  test,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  /** «Ver outro exemplo», quando a mensagem muda de um cliente para outro. */
  onAnother?: () => void;
  note?: string;
  /** Sem isto, só mostra a mensagem. */
  test?: { label: string; pending?: boolean; onTest: (phone: string) => void };
  onClose: () => void;
}) {
  const id = React.useId();
  const [phone, setPhone] = React.useState("");
  const [error, setError] = React.useState<string>();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = mobileDigits(phone);
    setError(digits ? undefined : "Digite um celular com DDD");
    if (digits) test?.onTest(digits);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{test ? "Exemplo com dados inventados. Mande para o seu celular e veja como o cliente recebe." : "Exemplo com dados inventados."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <DialogBody className="flex flex-col gap-3 pb-4 [&>*]:shrink-0">
            {test ? (
              <FormField label="Celular com DDD" htmlFor={id} error={error}>
                <Input id={id} type="tel" inputMode="tel" autoComplete="off" autoFocus value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(88) 99999-9999" invalid={Boolean(error)} className="h-11 md:h-9" />
              </FormField>
            ) : null}
            {children}
            {note ? <p className="text-xs text-muted">{note}</p> : null}
          </DialogBody>
          <DialogFooter>
            {onAnother ? (
              <Button variant="ghost" onClick={onAnother} className="h-11 sm:mr-auto md:h-9">
                Ver outro exemplo
              </Button>
            ) : null}
            <Button variant="outline" onClick={onClose} className="h-11 md:h-9">
              Fechar
            </Button>
            {test ? (
              <Button type="submit" loading={test.pending} className="h-11 md:h-9">
                {test.label}
              </Button>
            ) : null}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export type DeviceTarget = "app" | "web";

/**
 * Abre a conversa com o texto escrito: no aplicativo instalado (esta página continua aberta) ou no WhatsApp Web, numa
 * aba nova. Só funciona dentro do clique da pessoa: o navegador não deixa uma página abrir outro programa sozinha.
 */
export function openConversation(links: DeviceSendLinks, target: DeviceTarget) {
  if (target === "web") window.open(links.web, "_blank", "noopener,noreferrer");
  else window.location.assign(isIosSafari() ? links.ios : links.app);
}
