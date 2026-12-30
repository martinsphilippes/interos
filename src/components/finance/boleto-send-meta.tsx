"use client";

import * as React from "react";
import { Pause, Play, Send, Undo2 } from "lucide-react";
import type { BoletoSendRow, MetaSendStatus } from "@/server/finance/boleto-send";
import { checkBoletoTemplatesAction, createBoletoTemplatesAction, previewBoletoSendAction, queueBoletoSendsAction, returnBoletoSendsAction, sendBoletoTestAction, setBoletoQueuePausedAction } from "@/server/finance/boleto-send-actions";
import { dailyRoom, daysToSend, reviewText } from "@/domain/boleto-send";
import { formatCurrency, formatDateTime, formatNumber } from "@/lib/format";
import { ScreenLink } from "@/components/auth/access-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { toast } from "@/components/ui/toast";
import { MessageBubble, Notice, SampleDialog } from "./boleto-send-parts";
import { useFinanceAction } from "./use-finance-action";

const boletos = (n: number) => `${formatNumber(n)} boleto${n === 1 ? "" : "s"}`;

/** O que falta para a via da Meta funcionar; null = pronta. */
function missingStep(meta: MetaSendStatus): { text: React.ReactNode; action?: "criar" | "verificar"; setup?: boolean } | null {
  if (!meta.connected)
    return {
      setup: true,
      text: (
        <>
          Falta ligar um número de WhatsApp na Meta. <strong className="font-semibold text-foreground">Use um número diferente do que você usa no aplicativo</strong>: o número ligado na Meta sai do aplicativo.
        </>
      ),
    };
  const { state, reason } = meta.template;
  if (state === "aprovada") return null;
  if (!meta.account) return { setup: true, text: "O número está ligado, mas falta o ID da conta do WhatsApp Business: sem ele não dá para criar a mensagem na Meta." };
  if (state === "falta") return { action: "criar", text: "Antes do primeiro envio, a Meta precisa aprovar a mensagem. Costuma levar de alguns minutos a 24 horas." };
  if (state === "em_analise") return { action: "verificar", text: "A Meta está analisando a mensagem. Costuma levar de alguns minutos a 24 horas." };
  if (state === "pausada") return { action: "verificar", text: "A Meta pausou a mensagem por causa da reação de clientes (bloqueios ou denúncias). Enquanto isso, nada sai por aqui." };
  return { action: "criar", text: `A Meta recusou a mensagem${reason ? `. Motivo informado: ${reason}` : ""}.` };
}

