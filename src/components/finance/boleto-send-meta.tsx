"use client";

import * as React from "react";
import Link from "next/link";
import { Pause, Pencil, Play, Send, Undo2 } from "lucide-react";
import type { BoletoMessages, BoletoSendRow, MetaSendStatus } from "@/server/finance/boleto-send";
import { checkBoletoTemplatesAction, checkWhatsappSendingAction, createBoletoTemplatesAction, previewBoletoSendAction, queueBoletoSendsAction, returnBoletoSendsAction, sendBoletoTestAction, setBoletoQueuePausedAction } from "@/server/finance/boleto-send-actions";
import { boletoMetaText } from "@/domain/boleto-meta-text";
import { dailyRoom, daysToSend, reviewText } from "@/domain/boleto-send";
import { stopsTemplateReview, whatsappStopText, type WhatsappStopKind } from "@/domain/whatsapp-health";
import { formatCurrency, formatDateTime, formatNumber } from "@/lib/format";
import { CanSee, ScreenLink } from "@/components/auth/access-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { toast } from "@/components/ui/toast";
import { MetaMessageDialog } from "./boleto-message-dialog";
import { MetaMessage, Notice, SampleDialog } from "./boleto-send-parts";
import { useFinanceAction } from "./use-finance-action";

const boletos = (n: number) => `${formatNumber(n)} boleto${n === 1 ? "" : "s"}`;
type Run = ReturnType<typeof useFinanceAction>["run"];
const WHATSAPP_SETUP = "/comunicacao/canais?aba=whatsapp";

/** O que falta para a via da Meta funcionar; null = pronta. */
function missingStep(meta: MetaSendStatus): { text: React.ReactNode; action?: "criar" | "verificar" | "editar"; setup?: boolean } | null {
  if (!meta.connected)
    return {
      setup: true,
      text: (
        <>
          Falta ligar um número de WhatsApp na Meta. <strong className="font-semibold text-foreground">Use um número diferente do que você usa no aplicativo</strong>: o número ligado na Meta sai do aplicativo.
        </>
      ),
    };
  const { state } = meta.template;
  if (state === "aprovada") return null;
  if (!meta.account) return { setup: true, text: "O número está ligado, mas falta o ID da conta do WhatsApp Business: sem ele não dá para criar a mensagem na Meta." };
  if (state === "falta") return { action: "criar", text: "Antes do primeiro envio, a Meta precisa aprovar a mensagem. Costuma levar de alguns minutos a 24 horas." };
  if (state === "em_analise") return { action: "verificar", text: "A Meta está analisando a mensagem. Costuma levar de alguns minutos a 24 horas, e esta tela avisa sozinha." };
  if (state === "pausada") return { action: "verificar", text: "A Meta pausou a mensagem por causa da reação de clientes (bloqueios ou denúncias). Enquanto isso, nada sai por aqui." };
  return { action: "editar", text: "A Meta recusou a mensagem. Mude o texto e mande de novo." };
}

/** Dá para mandar pela Meta agora: tudo ligado, mensagem aprovada e nada parado. */
export const canSendByMeta = (meta: MetaSendStatus): boolean => !missingStep(meta) && !meta.stop;

/** O que vale saber da mensagem aprovada antes de enviar. */
function templateWarnings({ state, kind, marketing, buttonsPending }: MetaSendStatus["template"]): string[] {
  const out: string[] = [];
  if (state === "aprovada" && kind === "codigo")
    out.push(
      buttonsPending
        ? "Por enquanto a mensagem vai sem os botões de copiar o código e o Pix: a Meta ainda está analisando a versão com eles."
        : "A mensagem vai sem os botões de copiar o código e o Pix: a Meta não aprovou a versão com eles.",
    );
  if (marketing) out.push("A Meta tratou esta mensagem como propaganda: cada envio custa mais e alguns clientes podem não receber. Para ela voltar a ser aviso de cobrança, tire do texto as frases de festa ou de oferta.");
  return out;
}

