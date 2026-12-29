"use client";

/** Alto da conversa: quem é, de que cliente, quem cuida, e o que dá para fazer com ela. */
import * as React from "react";
import Link from "next/link";
import { Building2, Check, ChevronLeft, ClipboardList, Copy, Forward, History, Lock, LockOpen, MoreHorizontal, SendToBack, ShieldOff, Trash2, UserCheck, UserPen } from "lucide-react";
import { OFFICE_DEPARTMENT_LABELS } from "@/domain/partners/office-clients";
import type { ChatDetail } from "@/server/accountant-portal/chat";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { ScreenLink, useChatScreen } from "./chat-context";
import { ContactAvatar } from "./chat-list";
import type { Organizing } from "./chat-organize";
import { copyText } from "./copy-text";
import { useRun } from "./use-run";

const clientHref = (name: string) => `/portal-contador/meus-clientes?${new URLSearchParams({ q: name, situacao: "todos" })}`;

export function ChatHeader({ chat, back, organize }: { chat: ChatDetail; /** Endereço da lista, no celular. */ back: string; organize: (what: Organizing) => void }) {
  const { officeId, home, actions, nameOf, reload } = useChatScreen();
  const { pending, run } = useRun(actions.change, () => undefined, toast.error, reload);
  const restrict = useRun(actions.restrict, () => undefined, toast.error, reload);
  const change = (to: Record<string, unknown>, done: string | null, then?: () => void) => run({ officeId, id: chat.id, change: to }, done, then);
  const reopen = () => change({ kind: "reabrir" }, "Conversa reaberta");
  const end = () => change({ kind: "encerrar" }, null, () => toast.success("Conversa encerrada", { action: { label: "Reabrir", onClick: reopen } }));
  const take = () => change({ kind: "assumir" }, "A conversa está com você");
  const mine = chat.assigneeId === home.me;
  // Aberta agora, sem nenhuma mensagem ainda: não há o que encerrar.
  const idle = !chat.open && !chat.started;
  const keeper = idle ? undefined : !chat.open ? "Encerrada" : mine ? "Com você" : chat.assigneeId ? `Com ${nameOf(chat.assigneeId) ?? "outra pessoa"}` : "Sem dono";
  const facts = [keeper, chat.department && OFFICE_DEPARTMENT_LABELS[chat.department], chat.phone !== chat.name && chat.phone].filter(Boolean).join(" · ");
  return (
    <header className="flex items-center gap-1.5 border-b border-border px-1.5 py-2 md:gap-3 md:px-4 md:py-3">
      <ScreenLink href={back} aria-label="Voltar para a lista" className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-brand-fg hover:bg-surface-hover lg:hidden">
        <ChevronLeft className="size-5" aria-hidden />
      </ScreenLink>
      <ContactAvatar name={chat.name} className="max-md:hidden" />
      <div className="min-w-0 flex-1">
        <h2 className="flex min-w-0 items-center gap-1.5 text-[15px] font-semibold text-foreground">
          <span className="truncate">{chat.name}</span>
          {chat.reserved ? (
            <Badge size="sm" variant="secondary" className="shrink-0" title="Só o responsável vê esta conversa">
              <Lock aria-hidden /> Reservada
            </Badge>
          ) : null}
          {chat.noBatch ? (
            <Badge size="sm" variant="outline" className="shrink-0 max-md:hidden">
              Fora dos envios em lote
            </Badge>
          ) : null}
        </h2>
        <p className="truncate text-xs text-muted">
          {chat.linked.map((c, i) => (
            <React.Fragment key={c.id}>
              {i ? ", " : ""}
              <Link href={clientHref(c.name)} className="text-foreground/90 hover:underline">
                {c.name}
              </Link>
            </React.Fragment>
          ))}
          {chat.linked.length && facts ? " · " : ""}
          {facts}
        </p>
      </div>
      {actions.change && !idle ? (
        <Button type="button" size="sm" variant={chat.open && !chat.assigneeId ? "primary" : "outline"} className="shrink-0 max-md:h-11" loading={pending} onClick={!chat.open ? reopen : mine ? end : take}>
          {!chat.open ? "Reabrir" : mine ? "Encerrar" : "Assumir"}
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="icon" variant="ghost" className="size-11 shrink-0 md:size-9" aria-label="Opções da conversa">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto">
          {actions.change ? (
            <>
              {chat.open && !mine ? (
                <DropdownMenuItem onSelect={end}>
                  <Check /> Encerrar
                </DropdownMenuItem>
              ) : null}
              {!chat.open && chat.started ? (
                <DropdownMenuItem onSelect={take}>
                  <UserCheck /> Assumir
                </DropdownMenuItem>
              ) : null}
              {chat.reserved ? null : (
                <DropdownMenuItem onSelect={() => organize({ kind: "passar" })}>
                  <Forward /> Passar para…
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => organize({ kind: "clientes" })}>
                <Building2 /> {chat.linked.length ? "Mudar os clientes" : "Ligar a um cliente"}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => organize({ kind: "nome" })}>
                <UserPen /> Dar um nome
              </DropdownMenuItem>
              {actions.task ? (
                <DropdownMenuItem onSelect={() => organize({ kind: "tarefa" })}>
                  <ClipboardList /> Criar tarefa
                </DropdownMenuItem>
              ) : null}
            </>
          ) : null}
          {chat.phone ? (
            <DropdownMenuItem onSelect={() => void copyText(chat.phone!, "Telefone copiado")}>
              <Copy /> Copiar o telefone
            </DropdownMenuItem>
          ) : null}
          {actions.change ? (
            <DropdownMenuItem onSelect={() => change({ kind: "lote", receives: Boolean(chat.noBatch) }, chat.noBatch ? "Este contato volta a receber os envios em lote" : "Este contato não recebe mais os envios em lote")}>
              <SendToBack /> {chat.noBatch ? "Voltar a mandar em lote" : "Não mandar em lote"}
            </DropdownMenuItem>
          ) : null}
          {actions.restrict ? (
            <>
              <DropdownMenuSeparator />
              {chat.oldHidden ? (
                <DropdownMenuItem onSelect={() => restrict.run({ officeId, id: chat.id, change: { kind: "liberar-antigas" } }, "A equipe já vê as mensagens antigas")}>
                  <History /> Mostrar as antigas à equipe
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={() => restrict.run({ officeId, id: chat.id, change: { kind: "reservar", on: !chat.reserved } }, chat.reserved ? "A equipe volta a ver a conversa" : "Só o responsável vê a conversa")}>
                {chat.reserved ? <LockOpen /> : <Lock />} {chat.reserved ? "Abrir para a equipe" : "Reservar ao responsável"}
              </DropdownMenuItem>
              <DropdownMenuItem destructive onSelect={() => organize({ kind: "particular" })}>
                <ShieldOff /> Marcar como particular
              </DropdownMenuItem>
            </>
          ) : null}
          {actions.remove ? (
            <DropdownMenuItem destructive onSelect={() => organize({ kind: "excluir" })}>
              <Trash2 /> Excluir a conversa
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
