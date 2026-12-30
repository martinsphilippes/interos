import Link from "next/link";
import { Clock, ExternalLink, Headset, Mail, MessageCircle, MessagesSquare, Repeat, Smile, Ticket } from "lucide-react";
import type { Client360 } from "@/server/clients/queries";
import type { ClientConversations } from "@/server/conversations/client-view";
import { formatDurationShort } from "@/domain/conversation-history";
import { formatDate, formatDateTime, formatNumber, formatPercent, formatPhone, formatRelative, plural } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { SectionTitle } from "@/components/ui/section-title";
import { SlaBadge } from "@/components/ui/sla-badge";
import { StatCard } from "@/components/ui/stat-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatScore } from "@/components/cs/cs-bits";
import { cn } from "@/lib/utils";
import { UserCell } from "./client-badges";
import { TICKET_PRIORITY_LABELS, TICKET_PRIORITY_VARIANT, TICKET_STATUS_LABELS, TICKET_STATUS_VARIANT } from "./labels";

const CHANNEL_LABELS: Record<string, string> = { whatsapp: "WhatsApp", telefone: "Telefone", email: "E-mail", portal: "Portal", interno: "Interno" };
/** Prioridade em texto (embaixo do status enquanto a coluna está escondida): crítico e alto em destaque. */
const PRIORITY_TEXT_CLASS: Record<keyof typeof TICKET_PRIORITY_LABELS, string> = { critico: "font-medium text-danger-fg", alto: "text-warning-fg", medio: "text-muted", baixo: "text-muted" };

/**
 * Aba Atendimentos (chave «suporte»): conversas da Central (WhatsApp e e-mail), como falar com cada contato, e os
 * chamados com SLA calculado. Cartões no padrão dos painéis, cada um com o período escrito: chamados em aberto agora,
 * resolvidos, reincidência (reabertos ÷ total) e satisfação (CSAT) desde o início; conversas e tempo de 1ª resposta
 * nos últimos 90 dias. Sem link: a lista de Chamados não filtra pelo cliente (a lista completa está logo abaixo).
 */