/** Via 1: o INTEROS envia sozinho pela Meta, com o PDF e, quando aprovados, os botões que copiam o código e o Pix. */
export function MetaSendCard({
  meta,
  rows,
  chosen,
  message,
  canEditTemplates,
  canEditMessage,
}: {
  meta: MetaSendStatus;
  rows: BoletoSendRow[];
  /** Os que a pessoa deixou marcados para enviar. */
  chosen: BoletoSendRow[];
  /** O texto em uso e os dados inventados da prévia. */
  message?: BoletoMessages["meta"];
  /** Cria modelos na Meta (Canais e filas). */
  canEditTemplates: boolean;
  /** Muda o texto que vai para os clientes; o texto novo também cria modelo. */
  canEditMessage: boolean;
}) {
  const { pending, run } = useFinanceAction();
  const [dialog, setDialog] = React.useState<"enviar" | "mensagem" | "editar" | "tirar" | null>(null);
  const byMeta = rows.filter((r) => r.via === "meta");
  const queued = byMeta.filter((r) => r.group === "fila").length;
  const sent = byMeta.filter((r) => r.group === "enviado").length;
  const { stop } = meta;
  // Token vencido, conta errada…: a Meta não responde sobre a mensagem, então o que falta nela não importa agora.
  const reviewStopped = stopsTemplateReview(stop);
  const missing = missingStep(meta);
  const canSend = canSendByMeta(meta);
  const room = dailyRoom(meta.limit, meta.used);
  const canEdit = Boolean(message) && canEditTemplates && canEditMessage;
  const button = "h-11 md:h-9";

  const createMessage = () =>
    run(
      () => createBoletoTemplatesAction(),
      (r) => (r.created > 0 ? "Mensagem enviada para a análise da Meta" : r.errors.length > 0 ? `A Meta não aceitou a mensagem: ${r.errors[0]}` : "A mensagem já está na Meta"),
      undefined,
      (r) => (r.created > 0 ? "success" : "warning"),
    );

  const checkMessage = () =>
    run(
      () => checkBoletoTemplatesAction(),
      (r) => (r.ready ? `A Meta aprovou: já dá para enviar. ${reviewText(r)}` : `Resposta da Meta: ${reviewText(r) || "a mensagem não está mais lá"}`),
      undefined,
      (r) => (r.ready ? "success" : "info"),
    );

  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle>Pela Meta</CardTitle>
        <CardDescription>O INTEROS envia sozinho, das 8h às 20h, com o PDF do boleto.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3 pt-0">
        {stop ? <StopNotice stop={stop} pending={pending} run={run} /> : null}
        {missing && !reviewStopped ? (
          <Notice>
            <span className="text-muted">{missing.text}</span>
            {!missing.setup && meta.review.versions.length > 0 ? (
              <span className="mt-1 block">
                {reviewText(meta.review)}
                {meta.review.checkedAt ? <span className="block text-xs text-muted">Lido na Meta em {formatDateTime(meta.review.checkedAt)}</span> : null}
              </span>
            ) : null}
            {missing.action && !canEditTemplates ? <span className="mt-1 block text-muted">Quem administra a Central de Atendimento pode resolver isso.</span> : null}
          </Notice>
        ) : null}
        {stop
          ? null
          : templateWarnings(meta.template).map((text) => (
              <Notice key={text} tone="warning">
                {text}
              </Notice>
            ))}
        {queued > 0 || meta.paused ? <QueuePanel meta={meta} queued={queued} sent={sent} pending={pending} run={run} onClear={() => setDialog("tirar")} /> : null}
        {canSend ? (
          <p className="text-sm text-muted">
            {meta.limit === null
              ? "Sem limite diário na Meta."
              : `A Meta deixa falar com ${formatNumber(meta.limit)} clientes por dia: hoje ainda cabem ${formatNumber(Math.max(0, room - queued))}. O resto sai nos dias seguintes, sozinho.`}
          </p>
        ) : null}
        <div className="mt-auto flex flex-wrap gap-2 max-sm:*:flex-1">
          <Button className={button} disabled={!canSend || chosen.length === 0 || pending} onClick={() => setDialog("enviar")}>
            <Send /> Enviar {boletos(chosen.length)}
          </Button>
          {missing?.action === "criar" && canEditTemplates ? (
            <Button className={button} loading={pending} disabled={!message || reviewStopped} onClick={createMessage}>
              Criar a mensagem na Meta
            </Button>
          ) : null}
          {missing?.action === "verificar" && canEditTemplates ? (
            <Button variant="outline" className={button} loading={pending} disabled={reviewStopped} onClick={checkMessage}>
              Verificar agora
            </Button>
          ) : null}
          {missing?.setup ? (
            <Button asChild variant="outline" className={button}>
              <ScreenLink href="/comunicacao/ativacao">Ver o que falta ligar</ScreenLink>
            </Button>
          ) : null}
          {canEdit ? (
            <Button variant={missing?.action === "editar" ? "primary" : "outline"} className={button} disabled={reviewStopped} aria-label="Editar a mensagem da Meta" onClick={() => setDialog("editar")}>
              <Pencil /> Editar a mensagem
            </Button>
          ) : null}
          {missing?.action === "editar" && canEditTemplates ? (
            <Button variant="outline" className={button} loading={pending} disabled={!message || reviewStopped} onClick={createMessage}>
              Mandar o mesmo texto de novo
            </Button>
          ) : null}
          {!message ? null : canSend || canEdit ? (
            <Button variant="ghost" className={button} disabled={!canSend} aria-label="Fazer um teste pela Meta" onClick={() => setDialog("mensagem")}>
              Fazer um teste
            </Button>
          ) : (
            <Button variant="ghost" className={button} aria-label="Ver a mensagem da Meta" onClick={() => setDialog("mensagem")}>
              Ver a mensagem
            </Button>
          )}
        </div>
      </CardContent>

      {dialog === "mensagem" && message ? (
        <SampleDialog
          title="Mensagem pela Meta"
          test={canSend ? { label: "Enviar teste", pending, onTest: (phone) => void run(() => sendBoletoTestAction({ phone }), "Teste enviado. Se não chegar em um minuto, use «Testar conexão» em Canais e filas › WhatsApp.") } : undefined}
          onClose={() => setDialog(null)}
        >
          <MetaMessage text={boletoMetaText(message.text, message.sample)} buttons={meta.template.kind !== "codigo"} />
        </SampleDialog>
      ) : null}
      {dialog === "editar" && message ? <MetaMessageDialog message={message} meta={meta} queued={queued} onClose={() => setDialog(null)} /> : null}
      {dialog === "enviar" ? <MetaSendDialog meta={meta} chosen={chosen} queued={queued} first={sent === 0} onClose={() => setDialog(null)} /> : null}
      <ConfirmDialog
        open={dialog === "tirar"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`Tirar ${boletos(queued)} da fila?`}
        description="Eles voltam para «A enviar». Quem já recebeu continua como enviado."
        confirmLabel="Tirar da fila"
        onConfirm={async () => void (await run(() => returnBoletoSendsAction({}), (r) => `${boletos(r.count)} de volta para «A enviar»`))}
      />
    </Card>
  );
}

