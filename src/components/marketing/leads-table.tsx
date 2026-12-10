"use client";

import * as React from "react";
import { AlertTriangle, ChevronRight, Copy, UserPlus } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination, paginate } from "@/components/ui/pagination";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime, formatPhone } from "@/lib/format";
import { cn } from "@/lib/utils";
import { LeadStatusBadge, ScorePill, TemperatureBadge } from "./lead-badges";
import type { LeadListItem } from "./marketing-model";
import { useMarketingUrl } from "./use-marketing-url";
import { RelativeTime } from "@/components/ui/relative-time";

const PAGE_SIZE = 25;

function Flags({ lead, className }: { lead: LeadListItem; className?: string }) {
  if (!lead.noContact && !lead.overdue && !lead.possibleDuplicate) return null;
  return (
    <span className={cn("flex flex-wrap gap-1", className)}>
      {lead.noContact ? (
        <Badge variant="danger" size="sm">
          <AlertTriangle /> Sem contato
        </Badge>
      ) : null}
      {lead.overdue ? (
        <Badge variant="warning" size="sm">
          Ação vencida
        </Badge>
      ) : null}
      {lead.possibleDuplicate ? (
        <Badge variant="outline" size="sm">
          <Copy /> Duplicidade?
        </Badge>
      ) : null}
    </span>
  );
}

/** "Empresa · cidade · (88) 99999-0000": o telefone não quebra no hífen; sem nada, "—". */
export function ContactLine({ place, phone, email, className }: { place: (string | undefined | null)[]; phone?: string; email?: string; className?: string }) {
  const where = place.filter(Boolean).join(" · ");
  const contact = phone ? formatPhone(phone) : email;
  return (
    <span className={cn("text-xs text-muted", className)}>
      {where}
      {where && contact ? " · " : null}
      {contact ? <span className={phone ? "whitespace-nowrap" : "[overflow-wrap:anywhere]"}>{contact}</span> : null}
      {!where && !contact ? "—" : null}
    </span>
  );
}

/** Lista de leads: tabela no desktop e cards no celular. Clicar abre o drawer (?lead=<id>). */
export function LeadsTable({ items, filtered }: { items: LeadListItem[]; filtered: boolean }) {
  const { navigate } = useMarketingUrl();
  const [page, setPage] = React.useState(1);
  const [prevItems, setPrevItems] = React.useState(items);
  if (items !== prevItems) {
    setPrevItems(items);
    setPage(1);
  }
  const open = (id: string) => navigate({ lead: id });

  if (items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<UserPlus />}
          title={filtered ? "Nenhum lead com esses filtros" : "Nenhum lead cadastrado"}
          description={filtered ? "Ajuste a busca ou limpe os filtros." : "Cadastre um lead, importe um CSV ou conecte o webhook do site."}
        />
      </Card>
    );
  }
  const rows = paginate(items, page, PAGE_SIZE);

  return (
    <div className="flex flex-col gap-3">
      {/*
       * Colunas por tamanho: lead (com os alertas embaixo do nome), score, status e próxima ação sempre; responsável a
       * partir de lg (iPad deitado); origem/campanha e último contato a partir de xl (antes disso, em linhas menores na
       * célula do lead). A coluna do lead tem largura mínima: sem ela o nome quebrava em 2 linhas e o contato em 4 no
       * iPad deitado.
       */}
      <Card className="hidden overflow-hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Lead</TableHead>
              <TableHead>Score</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden xl:table-cell">Origem / campanha</TableHead>
              <TableHead className="hidden lg:table-cell">Responsável</TableHead>
              <TableHead className="hidden xl:table-cell">Último contato</TableHead>
              <TableHead>Próxima ação</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((lead) => (
              <TableRow key={lead.id} clickable onClick={() => open(lead.id)}>
                <TableCell className="min-w-[220px]">
                  <button
                    type="button"
                    className="flex flex-col text-left"
                    onClick={(e) => {
                      e.stopPropagation();
                      open(lead.id);
                    }}
                  >
                    <span className="font-medium text-foreground">{lead.name}</span>
                    <ContactLine place={[lead.company, lead.city]} phone={lead.phone} email={lead.email} />
                    <span className="text-xs text-muted xl:hidden">
                      {lead.originName}
                      {lead.campaignName ? ` · ${lead.campaignName}` : null}
                      <span className="lg:hidden">{lead.ownerName ? ` · ${lead.ownerName.split(" ")[0]}` : " · sem responsável"}</span>
                    </span>
                    <span className="text-xs text-muted xl:hidden">Último contato: {lead.lastContactAt ? <RelativeTime value={lead.lastContactAt} /> : "nunca"}</span>
                  </button>
                  <Flags lead={lead} className="mt-1" />
                </TableCell>
                <TableCell>
                  <span className="flex flex-col items-start gap-1">
                    <ScorePill score={lead.score} temperature={lead.temperature} />
                    <TemperatureBadge temperature={lead.temperature} />
                  </span>
                </TableCell>
                <TableCell>
                  <LeadStatusBadge status={lead.status} />
                </TableCell>
                <TableCell className="hidden text-sm xl:table-cell">
                  <span className="block">{lead.originName}</span>
                  {lead.campaignName ? <span className="block max-w-[180px] truncate text-xs text-muted" title={lead.campaignName}>{lead.campaignName}</span> : null}
                </TableCell>
                <TableCell className="hidden lg:table-cell">
                  {lead.ownerName ? (
                    <span className="flex items-center gap-2 whitespace-nowrap text-sm">
                      <Avatar name={lead.ownerName} size="xs" /> {lead.ownerName.split(" ")[0]}
                    </span>
                  ) : (
                    <span className="text-sm text-muted-light">—</span>
                  )}
                </TableCell>
                <TableCell className="hidden whitespace-nowrap text-sm text-muted xl:table-cell">{lead.lastContactAt ? <RelativeTime value={lead.lastContactAt} /> : "Nunca"}</TableCell>
                <TableCell className="min-w-[140px] max-w-[200px] text-sm">
                  {lead.nextActionAt ? <span className={cn("whitespace-nowrap tabular-nums", lead.overdue && "font-medium text-danger-fg")}>{formatDateTime(lead.nextActionAt)}</span> : <span className="text-muted-light">—</span>}
                  {lead.nextAction ? (
                    <span className="line-clamp-2 text-xs text-muted" title={lead.nextAction}>
                      {lead.nextAction}
                    </span>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <ul className="flex flex-col gap-2 md:hidden">
        {rows.map((lead) => (
          <li key={lead.id}>
            <button type="button" onClick={() => open(lead.id)} className="flex min-h-[64px] w-full items-center gap-3 rounded-lg border border-border bg-surface p-3 text-left shadow-card">
              <ScorePill score={lead.score} temperature={lead.temperature} />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate font-medium">{lead.name}</span>
                <span className="truncate text-xs text-muted">{[lead.company, lead.originName, lead.ownerName].filter(Boolean).join(" · ")}</span>
                <span className="flex flex-wrap items-center gap-1">
                  <LeadStatusBadge status={lead.status} />
                  <Flags lead={lead} />
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-light" />
            </button>
          </li>
        ))}
      </ul>

      {items.length > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={items.length} onPageChange={setPage} /> : null}
    </div>
  );
}
