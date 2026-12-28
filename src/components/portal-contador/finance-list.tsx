"use client";

/** Financeiro do escritório: os lançamentos da tela, com baixa, cobrança, alteração e cancelamento. */
import * as React from "react";
import { Ban, Check, Pencil, Repeat, RotateCcw, SearchX } from "lucide-react";
import { parseMoneyInput } from "@/domain/stock";
import { CHARGE_AHEAD_DAYS, chargeItems } from "@/domain/partners/office-charges";
import {
  PAYMENT_METHOD_LABELS,
  categoryLabel,
  entryText,
  entryTitle,
  fieldsProblem,
  inEntrySituation,
  isLate,
  isTold,
  listSums,
  paidWord,
  sumAmounts,
  sumsText,
  type EntryKind,
  type PaymentMethod,
} from "@/domain/partners/office-finance";
import { brDate, competenceLabel } from "@/domain/partners/office-tasks";
import type { EntryOutcome, EntrySync, FinanceClientOption, FinanceRow } from "@/server/accountant-portal/finance";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerBody, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { focusPanel } from "./app-parts";
import { ChargeButton, type ChargeAction } from "./finance-charge";
import { EntryFieldsGrid, draftOf, fieldsOf, methodOptions } from "./finance-form";
import { BulkBar, MarkAll, useMarked } from "./marked";
import { MoneyInput, moneyText } from "./money-input";
import { useRun, type PortalAction } from "./use-run";

export interface FinanceActions {
  change: PortalAction<EntryOutcome>;
  changeFollowing: PortalAction<EntrySync>;
  charge: ChargeAction;
}
export interface FinanceListProps {
  officeId: string;
  today: string;
  rows: readonly FinanceRow[];
  clients: readonly FinanceClientOption[];
  /** Sem elas, a gaveta é de leitura. */
  actions?: FinanceActions;
}

const doneWord = (kind: EntryKind) => (kind === "receber" ? "Recebi" : "Paguei");

function EntryBadge({ entry, today }: { entry: FinanceRow; today: string }) {
  const variant: BadgeProps["variant"] = entry.status === "pago" ? "success" : entry.status === "cancelado" ? "muted" : isLate(entry, today) ? "danger" : inEntrySituation(entry, "hoje", today) ? "warning" : "outline";
  return (
    <>
      {entry.open && isTold(entry) ? (
        <Badge size="sm" variant="info">
          Cliente avisou que pagou
        </Badge>
      ) : null}
      <Badge size="sm" variant={variant}>
        {entryText(entry, today)}
      </Badge>
    </>
  );
}

/** Entrada em verde com mais, saída com menos: o sinal diz o mesmo que a cor. */
function EntryAmount({ entry, className }: { entry: FinanceRow; className?: string }) {
  const income = entry.kind === "receber";
  return (
    <span className={cn("whitespace-nowrap font-semibold tabular-nums", entry.status === "cancelado" ? "text-muted line-through" : income ? "text-success-fg" : "text-foreground", className)}>
      {income ? "+" : "−"} {formatCurrency(entry.paidAmount ?? entry.amount)}
    </span>
  );
}