export function TabSuporte({
  data,
  action,
  conversations,
  links = { central: false, history: false },
}: {
  data: Client360;
  action?: React.ReactNode;
  conversations?: ClientConversations | null;
  links?: { central: boolean; history: boolean };
}) {
  const { tickets, support, users } = data;
  const resolved = tickets.filter((t) => t.status === "resolvido" || t.status === "fechado").length;
  // Alerta só acima da meta (10%): dentro dela não há o que fazer.
  const reopenTone = support.total === 0 ? "neutral" : support.reopenRate > 0.1 ? "danger" : "success";
  const csatTone = support.csatAverage === undefined ? "neutral" : support.csatAverage >= 8.5 ? "success" : support.csatAverage >= 7 ? "warning" : "danger";

  return (
    <div className="flex flex-col gap-5">
      {action ? <div className="flex flex-wrap items-center justify-end gap-2">{action}</div> : null}
      <KpiStrip columns={conversations ? 6 : 4} className="mb-0">
        <StatCard
          label="Chamados em aberto"
          value={formatNumber(support.open)}
          icon={<Ticket />}
          tone={support.open > 0 ? "info" : "success"}
          hint={support.open > 0 ? `Agora · de ${plural(support.total, "chamado")} desde o início` : "Nenhum chamado em aberto agora"}
          compact
        />
        <StatCard
          label="Resolvidos"
          value={formatNumber(resolved)}
          icon={<Headset />}
          tone={resolved > 0 ? "success" : "neutral"}
          hint={resolved > 0 ? "Resolvidos ou fechados, desde o início" : "Nenhum chamado resolvido ainda"}
          compact
        />
        <StatCard
          label="Reincidência"
          value={support.total > 0 ? formatPercent(support.reopenRate) : "—"}
          icon={<Repeat />}
          tone={reopenTone}
          hint={support.total > 0 ? `${plural(support.reopened, "reaberto")} de ${plural(support.total, "chamado")}, desde o início · meta até 10%` : "Nenhum chamado ainda"}
          compact
        />
        <StatCard
          label="Satisfação"
          value={support.csatAverage !== undefined ? formatScore(support.csatAverage) : "—"}
          icon={<Smile />}
          tone={csatTone}
          hint={support.csatCount > 0 ? `Nota de 0 a 10 · ${plural(support.csatCount, "avaliação", "avaliações")} desde o início · meta 8,5` : "Nenhuma avaliação ainda"}
          compact
        />
        {conversations ? (
          <>
            <StatCard
              label="Conversas nos últimos 90 dias"
              value={formatNumber(conversations.total90d)}
              icon={<MessagesSquare />}
              tone="neutral"
              hint={conversations.total90d > 0 ? `WhatsApp ${formatNumber(conversations.byChannel90d.whatsapp)} · e-mail ${formatNumber(conversations.byChannel90d.email)}` : "Nenhuma conversa nos últimos 90 dias"}
              compact
            />
            <StatCard
              label="Tempo de 1ª resposta"
              value={formatDurationShort(conversations.avgFirstResponseMs)}
              icon={<Clock />}
              tone="neutral"
              hint={conversations.avgFirstResponseMs !== undefined ? "Média nas conversas dos últimos 90 dias" : "Nenhuma conversa respondida em 90 dias"}
              compact
            />
          </>
        ) : null}
      </KpiStrip>

      {conversations ? <ConversationsSection data={data} conversations={conversations} links={links} /> : null}

      <section>
        <SectionTitle title="Chamados" count={tickets.length} />
        <Card className="overflow-hidden">
          {tickets.length === 0 ? (
            <EmptyState size="sm" icon={<Headset />} title="Nenhum chamado" description="Chamados abertos pelo cliente em qualquer canal aparecem aqui." />
          ) : (
            /*
             * iPad em pé: número, assunto, status, SLA e o atalho; iPad deitado: + prioridade; computador: + atendente,
             * abertura e CSAT. Sem versão de celular: enquanto a coluna Prioridade está escondida, ela aparece embaixo do status.
             */
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Número</TableHead>
                  <TableHead>Assunto</TableHead>
                  <TableHead className="hidden lg:table-cell">Prioridade</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden xl:table-cell">Atendente</TableHead>
                  <TableHead className="hidden xl:table-cell">Abertura</TableHead>
                  <TableHead>SLA</TableHead>
                  <TableHead className="hidden text-right xl:table-cell">CSAT</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">Abrir</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tickets.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="whitespace-nowrap font-medium tabular-nums">
                      {t.number}
                      {t.reopenedFromId ? <p className="text-xs font-normal text-danger-fg">reaberto</p> : null}
                    </TableCell>
                    <TableCell className="min-w-[11rem] max-w-[300px]">
                      <p className="line-clamp-2 break-words" title={t.subject}>
                        {t.subject}
                      </p>
                      <p className="break-words text-xs text-muted">
                        {[t.category, CHANNEL_LABELS[t.channel] ?? t.channel, t.queue?.toUpperCase()].filter(Boolean).join(" · ")}
                      </p>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <Badge variant={TICKET_PRIORITY_VARIANT[t.priority]} size="sm">
                        {TICKET_PRIORITY_LABELS[t.priority]}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={TICKET_STATUS_VARIANT[t.status]} size="sm">
                        {TICKET_STATUS_LABELS[t.status]}
                      </Badge>
                      <p className={cn("mt-1 whitespace-nowrap text-xs lg:hidden", PRIORITY_TEXT_CLASS[t.priority])}>Prioridade: {TICKET_PRIORITY_LABELS[t.priority]}</p>
                    </TableCell>
                    <TableCell className="hidden xl:table-cell">
                      <UserCell users={users} id={t.assigneeId} />
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-muted xl:table-cell" title={formatDate(t.openedAt, "dd/MM/yyyy HH:mm")}>
                      {formatRelative(t.openedAt)}
                      {t.resolvedAt ? <p className="text-xs">resolvido {formatDate(t.resolvedAt, "dd/MM HH:mm")}</p> : null}
                    </TableCell>
                    <TableCell>{t.sla ? <SlaBadge state={t.sla.state} remainingMs={t.sla.remainingMs} /> : <span className="text-muted-light">—</span>}</TableCell>
                    <TableCell className="hidden text-right tabular-nums xl:table-cell">{t.csatScore !== undefined ? t.csatScore : <span className="text-muted-light">—</span>}</TableCell>
                    <TableCell>
                      <Link href={`/suporte/chamados/${t.id}`} className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-surface-hover hover:text-foreground" aria-label={`Abrir chamado ${t.number}`}>
                        <ExternalLink className="size-4" />
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      </section>
    </div>
  );
}

function ConversationsSection({ data, conversations, links }: { data: Client360; conversations: ClientConversations; links: { central: boolean; history: boolean } }) {
  const historyHref = `/comunicacao/historico?dias=365&q=${encodeURIComponent(data.client.tradeName)}`;
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(280px,1fr)]">
      <section className="min-w-0">
        <SectionTitle title="Conversas" count={conversations.rows.length} actions={links.history ? <Link href={historyHref} className="text-sm font-medium text-brand-fg hover:underline">Ver no histórico</Link> : undefined} />
        <Card className="overflow-hidden">
          {conversations.rows.length === 0 ? (
            <EmptyState size="sm" icon={<MessagesSquare />} title="Nenhuma conversa" description="Conversas de WhatsApp e e-mail com este cliente aparecem aqui." />
          ) : (
            <div className="overflow-x-auto">
              <Table className="min-w-[680px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Quando</TableHead>
                    <TableHead>Canal</TableHead>
                    <TableHead>Contato</TableHead>
                    <TableHead>Fila · operador</TableHead>
                    <TableHead>Situação</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {conversations.rows.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="whitespace-nowrap text-muted" title={formatDateTime(r.at)}>
                        {formatRelative(r.at)}
                        <p className="text-xs">{r.number}</p>
                      </TableCell>
                      <TableCell>
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          {r.channel === "whatsapp" ? <MessageCircle className="size-4 text-success-fg" aria-hidden /> : <Mail className="size-4 text-info-fg" aria-hidden />}
                          {r.channel === "whatsapp" ? "WhatsApp" : "E-mail"}
                        </span>
                      </TableCell>
                      <TableCell>{r.contactName ?? <span className="text-muted-light">—</span>}</TableCell>
                      <TableCell className="text-sm">
                        {r.queueName ?? "Sem fila"}
                        <span className="text-muted"> · {r.assigneeName ?? "sem responsável"}</span>
                      </TableCell>
                      <TableCell className="text-sm">
                        {r.open ? <span className="font-medium text-success-fg">{r.statusLabel}</span> : <span>Encerrada{r.reasonLabel ? ` · ${r.reasonLabel.toLowerCase()}` : ""}</span>}
                        {r.ticketId ? (
                          <>
                            {" · "}
                            <Link href={`/suporte/chamados/${r.ticketId}`} className="font-medium text-brand-fg hover:underline">
                              chamado
                            </Link>
                          </>
                        ) : null}
                        {links.central ? (
                          <>
                            {" · "}
                            <Link href={`/comunicacao?conversa=${r.id}`} className="font-medium text-brand-fg hover:underline">
                              {r.open ? "abrir na Central" : "ver conversa"}
                            </Link>
                          </>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Card>
      </section>

      <section>
        <SectionTitle title="Como falar com eles" />
        <Card className="flex flex-col gap-2 p-3 text-sm">
          {conversations.optOut.whatsapp || conversations.optOut.email ? (
            <p className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-fg">
              O cliente pediu para não receber {[conversations.optOut.whatsapp ? "WhatsApp" : null, conversations.optOut.email ? "e-mail" : null].filter(Boolean).join(" nem ")}.
            </p>
          ) : null}
          {conversations.contacts.length === 0 ? <p className="text-muted">Nenhum contato com telefone ou e-mail.</p> : null}
          {conversations.contacts.map((c) => (
            <div key={c.id} className="rounded-lg border border-border px-3 py-2">
              <p>
                <span className="font-medium">{c.name}</span>
                {c.role ? <span className="text-muted"> · {c.role}</span> : null}
              </p>
              {c.whatsapp ? (
                <p className={c.whatsapp.windowOpenUntil ? "text-success-fg" : "text-muted"}>
                  WhatsApp {formatPhone(c.whatsapp.number)}
                  {c.whatsapp.windowOpenUntil
                    ? ` · janela aberta até ${formatDateTime(c.whatsapp.windowOpenUntil)}`
                    : conversations.whatsappConnected
                      ? ` · só modelo aprovado${c.whatsapp.daysSinceLast !== undefined ? ` (${c.whatsapp.daysSinceLast} dia${c.whatsapp.daysSinceLast === 1 ? "" : "s"} sem escrever)` : " (nunca escreveu)"}`
                      : ""}
                </p>
              ) : null}
              {c.email ? <p className="truncate text-muted">E-mail {c.email}</p> : null}
            </div>
          ))}
        </Card>
      </section>
    </div>
  );
}
