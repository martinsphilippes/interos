"use client";

/** Ajustes do ConnectInter (seção 8.9): os números, como se atende, as respostas prontas e o uso do mês. Só o responsável abre. */
import type { SettingsHome } from "@/server/accountant-portal/chat-settings";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConnectDialog, useConnect, type MetaReturn } from "./chat-connect";
import { NumbersCard, type NumberActions } from "./chat-numbers";
import { QuickRepliesCard, type QuickReplyActions } from "./chat-quick-replies";
import { SettingsForm } from "./chat-settings-form";
import { UseCard } from "./chat-use";
import { useRefreshWhile } from "./use-refresh-while";
import { useRun, type PortalAction } from "./use-run";

export interface ChatSettingsActions extends NumberActions, QuickReplyActions {
  /** Devolve o endereço da página da Meta. */
  start: PortalAction<{ url: string }>;
  standards: PortalAction<{ created: number; problem?: string }>;
  save: PortalAction;
  restrict: PortalAction;
}

const coming = (state: string | undefined) => state === "pedida" || state === "chegando";

export function ChatSettings({ officeId, home, back, actions }: { officeId: string; home: SettingsHome; back?: MetaReturn; actions: ChatSettingsActions }) {
  const link = useConnect(officeId, actions.start, back);
  const { channels, limit, settings } = home;
  const linked = channels.some((c) => c.connectedAt);
  useRefreshWhile(channels.some((c) => c.status === "ativo" && (coming(c.contacts) || coming(c.history?.state))));
  const numbers = <NumbersCard officeId={officeId} channels={channels} limit={limit} link={link} actions={actions} />;
  return (
    <>
      {linked ? (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex min-w-0 flex-col gap-5">
            {numbers}
            {/* A chave refaz o formulário com o que ficou gravado: o que se mexe na tela só vale depois de salvar. */}
            <SettingsForm key={JSON.stringify(settings)} officeId={officeId} settings={settings} save={actions.save} />
            <QuickRepliesCard officeId={officeId} replies={home.quickReplies} actions={actions} />
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            <UseCard channels={channels} use={home.use} />
            {home.personal.length ? <PersonalCard officeId={officeId} chats={home.personal} restrict={actions.restrict} /> : null}
          </div>
        </div>
      ) : (
        numbers
      )}
      <ConnectDialog link={link} standards={actions.standards} />
    </>
  );
}

/** Conversas pessoais de quem usa o celular do escritório. Aqui se desfaz a marca posta por engano. */
function PersonalCard({ officeId, chats, restrict }: { officeId: string; chats: SettingsHome["personal"]; restrict: PortalAction }) {
  const { error, pending, run } = useRun(restrict, () => undefined);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Contatos particulares</CardTitle>
        <CardDescription>Nada do que eles escrevem é guardado aqui. Ao tirar a marca, só o que chegar daí em diante aparece.</CardDescription>
      </CardHeader>
      <CardContent className="pt-0">
        <ul className="divide-y divide-border">
          {chats.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 text-sm text-foreground [overflow-wrap:anywhere]">
                {c.name}
                {c.phone && c.phone !== c.name ? <span className="block text-xs text-muted">{c.phone}</span> : null}
              </span>
              <Button size="sm" variant="ghost" className="shrink-0 max-md:h-11" disabled={pending} onClick={() => run({ officeId, id: c.id, change: { kind: "particular", on: false } }, "Marca retirada")} aria-label={`Tirar a marca de ${c.name}`}>
                Tirar a marca
              </Button>
            </li>
          ))}
        </ul>
        {error ? (
          <p role="alert" className="mt-2 text-sm text-danger-fg">
            {error}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
