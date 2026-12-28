"use client";

/** Financeiro do escritório: os campos de um lançamento (iguais ao criar e ao alterar) e a janela "Novo lançamento". */
import * as React from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { parseMoneyInput } from "@/domain/stock";
import {
  ENTRY_KIND_LABELS,
  FREQUENCIES,
  FREQUENCY_LABELS,
  MAX_DESCRIPTION,
  MAX_DOCUMENT,
  MAX_INSTALLMENTS,
  MAX_NOTE,
  MIN_INSTALLMENTS,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  categoriesOf,
  guessCategory,
  installmentsOf,
  newEntryProblem,
  ruleLabel,
  type EntryFields,
  type EntryKind,
  type FinanceCategory,
  type Frequency,
  type InstallmentMode,
  type NewEntryInput,
  type PaymentMethod,
} from "@/domain/partners/office-finance";
import { brDate } from "@/domain/partners/office-tasks";
import type { FinanceClientOption } from "@/server/accountant-portal/finance";
import { formatCurrency } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ClientSelect } from "./client-select";
import { MoneyInput, moneyText } from "./money-input";
import { useRun, type PortalAction } from "./use-run";

// ---------------------------------------------------------------------------
// Campos
// ---------------------------------------------------------------------------

/** O que está escrito nos campos. */
export interface EntryDraft {
  description: string;
  category: FinanceCategory | "";
  amount: string;
  dueDate: string;
  clientId: string;
  method: PaymentMethod | "";
  document: string;
  note: string;
}
export const EMPTY_DRAFT: EntryDraft = { description: "", category: "", amount: "", dueDate: "", clientId: "", method: "", document: "", note: "" };
export const draftOf = (e: EntryFields): EntryDraft => ({
  description: e.description,
  category: e.category,
  amount: moneyText(e.amount),
  dueDate: e.dueDate,
  clientId: e.clientId ?? "",
  method: e.method ?? "",
  document: e.document ?? "",
  note: e.note ?? "",
});
export const fieldsOf = (d: EntryDraft): EntryFields => ({
  description: d.description.trim(),
  category: d.category as FinanceCategory,
  amount: parseMoneyInput(d.amount),
  dueDate: d.dueDate,
  clientId: d.clientId || undefined,
  method: d.method || undefined,
  document: d.document.trim() || undefined,
  note: d.note.trim() || undefined,
});

export const methodOptions = [{ value: "", label: "Não informada" }, ...PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))];

export interface EntryFieldsProps {
  kind: EntryKind;
  draft: EntryDraft;
  set: (patch: Partial<EntryDraft>) => void;
  clients: readonly FinanceClientOption[];
  /** Já pago: valor e vencimento só mudam depois de desfazer a baixa. */
  closed?: boolean;
  /** Honorário: categoria e cliente são os dele. */
  fee?: boolean;
  /** Campos que cada tela põe depois dos principais. */
  children?: React.ReactNode;
}

export function EntryFieldsGrid({ kind, draft, set, clients, closed, fee, children }: EntryFieldsProps) {
  const income = kind === "receber";
  return (
    <>
      <FormField label="Descrição" htmlFor="fe-description" required className="sm:col-span-2" hint={income && draft.clientId ? "O cliente lê este texto na cobrança e no app." : undefined}>
        <Input
          id="fe-description"
          value={draft.description}
          onChange={(e) => set({ description: e.target.value })}
          required
          minLength={2}
          maxLength={MAX_DESCRIPTION}
          placeholder={income ? "Ex.: Abertura de empresa" : "Ex.: Aluguel da sala"}
        />
      </FormField>
      <FormField label="Valor" htmlFor="fe-amount" required hint={closed ? "Para mudar, desfaça a baixa antes." : undefined}>
        <MoneyInput id="fe-amount" value={draft.amount} onValue={(amount) => set({ amount })} required disabled={closed} />
      </FormField>
      <FormField label="Vencimento" htmlFor="fe-due" required>
        <DateInput id="fe-due" value={draft.dueDate} onChange={(e) => set({ dueDate: e.target.value })} required disabled={closed} />
      </FormField>
      <FormField label="Categoria" htmlFor="fe-category" required>
        <Select id="fe-category" value={draft.category} onChange={(e) => set({ category: e.target.value as FinanceCategory })} required disabled={fee} placeholder="Escolha" options={categoriesOf(kind).map((c) => ({ value: c.key, label: c.label }))} />
      </FormField>
      <FormField label={income ? "De qual cliente" : "Por qual cliente"}>
        <ClientSelect clients={clients} value={draft.clientId} onChange={(clientId) => set({ clientId })} disabled={fee} label="Cliente" placeholder={income ? "Nenhum" : "Nenhum: é do escritório"} extra={[{ id: "", name: income ? "Nenhum" : "Nenhum: é do escritório" }]} />
      </FormField>
      {children}
      <details className="sm:col-span-2" open={Boolean(draft.method || draft.document || draft.note) || undefined}>
        <summary className="cursor-pointer py-1 text-sm font-medium text-foreground">Forma, nº do documento e observações</summary>
        <div className="mt-2 grid gap-4 sm:grid-cols-2">
          <FormField label={income ? "Como recebe" : "Como paga"} htmlFor="fe-method">
            <Select id="fe-method" value={draft.method} onChange={(e) => set({ method: e.target.value as PaymentMethod | "" })} options={methodOptions} />
          </FormField>
          <FormField label="Nº do documento" htmlFor="fe-document">
            <Input id="fe-document" value={draft.document} onChange={(e) => set({ document: e.target.value })} maxLength={MAX_DOCUMENT} placeholder="Nota, boleto ou contrato" />
          </FormField>
          <FormField label="Observações" htmlFor="fe-note" className="sm:col-span-2" hint="Só o escritório vê.">
            <Textarea id="fe-note" value={draft.note} onChange={(e) => set({ note: e.target.value })} rows={2} maxLength={MAX_NOTE} />
          </FormField>
        </div>
      </details>
    </>
  );
}

