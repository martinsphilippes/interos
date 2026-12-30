"use client";

/** Escrever um modelo novo do ConnectInter. A Meta analisa o texto com uma amostra de cada campo: a prévia já mostra como fica. */
import * as React from "react";
import { CHAT_PRICES } from "@/domain/partners/office-chat";
import {
  AUTO_FIELDS,
  TEMPLATE_TITLE_MAX,
  checkTemplate,
  draftPreview,
  fieldsIn,
  templateExamples,
  withoutExample,
  type AutoField,
  type ChatTemplateStatus,
} from "@/domain/partners/office-chat-templates";
import { formatDecimal } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogBody, DialogDescription, DialogError, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { useRun, type PortalAction } from "./use-run";

export type CreateTemplate = PortalAction<{ status: ChatTemplateStatus }>;

const SAID: Partial<Record<ChatTemplateStatus, string>> = {
  aprovado: "Modelo aprovado: já dá para usar",
  analise: "Modelo em análise. A Meta costuma responder em minutos, e pode levar até um dia",
};
/** O nome que o campo livre recebe até a pessoa escrever o dela. */
const FREE = "assunto";

export function TemplateForm({ officeId, accounts, create, onClose }: { officeId: string; accounts: readonly { channelId: string; label: string }[]; create: CreateTemplate; onClose: () => void }) {
  const [f, setF] = React.useState({ channelId: accounts[0].channelId, title: "", text: "", promotional: false, withDocument: false });
  /** Pelo nome do campo: trocar o texto de lugar não perde o que já foi escrito. */
  const [samples, setSamples] = React.useState<Record<string, string>>({});
  const area = React.useRef<HTMLTextAreaElement>(null);
  const { error, setError, pending, run } = useRun(create, ({ status }) => {
    if (!SAID[status]) toast.error("A Meta recusou o texto. O motivo aparece na lista.");
    onClose();
  });
  const set = (patch: Partial<typeof f>) => {
    setError(null);
    setF((x) => ({ ...x, ...patch }));
  };
  const fields = fieldsIn(f.text);
  const free = fields.filter((x) => x.key === "livre");
  const examples = templateExamples(fields, fields.map((x) => samples[x.label]));

  /** Põe o campo onde está o cursor. No livre, o nome fica marcado, para escrever por cima. */
  const insert = (name: string, rename = false) => {
    const box = area.current;
    if (!box) return;
    const from = box.selectionStart;
    set({ text: `${f.text.slice(0, from)}{${name}}${f.text.slice(box.selectionEnd)}` });
    const end = from + name.length + 2;
    requestAnimationFrame(() => {
      box.focus();
      box.setSelectionRange(rename ? from + 1 : end, rename ? end - 1 : end);
    });
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        const stop = (problem: string, field: string) => {
          setError(problem);
          document.getElementById(field)?.focus();
        };
        const checked = checkTemplate(f);
        if ("error" in checked) return stop(checked.error, checked.about === "nome" ? "nt-title" : "nt-text");
        const without = withoutExample(fields, examples);
        if (without) return stop(`Dê um exemplo de “${without.label}”: a Meta analisa a mensagem com ele.`, `nt-livre-${free.indexOf(without)}`);
        run({ officeId, ...f, examples }, ({ status }) => SAID[status] ?? null);
      }}
    >
      <DialogHeader>
        <DialogTitle>Novo modelo</DialogTitle>
        <DialogDescription>A Meta analisa o texto antes do primeiro uso. Depois de aprovado, ele não muda.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-5 py-3">
        {accounts.length > 1 ? (
          <FormField label="Para qual número" htmlFor="nt-number">
            <Select id="nt-number" value={f.channelId} onChange={(e) => set({ channelId: e.target.value })} options={accounts.map((a) => ({ value: a.channelId, label: a.label }))} />
          </FormField>
        ) : null}
        <FormField label="Nome" htmlFor="nt-title" required hint="Só a equipe vê.">
          <Input id="nt-title" value={f.title} onChange={(e) => set({ title: e.target.value })} maxLength={TEMPLATE_TITLE_MAX} placeholder="Reunião de fechamento" autoFocus />
        </FormField>
        <div className="flex flex-col gap-2">
          <FormField label="Mensagem" htmlFor="nt-text" required hint="Diga quem fala: a Meta aprova mais fácil quando o nome do escritório aparece.">
            <Textarea ref={area} id="nt-text" value={f.text} onChange={(e) => set({ text: e.target.value })} rows={6} placeholder="Olá! Aqui é do escritório…" />
          </FormField>
          <div role="group" aria-label="Pôr um campo no texto" className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted">Pôr no texto:</span>
            {(Object.keys(AUTO_FIELDS) as AutoField[]).map((key) => (
              <Button key={key} type="button" variant="outline" size="sm" className="max-md:h-11" onClick={() => insert(AUTO_FIELDS[key].label.toLowerCase())}>
                {AUTO_FIELDS[key].label}
              </Button>
            ))}
            <Button type="button" variant="outline" size="sm" className="max-md:h-11" onClick={() => insert(FREE, true)}>
              Outro
            </Button>
          </div>
          <p className="text-xs text-muted">O que fica entre chaves muda a cada cliente, e o ConnectInter já preenche. Em “Outro”, você dá o nome, e o valor é escrito na hora de mandar.</p>
        </div>
        {free.length ? (
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1.5 text-sm font-medium text-foreground">Um exemplo de cada campo seu</legend>
            {free.map((x, i) => (
              <FormField key={x.label} label={x.label} htmlFor={`nt-livre-${i}`} required>
                <Input id={`nt-livre-${i}`} value={samples[x.label] ?? ""} onChange={(e) => setSamples((s) => ({ ...s, [x.label]: e.target.value }))} maxLength={200} />
              </FormField>
            ))}
            <p className="text-xs text-muted">Só a Meta lê, na análise. Não use dados de um cliente de verdade.</p>
          </fieldset>
        ) : null}
        <div className="flex flex-col gap-1 md:gap-3">
          <Checkbox checked={f.withDocument} onCheckedChange={(on) => set({ withDocument: on === true })} label="Leva um PDF" description="O documento é escolhido na hora de mandar." />
          <Checkbox
            checked={f.promotional}
            onCheckedChange={(on) => set({ promotional: on === true })}
            label="É divulgação"
            description={`Oferta, convite ou novidade. Cada mensagem custa R$ ${formatDecimal(CHAT_PRICES.divulgacao, 2)}, em vez de R$ ${formatDecimal(CHAT_PRICES.utilidade, 3)}. A Meta recusa divulgação mandada como aviso.`}
          />
        </div>
        {f.text.trim() ? (
          <div>
            <p className="mb-1.5 text-sm font-medium text-foreground">Como chega</p>
            <p className="max-w-md whitespace-pre-wrap rounded-2xl rounded-br-md border border-brand/25 bg-brand-soft px-3 py-2 text-sm [overflow-wrap:anywhere]">{draftPreview(f.text, fields, examples)}</p>
          </div>
        ) : null}
      </DialogBody>
      <DialogError message={error} />
      <DialogFooter className="max-md:[&_button]:h-11">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          Mandar para a análise
        </Button>
      </DialogFooter>
    </form>
  );
}
