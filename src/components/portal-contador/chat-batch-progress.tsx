"use client";

/** O andamento de um envio em lote: quem recebeu, quem leu, o que não foi e por quê. Enquanto anda, atualiza sozinho. */
import * as React from "react";
import Link from "next/link";
import { CheckCheck, Check, CircleAlert, Clock3, FileSpreadsheet, MessageSquareText, Play, RotateCcw, Search, Send, TriangleAlert, X } from "lucide-react";
import { BATCH_FILTERS, BATCH_FILTER_LABELS, BATCH_ITEMS_PAGE, BATCH_ITEM_LABELS, type BatchFilter, type BatchItemState } from "@/domain/partners/office-chat-batch";
import type { BatchDetail, BatchItemView, BatchView } from "@/server/accountant-portal/chat-batches";
import { formatNumber, formatWhen } from "@/lib/format";
import { cn } from "@/lib/utils";
import { TransferError, readJson, request } from "@/components/files/stored-file-transfer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Progress } from "@/components/ui/progress";
import { toast } from "@/components/ui/toast";
import { UrlPagination, UrlSearch } from "@/components/ui/url-nav";
import { BatchStatusBadge } from "./chat-batch-parts";
import { useNow } from "./chat-context";
import { BATCHES_PATH, CHAT_API, batchApi, batchHref, chatHref } from "./chat-path";
import { FilterChips } from "./filter-chips";
import { useRaise, useRun, type PortalAction } from "./use-run";

const ASK_MS = 5_000;
/** Um envio marcado começa a ser acompanhado pouco antes de sair. */
const SOON_MS = 2 * 60_000;
/** Depois de terminar, as entregas e leituras ainda chegam por um tempo. */
const AFTER_MS = 15 * 60_000;

const isMoving = ({ status, nextAt, finishedAt }: BatchView, now: number): boolean =>
  status === "enviando" || (status === "agendado" && Date.parse(nextAt ?? "") - now < SOON_MS) || (status === "pronto" && now - Date.parse(finishedAt ?? "") < AFTER_MS);

