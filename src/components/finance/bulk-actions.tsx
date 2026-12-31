"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarClock, Landmark, MessageCircle, Receipt, Square } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import { BULK_LIMIT } from "@/domain/billing-emission";
import type { BulkEmissionItem, BulkEmissionPreview, BulkGenerationItem } from "@/server/finance/bulk";
import { emitBillingAtBankAction, generateBillingsAction, previewBulkEmissionAction, previewBulkGenerationAction, scheduleBankEmissionAction } from "@/server/finance/actions";
import type { BoletoEmissionFilter } from "@/server/finance/schemas";
import { dateKey, formatDate, formatDateKey, formatNumber } from "@/lib/format";
import { keepScreenAwake } from "@/lib/keep-awake";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { quickPickLabel, splitLeftOut, type EmissionPick } from "./bulk-pick";
import { runBulk, type BulkResult, type BulkTone } from "./bulk-run";
import { useFinanceAccess } from "./finance-access";
import type { LeftOut } from "./left-out";
import { money } from "./values";

// ---------------------------------------------------------------------------
// Seleção
// ---------------------------------------------------------------------------

export interface BulkSelection {
  /** Marcados que ainda podem entrar no lote (a lista pode ter mudado), na ordem da lista. */
  ids: string[];
  has: (id: string) => boolean;
  allowed: (id: string) => boolean;
  toggle: (id: string) => void;
  /** Troca a marcação inteira (botão rápido; vazio = limpar). */
  set: (ids: string[]) => void;
}

/**
 * Itens marcados da lista. O que deixou de poder entrar no lote (já emitido, já gerado, fora do filtro) sai sozinho.
 * `leftOut`: o que a pessoa desmarca depois do botão rápido fica de fora das próximas rodadas, até ela marcar de novo.
 */
export function useBulkSelection(candidateIds: string[], leftOut?: LeftOut): BulkSelection {
  const [marked, setMarked] = React.useState<ReadonlySet<string>>(new Set());
  const [quick, setQuick] = React.useState<ReadonlySet<string>>(new Set());
  const allowed = new Set(candidateIds);
  const ids = candidateIds.filter((id) => marked.has(id));
  return {
    ids,
    has: (id) => marked.has(id) && allowed.has(id),
    allowed: (id) => allowed.has(id),
    toggle: (id) => {
      if (!marked.has(id) && ids.length >= BULK_LIMIT) return void toast.warning(`No máximo ${BULK_LIMIT} por vez`);
      const next = new Set(ids);
      if (next.delete(id)) {
        if (quick.has(id)) leftOut?.add([id]);
      } else {
        next.add(id);
        leftOut?.remove([id]);
      }
      setMarked(next);
    },
    set: (next) => {
      const round = new Set(next.slice(0, BULK_LIMIT));
      setMarked(round);
      setQuick(round);
    },
  };
}

/** Caixa de marcar com área de toque de 44px (iPad); sem caixa na linha que não pode entrar no lote. */
export function BulkCheckbox({ selection, id, label }: { selection: BulkSelection; id: string; label: string }) {
  const fieldId = React.useId();
  if (!selection.allowed(id)) return <span className="block size-6 shrink-0" aria-hidden />;
  return (
    <label htmlFor={fieldId} className="relative z-10 -m-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center">
      <Checkbox id={fieldId} checked={selection.has(id)} onCheckedChange={() => selection.toggle(id)} aria-label={label} />
    </label>
  );
}

interface BulkBarProps {
  visible: boolean;
  selection: BulkSelection;
  quickIds: string[];
  quickLabel: string;
  /** A lista está recarregando depois de um lote: o botão rápido espera as linhas novas. */
  refreshing: boolean;
  /** Texto sem nada marcado. */
  hint: React.ReactNode;
  /** Texto com itens marcados (padrão: «N marcado(s)»). */
  marked?: string;
  children?: React.ReactNode;
}

