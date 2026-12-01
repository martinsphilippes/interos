"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import type { PortalNoticeView } from "@/server/accountant-portal/notices";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";

export type MarkNoticesRead = (input: { ids?: string[]; all?: boolean }) => Promise<ActionResult<{ marked: number }>>;

/** Abre o aviso: marca como lido (sem esperar falha travar a navegação) e vai para a tela do assunto. */
function useOpenNotice(markRead: MarkNoticesRead) {
  const router = useRouter();
  return React.useCallback(
    (notice: PortalNoticeView) => {
      if (!notice.read) void markRead({ ids: [notice.id] }).catch(() => undefined);
      router.push(notice.href);
    },
    [markRead, router],
  );
}

/** Sino do cabeçalho do portal: não lidos e os avisos mais recentes. */
export function NoticeBell({ unread, items, markRead }: { unread: number; items: PortalNoticeView[]; markRead: MarkNoticesRead }) {
  const open = useOpenNotice(markRead);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="relative inline-flex size-11 items-center justify-center rounded-lg text-foreground hover:bg-surface-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={unread > 0 ? `Avisos: ${unread} não lido(s)` : "Avisos"}
      >
        <Bell className="size-5" aria-hidden />
        {unread > 0 ? (
          <span className="absolute right-1.5 top-1.5 inline-flex min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-semibold leading-4 text-white tabular-nums" aria-hidden>
            {unread > 9 ? "9+" : unread}
          </span>
        ) : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <DropdownMenuLabel>Avisos</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {items.length === 0 ? (
          <p className="px-2 py-3 text-sm text-muted">Nenhum aviso por enquanto.</p>
        ) : (
          items.map((n) => (
            <DropdownMenuItem key={n.id} onSelect={() => open(n)} className="flex flex-col items-start gap-0.5 py-2">
              <span className="flex w-full items-center gap-2">
                {!n.read ? <span className="size-2 shrink-0 rounded-full bg-brand" aria-label="não lido" /> : null}
                <span className={cn("min-w-0 flex-1 truncate text-sm", n.read ? "text-muted" : "font-medium text-foreground")}>{n.title}</span>
              </span>
              <span className="text-xs text-muted">{formatDateTime(n.createdAt)}</span>
            </DropdownMenuItem>
          ))
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/portal-contador/avisos">Ver todos os avisos</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Lista da tela de avisos: abrir (marca como lido) e marcar todos como lidos. */
export function NoticeList({ items, unread, markRead }: { items: PortalNoticeView[]; unread: number; markRead: MarkNoticesRead }) {
  const router = useRouter();
  const open = useOpenNotice(markRead);
  const [pending, startTransition] = React.useTransition();
  const markAll = () =>
    startTransition(async () => {
      const r = await markRead({ all: true });
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.data.marked > 0 ? `${r.data.marked} aviso(s) marcado(s) como lido(s)` : "Nada para marcar");
      router.refresh();
    });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">{unread > 0 ? `${unread} não lido(s)` : "Tudo lido."}</p>
        {unread > 0 ? (
          <Button variant="outline" onClick={markAll} loading={pending}>
            <CheckCheck /> Marcar todos como lidos
          </Button>
        ) : null}
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {items.map((n) => (
          <li key={n.id}>
            <button type="button" onClick={() => open(n)} className="flex w-full flex-col gap-1 p-3 text-left hover:bg-surface-hover sm:flex-row sm:items-start sm:justify-between">
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  {!n.read ? <span className="size-2 shrink-0 rounded-full bg-brand" aria-label="não lido" /> : null}
                  <span className={cn("text-sm", n.read ? "text-muted" : "font-medium text-foreground")}>{n.title}</span>
                </span>
                {n.body ? <span className="mt-0.5 block text-xs text-muted">{n.body}</span> : null}
              </span>
              <span className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-end">
                <Badge size="sm" variant="muted">
                  {n.kindLabel}
                </Badge>
                <span className="text-xs text-muted">{formatDateTime(n.createdAt)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