/** Via 1: o INTEROS envia sozinho pela Meta, com o PDF e os botões que copiam o código e o Pix. */
export function MetaSendCard({
  meta,
  rows,
  chosen,
  sample,
  canEditTemplates,
}: {
  meta: MetaSendStatus;
  rows: BoletoSendRow[];
  /** Os que a pessoa deixou marcados para enviar. */
  chosen: BoletoSendRow[];
  sample?: string;
  canEditTemplates: boolean;
}) {
  const { pending, run } = useFinanceAction();
  const [dialog, setDialog] = React.useState<"enviar" | "mensagem" | "tirar" | null>(null);
  const byMeta = rows.filter((r) => r.via === "meta");
  const queued = byMeta.filter((r) => r.group === "fila").length;
  const sent = byMeta.filter((r) => r.group === "enviado").length;
  const missing = missingStep(meta);
  const room = dailyRoom(meta.limit, meta.used);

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
        <CardDescription>O INTEROS envia sozinho, das 8h às 20h, com o PDF e os botões de copiar o código e o Pix.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3 pt-0">
        {missing ? (
          <>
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
            <div className="mt-auto flex flex-wrap gap-2 max-sm:*:flex-1">
              {missing.action === "criar" && canEditTemplates ? (
                <Button className="h-11 md:h-9" loading={pending} disabled={!sample} onClick={createMessage}>
                  {meta.template.state === "recusada" ? "Mandar uma versão nova" : "Criar a mensagem na Meta"}
                </Button>
              ) : null}
              {missing.action === "verificar" && canEditTemplates ? (
                <Button variant="outline" className="h-11 md:h-9" loading={pending} onClick={() => checkMessage()}>
                  Verificar agora
                </Button>
              ) : null}
              {missing.setup ? (
                <Button asChild variant="outline" className="h-11 md:h-9">
                  <ScreenLink href="/comunicacao/ativacao">Ver o que falta ligar</ScreenLink>
                </Button>
              ) : null}
              {sample ? (
                <Button variant="ghost" className="h-11 md:h-9" onClick={() => setDialog("mensagem")}>
                  Ver a mensagem
                </Button>
              ) : null}
            </div>
          </>
        ) : (
          <>
            {queued > 0 ? (
              <Notice tone={meta.paused?.error ? "danger" : "info"}>
                <p className="font-medium">
                  {meta.paused ? "Envio parado" : meta.running ? "Enviando" : "Na fila"} · faltam {formatNumber(queued)}
                </p>
                <p className={meta.paused?.error ? "" : "text-muted"}>
                  {meta.paused?.error
                    ? meta.paused.reason
                    : meta.paused
                      ? `Pausado${meta.paused.byName ? ` por ${meta.paused.byName}` : ""}. Nada sai até alguém continuar.`
                      : meta.running
                        ? "Pode fechar esta tela: o envio continua."
                        : `${meta.hold ?? (meta.lastRun?.note || "Continua em até 5 minutos")}. O INTEROS segue sozinho.`}
                </p>
                <Progress value={(100 * sent) / (sent + queued)} size="sm" className="mt-2" aria-label="Boletos enviados pela Meta" />
                <div className="mt-2.5 flex flex-wrap gap-2 max-sm:*:flex-1">
                  <Button variant="outline" size="sm" className="h-11 md:h-8" loading={pending} onClick={() => run(() => setBoletoQueuePausedAction({ paused: !meta.paused }), meta.paused ? "Envio retomado" : "Envio pausado")}>
                    {meta.paused ? <Play /> : <Pause />} {meta.paused?.error ? "Já resolvi, continuar" : meta.paused ? "Continuar" : "Pausar"}
                  </Button>
                  <Button variant="ghost" size="sm" className="h-11 md:h-8" disabled={pending} onClick={() => setDialog("tirar")}>
                    <Undo2 /> Tirar todos da fila
                  </Button>
                </div>
              </Notice>
            ) : meta.paused ? (
              <Notice tone={meta.paused.error ? "danger" : "warning"}>
                <p>{meta.paused.error ? meta.paused.reason : `Envio pausado${meta.paused.byName ? ` por ${meta.paused.byName}` : ""}.`}</p>
                <Button variant="outline" size="sm" className="mt-2 h-11 md:h-8" loading={pending} onClick={() => run(() => setBoletoQueuePausedAction({ paused: false }), "Envio liberado")}>
                  <Play /> Liberar o envio
                </Button>
              </Notice>
            ) : null}
            <p className="text-sm text-muted">
              {meta.limit === null
                ? "Sem limite diário na Meta."
                : `A Meta deixa falar com ${formatNumber(meta.limit)} clientes por dia: hoje ainda cabem ${formatNumber(Math.max(0, room - queued))}. O resto sai nos dias seguintes, sozinho.`}
            </p>
            <div className="mt-auto flex flex-wrap gap-2 max-sm:*:flex-1">
              <Button className="h-11 md:h-9" disabled={chosen.length === 0 || pending} onClick={() => setDialog("enviar")}>
                <Send /> Enviar {boletos(chosen.length)}
              </Button>
              {sample ? (
                <Button variant="ghost" className="h-11 md:h-9" aria-label="Fazer um teste pela Meta" onClick={() => setDialog("mensagem")}>
                  Fazer um teste
                </Button>
              ) : null}
            </div>
          </>
        )}
      </CardContent>

      {dialog === "mensagem" && sample ? (
        <SampleDialog
          title="Mensagem pela Meta"
          text={sample}
          note="O PDF do boleto vai no topo. Embaixo, os botões de copiar o código e o Pix."
          test={missing ? undefined : { label: "Enviar teste", pending, onTest: (phone) => void run(() => sendBoletoTestAction({ phone }), "Teste enviado: veja o seu WhatsApp") }}
          onClose={() => setDialog(null)}
        />
      ) : null}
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
  const [preview, setPreview] = React.useState<{ to: string; text: string } | { error: string } | null>(null);
  React.useEffect(() => {
    let gone = false;
    if (!billingId) return;
    previewBoletoSendAction({ billingId })
      .then((r) => {
        if (!gone) setPreview(r.ok ? { to: [r.data.client, r.data.contact, r.data.phone].filter(Boolean).join(" · "), text: r.data.meta } : { error: r.error });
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
            {preview === null ? <p className="text-sm text-muted">Montando a mensagem…</p> : "text" in preview ? <MessageBubble>{preview.text}</MessageBubble> : <Notice tone="warning">{preview.error}</Notice>}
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
