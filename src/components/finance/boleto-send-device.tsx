"use client";

import * as React from "react";
import { ExternalLink, MessageCircle, Pencil, Square } from "lucide-react";
import type { BoletoMessages, BoletoSendRow } from "@/server/finance/boleto-send";
import { setBoletoVariationAction } from "@/server/finance/boleto-send-actions";
import { deviceSendLinks } from "@/domain/boleto-send";
import { boletoVariationCount } from "@/domain/boleto-variation";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { isIosSafari } from "@/lib/ios";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import { callAction } from "@/components/portal-contador/use-run";
import { DeviceMessageDialog } from "./boleto-message-dialog";
import { MessageBubble, Notice, openConversation, SampleDialog, useMessageExample, type DeviceTarget } from "./boleto-send-parts";
import type { DeviceOutcome, DeviceRun, DeviceRunState } from "./device-run";
import { useFinanceAction } from "./use-finance-action";

const TARGETS: { value: DeviceTarget; label: string }[] = [
  { value: "app", label: "Aplicativo do WhatsApp" },
  { value: "web", label: "WhatsApp Web" },
];

const neverChanges = () => () => {};

/** Via 2: abre cada conversa no WhatsApp do aparelho com a mensagem escrita; quem envia é a pessoa. */
export function DeviceSendCard({
  run,
  state,
  chosen,
  message,
  canEditMessage,
  target,
  onTarget,
}: {
  run: DeviceRun;
  state: DeviceRunState;
  /** Os que a pessoa deixou marcados para enviar. */
  chosen: BoletoSendRow[];
  /** O texto em uso e os dados inventados da prévia. */
  message?: BoletoMessages["device"];
  canEditMessage: boolean;
  target: DeviceTarget;
  onTarget: (target: DeviceTarget) => void;
}) {
  const [dialog, setDialog] = React.useState<"mensagem" | "teste" | null>(null);
  const ios = React.useSyncExternalStore(neverChanges, isIosSafari, () => false);
  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle>Pelo WhatsApp deste aparelho</CardTitle>
        <CardDescription>O INTEROS abre a conversa de cada cliente com a mensagem escrita. Você só aperta enviar. Vale no computador, no iPad e no celular.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3 pt-0">
        {state.active ? (
          <RunningPanel run={run} state={state} target={target} />
        ) : (
          <>
            {state.error ? <Notice tone="danger">{state.error}</Notice> : null}
            {state.total > 0 ? <RunSummary state={state} onClose={run.close} /> : null}
            <SegmentedControl aria-label="Onde o WhatsApp está aberto" options={TARGETS} value={target} onChange={onTarget} className="self-start" />
            <p className="text-sm text-muted">
              {target === "web"
                ? "Cada conversa abre numa aba nova e demora um pouco mais. Se tiver o aplicativo instalado, ele é mais rápido."
                : ios
                  ? "Cada conversa abre direto no aplicativo. No iPad, deixe o Safari e o WhatsApp lado a lado na tela: são dois toques por cliente."
                  : "Na primeira conversa, o navegador pergunta se pode abrir o WhatsApp: marque «Sempre permitir»."}{" "}
              Envie em partes ao longo do dia: muita mensagem em pouco tempo pode fazer o WhatsApp bloquear o seu número.
            </p>
            {message ? <VariationSwitch message={message} canEdit={canEditMessage} /> : null}
            <div className="mt-auto flex flex-wrap gap-2 max-sm:*:flex-1">
              <Button className="h-11 md:h-9" disabled={chosen.length === 0 || !message} onClick={() => run.start(chosen.map((r) => r.id))}>
                <MessageCircle /> Começar: {formatNumber(chosen.length)} conversa{chosen.length === 1 ? "" : "s"}
              </Button>
              {message && canEditMessage ? (
                <Button variant="outline" className="h-11 md:h-9" onClick={() => setDialog("mensagem")}>
                  <Pencil /> Editar a mensagem
                </Button>
              ) : null}
              {message ? (
                <Button variant="ghost" className="h-11 md:h-9" aria-label="Fazer um teste pelo WhatsApp deste aparelho" onClick={() => setDialog("teste")}>
                  Fazer um teste
                </Button>
              ) : null}
            </div>
          </>
        )}
      </CardContent>
      {message && dialog === "mensagem" ? <DeviceMessageDialog message={message} onClose={() => setDialog(null)} /> : null}
      {message && dialog === "teste" ? <DeviceTestDialog message={message} target={target} onClose={() => setDialog(null)} /> : null}
    </Card>
  );
}

/** «Variar as palavras»: um toque liga ou desliga. Quem não edita a mensagem só vê quando está ligada. */
function VariationSwitch({ message, canEdit }: { message: BoletoMessages["device"]; canEdit: boolean }) {
  const { run } = useFinanceAction();
  const [on, setOn] = React.useOptimistic(message.vary);
  const count = boletoVariationCount(message.text);
  const change = (vary: boolean) =>
    run(
      () => {
        setOn(vary);
        return callAction(() => setBoletoVariationAction({ vary }));
      },
      vary ? "Variação ligada. Vale da próxima conversa em diante." : "Variação desligada: todos recebem o mesmo texto.",
    );
  const what = on ? (count === 1 ? "1 trecho do texto muda" : `${count} trechos do texto mudam`) : "Troca alguns trechos do texto";
  const description =
    on && count === 0
      ? "Nenhum trecho deste texto muda: ele não tem frase que o INTEROS saiba trocar."
      : `${what} de um cliente para outro, com o mesmo sentido. Nome, valor, datas e links ficam iguais.`;
  if (!canEdit) return on ? <p className="text-sm text-muted">{description}</p> : null;
  return <Switch label="Variar as palavras" description={description} checked={on} onCheckedChange={change} className="rounded-lg border border-border px-3 py-2.5" />;
}

