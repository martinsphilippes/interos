"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { MessageCircle, SearchX } from "lucide-react";
import type { BoletoMessages, BoletoSendRow, MetaSendStatus } from "@/server/finance/boleto-send";
import { returnBoletoSendsAction, stepDeviceSendsAction } from "@/server/finance/boleto-send-actions";
import { BOLETO_SEND_LABELS, type SendGroup } from "@/domain/boleto-send";
import type { ActionResult, BoletoSendStatus } from "@/domain/types";
import { createBrowserStore, useBrowserStore } from "@/lib/browser-store";
import { formatCompetence, formatCurrency, formatDate, formatDateTime, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ScreenLink } from "@/components/auth/access-provider";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination, paginate } from "@/components/ui/pagination";
import { ScrollRow } from "@/components/ui/scroll-row";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DeviceSendCard } from "./boleto-send-device";
import { canSendByMeta, MetaSendCard } from "./boleto-send-meta";
import { canResend, chosenToSend, filterSends, MAX_RESEND, reachedBefore, secondWaiting, SEND_GROUPS } from "./boleto-send-model";
import { OtherNumberDialog } from "./boleto-send-other";
import { Notice, openConversation, type DeviceTarget } from "./boleto-send-parts";
import { usePortalLinks } from "./boleto-send-portal";
import { createDeviceRun } from "./device-run";
import { useLeftOut, type LeftOut } from "./left-out";
import { useFinanceAction } from "./use-finance-action";

const PAGE_SIZE = 50;
/** De quanto em quanto tempo a tela relê a situação: com a fila da Meta andando, e com ela ou a análise da mensagem à espera. */
const REFRESH_MS = 15_000;
const REFRESH_WAITING_MS = 60_000;

/** O que a rodada do aparelho ainda não contou ao servidor: vale para o navegador inteiro. */
const outbox = createBrowserStore("interos.boletos.a-avisar", "local");
const targetStore = createBrowserStore("interos.boletos.whatsapp", "local");
const targetOf = (value: string): DeviceTarget => (value === "web" ? "web" : "app");

/**
 * «Enviar boletos»: a lista do que falta mandar e as duas vias em cima dela. A situação de cada boleto é uma só no
 * servidor, então as vias podem andar juntas sem repetir cliente.
 */
