"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, FileDown, Plus } from "lucide-react";
import { STANDALONE_DESCRIPTION_MAX, STANDALONE_MAX_MONTHS } from "@/domain/standalone-billing";
import type { Billing } from "@/domain/types";
import { formatCurrency, formatDateKey, plural } from "@/lib/format";
import { parseMoneyInput } from "@/domain/stock";
import { createStandaloneBillingsAction, emitBillingAtBankAction } from "@/server/finance/actions";
import type { StandaloneClientOption } from "@/server/finance/standalone";
import { BILLING_TYPE_LABELS } from "@/components/clients/labels";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Checkbox } from "@/components/ui/checkbox";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";

const TYPES: Billing["type"][] = ["servico", "mensalidade", "setup", "hardware"];
const EMPTY = { clientId: "", description: "", type: "servico" as Billing["type"], amount: "", dueDate: "", months: "1" };

/** Depois de criar: o que houve com o boleto da primeira. */
interface Done {
  reference: string;
  count: number;
  clientId: string;
  billingId: string;
  /** undefined: o boleto não foi pedido agora. */
  boleto?: { ok: boolean; message: string };
}

/**
 * «Nova cobrança»: cobrar um cliente sem contrato. Com o banco conectado (e a permissão), o boleto da primeira já sai
 * na hora; as dos meses seguintes vão ao banco sozinhas, perto do vencimento.
 */