export function FinanceList({ officeId, today, rows, clients, actions }: FinanceListProps) {
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [paying, setPaying] = React.useState<readonly FinanceRow[] | null>(null);
  const [cancelling, setCancelling] = React.useState(false);
  const open = rows.filter((e) => e.open);
  const marked = useMarked(open);
  const { selected } = marked;
  const done = () => {
    setPaying(null);
    setCancelling(false);
    marked.clear();
  };
  const sums = listSums(selected);
  const canCharge = (e: FinanceRow) => Boolean(e.clientId) && isLate(e, today) && !isTold(e);
  // Os botões têm largura fixa: os valores ficam um embaixo do outro.
  const columns = !actions ? "md:grid-cols-[minmax(0,1fr)_auto_7.5rem]" : rows.some(canCharge) ? "md:grid-cols-[minmax(0,1fr)_auto_7.5rem_12rem]" : "md:grid-cols-[minmax(0,1fr)_auto_7.5rem_6rem]";
  return (
    <>
      {actions ? <MarkAll marked={marked} total={open.length} label={`Marcar os ${open.length} em aberto desta página`} /> : null}
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {rows.map((e) => (
          <li key={e.id} className="flex gap-3 p-3">
            {actions ? <Checkbox className="mt-0.5" checked={e.open && marked.has(e.id)} disabled={!e.open} aria-label={`Marcar ${entryTitle(e)}${e.clientName ? ` de ${e.clientName}` : ""}`} onCheckedChange={(on) => marked.toggle(e.id, on === true)} /> : null}
            {/* No celular: nome e valor em cima, situação e botões embaixo. No computador, uma linha só. */}
            <div className={cn("grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2", columns)}>
              <button type="button" onClick={() => setOpenId(e.id)} className="group min-w-0 self-start text-left">
                <span className={cn("font-medium group-hover:text-brand-fg group-hover:underline", e.open ? "text-foreground" : "text-muted")}>{entryTitle(e)}</span>
                <span className="mt-0.5 block text-sm text-muted">
                  {[e.clientName, categoryLabel(e.category)].filter(Boolean).join(" · ")}
                  {e.repeats ? <Repeat className="ml-1.5 inline size-3.5 align-[-0.15em]" aria-label="Se repete" /> : null}
                </span>
              </button>
              <EntryAmount entry={e} className="self-start text-right md:order-3 md:self-center" />
              <div className="flex flex-wrap items-center gap-1.5 md:order-2 md:justify-end">
                <EntryBadge entry={e} today={today} />
              </div>
              <div className="flex justify-end gap-2 md:order-4">
                {actions && e.open ? (
                  <>
                    {e.clientId && canCharge(e) ? <ChargeButton officeId={officeId} clientId={e.clientId} clientName={e.clientName} charge={actions.charge} size="sm" className="max-sm:hidden" /> : null}
                    <Button size="sm" variant="outline" onClick={() => setPaying([e])} aria-label={`${doneWord(e.kind)}: ${entryTitle(e)}${e.clientName ? ` de ${e.clientName}` : ""}`}>
                      <Check /> {doneWord(e.kind)}
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {actions ? (
        <>
          <BulkBar label="Lançamentos marcados" count={selected.length} onClear={marked.clear}>
            <span className="text-sm text-muted max-sm:w-full">{sumsText(sums)}</span>
            <Button size="sm" onClick={() => setPaying(selected)}>
              <Check /> Dar baixa
            </Button>
            <Button size="sm" variant="outline" onClick={() => setCancelling(true)}>
              <Ban /> Cancelar
            </Button>
          </BulkBar>
          <Dialog open={Boolean(paying)} onOpenChange={(o) => !o && setPaying(null)}>
            <DialogContent>{paying ? <PayForm officeId={officeId} today={today} entries={paying} change={actions.change} onDone={done} onClose={() => setPaying(null)} /> : null}</DialogContent>
          </Dialog>
          <Dialog open={cancelling} onOpenChange={setCancelling}>
            <DialogContent size="sm">{cancelling ? <CancelForm officeId={officeId} entries={selected} change={actions.change} onDone={done} onClose={() => setCancelling(false)} /> : null}</DialogContent>
          </Dialog>
        </>
      ) : null}
      <Drawer open={Boolean(openId && rows.some((e) => e.id === openId))} onOpenChange={(o) => !o && setOpenId(null)}>
        <DrawerContent onOpenAutoFocus={focusPanel}>
          {rows
            .filter((e) => e.id === openId)
            .map((e) => (
              <EntryDetail key={e.id} officeId={officeId} today={today} entry={e} clients={clients} actions={actions} onClose={() => setOpenId(null)} />
            ))}
        </DrawerContent>
      </Drawer>
    </>
  );
}

/** O que mudou e o que não deu, num aviso só. */
const outcomeText = (one: string, many: (n: number) => string) => (r: EntryOutcome) =>
  r.refused.length ? `${r.changed === 1 ? "1 mudou" : `${r.changed} mudaram`}; ${r.refused.length} não: ${r.refused[0].reason}` : r.changed === 1 ? one : many(r.changed);

// ---------------------------------------------------------------------------
// Baixa
// ---------------------------------------------------------------------------

interface PayDraft {
  on: string;
  amount: string;
  method: PaymentMethod | "";
  rest: "aberto" | "nada";
}
const payOf = (entries: readonly FinanceRow[], today: string): PayDraft => ({ on: today, amount: entries.length === 1 ? moneyText(entries[0].amount) : "", method: entries.length === 1 ? (entries[0].method ?? "") : "", rest: "aberto" });
/** Quanto falta (positivo) ou passou (negativo) do previsto. */
const missingOf = (e: FinanceRow, d: PayDraft) => {
  const paid = parseMoneyInput(d.amount);
  return Number.isFinite(paid) ? sumAmounts([e.amount, -paid]) : 0;
};
const payChange = (entries: readonly FinanceRow[], d: PayDraft) => ({
  kind: "baixar",
  on: d.on,
  method: d.method,
  ...(entries.length === 1 ? { amount: parseMoneyInput(d.amount), rest: missingOf(entries[0], d) > 0 ? d.rest : undefined } : {}),
});

function PayFields({ entries, today, draft, set }: { entries: readonly FinanceRow[]; today: string; draft: PayDraft; set: (patch: Partial<PayDraft>) => void }) {
  const [entry] = entries;
  const single = entries.length === 1;
  const income = entry.kind === "receber";
  const missing = single ? missingOf(entry, draft) : 0;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField label={single ? (income ? "Recebido em" : "Pago em") : "Data"} htmlFor="fp-on" required>
        <DateInput id="fp-on" value={draft.on} max={today} onChange={(e) => set({ on: e.target.value })} required />
        {single && entry.dueDate < today && draft.on !== entry.dueDate ? (
          <button type="button" className="self-start text-xs text-brand-fg hover:underline" onClick={() => set({ on: entry.dueDate })}>
            Foi no vencimento, {brDate(entry.dueDate)}
          </button>
        ) : null}
      </FormField>
      {single ? (
        <FormField label="Valor" htmlFor="fp-amount" required hint={missing < 0 ? `${formatCurrency(-missing)} a mais que o previsto.` : undefined}>
          <MoneyInput id="fp-amount" value={draft.amount} onValue={(amount) => set({ amount })} required />
        </FormField>
      ) : null}
      <FormField label="Forma" htmlFor="fp-method">
        <Select id="fp-method" value={draft.method} onChange={(e) => set({ method: e.target.value as PaymentMethod | "" })} options={methodOptions} />
      </FormField>
      {missing > 0 ? (
        <div className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2.5 text-sm sm:col-span-2">
          <p className="font-medium text-warning-fg">Faltam {formatCurrency(missing)}</p>
          <SegmentedControl
            className="self-start"
            aria-label="O que falta"
            options={[
              { value: "aberto", label: "Continua em aberto" },
              { value: "nada", label: "Não é mais devido" },
            ]}
            value={draft.rest}
            onChange={(rest) => set({ rest })}
          />
        </div>
      ) : null}
    </div>
  );
}

function PayForm({ officeId, today, entries, change, onDone, onClose }: { officeId: string; today: string; entries: readonly FinanceRow[]; change: FinanceActions["change"]; onDone: () => void; onClose: () => void }) {
  const [draft, setDraft] = React.useState(() => payOf(entries, today));
  const { error, pending, run } = useRun(change, onDone);
  const [entry] = entries;
  const single = entries.length === 1;
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        run({ officeId, ids: entries.map((x) => x.id), change: payChange(entries, draft) }, outcomeText(`${paidWord(entry.kind)}: ${entryTitle(entry)}`, (n) => `Baixa em ${n} lançamentos`));
      }}
    >
      <DialogHeader>
        <DialogTitle>{single ? `${doneWord(entry.kind)}: ${entryTitle(entry)}` : `Dar baixa em ${entries.length} lançamentos`}</DialogTitle>
        <DialogDescription>{single ? (entry.clientName ?? categoryLabel(entry.category)) : `${sumsText(listSums(entries))}. Cada um pelo valor cheio.`}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        <PayFields entries={entries} today={today} draft={draft} set={(patch) => setDraft((d) => ({ ...d, ...patch }))} />
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Voltar
        </Button>
        <Button type="submit" loading={pending}>
          Dar baixa
        </Button>
      </DialogFooter>
    </form>
  );
}

function CancelForm({ officeId, entries, change, onDone, onClose }: { officeId: string; entries: readonly FinanceRow[]; change: FinanceActions["change"]; onDone: () => void; onClose: () => void }) {
  const [reason, setReason] = React.useState("");
  const { error, pending, run } = useRun(change, onDone);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run({ officeId, ids: entries.map((x) => x.id), change: { kind: "cancelar", reason } }, outcomeText("Lançamento cancelado", (n) => `${n} lançamentos cancelados`));
      }}
    >
      <DialogHeader>
        <DialogTitle>{entries.length === 1 ? "Cancelar o lançamento?" : `Cancelar ${entries.length} lançamentos?`}</DialogTitle>
        <DialogDescription>Saem das contas e ficam em Cancelados. Dá para reabrir. Os próximos das repetições continuam.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3 py-3">
        <ReasonField value={reason} onChange={setReason} />
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Voltar
        </Button>
        <Button type="submit" loading={pending}>
          Cancelar {entries.length === 1 ? "lançamento" : "lançamentos"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ReasonField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <FormField label="Motivo" htmlFor="fc-reason" hint="Opcional. Só o escritório vê.">
      <Input id="fc-reason" value={value} onChange={(e) => onChange(e.target.value)} maxLength={300} placeholder="Ex.: lançado em duplicidade" />
    </FormField>
  );
}