export function BoletoSendView({
  rows: serverRows,
  meta,
  messages,
  canEditTemplates,
  canEditMessage,
  canOpenPortal,
}: {
  rows: BoletoSendRow[];
  meta: MetaSendStatus;
  /** null: falta o beneficiário, que vai na mensagem das duas vias. */
  messages: BoletoMessages | null;
  canEditTemplates: boolean;
  canEditMessage: boolean;
  canOpenPortal: boolean;
}) {
  const router = useRouter();
  const leftOut = useLeftOut("envio");
  const portal = usePortalLinks();
  const target = targetOf(useBrowserStore(targetStore));
  const [group, setGroup] = React.useState<SendGroup>("enviar");
  const [search, setSearch] = React.useState("");
  const [competence, setCompetence] = React.useState("");
  // Marcados para outro número: ficam marcados enquanto a pessoa procura o próximo.
  const [picks, setPicks] = React.useState<ReadonlySet<string>>(new Set());
  const [resending, setResending] = React.useState<BoletoSendRow[] | null>(null);

  const [run] = React.useState(() => createDeviceRun({ step: (step) => stepDeviceSendsAction(step), open: (c) => openConversation(c, targetOf(targetStore.read())), outbox }));
  const device = React.useSyncExternalStore(run.subscribe, run.state, run.state);
  const { active: sending, marks } = device;

  // Ao abrir: avisa o que ficou guardado de uma visita que fechou no meio. Ao sair: devolve as conversas preparadas.
  React.useEffect(() => {
    void run.flush().then((had) => had && router.refresh());
    return run.stop;
  }, [run, router]);

  // Acabou a rodada: a lista do servidor é que vale de novo.
  const wasSending = React.useRef(false);
  React.useEffect(() => {
    if (wasSending.current && !sending) router.refresh();
    wasSending.current = sending;
  }, [sending, router]);
  React.useEffect(() => {
    if (!run.state().active) run.clearMarks();
  }, [serverRows, run]);

  const rows = React.useMemo(() => serverRows.map((r) => (marks.has(r.id) ? { ...r, group: marks.get(r.id)! } : r)), [serverRows, marks]);
  const queued = rows.some((r) => r.group === "fila");
  const inReview = meta.template.state === "em_analise" || meta.template.buttonsPending;
  // Com o WhatsApp parado também: quando ele volta, os botões voltam sozinhos.
  const refreshMs = queued && meta.running && !meta.paused && !meta.stop ? REFRESH_MS : queued || inReview || meta.stop ? REFRESH_WAITING_MS : 0;
  React.useEffect(() => {
    if (!refreshMs) return;
    const timer = setInterval(() => document.visibilityState === "visible" && router.refresh(), refreshMs);
    return () => clearInterval(timer);
  }, [refreshMs, router]);

  const competences = React.useMemo(() => [...new Set(serverRows.map((r) => r.competence))].sort(), [serverRows]);
  const found = React.useMemo(() => filterSends(rows, { search, competence }), [rows, search, competence]);
  const chosen = chosenToSend(found, leftOut.has);
  const toConfirm = rows.filter((r) => r.group === "confirmar" && r.id !== device.current?.id).length;

  return (
    <div className="flex flex-col gap-4">
      {messages ? null : (
        <Notice tone="danger">
          Falta a razão social e o CNPJ de quem recebe, que vão na mensagem do boleto.{" "}
          <ScreenLink href="/admin/integracoes" className="font-medium underline underline-offset-2">
            Abrir Integrações › Bradesco
          </ScreenLink>
        </Notice>
      )}
      {toConfirm > 0 && group !== "confirmar" ? (
        <Notice tone="warning" className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {toConfirm === 1 ? "Uma conversa foi aberta" : `${formatNumber(toConfirm)} conversas foram abertas`} no WhatsApp e falta dizer se a mensagem foi enviada.
          </span>
          <Button variant="outline" size="sm" className="h-11 md:h-8" onClick={() => setGroup("confirmar")}>
            Responder
          </Button>
        </Notice>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <MetaSendCard meta={meta} rows={rows} chosen={chosen} message={messages?.meta} canEditTemplates={canEditTemplates} canEditMessage={canEditMessage} />
        <DeviceSendCard run={run} state={device} chosen={chosen} message={messages?.device} canEditMessage={canEditMessage} target={target} onTarget={targetStore.write} />
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-border px-4 py-3 xl:flex-row xl:items-center xl:justify-between">
          <ScrollRow role="group" aria-label="Situação do envio" className="gap-1.5 max-xl:-mx-4 max-xl:px-4">
            {SEND_GROUPS.map(({ key, label, always }) => {
              const n = found.filter((r) => r.group === key).length;
              if (n === 0 && !always && key !== group) return null;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={group === key}
                  onClick={() => setGroup(key)}
                  className={cn(
                    "inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-[13px] font-medium transition-colors md:h-9 pointer-coarse:h-11",
                    group === key ? "border-brand/50 bg-brand-soft text-brand-fg" : "border-border text-muted hover:bg-surface-hover hover:text-foreground",
                  )}
                >
                  {label} <span className="tabular-nums">{formatNumber(n)}</span>
                </button>
              );
            })}
          </ScrollRow>
          <div className="flex shrink-0 gap-2">
            {competences.length > 1 ? (
              <Select
                aria-label="Competência"
                value={competence}
                onChange={(e) => setCompetence(e.target.value)}
                options={[{ value: "", label: "Todos os meses" }, ...competences.map((c) => ({ value: c, label: formatCompetence(c) }))]}
                className="w-40 shrink-0"
              />
            ) : null}
            <SearchInput value={search} onChange={setSearch} debounceMs={150} placeholder="Cliente ou celular" aria-label="Buscar cliente ou celular" className="xl:w-60" />
          </div>
        </div>
        {/* A chave volta à primeira página quando a lista muda de assunto. */}
        <SendList
          key={`${group}|${competence}|${search}`}
          group={group}
          rows={found.filter((r) => r.group === group)}
          leftOut={leftOut}
          resend={{
            picked: rows.filter((r) => picks.has(r.id) && canResend(r)),
            enabled: canSendByMeta(meta),
            pick: (ids, on) => setPicks((all) => (on ? new Set([...all, ...ids]) : new Set([...all].filter((id) => !ids.includes(id))))),
            open: setResending,
          }}
          onPortal={canOpenPortal ? portal.show : undefined}
          empty={rows.length === 0 ? "nada" : search || competence ? "filtro" : "grupo"}
        />
      </Card>
      {portal.dialog}
      {resending ? <OtherNumberDialog rows={resending} meta={meta} onSent={(ids) => setPicks((all) => new Set([...all].filter((id) => !ids.includes(id))))} onClose={() => setResending(null)} /> : null}
    </div>
  );
}

const EMPTY_GROUP: Record<SendGroup, string> = {
  enviar: "Nenhum boleto esperando envio.",
  fila: "Nada na fila da Meta.",
  confirmar: "Nenhuma conversa esperando resposta.",
  enviado: "Nenhum boleto enviado ainda.",
  falha: "Nenhuma falha.",
  impedido: "Todos os boletos em aberto podem ser enviados.",
};

const STATUS_VARIANT: Record<BoletoSendStatus, BadgeProps["variant"]> = { na_fila: "info", enviando: "info", aberta: "warning", enviada: "success", entregue: "success", lida: "success", falha: "danger" };

/** Situação de um boleto que a rodada do aparelho mudou agora: a do servidor ainda é a de antes. */
const markedStatus: Partial<Record<SendGroup, BoletoSendStatus>> = { confirmar: "aberta", enviado: "enviada", falha: "falha" };

function RowStatus({ row }: { row: BoletoSendRow }) {
  if (row.group === "impedido") return <span className="text-sm text-warning-fg">{row.note}</span>;
  const status = row.status ?? markedStatus[row.group];
  if (!status) return null;
  const how = row.group === "fila" ? null : row.via === "meta" ? "pela Meta" : row.via === "aparelho" ? "pelo aplicativo" : null;
  const who = row.byName ? `por ${row.byName}` : null;
  const detail = [how, who, row.at ? formatDateTime(row.at) : null].filter(Boolean).join(" · ");
  return (
    <span className="flex flex-col items-start gap-1">
      <Badge size="sm" variant={STATUS_VARIANT[status]}>
        {BOLETO_SEND_LABELS[status]}
      </Badge>
      {row.note ? <span className="max-w-80 whitespace-normal text-xs text-danger-fg">{row.note}</span> : null}
      {detail ? <span className="text-xs text-muted">{detail}</span> : null}
      {row.before?.map((s) => (
        <span key={s.at} className="whitespace-normal text-xs text-muted">
          Antes: {[s.phone, BOLETO_SEND_LABELS[s.status].toLowerCase(), formatDateTime(s.at)].filter(Boolean).join(" · ")}
        </span>
      ))}
    </span>
  );
}

const ROW_LINK = "inline-flex h-11 items-center whitespace-nowrap text-[13px] font-medium text-brand-fg hover:text-brand-hover md:h-8 pointer-coarse:h-11";

/** O que o cliente recebe na mensagem: o boleto em PDF e o portal. */
function RowDocs({ row, onPortal }: { row: BoletoSendRow; onPortal?: (row: BoletoSendRow) => void }) {
  return (
    <span className="flex gap-4">
      {row.noPdf ? null : (
        <a href={`/api/financeiro/cobrancas/${encodeURIComponent(row.id)}/boleto`} target="_blank" rel="noopener noreferrer" aria-label={`Ver boleto de ${row.client}`} className={ROW_LINK}>
          Ver boleto
        </a>
      )}
      {onPortal ? (
        <button type="button" onClick={() => onPortal(row)} aria-label={`Ver portal de ${row.client}`} className={ROW_LINK}>
          Ver portal
        </button>
      ) : null}
    </span>
  );
}

/** Envio para outro número: quem está marcado e como abrir a escolha. */
interface Resend {
  picked: BoletoSendRow[];
  /** A Meta pode enviar agora. */
  enabled: boolean;
  pick: (ids: string[], on: boolean) => void;
  open: (rows: BoletoSendRow[]) => void;
}

type Act = (action: () => Promise<ActionResult<unknown>>, success: string) => void;

function RowActions({ row, act, pending, resend }: { row: BoletoSendRow; act: Act; pending: boolean; resend: Resend }) {
  const button = "h-11 md:h-8 pointer-coarse:h-11";
  if (row.group === "impedido")
    return (
      <ScreenLink href={`/clientes/${row.clientId}`} className={ROW_LINK}>
        Abrir o cadastro
      </ScreenLink>
    );
  if (row.group === "confirmar")
    return (
      <span className="flex gap-2">
        <Button variant="outline" size="sm" className={button} disabled={pending} onClick={() => act(() => stepDeviceSendsAction({ sent: [row.id] }), "Marcado como enviado")}>
          Enviei
        </Button>
        <Button variant="ghost" size="sm" className={button} disabled={pending} onClick={() => act(() => stepDeviceSendsAction({ later: [row.id] }), "De volta para «A enviar»")}>
          Não enviei
        </Button>
      </span>
    );
  const other = (
    <Button variant="outline" size="sm" className={button} disabled={!resend.enabled || pending} aria-label={`Enviar para outro número de ${row.client}`} onClick={() => resend.open([row])}>
      Outro número
    </Button>
  );
  if (row.group === "enviado" || (row.group === "enviar" && row.numbers.length > 1)) return other;
  if (row.group === "falha")
    return (
      <span className="flex flex-wrap justify-end gap-2">
        {other}
        {reachedBefore(row) ? (
          <Button variant="ghost" size="sm" className={button} disabled={pending} onClick={() => act(() => returnBoletoSendsAction({ billingIds: [row.id] }), "Fica valendo o envio anterior")}>
            Deixar como estava
          </Button>
        ) : (
          <Button variant="outline" size="sm" className={button} disabled={pending} onClick={() => act(() => returnBoletoSendsAction({ billingIds: [row.id] }), "De volta para «A enviar»")}>
            Tentar de novo
          </Button>
        )}
      </span>
    );
  if (row.group === "fila" && row.status === "na_fila")
    return (
      <Button variant="outline" size="sm" className={button} disabled={pending} onClick={() => act(() => returnBoletoSendsAction({ billingIds: [row.id] }), "Fora da fila")}>
        Tirar da fila
      </Button>
    );
  return null;
}

function SendList({
  group,
  rows,
  leftOut,
  resend,
  onPortal,
  empty,
}: {
  group: SendGroup;
  rows: BoletoSendRow[];
  leftOut: LeftOut;
  resend: Resend;
  onPortal?: (row: BoletoSendRow) => void;
  empty: "nada" | "filtro" | "grupo";
}) {
  const [page, setPage] = React.useState(1);
  const { pending, run } = useFinanceAction();
  const act: Act = (action, success) => void run(action, success);
  const canMark = group === "enviar";
  const marked = canMark ? rows.filter((r) => !leftOut.has(r.id)) : [];
  const out = rows.length - marked.length;
  // Sem saber se a mensagem saiu, só uma por uma, com alguém olhando.
  const retry = group === "falha" ? rows.filter((r) => !r.uncertain && !reachedBefore(r)) : [];
  const canPick = group === "enviado" || group === "falha";
  const isPicked = (r: BoletoSendRow) => resend.picked.some((p) => p.id === r.id);
  const second = canPick ? secondWaiting(rows).filter((r) => !isPicked(r)) : [];
  const hasMark = canMark || canPick;

  if (rows.length === 0) {
    if (empty === "nada") return <EmptyState icon={<MessageCircle />} title="Nenhum boleto para enviar" description="Os boletos aparecem aqui depois de emitidos no banco, em Cobranças." />;
    return <EmptyState size="sm" icon={empty === "filtro" ? <SearchX /> : <MessageCircle />} title={empty === "filtro" ? "Nada encontrado com este filtro" : EMPTY_GROUP[group]} />;
  }

  const visible = paginate(rows, Math.min(page, Math.ceil(rows.length / PAGE_SIZE)), PAGE_SIZE);
  const mark = (r: BoletoSendRow) =>
    canPick ? <MarkBox checked={isPicked(r)} onChange={(on) => resend.pick([r.id], on)} label={`Enviar para outro número de ${r.client}`} /> : <MarkBox checked={!leftOut.has(r.id)} onChange={(on) => (on ? leftOut.remove([r.id]) : leftOut.add([r.id]))} label={`Enviar para ${r.client}`} />;
  return (
    <div>
      {canPick ? (
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-muted px-4 py-2 text-sm">
          <span aria-live="polite" className={resend.picked.length > 0 ? "font-medium" : "text-muted"}>
            {resend.picked.length > MAX_RESEND
              ? `${formatNumber(resend.picked.length)} marcados: envie até ${MAX_RESEND} de cada vez`
              : resend.picked.length > 0
                ? `${formatNumber(resend.picked.length)} marcado${resend.picked.length === 1 ? "" : "s"} para outro número`
                : "Marque quem deve receber em outro número."}
          </span>
          <span className="flex flex-wrap gap-2">
            {second.length > 0 ? (
              <Button variant="outline" size="sm" className="h-11 md:h-8" onClick={() => resend.pick(second.map((r) => r.id), true)}>
                Marcar quem tem segundo WhatsApp ({formatNumber(second.length)})
              </Button>
            ) : null}
            {resend.picked.length > 0 ? (
              <>
                <Button variant="outline" size="sm" className="h-11 md:h-8" onClick={() => resend.pick(resend.picked.map((r) => r.id), false)}>
                  Desmarcar todos
                </Button>
                <Button size="sm" className="h-11 md:h-8" disabled={!resend.enabled || resend.picked.length > MAX_RESEND} onClick={() => resend.open(resend.picked)}>
                  Escolher os números
                </Button>
              </>
            ) : null}
          </span>
        </div>
      ) : null}
      {canMark || retry.length > 1 ? (
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-muted px-4 py-2 text-sm">
          {canMark ? (
            <>
              <span aria-live="polite">
                <span className="font-medium">
                  {formatNumber(marked.length)} marcado{marked.length === 1 ? "" : "s"} · {formatCurrency(marked.reduce((s, r) => s + r.amount, 0))}
                </span>
                {out > 0 ? <span className="text-muted"> · {formatNumber(out)} de fora</span> : <span className="text-muted"> · desmarque quem não deve receber agora</span>}
              </span>
              <span className="flex gap-2">
                {out > 0 ? (
                  <Button variant="outline" size="sm" className="h-11 md:h-8" onClick={() => leftOut.remove(rows.map((r) => r.id))}>
                    Marcar todos
                  </Button>
                ) : null}
                {marked.length > 0 ? (
                  <Button variant="outline" size="sm" className="h-11 md:h-8" onClick={() => leftOut.add(rows.map((r) => r.id))}>
                    Desmarcar todos
                  </Button>
                ) : null}
              </span>
            </>
          ) : (
            <>
              <span className="text-muted">Voltam para «A enviar», e você escolhe a via de novo.</span>
              <Button variant="outline" size="sm" className="h-11 md:h-8" loading={pending} onClick={() => act(() => returnBoletoSendsAction({ billingIds: retry.map((r) => r.id) }), "De volta para «A enviar»")}>
                Tentar de novo ({formatNumber(retry.length)})
              </Button>
            </>
          )}
        </div>
      ) : null}
      <ul className="flex flex-col divide-y divide-border md:hidden">
        {visible.map((r) => (
          <li key={r.id} className="flex items-start gap-3 px-4 py-3">
            {hasMark ? mark(r) : null}
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{r.client}</p>
              <p className="text-xs text-muted">{[r.phone, r.contact].filter(Boolean).join(" · ") || "Sem celular"}</p>
              <p className="text-xs text-muted">
                {formatCurrency(r.amount)} · vence {formatDate(r.dueDate)}
              </p>
              {canMark ? null : (
                <div className="mt-2">
                  <RowStatus row={r} />
                </div>
              )}
              <div className="-mb-2 flex flex-wrap items-center justify-between gap-x-4">
                <RowDocs row={r} onPortal={onPortal} />
                <RowActions row={r} act={act} pending={pending} resend={resend} />
              </div>
            </div>
          </li>
        ))}
      </ul>
      <div className="hidden md:block">
        <Table wrapperClassName="@container" className="min-w-[600px]">
          <TableHeader>
            <TableRow>
              {hasMark ? (
                <TableHead className="w-10">
                  <span className="sr-only">Marcar para enviar</span>
                </TableHead>
              ) : null}
              <TableHead>Cliente</TableHead>
              <TableHead className="hidden @5xl:table-cell">Cobrança</TableHead>
              <TableHead className="text-right">Valor</TableHead>
              {canMark ? null : <TableHead>Situação</TableHead>}
              <TableHead>
                <span className="sr-only">Ações</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((r) => (
              <TableRow key={r.id}>
                {hasMark ? <TableCell className="w-10">{mark(r)}</TableCell> : null}
                <TableCell className={cn("font-medium", canMark ? "max-w-[340px]" : cn("whitespace-normal @4xl:max-w-[280px]", canPick ? "max-w-[160px] @3xl:max-w-[210px]" : "max-w-[210px]"))}>
                  <span className={canMark ? "block truncate" : "line-clamp-2"}>
                    <ScreenLink href={`/clientes/${r.clientId}`} className="hover:text-brand" fallback={r.client}>
                      {r.client}
                    </ScreenLink>
                  </span>
                  <span className="block truncate text-xs font-normal text-muted">{[r.phone, r.contact].filter(Boolean).join(" · ")}</span>
                </TableCell>
                <TableCell className="hidden whitespace-nowrap @5xl:table-cell">
                  {r.label}
                  <span className="block text-xs text-muted">{r.contractNumber}</span>
                </TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">
                  {formatCurrency(r.amount)}
                  <span className="block text-xs text-muted">vence {formatDate(r.dueDate)}</span>
                </TableCell>
                {canMark ? null : (
                  <TableCell className="min-w-[9.5rem] @3xl:min-w-[11rem] @4xl:min-w-[13rem]">
                    <RowStatus row={r} />
                  </TableCell>
                )}
                <TableCell>
                  <span className="-my-1 flex flex-wrap items-center justify-end gap-x-4 @3xl:flex-nowrap">
                    <RowDocs row={r} onPortal={onPortal} />
                    <RowActions row={r} act={act} pending={pending} resend={resend} />
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {rows.length > PAGE_SIZE ? <Pagination className="border-t border-border px-4 py-3" page={page} pageSize={PAGE_SIZE} total={rows.length} onPageChange={setPage} /> : null}
    </div>
  );
}

/** Caixa com área de toque de 44px (iPad). */
function MarkBox({ checked, onChange, label }: { checked: boolean; onChange: (on: boolean) => void; label: string }) {
  const id = React.useId();
  return (
    <label htmlFor={id} className="relative z-10 -m-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} aria-label={label} />
    </label>
  );
}
