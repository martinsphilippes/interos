"use client";

/** Tela «Carnês»: gerar para vários clientes de uma vez e a lista dos carnês, para abrir um a um e imprimir. */
import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, BookOpen, Check, Landmark, Printer, SearchX, Undo2, X } from "lucide-react";
import { CARNE_BATCH_LIMIT, CARNE_DEFAULT_MONTHS, CARNE_MAX_MONTHS, CARNE_MONTH_CHOICES, carnePdfHref } from "@/domain/carne";
import type { ActionResult } from "@/domain/types";
import type { CarneBatchItem, CarneBatchPreview, CarneCandidate, CarneRow, CarneScreen, CarneSituation } from "@/server/finance/carne-batch";
import { carneQueueAction, continueCarneAction, dismissCarneFailureAction, previewCarneBatchAction, queueCarnesAction, setCarnePrintedAction, undoCarneAction } from "@/server/finance/carne-actions";
import { formatCompetence, formatCurrency, formatDate, formatNumber, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ScreenLink } from "@/components/auth/access-provider";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Pagination, paginate } from "@/components/ui/pagination";
import { ScrollRow } from "@/components/ui/scroll-row";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { plain } from "./boleto-send-model";
import { Notice } from "./boleto-send-parts";
import { useFinanceAction } from "./use-finance-action";

const PAGE_SIZE = 50;
/** Com carnês em emissão, a tela relê a situação sozinha. */
const REFRESH_MS = 10_000;
/** Meses oferecidos como primeiro vencimento: a rotina mantém as mensalidades criadas até uns três meses à frente. */
const START_MONTHS = 4;
const TOUCH = "h-11 md:h-9 pointer-coarse:h-11";
const TOUCH_SM = "h-11 md:h-8 pointer-coarse:h-11";

const monthAfter = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
/** Todas as palavras da busca, sem acento, em qualquer ordem. */
const matchesSearch = (search: string, texts: string[]) => {
  const text = plain(texts.join(" "));
  return plain(search).split(/\s+/).every((word) => text.includes(word));
};
const contractHref = (id: string) => `/financeiro/contratos/${encodeURIComponent(id)}`;

