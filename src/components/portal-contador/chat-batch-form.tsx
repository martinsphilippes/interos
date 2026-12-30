"use client";

/**
 * A conferência de um envio em lote (seção 8.9): quem recebe o quê, quem fica de fora, como a mensagem chega e quanto
 * custa. Nada sai sem passar por aqui, e o servidor confere tudo de novo antes de mandar.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, Send } from "lucide-react";
import {
  BATCH_MAX,
  NO_TEMPLATE,
  batchAuto,
  batchLines,
  batchSummary,
  batchTitle,
  batchValues,
  contactLabel,
  fieldsToAsk,
  goodTime,
  isOpen,
  joinNames,
  lineProblem,
  nextMorning,
  reviewChange,
  type BatchDoc,
  type BatchRow,
} from "@/domain/partners/office-chat-batch";
import { templateReading, templateText } from "@/domain/partners/office-chat-templates";
import { audienceOf, type RoutineAudience } from "@/domain/partners/office-tasks";
import type { BatchReview, BatchSetup, BatchSource } from "@/server/accountant-portal/chat-batches";
import { dateKey, formatCurrency, formatNumber, formatWhen } from "@/lib/format";
import { TransferError, readJson, request } from "@/components/files/stored-file-transfer";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/form-error";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { BatchMessage, batchFieldId } from "./chat-batch-message";
import { BatchPeople, BatchSkips } from "./chat-batch-people";
import { useNow } from "./chat-context";
import { CHAT_API, batchHref } from "./chat-path";
import { AudienceFields } from "./rule-fields";
import { useRaise, useRun, type PortalAction } from "./use-run";

/** "Amanhã às 8h", "Segunda, 14/12, às 8h". */
const whenLabel = (at: Date): string => formatWhen(at).replace("-feira", "").replace(/^./, (c) => c.toUpperCase());

export interface BatchFormProps {
  officeId: string;
  myName: string;
  /** Hora do servidor. */
  at: number;
  setup: BatchSetup;
  /** De onde vêm os documentos; ausente num aviso. */
  from?: BatchSource;
  check: PortalAction<BatchReview>;
}

