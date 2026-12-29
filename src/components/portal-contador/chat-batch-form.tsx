"use client";

/**
 * A conferência de um envio em lote (seção 8.9): quem recebe o quê, quem fica de fora, como a mensagem chega e quanto
 * custa. Nada sai sem passar por aqui, e o servidor confere tudo de novo antes de mandar.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, Send } from "lucide-react";
import { batchAuto, batchLines, batchSummary, batchTitle, batchValues, BATCH_MAX, contactLabel, fieldsToAsk, lineProblem, type BatchDoc, type BatchRow } from "@/domain/partners/office-chat-batch";
import { templateReading, templateText } from "@/domain/partners/office-chat-templates";
import { audienceOf, type RoutineAudience } from "@/domain/partners/office-tasks";
import type { BatchReview, BatchSetup, BatchSource } from "@/server/accountant-portal/chat-batches";
import { formatCurrency, formatNumber, formatWhen } from "@/lib/format";
import { TransferError, readJson, request } from "@/components/files/stored-file-transfer";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/form-error";
import { BatchMessage, batchFieldId } from "./chat-batch-message";
import { BatchPeople, BatchSkips } from "./chat-batch-people";
import { CHAT_API, batchHref } from "./chat-path";
import { AudienceFields } from "./rule-fields";
import { useRaise, useRun, type PortalAction } from "./use-run";

export interface BatchFormProps {
  officeId: string;
  myName: string;
  setup: BatchSetup;
  /** De onde vêm os documentos; ausente num aviso. */
  from?: BatchSource;
  check: PortalAction<BatchReview>;
}