export function NewBillingButton({ clients, canEmit, leadDays, today }: { clients: StandaloneClientOption[]; canEmit: boolean; leadDays: number | null; today: string }) {
  const id = React.useId();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState(EMPTY);
  const [emitNow, setEmitNow] = React.useState(true);
  const [done, setDone] = React.useState<Done | null>(null);
  const [pending, startTransition] = React.useTransition();
  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));

  const amount = parseMoneyInput(form.amount) || 0;
  const months = Number(form.months) || 0;
  const missing = clients.find((c) => c.value === form.clientId)?.missing ?? [];
  const emit = canEmit && emitNow && missing.length === 0;
  const pastDue = Boolean(form.dueDate) && form.dueDate < today;
  const valid = Boolean(form.clientId) && form.description.trim().length >= 3 && amount > 0 && Boolean(form.dueDate) && !pastDue && months >= 1 && months <= STANDALONE_MAX_MONTHS;

  const start = () => {
    setForm(EMPTY);
    setEmitNow(true);
    setDone(null);
    setOpen(true);
  };

  const submit = () =>
    startTransition(async () => {
      const created = await createStandaloneBillingsAction({ clientId: form.clientId, description: form.description, type: form.type, amount, dueDate: form.dueDate, months });
      if (!created.ok) {
        toast.error(created.error);
        return;
      }
      const { reference, billingIds } = created.data;
      const result: Done = { reference, count: billingIds.length, clientId: form.clientId, billingId: billingIds[0] };
      if (emit) {
        // A cobrança já existe: falha aqui (inclusive de rede) não pode parecer que nada foi criado.
        try {
          const sent = await emitBillingAtBankAction({ billingId: billingIds[0] });
          result.boleto = sent.ok ? { ok: sent.data.kind === "emitido", message: sent.data.message } : { ok: false, message: sent.error };
        } catch {
          result.boleto = { ok: false, message: "Sem resposta do sistema: confira a situação do boleto na lista antes de tentar de novo." };
        }
      }
      setDone(result);
      router.refresh();
    });

  return (
    <>
      <Button onClick={start} className="h-11 md:h-9 pointer-coarse:h-11">
        <Plus /> Nova cobrança
      </Button>
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>{done ? `Cobrança ${done.reference} criada` : "Nova cobrança"}</DialogTitle>
            <DialogDescription>{done ? (done.count > 1 ? `${done.count} cobranças, uma por mês.` : "Já está na lista de cobranças.") : "Cobre um cliente direto, sem contrato."}</DialogDescription>
          </DialogHeader>
          {done ? (
            <DialogBody className="grid gap-3 text-sm">
              {done.boleto ? (
                <p className="flex items-start gap-2" role="status">
                  {done.boleto.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-fg" aria-hidden /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-fg" aria-hidden />}
                  <span>{done.boleto.message}</span>
                </p>
              ) : (
                <p role="status">O boleto ainda não foi emitido: use o menu da cobrança na lista.</p>
              )}
              <p className="text-muted">Para enviar ao cliente, registrar pagamento ou cancelar, use o menu da cobrança.</p>
            </DialogBody>
          ) : (
            <DialogBody className="grid gap-4">
              <FormField label="Cliente" htmlFor={`${id}-c`} required>
                <Select id={`${id}-c`} value={form.clientId} onChange={(e) => set({ clientId: e.target.value })} placeholder="Selecione o cliente" options={clients.map(({ value, label }) => ({ value, label }))} />
              </FormField>
              {missing.length > 0 ? (
                <p className="rounded-md bg-warning-soft px-3 py-2 text-xs text-warning-fg">
                  Para o banco aceitar o boleto, falta no cadastro: {missing.join(", ")}.{" "}
                  <Link href={`/clientes/${form.clientId}?editar=boleto`} className="font-medium underline underline-offset-2">
                    Completar cadastro
                  </Link>
                </p>
              ) : null}
              <FormField label="O que está sendo cobrado" htmlFor={`${id}-d`} required hint="Aparece no boleto e na mensagem ao cliente.">
                <Input id={`${id}-d`} value={form.description} maxLength={STANDALONE_DESCRIPTION_MAX} onChange={(e) => set({ description: e.target.value })} placeholder="Ex.: Consultoria de janeiro" className="h-11 md:h-9" />
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Valor" htmlFor={`${id}-v`} required>
                  <Input id={`${id}-v`} inputMode="decimal" value={form.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="0,00" className="h-11 md:h-9" />
                </FormField>
                <FormField label={months > 1 ? "Primeiro vencimento" : "Vencimento"} htmlFor={`${id}-u`} required error={pastDue ? "Escolha hoje ou uma data futura" : undefined}>
                  <DateInput id={`${id}-u`} min={today} value={form.dueDate} onChange={(e) => set({ dueDate: e.target.value })} className="h-11 md:h-9" />
                </FormField>
                <FormField label="Tipo" htmlFor={`${id}-t`} required>
                  <Select id={`${id}-t`} value={form.type} onChange={(e) => set({ type: e.target.value as Billing["type"] })} options={TYPES.map((t) => ({ value: t, label: BILLING_TYPE_LABELS[t] }))} />
                </FormField>
                <FormField label="Quantos meses" htmlFor={`${id}-m`} required hint={`1 = uma vez só. Até ${STANDALONE_MAX_MONTHS}.`}>
                  <Input id={`${id}-m`} inputMode="numeric" value={form.months} onChange={(e) => set({ months: e.target.value.replace(/\D/g, "").slice(0, 2) })} className="h-11 md:h-9" />
                </FormField>
              </div>
              {canEmit && missing.length === 0 ? (
                <label htmlFor={`${id}-e`} className="flex min-h-11 items-center gap-2 text-sm md:min-h-0">
                  <Checkbox id={`${id}-e`} checked={emitNow} onCheckedChange={(v) => setEmitNow(v === true)} />
                  Emitir o boleto {months > 1 ? "do primeiro mês " : ""}agora no banco
                </label>
              ) : null}
              {valid ? (
                <p className="rounded-md bg-surface-muted px-3 py-2 text-xs text-muted">
                  {months > 1 ? `${plural(months, "cobrança")} de ${formatCurrency(amount)}, uma por mês a partir de ${formatDateKey(form.dueDate, "dd/MM/yyyy")} (total ${formatCurrency(amount * months)}).` : `${formatCurrency(amount)} com vencimento em ${formatDateKey(form.dueDate, "dd/MM/yyyy")}.`}
                  {leadDays !== null && (months > 1 || !emit) ? ` ${emit ? "Os próximos boletos vão" : "O boleto vai"} ao banco sozinho${emit ? "s" : ""} ${plural(leadDays, "dia")} antes do vencimento.` : ""}
                </p>
              ) : null}
            </DialogBody>
          )}
          <DialogFooter>
            {done ? (
              <>
                {done.boleto?.ok ? (
                  <a href={`/api/financeiro/cobrancas/${done.billingId}/boleto`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline", className: "h-11 md:h-9" })}>
                    <FileDown /> Boleto em PDF
                  </a>
                ) : null}
                <Link href={`/financeiro/cobrancas?cliente=${done.clientId}&aba=todas`} onClick={() => setOpen(false)} className={buttonVariants({ className: "h-11 md:h-9" })}>
                  Ver cobrança
                </Link>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={() => setOpen(false)} disabled={pending} className="h-11 md:h-9">
                  Cancelar
                </Button>
                <Button onClick={submit} loading={pending} disabled={!valid} className="h-11 md:h-9">
                  {emit ? "Criar e emitir boleto" : "Criar cobrança"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