/** Por que nada sai pela Meta agora e onde resolver. Os botões que dependem dela ficam inativos. */
function StopNotice({ stop, pending, run }: { stop: WhatsappStopKind; pending: boolean; run: Run }) {
  const button = "h-11 md:h-8";
  const check = () =>
    run(
      () => checkWhatsappSendingAction(),
      (r) => r.stop ?? "O WhatsApp voltou a enviar",
      undefined,
      (r) => (r.stop ? "warning" : "success"),
    );
  return (
    <Notice tone="warning">
      <p>{whatsappStopText(stop)}</p>
      <div className="mt-2.5 flex flex-wrap gap-2 max-sm:*:flex-1 empty:hidden">
        <CanSee href={WHATSAPP_SETUP}>
          <Button asChild variant="outline" size="sm" className={button}>
            <Link href={WHATSAPP_SETUP}>Abrir Canais e filas</Link>
          </Button>
        </CanSee>
        {stop === "pausado" ? null : (
          <Button variant="outline" size="sm" className={button} loading={pending} onClick={check}>
            Verificar de novo
          </Button>
        )}
      </div>
    </Notice>
  );
}

/** A fila andando, esperando ou parada: aparece mesmo quando a mensagem mudou e espera a Meta. */
function QueuePanel({ meta, queued, sent, pending, run, onClear }: { meta: MetaSendStatus; queued: number; sent: number; pending: boolean; run: Run; onClear: () => void }) {
  const { paused, stop } = meta;
  // O motivo do WhatsApp parado já está no aviso de cima.
  const reason = paused?.error && stop ? "Resolva o WhatsApp e continue o envio." : paused?.reason;
  const button = "h-11 md:h-8";
  const setPaused = (next: boolean, done: string) =>
    run(
      () => setBoletoQueuePausedAction({ paused: next }),
      (r) => r.stop ?? done,
      undefined,
      (r) => (r.stop ? "warning" : "success"),
    );
  if (queued === 0)
    return paused ? (
      <Notice tone={paused.error ? "danger" : "warning"}>
        <p>{paused.error ? reason : `Envio pausado${paused.byName ? ` por ${paused.byName}` : ""}.`}</p>
        <Button variant="outline" size="sm" className={`mt-2 ${button}`} loading={pending} onClick={() => setPaused(false, "Envio liberado")}>
          <Play /> Liberar o envio
        </Button>
      </Notice>
    ) : null;
  return (
    <Notice tone={paused?.error ? "danger" : "info"}>
      <p className="font-medium">
        {paused ? "Envio parado" : meta.running && !stop ? "Enviando" : "Na fila"} · faltam {formatNumber(queued)}
      </p>
      <p className={paused?.error ? "" : "text-muted"}>
        {paused?.error
          ? reason
          : paused
            ? `Pausado${paused.byName ? ` por ${paused.byName}` : ""}. Nada sai até alguém continuar.`
            : stop
              ? "Espera o WhatsApp voltar e segue sozinho."
              : meta.running
                ? "Pode fechar esta tela: o envio continua."
                : `${(meta.hold ?? (meta.lastRun?.note || "Continua em até 5 minutos")).replace(/\.$/, "")}. O INTEROS segue sozinho.`}
      </p>
      <Progress value={(100 * sent) / (sent + queued)} size="sm" className="mt-2" aria-label="Boletos enviados pela Meta" />
      <div className="mt-2.5 flex flex-wrap gap-2 max-sm:*:flex-1">
        <Button variant="outline" size="sm" className={button} loading={pending} onClick={() => setPaused(!paused, paused ? "Envio retomado" : "Envio pausado")}>
          {paused ? <Play /> : <Pause />} {paused?.error ? "Já resolvi, continuar" : paused ? "Continuar" : "Pausar"}
        </Button>
        <Button variant="ghost" size="sm" className={button} disabled={pending} onClick={onClear}>
          <Undo2 /> Tirar todos da fila
        </Button>
      </div>
    </Notice>
  );
}

