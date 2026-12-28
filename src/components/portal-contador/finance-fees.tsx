"use client";

/**
 * Honorários dos clientes: a lista inteira fica no navegador e se preenche como planilha. Reajuste e planilha só preenchem
 * a lista; nada vale antes de salvar.
 */
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Download, FileSpreadsheet, Percent, Search, SearchCheck } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import {
  FEE_ROUNDINGS,
  FEE_ROUNDING_LABELS,
  FEE_VIEWS,
  FEE_VIEW_LABELS,
  MAX_ADJUST,
  MIN_ADJUST,
  STALE_FEE_MONTHS,
  draftChange,
  feeAt,
  feeMonths,
  feeProblem,
  feeTemplateRows,
  filterFees,
  inFeeView,
  monthsUnchanged,
  sweepFees,
  type FeeChange,
  type FeeDraft,
  type FeeMatch,
  type FeeRounding,
  type FeeRow,
  type FeeView,
} from "@/domain/partners/office-fees";
import { formatAnyDocument } from "@/domain/partners/office-clients";
import { sumAmounts } from "@/domain/partners/office-finance";
import { MONTH_NAMES, competenceLabel, monthLabel } from "@/domain/partners/office-tasks";
import type { FeeSync } from "@/server/accountant-portal/finance";
import { toCsv } from "@/lib/csv";
import { formatCurrency, formatDateTime, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Pagination, paginate } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { ChargeButton, type ChargeAction } from "./finance-charge";
import { FINANCE_PATH } from "./finance-views";
import { MoneyInput, moneyText, parseSigned } from "./money-input";
import { useRun, type PortalAction } from "./use-run";

export interface FeeActions {
  save: PortalAction<FeeSync>;
  read: (form: FormData) => Promise<ActionResult<FeeMatch[]>>;
}
export interface FeeGridProps {
  officeId: string;
  today: string;
  rows: readonly FeeRow[];
  /** Mês em que as mudanças começam, até alguém escolher outro. */
  startMonth: string;
  inflation: { pct: number; month: string } | null;
  /** Sem elas, a lista é de leitura. */
  actions?: FeeActions;
  charge?: ChargeAction;
}

type Drafts = ReadonlyMap<string, FeeDraft>;
type View = FeeView | "todos" | "mudancas";
const PAGE = 50;
const monthOptions = [{ value: "", label: "Não" }, ...MONTH_NAMES.map((m, i) => ({ value: String(i + 1), label: `Em ${m}` }))];
/** Reajuste e planilha entram na lista como se alguém tivesse digitado. */
const draftOf = (c: FeeChange): FeeDraft => ({
  ...(c.amount === undefined ? {} : { amount: c.amount ? moneyText(c.amount) : "" }),
  ...(c.day === undefined ? {} : { day: String(c.day) }),
  ...(c.thirteenth === undefined ? {} : { thirteenth: c.thirteenth ? String(c.thirteenth) : "" }),
});