export function BatchForm({ officeId, myName, at, setup, from, check }: BatchFormProps) {
  const router = useRouter();
  const raise = useRaise();
  const now = useNow(at);
  const kind = from ? "documentos" : "aviso";
  const [channelId, setChannelId] = React.useState(setup.channelId);
  /** Número escolhido agora, enquanto a revisão dele não chega. */
  const [asking, setAsking] = React.useState<string>();
  const [review, setReview] = React.useState(setup.review);
  /** O que mudou na última conferência. */
  const [news, setNews] = React.useState<string>();
  const [forced, setForced] = React.useState<readonly string[]>([]);
  const [contacts, setContacts] = React.useState<Readonly<Record<string, string>>>({});
  const [off, setOff] = React.useState<ReadonlySet<string>>(new Set());
  const [titles, setTitles] = React.useState<Readonly<Record<string, string>>>({});
  const [picked, setPicked] = React.useState<string>();
  /** O que foi escrito, pelos campos do modelo: o mesmo texto serve ao modelo igual de outro número. */
  const [written, setWritten] = React.useState<Readonly<Record<string, (string | undefined)[]>>>({});
  const [audience, setAudience] = React.useState<RoutineAudience>({ mode: "filtro", regimes: [], tags: [], clientIds: [] });
  const [asked, setAsked] = React.useState(false);
  /** Fora do horário em que se manda, o normal é esperar a manhã. */
  const [wait, setWait] = React.useState(true);
  const [sending, setSending] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  /** Do formulário: se a resposta se perder, tentar de novo acha o mesmo envio. */
  const requestId = React.useRef<string>(undefined);
  const again = useRun(
    check,
    setReview,
    (message) => {
      setAsking(undefined);
      setProblem(message);
    },
    async () => undefined,
  );
  /** Só a revisão muda: o que a pessoa desmarcou, escreveu e escolheu continua valendo. */
  const checkAgain = (change: { forced?: readonly string[]; channelId?: string } = {}) => {
    const next = { forced, channelId, ...change };
    setProblem(null);
    setNews(undefined);
    again.run({ officeId, ask: { channelId: next.channelId, kind, from, forced: from ? next.forced : undefined } }, null, (fresh) => {
      setNews(reviewChange(kind, review, fresh));
      setReview(fresh);
      setForced(next.forced);
      setChannelId(next.channelId);
      setAsking((id) => (id === next.channelId ? undefined : id));
    });
  };

  // Foi pôr o telefone de alguém, em outra aba: na volta, a lista já aparece com quem passou a receber.
  const fixing = React.useRef(false);
  React.useEffect(() => {
    const back = () => {
      if (!fixing.current || sending || document.visibilityState !== "visible") return;
      fixing.current = false;
      checkAgain();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  });

  const templates = setup.templates.filter((t) => t.channelIds.includes(channelId));
  const option = templates.find((t) => t.id === picked) ?? templates.find((t) => t.id === review.model.id);
  const templateId = option?.id ?? review.model.id;
  const model = option ?? review.model;
  const slot = model.fields.map((f) => `${f.key} ${f.label}`).join("|");
  const typed = written[slot] ?? [];

  const morning = goodTime(now) ? undefined : nextMorning(now);
  const later = Boolean(morning && wait);
  /** Hora em que as mensagens saem: é nela que as 24 horas de cada contato contam. */
  const leaves = later && morning ? morning : now;

  const chosen = from ? null : new Set(audienceOf(audience, setup.clients).map((c) => c.id));
  const rows = chosen ? review.rows.filter((r) => chosen.has(r.clientId)) : review.rows;
  const skipped = chosen ? review.skipped.filter((s) => chosen.has(s.id)) : review.skipped;
  const contactOf = (row: BatchRow) => row.contacts.find((c) => c.key === contacts[row.clientId]) ?? row.contacts[0];
  const titleOf = (doc: BatchDoc) => titles[doc.fileId] ?? doc.title;
  const problemOf = (row: BatchRow, doc?: BatchDoc) => {
    const reason = lineProblem(contactOf(row), doc?.name, Boolean(templateId), now, leaves);
    // Que falta o modelo, a mensagem já diz: repetir em cada linha é ruído.
    return reason === NO_TEMPLATE ? "Não escreveu nas últimas 24 horas." : reason;
  };

  const mark = (ids: readonly string[], on: boolean) =>
    setOff((was) => {
      const next = new Set(was);
      for (const id of ids) next[on ? "delete" : "add"](id);
      return next;
    });

  const going = rows.flatMap((row) => {
    if (!from) return off.has(row.clientId) || problemOf(row) ? [] : [row];
    const docs = row.docs.filter((d) => !off.has(d.fileId) && !problemOf(row, d)).map((d) => ({ ...d, title: titleOf(d) }));
    return docs.length ? [{ ...row, docs }] : [];
  });
  const lines = batchLines(kind, going, contactOf);
  const messages = lines.flatMap((line) => (from ? line.docs : [undefined]).map((doc) => ({ line, doc, auto: batchAuto(line, doc, myName) })));
  const summary = batchSummary(
    lines.map((l) => ({ person: l.contact.key, open: isOpen(l.contact, leaves), messages: from ? l.docs.length : 1 })),
    { ...review, category: option ? (option.promotional ? "divulgacao" : "utilidade") : review.model.category },
  );

  const fields = fieldsToAsk(model.fields, messages.map((m) => m.auto)).map((at) => {
    const field = model.fields[at];
    const without = field.key === "livre" ? messages.length : messages.filter((m) => !m.auto[field.key as keyof typeof m.auto]).length;
    return { ...field, at, only: without < messages.length ? without : undefined };
  });
  const empty = fields.find((f) => !typed[f.at]?.trim());
  const first = messages[0];
  const preview = first
    ? { to: first.auto.contato, file: first.doc?.name, text: templateText(model, batchValues(model.fields, first.auto, typed).values.map((v, i) => v || `{${model.fields[i].label}}`)) }
    : { text: [templateReading(model), model.footer].filter(Boolean).join("\n\n") };

  /** Com vencimento antes da hora de sair: esperar a manhã, aqui, é atrasar a guia. */
  const late = later ? going.filter((row) => row.docs.some((d) => d.due && d.due < dateKey(leaves))).map((row) => row.clientName) : [];

  const send = async () => {
    if (empty) {
      setAsked(true);
      return document.getElementById(batchFieldId(empty.at))?.focus();
    }
    setSending(true);
    setProblem(null);
    setNews(undefined);
    const free = fields.filter((f) => f.key === "livre").map((f) => typed[f.at]);
    const body = {
      officeId,
      requestId: (requestId.current ??= crypto.randomUUID()),
      channelId,
      kind,
      title: batchTitle({ folder: setup.folder, docs: from && messages.flatMap((m) => m.doc ?? []), text: free.join(" ") }),
      templateId,
      typed: model.fields.map((_, i) => (fields.some((f) => f.at === i) ? (typed[i]?.trim() ?? null) : null)),
      later,
      forced: from ? forced : undefined,
      lines: lines.map((l) => ({ clientIds: l.clients.map((c) => c.id), contact: l.contact.key, docs: from && l.docs.map(({ fileId, title }) => ({ fileId, title })) })),
    };
    try {
      const { id, changed } = await request(`${CHAT_API}/envios`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, (r) => readJson<{ id: string; changed?: true }>(r));
      router.push(batchHref(id, changed));
    } catch (error) {
      if (!(error instanceof TransferError)) return raise(error);
      setSending(false);
      setProblem(error.message);
    }
  };

  const outOf = new Map(review.skipped.map((s) => [s.id, s.reason]));
  const reached = new Map(review.rows.map((r) => [r.clientId, contactLabel(contactOf(r))]));
  const over = summary.messages > BATCH_MAX;
  const idle = !summary.messages || over || again.pending || asking !== undefined;
  return (
    <div className="@container flex flex-col gap-4">
      <div className="grid items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="@4xl:sticky @4xl:top-20 @4xl:col-start-2 @4xl:row-start-1">
          <BatchMessage
            channels={setup.channels}
            channelId={asking ?? channelId}
            onChannel={(id) => {
              setAsking(id);
              checkAgain({ channelId: id });
            }}
            sending={sending}
            templates={templates}
            templateId={templateId}
            onTemplate={setPicked}
            problem={review.model.problem}
            fields={fields}
            typed={typed}
            onType={(place, value) => setWritten((all) => ({ ...all, [slot]: model.fields.map((_, i) => (i === place ? value : typed[i])) }))}
            asked={asked}
            preview={preview}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4 @4xl:col-start-1 @4xl:row-start-1">
          <BatchPeople
            rows={rows}
            note={from ? "Uma mensagem por arquivo, com o arquivo junto." : lines.length < going.length ? `${formatNumber(going.length)} clientes, ${lines.length === 1 ? "1 mensagem" : `${formatNumber(lines.length)} mensagens`}: quem tem mais de uma empresa recebe uma só, com o nome de todas.` : undefined}
            choices={{
              contactOf,
              choose: (row, key) => setContacts((all) => ({ ...all, [row.clientId]: key })),
              off,
              mark,
              titleOf,
              rename: (doc, title) => setTitles((all) => ({ ...all, [doc.fileId]: title.replace(/\s+/g, " ").trim() || doc.title })),
              problemOf,
            }}
          >
            {from ? undefined : <AudienceFields audience={audience} onChange={(patch) => setAudience((a) => ({ ...a, ...patch }))} clients={setup.clients} tags={setup.tags} modes={["filtro", "clientes"]} hintOf={(c) => outOf.get(c.id) ?? reached.get(c.id)} />}
          </BatchPeople>
          <BatchSkips skipped={skipped} already={review.already} force={(ids) => checkAgain({ forced: [...new Set([...forced, ...ids])] })} onFix={() => void (fixing.current = true)} busy={again.pending} />
        </div>
      </div>
      <div role="region" aria-label="Mandar" className="sticky bottom-3 z-20 flex flex-col gap-3 rounded-xl border border-border-strong bg-card-elevated p-3 shadow-drawer">
        {problem ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-[1_1_16rem]">
              <FormError message={problem} />
            </div>
            <Button type="button" size="sm" variant="outline" className="max-md:h-11" loading={again.pending} onClick={() => checkAgain()}>
              Conferir de novo
            </Button>
          </div>
        ) : null}
        <p role="status" className="text-sm text-muted empty:hidden">
          {news}
        </p>
        {morning ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="text-sm text-muted">Quando sai</span>
            <SegmentedControl
              aria-label="Quando sai"
              className="max-md:[&>button]:h-11"
              options={[
                { value: "depois", label: whenLabel(morning) },
                { value: "agora", label: "Agora" },
              ]}
              value={later ? "depois" : "agora"}
              onChange={(v) => setWait(v === "depois")}
            />
            {late.length ? (
              <p role="status" className="text-sm text-warning-fg">
                {joinNames(late)}: a guia vence antes disso.
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="min-w-0 flex-[1_1_16rem] text-sm" aria-live="polite">
            <p className="font-medium text-foreground">
              {summary.messages ? `${summary.messages === 1 ? "1 mensagem" : `${formatNumber(summary.messages)} mensagens`} para ${summary.people === 1 ? "1 pessoa" : `${formatNumber(summary.people)} pessoas`}` : "Nenhuma mensagem marcada"}
            </p>
            {over ? (
              <p className="text-danger-fg">
                Um envio leva até {formatNumber(BATCH_MAX)} mensagens.{" "}
                {from ? (
                  <button type="button" className="font-medium underline underline-offset-2 max-md:min-h-11" onClick={() => mark(messages.slice(BATCH_MAX).flatMap((m) => m.doc?.fileId ?? []), false)}>
                    Mandar as {formatNumber(BATCH_MAX)} primeiras e deixar as outras para depois
                  </button>
                ) : (
                  "Separe por regime ou por etiqueta."
                )}
              </p>
            ) : summary.messages ? (
              <p className="text-muted">
                {summary.reais ? `A Meta cobra até ${formatCurrency(summary.reais)} do escritório.` : "Sem custo: cabe nas respostas grátis do mês."}
                {summary.days > 1 && review.limit !== null ? ` Leva ${summary.days} dias: o número alcança ${formatNumber(review.limit)} pessoas por dia.` : ""}
              </p>
            ) : null}
          </div>
          <Button type="button" className="max-md:h-11 max-sm:w-full" disabled={idle} loading={sending} onClick={() => void send()}>
            {later ? <CalendarClock /> : <Send />} {later ? "Deixar marcado" : "Mandar agora"}
          </Button>
        </div>
      </div>
    </div>
  );
}
