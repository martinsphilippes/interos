"use client";

/**
 * Contas a Receber › «Por cliente», com busca. O filtro roda no navegador (a lista inteira já veio do servidor): nada
 * de ida ao banco a cada letra. A busca fica no endereço (?q=), então a lista volta filtrada pelo botão de voltar.
 */
import * as React from "react";
import { useSearchParams } from "next/navigation";
import { SearchX, Wallet } from "lucide-react";
import { formatDate, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ScreenLink } from "@/components/auth/access-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SearchInput } from "@/components/ui/search-input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { money } from "@/components/finance/values";
import { buildReceivablesIndex, searchReceivables, type ReceivableClientRow } from "@/components/finance/receivables-model";

export function ReceivablesByClient({ rows, hidden, boletoView }: { rows: ReceivableClientRow[]; hidden: boolean; boletoView: boolean }) {
  const params = useSearchParams();
  const [search, setSearch] = React.useState(() => params.get("q") ?? "");
  const index = React.useMemo(() => buildReceivablesIndex(rows, { hidden, boletoView }), [rows, hidden, boletoView]);
  const found = React.useMemo(() => searchReceivables(index, search), [index, search]);
  const term = search.trim();

  const changeSearch = (value: string) => {
    setSearch(value);
    // replaceState (e não router.replace): só o endereço muda; a tela não volta ao servidor.
    const next = new URLSearchParams(window.location.search);
    if (value.trim()) next.set("q", value.trim());
    else next.delete("q");
    const query = next.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  };

  const what = hidden ? "cliente, CPF/CNPJ ou data" : "cliente, CPF/CNPJ, valor ou data";

  return (
    <Card className="overflow-hidden">
      {/* No celular a busca desce para baixo do título; a partir do tablet fica à direita. */}
      <CardHeader className="gap-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <CardTitle>Por cliente</CardTitle>
          <CardDescription>Todos os clientes com valores em aberto.</CardDescription>
        </div>
        {rows.length > 0 ? (
          <div className="flex w-full flex-col gap-1 md:w-80 md:shrink-0">
            <SearchInput
              value={search}
              onChange={changeSearch}
              debounceMs={150}
              maxLength={100}
              enterKeyHint="search"
              // No iPad, «Buscar» no teclado fecha o teclado e deixa a lista à vista.
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              placeholder={what.charAt(0).toUpperCase() + what.slice(1)}
              aria-label={`Buscar na lista por ${what}`}
            />
            <p aria-live="polite" className="text-xs text-muted md:text-right">
              {term ? `${formatNumber(found.length)} de ${formatNumber(rows.length)} clientes` : `${formatNumber(rows.length)} ${rows.length === 1 ? "cliente" : "clientes"}`}
            </p>
          </div>
        ) : null}
      </CardHeader>
      <CardContent className="px-0 pb-0 pt-0">
        {rows.length === 0 ? (
          <EmptyState size="sm" icon={<Wallet />} title="Nada a receber" description="Não há cobranças em aberto." />
        ) : found.length === 0 ? (
          <EmptyState
            size="sm"
            icon={<SearchX />}
            title="Nenhum cliente encontrado"
            description={`Nada na lista combina com «${term}». Tente parte do nome, o CPF/CNPJ${hidden ? "" : ", um valor"} ou uma data.`}
            action={
              <Button variant="outline" size="sm" onClick={() => changeSearch("")}>
                Limpar busca
              </Button>
            }
          />
        ) : (
          // Colunas pela largura do cartão (container query): cliente, vencido e total sempre; "a vencer",
          // próximo vencimento e boletos ganham coluna quando cabem (antes disso, embaixo do nome do cliente).
          <Table wrapperClassName="@container" className="min-w-[320px]">
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead className="hidden text-right @xl:table-cell">A vencer</TableHead>
                <TableHead className="text-right">Vencido</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="hidden @3xl:table-cell">Próximo vencimento</TableHead>
                <TableHead className={cn("hidden", boletoView && "@5xl:table-cell")}>Boleto</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {found.map((c) => {
                const boletos =
                  boletoView && (c.boletoIssued > 0 || c.boletoMissing > 0) ? (
                    <>
                      {c.boletoIssued > 0 ? (
                        <Badge variant="info" size="sm">
                          {c.boletoIssued} emitido{c.boletoIssued === 1 ? "" : "s"}
                        </Badge>
                      ) : null}
                      {c.boletoMissing > 0 ? (
                        <Badge variant="muted" size="sm">
                          {c.boletoMissing} sem boleto
                        </Badge>
                      ) : null}
                    </>
                  ) : null;
                return (
                  <TableRow key={c.clientId}>
                    {/* O cliente ocupa o espaço que sobra (w-full + max-w-0): no celular a tabela cabe sem rolar. */}
                    <TableCell className="w-full max-w-0 font-medium">
                      <span className="line-clamp-2 break-words">
                        <ScreenLink href={`/financeiro/cobrancas?cliente=${c.clientId}`} className="hover:text-brand" fallback={c.clientName}>
                          {c.clientName}
                        </ScreenLink>
                      </span>
                      {c.nextDueDate ? <span className="block truncate text-xs font-normal text-muted @3xl:hidden">próx. venc. {formatDate(c.nextDueDate)}</span> : null}
                      {!hidden && c.open > 0 ? <span className="block truncate text-xs font-normal text-muted @xl:hidden">a vencer {money(c.open, hidden)}</span> : null}
                      {boletos ? <span className="mt-1 flex flex-wrap gap-1 @5xl:hidden">{boletos}</span> : null}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums @xl:table-cell">{money(c.open, hidden)}</TableCell>
                    <TableCell className={cn("whitespace-nowrap text-right tabular-nums", c.overdueCount > 0 && "font-medium text-danger-fg")}>{money(c.overdue, hidden)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{money(c.open + c.overdue, hidden)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-muted @3xl:table-cell">{c.nextDueDate ? formatDate(c.nextDueDate) : "—"}</TableCell>
                    <TableCell className={cn("hidden whitespace-nowrap", boletoView && "@5xl:table-cell")}>
                      <span className="inline-flex flex-wrap items-center gap-1">{boletos}</span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
