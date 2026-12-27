import Link from "next/link";
import { MessageCircle } from "lucide-react";
import type { ClientMonthRow, FolderOption } from "@/domain/partners/office-drive";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";

/** Arquivos do mês por cliente e pasta. Sem estado: só links, para a lista já filtrada e para o WhatsApp do cliente. */
export function DriveMonth({ rows, folders, folder, hrefOf, askHref }: { rows: readonly ClientMonthRow[]; folders: readonly FolderOption[]; folder?: string; hrefOf: (clientId: string, folder?: string) => string; /** Conversa com o pedido escrito; null sem telefone. */ askHref?: (clientId: string) => string | null }) {
  // Só as pastas em uso no mês viram coluna.
  const columns = folders.filter((f) => (folder ? f.key === folder : rows.some((r) => r.counts[f.key])));
  const missing = (r: ClientMonthRow) => (folder ? !r.counts[folder] : r.total === 0);
  const ask = (r: ClientMonthRow) => {
    const href = missing(r) ? askHref?.(r.id) : null;
    return href ? (
      <a href={href} target="_blank" rel="noopener noreferrer" className={buttonVariants({ size: "sm", variant: "outline" })} aria-label={`Pedir os documentos a ${r.name} pelo WhatsApp`}>
        <MessageCircle /> Pedir
      </a>
    ) : null;
  };
  return (
    <>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface md:hidden">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 p-3">
            <Link href={hrefOf(r.id, folder)} className="min-w-0 flex-1">
              <span className="block font-medium text-foreground">{r.name}</span>
              <span className={cn("text-sm", missing(r) ? "text-warning-fg" : "text-muted")}>
                {missing(r)
                  ? "Sem arquivo"
                  : columns
                      .filter((f) => r.counts[f.key])
                      .map((f) => `${f.label} ${r.counts[f.key]}`)
                      .join(" · ")}
              </span>
            </Link>
            {ask(r)}
          </li>
        ))}
      </ul>
      <div className="overflow-x-auto rounded-lg border border-border bg-surface max-md:hidden">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-xs text-muted">
            <tr>
              <th scope="col" className="px-4 py-2.5 text-left font-medium">
                Cliente
              </th>
              {columns.map((f) => (
                <th key={f.key} scope="col" className="px-3 py-2.5 text-right font-medium">
                  {f.label}
                </th>
              ))}
              <th scope="col" className="w-40 px-4 py-2.5 text-right font-medium">
                Situação
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.id} className="h-12">
                <th scope="row" className="px-4 text-left font-medium">
                  <Link href={hrefOf(r.id, folder)} className="text-foreground hover:text-brand-fg hover:underline">
                    {r.name}
                  </Link>
                </th>
                {columns.map((f) => (
                  <td key={f.key} className="px-3 text-right tabular-nums">
                    {r.counts[f.key] ? (
                      <Link href={hrefOf(r.id, f.key)} className="text-foreground hover:text-brand-fg hover:underline" aria-label={`${r.counts[f.key]} em ${f.label} de ${r.name}`}>
                        {formatNumber(r.counts[f.key])}
                      </Link>
                    ) : (
                      <span className="text-muted-light" aria-hidden>
                        –
                      </span>
                    )}
                  </td>
                ))}
                <td className="px-4 text-right">
                  {missing(r) ? (
                    (ask(r) ?? (
                      <Badge size="sm" variant="warning">
                        Sem arquivo
                      </Badge>
                    ))
                  ) : (
                    <span className="tabular-nums text-muted">{r.total === 1 ? "1 arquivo" : `${formatNumber(r.total)} arquivos`}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