// ---------------------------------------------------------------------------
// Detalhes
// ---------------------------------------------------------------------------

type Mode = "ver" | "baixar" | "editar" | "cancelar";
type Reach = "este" | "proximos";

function EntryDetail({ officeId, today, entry, clients, actions, onClose }: { officeId: string; today: string; entry: FinanceRow; clients: readonly FinanceClientOption[]; actions?: FinanceActions; onClose: () => void }) {
  const [mode, setMode] = React.useState<Mode>("ver");
  const [pay, setPay] = React.useState(() => payOf([entry], today));
  const [draft, setDraft] = React.useState(() => draftOf(entry));
  const [reach, setReach] = React.useState<Reach>("este");
  const [until, setUntil] = React.useState(entry.repeats?.until ?? "");
  const [reason, setReason] = React.useState("");
  const back = () => setMode("ver");
  const one = useRun(actions?.change, back);
  const following = useRun(actions?.changeFollowing, back);
  const pending = one.pending || following.pending;
  const { installment, repeats } = entry;
  /** O que dá para mudar daqui em diante: a repetição inteira ou, nas parcelas, só cancelar as que faltam. */
  const canReach = entry.open && (Boolean(repeats) || (mode === "cancelar" && installment !== undefined && installment.n < installment.of));
  const next = canReach && reach === "proximos";

  const go = (to: Mode) => {
    one.setError(null);
    following.setError(null);
    setPay(payOf([entry], today));
    setDraft(draftOf(entry));
    setReach("este");
    setUntil(repeats?.until ?? "");
    setReason("");
    setMode(to);
  };
  const apply = (change: Record<string, unknown>, message: string, then?: () => void) => one.run({ officeId, ids: [entry.id], change }, message, then);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "baixar") return apply(payChange([entry], pay), `${paidWord(entry.kind)}: ${entryTitle(entry)}`);
    if (mode === "cancelar") {
      if (!next) return apply({ kind: "cancelar", reason }, "Lançamento cancelado", onClose);
      return following.run({ officeId, id: entry.id, change: { kind: "cancelar", reason } }, installment ? "Parcelas canceladas" : "Repetição encerrada", onClose);
    }
    const fields = fieldsOf(draft);
    const problem = fieldsProblem(entry.kind, fields, today);
    if (problem) return (next ? following : one).setError(problem);
    if (!next) return apply({ kind: "editar", fields }, "Lançamento alterado");
    following.run({ officeId, id: entry.id, change: { kind: "editar", fields, until: repeats?.fee ? undefined : until || null } }, "Este e os próximos foram alterados");
  };

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <DrawerHeader>
        <DrawerTitle className="break-words">{entryTitle(entry)}</DrawerTitle>
        <DrawerDescription>{[entry.clientName, categoryLabel(entry.category)].filter(Boolean).join(" · ")}</DrawerDescription>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <EntryAmount entry={entry} className="text-lg" />
          <EntryBadge entry={entry} today={today} />
        </div>
      </DrawerHeader>
      <DrawerBody className="flex flex-col gap-5">
        <FormError message={one.error ?? following.error} />
        {mode === "baixar" ? <PayFields entries={[entry]} today={today} draft={pay} set={(patch) => setPay((d) => ({ ...d, ...patch }))} /> : null}
        {mode === "editar" ? (
          <>
            {canReach ? <ReachChoice value={reach} onChange={setReach} next="Este e os próximos" /> : null}
            <div className="grid content-start gap-4 sm:grid-cols-2">
              <EntryFieldsGrid kind={entry.kind} draft={draft} set={(patch) => setDraft((d) => ({ ...d, ...patch }))} clients={clients} closed={!entry.open} fee={repeats?.fee}>
                {next && !repeats?.fee ? (
                  <FormField label="A repetição termina em" htmlFor="fe-until" hint="Vazio: continua até alguém encerrar.">
                    <DateInput id="fe-until" value={until} min={draft.dueDate} onChange={(e) => setUntil(e.target.value)} />
                  </FormField>
                ) : null}
              </EntryFieldsGrid>
            </div>
            {next ? <p className="text-sm text-muted">Os que alguém já mudou à mão, cobrou, deu baixa ou cancelou ficam como estão. {repeats?.monthly ? "" : "Para trocar o dia da semana, encerre esta repetição e crie outra."}</p> : null}
          </>
        ) : null}
        {mode === "cancelar" ? (
          <>
            {canReach ? <ReachChoice value={reach} onChange={setReach} next={installment ? "Esta parcela e as próximas" : "Este e os próximos"} /> : null}
            <p className="text-sm text-muted">{next ? (repeats?.fee ? "O honorário deixa de ser cobrado deste mês em diante. Dá para voltar a cobrar em Honorários." : "Nada mais é lançado daqui em diante.") : "Sai das contas e fica em Cancelados. Dá para reabrir."}</p>
            <ReasonField value={reason} onChange={setReason} />
          </>
        ) : null}
        {mode === "ver" ? <EntryView officeId={officeId} entry={entry} today={today} actions={actions} pending={pending} onDeny={() => apply({ kind: "negar_aviso" }, "Anotado. O cliente vê no app que o pagamento não foi achado.")} /> : null}
      </DrawerBody>
      {actions ? (
        // No celular, dar baixa ocupa a linha toda e os outros dividem a de baixo.
        <DrawerFooter className={mode === "ver" && entry.open ? "grid grid-cols-2 sm:flex sm:flex-row-reverse sm:justify-start" : undefined}>
          {mode !== "ver" ? (
            <>
              <Button type="button" variant="outline" disabled={pending} onClick={back}>
                Voltar
              </Button>
              <Button type="submit" loading={pending}>
                {mode === "baixar" ? "Dar baixa" : mode === "editar" ? "Salvar" : !next ? "Cancelar lançamento" : installment ? "Cancelar as parcelas" : "Cancelar este e os próximos"}
              </Button>
            </>
          ) : entry.open ? (
            <>
              <Button type="button" className="max-sm:col-span-2" disabled={pending} onClick={() => go("baixar")}>
                <Check /> {doneWord(entry.kind)}
              </Button>
              <Button type="button" variant="outline" disabled={pending} onClick={() => go("editar")}>
                <Pencil /> Alterar
              </Button>
              <Button type="button" variant="outline" disabled={pending} onClick={() => go("cancelar")}>
                <Ban /> Cancelar
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" loading={pending} onClick={() => apply({ kind: "reabrir" }, "Está em aberto de novo")}>
                <RotateCcw /> {entry.status === "pago" ? "Desfazer a baixa" : "Reabrir"}
              </Button>
              <Button type="button" variant="outline" disabled={pending} onClick={() => go("editar")}>
                <Pencil /> Alterar
              </Button>
            </>
          )}
        </DrawerFooter>
      ) : null}
    </form>
  );
}