const SOME = [10, 100] as const;

/** Quantos, quando termina e a mensagem do primeiro cliente, antes de pôr na fila. */
function MetaSendDialog({ meta, chosen, queued, first, onClose }: { meta: MetaSendStatus; chosen: BoletoSendRow[]; queued: number; first: boolean; onClose: () => void }) {
  const { pending, run } = useFinanceAction();
  const options = [...SOME.filter((n) => n < chosen.length).map((n) => ({ value: String(n), label: `${n} primeiros` })), { value: "todos", label: chosen.length === 1 ? "1 boleto" : `Todos (${formatNumber(chosen.length)})` }];
  // No primeiro envio de todos, começa sugerindo poucos: dá para ver como chega antes de mandar o resto.
  const [size, setSize] = React.useState(first ? options[0].value : "todos");
  const picked = size === "todos" ? chosen : chosen.slice(0, Number(size));
  const days = daysToSend(picked.length, meta.limit, Math.max(0, dailyRoom(meta.limit, meta.used) - queued));
  const billingId = chosen[0]?.id;
  const [preview, setPreview] = React.useState<{ to: string; text: string; buttons: boolean } | { error: string } | null>(null);
  React.useEffect(() => {
    let gone = false;
    if (!billingId) return;
    previewBoletoSendAction({ billingId })
      .then((r) => {
        if (!gone) setPreview(r.ok ? { to: [r.data.client, r.data.contact, r.data.phone].filter(Boolean).join(" · "), text: r.data.meta, buttons: r.data.metaButtons } : { error: r.error });
      })
      .catch(() => !gone && setPreview({ error: "Não foi possível montar a mensagem agora." }));
    return () => {
      gone = true;
    };
  }, [billingId]);

  const send = async () => {
    const done = await run(
      () => queueBoletoSendsAction({ billingIds: picked.map((r) => r.id) }),
      (r) => (r.queued > 0 ? `${boletos(r.queued)} na fila de envio` : "Nenhum boleto entrou na fila"),
      (r) => {
        if (r.refused.length > 0) toast.warning(`${boletos(r.refused.length)} de fora: ${r.refused[0].text}`);
      },
      (r) => (r.queued > 0 ? "success" : "warning"),
    );
    if (done) onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Enviar pela Meta</DialogTitle>
          <DialogDescription>
            {boletos(picked.length)} · {formatCurrency(picked.reduce((s, r) => s + r.amount, 0))}. Os que vencem antes saem primeiro.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3 pb-4 [&>*]:shrink-0">
          {options.length > 1 ? <SegmentedControl aria-label="Quantos enviar agora" options={options} value={size} onChange={setSize} className="max-w-full self-start overflow-x-auto" /> : null}
          {meta.hold ? <Notice tone="warning">{meta.hold}. O envio começa sozinho quando puder.</Notice> : null}
          {days > 1 ? (
            <Notice>
              Pelo limite diário da Meta, termina em cerca de {days} dias. O INTEROS continua sozinho.
            </Notice>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <p className="text-xs text-muted">{preview && "to" in preview ? `A primeira vai para ${preview.to}` : "A primeira mensagem"}</p>
            {preview === null ? <p className="text-sm text-muted">Montando a mensagem…</p> : "text" in preview ? <MetaMessage text={preview.text} buttons={preview.buttons} /> : <Notice tone="warning">{preview.error}</Notice>}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending} className="h-11 md:h-9">
            Voltar
          </Button>
          <Button onClick={send} loading={pending} className="h-11 md:h-9">
            <Send /> Enviar {boletos(picked.length)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
