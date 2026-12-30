"use client";

/** Lista de conversas do ConnectInter: quem é, de que cliente, o que foi dito por último, quem cuida e há quanto tempo espera. */
import { CircleAlert, Clock3, Lock, MessagesSquare, Reply, UserRound } from "lucide-react";
import { CHAT_VIEWS, CHAT_VIEW_LABELS, waitText, type ChatView } from "@/domain/partners/office-chat";
import { OFFICE_DEPARTMENTS, OFFICE_DEPARTMENT_LABELS } from "@/domain/partners/office-clients";
import type { ChatRow } from "@/server/accountant-portal/chat";
import { dateKey, formatDay, formatNumber, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ScrollRow } from "@/components/ui/scroll-row";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { ScreenLink, goTo, useChatScreen } from "./chat-context";
import { useChatOutbox } from "./chat-outbox";
import { chatHref, readFilters, type ChatFilters } from "./chat-path";
import type { Chats } from "./use-chats";

const HOUR = 3_600_000;

/** Quanto tempo o cliente espera: chama atenção com uma hora, e mais ainda com um dia. */
export function Waiting({ since, className }: { since: string; className?: string }) {
  const { now } = useChatScreen();
  const passed = now.getTime() - Date.parse(since);
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 tabular-nums", passed >= 24 * HOUR ? "font-medium text-danger-fg" : passed >= HOUR ? "text-warning-fg" : "text-muted", className)}>
      <Clock3 className="size-3" aria-hidden />
      <span className="sr-only">Espera há </span>
      {waitText(since, now)}
    </span>
  );
}

/** Quem só tem o telefone ainda não tem iniciais. */
export function ContactAvatar({ name, className }: { name: string; className?: string }) {
  if (/\p{L}/u.test(name)) return <Avatar name={name} size="md" className={className} />;
  return (
    <span aria-hidden className={cn("flex size-9 shrink-0 items-center justify-center rounded-full border border-border-strong bg-surface-muted text-muted", className)}>
      <UserRound className="size-4" />
    </span>
  );
}

function Row({ row, active, failed, href }: { row: ChatRow; active: boolean; /** Algo que saiu daqui não chegou ao servidor. */ failed: boolean; href: string }) {
  const { now, nameOf } = useChatScreen();
  // Quem entrou na equipe depois de a tela abrir ainda não tem nome aqui.
  const keeper = row.assigneeId ? (nameOf(row.assigneeId) ?? "Outra pessoa") : row.open ? "Sem dono" : undefined;
  const details = [row.clients.join(", ") || row.phone, keeper, row.department && OFFICE_DEPARTMENT_LABELS[row.department]].filter(Boolean).join(" · ");
  return (
    <li>
      <ScreenLink href={href} aria-current={active || undefined} className={cn("flex gap-3 border-l-2 px-3 py-3 transition-colors", active ? "border-brand bg-surface-hover" : "border-transparent hover:bg-surface-hover/60")}>
        <ContactAvatar name={row.name} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={cn("flex min-w-0 items-center gap-1.5 text-sm text-foreground", row.unread ? "font-semibold" : "font-medium")}>
              <span className="truncate">{row.name}</span>
              {row.reserved ? <Lock className="size-3 shrink-0 text-muted" aria-label="Reservada" /> : null}
            </span>
            {row.lastAt ? (
              <time dateTime={row.lastAt} className="shrink-0 text-xs tabular-nums text-muted">
                {dateKey(row.lastAt) === dateKey(now) ? formatTime(row.lastAt) : formatDay(row.lastAt)}
              </time>
            ) : null}
          </span>
          <span className="mt-0.5 flex items-center gap-2">
            {failed ? (
              <span className="flex min-w-0 flex-1 items-center gap-1 text-[13px] text-danger-fg">
                <CircleAlert className="size-3.5 shrink-0" aria-hidden /> <span className="truncate">Uma mensagem não foi</span>
              </span>
            ) : (
              <span className={cn("flex min-w-0 flex-1 items-center gap-1 text-[13px]", row.unread ? "text-foreground" : "text-muted")}>
                {row.lastFrom === "escritorio" ? <Reply className="size-3.5 shrink-0 text-muted" aria-label="Escritório:" /> : null}
                <span className="truncate">{row.lastText}</span>
              </span>
            )}
            {row.unread ? (
              <span className="shrink-0 rounded-full bg-brand px-1.5 text-xs font-semibold tabular-nums text-white" aria-label={`${row.unread} não lidas`}>
                {row.unread > 99 ? "99+" : row.unread}
              </span>
            ) : null}
          </span>
          <span className="mt-1 flex items-center gap-2 text-xs text-muted">
            <span className="min-w-0 flex-1 truncate">{details}</span>
            {row.waitingSince ? <Waiting since={row.waitingSince} /> : null}
          </span>
        </span>
      </ScreenLink>
    </li>
  );
}

