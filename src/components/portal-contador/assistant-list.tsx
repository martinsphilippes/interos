"use client";

/** Ao lado da conversa: as outras conversas e quanto resta do mês. */
import Link, { useLinkStatus } from "next/link";
import { LoaderCircle, MessagesSquare, Plus, Users } from "lucide-react";
import { ASSISTANT_FILE_WEIGHT, type AssistantQuota } from "@/domain/partners/office-assistant";
import { brDate } from "@/domain/partners/office-tasks";
import type { AssistantHome } from "@/server/accountant-portal/assistant";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { RelativeTime } from "@/components/ui/relative-time";
import { UrlPagination, UrlSearch } from "@/components/ui/url-nav";

export interface ChatListProps extends Pick<AssistantHome, "chats" | "total" | "page"> {
  pageSize: number;
  q: string;
  openId?: string;
  hrefOf: (chatId?: string) => string;
  /** Escolhida, e ainda chegando. */
  onOpen: (chatId: string) => void;
  /** Mostra "Nova". */
  canStart: boolean;
  /** Só lê o que os outros compartilharam. */
  readOnly: boolean;
}

export function ChatList({ chats, total, page, pageSize, q, openId, hrefOf, onOpen, canStart, readOnly }: ChatListProps) {
  return (
    <nav aria-label="Conversas" className="flex min-h-0 flex-col gap-2">
      <div className="flex min-h-9 items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">Conversas</h2>
        {canStart ? (
          <Link href={hrefOf()} scroll={false} className={buttonVariants({ size: "sm", variant: "outline" })}>
            <Plus /> Nova
          </Link>
        ) : null}
      </div>
      {total || q ? <UrlSearch value={q} label="Buscar conversa" /> : null}
      {chats.length ? (
        <ul className="-mx-1 flex flex-col gap-0.5 px-1 scrollbar-thin lg:overflow-y-auto">
          {chats.map((c) => (
            <li key={c.id}>
              <Link
                href={hrefOf(c.id)}
                scroll={false}
                onNavigate={() => onOpen(c.id)}
                aria-current={c.id === openId ? "page" : undefined}
                className={cn("flex flex-col gap-0.5 rounded-lg px-3 py-2 transition-colors", c.id === openId ? "bg-brand-soft" : "hover:bg-surface-hover")}
              >
                <span className="line-clamp-2 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{c.title}</span>
                <span className="flex items-center gap-1.5 text-xs text-muted">
                  {c.shared ? <Users className="size-3.5 shrink-0" role="img" aria-label="Compartilhada com o escritório" /> : null}
                  <span className="truncate">{[c.mine ? null : c.ownerName, c.clientName].filter(Boolean).join(" · ")}</span>
                  <When at={c.lastAt} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="flex gap-2 py-2 text-sm text-muted">
          <MessagesSquare className="mt-0.5 size-4 shrink-0" aria-hidden />
          {q ? "Nenhuma conversa com essa busca." : readOnly ? "Quem pergunta é o responsável e os operadores. O que eles compartilharem aparece aqui." : "As conversas ficam guardadas aqui."}
        </p>
      )}
      <UrlPagination page={page} pageSize={pageSize} total={total} scroll={false} />
    </nav>
  );
}

/** Dentro do link: enquanto a conversa não chega, a data vira o sinal de que ela está abrindo. */
function When({ at }: { at: string }) {
  const { pending } = useLinkStatus();
  return pending ? <LoaderCircle className="ml-auto size-4 shrink-0 animate-spin" aria-hidden /> : <RelativeTime value={at} className="ml-auto shrink-0" />;
}

const TONES = { ok: "brand", perto: "warning", esgotado: "danger" } as const;

export function QuotaCard({ quota, people }: { quota: AssistantQuota } & Pick<AssistantHome, "people">) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
      <p className="flex items-baseline justify-between gap-2 text-sm text-muted">
        Perguntas do mês
        <b className="font-semibold tabular-nums text-foreground">
          {formatNumber(quota.used)} de {formatNumber(quota.limit)}
        </b>
      </p>
      <Progress size="sm" value={(quota.used / quota.limit) * 100} tone={TONES[quota.state]} aria-label="Perguntas usadas no mês" />
      <p className="text-xs text-muted">
        Do escritório inteiro. Voltam em {brDate(quota.renewsOn)}. Com arquivo, a primeira conta por {ASSISTANT_FILE_WEIGHT}.
      </p>
      {people?.length ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="link" size="sm" className="self-start px-0">
              Quem usou
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start">
            <ul className="flex flex-col gap-2 text-sm">
              {people.map((p) => (
                <li key={p.id} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate text-foreground">{p.name}</span>
                  <span className="tabular-nums text-muted">{formatNumber(p.used)}</span>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}