export function BatchForm({ officeId, myName, setup, from, check }: BatchFormProps) {
  const router = useRouter();
  const raise = useRaise();
  const kind = from ? "documentos" : "aviso";
  const [review, setReview] = React.useState(setup.review);
  const [forced, setForced] = React.useState<readonly string[]>([]);
  const [contacts, setContacts] = React.useState<Readonly<Record<string, string>>>({});
  const [off, setOff] = React.useState<ReadonlySet<string>>(new Set());
  const [titles, setTitles] = React.useState<Readonly<Record<string, string>>>({});
  const [picked, setPicked] = React.useState<string>();
  const [written, setWritten] = React.useState<Readonly<Record<string, (string | undefined)[]>>>({});
  const [audience, setAudience] = React.useState<RoutineAudience>({ mode: "filtro", regimes: [], tags: [], clientIds: [] });
  const [asked, setAsked] = React.useState(false);
  const [sending, setSending] = React.useState<"agora" | "depois" | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  /** Do formulário: se a resposta se perder, tentar de novo acha o mesmo envio. */
  const requestId = React.useRef<string>(undefined);
  const again = useRun(check, setReview, undefined, async () => undefined);
  const checkAgain = (list: readonly string[]) => {
    setProblem(null);
    again.run({ officeId, ask: { channelId: setup.channelId, kind, from, forced: from ? list : undefined } }, null, (fresh) => {
      setReview(fresh);
      setForced(list);
    });
  };

  // Foi pôr o telefone de alguém, em outra aba: na volta, a lista já aparece com quem passou a receber.
  const fixing = React.useRef(false);
  React.useEffect(() => {
    const back = () => {
      if (!fixing.current || sending || document.visibilityState !== "visible") return;
      fixing.current = false;
      checkAgain(forced);
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  });

  const templateId = picked ?? review.model.id;
  const option = setup.templates.find((t) => t.id === templateId);
  const model = option ?? review.model;
  const typed = written[templateId ?? ""] ?? [];

  const chosen = from ? null : new Set(audienceOf(audience, setup.clients).map((c) => c.id));
  const rows = chosen ? review.rows.filter((r) => chosen.has(r.clientId)) : review.rows;
  const skipped = chosen ? review.skipped.filter((s) => chosen.has(s.id)) : review.skipped;
  const contactOf = (row: BatchRow) => row.contacts.find((c) => c.key === contacts[row.clientId]) ?? row.contacts[0];
  const titleOf = (doc: BatchDoc) => titles[doc.fileId] ?? doc.title;
  const problemOf = (row: BatchRow, doc?: BatchDoc) => {
    const contact = contactOf(row);
    if (!templateId) return contact.open ? null : "Não escreveu nas últimas 24 horas.";
    return lineProblem(contact, doc?.name, true);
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
    lines.map((l) => ({ person: l.contact.key, open: Boolean(l.contact.open), messages: from ? l.docs.length : 1 })),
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

  const send = async (later: boolean) => {
    if (empty) {
      setAsked(true);
      return document.getElementById(batchFieldId(empty.at))?.focus();
    }
    setSending(later ? "depois" : "agora");
    setProblem(null);
    const free = fields.filter((f) => f.key === "livre").map((f) => typed[f.at]);
    const body = {
      officeId,
      requestId: (requestId.current ??= crypto.randomUUID()),
      channelId: setup.channelId,
      kind,
      title: batchTitle({ folder: setup.folder, docs: from && messages.flatMap((m) => m.doc ?? []), text: free.join(" ") }),
      templateId,
      typed: model.fields.map((_, i) => (fields.some((f) => f.at === i) ? (typed[i]?.trim() ?? null) : null)),
      later,
      forced: from ? forced : undefined,
      lines: lines.map((l) => ({ clientIds: l.clients.map((c) => c.id), contact: l.contact.key, docs: from && l.docs.map(({ fileId, title }) => ({ fileId, title })) })),
    };
    try {
      const { id } = await request(`${CHAT_API}/envios`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, (r) => readJson<{ id: string }>(r));
      router.push(batchHref(id));
    } catch (error) {
      if (!(error instanceof TransferError)) return raise(error);
      setSending(null);
      setProblem(error.message);
    }
  };

  const outOf = new Map(review.skipped.map((s) => [s.id, s.reason]));
  const reached = new Map(review.rows.map((r) => [r.clientId, contactLabel(contactOf(r))]));
  const over = summary.messages > BATCH_MAX;
  const idle = !summary.messages || over || again.pending;
  const { morning } = review;
  return (
    <div className="@container flex flex-col gap-4">
      <div className="grid items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="@4xl:sticky @4xl:top-20 @4xl:col-start-2 @4xl:row-start-1">
          <BatchMessage
            templates={setup.templates}
            templateId={templateId}
            onTemplate={setPicked}
            problem={review.model.problem}
            fields={fields}
            typed={typed}
            onType={(at, value) => setWritten((all) => ({ ...all, [templateId ?? ""]: model.fields.map((_, i) => (i === at ? value : typed[i])) }))}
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
          <BatchSkips skipped={skipped} already={review.already} force={(ids) => checkAgain([...new Set([...forced, ...ids])])} onFix={() => void (fixing.current = true)} busy={again.pending} />
        </div>
      </div>
      <div role="region" aria-label="Mandar" className="sticky bottom-3 z-20 flex flex-col gap-3 rounded-xl border border-border-strong bg-card-elevated p-3 shadow-drawer">
        {problem || again.error ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-[1_1_16rem]">
              <FormError message={problem ?? again.error} />
            </div>
            <Button type="button" size="sm" variant="outline" className="max-md:h-11" loading={again.pending} onClick={() => checkAgain(forced)}>
              Conferir de novo
            </Button>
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
          <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>button]:flex-1 max-sm:[&_svg:not(.animate-spin)]:hidden">
            {morning ? (
              <Button type="button" className="max-md:h-11" disabled={idle || sending !== null} loading={sending === "depois"} onClick={() => void send(true)}>
                <CalendarClock /> Mandar {formatWhen(morning)}
              </Button>
            ) : null}
            <Button type="button" variant={morning ? "outline" : "primary"} className="max-md:h-11" disabled={idle || sending !== null} loading={sending === "agora"} onClick={() => void send(false)}>
              <Send /> Mandar agora
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