export function FeeGrid({ officeId, today, rows, startMonth, inflation, actions, charge }: FeeGridProps) {
  const [from, setFrom] = React.useState(startMonth);
  const [drafts, setDrafts] = React.useState<Drafts>(new Map());
  const [q, setQ] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [dialog, setDialog] = React.useState<"reajuste" | "planilha" | null>(null);
  const thisMonth = today.slice(0, 7);
  const { error, setError, pending, run } = useRun(actions?.save, () => setDrafts(new Map()));
  const active = React.useMemo(() => rows.filter((r) => !r.inactive), [rows]);

  const changes = React.useMemo(() => {
    const byId = new Map(rows.map((r) => [r.clientId, r]));
    return new Map([...drafts].flatMap(([id, d]) => (byId.has(id) ? [[id, draftChange(byId.get(id)!, d, from)] as const] : [])).filter((x): x is readonly [string, FeeChange] => x[1] !== null));
  }, [rows, drafts, from]);
  const wrong = [...changes.values()].filter(feeProblem).length;
  const monthly = React.useMemo(() => {
    const now = rows.map((r) => feeAt(r, from).amount);
    return { before: sumAmounts(now), after: sumAmounts(rows.map((r, i) => changes.get(r.clientId)?.amount ?? now[i]).filter(Number.isFinite)) };
  }, [rows, changes, from]);

  // Fechar a aba com mudanças por salvar: o navegador pergunta antes.
  const dirty = changes.size > 0;
  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Na URL, e lida daqui: os cartões da página também mudam a visão, sem perder o que está por salvar.
  const ver = useSearchParams().get("ver");
  const view: View = ver === "mudancas" ? (dirty ? ver : "todos") : (FEE_VIEWS.find((v) => v === ver) ?? "todos");
  const shown = React.useMemo(() => filterFees(view === "mudancas" ? rows.filter((r) => changes.has(r.clientId)) : rows, { q, view: view === "todos" || view === "mudancas" ? undefined : view }, thisMonth), [rows, changes, q, view, thisMonth]);
  const current = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE)));
  const show = (next: View) => {
    window.history.replaceState(null, "", next === "todos" ? window.location.pathname : `?ver=${next}`);
    setPage(1);
  };
  const write = (id: string, patch: FeeDraft) => {
    // A primeira mudança não esconde os outros clientes.
    if (!dirty && ver === "mudancas") show("todos");
    setError(null);
    setDrafts((d) => new Map(d).set(id, { ...d.get(id), ...patch }));
  };
  const fill = (list: readonly FeeChange[]) => {
    setDrafts((d) => {
      const next = new Map(d);
      for (const c of list) next.set(c.clientId, { ...next.get(c.clientId), ...draftOf(c) });
      return next;
    });
    setDialog(null);
    show("mudancas");
  };
  const save = () => run({ officeId, from, changes: [...changes.values()] }, savedText);

  const views: View[] = ["todos", ...FEE_VIEWS, ...(dirty ? (["mudancas"] as const) : [])];
  const countOf = (v: View) => (v === "todos" ? active.length : v === "mudancas" ? changes.size : rows.filter((r) => inFeeView(r, v, thisMonth)).length);

  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Mostrar">
        {views.map((v) => {
          const n = countOf(v);
          return (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => show(v)}
              className={cn("inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm transition-colors md:min-h-9", view === v ? "border-brand bg-brand-soft text-brand-fg" : "border-border bg-surface text-muted hover:border-border-strong hover:text-foreground")}
            >
              <b className={cn("tabular-nums", v === "atraso" && n ? "text-danger-fg" : "text-foreground")}>{formatNumber(n)}</b>
              {v === "todos" ? "Todos" : v === "mudancas" ? "Por salvar" : FEE_VIEW_LABELS[v]}
            </button>
          );
        })}
      </div>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <SearchInput
          value={q}
          onChange={(v) => {
            setQ(v);
            setPage(1);
          }}
          placeholder="Buscar cliente ou CNPJ"
          aria-label="Buscar cliente ou CNPJ"
          maxLength={100}
          className="w-full sm:w-64"
        />
        {actions ? (
          <>
            <label className="flex items-center gap-2 text-sm text-foreground max-sm:w-full">
              <span className="shrink-0">Valores a partir de</span>
              <Select value={from} onChange={(e) => setFrom(e.target.value)} options={feeMonths(today).map((m) => ({ value: m, label: monthLabel(m) }))} className="sm:w-48" />
            </label>
            <div className="flex gap-2 sm:ml-auto">
              <Button variant="outline" onClick={() => setDialog("reajuste")}>
                <Percent /> Reajustar
              </Button>
              <Button variant="outline" onClick={() => setDialog("planilha")}>
                <FileSpreadsheet /> Planilha
              </Button>
            </div>
          </>
        ) : null}
      </div>
      {shown.length ? (
        <FeeTable officeId={officeId} rows={paginate(shown, current, PAGE)} from={from} thisMonth={thisMonth} drafts={drafts} changes={changes} write={actions ? write : undefined} charge={charge} />
      ) : (
        <Card>
          <EmptyState icon={<Search />} title="Nenhum cliente aqui" />
        </Card>
      )}
      {shown.length > PAGE ? <Pagination className="mt-3" page={current} pageSize={PAGE} total={shown.length} onPageChange={setPage} /> : null}

      {dirty ? (
        <div role="region" aria-label="Mudanças por salvar" className="sticky bottom-3 z-20 mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border-strong bg-card-elevated p-3 shadow-drawer">
          <div className="mr-auto min-w-0 text-sm">
            <p className="font-medium text-foreground">{changes.size === 1 ? "1 honorário por salvar" : `${formatNumber(changes.size)} honorários por salvar`}</p>
            <p className={error || wrong ? "text-danger-fg" : "text-muted"} role={error ? "alert" : undefined}>
              {error ?? (wrong ? `Confira ${wrong === 1 ? "o valor marcado" : `os ${wrong} valores marcados`} em vermelho.` : `De ${formatCurrency(monthly.before)} para ${formatCurrency(monthly.after)} por mês.`)}
            </p>
            {from <= thisMonth ? <p className="text-muted">Muda também o que está em aberto desde {monthLabel(from)}, menos o que já foi cobrado.</p> : null}
          </div>
          <Button
            variant="ghost"
            disabled={pending}
            onClick={() => {
              setError(null);
              setDrafts(new Map());
            }}
          >
            Descartar
          </Button>
          <Button loading={pending} disabled={wrong > 0} onClick={save}>
            Salvar a partir de {competenceLabel(from)}
          </Button>
        </div>
      ) : null}

      <Dialog open={dialog !== null} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          {dialog === "reajuste" ? <SweepForm rows={active} shown={shown.filter((r) => !r.inactive)} from={from} today={today} setFrom={setFrom} inflation={inflation} onFill={fill} onClose={() => setDialog(null)} /> : null}
          {dialog === "planilha" && actions ? <SheetForm officeId={officeId} rows={active} from={from} read={actions.read} onFill={fill} onClose={() => setDialog(null)} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function savedText({ clients, kept }: FeeSync): string {
  const saved = clients === 1 ? "Honorário salvo" : `${formatNumber(clients)} honorários salvos`;
  if (!kept) return saved;
  return `${saved}. ${kept === 1 ? "1 conta em aberto ficou como estava" : `${formatNumber(kept)} contas em aberto ficaram como estavam`}: alguém já cobrou, mudou ou anotou.`;
}

const COLUMNS = "md:grid-cols-[minmax(0,1fr)_9rem_4.5rem_9.5rem_15.5rem]";
/** No celular o nome do campo fica sobre ele; no computador, no cabeçalho. */
const CAPTION = "mb-1 block text-xs text-muted md:sr-only";

interface FeeTableProps {
  officeId: string;
  rows: readonly FeeRow[];
  from: string;
  thisMonth: string;
  drafts: Drafts;
  changes: ReadonlyMap<string, FeeChange>;
  write?: (id: string, patch: FeeDraft) => void;
  charge?: ChargeAction;
}
function FeeTable({ officeId, rows, from, thisMonth, drafts, changes, write, charge }: FeeTableProps) {
  const list = React.useRef<HTMLUListElement>(null);
  /** Enter e as setas passam ao cliente de baixo ou de cima, como numa planilha. */
  const move = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const step = e.key === "Enter" || e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const cells = [...(list.current?.querySelectorAll<HTMLInputElement>(`input[data-cell="${e.currentTarget.dataset.cell}"]`) ?? [])];
    const next = cells[cells.indexOf(e.currentTarget) + step];
    next?.focus();
    next?.select();
  };
  return (
    <div className="rounded-lg border border-border bg-surface">
      <div aria-hidden className={cn("hidden gap-3 border-b border-border px-3 py-2 text-xs font-medium text-muted md:grid", COLUMNS)}>
        <span>Cliente</span>
        <span>Honorário por mês</span>
        <span>Dia</span>
        <span>13º honorário</span>
        <span className="text-right">Em atraso</span>
      </div>
      <ul ref={list} className="divide-y divide-border">
        {rows.map((r) => {
          const draft = drafts.get(r.clientId) ?? {};
          const now = feeAt(r, from);
          const change = changes.get(r.clientId);
          const bad = Boolean(change && feeProblem(change));
          const amount = draft.amount ?? (now.amount ? moneyText(now.amount) : "");
          return (
            <li key={r.clientId} className={cn("grid grid-cols-[minmax(0,1fr)_4.5rem] items-start gap-3 p-3", COLUMNS, change && (bad ? "bg-danger-soft" : "bg-brand-soft/40"))}>
              <div className="min-w-0 max-md:col-span-2">
                <p className="break-words font-medium text-foreground">{r.name}</p>
                <p className="text-xs text-muted">{[formatAnyDocument(r.document), feeNote(r, from, thisMonth)].filter(Boolean).join(" · ")}</p>
              </div>
              {r.inactive ? (
                <span className="hidden md:col-span-3 md:block" />
              ) : (
                <>
                  <div>
                    <span className={CAPTION}>Honorário por mês</span>
                    {write ? (
                      <MoneyInput data-cell="amount" value={amount} onValue={(v) => write(r.clientId, { amount: v })} onKeyDown={move} placeholder="Sem honorário" invalid={bad} aria-label={`Honorário de ${r.name}`} />
                    ) : (
                      <span className="tabular-nums text-foreground">{now.amount ? formatCurrency(now.amount) : "—"}</span>
                    )}
                  </div>
                  <div>
                    <span className={CAPTION}>Dia</span>
                    {write ? (
                      <Input data-cell="day" inputMode="numeric" maxLength={2} value={draft.day ?? String(now.day)} onChange={(e) => write(r.clientId, { day: e.target.value.replace(/\D/g, "") })} onKeyDown={move} invalid={bad} aria-label={`Dia do vencimento de ${r.name}`} />
                    ) : (
                      <span className="tabular-nums text-foreground">{now.day}</span>
                    )}
                  </div>
                  <div className="max-md:col-span-2">
                    <span className={CAPTION}>13º honorário</span>
                    {write ? (
                      <Select value={draft.thirteenth ?? (now.thirteenth ? String(now.thirteenth) : "")} onChange={(e) => write(r.clientId, { thirteenth: e.target.value })} options={monthOptions} aria-label={`13º honorário de ${r.name}`} />
                    ) : (
                      <span className="text-foreground">{now.thirteenth ? monthOptions[now.thirteenth].label : "Não"}</span>
                    )}
                  </div>
                </>
              )}
              {r.late.count ? (
                <div className="flex flex-wrap items-center justify-between gap-2 max-md:col-span-2 md:justify-end">
                  <span className="text-sm md:text-right">
                    <b className="tabular-nums text-danger-fg">{formatCurrency(r.late.total)}</b>
                    <span className="block text-xs text-muted">{lateNote(r)}</span>
                  </span>
                  {r.late.told === r.late.count ? (
                    <Link href={`${FINANCE_PATH}?situacao=avisado&cliente=${encodeURIComponent(r.clientId)}`} className={buttonVariants({ size: "sm", variant: "outline" })} aria-label={`Conferir o pagamento de ${r.name}`}>
                      <SearchCheck /> Conferir
                    </Link>
                  ) : charge ? (
                    <ChargeButton officeId={officeId} clientId={r.clientId} clientName={r.name} charge={charge} size="sm" />
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** O que saber antes de cobrar: se o cliente já avisou que pagou e quando foi a última cobrança. */
function lateNote({ late, charged }: FeeRow): string {
  if (late.told === late.count) return "Avisou que pagou";
  const note = charged ? `Cobrado em ${formatDateTime(charged.at).slice(0, 10)}` : late.count === 1 ? "1 conta" : `${late.count} contas`;
  return late.told ? `${note}, ${late.told} a conferir` : note;
}

/** O que ajuda a decidir: o que muda depois ou há quanto tempo o valor é o mesmo. */
function feeNote(r: FeeRow, from: string, thisMonth: string): string {
  if (r.inactive) return "Cliente inativo";
  const { next } = r;
  if (next && next.from <= from && next.amount !== r.amount) return r.amount ? `Hoje ${formatCurrency(r.amount)}` : "Começa depois";
  if (next && next.from > from) {
    const what = next.amount !== r.amount ? (next.amount ? formatCurrency(next.amount) : "Encerra") : next.day !== r.day ? `Dia ${next.day}` : next.thirteenth ? `13º em ${MONTH_NAMES[next.thirteenth - 1]}` : "Sem 13º";
    return `${what} a partir de ${competenceLabel(next.from)}`;
  }
  const months = monthsUnchanged(r.since, thisMonth);
  return months >= STALE_FEE_MONTHS ? `Mesmo valor desde ${competenceLabel(r.since)}` : "";
}

// ---------------------------------------------------------------------------
// Reajuste
// ---------------------------------------------------------------------------

const KEEP = "manter";
function SweepForm({ rows, shown, from, today, setFrom, inflation, onFill, onClose }: { rows: readonly FeeRow[]; shown: readonly FeeRow[]; from: string; today: string; setFrom: (m: string) => void; inflation: FeeGridProps["inflation"]; onFill: (changes: FeeChange[]) => void; onClose: () => void }) {
  const [percent, setPercent] = React.useState(inflation ? String(inflation.pct).replace(".", ",") : "");
  const [rounding, setRounding] = React.useState<FeeRounding>("real");
  const [day, setDay] = React.useState("");
  const [thirteenth, setThirteenth] = React.useState(KEEP);
  const [skipRecent, setSkipRecent] = React.useState(true);
  const [only, setOnly] = React.useState(false);
  const filtered = shown.length < rows.length;
  const pct = percent.trim() ? parseSigned(percent) : 0;
  const badPct = !Number.isFinite(pct) || pct < MIN_ADJUST || pct > MAX_ADJUST;
  const list = badPct ? [] : sweepFees(only && filtered ? shown : rows, from, { percent: pct, rounding, day: Number(day) || undefined, thirteenth: thirteenth === KEEP ? undefined : Number(thirteenth) || null, skipRecent });
  const byId = new Map(rows.map((r) => [r.clientId, r]));
  const raised = list.filter((c) => c.amount !== undefined);
  const before = sumAmounts(raised.map((c) => feeAt(byId.get(c.clientId)!, from).amount));
  const after = sumAmounts(raised.map((c) => c.amount!));
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (list.length) onFill(list);
      }}
    >
      <DialogHeader>
        <DialogTitle>Reajustar os honorários</DialogTitle>
        <DialogDescription>Preenche a lista para você conferir. Só vale depois de salvar.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid content-start gap-4 py-3 sm:grid-cols-2">
        <FormField label="Reajuste (%)" htmlFor="fs-percent" error={badPct ? `Use de ${MIN_ADJUST}% a ${MAX_ADJUST}%.` : undefined} hint={inflation ? `IPCA de 12 meses até ${competenceLabel(inflation.month)}: ${String(inflation.pct).replace(".", ",")}%.` : "Vazio: não muda o valor."}>
          <Input id="fs-percent" value={percent} onChange={(e) => setPercent(e.target.value)} maxLength={8} placeholder="Ex.: 5" invalid={badPct} />
        </FormField>
        <FormField label="Arredondamento" htmlFor="fs-rounding">
          <Select id="fs-rounding" value={rounding} onChange={(e) => setRounding(e.target.value as FeeRounding)} options={FEE_ROUNDINGS.map((r) => ({ value: r, label: FEE_ROUNDING_LABELS[r] }))} />
        </FormField>
        <FormField label="Vale a partir de" htmlFor="fs-from">
          <Select id="fs-from" value={from} onChange={(e) => setFrom(e.target.value)} options={feeMonths(today).map((m) => ({ value: m, label: monthLabel(m) }))} />
        </FormField>
        <FormField label="Dia do vencimento" htmlFor="fs-day">
          <Select id="fs-day" value={day} onChange={(e) => setDay(e.target.value)} options={[{ value: "", label: "Não mudar" }, ...Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: `Dia ${i + 1}` }))]} />
        </FormField>
        <FormField label="13º honorário" htmlFor="fs-13" className="sm:col-span-2">
          <Select id="fs-13" value={thirteenth} onChange={(e) => setThirteenth(e.target.value)} options={[{ value: KEEP, label: "Não mudar" }, { value: "", label: "Não cobrar" }, ...monthOptions.slice(1).map((o) => ({ ...o, label: `Cobrar ${o.label.toLowerCase()}` }))]} />
        </FormField>
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Checkbox checked={skipRecent} onCheckedChange={(on) => setSkipRecent(on === true)} label="Não reajustar quem mudou de valor há menos de 1 ano" />
          {filtered ? <Checkbox checked={only} onCheckedChange={(on) => setOnly(on === true)} label={`Só os ${formatNumber(shown.length)} que a lista mostra agora`} /> : null}
        </div>
        <p role="status" className="rounded-lg bg-surface-muted px-3 py-2 text-sm text-foreground sm:col-span-2">
          {!list.length ? "Nada muda com estas escolhas." : `${list.length === 1 ? "1 cliente" : `${formatNumber(list.length)} clientes`}.${raised.length ? ` ${raised.length < list.length ? `Reajuste em ${formatNumber(raised.length)}: de` : "De"} ${formatCurrency(before)} para ${formatCurrency(after)} por mês.` : ""}`}
        </p>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" disabled={!list.length}>
          Preencher a lista
        </Button>
      </DialogFooter>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Planilha
// ---------------------------------------------------------------------------

const SHOWN_PROBLEMS = 30;
function SheetForm({ officeId, rows, from, read, onFill, onClose }: { officeId: string; rows: readonly FeeRow[]; from: string; read: FeeActions["read"]; onFill: (changes: FeeChange[]) => void; onClose: () => void }) {
  const [matches, setMatches] = React.useState<FeeMatch[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const good = (matches ?? []).filter((m) => !m.problem);
  const problems = (matches ?? []).filter((m) => m.problem);
  const readFile = (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const form = new FormData();
    form.set("officeId", officeId);
    form.set("arquivo", file);
    start(async () => {
      const result = await read(form);
      if (result.ok) setMatches(result.data);
      else setError(result.error);
    });
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([toCsv(feeTemplateRows(rows, from))], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "honorarios.csv";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Honorários por planilha</DialogTitle>
        <DialogDescription>Serve a do seu sistema: basta ter o CNPJ (ou o nome) e o valor. Ela preenche a lista, e você confere antes de salvar.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-border-strong p-6 text-center focus-within:border-brand hover:bg-surface-hover">
          <FileSpreadsheet className="size-7 text-muted" aria-hidden />
          <span className="font-medium text-foreground">{pending ? "Lendo a planilha…" : matches ? "Escolher outra planilha" : "Escolher planilha"}</span>
          <span className="text-xs text-muted">.xlsx ou .csv, até 1,5 MB</span>
          <input type="file" accept=".xlsx,.csv,.txt" className="sr-only" disabled={pending} onChange={(e) => readFile(e.target.files?.[0])} onClick={(e) => (e.currentTarget.value = "")} />
        </label>
        <FormError message={error} />
        {matches ? (
          <div role="status" className="text-sm">
            <p className="font-medium text-foreground">
              {good.length === 1 ? "1 honorário reconhecido" : `${formatNumber(good.length)} honorários reconhecidos`}
              {problems.length ? `, ${formatNumber(problems.length)} de fora:` : "."}
            </p>
            {problems.length ? (
              <ul className="mt-2 max-h-48 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {problems.slice(0, SHOWN_PROBLEMS).map((m) => (
                  <li key={m.line} className="px-3 py-2">
                    <span className="text-foreground">
                      Linha {m.line}, {m.label}:
                    </span>{" "}
                    <span className="text-muted">{m.problem}</span>
                  </li>
                ))}
                {problems.length > SHOWN_PROBLEMS ? <li className="px-3 py-2 text-muted">E mais {formatNumber(problems.length - SHOWN_PROBLEMS)}.</li> : null}
              </ul>
            ) : null}
          </div>
        ) : null}
        <Button type="button" variant="outline" className="self-start" onClick={download}>
          <Download /> Baixar modelo com seus clientes
        </Button>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="button" disabled={!good.length || pending} onClick={() => onFill(good.map((m) => ({ clientId: m.clientId!, amount: m.amount, day: m.day })))}>
          Preencher a lista
        </Button>
      </DialogFooter>
    </div>
  );
}