function ReachChoice({ value, onChange, next }: { value: Reach; onChange: (v: Reach) => void; next: string }) {
  return (
    <SegmentedControl
      className="self-start"
      aria-label="O que muda"
      options={[
        { value: "este", label: "Só este" },
        { value: "proximos", label: next },
      ]}
      value={value}
      onChange={onChange}
    />
  );
}

function EntryView({ officeId, entry, today, actions, pending, onDeny }: { officeId: string; entry: FinanceRow; today: string; actions?: FinanceActions; pending: boolean; onDeny: () => void }) {
  const { told, charged, repeats } = entry;
  const diff = entry.paidAmount === undefined ? 0 : sumAmounts([entry.paidAmount, -entry.amount]);
  const details: [string, React.ReactNode][] = [
    ["Vencimento", brDate(entry.dueDate)],
    ["Referente a", competenceLabel(entry.competence)],
    [paidWord(entry.kind), entry.paidOn ? `${brDate(entry.paidOn)}${diff ? `, ${formatCurrency(Math.abs(diff))} a ${diff > 0 ? "mais" : "menos"} que os ${formatCurrency(entry.amount)} previstos` : ""}` : ""],
    ["Forma", entry.method ? PAYMENT_METHOD_LABELS[entry.method] : ""],
    ["Nº do documento", entry.document],
    ["Repete", repeats?.label],
    ["Cobrança", charged ? `${charged.times === 1 ? "Mandada" : `${charged.times} vezes, a última`} em ${formatDateTime(charged.at)}, por ${charged.byName}` : ""],
    ["Motivo", entry.cancelReason],
    ["Encerrado", entry.closedAt && entry.closedByName ? `por ${entry.closedByName}, em ${formatDateTime(entry.closedAt)}` : ""],
    ["Observações", entry.note ? <span className="whitespace-pre-line">{entry.note}</span> : ""],
  ];
  return (
    <>
      {told && entry.open ? (
        <div className={cn("flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm", told.denied ? "border-border bg-surface-muted text-muted" : "border-info/40 bg-info-soft text-info-fg")}>
          <span className="min-w-0 flex-1 basis-56">{told.denied ? `${told.byName} avisou que pagou, em ${formatDateTime(told.at)}, e o pagamento não foi achado.` : `${told.byName} avisou pelo app que pagou, em ${formatDateTime(told.at)}. Confira no extrato.`}</span>
          {actions && !told.denied ? (
            <Button type="button" size="sm" variant="outline" loading={pending} onClick={onDeny}>
              <SearchX /> Não achei
            </Button>
          ) : null}
        </div>
      ) : null}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        {details
          .filter(([, v]) => v)
          .map(([label, value]) => (
            <React.Fragment key={label}>
              <dt className="text-muted">{label}</dt>
              <dd className="min-w-0 break-words text-foreground">{value}</dd>
            </React.Fragment>
          ))}
      </dl>
      {entry.projected ? <p className="text-sm text-muted">Previsto pela repetição. Já dá para dar baixa, alterar ou cancelar só este.</p> : null}
      {actions && entry.clientId && !entry.projected && !isTold(entry) && chargeItems([entry], entry.clientId, today).length ? (
        <div className="flex flex-col items-start gap-1.5">
          <ChargeButton officeId={officeId} clientId={entry.clientId} charge={actions.charge}>
            Cobrar no WhatsApp
          </ChargeButton>
          <p className="text-xs text-muted">
            Vai numa mensagem só tudo o que {entry.clientName ?? "o cliente"} tem atrasado ou vence em até {CHARGE_AHEAD_DAYS} dias.
          </p>
        </div>
      ) : null}
      {entry.log.length ? (
        <details>
          <summary className="cursor-pointer text-sm font-semibold text-foreground">Histórico</summary>
          <ol className="mt-2 flex flex-col gap-2 text-sm">
            {[...entry.log].reverse().map((l, i) => (
              <li key={i}>
                <span className="break-words text-foreground">{l.text}</span>
                <span className="block text-xs text-muted">
                  {l.byName} · {formatDateTime(l.at)}
                </span>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </>
  );
}