/** O que a página trouxe e, daí em diante, o que o servidor responder. Com a aba escondida, não pergunta nada. */
function useBatchNow(officeId: string, start: BatchDetail, filter: BatchFilter | undefined, q: string) {
  const [held, setHeld] = React.useState<{ start: BatchDetail; detail: BatchDetail }>();
  const [over, setOver] = React.useState<string>();
  const detail = held?.start === start ? held.detail : start;
  const query = new URLSearchParams({ ...(filter ? { situacao: filter } : {}), ...(q ? { busca: q } : {}), pagina: String(start.page) });
  const url = `${batchApi(start.batch.id, officeId)}&${query}`;
  const read = React.useCallback(async () => {
    try {
      const fresh = await request(url, {}, (r) => readJson<BatchDetail>(r));
      setHeld({ start, detail: fresh });
    } catch (error) {
      // Falha solta não aparece: a próxima pergunta vem em segundos. Sessão encerrada ou escritório trocado, sim.
      if (error instanceof TransferError && !error.retryable) setOver(error.message);
    }
  }, [url, start]);
  const batch = React.useRef(detail.batch);
  React.useEffect(() => {
    batch.current = detail.batch;
  });
  React.useEffect(() => {
    if (over) return;
    let asking = false;
    const ask = async (returned = false) => {
      if (asking || document.visibilityState !== "visible" || !(returned || isMoving(batch.current, Date.now()))) return;
      asking = true;
      await read();
      asking = false;
    };
    const timer = setInterval(() => void ask(), ASK_MS);
    // Quem volta à aba horas depois vê as entregas e leituras que chegaram nesse meio-tempo.
    const back = () => void ask(true);
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [read, over]);
  return { detail, read, over };
}

export interface BatchProgressProps {
  officeId: string;
  /** Hora do servidor. */
  at: number;
  start: BatchDetail;
  filter?: BatchFilter;
  q: string;
  /** Número que mandou, quando o escritório tem mais de um. */
  channel?: string;
  /** Mandado no primeiro clique, com o que estava na tela antes das últimas mudanças. */
  before?: boolean;
  /** Ausente: esta pessoa só acompanha. */
  cancel?: PortalAction;
}

export function BatchProgress({ officeId, at, start, filter, q, channel, before, cancel }: BatchProgressProps) {
  const { detail, read, over } = useBatchNow(officeId, start, filter, q);
  const { batch, counts, rows, total, page } = detail;
  const open = batch.status === "agendado" || batch.status === "enviando" || batch.status === "parado";
  const hrefOf = (to?: BatchFilter) => {
    const query = new URLSearchParams({ ...(to ? { situacao: to } : {}), ...(q ? { q } : {}) }).toString();
    return query ? `${batchHref(batch.id)}?${query}` : batchHref(batch.id);
  };
  return (
    <>
      <PageHeader
        title={batch.title}
        badge={<BatchStatusBadge batch={batch} />}
        description={`${batch.byName}, ${formatWhen(batch.createdAt)}${channel ? `, pelo número ${channel}` : ""}`}
        breadcrumbs={[{ label: "Envios", href: BATCHES_PATH }, { label: batch.kind === "aviso" ? "Aviso" : "Documentos" }]}
        actions={
          <Button asChild variant="outline" className="max-md:h-11">
            <a href={`${CHAT_API}/envios/${encodeURIComponent(batch.id)}/planilha`}>
              <FileSpreadsheet /> Baixar a planilha
            </a>
          </Button>
        }
      />
      {over ? (
        <p role="alert" className="mb-4 rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger-fg">
          {over}
        </p>
      ) : null}
      {before ? (
        <p role="alert" className="mb-4 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
          Este envio já tinha sido feito no seu primeiro clique, antes das últimas mudanças na tela: vale o que está aqui.{open ? " O que ainda está na fila dá para cancelar." : ""}
        </p>
      ) : null}
      <BatchBand officeId={officeId} at={at} batch={batch} waiting={counts.fila} read={read} cancel={cancel} />
      <FilterChips
        label="Situação das mensagens"
        chips={[
          { key: "todas", label: "Todas", count: batch.total, active: !filter, href: hrefOf() },
          ...BATCH_FILTERS.filter((f) => counts[f] || f === filter).map((f) => ({ key: f, label: BATCH_FILTER_LABELS[f], count: counts[f], active: f === filter, href: hrefOf(f), alert: f === "falharam" || f === "incertas" })),
        ]}
      />
      {batch.total > 10 ? <UrlSearch value={q} label="Buscar cliente, contato ou documento" className="mb-3 sm:max-w-sm" /> : null}
      <Card className="overflow-hidden">
        {rows.length ? (
          <ul>
            {rows.map((r) => (
              <ItemRow key={r.id} item={r} />
            ))}
          </ul>
        ) : (
          <EmptyState size="sm" icon={<Search />} title="Nenhuma mensagem aqui" description={q ? "Tente outra busca, ou veja todas." : "Nada nesta situação agora."} />
        )}
      </Card>
      <UrlPagination page={page} pageSize={BATCH_ITEMS_PAGE} total={total} />
    </>
  );
}

const BANDS = {
  calm: "border-border bg-surface text-foreground",
  warning: "border-warning/40 bg-warning-soft text-warning-fg",
  danger: "border-danger/40 bg-danger-soft text-danger-fg",
} as const;

/** O que está acontecendo com o envio, e o que dá para fazer agora. */
function BatchBand({ officeId, at, batch, waiting, read, cancel }: { officeId: string; at: number; batch: BatchView; waiting: number; read: () => Promise<void>; cancel?: PortalAction }) {
  const now = useNow(at).getTime();
  const raise = useRaise();
  const [going, setGoing] = React.useState<"continuar" | "falhou" | "incerta" | null>(null);
  const [asking, setAsking] = React.useState<"cancelar" | "incerta" | null>(null);
  const stop = useRun(cancel, () => undefined, toast.error, read);
  /** Continuar o que parou ou esperava, ou mandar de novo as que não foram ou as sem confirmação. */
  const go = async (what: "continuar" | "falhou" | "incerta") => {
    setGoing(what);
    const change = what === "continuar" ? { kind: what } : { kind: "reenviar", which: what };
    try {
      await request(batchApi(batch.id, officeId), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ officeId, ...change }) }, (r) => readJson<unknown>(r));
      await read();
    } catch (error) {
      if (!(error instanceof TransferError)) return raise(error);
      toast.error(error.message);
    } finally {
      setGoing(null);
    }
  };

  const { status, reason, nextAt, failed, unsure } = batch;
  const gone = batch.sent + failed + unsure;
  const later = status === "agendado" && nextAt !== undefined && Date.parse(nextAt) > now;
  const tone = status === "parado" ? "danger" : status === "agendado" && reason ? "warning" : "calm";
  const text = {
    agendado: reason ?? (later ? `Sai ${formatWhen(nextAt)}, sozinho.` : "Começando. Pode fechar a tela: o envio continua."),
    enviando: `${formatNumber(gone)} de ${formatNumber(batch.total)} já saíram. Pode fechar a tela: o envio continua.`,
    parado: reason ?? "O envio parou.",
    pronto:
      [
        failed ? `${failed === 1 ? "1 mensagem não foi" : `${formatNumber(failed)} mensagens não foram`}. O motivo está em cada uma.` : "",
        unsure ? `${unsure === 1 ? "1 está" : `${formatNumber(unsure)} estão`} sem confirmação: a Meta não respondeu, e ${unsure === 1 ? "pode ter chegado" : "podem ter chegado"}.` : "",
      ]
        .filter(Boolean)
        .join(" ") || null,
    cancelado: `Cancelado${batch.endedByName ? ` por ${batch.endedByName}` : ""}${batch.finishedAt ? `, ${formatWhen(batch.finishedAt)}` : ""}.${batch.sent + unsure ? " O que já tinha saído não volta." : ""}`,
  }[status];
  if (!text) return null;
  const busy = going !== null || stop.pending;
  const held = waiting === 1 ? "A mensagem que está na fila não sai" : `As ${formatNumber(waiting)} mensagens que estão na fila não saem`;
  return (
    <div className={cn("mb-4 flex flex-col gap-3 rounded-xl border px-4 py-3 text-sm", BANDS[tone])}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p role="status" className="min-w-0 flex-[1_1_18rem]">
          {text}
        </p>
        {cancel ? (
          <div className="flex flex-wrap gap-2">
            {status === "parado" ? (
              <Button size="sm" className="max-md:h-11" disabled={busy} loading={going === "continuar"} onClick={() => void go("continuar")}>
                <Play /> Continuar
              </Button>
            ) : null}
            {later && !reason ? (
              <Button size="sm" variant="outline" className="max-md:h-11" disabled={busy} loading={going === "continuar"} onClick={() => void go("continuar")}>
                <Send /> Mandar agora
              </Button>
            ) : null}
            {failed && (status === "pronto" || status === "parado") ? (
              <Button size="sm" variant={status === "pronto" ? "primary" : "outline"} className="max-md:h-11" disabled={busy} loading={going === "falhou"} onClick={() => void go("falhou")}>
                <RotateCcw /> Mandar de novo {failed === 1 ? "a que não foi" : `as ${formatNumber(failed)} que não foram`}
              </Button>
            ) : null}
            {unsure && status === "pronto" ? (
              <Button size="sm" variant="outline" className="max-md:h-11" disabled={busy} loading={going === "incerta"} onClick={() => setAsking("incerta")}>
                <RotateCcw /> Mandar de novo {unsure === 1 ? "a sem confirmação" : `as ${formatNumber(unsure)} sem confirmação`}
              </Button>
            ) : null}
            {status === "agendado" || status === "enviando" || status === "parado" ? (
              <Button size="sm" variant="outline" className="max-md:h-11" disabled={busy} loading={stop.pending} onClick={() => setAsking("cancelar")}>
                <X /> {batch.sent ? "Cancelar o que falta" : "Cancelar o envio"}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {status === "enviando" ? <Progress value={(100 * gone) / Math.max(1, batch.total)} showValue aria-label="Andamento do envio" /> : null}
      <ConfirmDialog
        open={asking === "incerta"}
        onOpenChange={() => setAsking(null)}
        title={unsure === 1 ? "Mandar de novo a mensagem sem confirmação?" : `Mandar de novo as ${formatNumber(unsure)} sem confirmação?`}
        description="Pode ter chegado, e aí o cliente recebe duas vezes. Na dúvida, abra a conversa e confira."
        confirmLabel="Mandar de novo"
        cancelLabel="Voltar"
        onConfirm={() => void go("incerta")}
      />
      <ConfirmDialog
        open={asking === "cancelar"}
        onOpenChange={() => setAsking(null)}
        title={batch.sent ? "Cancelar o que falta?" : "Cancelar o envio?"}
        description={`${held}.${batch.sent ? " As que já foram não voltam." : ""}`}
        confirmLabel="Cancelar o envio"
        cancelLabel="Voltar"
        destructive
        onConfirm={() => stop.run({ officeId, id: batch.id }, "Envio cancelado.")}
      />
    </div>
  );
}

const STATE_ICONS = { fila: Clock3, enviando: Send, incerta: TriangleAlert, enviada: Check, entregue: CheckCheck, lida: CheckCheck, falhou: CircleAlert, cancelada: X } as const satisfies Record<BatchItemState, unknown>;
const STATE_TONES: Partial<Record<BatchItemState, string>> = { incerta: "text-warning-fg", lida: "text-info-fg", falhou: "text-danger-fg" };

function ItemRow({ item }: { item: BatchItemView }) {
  const { state } = item;
  const Icon = STATE_ICONS[state];
  const when = state === "falhou" ? undefined : (item.readAt ?? item.deliveredAt ?? item.sentAt);
  const talked = item.chatId && state !== "fila" && state !== "cancelada";
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5 border-b border-border px-4 py-3 last:border-b-0 md:px-5">
      <div className="min-w-0 flex-[1_1_18rem] text-sm">
        <p className="font-medium text-foreground [overflow-wrap:anywhere]">{item.clientName}</p>
        {item.title ? <p className="line-clamp-2 text-foreground/90 [overflow-wrap:anywhere]">{item.title}</p> : null}
        {item.contactName ? <p className="text-muted [overflow-wrap:anywhere]">{[...new Set([item.contactName, item.phone])].filter(Boolean).join(" · ")}</p> : null}
        {item.error ? <p className="mt-0.5 text-danger-fg">{item.error}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={cn("inline-flex items-center gap-1.5 text-sm", STATE_TONES[state] ?? "text-muted")}>
          <Icon className="size-4 shrink-0" aria-hidden />
          {BATCH_ITEM_LABELS[state]}
          {when ? `, ${formatWhen(when)}` : ""}
        </span>
        {talked ? (
          <Button asChild size="sm" variant="ghost" className="max-md:h-11">
            <Link href={chatHref(item.chatId)}>
              <MessageSquareText /> Abrir a conversa
            </Link>
          </Button>
        ) : null}
      </div>
    </li>
  );
}