// ---------------------------------------------------------------------------
// Novo lançamento
// ---------------------------------------------------------------------------

export interface NewEntryProps {
  officeId: string;
  today: string;
  clients: readonly FinanceClientOption[];
  create: PortalAction<{ created: number }>;
  /** O que a tela está filtrando já vem escolhido. */
  kind?: EntryKind;
  clientId?: string;
}

export function NewEntryButton({ label = "Novo lançamento", variant, ...props }: NewEntryProps & { label?: string; variant?: "primary" | "outline" }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        <Plus /> {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg">{open ? <NewEntryForm {...props} onClose={() => setOpen(false)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

type Times = "uma" | "repete" | "parcelado";
const START = { times: "uma" as Times, frequency: "mensal" as Frequency, until: "", count: "3", mode: "total" as InstallmentMode, every: "mensal" as Frequency, paid: false, paidOn: "" };
const frequencyOptions = FREQUENCIES.map((f) => ({ value: f, label: FREQUENCY_LABELS[f] }));

function NewEntryForm({ officeId, today, clients, create, kind: startKind = "pagar", clientId, onClose }: NewEntryProps & { onClose: () => void }) {
  const start = { ...EMPTY_DRAFT, clientId: clients.some((c) => c.id === clientId) ? (clientId ?? "") : "" };
  const [kind, setKind] = React.useState<EntryKind>(startKind);
  const [typed, setTyped] = React.useState<EntryDraft>(start);
  const [x, setX] = React.useState(START);
  /** "Salvar e lançar outro": a janela continua aberta, com os campos vazios. */
  const again = React.useRef(false);
  const first = React.useRef<HTMLFormElement>(null);
  const { error, setError, pending, run } = useRun(create, () => {
    if (!again.current) return onClose();
    setTyped({ ...start, clientId: "" });
    setX(START);
    first.current?.querySelector<HTMLInputElement>("#fe-description")?.focus();
  });
  const more = (patch: Partial<typeof START>) => setX((s) => ({ ...s, ...patch }));
  // A categoria acompanha a descrição até alguém escolher uma.
  const draft = { ...typed, category: typed.category || guessCategory(kind, typed.description) || "" } as EntryDraft;
  const income = kind === "receber";
  const paidOn = x.paidOn || (draft.dueDate && draft.dueDate < today ? draft.dueDate : today);
  const input: NewEntryInput = {
    kind,
    ...fieldsOf(draft),
    repeat: x.times === "repete" ? { frequency: x.frequency, until: x.until || undefined } : undefined,
    installments: x.times === "parcelado" ? { count: Number(x.count) || 0, mode: x.mode, every: x.every } : undefined,
    paidOn: x.paid ? paidOn : undefined,
  };
  const ready = input.dueDate && Number.isFinite(input.amount) && !newEntryProblem({ ...input, description: "ok", category: categoriesOf(kind)[0].key }, today);
  const parts = ready && input.installments ? installmentsOf(input.amount, input.dueDate, input.installments) : null;
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    again.current = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "outro";
    const problem = newEntryProblem(input, today);
    if (problem) return setError(problem);
    run({ officeId, ...input }, ({ created }) => (created > 1 ? `${created} lançamentos criados` : `Lançado para ${brDate(input.dueDate)}`));
  };
  return (
    <form ref={first} className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>Novo lançamento</DialogTitle>
        <DialogDescription>O que o escritório tem a receber ou a pagar, uma vez ou sempre.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid content-start gap-4 py-3 sm:grid-cols-2">
        <SegmentedControl
          className="justify-self-start sm:col-span-2"
          aria-label="Tipo"
          options={(["pagar", "receber"] as const).map((k) => ({ value: k, label: ENTRY_KIND_LABELS[k] }))}
          value={kind}
          onChange={(k) => {
            setKind(k);
            setTyped((d) => ({ ...d, category: "" }));
          }}
        />
        <EntryFieldsGrid kind={kind} draft={draft} set={(patch) => setTyped((d) => ({ ...d, ...patch }))} clients={clients}>
          <div className="flex flex-col gap-3 rounded-lg border border-border p-3 sm:col-span-2">
            <SegmentedControl
              className="self-start"
              aria-label="Quantas vezes"
              options={[
                { value: "uma", label: "Uma vez" },
                { value: "repete", label: "Repete" },
                { value: "parcelado", label: "Parcelado" },
              ]}
              value={x.times}
              onChange={(times) => more({ times })}
            />
            {x.times === "repete" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="De quanto em quanto tempo" htmlFor="fe-frequency">
                  <Select id="fe-frequency" value={x.frequency} onChange={(e) => more({ frequency: e.target.value as Frequency })} options={frequencyOptions} />
                </FormField>
                <FormField label="Termina em" htmlFor="fe-until" hint="Vazio: continua até alguém encerrar.">
                  <DateInput id="fe-until" value={x.until} min={draft.dueDate || undefined} onChange={(e) => more({ until: e.target.value })} />
                </FormField>
                {ready ? <p className="text-sm text-muted sm:col-span-2">{ruleLabel({ frequency: x.frequency, start: input.dueDate, until: x.until || undefined, terms: [] }, today)}. Os próximos entram sozinhos.</p> : null}
                {draft.category === "honorarios" ? (
                  <p className="text-sm text-muted sm:col-span-2">
                    Honorário mensal de cliente?{" "}
                    <Link href="/portal-contador/financeiro/honorarios" className="text-brand-fg hover:underline">
                      Defina em Honorários
                    </Link>
                    : lá dá para reajustar todos de uma vez.
                  </p>
                ) : null}
              </div>
            ) : null}
            {x.times === "parcelado" ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <FormField label="Parcelas" htmlFor="fe-count" required>
                  <Input id="fe-count" type="number" inputMode="numeric" min={MIN_INSTALLMENTS} max={MAX_INSTALLMENTS} value={x.count} onChange={(e) => more({ count: e.target.value })} required />
                </FormField>
                <FormField label="O valor é" htmlFor="fe-mode">
                  <Select
                    id="fe-mode"
                    value={x.mode}
                    onChange={(e) => more({ mode: e.target.value as InstallmentMode })}
                    options={[
                      { value: "total", label: "O total" },
                      { value: "parcela", label: "De cada parcela" },
                    ]}
                  />
                </FormField>
                <FormField label="Vencem" htmlFor="fe-every" className="max-sm:col-span-2">
                  <Select id="fe-every" value={x.every} onChange={(e) => more({ every: e.target.value as Frequency })} options={frequencyOptions} />
                </FormField>
                {parts ? <p className="col-span-full text-sm text-muted">{partsText(parts)}</p> : null}
              </div>
            ) : null}
            <Checkbox checked={x.paid} onCheckedChange={(on) => more({ paid: on === true })} label={`${x.times === "uma" ? "Já foi" : "A primeira já foi"} ${income ? "recebida" : "paga"}`} />
            {x.paid ? (
              <FormField label={income ? "Recebida em" : "Paga em"} htmlFor="fe-paid-on" required className="sm:w-1/2">
                <DateInput id="fe-paid-on" value={paidOn} max={today} onChange={(e) => more({ paidOn: e.target.value })} required />
              </FormField>
            ) : null}
          </div>
        </EntryFieldsGrid>
        <div className="sm:col-span-2">
          <FormError message={error} />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" variant="outline" value="outro" disabled={pending}>
          Salvar e lançar outro
        </Button>
        <Button type="submit" loading={pending}>
          Salvar
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "3 de R$ 33,33, a última de R$ 33,34. De 10/01/2027 a 10/03/2027." */
function partsText(parts: ReturnType<typeof installmentsOf>): string {
  const [first, last] = [parts[0], parts[parts.length - 1]];
  const different = first.amount === last.amount ? "" : `, a última de ${formatCurrency(last.amount)}`;
  return `${parts.length} de ${formatCurrency(first.amount)}${different}. De ${brDate(first.dueDate)} a ${brDate(last.dueDate)}.`;
}