function BulkBar({ visible, selection, quickIds, quickLabel, refreshing, hint, marked, children }: BulkBarProps) {
  const n = selection.ids.length;
  if (!visible) return null;
  return (
    <div className="flex flex-col gap-2 border-b border-border bg-surface-muted px-4 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between">
      <div className={cn("min-w-0", n > 0 ? "font-medium" : "text-muted")} aria-live="polite">
        {n > 0 ? (marked ?? `${n} marcado(s)`) : hint}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 empty:hidden max-sm:*:flex-1">
        {n > 0 ? (
          <Button variant="ghost" size="sm" className="h-11 md:h-8" onClick={() => selection.set([])}>
            Limpar
          </Button>
        ) : quickIds.length > 0 ? (
          <Button variant="outline" size="sm" className="h-11 md:h-8" onClick={() => selection.set(quickIds)} loading={refreshing}>
            {quickLabel}
          </Button>
        ) : null}
        {children}
      </div>
    </div>
  );
}

/** Recarrega a lista no fim do lote, sem fechar a janela do resultado. */
export function useListRefresh() {
  const router = useRouter();
  const [refreshing, startTransition] = React.useTransition();
  return { refreshing, refresh: () => startTransition(() => router.refresh()) };
}

// ---------------------------------------------------------------------------
// Execução (uma por vez, com progresso e «Parar»)
// ---------------------------------------------------------------------------

export function useBulkRunner(onEnd: () => void) {
  const [results, setResults] = React.useState<BulkResult[]>([]);
  const [state, setState] = React.useState<"pronto" | "rodando" | "fim">("pronto");
  const [note, setNote] = React.useState<string | null>(null);
  const [stopping, setStopping] = React.useState(false);
  const stop = React.useRef(false);

  // Fechar ou recarregar a página no meio deixa o resto do lote sem fazer: o navegador pergunta antes, e a tela não apaga.
  React.useEffect(() => {
    if (state !== "rodando") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    const letSleep = keepScreenAwake();
    return () => {
      window.removeEventListener("beforeunload", warn);
      letSleep();
    };
  }, [state]);

  const start = async (ids: string[], one: (id: string) => Promise<Omit<BulkResult, "id">>) => {
    stop.current = false;
    setState("rodando");
    const r = await runBulk(ids, one, { stopped: () => stop.current, onResult: (res) => setResults((prev) => [...prev, res]) });
    setNote(r.note);
    setState("fim");
    onEnd();
  };
  return {
    results,
    state,
    note,
    stopping,
    start,
    requestStop: () => {
      stop.current = true;
      setStopping(true);
    },
  };
}

const TONE: Record<BulkTone, string> = { ok: "text-success-fg", atencao: "text-warning-fg", erro: "text-danger-fg" };

export interface Line {
  id: string;
  title: string;
  detail: string;
  note?: { text: string; tone: BulkTone };
}

