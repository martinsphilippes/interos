"use client";

import * as React from "react";
import type { TicketDetail } from "@/server/support/queries";
import { ConversationThread } from "./conversation-thread";
import { TicketComposer, type ChannelStatus } from "./ticket-composer";
import { ALL_SUPPORT_CAPABILITIES, canCompose, type SupportCapabilities } from "./access-model";

/**
 * Conversa do chamado + composer (página completa do chamado). Usa os mesmos componentes do workspace da
 * Central: ConversationThread e TicketComposer (registro manual quando o canal não está conectado).
 *
 * A caixa de resposta fica presa ao rodapé da tela: no celular ela fica compacta até receber foco (não cobre a
 * conversa), e em todos os tamanhos tem sombra para cima e um degradê que esmaece a mensagem que passa por trás,
 * deixando claro que a conversa continua embaixo dela.
 */
export function TicketConversation({ detail, capabilities = ALL_SUPPORT_CAPABILITIES, channels }: { detail: TicketDetail; capabilities?: SupportCapabilities; channels: ChannelStatus }) {
  const endRef = React.useRef<HTMLDivElement>(null);
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-border bg-surface p-4 shadow-card md:p-5">
        <ConversationThread detail={detail} />
        <div ref={endRef} />
      </div>
      {canCompose(capabilities) ? (
        <div
          className={
            "sticky bottom-[calc(var(--spacing-mobile-nav)+env(safe-area-inset-bottom)+8px)] z-10 rounded-xl border border-border bg-surface p-2 " +
            "shadow-[0_-14px_28px_-14px_rgb(0_0_0/0.85)] md:bottom-3 md:p-3 " +
            "before:pointer-events-none before:absolute before:inset-x-0 before:bottom-[calc(100%+1px)] before:h-6 before:bg-gradient-to-t before:from-canvas/90 before:to-transparent"
          }
        >
          <TicketComposer detail={detail} channels={channels} can={capabilities} collapsible onSent={() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })} />
        </div>
      ) : null}
    </div>
  );
}
