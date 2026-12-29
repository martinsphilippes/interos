"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, Landmark, Receipt, Square } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import { BULK_LIMIT } from "@/domain/billing-emission";
import type { BulkEmissionItem, BulkEmissionPreview, BulkGenerationItem } from "@/server/finance/bulk";
import { emitBillingAtBankAction, generateBillingsAction, previewBulkEmissionAction, previewBulkGenerationAction, scheduleBankEmissionAction } from "@/server/finance/actions";
import { dateKey, formatDate, formatDateKey } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { runBulk, type BulkResult, type BulkTone } from "./bulk-run";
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
  set: (ids: string[]) => void;
}

/** Itens marcados da lista. O que deixou de poder entrar no lote (já emitido, já gerado, fora do filtro) sai sozinho. */
export function useBulkSelection(candidateIds: string[]): BulkSelection {
  const [marked, setMarked] = React.useState<ReadonlySet<string>>(new Set());
  const allowed = new Set(candidateIds);
  const ids = candidateIds.filter((id) => marked.has(id));
  return {
    ids,
    has: (id) => marked.has(id) && allowed.has(id),
    allowed: (id) => allowed.has(id),
    toggle: (id) => {
      if (!marked.has(id) && ids.length >= BULK_LIMIT) return void toast.warning(`No máximo ${BULK_LIMIT} por vez`);
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      setMarked(next);
    },
    set: (next) => setMarked(new Set(next.slice(0, BULK_LIMIT))),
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

function BulkBar({ visible, selection, quickIds, quickLabel, hint, children }: { visible: boolean; selection: BulkSelection; quickIds: string[]; quickLabel: string; hint: string; children: React.ReactNode }) {
  const n = selection.ids.length;
  if (!visible) return null;
  return (
    <div className="flex flex-col gap-2 border-b border-border bg-surface-muted px-4 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between">
      <span className={n > 0 ? "font-medium" : "text-muted"} aria-live="polite">
        {n > 0 ? `${n} marcado(s)` : hint}
      </span>
      <span className="flex flex-wrap items-center gap-2">
        {n > 0 ? (
          <Button variant="ghost" size="sm" className="h-11 md:h-8" onClick={() => selection.set([])}>
            Limpar
          </Button>
        ) : quickIds.length > 0 ? (
          <Button variant="outline" size="sm" className="h-11 md:h-8" onClick={() => selection.set(quickIds)}>
            {quickLabel}
          </Button>
        ) : null}
        {children}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Execução (uma por vez, com progresso e «Parar»)
// ---------------------------------------------------------------------------

function useBulkRunner() {
  const router = useRouter();
  const [results, setResults] = React.useState<BulkResult[]>([]);
  const [state, setState] = React.useState<"pronto" | "rodando" | "fim">("pronto");
  const [note, setNote] = React.useState<string | null>(null);
  const [stopping, setStopping] = React.useState(false);
  const stop = React.useRef(false);

  // Fechar ou recarregar a página no meio deixa o resto do lote sem fazer: o navegador pergunta antes.
  React.useEffect(() => {
    if (state !== "rodando") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state]);

  const start = async (ids: string[], one: (id: string) => Promise<Omit<BulkResult, "id">>) => {
    stop.current = false;
    setState("rodando");
    const r = await runBulk(ids, one, { stopped: () => stop.current, onResult: (res) => setResults((prev) => [...prev, res]) });
    setNote(r.note);
    setState("fim");
    router.refresh();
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

interface Line {
  id: string;
  title: string;
  detail: string;
  note?: { text: string; tone: BulkTone };
}

function Lines({ lines, results }: { lines: Line[]; results?: Map<string, BulkResult> }) {
  return (
    <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
      {lines.map((l) => {
        const r = results?.get(l.id);
        const note = r ? { text: r.message, tone: r.tone } : l.note;
        return (
          <li key={l.id} className="flex flex-col gap-0.5 px-3 py-2">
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
          {state === "fim" ? null : (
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
function PreviewButton<T>({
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
  return (
    <>
      <BulkBar visible={visible} selection={selection} quickIds={quickIds} quickLabel={quickLabel} hint={`${quickIds.length} contrato(s) assinado(s) sem cobrança`}>
        <PreviewButton ids={selection.ids} action={() => previewBulkGenerationAction({ contractIds: selection.ids })} onPreview={setPreview}>
          <Receipt /> Gerar cobranças
        </PreviewButton>
      </BulkBar>
      {preview ? (
        <BulkGenerationDialog
          items={preview}
          onClose={() => {
            setPreview(null);
            selection.set([]);
          }}
        />
      ) : null}
    </>
  );
}

function BulkGenerationDialog({ items, onClose }: { items: BulkGenerationItem[]; onClose: () => void }) {
  const runner = useBulkRunner();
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

export function BulkEmissionBar({ visible, selection, quickIds, quickLabel }: { visible: boolean; selection: BulkSelection; quickIds: string[]; quickLabel: string }) {
  const [preview, setPreview] = React.useState<BulkEmissionPreview | null>(null);
  // A mesma prévia serve às duas ações: emitir agora ou voltar para a emissão automática.
  const [schedule, setSchedule] = React.useState<BulkEmissionPreview | null>(null);
  const close = () => {
    setPreview(null);
    setSchedule(null);
    selection.set([]);
  };
  return (
    <>
      <BulkBar visible={visible} selection={selection} quickIds={quickIds} quickLabel={quickLabel} hint="Marque as cobranças para emitir os boletos de uma vez">
        <PreviewButton ids={selection.ids} action={() => previewBulkEmissionAction({ billingIds: selection.ids })} onPreview={setSchedule} variant="outline">
          <CalendarClock /> Voltar para a emissão automática
        </PreviewButton>
        <PreviewButton ids={selection.ids} action={() => previewBulkEmissionAction({ billingIds: selection.ids })} onPreview={setPreview}>
          <Landmark /> Emitir no banco
        </PreviewButton>
      </BulkBar>
      {preview ? <BulkEmissionDialog preview={preview} onClose={close} /> : null}
      {schedule ? <BulkScheduleDialog preview={schedule} onClose={close} /> : null}
    </>
  );
}

/**
 * «Voltar para a emissão automática» em lote: as cobranças "aguardando emissão manual" (sem boleto, sem recusa ou baixa
 * do banco, vencendo depois de amanhã — a regra é `scheduleBlocker`) voltam para a rotina, que registra cada boleto no
 * banco N dias antes do vencimento. Nada vai ao banco agora; exige conferir no Net Empresa que não há boleto delas.
 */
function BulkScheduleDialog({ preview, onClose }: { preview: BulkEmissionPreview; onClose: () => void }) {
  const runner = useBulkRunner();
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
            Nada vai ao banco agora: a rotina registra cada boleto no prazo configurado antes do vencimento (a data aparece em cada cobrança; se já estiver nesse prazo, na próxima rodada) e ele aparece sozinho no portal do cliente. Nada é enviado ao cliente aqui. Cobrança cujo boleto foi baixado por ficar «a conferir»: corrija a diferença antes, ou a emissão automática a repete.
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

function BulkEmissionDialog({ preview, onClose }: { preview: BulkEmissionPreview; onClose: () => void }) {
  const runner = useBulkRunner();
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
      async (billingId) => {
        const r = await emitBillingAtBankAction({ billingId, confirmed: manual.has(billingId) ? checked : undefined, batch: true });
        if (!r.ok) return { tone: "erro", message: r.error };
        const message = [r.data.message, ...r.data.details].join(" · ");
        if (r.data.kind === "emitido") return { tone: r.data.details.length > 0 ? "atencao" : "ok", message };
        if (r.data.kind === "a_conferir") return { tone: "atencao", message };
        if (r.data.kind === "duvida") return { tone: "atencao", message, stop: "O lote parou: o banco não confirmou se registrou este boleto. Confira no Net Empresa antes de continuar com as outras." };
        return { tone: "erro", message, refused: true };
      },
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
      extra={
        <>
          <p className="text-xs text-muted">O INTEROS registra um boleto por vez no banco. Nada é enviado ao cliente: o envio continua por «Enviar boleto» ou pela régua.</p>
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