/** `wide`: duas colunas do tablet para cima, para a lista longa caber na tela do computador. */
export function Lines({ lines, results, wide }: { lines: Line[]; results?: Map<string, BulkResult>; wide?: boolean }) {
  return (
    <ul className={cn("flex flex-col divide-y divide-border rounded-lg border border-border", wide && "sm:grid sm:grid-cols-2 sm:gap-2 sm:divide-y-0 sm:border-0")}>
      {lines.map((l) => {
        const r = results?.get(l.id);
        const note = r ? { text: r.message, tone: r.tone } : l.note;
        return (
          <li key={l.id} className={cn("flex flex-col gap-0.5 px-3 py-2", wide && "sm:rounded-lg sm:border sm:border-border")}>
            <span className="font-medium">{l.title}</span>
            <span className="text-xs text-muted">{l.detail}</span>
            {note ? <span className={cn("text-xs", TONE[note.tone])}>{note.text}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

function BulkDialog({
  title,
  description,
  ready,
  problems,
  runner,
  onRun,
  onClose,
  canRun,
  runLabel,
  icon,
  extra,
  notReady,
  after,
}: {
  title: string;
  description: string;
  ready: Line[];
  problems: Line[];
  runner: ReturnType<typeof useBulkRunner>;
  onRun: () => void;
  onClose: () => void;
  canRun: boolean;
  runLabel: string;
  icon: React.ReactNode;
  extra?: React.ReactNode;
  notReady?: string;
  /** Próximo passo, no fim da execução. */
  after?: React.ReactNode;
}) {
  const { state, results, note, stopping } = runner;
  const byId = new Map(results.map((r) => [r.id, r]));
  const count = (tone: BulkTone) => results.filter((r) => r.tone === tone).length;
  return (
    <Dialog open onOpenChange={(o) => !o && state !== "rodando" && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {description}
            {problems.length > 0 ? ` · ${problems.length} de fora (veja no fim da lista)` : ""}
          </DialogDescription>
        </DialogHeader>
        {/* shrink-0: com a lista longa, os itens não podem encolher (a confirmação ficaria atrás da lista, sem receber o toque). */}
        <DialogBody className="flex flex-col gap-3 text-sm [&>*]:shrink-0">
          {notReady ? (
            <p className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-xs text-danger-fg" role="alert">
              {notReady}
            </p>
          ) : null}
          {state !== "pronto" ? (
            <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface-muted px-3 py-2" role="status">
              <p className="font-medium">
                {state === "rodando" ? `Fazendo ${Math.min(results.length + 1, ready.length)} de ${ready.length}… não feche esta tela` : `${count("ok")} feita(s) · ${count("atencao")} a conferir · ${count("erro")} não feita(s)`}
                {state === "fim" && results.length < ready.length ? ` · ${ready.length - results.length} sem tentar` : ""}
              </p>
              {note ? <p className="text-xs text-warning-fg">{note}</p> : null}
            </div>
          ) : null}
          {/* Antes da lista: numa lista longa, a confirmação ficaria escondida lá embaixo. */}
          {state === "pronto" ? extra : null}
          {ready.length > 0 ? <Lines lines={ready} results={byId} /> : null}
          {problems.length > 0 ? (
            <>
              <p className="font-medium">Ficam de fora ({problems.length})</p>
              <Lines lines={problems} />
            </>
          ) : null}
        </DialogBody>
        <DialogFooter>
          {state === "rodando" ? (
            <Button variant="outline" onClick={runner.requestStop} disabled={stopping} className="h-11 md:h-9">
              <Square /> {stopping ? "Parando depois desta…" : "Parar"}
            </Button>
          ) : (
            <Button variant="outline" onClick={onClose} className="h-11 md:h-9">
              {state === "fim" ? "Fechar" : "Voltar"}
            </Button>
          )}
          {state === "fim" ? (
            after
          ) : (
            <Button onClick={onRun} loading={state === "rodando"} disabled={!canRun} className="h-11 md:h-9">
              {icon} {runLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Botão que confere os marcados no servidor e abre a janela com a prévia. */
export function PreviewButton<T>({
  ids,
  action,
  onPreview,
  children,
  variant,
}: {
  ids: string[];
  action: () => Promise<ActionResult<T>>;
  onPreview: (data: T) => void;
  children: React.ReactNode;
  variant?: "outline";
}) {
  const [pending, startTransition] = React.useTransition();
  const open = () =>
    startTransition(async () => {
      const r = await action();
      if (!r.ok) return void toast.error(r.error);
      onPreview(r.data);
    });
  return (
    <Button size="sm" variant={variant} className="h-11 md:h-8" onClick={open} loading={pending} disabled={ids.length === 0}>
      {children}
    </Button>
  );
}

// ---------------------------------------------------------------------------
// Gerar cobranças (lista de contratos)
// ---------------------------------------------------------------------------

export function BulkGenerationBar({ visible, selection, quickIds, quickLabel }: { visible: boolean; selection: BulkSelection; quickIds: string[]; quickLabel: string }) {
  const [preview, setPreview] = React.useState<BulkGenerationItem[] | null>(null);
  const { refreshing, refresh } = useListRefresh();
  return (
    <>
      <BulkBar visible={visible} selection={selection} quickIds={quickIds} quickLabel={quickLabel} refreshing={refreshing} hint={`${quickIds.length} contrato(s) pronto(s) para cobrar`}>
        <PreviewButton ids={selection.ids} action={() => previewBulkGenerationAction({ contractIds: selection.ids })} onPreview={setPreview}>
          <Receipt /> Gerar cobranças
        </PreviewButton>
      </BulkBar>
      {preview ? (
        <BulkGenerationDialog
          items={preview}
          onEnd={refresh}
          onClose={() => {
            setPreview(null);
            selection.set([]);
          }}
        />
      ) : null}
    </>
  );
}

function BulkGenerationDialog({ items, onEnd, onClose }: { items: BulkGenerationItem[]; onEnd: () => void; onClose: () => void }) {
  const runner = useBulkRunner(onEnd);
  const ready = items.filter((i) => !i.problem);
  const total = ready.every((i) => i.total !== undefined) ? ready.reduce((s, i) => s + (i.total ?? 0), 0) : undefined;
  const line = (i: BulkGenerationItem): Line => ({
    id: i.contractId,
    title: `${i.clientName} · ${i.contractNumber}`,
    detail: i.problem ? "Não gera cobranças" : [`${i.count} cobrança(s)`, i.total !== undefined ? money(i.total, false) : null, `1º vencimento ${formatDate(i.firstDueDate)}`].filter(Boolean).join(" · "),
    ...(i.problem ? { note: { text: i.problem, tone: "erro" } } : i.warning ? { note: { text: i.warning, tone: "atencao" } } : {}),
  });
  const run = () =>
    runner.start(
      ready.map((i) => i.contractId),
      async (contractId) => {
        const r = await generateBillingsAction({ contractId, batch: true });
        return r.ok ? { tone: "ok", message: `${r.data.count} cobrança(s) gerada(s)` } : { tone: "erro", message: r.error };
      },
    );
  return (
    <BulkDialog
      title="Gerar cobranças em lote"
      description={`${ready.length} contrato(s) · ${ready.reduce((s, i) => s + i.count, 0)} cobrança(s)${total !== undefined ? ` · ${money(total, false)}` : ""}`}
      ready={ready.map(line)}
      problems={items.filter((i) => i.problem).map(line)}
      runner={runner}
      onRun={run}
      onClose={onClose}
      canRun={ready.length > 0}
      runLabel={`Gerar de ${ready.length} contrato(s)`}
      icon={<Receipt />}
      extra={<p className="text-xs text-muted">Só cria as cobranças no INTEROS. Nenhum boleto é emitido e nada é enviado ao cliente agora.</p>}
    />
  );
}

// ---------------------------------------------------------------------------
// Emitir no banco (tela Cobranças)
// ---------------------------------------------------------------------------

/** Atalho da barra para as cobranças travadas: mesma tela e mesmos filtros, mudando só o «Boleto». */
function BoletoFilterLink({ value, children }: { value: BoletoEmissionFilter; children: React.ReactNode }) {
  const pathname = usePathname();
  const params = new URLSearchParams(useSearchParams().toString());
  if (params.get("boleto") === value) return <span>{children}</span>;
  params.set("boleto", value);
  return (
    <Link href={`${pathname}?${params}`} scroll={false} className="inline-flex min-h-11 items-center font-medium text-warning-fg underline underline-offset-2 md:min-h-8">
      {children}
    </Link>
  );
}

/**
 * Barra de «Emitir no banco» da tela Cobranças. O botão rápido marca só as prontas, até o limite do lote: as de cadastro
 * incompleto e as que o banco já recusou travariam cada rodada nos mesmos clientes, e por isso têm o próprio atalho. As
 * que a pessoa desmarcou também não voltam sozinhas.
 */
export function BulkEmissionBar({ pick, selection, leftOut, leadDays }: { pick: EmissionPick; selection: BulkSelection; leftOut: LeftOut; leadDays: number }) {
  const [preview, setPreview] = React.useState<BulkEmissionPreview | null>(null);
  // A mesma prévia serve às duas ações: emitir agora ou voltar para a emissão automática.
  const [schedule, setSchedule] = React.useState<BulkEmissionPreview | null>(null);
  const { refreshing, refresh } = useListRefresh();
  const { selectable, refused, incompleteClients } = pick;
  const { ids: ready, out } = splitLeftOut(pick.ready, leftOut.has);
  const retry = splitLeftOut(refused.filter(selection.allowed), leftOut.has).ids;
  const quick = ready.length > 0 ? { ids: ready, label: quickPickLabel("Marcar", "pronta", ready.length) } : { ids: retry, label: quickPickLabel("Tentar de novo", "recusada", retry.length) };
  const marked = selection.ids.length;
  const left = ready.filter((id) => !selection.has(id)).length;
  const automatic = new Set(pick.automatic);
  const inRoutine = ready.filter((id) => automatic.has(id)).length;
  const schedulable = new Set(pick.schedulable);
  const close = () => {
    setPreview(null);
    setSchedule(null);
    selection.set([]);
  };
  const outNote = out.length > 0 ? `${formatNumber(out.length)} desmarcada${out.length === 1 ? " por você fica" : "s por você ficam"} de fora` : null;
  return (
    <>
      <BulkBar
        // Só quando há o que fazer agora: prontas (vencem dentro do prazo do banco), algo marcado, recusas ou cadastro
        // incompleto. Antes a barra ocupava o topo da lista mesmo sem nada para emitir; as caixas de marcar continuam
        // nas linhas, e marcar uma faz a barra aparecer.
        visible={ready.length > 0 || marked > 0 || out.length > 0 || retry.length > 0 || refused.length > 0 || incompleteClients > 0}
        selection={selection}
        quickIds={quick.ids}
        quickLabel={quick.label}
        refreshing={refreshing}
        marked={[`${marked} marcada${marked === 1 ? "" : "s"}`, left > 0 ? `${formatNumber(left)} pronta${left === 1 ? " fica" : "s ficam"} para a próxima rodada` : null, outNote].filter(Boolean).join(" · ")}
        hint={
          <div className="flex flex-col md:flex-row md:flex-wrap md:items-center md:gap-x-4">
            {ready.length > 0 ? (
              <span>
                {formatNumber(ready.length)} pronta{ready.length === 1 ? "" : "s"} para emitir (vence{ready.length === 1 ? "" : "m"} em até {leadDays} dias)
                {inRoutine > 0 ? ` · ${inRoutine === ready.length ? "já" : `${formatNumber(inRoutine)} já`} na emissão automática` : ""}
              </span>
            ) : selectable.length > 0 && retry.length === 0 && !outNote ? (
              <span>Marque as cobranças para emitir os boletos de uma vez</span>
            ) : null}
            {outNote ? (
              <span className="flex flex-wrap items-center gap-x-1.5">
                {outNote}
                <button type="button" onClick={() => leftOut.remove(out)} className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-2 md:min-h-8">
                  Incluir de novo
                </button>
              </span>
            ) : null}
            {refused.length > 0 ? (
              <BoletoFilterLink value="recusado">
                {formatNumber(refused.length)} recusada{refused.length === 1 ? "" : "s"} pelo banco
              </BoletoFilterLink>
            ) : null}
            {incompleteClients > 0 ? (
              <BoletoFilterLink value="falta_dado">
                {formatNumber(incompleteClients)} cliente{incompleteClients === 1 ? "" : "s"} com cadastro incompleto
              </BoletoFilterLink>
            ) : null}
          </div>
        }
      >
        {selection.ids.some((id) => schedulable.has(id)) ? (
          <PreviewButton ids={selection.ids} action={() => previewBulkEmissionAction({ billingIds: selection.ids })} onPreview={setSchedule} variant="outline">
            <CalendarClock /> Voltar para a emissão automática
          </PreviewButton>
        ) : null}
        {selectable.length > 0 ? (
          <PreviewButton ids={selection.ids} action={() => previewBulkEmissionAction({ billingIds: selection.ids })} onPreview={setPreview}>
            <Landmark /> Emitir no banco
          </PreviewButton>
        ) : null}
      </BulkBar>
      {preview ? <BulkEmissionDialog preview={preview} onEnd={refresh} onClose={close} /> : null}
      {schedule ? <BulkScheduleDialog preview={schedule} onEnd={refresh} onClose={close} /> : null}
    </>
  );
}

/**
 * «Voltar para a emissão automática» em lote: as cobranças "aguardando emissão manual" (sem boleto, sem recusa ou baixa
 * do banco, vencendo depois de amanhã — a regra é `scheduleBlocker`) voltam para a rotina, que registra cada boleto no
 * banco N dias antes do vencimento. Nada vai ao banco agora; exige conferir no Net Empresa que não há boleto delas.
 */
function BulkScheduleDialog({ preview, onEnd, onClose }: { preview: BulkEmissionPreview; onEnd: () => void; onClose: () => void }) {
  const runner = useBulkRunner(onEnd);
  const [checked, setChecked] = React.useState(false);
  const today = dateKey(new Date());
  const reason = (i: BulkEmissionItem) => i.scheduleProblem;
  const ready = preview.items.filter((i) => !reason(i));
  const when = (i: BulkEmissionItem) => (i.emitFrom > today ? `vai ao banco em ${formatDateKey(i.emitFrom)}` : "vai ao banco na próxima rodada da rotina");
  const line = (i: BulkEmissionItem): Line => {
    const r = reason(i);
    return {
      id: i.billingId,
      title: `${i.clientName} · ${i.contractNumber}`,
      detail: `${i.label} · ${money(i.amount, false)}${i.dueDate ? ` · vence ${formatDate(i.dueDate)}` : ""}${r ? "" : ` · ${when(i)}`}`,
      ...(r ? { note: { text: r, tone: "erro" as const } } : {}),
    };
  };
  const run = () =>
    runner.start(
      ready.map((i) => i.billingId),
      async (billingId) => {
        const r = await scheduleBankEmissionAction({ billingId, confirmed: true, batch: true });
        if (!r.ok) return { tone: "erro", message: r.error };
        return { tone: "ok", message: r.data.emitFrom > today ? `Na emissão automática: vai ao banco em ${formatDateKey(r.data.emitFrom)}` : "Na emissão automática: vai ao banco na próxima rodada" };
      },
    );
  return (
    <BulkDialog
      title="Voltar para a emissão automática"
      description={`${ready.length} cobrança(s) · ${money(
        ready.reduce((s, i) => s + i.amount, 0),
        false,
      )}`}
      ready={ready.map(line)}
      problems={preview.items.filter((i) => reason(i)).map(line)}
      runner={runner}
      onRun={run}
      onClose={onClose}
      canRun={!preview.notReady && ready.length > 0 && checked}
      runLabel={`Voltar ${ready.length} para a emissão automática`}
      icon={<CalendarClock />}
      notReady={preview.notReady}
      extra={
        <>
          <p className="text-xs text-muted">
            Nada vai ao banco agora: a rotina registra cada boleto no prazo configurado antes do vencimento (a data aparece em cada cobrança) ou, se já estiver nesse prazo, na próxima rodada, de hora em hora das 5h30 às 18h30. Ele aparece sozinho no portal do cliente. Nada é enviado ao cliente aqui. Cobrança cujo boleto foi baixado por ficar «a conferir»: corrija a diferença antes, ou a emissão automática a repete.
          </p>
          {ready.length > 0 && !preview.notReady ? (
            <Checkbox
              checked={checked}
              onCheckedChange={(v) => setChecked(v === true)}
              label="Conferi no Net Empresa: não há boleto destas cobranças"
              description={`${ready.length} cobrança(s): ${ready.map((i) => `${i.contractNumber} (${i.label})`).join(", ")}`}
            />
          ) : null}
        </>
      }
    />
  );
}

/** Emite um boleto do lote e traduz o desfecho do banco: dúvida para tudo, recusa conta para parar. */
export async function emitOne(billingId: string, confirmed: boolean | undefined): Promise<Omit<BulkResult, "id">> {
  const r = await emitBillingAtBankAction({ billingId, confirmed, batch: true });
  if (!r.ok) return { tone: "erro", message: r.error };
  const message = [r.data.message, ...r.data.details].join(" · ");
  if (r.data.kind === "emitido") return { tone: r.data.details.length > 0 ? "atencao" : "ok", message };
  if (r.data.kind === "a_conferir") return { tone: "atencao", message, unready: true };
  if (r.data.kind === "duvida") return { tone: "atencao", message, unready: true, stop: "O lote parou: o banco não confirmou se registrou este boleto. Confira no Net Empresa antes de continuar com as outras." };
  return { tone: "erro", message, refused: true };
}

export function BulkEmissionDialog({ preview, onEnd, onClose }: { preview: BulkEmissionPreview; onEnd: () => void; onClose: () => void }) {
  const runner = useBulkRunner(onEnd);
  const { boletoSendBulk } = useFinanceAccess().billings;
  const [checked, setChecked] = React.useState(false);
  const ready = preview.items.filter((i) => !i.problem);
  const toCheck = ready.filter((i) => i.needsCheck);
  const line = (i: BulkEmissionItem): Line => ({
    id: i.billingId,
    title: `${i.clientName} · ${i.contractNumber}`,
    detail: `${i.label} · ${money(i.amount, false)}${i.dueDate ? ` · vence ${formatDate(i.dueDate)}` : ""}`,
    ...(i.problem
      ? { note: { text: i.problem, tone: "erro" } }
      : i.scheduledFor
        ? { note: { text: `A rotina automática já emite esta em ${formatDateKey(i.scheduledFor)}: só emita agora se quiser adiantar`, tone: "atencao" } }
        : {}),
  });
  const run = () => {
    const manual = new Set(toCheck.map((i) => i.billingId));
    return runner.start(
      ready.map((i) => i.billingId),
      (billingId) => emitOne(billingId, manual.has(billingId) ? checked : undefined),
    );
  };
  return (
    <BulkDialog
      title="Emitir boletos no banco em lote"
      description={`${ready.length} boleto(s) · ${money(
        ready.reduce((s, i) => s + i.amount, 0),
        false,
      )}`}
      ready={ready.map(line)}
      problems={preview.items.filter((i) => i.problem).map(line)}
      runner={runner}
      onRun={run}
      onClose={onClose}
      canRun={!preview.notReady && ready.length > 0 && (toCheck.length === 0 || checked)}
      runLabel={`Emitir ${ready.length} boleto(s)`}
      icon={<Landmark />}
      notReady={preview.notReady}
      after={
        boletoSendBulk && runner.results.some((r) => r.tone !== "erro") ? (
          <Link href="/financeiro/cobrancas/enviar" className={buttonVariants({ className: "h-11 md:h-9" })}>
            <MessageCircle /> Enviar aos clientes
          </Link>
        ) : null
      }
      extra={
        <>
          <p className="text-xs text-muted">O INTEROS registra um boleto por vez no banco. Nada é enviado ao cliente agora{boletoSendBulk ? ": isso é feito depois, em «Enviar boletos»" : ""}.</p>
          {toCheck.length > 0 && !preview.notReady ? (
            <Checkbox
              checked={checked}
              onCheckedChange={(v) => setChecked(v === true)}
              label="Conferi no Net Empresa: não há boleto das cobranças que estavam para emissão manual"
              description={`${toCheck.length} cobrança(s): ${toCheck.map((i) => `${i.contractNumber} (${i.label})`).join(", ")}`}
            />
          ) : null}
        </>
      }
    />
  );
}