function DeviceTestDialog({ message, target, onClose }: { message: BoletoMessages["device"]; target: DeviceTarget; onClose: () => void }) {
  const { example, another } = useMessageExample(message);
  return (
    <SampleDialog
      title="Mensagem pelo aplicativo"
      onAnother={another}
      note={/\{link/.test(message.text) ? "Os links de verdade só entram no envio ao cliente." : undefined}
      test={{ label: "Abrir no WhatsApp", onTest: (phone) => openConversation(deviceSendLinks(phone, example), target) }}
      onClose={onClose}
    >
      <MessageBubble>{example}</MessageBubble>
    </SampleDialog>
  );
}

const count = (n: number, one: string, many: string) => (n > 0 ? `${formatNumber(n)} ${n === 1 ? one : many}` : null);

const results = (s: DeviceRunState) =>
  [count(s.sent, "enviada", "enviadas"), count(s.later, "não enviada", "não enviadas"), count(s.wrong, "com número errado", "com número errado"), count(s.refused.length, "ficou de fora", "ficaram de fora")].filter(Boolean).join(" · ");

function RunSummary({ state, onClose }: { state: DeviceRunState; onClose: () => void }) {
  return (
    <Notice className="flex flex-wrap items-center justify-between gap-2">
      <span>
        <span className="font-medium">Rodada encerrada.</span> {results(state) || "Nenhuma conversa foi enviada"}
        {state.refused[0] ? <span className="block text-xs text-muted">De fora: {state.refused[0].text}</span> : null}
      </span>
      <Button variant="outline" size="sm" className="h-11 md:h-8" onClick={onClose}>
        Fechar
      </Button>
    </Notice>
  );
}

/**
 * A conversa aberta e o botão que confirma e já abre a próxima. O foco fica nele: com teclado, a sequência é Enter
 * (envia no WhatsApp), Alt+Tab e Enter (confirma e abre a próxima). Por isso ele nunca fica desabilitado: um botão
 * desabilitado perde o foco.
 */
function RunningPanel({ run, state, target }: { run: DeviceRun; state: DeviceRunState; target: DeviceTarget }) {
  const main = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => main.current?.focus(), []);
  const { current, next } = state;
  const shown = current ?? next;
  const done = state.sent + state.later + state.wrong + state.refused.length;
  const answer = (outcome: DeviceOutcome) => {
    run.settle(outcome);
    main.current?.focus();
  };
  const label = current ? (next ? "Enviei, abrir a próxima" : state.left > 0 ? "Enviei" : "Enviei, terminar") : next ? "Abrir a conversa" : "Preparando a próxima…";
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <p className="text-sm">
          <span className="font-medium tabular-nums">
            {formatNumber(Math.min(done + 1, state.total))} de {formatNumber(state.total)}
          </span>
          {results(state) ? <span className="text-muted"> · {results(state)}</span> : null}
        </p>
        <Progress value={(100 * done) / Math.max(1, state.total)} size="sm" aria-label="Conversas desta rodada" />
      </div>
      {state.error ? <Notice tone="warning">{state.error}</Notice> : null}
      <div className="min-h-[5.5rem] rounded-lg border border-border bg-surface-muted px-3.5 py-3" aria-live="polite">
        <p className="text-xs text-muted">{current ? "Aberta no WhatsApp: confira o nome e aperte enviar" : next ? "Próxima" : "Um instante"}</p>
        {shown ? (
          <>
            <p className="mt-0.5 truncate font-semibold">{shown.client}</p>
            <p className="text-sm text-muted">{[shown.contact, shown.phone, formatCurrency(shown.amount), `vence ${formatDate(shown.dueDate)}`].filter(Boolean).join(" · ")}</p>
          </>
        ) : null}
      </div>
      <Button ref={main} size="lg" className="w-full" onClick={run.advance} aria-disabled={!shown}>
        {current ? null : <MessageCircle />} {label}
      </Button>
      <div className="flex flex-wrap items-center gap-2 max-sm:*:flex-1">
        {current ? (
          <>
            <Button variant="outline" size="sm" className="h-11 md:h-8" onClick={() => answer("later")}>
              Não enviei
            </Button>
            <Button variant="outline" size="sm" className="h-11 md:h-8" onClick={() => answer("wrong")}>
              Número errado
            </Button>
            <Button variant="ghost" size="sm" className="h-11 md:h-8" onClick={run.reopen}>
              <ExternalLink /> {target === "web" ? "Abrir de novo a aba" : "Abrir de novo"}
            </Button>
          </>
        ) : null}
        <Button variant="ghost" size="sm" className="ml-auto h-11 md:h-8" onClick={run.stop}>
          <Square /> Parar
        </Button>
      </div>
    </>
  );
}
