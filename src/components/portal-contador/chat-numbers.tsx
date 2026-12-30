"use client";

/** Os números do escritório nos ajustes do ConnectInter: como cada um está, o nome que a equipe vê, ligar de novo e desligar. */
import * as React from "react";
import { ExternalLink, MessagesSquare, Plus } from "lucide-react";
import { CHANNEL_LABEL_MAX, CHANNEL_STATUS_LABELS, type ChannelStatus, type SyncState } from "@/domain/partners/office-chat";
import type { ChannelView } from "@/server/accountant-portal/chat-settings";
import { formatDate, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogError, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { toast } from "@/components/ui/toast";
import type { Connect } from "./chat-connect";
import { META_MANAGER } from "./chat-path";
import { copyText } from "./copy-text";
import { useRun, type PortalAction } from "./use-run";

export interface NumberActions {
  rename: PortalAction;
  turnOff: PortalAction<{ pin?: string }>;
}

const TONES = { ativo: "success", caiu: "danger", desligado: "muted" } as const satisfies Record<ChannelStatus, string>;

interface NumbersProps {
  officeId: string;
  channels: readonly ChannelView[];
  limit: number;
  link: Connect;
  actions: NumberActions;
}

type Doing = { kind: "nome" | "desligar"; number: ChannelView };

/** Os números que o escritório já ligou. Os que só foram achados na conta da Meta ficam embaixo, para ligar também. */
export function NumbersCard({ officeId, channels, limit, link, actions }: NumbersProps) {
  const [doing, setDoing] = React.useState<Doing | null>(null);
  const [kept, setKept] = React.useState<{ phone: string; pin: string } | null>(null);
  const off = useRun(actions.turnOff, () => undefined, toast.error);
  const mine = channels.filter((c) => c.connectedAt);
  const found = channels.filter((c) => !c.connectedAt);
  const room = channels.filter((c) => c.status !== "desligado").length < limit;
  const turnOff = (number: ChannelView) =>
    off.run({ officeId, id: number.id }, ({ pin }) => (pin ? null : number.connectedAt ? "Número desligado" : "Número fora da lista"), ({ pin }) => pin && setKept({ phone: number.phone, pin }));
  return (
    <Card>
      {mine.length ? (
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>{limit > 1 || mine.length > 1 ? "Números" : "Número"}</CardTitle>
          {room ? (
            <Button size="sm" variant="outline" className="max-md:h-11" onClick={link.open}>
              <Plus /> Ligar outro número
            </Button>
          ) : null}
        </CardHeader>
      ) : null}
      <CardContent className={cn("flex flex-col gap-4", mine.length && "pt-0")}>
        {mine.length ? (
          <ul className="divide-y divide-border">
            {mine.map((n) => (
              <NumberRow key={n.id} number={n} room={room} busy={off.pending} onAgain={() => link.again(n)} onDo={(kind) => setDoing({ kind, number: n })} />
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={<MessagesSquare />}
            title="Ligue o WhatsApp do escritório"
            description="A equipe toda responde pelo mesmo número, cada conversa com o cliente dela e com quem cuida. O aplicativo do celular continua funcionando."
            action={<Button onClick={link.open}>Ligar um número</Button>}
          />
        )}
        {found.length ? <FoundNumbers numbers={found} room={room} busy={off.pending} onAgain={link.again} onForget={turnOff} /> : null}
        {room ? null : (
          <p className="text-xs text-muted">
            O escritório pode ter {limit === 1 ? "um número ligado" : `${limit} números ligados`} ao mesmo tempo. Para ter mais, fale com a Intercert.
          </p>
        )}
      </CardContent>
      <Dialog open={doing?.kind === "nome"} onOpenChange={(open) => !open && setDoing(null)}>
        <DialogContent size="sm">{doing?.kind === "nome" ? <NameForm officeId={officeId} number={doing.number} save={actions.rename} onClose={() => setDoing(null)} /> : null}</DialogContent>
      </Dialog>
      <ConfirmDialog
        open={doing?.kind === "desligar"}
        onOpenChange={(open) => !open && setDoing(null)}
        title={`Desligar ${doing?.number.phone ?? ""}?`}
        description={`As mensagens param de chegar e de sair pelo ConnectInter. As conversas continuam guardadas aqui. ${doing?.number.onApp ? "No celular, nada muda." : "Este número não está em celular nenhum: até ser ligado de novo, ou instalado num aparelho, ele não recebe mensagem."}`}
        confirmLabel="Desligar"
        destructive
        onConfirm={() => {
          if (doing) turnOff(doing.number);
        }}
      />
      <Dialog open={kept !== null} onOpenChange={(open) => !open && setKept(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Guarde este código</DialogTitle>
            <DialogDescription>O número foi desligado. Para usar {kept?.phone} em outro lugar, o WhatsApp vai pedir este código, e ele não aparece de novo.</DialogDescription>
          </DialogHeader>
          <DialogBody className="py-3">
            <p className="rounded-lg bg-surface-hover px-3 py-3 text-center text-2xl font-semibold tracking-[0.3em] tabular-nums text-foreground">{kept?.pin}</p>
          </DialogBody>
          <DialogFooter className="max-md:[&_button]:h-11">
            <Button variant="outline" onClick={() => kept && copyText(kept.pin, "Código copiado")}>
              Copiar
            </Button>
            <Button onClick={() => setKept(null)}>Já guardei</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

const Notice = ({ tone, children }: { tone: "danger" | "warning"; children: React.ReactNode }) => (
  <div role="status" className={tone === "danger" ? "rounded-lg border border-danger/35 bg-danger-soft px-3 py-2 text-sm text-danger-fg" : "rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg"}>
    {children}
  </div>
);

/** O que a Meta aponta de errado, e o que os clientes andam fazendo com as mensagens. */
function warningsOf({ health }: ChannelView): string[] {
  if (!health) return [];
  const { problems, sends, quality } = health;
  return [
    ...(problems.length || sends === "sim" ? problems : [sends === "nao" ? "A Meta não está deixando este número mandar mensagens." : "A Meta está limitando as mensagens deste número."]),
    ...(quality === "baixa" ? ["Muita gente bloqueou ou denunciou as mensagens deste número. Se continuar, a Meta diminui o alcance dele."] : []),
    ...(quality === "media" ? ["Algumas pessoas bloquearam ou denunciaram as mensagens deste número. Evite mandar o que o cliente não espera."] : []),
  ];
}

const CONTACTS: Record<SyncState, string> = {
  pedida: "a caminho",
  chegando: "chegando",
  pronta: "recebidos",
  recusada: "não vieram; os nomes aparecem conforme as pessoas escrevem",
  falhou: "não vieram; os nomes aparecem conforme as pessoas escrevem",
};
const HISTORY: Record<SyncState, string> = {
  pedida: "a caminho; a Meta pode levar algumas horas",
  chegando: "chegando",
  pronta: "recebidas",
  recusada: "não foram liberadas no celular; para trazer, desligue o número e ligue de novo",
  falhou: "a Meta não mandou; para tentar outra vez, desligue o número e ligue de novo",
};

function NumberRow({ number: n, room, busy, onAgain, onDo }: { number: ChannelView; room: boolean; busy: boolean; onAgain: () => void; onDo: (kind: Doing["kind"]) => void }) {
  const live = n.status !== "desligado";
  const warnings = n.status === "ativo" ? warningsOf(n) : [];
  const facts: [string, React.ReactNode][] = [];
  if (n.status === "ativo") {
    if (n.health?.dailyLimit !== undefined) facts.push(["Alcance", n.health.dailyLimit === null ? "sem limite de pessoas por dia" : `até ${formatNumber(n.health.dailyLimit)} pessoas por dia fora das 24 horas; a Meta aumenta com o uso`]);
    if (n.contacts) facts.push(["Contatos do celular", CONTACTS[n.contacts]]);
    if (n.history)
      facts.push([
        "Conversas antigas",
        n.history.state === "chegando" ? (
          <span className="flex max-w-60 items-center gap-2">
            chegando <Progress value={n.history.progress} showValue size="sm" aria-label="Conversas antigas recebidas" className="flex-1" />
          </span>
        ) : (
          HISTORY[n.history.state]
        ),
      ]);
    if (n.connectedByName) facts.push(["Ligado por", `${n.connectedByName}, em ${formatDate(n.connectedAt)}`]);
  }
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-1 last:pb-1">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
            <span className="[overflow-wrap:anywhere]">{n.label}</span>
            <Badge variant={TONES[n.status]} size="sm">
              {CHANNEL_STATUS_LABELS[n.status]}
            </Badge>
          </p>
          <p className="mt-0.5 text-sm text-muted [overflow-wrap:anywhere]">{[n.ownLabel ? n.phone : "", n.name ? `os clientes veem “${n.name}”` : ""].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="ghost" className="max-md:h-11" onClick={() => onDo("nome")}>
            {n.ownLabel ? "Mudar o nome" : "Dar um nome"}
          </Button>
          {live ? (
            <Button size="sm" variant="ghost" className="max-md:h-11" disabled={busy} onClick={() => onDo("desligar")}>
              Desligar
            </Button>
          ) : null}
        </div>
      </div>
      {n.status === "caiu" ? (
        <Notice tone="danger">
          <p>{n.reason ?? "O número parou de funcionar por aqui."} No celular, o WhatsApp continua funcionando.</p>
          <Button size="sm" className="mt-2 max-md:h-11" onClick={onAgain}>
            Ligar de novo
          </Button>
        </Notice>
      ) : null}
      {n.status === "desligado" ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted">
          <p>Desligado em {formatDate(n.statusAt)}. As conversas continuam guardadas.</p>
          {room ? (
            <Button size="sm" variant="outline" className="max-md:h-11" onClick={onAgain}>
              Ligar de novo
            </Button>
          ) : null}
        </div>
      ) : null}
      {warnings.length ? (
        <Notice tone="warning">
          {warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          <a href={META_MANAGER} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-6 items-center gap-1 font-medium underline underline-offset-2">
            Abrir o Gerenciador do WhatsApp <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </Notice>
      ) : null}
      {facts.length ? (
        <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_minmax(0,1fr)]">
          {facts.map(([label, value]) => (
            <React.Fragment key={label}>
              <dt className="text-muted max-sm:mt-1 max-sm:text-xs">{label}</dt>
              <dd className="text-foreground">{value}</dd>
            </React.Fragment>
          ))}
        </dl>
      ) : null}
    </li>
  );
}

/** Números que a Meta mostrou na autorização e ninguém ligou. */
function FoundNumbers({ numbers, room, busy, onAgain, onForget }: { numbers: readonly ChannelView[]; room: boolean; busy: boolean; onAgain: (n: ChannelView) => void; onForget: (n: ChannelView) => void }) {
  return (
    <div className="rounded-lg border border-border bg-surface-hover px-3 py-2.5">
      <p className="text-xs font-medium text-muted">Também na conta da Meta, ainda sem ligar</p>
      <ul className="mt-1 divide-y divide-border">
        {numbers.map((n) => (
          <li key={n.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5">
            <span className="min-w-0 text-sm text-foreground [overflow-wrap:anywhere]">
              {n.phone}
              {n.name ? <span className="text-muted"> · {n.name}</span> : null}
            </span>
            <span className="flex gap-1">
              {room ? (
                <Button size="sm" variant="outline" className="max-md:h-11" onClick={() => onAgain(n)} aria-label={`Ligar ${n.phone}`}>
                  Ligar
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" className="max-md:h-11" disabled={busy} onClick={() => onForget(n)} aria-label={`Tirar ${n.phone} da lista`}>
                Tirar da lista
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NameForm({ officeId, number, save, onClose }: { officeId: string; number: ChannelView; save: PortalAction; onClose: () => void }) {
  const [label, setLabel] = React.useState(number.ownLabel ?? "");
  const { error, pending, run } = useRun(save, onClose);
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        run({ officeId, id: number.id, label }, "Nome salvo");
      }}
    >
      <DialogHeader>
        <DialogTitle>Nome de {number.phone}</DialogTitle>
        <DialogDescription>Só a equipe vê. Ajuda quem atende por mais de um número.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3 py-3">
        <FormField label="Nome" htmlFor="cn-label" hint="Em branco, aparece o telefone.">
          <Input id="cn-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={CHANNEL_LABEL_MAX} placeholder="Principal" autoFocus />
        </FormField>
      </DialogBody>
      <DialogError message={error} />
      <DialogFooter className="max-md:[&_button]:h-11">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          Salvar
        </Button>
      </DialogFooter>
    </form>
  );
}