const EMPTY: Record<ChatView, { title: string; description: string }> = {
  responder: { title: "Tudo respondido", description: "Quando alguém escrever para o escritório, a conversa aparece aqui." },
  minhas: { title: "Nenhuma conversa com você", description: "Quem responde primeiro a um cliente passa a cuidar da conversa." },
  livres: { title: "Nenhuma conversa sem dono", description: "Todas as conversas abertas já têm quem cuide." },
  todas: { title: "Nenhuma conversa ainda", description: "As conversas com os clientes aparecem aqui assim que chegarem." },
};

/**
 * A busca espera a pessoa parar de digitar, e nesse meio tempo ela pode ter aberto uma conversa: vale o endereço de agora. E
 * o Voltar do navegador não passa por cada palavra procurada.
 */
function search(q: string) {
  const params = new URLSearchParams(window.location.search);
  window.history.replaceState(null, "", chatHref(params.get("conversa") ?? undefined, { ...readFilters((name) => params.get(name)), q: q.trim() }));
}

export function ChatListPane({ chats, filters, chatId, className }: { chats: Pick<Chats, "list" | "late" | "more">; filters: ChatFilters; chatId?: string; className?: string }) {
  const { channels } = useChatScreen();
  const { items } = useChatOutbox();
  const { list, late, more } = chats;
  const hrefOf = (patch: Partial<ChatFilters>) => chatHref(chatId, { ...filters, ...patch });
  const set = (patch: Partial<ChatFilters>) => goTo(hrefOf(patch));
  const filtered = filters.department || filters.channelId;
  // A busca olha todas as conversas.
  const view = filters.q ? "todas" : filters.view;
  return (
    <section aria-label="Lista de conversas" className={cn("min-h-0 min-w-0 flex-col rounded-xl border border-border bg-surface", className)}>
      <div className="flex flex-col gap-2.5 border-b border-border p-3">
        <SearchInput value={filters.q} onChange={search} debounceMs={350} placeholder="Nome, telefone ou cliente" aria-label="Buscar conversa" maxLength={100} className="max-md:[&_input]:h-11" />
        <nav aria-label="Conversas">
          <ScrollRow className="w-full items-center gap-0.5 rounded-lg border border-border bg-surface-muted p-0.5" revealActive>
            {CHAT_VIEWS.map((v) => {
              const count = list.counts[v];
              return (
                <ScreenLink
                  key={v}
                  href={hrefOf({ view: v, q: "" })}
                  aria-current={v === view ? "true" : undefined}
                  className={cn("flex shrink-0 grow items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-2 text-xs font-medium transition-colors max-md:min-h-11", v === view ? "bg-brand text-white" : "text-muted hover:bg-surface-hover hover:text-foreground")}
                >
                  {CHAT_VIEW_LABELS[v]}
                  {count && v !== "todas" ? <span className={cn("font-semibold tabular-nums", v !== view && (v === "responder" ? "text-danger-fg" : "text-foreground"))}>{formatNumber(count)}</span> : null}
                </ScreenLink>
              );
            })}
          </ScrollRow>
        </nav>
        <div className="flex gap-2">
          <Select
            aria-label="Departamento"
            value={filters.department}
            onChange={(e) => set({ department: e.target.value as ChatFilters["department"] })}
            options={[{ value: "", label: "Todos os departamentos" }, ...OFFICE_DEPARTMENTS.map((d) => ({ value: d, label: OFFICE_DEPARTMENT_LABELS[d] }))]}
            className="min-w-0 flex-1 max-md:[&_select]:h-11"
          />
          {channels.length > 1 ? <Select aria-label="Número" value={filters.channelId} onChange={(e) => set({ channelId: e.target.value })} options={[{ value: "", label: "Todos os números" }, ...channels.map((c) => ({ value: c.id, label: c.label }))]} className="min-w-0 flex-1 max-md:[&_select]:h-11" /> : null}
        </div>
      </div>
      {list.rows.length ? (
        <div className={cn("min-h-0 flex-1 overflow-y-auto scrollbar-thin transition-opacity", late && "opacity-60")} aria-busy={late}>
          <ul className="divide-y divide-border">
            {list.rows.map((row) => (
              <Row key={row.id} row={row} active={row.id === chatId} failed={items.some((o) => o.chatId === row.id && o.state === "falhou")} href={chatHref(row.id, filters)} />
            ))}
          </ul>
          {list.total > list.rows.length && more ? (
            <div className="p-3">
              <Button variant="outline" className="w-full max-md:h-11" onClick={more}>
                Mostrar mais
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <EmptyState
          size="sm"
          icon={<MessagesSquare />}
          title={filters.q ? "Nada encontrado" : EMPTY[view].title}
          description={filters.q ? `Nenhuma conversa com “${filters.q}”. Procure por outro nome, pelo telefone ou pelo cliente.` : filtered ? "Com esse filtro. Escolha outro departamento ou número para ver o resto." : EMPTY[view].description}
        />
      )}
    </section>
  );
}