export function CarnesView({ data, firstMonth, initialTab, canGenerate, canManage }: { data: CarneScreen; firstMonth: string; initialTab: "gerar" | "prontos"; canGenerate: boolean; canManage: boolean }) {
  const router = useRouter();
  const [tab, setTab] = React.useState<string>(canGenerate ? initialTab : "prontos");
  const { queue } = data;
  const moving = queue.pending > 0 && !queue.paused && !queue.notReady;

  // A tela aberta acompanha a fila e, se nenhuma rodada está andando, começa outra sem esperar o agendador.
  const idle = moving && !queue.running && canManage;
  React.useEffect(() => {
    if (!moving) return;
    const timer = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      if (idle) await carneQueueAction({ command: "andar" }).catch(() => undefined);
      router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [moving, idle, router]);

  const toPrint = data.carnes.filter((c) => c.situation === "pronto").length;
  const list = <CarneList rows={data.carnes} queue={queue} canManage={canManage} />;
  if (!canGenerate) return list;
  return (
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList>
        <TabsTrigger value="gerar">Gerar</TabsTrigger>
        <TabsTrigger value="prontos">
          Prontos {toPrint > 0 ? <span className="tabular-nums">({formatNumber(toPrint)} para imprimir)</span> : null}
        </TabsTrigger>
      </TabsList>
      {/* forceMount: trocar de aba não perde os clientes marcados. */}
      <TabsContent value="gerar" forceMount className="data-[state=inactive]:hidden">
        <Generate candidates={data.candidates} firstMonth={firstMonth} notReady={queue.notReady} onQueued={() => setTab("prontos")} />
      </TabsContent>
      <TabsContent value="prontos">{list}</TabsContent>
    </Tabs>
  );
}

// ---------------------------------------------------------------------------
// Gerar
// ---------------------------------------------------------------------------

function Generate({ candidates, firstMonth, notReady, onQueued }: { candidates: CarneCandidate[]; firstMonth: string; notReady?: string; onQueued: () => void }) {
  const id = React.useId();
  const [search, setSearch] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [picks, setPicks] = React.useState<ReadonlySet<string>>(new Set());
  const [months, setMonths] = React.useState(String(CARNE_DEFAULT_MONTHS));
  const [month, setMonth] = React.useState("");
  const [preview, setPreview] = React.useState<CarneBatchPreview | null>(null);
  const [checking, startChecking] = React.useTransition();

  const chosen = candidates.filter((c) => picks.has(c.contractId) && !c.has);
  const found = React.useMemo(() => candidates.filter((c) => matchesSearch(search, [c.client, c.number])), [candidates, search]);
  const visible = paginate(found, page, PAGE_SIZE);
  const count = Number(months);
  const valid = Number.isInteger(count) && count >= 1 && count <= CARNE_MAX_MONTHS;

  const pick = (ids: string[], on: boolean) => {
    const next = new Set(chosen.map((c) => c.contractId));
    for (const one of ids) {
      if (!on) next.delete(one);
      else if (next.size < CARNE_BATCH_LIMIT) next.add(one);
      else {
        toast.warning(`No máximo ${CARNE_BATCH_LIMIT} clientes por vez`);
        break;
      }
    }
    setPicks(next);
  };
  const check = () =>
    startChecking(async () => {
      try {
        const r = await previewCarneBatchAction({ contractIds: chosen.map((c) => c.contractId), months: count, month: month || undefined });
        if (r.ok) setPreview(r.data);
        else toast.error(r.error);
      } catch {
        toast.error("Sem resposta do INTEROS: confira a conexão e tente de novo");
      }
    });
  const free = visible.filter((c) => !c.has);
  const pickedHere = free.filter((c) => picks.has(c.contractId)).length;
  const box = (c: CarneCandidate) => (
    <Checkbox checked={!c.has && picks.has(c.contractId)} disabled={Boolean(c.has)} onCheckedChange={(v) => pick([c.contractId], v === true)} aria-label={`Gerar carnê de ${c.client}, ${c.number}`} />
  );
  const goButton = (
    <Button className={cn(TOUCH, "w-full max-lg:w-auto")} onClick={check} loading={checking} disabled={chosen.length === 0 || !valid || Boolean(notReady)}>
      <BookOpen /> {chosen.length > 0 ? `Conferir ${plural(chosen.length, "carnê")}` : "Conferir"}
    </Button>
  );

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px]">
      <Card className="flex flex-col gap-4 p-4 lg:sticky lg:top-4 lg:order-2">
        {notReady ? <Notice tone="danger">{notReady}</Notice> : null}
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium" id={`${id}-m`}>
            Quantos meses
          </span>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby={`${id}-m`}>
            {CARNE_MONTH_CHOICES.map((n) => (
              <Button key={n} type="button" variant={count === n ? "primary" : "outline"} aria-pressed={count === n} className={cn(TOUCH, "min-w-12 px-3")} onClick={() => setMonths(String(n))}>
                {n}
              </Button>
            ))}
            <Input type="number" inputMode="numeric" min={1} max={CARNE_MAX_MONTHS} value={months} onChange={(e) => setMonths(e.target.value)} aria-label={`Outra quantidade de meses, até ${CARNE_MAX_MONTHS}`} aria-invalid={!valid || undefined} className={cn(TOUCH, "w-18")} />
          </div>
          {!valid ? <p className="text-xs text-danger-fg">Escolha de 1 a {CARNE_MAX_MONTHS} meses.</p> : null}
        </div>
        <FormField label="Começar em" htmlFor={`${id}-s`} hint={month ? undefined : "Quem já recebeu janeiro pelo WhatsApp começa em fevereiro, por exemplo."}>
          <Select
            id={`${id}-s`}
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            options={[{ value: "", label: "Primeiro mês ainda não enviado" }, ...Array.from({ length: START_MONTHS }, (_, i) => monthAfter(firstMonth, i)).map((m) => ({ value: m, label: formatCompetence(m) }))]}
          />
        </FormField>
        <div className="hidden flex-col gap-2 border-t border-border pt-4 lg:flex">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="font-medium" aria-live="polite">
              {chosen.length > 0 ? plural(chosen.length, "cliente marcado", "clientes marcados") : "Marque os clientes na lista"}
            </span>
            {chosen.length > 0 ? (
              <Button variant="ghost" size="sm" className={TOUCH_SM} onClick={() => setPicks(new Set())}>
                Limpar
              </Button>
            ) : (
              <span className="text-xs text-muted">até {CARNE_BATCH_LIMIT}</span>
            )}
          </div>
          {goButton}
          {chosen.length > 0 ? (
            <ul className="flex max-h-56 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border">
              {chosen.map((c) => (
                <li key={c.contractId} className="flex items-center justify-between gap-2 py-0.5 pl-3 pr-1 text-[13px]">
                  <span className="truncate" title={`${c.client} · ${c.number}`}>
                    {c.client}
                  </span>
                  <Button variant="ghost" size="icon" className="size-8 shrink-0 pointer-coarse:size-11" onClick={() => pick([c.contractId], false)} aria-label={`Tirar ${c.client}`}>
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </Card>

      <Card className="min-w-0 lg:order-1">
        <div className="flex flex-col gap-2 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            debounceMs={150}
            placeholder="Cliente ou contrato"
            aria-label="Buscar cliente ou contrato"
            className="sm:w-80"
          />
          <span className="text-sm text-muted">{plural(found.length, "contrato")}</span>
        </div>
        {found.length === 0 ? (
          <EmptyState size="sm" icon={<SearchX />} title={search ? "Nenhum cliente encontrado" : "Nenhum contrato mensal liberado"} />
        ) : (
          <>
            <ul className="flex flex-col divide-y divide-border md:hidden">
              {visible.map((c) => (
                <li key={c.contractId} className="flex items-center gap-3 px-4 py-3">
                  {box(c)}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{c.client}</p>
                    <p className="text-xs text-muted">
                      {c.number} · {formatCurrency(c.monthly)} por mês
                    </p>
                    <HasCarne has={c.has} />
                  </div>
                </li>
              ))}
            </ul>
            <Table className="hidden min-w-0 md:table">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-12">
                    <Checkbox checked={free.length > 0 && pickedHere === free.length ? true : pickedHere > 0 ? "indeterminate" : false} disabled={free.length === 0} onCheckedChange={() => pick(free.map((c) => c.contractId), pickedHere < free.length)} aria-label="Marcar todos desta página" />
                  </TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead className="max-xl:hidden">Contrato</TableHead>
                  <TableHead className="text-right">Mensalidade</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((c) => (
                  <TableRow key={c.contractId} className={picks.has(c.contractId) && !c.has ? "bg-brand-soft/40" : undefined}>
                    <TableCell>{box(c)}</TableCell>
                    <TableCell className="max-w-0 w-full">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-medium" title={c.client}>
                          {c.client}
                        </span>
                        <HasCarne has={c.has} />
                      </span>
                      <span className="text-xs text-muted xl:hidden">{c.number}</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted max-xl:hidden">{c.number}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{formatCurrency(c.monthly)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {found.length > PAGE_SIZE ? <Pagination className="border-t border-border px-4 py-3" page={page} pageSize={PAGE_SIZE} total={found.length} onPageChange={setPage} /> : null}
          </>
        )}
        {chosen.length > 0 ? (
          <div className="sticky bottom-[calc(var(--spacing-mobile-nav)+env(safe-area-inset-bottom)+20px)] z-10 flex items-center justify-between gap-2 rounded-b-xl md:bottom-0 border-t border-border bg-surface px-4 py-3 text-sm lg:hidden">
            <span className="font-medium">
              {formatNumber(chosen.length)} de {CARNE_BATCH_LIMIT}
            </span>
            <span className="flex gap-2">
              <Button variant="ghost" className={TOUCH} onClick={() => setPicks(new Set())}>
                Limpar
              </Button>
              {goButton}
            </span>
          </div>
        ) : null}
      </Card>
      {preview ? (
        <BatchDialog
          preview={preview}
          months={count}
          onClose={() => setPreview(null)}
          onQueued={() => {
            setPreview(null);
            setPicks(new Set());
            onQueued();
          }}
        />
      ) : null}
    </div>
  );
}

function HasCarne({ has }: { has: CarneCandidate["has"] }) {
  if (!has) return null;
  return (
    <Badge size="sm" variant={has === "fila" ? "info" : "outline"} className="shrink-0">
      {has === "fila" ? "Emitindo" : "Já tem carnê"}
    </Badge>
  );
}

/** Conferência antes de emitir: o que sai, o total e quem fica de fora, com o motivo. */
function BatchDialog({ preview, months, onClose, onQueued }: { preview: CarneBatchPreview; months: number; onClose: () => void; onQueued: () => void }) {
  const { pending, run } = useFinanceAction();
  const ready = preview.items.filter((i) => !i.problem);
  const out = preview.items.filter((i) => i.problem);
  const sum = (of: (i: CarneBatchItem) => number) => ready.reduce((s, i) => s + of(i), 0);
  const boletos = sum((i) => i.toEmit);
  const facts: [string, string][] = [
    ["Carnês", formatNumber(ready.length)],
    ["Folhas", formatNumber(sum((i) => i.sheets))],
    ["Boletos a emitir", formatNumber(boletos)],
    ["Total", formatCurrency(sum((i) => i.total))],
  ];
  const queue = () => run(() => queueCarnesAction({ items: ready.map((i) => ({ contractId: i.contractId, start: i.start })), months }), (r) => `${plural(r.queued, "carnê")} em emissão`, onQueued);
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Conferir antes de gerar</DialogTitle>
          <DialogDescription>Nada foi emitido ainda.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3 text-sm [&>*]:shrink-0">
          {preview.notReady ? <Notice tone="danger">{preview.notReady}</Notice> : null}
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-4">
            {facts.map(([label, value]) => (
              <div key={label} className="bg-surface px-3 py-2">
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="text-base font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          {out.length > 0 ? (
            <section className="flex flex-col gap-1.5">
              <h3 className="font-medium text-warning-fg">Ficam de fora ({formatNumber(out.length)})</h3>
              <ul className="flex flex-col divide-y divide-border rounded-lg border border-warning/40">
                {out.map((i) => (
                  <li key={i.contractId} className="px-3 py-2">
                    <ScreenLink href={contractHref(i.contractId)} target="_blank" className="font-medium hover:underline" fallback={<span className="font-medium">{i.client}</span>}>
                      {i.client} · {i.number}
                    </ScreenLink>
                    <p className="text-xs text-warning-fg">{i.problem}</p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {ready.length > 0 ? (
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
              {ready.map((i) => (
                <li key={i.contractId} className="px-3 py-2">
                  <div className="flex flex-col gap-x-3 sm:flex-row sm:items-baseline sm:justify-between">
                    <span className="min-w-0 truncate font-medium" title={`${i.client} · ${i.number}`}>
                      {i.client}
                    </span>
                    <span className="shrink-0 text-xs text-muted tabular-nums">
                      {plural(i.sheets, "folha")} · {formatDate(i.firstDue)} a {formatDate(i.lastDue)} · {formatCurrency(i.total)}
                    </span>
                  </div>
                  {i.warnings.map((w) => (
                    <p key={w} className="mt-0.5 text-xs text-warning-fg">
                      {w}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          ) : null}
          {boletos > 0 ? <p className="text-xs text-muted">O banco pode cobrar tarifa por boleto registrado. Nada é enviado aos clientes, e estes boletos saem da lista «Enviar boletos».</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" className={TOUCH} onClick={onClose} disabled={pending}>
            Voltar
          </Button>
          <Button className={TOUCH} onClick={queue} loading={pending} disabled={ready.length === 0 || Boolean(preview.notReady)}>
            <Landmark /> {boletos > 0 ? `Emitir ${plural(boletos, "boleto")} e gerar` : `Gerar ${plural(ready.length, "carnê")}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Prontos
// ---------------------------------------------------------------------------

const SITUATION: Record<CarneSituation, { label: string; group: string; variant: BadgeProps["variant"] }> = {
  emitindo: { label: "Emitindo", group: "Emitindo", variant: "info" },
  pronto: { label: "Pronto para imprimir", group: "Para imprimir", variant: "success" },
  impresso: { label: "Impresso", group: "Impressos", variant: "muted" },
  problema: { label: "Com problema", group: "Com problema", variant: "warning" },
};
const GROUPS: ("todos" | CarneSituation)[] = ["todos", "pronto", "emitindo", "problema", "impresso"];

function CarneList({ rows, queue, canManage }: { rows: CarneRow[]; queue: CarneScreen["queue"]; canManage: boolean }) {
  const [group, setGroup] = React.useState<(typeof GROUPS)[number]>("todos");
  const [search, setSearch] = React.useState("");
  const [page, setPage] = React.useState(1);
  const { pending, run } = useFinanceAction();
  const found = rows.filter((r) => matchesSearch(search, [r.client, r.number]));
  const shown = found.filter((r) => group === "todos" || r.situation === group);
  const current = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE_SIZE)));
  const visible = paginate(shown, current, PAGE_SIZE);
  const act: Act = (action, success) => void run(action, success);

  return (
    <div className="flex flex-col gap-4">
      <QueueNotice queue={queue} canManage={canManage} act={act} pending={pending} />
      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-border px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
          <ScrollRow role="group" aria-label="Situação do carnê" className="gap-1.5 max-lg:-mx-4 max-lg:px-4">
            {GROUPS.map((key) => {
              const n = key === "todos" ? found.length : found.filter((r) => r.situation === key).length;
              if (n === 0 && key !== "todos" && key !== "pronto" && key !== group) return null;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={group === key}
                  onClick={() => {
                    setGroup(key);
                    setPage(1);
                  }}
                  className={cn(
                    "inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-[13px] font-medium transition-colors md:h-9 pointer-coarse:h-11",
                    group === key ? "border-brand/50 bg-brand-soft text-brand-fg" : "border-border text-muted hover:bg-surface-hover hover:text-foreground",
                  )}
                >
                  {key === "todos" ? "Todos" : SITUATION[key].group} <span className="tabular-nums">{formatNumber(n)}</span>
                </button>
              );
            })}
          </ScrollRow>
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            debounceMs={150}
            placeholder="Cliente ou contrato"
            aria-label="Buscar carnê por cliente ou contrato"
            className="lg:w-72"
          />
        </div>
        {shown.length === 0 ? (
          <EmptyState size={rows.length === 0 ? undefined : "sm"} icon={rows.length === 0 ? <BookOpen /> : <SearchX />} title={rows.length === 0 ? "Nenhum carnê ainda" : "Nenhum carnê aqui"} description={rows.length === 0 ? "Os carnês gerados aqui e na página do contrato aparecem nesta lista." : undefined} />
        ) : (
          <>
            <ul className="flex flex-col divide-y divide-border xl:hidden">
              {visible.map((r) => (
                <li key={r.id} className="flex flex-col gap-2 px-4 py-3 md:flex-row md:items-center md:justify-between md:gap-4">
                  <div className="flex min-w-0 flex-col gap-2">
                    <CarneName row={r} />
                    <p className="text-xs text-muted">
                      <Period row={r} /> {r.amount > 0 ? `· ${formatCurrency(r.amount)}` : ""}
                    </p>
                    <Situation row={r} />
                  </div>
                  <RowActions row={r} act={act} pending={pending} canManage={canManage} />
                </li>
              ))}
            </ul>
            <Table className="hidden xl:table">
              <TableHeader>
                <TableRow>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Período</TableHead>
                  <TableHead className="text-right">A pagar</TableHead>
                  <TableHead>Situação</TableHead>
                  <TableHead>
                    <span className="sr-only">Ações</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="w-full max-w-0">
                      <CarneName row={r} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-[13px]">
                      <Period row={r} stacked />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{r.amount > 0 ? formatCurrency(r.amount) : "—"}</TableCell>
                    <TableCell className="min-w-44 max-w-72">
                      <Situation row={r} />
                    </TableCell>
                    <TableCell>
                      <RowActions row={r} act={act} pending={pending} canManage={canManage} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {shown.length > PAGE_SIZE ? <Pagination className="border-t border-border px-4 py-3" page={current} pageSize={PAGE_SIZE} total={shown.length} onPageChange={setPage} /> : null}
          </>
        )}
      </Card>
    </div>
  );
}

type Act = (action: () => Promise<ActionResult<unknown>>, success: string) => void;

/** Fila andando, parada ou esperando o banco. */
function QueueNotice({ queue, canManage, act, pending }: { queue: CarneScreen["queue"]; canManage: boolean; act: Act; pending: boolean }) {
  if (queue.pending === 0) return queue.paused?.error ? <Paused queue={queue} canManage={canManage} act={act} pending={pending} /> : null;
  if (queue.paused) return <Paused queue={queue} canManage={canManage} act={act} pending={pending} />;
  if (queue.notReady)
    return (
      <Notice tone="danger">
        {plural(queue.pending, "carnê esperando", "carnês esperando")}: {queue.notReady}
      </Notice>
    );
  return (
    <Notice tone="info" className="flex flex-wrap items-center justify-between gap-2">
      <span role="status">
        <span className="font-medium">Emitindo: {queue.pending === 1 ? "falta 1 carnê" : `faltam ${formatNumber(queue.pending)} carnês`}.</span> Pode fechar a tela: o INTEROS continua e avisa quando terminar.
      </span>
      {canManage ? (
        <Button variant="outline" size="sm" className={TOUCH_SM} disabled={pending} onClick={() => act(() => carneQueueAction({ command: "parar" }), "A emissão para depois dos boletos começados")}>
          Parar
        </Button>
      ) : null}
    </Notice>
  );
}

function Paused({ queue, canManage, act, pending }: { queue: CarneScreen["queue"]; canManage: boolean; act: Act; pending: boolean }) {
  const { reason, byName, error } = queue.paused!;
  return (
    <Notice tone={error ? "danger" : "warning"} className="flex flex-wrap items-center justify-between gap-2">
      <span>
        <span className="font-medium">{error ? "A emissão parou." : `Emissão parada${byName ? ` por ${byName}` : ""}.`}</span> {error ? `${reason} ` : ""}
        {queue.pending > 0 ? `${queue.pending === 1 ? "Falta 1 carnê" : `Faltam ${formatNumber(queue.pending)} carnês`}.` : ""}
      </span>
      {canManage ? (
        <span className="flex flex-wrap gap-2">
          {queue.pending > 0 ? (
            <Button variant="outline" size="sm" className={TOUCH_SM} disabled={pending} onClick={() => act(() => carneQueueAction({ command: "esvaziar" }), "O que faltava saiu da fila")}>
              Cancelar o que falta
            </Button>
          ) : null}
          <Button size="sm" className={TOUCH_SM} disabled={pending} onClick={() => act(() => carneQueueAction({ command: "continuar" }), "Emissão retomada")}>
            {queue.pending > 0 ? "Continuar" : "Já resolvi"}
          </Button>
        </span>
      ) : null}
    </Notice>
  );
}

function CarneName({ row }: { row: CarneRow }) {
  return (
    <div className="min-w-0">
      <ScreenLink href={contractHref(row.contractId)} className="block truncate font-medium hover:underline" title={row.client} fallback={<span className="block truncate font-medium">{row.client}</span>}>
        {row.client}
      </ScreenLink>
      <p className="text-xs text-muted">{row.number}</p>
    </div>
  );
}

function Period({ row, stacked }: { row: CarneRow; stacked?: boolean }) {
  if (!row.firstDue) return <>{row.sheets > 0 ? plural(row.sheets, "folha") : "—"}</>;
  const range = `${formatDate(row.firstDue)} a ${formatDate(row.lastDue)}`;
  const sheets = `${plural(row.sheets, "folha")} a pagar`;
  if (!stacked) return <>{`${range} · ${sheets}`}</>;
  return (
    <>
      {range}
      <span className="block text-xs text-muted">{sheets}</span>
    </>
  );
}

function Situation({ row }: { row: CarneRow }) {
  const { label, variant } = SITUATION[row.situation];
  const lines = [
    row.situation === "emitindo" ? (row.missing > 0 ? `${formatNumber(row.sheets - row.missing)} de ${formatNumber(row.sheets)} boletos` : "Na fila") : null,
    row.situation === "problema" && row.missing > 0 ? `${row.missing === 1 ? "Falta 1 boleto" : `Faltam ${formatNumber(row.missing)} boletos`}` : null,
    row.situation === "impresso" ? [formatDate(row.printedAt), row.printedByName ? `por ${row.printedByName}` : null].filter(Boolean).join(" ") : null,
  ].filter(Boolean);
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge size="sm" variant={variant}>
        {label}
      </Badge>
      {lines.length > 0 ? <span className="text-xs text-muted">{lines.join(" · ")}</span> : null}
      {row.note ? <span className="whitespace-normal text-xs text-warning-fg">{row.note}</span> : null}
      {row.cancelled > 0 ? (
        <span className="flex items-start gap-1 whitespace-normal text-xs text-warning-fg">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {plural(row.cancelled, "folha cancelada", "folhas canceladas")}: recolha o papel do cliente
        </span>
      ) : null}
    </div>
  );
}

function RowActions({ row, act, pending, canManage }: { row: CarneRow; act: Act; pending: boolean; canManage: boolean }) {
  const { contractId, carneId } = row;
  const printed = (value: boolean) => act(() => setCarnePrintedAction({ contractId, carneId, printed: value }), value ? "Marcado como impresso" : "De volta para «Para imprimir»");
  if (row.situation === "emitindo") return null;
  if (!carneId)
    return canManage ? (
      <div className="flex shrink-0 md:justify-end">
        <Button variant="outline" size="sm" className={TOUCH_SM} disabled={pending} onClick={() => act(() => dismissCarneFailureAction({ contractId }), "Aviso retirado")}>
          Tirar da lista
        </Button>
      </div>
    ) : null;
  if (row.situation === "problema" && row.sheets === 0)
    return canManage ? (
      <div className="flex shrink-0 md:justify-end">
        <Button variant="outline" size="sm" className={TOUCH_SM} disabled={pending} onClick={() => act(() => undoCarneAction({ contractId, carneId }), "Carnê fora da lista")}>
          <Check /> Já recolhi
        </Button>
      </div>
    ) : null;
  if (row.situation === "problema")
    return canManage && row.missing > 0 ? (
      <div className="flex shrink-0 md:justify-end">
        <Button variant="outline" size="sm" className={TOUCH_SM} disabled={pending} onClick={() => act(() => continueCarneAction({ contractId, carneId }), "Emitindo o que falta")}>
          <Landmark /> Emitir o que falta
        </Button>
      </div>
    ) : null;
  return (
    <div className="flex shrink-0 flex-wrap gap-2 md:flex-nowrap md:justify-end">
      {canManage ? (
        <Button variant={row.situation === "pronto" ? "outline" : "ghost"} size="sm" className={TOUCH_SM} disabled={pending} onClick={() => printed(row.situation === "pronto")}>
          {row.situation === "pronto" ? <Check /> : <Undo2 />} {row.situation === "pronto" ? "Marcar como impresso" : "Desmarcar"}
        </Button>
      ) : null}
      <a href={carnePdfHref(contractId, carneId)} target="_blank" rel="noopener noreferrer" aria-label={`Abrir o carnê de ${row.client}`} className={buttonVariants({ size: "sm", variant: row.situation === "pronto" ? "primary" : "outline", className: TOUCH_SM })}>
        <Printer /> Abrir
      </a>
    </div>
  );
}
